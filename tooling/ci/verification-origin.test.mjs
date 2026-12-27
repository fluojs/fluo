import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { evidence } from './fixtures/evidence.mjs';
import { observeCommand } from './verification-observer.mjs';

for (const [id, owner, runner] of [
  ['static', 'static', 'node'], ['build', 'compatibility-floor-1', 'vitest'],
  ['static', 'studio', 'playwright'], ['build', 'native-bun', 'bun'],
]) {
  test(`origin ${id}: empty non-test output is valid but a ${runner} stream is not`, t => {
    const fixture = evidence(t);
    const task = fixture.task(id);
    const index = task.commands.findIndex(item => item.command.argv[0] === (id === 'static' ? 'lint' : 'build'));
    const path = task.logs[index].path;
    fixture.rewrite(task, path, '');
    const empty = fixture.inspect(task);
    assert.equal(empty.local.valid, true);
    assert.equal(empty.native().length, fixture.receipt.taskResults.length);
    const from = fixture.task(owner);
    const source = from.logs[from.observations.find(report => report.runner === runner).index];
    fixture.rewrite(task, path, readFileSync(join(fixture.output, source.path)));

    const checked = fixture.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /inventory/u);
    assert.throws(checked.native, /inventory/u);
  });
}

test('Bun: version only on stdout and test summary on stderr -> retain observed runtime, not requested version', () => {
  const command = { executable: 'bun', argv: ['test', 'probe.test.mjs'], runtimeVersion: '1.4.0' };
  const capture = { status: 0, stdout: 'bun test v1.2.3 (8c4d3ff8)\n',
    stderr: '\nprobe.test.mjs:\n(pass) real bun case\n\n 1 pass\n 0 fail\n 1 expect() calls\nRan 1 tests across 1 files. [37.00ms]\n' };

  const { observations } = observeCommand({ root: process.cwd(), suites: [{ runner: 'bun' }], binding: {} }, command, () => capture);

  assert.equal(observations[0].runtime, '1.2.3');
  assert.deepEqual(observations[0].cases.map(item => item.name), ['real bun case']);
});

// Even rebinding every outer byte reference must not turn a different
// execution's unchanged reporter stream into this task's stream.
for (const [id, scope, reason] of [
  ['static', 'root', /Node inventory/u],
  ['studio', 'studio', /Playwright inventory/u],
  ['native-bun', 'native', /Bun inventory/u],
  ['compatibility-floor-1', 'workspace', /Vitest inventory/u],
]) {
  test(`origin ${id}: swap prior attempt log with identical cases -> reject rehashed references`, t => {
    const current = evidence(t);
    const prior = evidence(t);
    const task = current.task(id);
    const report = task.observations.find(item => item.scope === scope);
    const path = task.logs[report.index].path;
    assert.notEqual(task.attempt, prior.task(id).attempt);
    assert.deepEqual(report.cases, prior.task(id).observations.find(item => item.scope === scope).cases);
    const bytes = readFileSync(join(prior.output, path));
    current.rewrite(task, path, bytes);

    const checked = current.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, reason);
    assert.throws(checked.native, reason);
  });
}

for (const swap of ['log', 'log and events', 'log and rebound events']) {
  test(`origin compatibility: swap ${swap} between equal shards on different runtimes -> no success`, t => {
    const fixture = evidence(t);
    const task = fixture.task('compatibility-floor-1');
    const foreign = fixture.task('compatibility-next-1');
    const [report] = task.observations;
    const [donor] = foreign.observations;
    assert.deepEqual(report.cases, donor.cases);
    assert.notEqual(report.runtime, donor.runtime);
    fixture.rewrite(task, task.logs[report.index].path, readFileSync(join(fixture.output, foreign.logs[donor.index].path)));
    if (swap !== 'log') {
      const row = structuredClone(donor);
      if (swap === 'log and rebound events') Object.assign(row, {
        taskId: report.taskId, runtime: report.runtime, argv: report.argv, commandDigest: report.commandDigest,
      });
      task.observations[0] = row;
      fixture.events(task, row);
    }

    const checked = fixture.inspect(task);

    const reason = swap === 'log and events' ? /source compatibility-floor-1/u : /Vitest inventory/u;
    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, reason);
    assert.throws(checked.native, reason);
  });
}
