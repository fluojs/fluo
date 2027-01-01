import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { evidence } from './fixtures/evidence.mjs';
import { digest } from './local-verification.mjs';
import { produceWorkflowResult, workflowDirectories } from './verification-workflow.mjs';

test('passed receipt: failure-only evidence on a stage, host or task cannot be rehashed into success', (t) => {
  const fixture = evidence(t, { changedFiles: ['docs/guide.md'] });
  const { receipt } = fixture;
  const task = fixture.task('static');
  const host = receipt.hostChecks;
  const stage = receipt.stages.find((item) => item.id === 'static');

  for (const [owner, field, value] of [
    [receipt, 'reason', 'aggregate failed'],
    [stage, 'reason', 'stopped'],
    [stage, 'evidence', 'results/static.json'],
    [host, 'reason', ''],
    [host, 'stage', 'execution'],
    [task, 'unreadableProgress', 'invalid JSON'],
    [task, 'failureId', 'retained'],
    [task, 'reason', false],
  ]) {
    owner[field] = value;
    const checked = fixture.inspect(owner === host ? host : task);

    assert.equal(checked.local.valid, false, field);
    assert.equal(checked.matches, false, field);
    if (owner === host || owner === task) assert.throws(checked.native, /host integration|invalid task result/u);
    delete owner[field];
    if (owner === host) fixture.inspect(host);
  }
  task.reason = null;
  const restored = fixture.inspect(task);
  assert.equal(restored.local.valid, true, restored.local.reason);
  assert.equal(restored.matches, true);
  assert.doesNotThrow(restored.native);
});

test('runner regressions: an extra plausible process trace cannot join the captured command', (t) => {
  const fixture = evidence(t);
  const task = fixture.task('tooling-1');
  const directory = join(fixture.output, 'react-product/runner-regressions/process-a1b2c3');
  mkdirSync(directory);
  writeFileSync(join(directory, 'driver.log'), 'other process\n');

  const checked = fixture.inspect(task);

  assert.equal(checked.local.valid, false);
  assert.throws(checked.native, /runner-regressions/u);
});

for (const path of [
  'host-checks.json',
  'failure.json',
  'static.partial.json',
  'static-diagnostics/source-0/host-checks.json',
  'other-diagnostics/source-0/dev.log',
]) {
  test(`diagnostics: ${path} declared before sealing -> producer and independent download reject`, (t) => {
    const fixture = evidence(t, { attempt: '842:2' });
    const result = fixture.task('static');
    const bytes = JSON.stringify({ status: 'failed', attempt: 'previous', taskId: 'host-checks' });
    const download = join(dirname(fixture.output), 'download');
    const binding = { task: 'static', attempt: result.attempt, planDigest: result.planDigest };
    const plan = {
      attempt: result.attempt,
      semanticDigest: result.planDigest,
      tasks: [{ id: 'static', commands: result.commands.map((entry) => entry.command) }],
      hostChecks: fixture.receipt.hostChecks.commands.map((entry) => entry.command),
    };
    const publish = (task) => (directory) => {
      for (const ref of [...task.logs, ...task.reports]) {
        cpSync(join(fixture.output, ref.path), join(directory, ref.path));
      }
      writeFileSync(join(directory, `${task.taskId ?? 'host-checks'}.json`), JSON.stringify(task));
      return directory;
    };
    const contaminate = (directory) => {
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
    producer.files = [...producer.files.map(([name]) => name), path]
      .sort()
      .map((name) => [name, digest(readFileSync(join(dir, name)))]);
    writeFileSync(stamp, JSON.stringify(producer));

    const before = () =>
      produceWorkflowResult(join(download, '..', 'before'), binding, (directory) => {
        publish(result)(directory);
        contaminate(directory);
      });

    assert.throws(() => workflowDirectories(plan, download), /diagnostic|ownership/u);
    assert.throws(before, /diagnostic|ownership/u);
  });
}

test('diagnostics: cancelled result assigned to a passing task -> local and native consumption reject', (t) => {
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

for (const [task, domain, source, extra] of [
  ['starters', 'starters', 'packed-product/pack-release-fixture.json', 'packed-product/pack-release-earlier.json'],
  [
    'starters',
    'starters',
    'packed-product/starter-build-fixture.command-receipt.json',
    'packed-product/starter-build-earlier.command-receipt.json',
  ],
  ['starters', 'starters', 'packed-product/packed-dev-fixture.json', 'packed-product/packed-dev-earlier.json'],
  ['react-product', 'tooling', 'ordinary-build-identity.json', 'previous-build-identity.json'],
  ['react-product', 'tooling', 'source-http.stderr.raw.log', 'ordinary-browser/source-http.stderr.raw.log'],
]) {
  test(`product: registered duplicate ${extra} -> producer and both consumers reject`, (t) => {
    const fixture = evidence(t, { attempt: '902:3' });
    const prefix = `react-product/${domain}`;
    const path = `${prefix}/${extra}`;
    const result = fixture.domain(task, ({ product, result }) => {
      const original = readFileSync(join(fixture.output, prefix, source));
      const bytes = source.includes('/pack-release-')
        ? Buffer.from(JSON.stringify({ ...JSON.parse(original), head: 'a'.repeat(40), attempt: 'earlier' }))
        : original;
      mkdirSync(dirname(join(fixture.output, path)), { recursive: true });
      writeFileSync(join(fixture.output, path), bytes);
      const hash = digest(bytes);
      product.artifacts.push({ path: extra, sha256: hash, bytes: bytes.length });
      result.reports.push({ path, digest: hash });
      fixture.receipt.logs.push({ path: `.omo/verification/ci-parity/runner/results/${path}`, digest: hash });
    });

    const checked = fixture.inspect(result);
    const publish = () =>
      produceWorkflowResult(
        join(dirname(fixture.output), 'publish'),
        {
          task,
          planDigest: result.planDigest,
          attempt: result.attempt,
        },
        (root) => {
          for (const file of [
            `${task}.json`,
            ...result.logs.map((item) => item.path),
            ...result.reports.map((item) => item.path),
          ]) {
            cpSync(join(fixture.output, file), join(root, file));
          }
        },
      );

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /product artifact ownership/u);
    assert.throws(checked.native, /product artifact ownership/u);
    assert.throws(publish, /product artifact ownership/u);
  });
}

for (const [task, key, foreign] of [
  ['react-product', 'node', 'v26.10.0'],
  ['starters', 'arch', 'x64'],
  ['react-product', 'pnpm', '12.31.1'],
  ['starters', 'platform', 'darwin'],
]) {
  test(`capture ${task}: foreign ${key} alongside the planned executable -> refuse`, (t) => {
    const fixture = evidence(t);
    const taskResult = fixture.domain(task, ({ product }) => {
      product.runtime[key] = foreign;
    });

    const checked = fixture.inspect(taskResult);

    assert.equal(checked.local.valid, false);
    assert.match(checked.local.reason, /capture runtime mismatch/u);
    assert.throws(checked.native, /capture runtime mismatch/u);
  });
}
