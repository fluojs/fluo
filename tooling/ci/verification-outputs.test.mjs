import assert from 'node:assert/strict';
import { linkSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { evidence } from './fixtures/evidence.mjs';
import { digest } from './local-verification.mjs';
import { acquiredZip } from './verification-outputs.mjs';

for (const name of ['build.json', 'build.tar', 'runtime-floor.tar']) {
  test(`receipt: duplicate ${name} reference with exact bytes -> reject without requiring a disk change`, (t) => {
    const fixture = evidence(t);
    const ref = fixture.receipt.artifacts.find((item) => item.path.endsWith(`/${name}`));
    fixture.receipt.artifacts.push({ ...ref });

    const checked = fixture.inspect(fixture.task('build'));

    assert.equal(checked.matches, false);
    assert.equal(checked.local.valid, false);
    // Native Verify has no local receipt; its own directory remains valid.
    assert.equal(checked.native().length, fixture.receipt.taskResults.length);
  });
}

for (const [name, registered] of [
  ['build.json', true],
  ['build.tar', false],
  ['runtime-floor.tar', true],
]) {
  test(`artifact directory: extra ${name}, registered=${registered} -> reject at both consumers`, (t) => {
    const fixture = evidence(t);
    const root = join(dirname(fixture.output), 'artifacts');
    const bytes = readFileSync(join(root, name));
    mkdirSync(join(root, 'earlier'));
    writeFileSync(join(root, 'earlier', name), bytes);
    if (registered) {
      fixture.receipt.artifacts.push({
        path: `${dirname(fixture.receipt.artifacts[0].path)}/earlier/${name}`,
        digest: digest(bytes),
      });
    }

    const checked = fixture.inspect(fixture.task('build'));

    assert.equal(checked.local.valid, false);
    if (registered) assert.equal(checked.matches, false);
    assert.throws(checked.native, /build artifact directory/u);
  });
}

for (const [alias, link] of [
  ['hardlink', linkSync],
  ['symlink', symlinkSync],
]) {
  test(`artifact: ${alias} to a matching external archive -> reject`, (t) => {
    const fixture = evidence(t);
    const root = dirname(fixture.output);
    const path = join(root, 'artifacts/build.tar');
    const outside = join(root, 'outside.tar');
    renameSync(path, outside);
    link(outside, path);

    const checked = fixture.inspect(fixture.task('build'));

    assert.equal(checked.local.valid, false);
    assert.throws(checked.native, /artifact alias/u);
  });
}

test('artifact: unrelated task cannot co-own a required producer file', (t) => {
  const fixture = evidence(t);
  const task = fixture.task('static');
  task.artifacts.push(fixture.task('build').artifacts[0]);

  const checked = fixture.inspect(task);

  assert.equal(checked.matches, false);
  assert.equal(checked.local.valid, false);
  assert.throws(checked.native, /artifact owner/u);
});

test('artifact: rehashing bundle and metadata references does not replace the independent output record', (t) => {
  const fixture = evidence(t);
  const build = fixture.task('build');
  const root = join(dirname(fixture.output), 'artifacts');
  const replace = (name, bytes) => {
    const hash = digest(bytes);
    writeFileSync(join(root, name), bytes);
    Object.assign(
      build.artifacts.find((item) => item.path === name),
      { digest: hash, size: Buffer.byteLength(bytes) },
    );
    fixture.receipt.artifacts.find((item) => item.path.endsWith(`/${name}`)).digest = hash;
    return hash;
  };
  build.buildMetadata.files['runtime-floor.tar'] = replace('runtime-floor.tar', 'other run');
  const hash = replace('build.json', `${JSON.stringify(build.buildMetadata)}\n`);
  for (const task of fixture.receipt.taskResults) {
    if (!task.inputDigest) continue;
    task.inputDigest = hash;
    fixture.rewrite(task, `${task.taskId}.json`, JSON.stringify(task));
  }

  const checked = fixture.inspect(build);

  assert.equal(checked.matches, false);
  assert.match(checked.local.reason, /build metadata source/u);
  assert.throws(checked.native, /build metadata source/u);
});

test('CI ZIP: one authenticated sibling, never a prior run or an alias', (t) => {
  const fixture = evidence(t);
  const root = dirname(fixture.output);
  const artifacts = join(root, 'artifacts');
  const current = `ci-build-${fixture.receipt.source.headSha}-901.zip`;
  writeFileSync(join(root, current), 'zip placeholder');
  assert.equal(acquiredZip(artifacts, current), join(root, current));

  writeFileSync(join(root, 'ci-build-previous-900.zip'), 'other');

  assert.throws(() => acquiredZip(artifacts, current), /ZIP inventory/u);
  assert.throws(() => acquiredZip(artifacts), /ZIP inventory/u);
});

for (const [id, defect] of [
  ['runtime-floor', 'self-test'],
  ['build', 'runtime-only'],
  ['runtime-floor', 'failed behavior'],
]) {
  test(`runtime-floor: ${defect} log despite current digest and owner -> reject`, (t) => {
    const fixture = evidence(t);
    const task = fixture.task(id);
    const donor = fixture.task(defect === 'self-test' ? 'build' : 'runtime-floor');
    const source = readFileSync(join(fixture.output, donor.logs.at(-1).path), 'utf8');
    if (defect === 'failed behavior') {
      const report = JSON.parse(source);
      report.behaviors[0].passed = false;
      fixture.rewrite(task, task.logs.at(-1).path, JSON.stringify(report));
    } else {
      fixture.rewrite(task, task.logs.at(-1).path, source);
    }

    const checked = fixture.inspect(task);

    assert.equal(checked.local.valid, false);
    assert.throws(checked.native, /runtime report/u);
  });
}
