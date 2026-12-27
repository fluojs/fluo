import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evidence } from './fixtures/evidence.mjs';
import { checkNodeInvocation } from './verification-node.mjs';
import { observeCommand } from './verification-observer.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const next = 'packages/platform-nextjs';
const http = 'tooling/benchmarks/http-comparison';
const react = 'tooling/benchmarks/react-app-comparison';

// Real package scripts and wrapper, reduced files and a local ready server.
// Do not run the unrelated install, build or browser steps of test:smoke.
test('pnpm Node owners: actual glob expansion, package cwd and tsx -> admit only the matching child', t => {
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
  put(`${react}/apps/fluo/dist/server/main.js`, `
    const server = require('node:http').createServer();
    server.listen(0, '127.0.0.1', () => process.stdout.write('BENCH_READY Listening on http://127.0.0.1:'+server.address().port+'\\n'));
  `);
  const command = (argv) => ({ executable: 'pnpm', argv });
  for (const [scope, argv, files] of [
    ['root', ['test:node'], ['tooling/ci/a.test.mjs', 'tooling/ci/z.test.mjs', 'packages/cli/scripts/t.test.mjs',
      'tooling/testing/redis-native-fixture.test.mjs', 'tooling/testing/node-runtime-floor.test.mjs',
      'tooling/testing/duplicate-module-safety.test.mjs', '.agents/skills/execute-lane/scripts/t.test.mjs']],
    ['next', ['--filter', '@fluojs/platform-nextjs', 'test:e2e'], [`${next}/e2e/next.test.mjs`]],
    ['httpBenchmark', ['--dir', http, '--ignore-workspace', 'test'], [`${http}/tests/one.test.mts`, `${http}/tests/two.test.mts`]],
    ['reactBenchmark', ['--dir', react, '--ignore-workspace', 'test:smoke'], [`${react}/tests/z.test.mjs`, `${react}/tests/evaluate.test.ts`]],
  ]) {
    for (const file of files) put(file, `import test from 'node:test';test('real case',()=>{});`);
    const actual = scope === 'reactBenchmark' ? [...argv.slice(0, -1), 'test'] : argv;
    const { result, observations } = observeCommand({ root, suites: [{ runner: 'node', scope, files }],
      binding: { taskId: 'probe', index: 0 } }, command(argv), observer =>
      spawnSync('pnpm', actual, { cwd: root, encoding: 'utf8', timeout: 30_000,
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...observer } }));
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(observations.length, 1);
    const [record] = observations;
    assert.deepEqual(record.cases.map(item => item.file).sort(), files.toSorted());

    const verify = child => checkNodeInvocation(child, command(argv), root);

    assert.doesNotThrow(() => verify(record));
    assert.throws(() => verify({ ...record, cwd: dirname(root) }), /invocation/u);
    assert.throws(() => verify({ ...record, argv: ['--test', 'unrelated.mjs'] }), /invocation/u);
    if (scope === 'httpBenchmark') assert.throws(() => verify({ ...record, argv: record.argv.slice(2) }), /invocation/u);
  }
});

for (const [profile, id, scope] of [
  ['pr', 'static', 'root'], ['pr', 'static', 'docs'], ['pr', 'packages-1', 'next'],
  ['pr', 'compatibility-floor-smoke', 'root'], ['extended', 'compatibility-next', 'root'],
]) {
  test(`pnpm ${id}/${scope}: rehashed unrelated child -> reject receipt and native aggregate`, t => {
    const fixture = evidence(t, { profile, changedFiles: ['tooling/ci/verification-node.test.mjs'] });
    const result = fixture.task(id);
    const record = result.observations.find(item => item.scope === scope);
    record.argv = ['--test', 'unrelated.mjs'];
    fixture.events(result, record);

    const checked = fixture.inspect(result);

    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /invocation/u);
    assert.throws(checked.native, /invocation/u);
  });
}
