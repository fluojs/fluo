import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { evidence } from './fixtures/evidence.mjs';
import { digest, validateReceipt } from './local-verification.mjs';
import { resultInventory } from './verification-files.mjs';
import { observeCommand } from './verification-observer.mjs';
import { produceWorkflowResult, workflowDirectories } from './verification-workflow.mjs';

test('host launch: rebinding the receipt and result cannot move the recorded launch or its commands', (t) => {
  const fixture = evidence(t, { changedFiles: ['docs/guide.md'] });
  const { receipt, output } = fixture;
  const host = receipt.hostChecks;
  const path = 'host-launch.json';
  const launch = JSON.parse(readFileSync(join(output, path)));
  const moved = new Date(Date.parse(receipt.startedAt) - 1).toISOString();
  const reject = (reason) => {
    const { local, native, matches } = fixture.inspect(host);
    assert.equal(local.valid, false);
    assert.match(local.reason, reason);
    assert.equal(matches, false);
    assert.throws(native, reason);
  };

  receipt.startedAt = moved;
  host.startedAt = moved;
  reject(/host launch/u);

  fixture.rewrite(host, path, JSON.stringify({ ...launch, startedAt: moved }));
  reject(/command origin host:0/u);

  const command = 'host-0-command.json';
  const stamp = JSON.parse(readFileSync(join(output, command)));
  stamp.launchDigest = digest(readFileSync(join(output, path)));
  fixture.rewrite(host, command, JSON.stringify(stamp));
  reject(/host launch in reporter/u);

  // The event envelope now agrees. Only the original log still differs.
  const [report] = host.observations;
  report.launchStartedAt = moved;
  fixture.events(host, report);
  const stream = fixture.inspect(host);
  assert.equal(stream.local.valid, false);
  assert.match(stream.local.reason, /Node inventory/u);
  assert.throws(stream.native, /Node inventory/u);
});

test('local launch: relabeling a Linux task cannot reissue its silent command original', (t) => {
  const fixture = evidence(t, { changedFiles: ['docs/guide.md'] });
  const task = fixture.task('static');
  const report = task.observations.find((item) => item.scope === 'docs');
  const original = readFileSync(join(fixture.output, task.logs[report.index].path));
  fixture.capture(task, 0, { stdout: '', stderr: '' });
  const launch = task.launchDigest;
  assert.equal(fixture.inspect(task).local.valid, true);

  task.launchDigest = digest('another launch');
  const reject = (reason) => {
    const changed = fixture.inspect(task);
    assert.equal(changed.matches, false);
    assert.match(changed.local.reason, reason);
    assert.throws(changed.native, reason);
  };
  reject(/source static/u);
  report.launchDigest = task.launchDigest;
  fixture.events(task, report);
  reject(/Node inventory/u);
  fixture.capture(task, report.index, { stdout: fixtureMarker(report), stderr: '' });
  reject(/command origin static:0/u);

  task.launchDigest = launch;
  report.launchDigest = launch;
  fixture.events(task, report);
  fixture.capture(task, report.index, { stdout: original, stderr: '' });
  const restored = fixture.inspect(task);
  assert.equal(restored.local.valid, true);
  assert.doesNotThrow(restored.native);
});

test('ordinary commands: rehashing an equal-length replacement cannot issue a worker original', (t) => {
  const fixture = evidence(t, { changedFiles: ['docs/guide.md'], attempt: '842:2' });
  const task = fixture.task('static');
  const host = fixture.receipt.hostChecks;
  const index = task.commands.findIndex((item) => item.command.argv.includes('verify:platform-consistency-governance'));
  const expectedOrigin = new RegExp(`command origin static:${index}$`, 'u');
  const log = task.logs[index];
  const original = readFileSync(join(fixture.output, log.path));
  const stamp = `static-${index}-command.json`;
  const bytes = readFileSync(join(fixture.output, stamp));
  assert.equal(JSON.parse(bytes).log.digest, digest(original));
  const publish = (result) => (directory) => {
    for (const file of [...result.logs, ...result.reports])
      cpSync(join(fixture.output, file.path), join(directory, file.path));
    writeFileSync(join(directory, `${result.taskId ?? 'host-checks'}.json`), JSON.stringify(result));
    return directory;
  };
  const root = dirname(fixture.output);
  const download = join(root, 'download');
  const binding = { task: 'static', attempt: task.attempt, planDigest: task.planDigest };
  const plan = {
    ...binding,
    semanticDigest: task.planDigest,
    hostChecks: host.commands.map((row) => row.command),
    tasks: [{ id: 'static', commands: task.commands.map((row) => row.command) }],
  };
  const directory = produceWorkflowResult(download, binding, publish(task));
  produceWorkflowResult(download, { ...binding, task: 'host-checks' }, publish(host));
  const verify = () => {
    publish(task)(directory);
    const seal = join(directory, 'producer.json');
    const producer = JSON.parse(readFileSync(seal));
    writeFileSync(seal, JSON.stringify({ ...producer, files: resultInventory(directory, true) }));
    return workflowDirectories(plan, download);
  };

  for (const path of [log.path, stamp]) {
    const replacement =
      path === log.path ? Buffer.alloc(original.length, 65) : JSON.stringify({ ...JSON.parse(bytes), exitCode: 1 });
    fixture.rewrite(task, path, replacement);
    const checked = fixture.inspect(task);

    assert.equal(validateReceipt(fixture.receipt).valid, false);
    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, expectedOrigin);
    assert.throws(checked.native, expectedOrigin);
    assert.throws(() => produceWorkflowResult(join(root, 'new'), binding, publish(task)), expectedOrigin);
    assert.throws(verify, expectedOrigin);
    fixture.rewrite(task, path, path === log.path ? original : bytes);
  }
  const restored = fixture.inspect(task);
  assert.equal(restored.local.valid, true, restored.local.reason);
  assert.equal(restored.matches, true);
  assert.doesNotThrow(restored.native);
  assert.equal(verify().get('static'), directory);
});

for (const [id, owner, runner] of [
  ['static', 'static', 'node'],
  ['build', 'compatibility-floor-1', 'vitest'],
  ['static', 'studio', 'playwright'],
  ['build', 'native-bun', 'bun'],
]) {
  test(`origin ${id}: empty non-test output is valid but a ${runner} stream is not`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task(id);
    const index = task.commands.findIndex((item) => item.command.argv[0] === (id === 'static' ? 'lint' : 'build'));
    const path = task.logs[index].path;
    fixture.capture(task, index, { stdout: '', stderr: '' });
    const empty = fixture.inspect(task);
    assert.equal(empty.local.valid, true);
    assert.equal(empty.native().length, fixture.receipt.taskResults.length);
    const from = fixture.task(owner);
    const source = from.logs[from.observations.find((report) => report.runner === runner).index];
    fixture.rewrite(task, path, readFileSync(join(fixture.output, source.path)));

    const checked = fixture.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /inventory/u);
    assert.throws(checked.native, /inventory/u);
  });
}

test('Bun: version only on stdout and test summary on stderr -> retain observed runtime, not requested version', () => {
  const command = { executable: 'bun', argv: ['test', 'probe.test.mjs'], runtimeVersion: '1.4.0' };
  const capture = {
    status: 0,
    stdout: 'bun test v1.2.3 (8c4d3ff8)\n',
    stderr:
      '\nprobe.test.mjs:\n(pass) real bun case\n\n 1 pass\n 0 fail\n 1 expect() calls\nRan 1 tests across 1 files. [37.00ms]\n',
  };

  const { observations } = observeCommand(
    { root: process.cwd(), suites: [{ runner: 'bun' }], binding: {} },
    command,
    () => capture,
  );

  assert.equal(observations[0].runtime, '1.2.3');
  assert.deepEqual(
    observations[0].cases.map((item) => item.name),
    ['real bun case'],
  );
});

// Even rebinding every outer byte reference must not turn a different
// execution's unchanged reporter stream into this task's stream.
for (const [id, scope, reason] of [
  ['static', 'root', /Node inventory/u],
  ['studio', 'studio', /Playwright inventory/u],
  ['native-bun', 'native', /Bun inventory/u],
  ['compatibility-floor-1', 'workspace', /Vitest inventory/u],
]) {
  test(`origin ${id}: swap prior attempt log with identical cases -> reject rehashed references`, (t) => {
    const current = evidence(t);
    const prior = evidence(t);
    const task = current.task(id);
    const report = task.observations.find((item) => item.scope === scope);
    const path = task.logs[report.index].path;
    assert.notEqual(task.attempt, prior.task(id).attempt);
    assert.deepEqual(report.cases, prior.task(id).observations.find((item) => item.scope === scope).cases);
    const bytes = readFileSync(join(prior.output, path));
    current.rewrite(task, path, bytes);

    const checked = current.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, reason);
    assert.throws(checked.native, reason);
  });
}

for (const swap of ['log', 'log and events', 'log and rebound events']) {
  test(`origin compatibility: swap ${swap} between equal shards on different runtimes -> no success`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task('compatibility-floor-1');
    const foreign = fixture.task('compatibility-next-1');
    const [report] = task.observations;
    const [donor] = foreign.observations;
    assert.deepEqual(report.cases, donor.cases);
    assert.notEqual(report.runtime, donor.runtime);
    fixture.rewrite(
      task,
      task.logs[report.index].path,
      readFileSync(join(fixture.output, foreign.logs[donor.index].path)),
    );
    if (swap !== 'log') {
      const row = structuredClone(donor);
      if (swap === 'log and rebound events')
        Object.assign(row, {
          taskId: report.taskId,
          runtime: report.runtime,
          argv: report.argv,
          commandDigest: report.commandDigest,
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
