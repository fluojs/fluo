import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { evidence } from './fixtures/evidence.mjs';
import { digest } from './local-verification.mjs';
import { produceWorkflowResult, workflowDirectories } from './verification-workflow.mjs';

for (const path of ['host-checks.json', 'failure.json', 'static.partial.json',
  'static-diagnostics/source-0/host-checks.json', 'other-diagnostics/source-0/dev.log']) {
  test(`diagnostics: ${path} declared before sealing -> producer and independent download reject`, t => {
    const fixture = evidence(t, { attempt: '842:2' });
    const result = fixture.task('static');
    const bytes = JSON.stringify({ status: 'failed', attempt: 'previous', taskId: 'host-checks' });
    const download = join(dirname(fixture.output), 'download');
    const binding = { task: 'static', attempt: result.attempt, planDigest: result.planDigest };
    const plan = { attempt: result.attempt, semanticDigest: result.planDigest,
      tasks: [{ id: 'static', commands: result.commands.map(entry => entry.command) }],
      hostChecks: fixture.receipt.hostChecks.commands.map(entry => entry.command) };
    const publish = task => directory => {
      for (const ref of [...task.logs, ...task.reports]) {
        cpSync(join(fixture.output, ref.path), join(directory, ref.path));
      }
      writeFileSync(join(directory, `${task.taskId ?? 'host-checks'}.json`), JSON.stringify(task));
      return directory;
    };
    const contaminate = directory => {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      const mixed = { ...result, diagnostics: [{ path, digest: digest(bytes), size: bytes.length }] };
      writeFileSync(join(directory, 'static.json'), JSON.stringify(mixed));
    };
    const dir = produceWorkflowResult(download, binding, publish(result));
    produceWorkflowResult(download, { ...binding, task: 'host-checks' }, publish(fixture.receipt.hostChecks));
    assert.equal(workflowDirectories(plan, download).get('static'), dir);
    contaminate(dir);
    const stamp = join(dir, 'producer.json');
    const producer = JSON.parse(readFileSync(stamp));
    producer.files = [...producer.files.map(([name]) => name), path].sort().map(name =>
      [name, digest(readFileSync(join(dir, name)))]);
    writeFileSync(stamp, JSON.stringify(producer));

    const before = () => produceWorkflowResult(join(download, '..', 'before'), binding, directory => {
      publish(result)(directory);
      contaminate(directory);
    });

    assert.throws(() => workflowDirectories(plan, download), /diagnostic|ownership/u);
    assert.throws(before, /diagnostic|ownership/u);
  });
}

test('diagnostics: cancelled result assigned to a passing task -> local and native consumption reject', t => {
  const fixture = evidence(t);
  const task = fixture.task('static');
  const bytes = JSON.stringify({ status: 'cancelled', attempt: 'old' });
  writeFileSync(join(fixture.output, 'failure.json'), bytes);
  task.diagnostics = [{ path: 'failure.json', size: bytes.length, digest: digest(bytes) }];

  const checked = fixture.inspect(task);

  assert.equal(checked.matches, false);
  assert.equal(checked.local.valid, false);
  assert.throws(checked.native, /diagnostic|ownership/u);
});
