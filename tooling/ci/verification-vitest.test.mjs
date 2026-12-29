import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evidence } from './fixtures/evidence.mjs';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { digest } from './local-verification.mjs';
import { observeCommand } from './verification-observer.mjs';
import { verifyRunnerOutput } from './verification-executions.mjs';

for (const scope of ['workspace', 'typegen'])
  test(`Vitest ${scope}: implicit env affects execution, not collection`, (t) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-mode-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(new URL('../../node_modules', import.meta.url).pathname, join(root, 'node_modules'));
    const workspace = scope === 'workspace';
    const cwd = workspace ? root : join(root, 'packages/cli');
    mkdirSync(join(cwd, 'src'), { recursive: true });
    const file = 'src/conditional.test.mjs';
    if (workspace) {
      mkdirSync(join(root, 'tooling/ci'), { recursive: true });
      writeFileSync(
        join(root, 'tooling/ci/local-verification-manifest.json'),
        JSON.stringify({ testProjects: { examples: { include: [file], exclude: [] } } }),
      );
      writeFileSync(
        join(root, 'vitest.config.mjs'),
        `export default {test:{projects:[{extends:true,test:{name:'examples',include:['${file}']}}]}};`,
      );
    }
    writeFileSync(
      join(cwd, file),
      `
    import { test } from 'vitest';
    import { writeFileSync } from 'node:fs';
    test('baseline', () => {});
    if (import.meta.env.VITE_REDUCED !== '1') test('required', () => writeFileSync('ran', 'yes'));`,
    );
    const command = { executable: 'pnpm', cwd, argv: ['vitest', 'run', file] };
    const execute = () => {
      const { observations, result } = observeCommand(
        { root, binding: { index: 0, taskId: 'native-web' }, suites: [{ runner: 'vitest', scope, files: [file] }] },
        command,
        (observer) =>
          spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), ...command.argv.slice(1)], {
            cwd,
            env: { ...process.env, ...observer, NODE_TEST_CONTEXT: undefined, VITE_REDUCED: undefined },
            encoding: 'utf8',
            timeout: 30_000,
          }),
      );
      assert.equal(result.status, 0, result.stderr);
      return () => verifyRunnerOutput(observations, command, [result.stderr]);
    };
    assert.doesNotThrow(execute());
    rmSync(join(cwd, 'ran'));
    writeFileSync(join(cwd, '.env.test'), 'VITE_REDUCED=1\n');

    const reduced = execute();

    assert.equal(existsSync(join(cwd, 'ran')), false);
    assert.throws(reduced, /Vitest inventory selection/u);
    rmSync(join(cwd, '.env.test'));
    assert.doesNotThrow(execute());
    assert.equal(readFileSync(join(cwd, 'ran'), 'utf8'), 'yes');
  });

test('Vitest: dynamic registrations survive clean config, not a hidden reduction or same-case JSON swap', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-source-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(new URL('../../node_modules', import.meta.url).pathname, join(root, 'node_modules'));
  const file = 'dynamic.test.mjs';
  const output = join(root, 'native.json');
  writeFileSync(
    join(root, file),
    `
    import { test } from 'vitest';
    for (const label of ['mandatory', 'node-' + process.versions.node]) {
      if (!process.env.SELECT_FIRST || label === 'mandatory') test(label, () => {});
    }`,
  );
  const command = {
    executable: 'pnpm',
    cwd: root,
    argv: ['vitest', 'run', file, '--reporter=json', '--reporter=default', `--outputFile=${output}`],
  };
  const execute = (attempt) => {
    const { observations, result } = observeCommand(
      {
        root,
        binding: { index: 0, taskId: 'native-web', attempt },
        suites: [{ runner: 'vitest', scope: 'workspace', files: [file] }],
      },
      command,
      (observer) =>
        spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), ...command.argv.slice(1)], {
          cwd: root,
          env: { ...process.env, ...observer, NODE_TEST_CONTEXT: undefined },
          encoding: 'utf8',
          timeout: 30_000,
        }),
    );
    assert.equal(result.status, 0, result.stderr);
    const [report] = observations;
    const bytes = readFileSync(output);
    assert.equal(report.nativeDigest, digest(bytes));
    return { report, verify: () => verifyRunnerOutput(observations, command, [result.stderr]) };
  };
  const current = execute('901:1');
  const other = execute('901:2');
  current.verify();
  other.verify();
  assert.deepEqual(current.report.cases.map((item) => item.name).sort(), [
    'mandatory',
    `node-${process.versions.node}`,
  ]);
  assert.deepEqual(current.report.cases, other.report.cases);
  assert.notEqual(current.report.nativeDigest, other.report.nativeDigest);

  current.report.nativeDigest = other.report.nativeDigest;
  writeFileSync(join(root, 'vitest.config.mjs'), `process.env.SELECT_FIRST = '1'; export default {};`);
  const narrowed = execute('901:3');

  assert.throws(current.verify, /Vitest inventory/u);
  assert.deepEqual(
    narrowed.report.cases.map((item) => item.name),
    ['mandatory'],
  );
  assert.deepEqual(narrowed.report.selection, other.report.selection);
  assert.throws(narrowed.verify, /Vitest inventory selection/u);
});

test('Vitest: same names, IDs and command interval with different native bytes -> both consumers reject', (t) => {
  const fixture = evidence(t);
  const task = fixture.task('compatibility-floor-1');
  const [report] = task.observations;
  const path = `${task.taskId}-vitest.json`;
  const native = JSON.parse(readFileSync(join(fixture.output, path)));
  native.testResults[0].endTime += 0.5;
  report.nativeDigest = fixture.rewrite(task, path, JSON.stringify(native));
  fixture.events(task, report);

  const checked = fixture.inspect(task);

  assert.equal(checked.local.valid, false);
  assert.match(checked.local.reason, /Vitest inventory/u);
  assert.throws(checked.native, /Vitest inventory/u);
});

for (const defect of ['missing', 'duplicate', 'different title']) {
  test(`Vitest: ${defect} independent selection with matching events and marker -> reject`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task('native-web');
    const report = task.observations.find((item) => item.runner === 'vitest');
    switch (defect) {
      case 'missing':
        delete report.selection;
        break;
      case 'duplicate':
        report.selection.push(report.selection[0]);
        break;
      case 'different title':
        report.selection[0][2] += ' second';
        break;
    }
    fixture.events(task, report);
    fixture.rewrite(task, task.logs[report.index].path, fixtureMarker(report));

    const checked = fixture.inspect(task);

    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    assert.throws(checked.native, /Vitest inventory selection/u);
  });
}
