import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { inspectCheckout } from './attempt-checkout.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { barrier } from './handoff-barrier.fixture.mjs';
import { inspectInputs } from './inputs.mjs';
import { publish } from './publish.mjs';

const status = lane => lane.git('--no-optional-locks', 'status', '--porcelain=v2', '--ignore-submodules=none', '-uall');
const inspect = lane => inspectInputs(() =>
  inspectCheckout(lane.lead().owner, lane.read().facts.contract, lane.live.baseSha));

async function send(lead, effects) {
  const { branch, owner, revision } = lead.read();
  const { obs } = lead.observe();
  return publish({ action: 'create-pr', head: obs.head, revision }, { ...lead,
    observe: () => ({ branch, owner, obs, tip: null, marker: null }),
    write: pending => lead.write({ ...lead.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });
}

async function prepare(lane, phase) {
  if (phase === 'publish') {
    await lane.verified();
    review(lane, false);
  } else { await lane.candidate(); }
  return phase === 'admission' ? lane.run('verify') : null;
}

async function proceed(lane, phase, id) {
  if (phase === 'publish') {
    const effects = [];
    assert.equal((await send(lane.lead(), effects)).status, 'pending');
    assert.deepEqual(effects, ['push']);
  } else {
    const attempt = id ?? await lane.run('verify');
    assert.equal((await reconcileAttempt(attempt, lane.lead())).status, 'passed');
  }
}

const phases = ['release', 'admission', 'publish'];
test('gitlink: dirty before publication blocks and the original clean checkout resumes', async t => {
  const lane = moduleLane(t);
  await prepare(lane, 'publish');
  const { checkout } = lane.lead().owner;
  const file = join(checkout, 'library/answer');
  writeFileSync(file, 'wrong');
  const effects = [];
  assert.match(status(lane), /^1 \.M S\.M\. .* library$/u);
  assert.equal((await send(lane.lead(), effects)).reason, 'fresh-observation');
  assert.deepEqual(effects, []);
  assert.equal(readFileSync(file, 'utf8'), 'wrong');
  writeFileSync(file, 'right');
  assert.equal(status(lane), '');
  await proceed(lane, 'publish');
});

for (const phase of phases) {
  for (const dir of ['src/empty', 'cache/ignored']) {
    test(`gitlink ${phase}: clean ${dir} permits progress`, async t => {
      const lane = moduleLane(t);
      const id = await prepare(lane, phase);
      const path = join(lane.lead().owner.checkout, 'library', dir);
      mkdirSync(path, { recursive: true });
      if (dir === 'cache/ignored') { writeFileSync(join(path, 'generated'), 'output'); }
      assert.equal(status(lane), '');

      await proceed(lane, phase, id);
    });
  }
}

for (const [phase, layout] of [...phases.map(phase => [phase, 'attached']), ['admission', 'nested'], ['publish', 'linked']]) {
  test(`gitlink ${phase}: ${layout} tracked edit after status cannot earn authority`, async t => {
    const lane = moduleLane(t, layout);
    const id = await prepare(lane, phase);
    const io = lane.lead();
    const path = join(io.owner.checkout, layout === 'nested' ? 'library/inner' : 'library', 'answer');
    const gate = barrier(lane, path, 'status');
    const effects = [];
    const lead = { ...io, current() {
      const view = io.current();
      if (io.read().attempt?.binding || io.read().pending) { gate.arm(); }
      view.obs.clean = status(lane) === '';
      return view;
    } };
    lane.mode('hold');
    try {
      if (phase === 'publish') {
        const result = await send(lead, effects);
        assert.deepEqual([result.status, effects], ['blocked', []]);
      } else {
        const result = id ? reconcileAttempt(id, lead) : dispatchAttempt(lane.request('verify'), lead).then(async start => {
          if (start.status === 'running') { await lane.finish(); }
          return start;
        });
        await assert.rejects(result, /changed during inspection/);
      }
    } finally { await gate.finish(); }
    assert.match(status(lane), /^1 \.M S\.M\. .* library$/u);
    assert.equal(readFileSync(path, 'utf8'), 'wrong');
    writeFileSync(path, 'right');
    assert.equal(status(lane), '');
    if (phase === 'publish') {
      assert.equal(io.read().pending.effect, 'push');
      assert.equal((await send(io, effects)).reason, 'unconfirmed');
      assert.deepEqual(effects, []);
      return;
    }
    assert.equal(io.read().facts.verification, undefined);
    const { attempt } = io.read();
    if (id) { assert.equal(attempt.id, id); }
    else {
      assert.deepEqual(io.host.observe(attempt.id, attempt.input).checks, []);
      assert.equal((await reconcileAttempt(attempt.id, io)).status, 'stopped');
      lane.rotate();
      lane.mode('normal');
    }
    await proceed(lane, phase, id);
  });
}

test('gitlink: absent, redirected and unpopulated worktrees have distinct outcomes', async t => {
  const lane = moduleLane(t);
  const library = join(lane.lead().owner.checkout, 'library');
  const parked = join(lane.root, 'parked');
  renameSync(library, parked);
  assert.match(status(lane), /^1 \.D /u);
  const denied = await dispatchAttempt(lane.request('implement'), lane.lead());
  assert.deepEqual([denied.status, denied.reason], ['blocked', 'checkout drift']);
  symlinkSync(join(lane.root, 'seed'), library);
  assert.throws(() => inspect(lane), /redirected work/);
  unlinkSync(library);
  mkdirSync(library);
  assert.equal(status(lane), '');
  const empty = inspect(lane);
  assert.equal(empty.result.dirty, undefined);
  writeFileSync(join(library, 'private'), 'keep');
  assert.throws(empty.confirm, /changed during inspection/);
  assert.throws(() => inspect(lane), /invalid Git entry/);
  assert.equal(readFileSync(join(library, 'private'), 'utf8'), 'keep');
  renameSync(library, join(lane.root, 'unowned'));
  renameSync(parked, library);
  await lane.candidate();
});

test('gitlink: staged bytes, a different commit and an opaque child index cannot authorize work', async t => {
  const lane = moduleLane(t);
  const child = (...args) => lane.git('-C', 'library', ...args);
  const file = join(lane.lead().owner.checkout, 'library/answer');
  const head = child('rev-parse', 'HEAD');
  writeFileSync(file, 'other');
  child('add', 'answer');
  writeFileSync(file, 'right');
  assert.ok(inspect(lane).result.dirty);
  assert.equal(child('show', ':answer'), 'other');
  child('restore', '--staged', 'answer');
  child('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'next');
  assert.match(status(lane), / SC\.\. /u);
  assert.ok(inspect(lane).result.dirty);
  child('switch', '-q', '--detach', head);
  child('update-index', '--assume-unchanged', 'answer');
  writeFileSync(file, 'wrong');
  assert.equal(status(lane), '');
  assert.throws(() => inspect(lane), /unobservable index/);
  child('update-index', '--no-assume-unchanged', 'answer');
  writeFileSync(file, 'right');
  await lane.candidate();
});

for (const [layout, input] of [
  ['attached', 'refs/heads/main'], ['linked', 'HEAD'], ['linked', 'index'], ['linked', 'commondir'],
  ['nested', 'info/exclude'], ['nested', 'config'], ['attached', 'packed-refs'], ['linked', 'shared index'],
]) {
  test(`gitlink ${layout}: ${input} stays bound to its owning repository`, t => {
    const lane = moduleLane(t, layout);
    const dir = layout === 'nested' ? 'library/inner' : 'library';
    const child = (...args) => lane.git('-C', dir, ...args);
    if (input === 'shared index') { child('update-index', '--split-index'); }
    const args = input === 'shared index' ? ['--shared-index-path'] : ['--git-path', input];
    const path = child('rev-parse', '--path-format=absolute', ...args);
    if (input === 'refs/heads/main') { child('branch', '-m', 'old'); child('branch', '-m', 'main'); }
    if (input === 'packed-refs') { child('pack-refs', '--all'); }
    const before = inspect(lane);
    assert.equal(before.result.dirty, undefined);
    const replacement = join(lane.root, 'replacement');
    writeFileSync(replacement, readFileSync(path));
    renameSync(replacement, path);
    assert.throws(before.confirm, /changed during inspection/);
    assert.equal(status(lane), '');
  });
}

test('gitlink: nested empty parents, ignored output and the active exclusion file have different effects', t => {
  const lane = moduleLane(t, 'nested');
  const dir = 'library/inner';
  const leaf = join(lane.lead().owner.checkout, dir);
  const empty = join(leaf, ':literal/ \nsub/a/b/c');
  const ignored = join(leaf, 'generated/nested');
  const source = join(leaf, 'cache/excludes');
  for (const path of [empty, ignored, join(leaf, 'cache')]) { mkdirSync(path, { recursive: true }); }
  writeFileSync(source, 'generated/\n');
  lane.git('-C', dir, 'config', 'core.excludesFile', source);
  const clean = inspect(lane);
  writeFileSync(join(ignored, 'artifact'), 'ignored');
  assert.equal(status(lane), '');
  clean.confirm();
  writeFileSync(join(empty, 'work'), 'visible');
  assert.match(status(lane), / S\.\.U /u);
  assert.throws(clean.confirm, /changed during inspection/);
  unlinkSync(join(empty, 'work'));
  const restored = inspect(lane);
  writeFileSync(source, '');
  assert.match(status(lane), / S\.\.U /u);
  assert.throws(restored.confirm, /changed during inspection/);
  assert.equal(readFileSync(join(ignored, 'artifact'), 'utf8'), 'ignored');
});
