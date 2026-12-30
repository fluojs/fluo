import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { arch, platform, release } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { baseline, output, routeEnv, trackedFiles, writeFixture, writeInputs } from './vite-plus-run-fixture.mjs';

const root = process.cwd();
const cli = join(root, 'packages/cli/bin/fluo.mjs');
const runtime = join(root, 'packages/runtime');
const http = join(root, 'packages/http');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

assert.equal(readJson(join(root, 'package.json')).name, 'fluo', 'Run from the Fluo repository root');
for (const built of ['cli/dist/cli.js', 'runtime/dist/index.js', 'http/dist/index.js']) {
  assert.ok(existsSync(join(root, 'packages', built)), `Prepare the workspace build: packages/${built}`);
}
const parent = join(root, '.omo/issue-4801');
mkdirSync(parent, { recursive: true });
const dir = mkdtempSync(join(parent, 'run-'));
const work = join(dir, 'workspace');
const logs = join(dir, 'logs');
mkdirSync(logs);
mkdirSync(join(work, 'packages/routes'), { recursive: true });
console.log(`Evidence: ${dir}`);

const env = {
  ...process.env,
  CI: '1',
  FLUO_NO_UPDATE_CHECK: '1',
  VP_REMOTE_CACHE: 'off',
  NO_COLOR: '1',
  XDG_CACHE_HOME: join(dir, 'xdg-cache'),
};
const put = (file, value) => writeFileSync(join(work, file), value);
const evidence = {
  root,
  workspace: work,
  host: { platform: platform(), arch: arch(), release: release(), node: process.version, executable: process.execPath },
  env: {
    CI: env.CI,
    FLUO_NO_UPDATE_CHECK: env.FLUO_NO_UPDATE_CHECK,
    VP_REMOTE_CACHE: env.VP_REMOTE_CACHE,
    NO_COLOR: env.NO_COLOR,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME,
  },
  startedAt: new Date().toISOString(),
  commands: [],
  outcome: 'incomplete',
};
const receipt = () => writeFileSync(join(dir, 'summary.json'), json(evidence));
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

function run(name, argv, options = {}) {
  const cwd = options.cwd ?? work;
  const extra = options.env ?? {};
  const start = performance.now();
  const result = spawnSync(argv[0], argv.slice(1), { cwd, env: { ...env, ...extra } });
  const ms = Math.round((performance.now() - start) * 10) / 10;
  const stdout = join(logs, `${name}.stdout`);
  const stderr = join(logs, `${name}.stderr`);
  writeFileSync(stdout, result.stdout ?? '');
  writeFileSync(stderr, result.stderr ?? '');
  const row = {
    name,
    cwd,
    command: argv.map(quote).join(' '),
    env: extra,
    status: result.status,
    signal: result.signal,
    ms,
    stdout,
    stderr,
  };
  evidence.commands.push(row);
  receipt();
  if (result.error) throw result.error;
  return { row, out: readFileSync(stdout, 'utf8'), err: readFileSync(stderr, 'utf8') };
}

function setupCommand(name, argv, cwd) {
  const { row, out, err } = run(name, argv, { cwd });
  assert.equal(row.status, 0, `${name}: ${err}\n${out}`);
  return out.trim();
}

const vp = join(work, 'node_modules/.bin/vp');
const outPath = join(work, output);
function trial(name, expectations) {
  const { mode, expectedCache, expectedPath } = expectations;
  rmSync(outPath, { force: true });
  assert.equal(existsSync(outPath), false);
  const { row, out, err } = run(
    name,
    [
      vp,
      'run',
      mode === 'uncached' ? '--no-cache' : '--cache',
      '--remote-cache',
      'off',
      '-vv',
      mode === 'omitted' ? 'inspect-omitted-env' : 'inspect-routes',
    ],
    { env: { [routeEnv]: expectations.environment } },
  );
  const log = `${out}\n${err}`;
  const matched = /\bcache (hit|miss|disabled)\b/i.exec(log);
  row.cache = matched?.[1]?.toLowerCase() ?? 'unreported';
  row.outputAbsentBefore = true;
  row.outputs = [];
  if (existsSync(outPath)) {
    const bytes = readFileSync(outPath);
    const saved = join(logs, `${name}.routes.json`);
    writeFileSync(saved, bytes);
    row.outputs.push({ path: outPath, saved, bytes: bytes.length, sha256: sha(bytes), routes: JSON.parse(bytes) });
  }
  receipt();
  assert.ok([expectedCache].flat().includes(row.cache), `${name}: expected ${expectedCache}, got ${row.cache}\n${log}`);
  assert.equal(row.signal, null);
  assert.equal(row.status, expectedPath === null ? 1 : 0, `${name}: ${log}`);
  if (expectedPath === null) {
    assert.match(log, /issue-4801 controlled application import failure/);
    assert.deepEqual(row.outputs, []);
    return undefined;
  }
  assert.deepEqual(readdirSync(join(work, 'out')), ['routes.json']);
  assert.equal(row.outputs.length, 1);
  const artifact = row.outputs[0];
  assert.deepEqual(
    artifact.routes.map(({ method, path }) => [method, path]),
    [['GET', expectedPath]],
  );
  return artifact.sha256;
}

try {
  evidence.head = setupCommand('git-head', ['git', 'rev-parse', 'HEAD'], root);
  evidence.pnpm = setupCommand('pnpm-version', ['pnpm', '--version'], root);
  evidence.fluo = setupCommand('fluo-version', [process.execPath, cli, '--version', '--no-update-check'], root);
  writeFixture(put, { cli, pnpm: evidence.pnpm });
  // Retain the actual resolved pnpm lockfile in this run's evidence.
  setupCommand('install', ['pnpm', 'install', '--no-frozen-lockfile', '--store-dir', join(dir, 'store')], work);
  mkdirSync(join(work, 'node_modules/@fluojs'));
  symlinkSync(runtime, join(work, 'node_modules/@fluojs/runtime'));
  symlinkSync(http, join(work, 'node_modules/@fluojs/http'));
  evidence.vp = setupCommand('vp-version', [vp, '--version'], work);
  assert.equal(readJson(join(work, 'node_modules/vite-plus/package.json')).version, '1.12.0');
  const lock = readFileSync(join(work, 'pnpm-lock.yaml'), 'utf8');
  const apply = (inputs) => writeInputs(put, lock, inputs);
  const keys = ({ environment }) => ({
    files: Object.fromEntries(trackedFiles.map((path) => [path, sha(readFileSync(join(work, path)))])),
    env: { [routeEnv]: environment },
  });
  const pathOf = ({ source, config, environment, dependency }) => `/${source}/${config}/${environment}/${dependency}`;
  const changedKeys = (before, after) => [
    ...Object.keys(after.files).filter((path) => after.files[path] !== before.files[path]),
    ...Object.keys(after.env).filter((key) => after.env[key] !== before.env[key]),
  ];
  const check = (name, inputs, mode, expectedCache, expectedPath = pathOf(inputs)) =>
    trial(name, { mode, expectedCache, expectedPath, environment: inputs.environment });
  apply(baseline);
  const baselineKeys = keys(baseline);
  evidence.baselineKeys = baselineKeys;
  const base = check('cold', baseline, 'cached', 'miss');
  for (let i = 1; i <= 3; i += 1) {
    assert.equal(check(`warm-${i}`, baseline, 'cached', 'hit'), base);
    assert.equal(check(`uncached-${i}`, baseline, 'uncached', 'disabled'), base);
  }

  const cases = [
    ['source', { source: 'edit' }, 'app.mjs'],
    ['config', { config: 'settings' }, 'route.config.json'],
    ['env', { environment: 'other' }, routeEnv],
    ['lockfile', { lockChange: true }, 'pnpm-lock.yaml'],
    ['dependency', { dependency: 'linked' }, 'packages/routes/index.mjs'],
    ['repair', { source: 'repaired' }, 'app.mjs'],
  ];
  for (const [name, changes, expectedKey] of cases) {
    apply(baseline);
    assert.equal(check(`${name}-baseline`, baseline, 'cached', ['hit', 'miss']), base);
    if (name === 'repair') {
      const failure = { ...baseline, fails: true };
      apply(failure);
      const failureKeys = keys(failure);
      assert.deepEqual(changedKeys(baselineKeys, failureKeys), ['app.mjs']);
      writeFileSync(join(logs, 'failure.inputs.json'), json(failureKeys));
      assert.equal(check('failure-first', failure, 'cached', 'miss', null), undefined);
      assert.equal(check('failure-repeat', failure, 'cached', 'miss', null), undefined);
      assert.equal(check('failure-uncached', failure, 'uncached', 'disabled', null), undefined);
      apply(baseline);
      assert.equal(check('revert-after-failure', baseline, 'cached', ['hit', 'miss']), base);
    }
    const inputs = { ...baseline, ...changes };
    apply(inputs);
    const observed = keys(inputs);
    assert.deepEqual(changedKeys(baselineKeys, observed), [expectedKey]);
    writeFileSync(join(logs, `${name}.inputs.json`), json(observed));
    const miss = check(`${name}-miss`, inputs, 'cached', 'miss');
    assert.equal(check(`${name}-restore`, inputs, 'cached', 'hit'), miss);
    assert.equal(check(`${name}-uncached`, inputs, 'uncached', 'disabled'), miss);
    if (name === 'lockfile') assert.equal(miss, base);
    else assert.notEqual(miss, base);
  }

  // Deliberately wrong key: a stale hit must be visible to the route/byte oracle.
  apply(baseline);
  assert.equal(check('omitted-prime', baseline, 'omitted', 'miss'), base);
  const changedEnv = { ...baseline, environment: 'other' };
  assert.equal(check('omitted-stale', changedEnv, 'omitted', 'hit', pathOf(baseline)), base);
  assert.notEqual(check('omitted-oracle', changedEnv, 'uncached', 'disabled'), base);
  evidence.outcome = 'passed';
} finally {
  evidence.finishedAt = new Date().toISOString();
  receipt();
}
