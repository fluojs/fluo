import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import {
  appendFileSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { attachVerification, recoverVerification, discoverVerification, retirePreviousBoot, startVerification, statusVerification } from './verification-run.mjs';

const ENTRY = fileURLToPath(new URL('./verification-run.mjs', import.meta.url));
const TIMEOUT = 20_000;

async function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-vr-')));
  const worktree = join(root, 'source');
  const sibling = join(root, 'sibling');
  const directory = join(root, 'state');
  const toolBin = join(root, 'bin');
  const count = join(root, 'executions');
  const input = join(root, 'prepared-dependencies');
  const packagePath = join(worktree, 'package.json');
  mkdirSync(join(worktree, 'tooling/ci'), { recursive: true });
  mkdirSync(toolBin);
  symlinkSync(process.execPath, join(toolBin, 'node'));
  writeFileSync(count, '');
  writeFileSync(input, 'prepared input');
  writeFileSync(packagePath, JSON.stringify({ packageManager: 'pnpm@10.4.1',
    scripts: { 'test:node': 'node --test suite.test.mjs' } }));
  writeFileSync(join(worktree, 'tooling/ci/environment.lock.json'),
    JSON.stringify({ node: { primary: { version: process.versions.node } } }));
  writeFileSync(join(worktree, 'suite.test.mjs'), '');
  // Tests exercise the real detached lifecycle with an isolated fixed-argv stand-in for pnpm.
  writeFileSync(join(toolBin, 'pnpm'), `#!/usr/bin/env node
const [,, ...args] = process.argv;
if (args[0] === '--version') {
  process.stdout.write('10.4.1\\n');
} else {
  if (args.length !== 1 || args[0] !== 'test:node') throw Error('Unexpected argv');
  require('node:fs').appendFileSync(process.env.VR_COUNT, 'run\\n');
  process.stdout.write('whole stdout\\n');
  if (process.env.VR_MODE === 'fail') {
    process.stderr.write('Cannot connect to the Docker daemon\\n');
    process.exitCode = 17;
  }
  if (process.env.VR_MODE === 'hold') {
    const socket = require('node:net').connect(Number(process.env.VR_PORT), '127.0.0.1');
    socket.resume();
  }
}
`, { mode: 0o700 });
  const env = {
    ...process.env,
    PATH: `${toolBin}${delimiter}${process.env.PATH}`,
    npm_config_manage_package_manager_versions: 'false',
    VR_COUNT: count,
  };
  const git = (...args) => execFileSync('git', args, { cwd: worktree, env, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init');
  git('add', '.');
  function commit(message) {
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=/dev/null',
      'commit', '--no-gpg-sign', '-m', message);
  }
  commit('fixture');
  git('worktree', 'add', '--detach', sibling);
  const server = createServer();
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    for (const socket of sockets) { socket.destroy(); }
    if (server.listening) { await new Promise((done) => server.close(done)); }
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  env.VR_PORT = String(server.address().port);
  const params = { worktree, contract_sha256: 'a'.repeat(64), inputs: [input], reuse: true };
  const start = (options = {}, environment = {}) => startVerification(
    { ...params, ...options }, directory, { ...env, ...environment },
  );
  return {
    worktree, sibling, directory, input, env, packagePath, toolBin, git, commit, params, server, start,
    executions: () => readFileSync(count, 'utf8').split('\n').filter(Boolean).length,
    async settle(id) {
      const result = await attachVerification(id, TIMEOUT / 2, directory);
      assert.equal(statusVerification(undefined, directory).status, 'idle', `Host slot did not release: ${JSON.stringify(result)}`);
      assert.equal(JSON.parse(readFileSync(join(result.run_directory, 'released.json'))).id, id);
      return result;
    },
  };
}

test('start: competing worktrees and observer timeout -> one detached command remains attachable', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const connected = once(f.server, 'connection');
  const launch = async (worktree) => {
    const source = `
      import { startVerification } from ${JSON.stringify(new URL('./verification-run.mjs', import.meta.url).href)};
      const result = await startVerification(${JSON.stringify({ ...f.params, worktree })}, ${JSON.stringify(f.directory)});
      process.stdout.write(JSON.stringify(result));
    `;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...f.env, VR_MODE: 'hold' }, encoding: 'utf8',
    });
    return JSON.parse(stdout);
  };

  const launchers = await Promise.all([launch(f.worktree), launch(f.sibling)]);
  const first = launchers.find(({ status }) => status === 'started');
  const other = launchers.find(({ status }) => status === 'busy');
  // Both launchers have exited before this observer attaches.
  const [socket] = await connected;
  const same = await f.start({ worktree: first.execution.worktree }, { VR_MODE: 'hold' });
  const observed = await attachVerification(first.id, 5, f.directory);
  const selector = { ...first.execution, id: first.id };
  const timed = await recoverVerification(selector, 5, f.directory);
  assert.equal(timed.observer_timed_out, true);
  assert.equal(timed.resume[2], first.id);
  const reconnected = recoverVerification(selector, TIMEOUT, f.directory);
  socket.end();
  const settled = await f.settle(first.id);

  assert.equal(first.status, 'started');
  assert.deepEqual([same.status, same.id], ['reattach', first.id]);
  assert.deepEqual([other.status, other.id], ['busy', first.id]);
  assert.equal(observed.observer_timed_out, true);
  assert.equal(observed.status, 'running');
  const result = await reconnected;
  assert.equal(result.observation, 'recorded-command-close');
  assert.equal(result.exit_code, 0);
  assert.equal(result.signal, null);
  assert.equal((await recoverVerification({ ...selector, head_sha: 'f'.repeat(40) }, 5, f.directory)).status, 'not-found');
  appendFileSync(result.evidence.stderr.path, 'tampered');
  assert.equal((await recoverVerification(selector, 5, f.directory)).status, 'unknown');
  assert.equal(settled.status, 'passed');
  assert.equal(readFileSync(settled.evidence.stdout.path, 'utf8'), 'whole stdout\n');
  assert.equal(f.executions(), 1);
});

test('recover: release notification lost -> authenticate command close before the observer deadline', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const connected = once(f.server, 'connection');
  const first = await f.start({}, { VR_MODE: 'hold' });
  const [socket] = await connected;
  const watch = fs.watch;
  // Keep the real filesystem and worker, but drop every change notification.
  fs.watch = path => watch(path, () => {});
  syncBuiltinESMExports();
  try {
    const recovered = recoverVerification({ ...first.execution, id: first.id }, TIMEOUT, f.directory);
    socket.end();

    const close = await recovered;
    assert.equal(close.observation, 'recorded-command-close');
    assert.equal(close.status, 'passed');
    assert.equal(f.executions(), 1);
  } finally {
    fs.watch = watch;
    syncBuiltinESMExports();
  }
});

test('start: matching success and changed input or contract -> reuse only matching execution', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const declaration = JSON.parse(readFileSync(f.packagePath, 'utf8'));

  const first = await f.settle((await f.start()).id);
  const reused = await f.start();
  appendFileSync(f.input, '\nchanged');
  const changedInput = await f.settle((await f.start()).id);
  const changedContract = await f.settle((await f.start({ contract_sha256: 'b'.repeat(64) })).id);
  const changedEnvironment = await f.settle((await f.start({}, { VR_UNRELATED: 'changed' })).id);
  appendFileSync(join(f.toolBin, 'pnpm'), '\n// Changed executable bytes\n');
  const changedTool = await f.settle((await f.start()).id);
  declaration.scripts['test:node'] = 'node --test suite.test.mjs tooling/ci/*.test.mjs';
  writeFileSync(f.packagePath, JSON.stringify(declaration));
  f.git('add', 'package.json');
  f.commit('changed HEAD and script');
  const changedHead = await f.settle((await f.start()).id);

  assert.equal(reused.reused, true);
  assert.equal(reused.id, first.id);
  for (const outcome of [changedInput, changedContract, changedEnvironment, changedTool, changedHead]) {
    assert.equal(outcome.status, 'passed');
    assert.notEqual(outcome.id, first.id);
  }
  assert.notEqual(changedHead.head_sha, first.head_sha);
  assert.equal(f.executions(), 6);
});

test('start: explicit fresh execution at the same key -> supersede the prior reusable pass', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const original = await f.settle((await f.start()).id);

  const fresh = await f.settle((await f.start({ reuse: false })).id);
  const next = await f.start();
  const settled = await f.settle(next.id);

  assert.equal(fresh.key, original.key);
  assert.equal(fresh.cacheable, false);
  assert.equal(next.status, 'started');
  assert.equal(settled.status, 'passed');
  assert.equal(f.executions(), 3);
});

test('start: old success with modified stream -> fail closed instead of reusing it', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const first = await f.settle((await f.start()).id);

  appendFileSync(first.evidence.stderr.path, 'altered');
  await assert.rejects(f.start(), /artifact is missing or changed/u);

  assert.equal(f.executions(), 1);
  assert.equal(statusVerification(undefined, f.directory).status, 'idle');
});

test('start: failure with host symptom -> hint is visible but failure is never reused', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);

  const failed = await f.settle((await f.start({}, { VR_MODE: 'fail' })).id);
  const idle = statusVerification(undefined, f.directory);
  const explicitRetry = await f.settle((await f.start({}, { VR_MODE: 'fail' })).id);

  assert.equal(failed.status, 'failed');
  assert.equal(failed.exit_code, 17);
  assert.deepEqual(idle.latest_infra_hint.categories, ['docker-daemon']);
  assert.equal(idle.latest_infra_hint.id, failed.id);
  assert.equal(explicitRetry.status, 'failed');
  assert.notEqual(explicitRetry.id, failed.id);
  assert.equal(f.executions(), 2);
});

test('status discovery: detached completion with no run ID -> verifies the released exact binding', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const selector = { worktree: f.worktree, head_sha: f.git('rev-parse', 'HEAD').toString().trim(),
    contract_sha256: f.params.contract_sha256 };
  const pass = await f.settle((await f.start({ reuse: false })).id);

  const discovered = discoverVerification(selector, f.directory);

  assert.equal(discovered.status, 'passed');
  assert.equal(discovered.id, pass.id);
  assert.equal(discovered.observation, 'recorded-command-close');
  assert.equal(discoverVerification({ ...selector, worktree: f.sibling }, f.directory).status, 'not-found');
  assert.equal(discoverVerification({ ...selector, contract_sha256: 'b'.repeat(64) }, f.directory).status, 'not-found');

  const failed = await f.settle((await f.start({}, { VR_MODE: 'fail' })).id);
  assert.equal(discoverVerification(selector, f.directory).status, 'failed');
  appendFileSync(failed.evidence.stderr.path, 'altered');
  const unconfirmed = discoverVerification(selector, f.directory);
  assert.equal(unconfirmed.status, 'unknown');
  assert.equal(unconfirmed.id, failed.id);
  assert.equal(f.executions(), 2);
});

test('status discovery: a newer active or unreleased run -> does not fall back to the old pass', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const selector = { worktree: f.worktree, head_sha: f.git('rev-parse', 'HEAD').toString().trim(),
    contract_sha256: f.params.contract_sha256 };
  await f.settle((await f.start()).id);
  const connected = once(f.server, 'connection');
  const current = await f.start({ reuse: false }, { VR_MODE: 'hold' });
  const [socket] = await connected;

  const running = discoverVerification(selector, f.directory);
  socket.end();
  const settled = await f.settle(current.id);
  rmSync(join(settled.run_directory, 'released.json'));
  const unreleased = discoverVerification(selector, f.directory);

  assert.deepEqual([running.status, running.id], ['running', current.id]);
  assert.deepEqual([unreleased.status, unreleased.id], ['unknown', current.id]);
});

test('start: input changes during a passing command -> incompatible completion stays non-reusable', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const connected = once(f.server, 'connection');
  const first = await f.start({}, { VR_MODE: 'hold' });
  const [socket] = await connected;

  appendFileSync(f.input, 'mutated');
  socket.end();
  const settled = await f.settle(first.id);

  assert.equal(settled.status, 'inputs-changed');
  assert.equal(settled.exit_code, 0);
  assert.equal(settled.cacheable, undefined);
});

test('previous boot: explicit retirement preserves missing completion as unknown', t => {
  const directory = mkdtempSync(join(tmpdir(), 'previous-boot-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const id = '12345678-1234-1234-1234-123456789abc';
  const run = join(directory, `run-${id}`);
  mkdirSync(run);
  const request = { version: 1, id, key: 'a'.repeat(64), identity: {}, boot: '01234567-0000-0000-0000-000000000000' };
  const bytes = JSON.stringify(request);
  writeFileSync(join(run, 'request.json'), bytes);
  writeFileSync(join(directory, 'active.json'), bytes);
  assert.equal(statusVerification(id, directory).previous_boot, true);
  assert.throws(() => retirePreviousBoot('wrong', directory), /previous boot/);
  assert.equal(retirePreviousBoot(id, directory).status, 'retired');
  assert.equal(statusVerification(undefined, directory).status, 'idle');
  assert.equal(statusVerification(id, directory).status, 'unknown');
  assert.equal(readFileSync(join(run, 'request.json'), 'utf8'), bytes);
});

test('start: unverifiable reservation -> hold the slot rather than starting another command', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  const connected = once(f.server, 'connection');
  const first = await f.start({}, { VR_MODE: 'hold' });
  const [socket] = await connected;
  const running = statusVerification(first.id, f.directory);
  assert.equal(running.status, 'running');
  assert.throws(() => retirePreviousBoot(first.id, f.directory), /previous boot/);
  const marker = join(running.run_directory, 'worker.json');
  const originalMarker = readFileSync(marker);
  // A non-existent PID models lost observation without racing OS-specific zombie reaping.
  writeFileSync(marker, JSON.stringify({ pid: 2_147_483_647 }));

  const unknown = await attachVerification(first.id, TIMEOUT / 2, f.directory);
  const retry = await f.start({}, { VR_MODE: 'hold' });
  writeFileSync(marker, originalMarker);
  socket.end();
  await f.settle(first.id);

  assert.equal(unknown.status, 'unknown');
  assert.equal(retry.status, 'reattach');
  assert.equal(retry.execution.status, 'unknown');
  assert.equal(f.executions(), 1);
});

test('start: untrusted command override or shell syntax -> no package script is launched', { timeout: TIMEOUT }, async (t) => {
  const f = await fixture(t);
  writeFileSync(f.packagePath, JSON.stringify({
    packageManager: 'pnpm@10.4.1', scripts: { 'test:node': 'node --test suite.test.mjs && echo unexpected' },
  }));
  f.git('add', 'package.json');
  f.commit('invalid command');

  const rejected = spawnSync(process.execPath, [ENTRY, 'start', '--command', 'echo unexpected'], { encoding: 'utf8' });
  await assert.rejects(f.start(), /Unsupported package\.json test:node/u);

  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Unexpected verification option/u);
  assert.equal(f.executions(), 0);
});
