#!/usr/bin/env node

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { watch, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { connect } from 'node:net';
import { arch, platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadEnvironmentLock,
  pnpmExecutable,
  prepareVerificationEnvironment,
  validateVerificationEnvironment,
} from './verification-environment.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const evidencePath = resolve(root, '.omo/verification/ci-parity/arm64/probe.json');
const exec = (binary, args) => execFileSync(binary, args, { encoding: 'utf8' }).trim();

function observePathVersion(binary, expectedPath, expectedVersion) {
  const observed = exec(binary, ['--version']);
  if (observed !== expectedVersion) {
    throw new Error(`PATH ${binary} version mismatch: expected ${expectedVersion}, got ${observed}`);
  }
  const path = realpathSync(exec('/bin/sh', ['-ec', 'command -v "$1"', 'probe', binary]));
  if (path !== expectedPath) {
    throw new Error(`PATH ${binary} executable mismatch: expected ${expectedPath}, got ${path}`);
  }
  return observed;
}

function observedVersions(lock) {
  const versions = { os: platform(), arch: arch(), node: {}, bun: {} };
  observePathVersion('node', `/opt/node/${lock.node.primary.version}/bin/node`, `v${lock.node.primary.version}`);
  versions.pnpm = observePathVersion('pnpm', pnpmExecutable, lock.pnpm.version);
  for (const [key, item] of Object.entries(lock.node)) {
    versions.node[key] = exec(`/opt/node/${item.version}/bin/node`, ['--version']).replace(/^v/, '');
  }
  for (const [key, item] of Object.entries(lock.bun)) {
    versions.bun[key] = exec(`/opt/bun/${item.version}/bun`, ['--version']);
  }
  const chrome = exec('google-chrome', ['--version']);
  versions.browser = { channel: 'chrome', version: chrome.match(/\d+\.\d+\.\d+\.\d+/)?.[0] };
  const launched = spawnSync(
    'google-chrome',
    [
      '--headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--dump-dom',
      'data:text/html,%3Cp%20id%3D%22probe%22%3Echrome-launched%3C%2Fp%3E',
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  if (launched.status !== 0 || !launched.stdout.includes('chrome-launched')) {
    throw new Error(`Chrome launch failed: ${launched.error?.message ?? launched.stderr?.slice(-1000)}`);
  }
  versions.browser.launched = true;
  return versions;
}

async function watchVolume() {
  const path = `/workspace-watch/probe-${randomUUID()}`;
  return new Promise((resolveWatch, reject) => {
    const watcher = watch('/workspace-watch');
    const timer = setTimeout(() => {
      watcher.close();
      reject(new Error('linux volume file-watch event timed out'));
    }, 10_000);
    watcher.on('change', (event, filename) => {
      if (filename !== path.split('/').at(-1)) return;
      clearTimeout(timer);
      watcher.close();
      resolveWatch({ event, linuxVolume: true });
    });
    watcher.once('error', (error) => {
      clearTimeout(timer);
      watcher.close();
      reject(error);
    });
    // Subscribe before the write; only the named Linux-volume path can satisfy it.
    writeFileSync(path, 'watch-probe');
  });
}

async function waitForRedisLogs(id) {
  const logs = spawn('docker', ['logs', '--follow', id], { stdio: ['ignore', 'pipe', 'pipe'] });
  let timer;
  const closed = new Promise((resolveClose) => logs.once('close', resolveClose));
  try {
    await new Promise((ready, reject) => {
      const marker = 'Ready to accept connections';
      for (const stream of [logs.stdout, logs.stderr]) {
        let tail = '';
        stream.on('data', (chunk) => {
          const text = tail + chunk.toString();
          if (text.includes(marker)) ready();
          tail = text.slice(1 - marker.length);
        });
      }
      logs.once('error', reject);
      logs.once('close', (code, signal) => {
        reject(new Error(`Redis logs ended before readiness: code=${code} signal=${signal}`));
      });
      timer = setTimeout(() => reject(new Error('Redis readiness log timed out')), 30_000);
    });
  } finally {
    clearTimeout(timer);
    logs.kill('SIGKILL');
    await closed;
  }
}

async function pingRedis(port) {
  const socket = connect({ host: '127.0.0.1', port });
  let timer;
  try {
    await new Promise((pong, reject) => {
      const expected = '+PONG\r\n';
      let reply = '';
      timer = setTimeout(() => reject(new Error('Redis PING timed out')), 10_000);
      socket.once('error', reject);
      const incomplete = () => reject(new Error('Redis socket ended before complete PONG'));
      socket.once('end', incomplete);
      socket.once('close', incomplete);
      socket.on('data', (chunk) => {
        reply += chunk.toString();
        if (!expected.startsWith(reply)) reject(new Error('Redis PING received an invalid reply'));
        if (reply === expected) pong();
      });
      socket.once('connect', () => socket.write('*1\r\n$4\r\nPING\r\n'));
    });
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

export async function redisProbe(lock) {
  const name = `fluo-env-probe-${randomUUID().slice(0, 12)}`;
  const args = [
    'run',
    '-d',
    '--rm',
    '--name',
    name,
    '-p',
    '127.0.0.1::6379',
    lock.redis.image,
    'redis-server',
    '--save',
    '',
    '--appendonly',
    'no',
  ];
  const serverVersion = exec('docker', ['version', '--format', '{{.Server.Version}}']);
  const id = exec('docker', args);
  if (!/^[a-f0-9]{64}$/u.test(id)) throw new Error('Redis container ID invalid');
  const failures = [];
  let port;
  try {
    await waitForRedisLogs(id);
    port = Number(exec('docker', ['port', id, '6379/tcp']).split(':').at(-1));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Redis published port invalid');
    await pingRedis(port);
  } catch (error) {
    failures.push(error);
  }
  try {
    execFileSync('docker', ['stop', '--time', '1', id], { stdio: 'ignore', timeout: 10_000 });
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'Redis probe and cleanup failed');
  return { ping: 'PONG', host: '127.0.0.1', port, image: lock.redis.image, serverVersion };
}

async function inside() {
  const lock = loadEnvironmentLock();
  const started = Date.now();
  const actual = observedVersions(lock);
  actual.watch = await watchVolume();
  actual.redis = await redisProbe(lock);
  actual.docker = {
    reachable: true,
    version: actual.redis.serverVersion,
    cliVersion: exec('docker', ['--version']).match(/\d+\.\d+\.\d+/)?.[0],
  };
  console.log(JSON.stringify({ actual, elapsedMs: Date.now() - started }));
}

function outside() {
  const { lock, imageKey, imageId, tag } = prepareVerificationEnvironment();
  const host = exec('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!host.startsWith('unix://')) throw new Error('Docker Unix socket required for fixture');
  const volume = `fluo-env-watch-${randomUUID().slice(0, 12)}`;
  exec('docker', ['volume', 'create', volume]);
  let outcome;
  try {
    const result = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '--platform',
        'linux/arm64',
        '--network',
        'host',
        '--mount',
        `type=bind,source=${host.slice(7)},target=/var/run/docker.sock`,
        '--mount',
        `type=volume,source=${volume},target=/workspace-watch`,
        '--mount',
        `type=bind,source=${fileURLToPath(import.meta.url)},target=/opt/verification/probe-verification-environment.mjs,readonly`,
        tag,
        'node',
        '/opt/verification/probe-verification-environment.mjs',
        '--inside',
      ],
      { encoding: 'utf8', timeout: 180_000, maxBuffer: 10 * 1024 * 1024 },
    );
    if (result.status !== 0) throw new Error(`linux/arm64 probe failed (${result.status}): ${result.stderr}`);
    const { actual, elapsedMs } = JSON.parse(result.stdout.trim());
    validateVerificationEnvironment({ lock, actual, imageKey });
    outcome = { status: 'passed', imageKey, imageId, actual, elapsedMs };
  } finally {
    exec('docker', ['volume', 'rm', volume]);
  }
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(outcome, null, 2)}\n`);
  console.log(JSON.stringify({ evidencePath, ...outcome }));
}

if (import.meta.main && process.argv[2] === '--inside') {
  inside().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
} else if (import.meta.main) {
  try {
    outside();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
