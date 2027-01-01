#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const defaultLockPath = join(here, 'environment.lock.json');
const defaultDockerfilePath = join(here, 'Dockerfile');
const workspaceRoot = resolve(here, '../..');
export const pnpmExecutable = '/opt/pnpm/pnpm';
const exactVersion = /^(0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const nodeMajors = { primary: '24', compat24: '24', compat26: '26', floor: '24' };
const bunVersions = ['1.2.3', '1.4.0'];
const nodeDownloadUrl = (version) => `https://nodejs.org/dist/v${version}/node-v${version}-linux-arm64.tar.xz`;
const hex = (length, value) => typeof value === 'string' && new RegExp(`^[a-f0-9]{${length}}$`).test(value);
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const command = (name, args, options = {}) => {
  const output = execFileSync(name, args, { encoding: 'utf8', ...options });
  return typeof output === 'string' ? output.trim() : '';
};

export function loadEnvironmentLock(path = defaultLockPath) {
  return validateEnvironmentLock(JSON.parse(readFileSync(path, 'utf8')));
}

function requireVersion(version, major, label) {
  if (version === undefined) {
    throw new TypeError(`missing ${label} version`);
  }
  const match = typeof version === 'string' ? exactVersion.exec(version) : null;
  if (!match) {
    throw new TypeError(`${label} version must be an exact major.minor.patch`);
  }
  if (match[1] !== major) {
    throw new TypeError(`${label} version must use major ${major}`);
  }
}

export function nodeDownloads(roles) {
  const checksums = new Map();
  for (const { version, sha256 } of Object.values(roles)) {
    if (checksums.has(version) && checksums.get(version) !== sha256) {
      throw new TypeError(`conflicting Node ${version} sha256 across verification roles`);
    }
    checksums.set(version, sha256);
  }
  return checksums;
}

export function validateEnvironmentLock(lock) {
  if (
    lock?.schemaVersion !== 1 ||
    lock.platform?.os !== 'linux' ||
    lock.platform?.arch !== 'arm64' ||
    lock.platform.distribution !== 'debian-bookworm' ||
    !/^\d{8}T\d{6}Z$/.test(lock.platform.aptSnapshot ?? '') ||
    !/^node:24-bookworm@sha256:[a-f0-9]{64}$/.test(lock.image?.base ?? '')
  ) {
    throw new TypeError('environment lock requires the immutable Debian linux/arm64 base');
  }
  for (const [name, major] of Object.entries(nodeMajors)) {
    const item = lock.node?.[name];
    requireVersion(item?.version, major, `Node ${name}`);
    if (!hex(64, item.sha256)) {
      throw new TypeError(`invalid Node ${name} sha256`);
    }
    if (Object.hasOwn(item, 'url') && item.url !== nodeDownloadUrl(item.version)) {
      throw new TypeError(`Node ${name} download URL does not match version ${item.version}`);
    }
  }
  if (Object.keys(lock.node).length !== Object.keys(nodeMajors).length) {
    throw new TypeError('unexpected Node download in environment lock');
  }
  if (lock.node.compat24.version !== '24.11.0' || lock.node.floor.version !== lock.node.compat24.version) {
    throw new TypeError('Node compatibility and runtime-floor versions must remain exact');
  }
  nodeDownloads(lock.node);
  for (const version of bunVersions) {
    if (lock.bun?.[version]?.version !== version || !hex(64, lock.bun[version].sha256)) {
      throw new TypeError(`invalid bun ${version} sha256`);
    }
  }
  if (Object.keys(lock.bun).length !== bunVersions.length) {
    throw new TypeError('unexpected Bun download in environment lock');
  }
  requireVersion(lock.pnpm?.version, '12', 'lock pnpm');
  if (!hex(128, lock.pnpm.sha512)) {
    throw new TypeError('invalid pnpm sha512');
  }
  if (lock.pnpm.url !== `https://registry.npmjs.org/@pnpm/exe.linux-arm64/-/exe.linux-arm64-${lock.pnpm.version}.tgz`) {
    throw new TypeError(`pnpm tarball URL does not match version ${lock.pnpm.version}`);
  }
  if (
    lock.browser?.channel !== 'chrome' ||
    !hex(64, lock.browser.sha256) ||
    !/^\d+\.\d+\.\d+\.\d+$/.test(lock.browser.version ?? '') ||
    !hex(64, lock.docker?.sha256) ||
    !/^redis:7\.4-alpine@sha256:[a-f0-9]{64}$/.test(lock.redis?.image ?? '')
  ) {
    throw new TypeError('invalid environment download or service lock');
  }
  return lock;
}

export function assertWorkspacePackageManager(lock, manifest) {
  const { packageManager } = manifest ?? {};
  if (packageManager === undefined) {
    throw new TypeError('missing root package.json packageManager');
  }
  if (typeof packageManager !== 'string' || !packageManager.startsWith('pnpm@')) {
    throw new TypeError('root package.json packageManager must be pnpm@<major.minor.patch>');
  }
  const version = packageManager.slice('pnpm@'.length);
  requireVersion(version, '12', 'root package.json packageManager pnpm');
  if (version !== lock.pnpm.version) {
    throw new TypeError(
      `root package.json packageManager ${packageManager} does not match environment lock pnpm@${lock.pnpm.version}`,
    );
  }
}

export function loadWorkspaceEnvironmentLock(root = workspaceRoot) {
  const lock = loadEnvironmentLock(join(root, 'tooling/ci/environment.lock.json'));
  assertWorkspacePackageManager(lock, JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
  return lock;
}

export function imageKeyFor(
  lock,
  dockerfileBytes = readFileSync(defaultDockerfilePath),
  installerBytes = readFileSync(fileURLToPath(import.meta.url)),
) {
  validateEnvironmentLock(lock);
  const recipe = String(dockerfileBytes);
  if (
    !recipe.includes(`FROM ${lock.image.base}`) ||
    !recipe.includes(`/archive/debian/${lock.platform.aptSnapshot}`) ||
    !recipe.includes(`/archive/debian-security/${lock.platform.aptSnapshot}`)
  ) {
    throw new TypeError('image recipe and immutable lock mismatch');
  }
  return `sha256:${hash(
    'sha256',
    Buffer.concat([Buffer.from(JSON.stringify(lock)), Buffer.from(dockerfileBytes), Buffer.from(installerBytes)]),
  )}`;
}

export function prepareVerificationEnvironment() {
  const lock = loadWorkspaceEnvironmentLock();
  const imageKey = imageKeyFor(lock, readFileSync(defaultDockerfilePath));
  const tag = `fluo-verification:sha256-${imageKey.slice(7)}`;
  const existing = command('docker', ['image', 'ls', '--quiet', '--filter', `reference=${tag}`]);
  if (!existing) {
    command(
      'docker',
      [
        'build',
        '--platform',
        'linux/arm64',
        '--build-arg',
        `VERIFICATION_RECIPE_ID=${imageKey}`,
        '--tag',
        tag,
        '--file',
        defaultDockerfilePath,
        here,
      ],
      { stdio: 'inherit' },
    );
  }
  const image = JSON.parse(command('docker', ['image', 'inspect', tag]))[0];
  if (
    image.Architecture !== 'arm64' ||
    image.Os !== 'linux' ||
    image.Config.Labels['org.fluo.verification.image-key'] !== imageKey
  ) {
    throw new Error('built image platform or image key mismatch');
  }
  return { lock, imageKey, imageId: image.Id, tag };
}

export function validateVerificationEnvironment({ lock, actual, imageKey }, recipe) {
  if (imageKey !== imageKeyFor(lock, recipe?.dockerfile, recipe?.installer)) throw new Error('image key mismatch');
  if (actual?.os !== 'linux') throw new Error('linux required');
  if (actual.arch !== 'arm64') throw new Error('arm64 linux/arm64 required');
  for (const [name, item] of Object.entries(lock.node)) {
    if (actual.node?.[name] !== item.version) throw new Error(`Node ${name} version mismatch`);
  }
  if (actual.pnpm !== lock.pnpm.version) throw new Error('pnpm version mismatch');
  for (const [name, item] of Object.entries(lock.bun)) {
    if (actual.bun?.[name] !== item.version) throw new Error(`bun ${name} version mismatch`);
  }
  if (
    actual.browser?.channel !== lock.browser.channel ||
    actual.browser.version !== lock.browser.version ||
    actual.browser.launched !== true
  ) {
    throw new Error('browser version or channel mismatch');
  }
  if (actual.docker?.reachable !== true || !actual.docker.version || actual.docker.cliVersion !== lock.docker.version)
    throw new Error('Docker CLI or daemon unavailable');
  if (actual.redis?.ping !== 'PONG' || actual.redis.image !== lock.redis.image) {
    throw new Error('Docker Redis fixture unavailable');
  }
  if (actual.watch?.linuxVolume !== true || !['rename', 'change'].includes(actual.watch.event)) {
    throw new Error('linux volume watch event missing');
  }
  return actual;
}

function download(url, destination, algorithm, expected) {
  const temporary = `${destination}.download`;
  mkdirSync(dirname(destination), { recursive: true });
  try {
    command('curl', ['--fail', '--location', '--silent', '--show-error', '--output', temporary, url]);
    if (hash(algorithm, readFileSync(temporary)) !== expected) throw new Error(`checksum mismatch for ${url}`);
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function install() {
  const lock = loadEnvironmentLock();
  for (const [version, sha256] of nodeDownloads(lock.node)) {
    const archive = `/tmp/node-${version}.tar.xz`;
    download(nodeDownloadUrl(version), archive, 'sha256', sha256);
    mkdirSync(`/opt/node/${version}`, { recursive: true });
    command('tar', ['-xJf', archive, '--strip-components=1', '-C', `/opt/node/${version}`]);
    rmSync(archive);
  }
  symlinkSync(`/opt/node/${lock.node.primary.version}`, '/opt/node/primary');
  const pnpm = '/tmp/pnpm.tgz';
  download(lock.pnpm.url, pnpm, 'sha512', lock.pnpm.sha512);
  mkdirSync('/opt/pnpm', { recursive: true });
  command('tar', ['-xzf', pnpm, '--strip-components=1', '-C', '/opt/pnpm']);
  symlinkSync(pnpmExecutable, '/usr/local/bin/pnpm');
  rmSync(pnpm);
  for (const { version, sha256 } of Object.values(lock.bun)) {
    const archive = `/tmp/bun-${version}.zip`;
    download(
      `https://github.com/oven-sh/bun/releases/download/bun-v${version}/bun-linux-aarch64.zip`,
      archive,
      'sha256',
      sha256,
    );
    mkdirSync(`/opt/bun/${version}`, { recursive: true });
    command('unzip', ['-q', archive, '-d', `/opt/bun/${version}`]);
    renameSync(`/opt/bun/${version}/bun-linux-aarch64/bun`, `/opt/bun/${version}/bun`);
    rmSync(`/opt/bun/${version}/bun-linux-aarch64`, { recursive: true });
    rmSync(archive);
  }
  download(lock.browser.url, '/tmp/chrome.zip', 'sha256', lock.browser.sha256);
  mkdirSync('/opt/google/chrome', { recursive: true });
  command('unzip', ['-q', '/tmp/chrome.zip', '-d', '/opt/google/chrome']);
  symlinkSync('/opt/google/chrome/chrome-linux-arm64/chrome', '/opt/google/chrome/chrome');
  symlinkSync('/opt/google/chrome/chrome', '/usr/local/bin/google-chrome');
  rmSync('/tmp/chrome.zip');
  download(lock.docker.url, '/tmp/docker.tgz', 'sha256', lock.docker.sha256);
  command('tar', ['-xzf', '/tmp/docker.tgz', '-C', '/tmp', 'docker/docker']);
  copyFileSync('/tmp/docker/docker', '/usr/local/bin/docker');
  chmodSync('/usr/local/bin/docker', 0o755);
  rmSync('/tmp/docker', { recursive: true });
  rmSync('/tmp/docker.tgz');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === 'install') install();
    else if (process.argv[2] === 'prepare') console.log(JSON.stringify(prepareVerificationEnvironment()));
    else throw new Error('Usage: verification-environment.mjs <install|prepare>');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
