import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evidence } from './fixtures/evidence.mjs';
import { checkExclusions, checkNodeInvocation } from './verification-node.mjs';
import { observeCommand } from './verification-observer.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const next = 'packages/platform-nextjs';
const http = 'tooling/benchmarks/http-comparison';
const react = 'tooling/benchmarks/react-app-comparison';

test('Node: real nested suite skip, todo and active focus cannot hide behind a passing sibling', (t) => {
  const fixture = evidence(t);
  const host = fixture.receipt.hostChecks;
  const root = realpathSync(host.checkout);
  const { command } = host.commands[0];
  const file = join(root, command.argv[1]);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `
    import { describe, test } from 'node:test';
    const mode = process.env.PROBE_MODE;
    test('baseline', () => {});
    describe('outer', () => describe('required', {
      skip: mode === 'skip', todo: mode === 'todo', only: mode === 'focus',
    }, () => test('nested leaf', { skip: mode === 'leaf' }, t => {
      if (mode === 'empty skip') return t.skip('');
      if (mode === 'empty todo') return t.todo('');
    })));
    if (mode === 'siblings') {
      for (const family of ['A', 'B']) describe(family, () => describe('inner', () => test('same', () => {})));
      test('parent', { concurrency: true }, async t => {
        await Promise.all([1, 2].map(() => t.test('same', () => {})));
      });
    }
  `,
  );
  host.root = root;
  host.driver = { node: process.version, platform: process.platform, arch: process.arch };
  const { headSha, treeSha, attempt, planDigest } = host;
  const binding = {
    taskId: 'host',
    index: 0,
    headSha,
    treeSha,
    attempt,
    planDigest,
    launchStartedAt: host.startedAt,
    commandStartedAt: host.commands[0].startedAt,
  };
  for (const mode of ['normal', 'skip', 'todo', 'leaf', 'empty skip', 'empty todo', 'focus', 'siblings', 'restored']) {
    const { result, observations } = observeCommand(
      { root, binding, suites: [{ runner: 'node', scope: 'host' }] },
      command,
      (env) =>
        spawnSync(process.execPath, command.argv, {
          cwd: root,
          encoding: 'utf8',
          timeout: 20_000,
          env: {
            ...process.env,
            ...env,
            PROBE_MODE: mode,
            NODE_TEST_CONTEXT: undefined,
            NODE_OPTIONS: env.NODE_OPTIONS + (mode === 'focus' ? ' --test-only' : ''),
          },
        }),
    );
    assert.equal(result.status, 0, result.stderr);
    host.observations = observations;
    const [report] = observations;
    fixture.events(host, report);
    fixture.capture(host, 0, result);

    const checked = fixture.inspect(host);

    if (mode === 'siblings') {
      assert.equal(report.count, 7);
      assert.equal(checked.local.valid, true, checked.local.reason);
      assert.equal(checked.matches, true);
      assert.equal(checked.native().length, fixture.receipt.taskResults.length);
      const siblings = report.cases.filter((item) => item.name === 'same');
      assert.equal(new Set(siblings.map((item) => item.id)).size, 4);
      if (process.version !== 'v24.11.0') {
        const ids = siblings.map((item) => JSON.parse(item.id));
        assert.equal(new Set(ids.map((id) => id[3])).size, 4);
        assert.equal(new Set(ids.map((id) => id[4])).size, 3);
      }
      const duplicate = structuredClone(report);
      duplicate.cases[1] = duplicate.cases[0];
      assert.throws(() => checkExclusions(duplicate), /case inventory/u);
      const missing = structuredClone(report);
      missing.groups.results.pop();
      assert.throws(() => checkExclusions(missing), /suite inventory/u);
      for (const field of ['passed', 'skipped', 'todo', 'tests', 'suites', 'failed', 'cancelled']) {
        const altered = structuredClone(report);
        altered.counts[field]++;
        assert.throws(() => checkExclusions(altered), /Node summary/u);
      }
    } else if (mode === 'normal' || mode === 'restored') {
      assert.equal(report.count, 2);
      assert.equal(checked.local.valid, true, checked.local.reason);
      assert.equal(checked.matches, true);
      assert.equal(checked.native().length, fixture.receipt.taskResults.length);
    } else {
      if (mode === 'skip')
        assert.deepEqual(
          report.cases.map((item) => item.name),
          ['baseline'],
        );
      if (mode.startsWith('empty ')) {
        const status = mode === 'empty skip' ? 'skipped' : 'todo';
        assert.equal(report.cases.find((item) => item.name === 'nested leaf').status, status);
        assert.equal(report.counts[status], 1);
        assert.equal(report.counts.passed, 1);
      }
      const reason =
        mode === 'focus'
          ? /invocation|ineligible skip/u
          : mode === 'empty todo'
            ? /todo/u
            : mode === 'leaf' || mode === 'empty skip'
              ? /ineligible skip/u
              : /Node suite inventory/u;
      assert.equal(checked.matches, false);
      assert.equal(checked.local.valid, false);
      assert.match(checked.local.reason, reason);
      assert.throws(checked.native, reason);
    }
  }
});

// Real package scripts and wrapper, reduced files and a local ready server.
// Do not run the unrelated install, build or browser steps of test:smoke.
test('pnpm Node owners: actual glob expansion, package cwd and tsx -> admit only the matching child', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'node-owners-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, bytes) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), bytes);
  };
  put('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  for (const dir of ['.', next, http, react]) {
    const { name, scripts, packageManager } = JSON.parse(readFileSync(join(repo, dir, 'package.json')));
    put(join(dir, 'package.json'), JSON.stringify({ name, scripts, packageManager }));
  }
  symlinkSync(join(repo, 'packages/cli/node_modules'), join(root, http, 'node_modules'), 'dir');
  put(`${react}/fixture/run-tests.mjs`, readFileSync(join(repo, react, 'fixture/run-tests.mjs')));
  put(
    `${react}/apps/fluo/dist/server/main.js`,
    `
    const server = require('node:http').createServer();
    server.listen(0, '127.0.0.1', () => process.stdout.write('BENCH_READY Listening on http://127.0.0.1:'+server.address().port+'\\n'));
  `,
  );
  const command = (argv) => ({ executable: 'pnpm', argv });
  for (const [scope, argv, files] of [
    [
      'root',
      ['test:node'],
      [
        'tooling/ci/a.test.mjs',
        'tooling/ci/z.test.mjs',
        'packages/cli/scripts/t.test.mjs',
        'tooling/testing/redis-native-fixture.test.mjs',
        'tooling/testing/node-runtime-floor.test.mjs',
        'tooling/testing/duplicate-module-safety.test.mjs',
        '.agents/skills/execute-lane/scripts/t.test.mjs',
      ],
    ],
    ['next', ['--filter', '@fluojs/platform-nextjs', 'test:e2e'], [`${next}/e2e/next.test.mjs`]],
    [
      'httpBenchmark',
      ['--dir', http, '--ignore-workspace', 'test'],
      [`${http}/tests/one.test.mts`, `${http}/tests/two.test.mts`],
    ],
    [
      'reactBenchmark',
      ['--dir', react, '--ignore-workspace', 'test:smoke'],
      [`${react}/tests/z.test.mjs`, `${react}/tests/evaluate.test.ts`],
    ],
  ]) {
    for (const file of files) put(file, `import test from 'node:test';test('real case',()=>{});`);
    const actual = scope === 'reactBenchmark' ? [...argv.slice(0, -1), 'test'] : argv;
    const { result, observations } = observeCommand(
      { root, suites: [{ runner: 'node', scope, files }], binding: { taskId: 'probe', index: 0 } },
      command(argv),
      (observer) =>
        spawnSync('pnpm', actual, {
          cwd: root,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...observer },
        }),
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(observations.length, 1);
    const [record] = observations;
    assert.deepEqual(record.cases.map((item) => item.file).sort(), files.toSorted());
    checkExclusions(record);

    const verify = (child) => checkNodeInvocation(child, command(argv), root);

    assert.doesNotThrow(() => verify(record));
    assert.throws(() => verify({ ...record, cwd: dirname(root) }), /invocation/u);
    assert.throws(() => verify({ ...record, argv: ['--test', 'unrelated.mjs'] }), /invocation/u);
    if (scope === 'httpBenchmark')
      assert.throws(() => verify({ ...record, argv: record.argv.slice(2) }), /invocation/u);
  }
});

for (const [profile, id, scope] of [
  ['pr', 'static', 'root'],
  ['pr', 'static', 'docs'],
  ['pr', 'packages-1', 'next'],
  ['pr', 'compatibility-floor-smoke', 'root'],
  ['extended', 'compatibility-next', 'root'],
]) {
  test(`pnpm ${id}/${scope}: rehashed unrelated child -> reject receipt and native aggregate`, (t) => {
    const fixture = evidence(t, { profile, changedFiles: ['tooling/ci/verification-node.test.mjs'] });
    const result = fixture.task(id);
    const record = result.observations.find((item) => item.scope === scope);
    record.argv = ['--test', 'unrelated.mjs'];
    fixture.events(result, record);

    const checked = fixture.inspect(result);

    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /invocation/u);
    assert.throws(checked.native, /invocation/u);
  });
}
