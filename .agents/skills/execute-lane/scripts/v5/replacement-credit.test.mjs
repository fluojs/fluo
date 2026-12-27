import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { publish } from './publish.mjs';

async function complete(lane, action, mode = 'normal') {
  lane.mode(mode);
  const id = await lane.run(action);
  const result = await reconcileAttempt(id, lane.lead());
  if (mode === 'dirty') {
    assert.equal(result.status, 'frozen');
    assert.equal(lane.git('show', ':answer'), 'staged');
    lane.git('restore', '--staged', '--worktree', '--', 'answer');
    unlinkSync(join(lane.lead().owner.checkout, 'new'));
    lane.update({ blocker: undefined });
  }
  lane.rotate();
  return result;
}

async function localPass(t) {
  const lane = fixture(t, 3);
  await lane.verified();
  review(lane, true);
  assert.equal((await complete(lane, 'verify-local')).status, 'passed');
  return lane;
}

const next = lane => proposal(lane.read(), lane.lead().owner, lane.observe().obs);

async function publication(lane) {
  const io = lane.lead();
  const { revision, owner, branch } = io.read();
  const { obs } = io.observe();
  const selected = next(lane);
  const effects = [];
  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ branch, owner, obs, marker: null, tip: null }),
    write: pending => io.write({ ...io.read(), pending, revision: revision + 1 }),
    execute: operation => effects.push(operation.effect) });
  return [selected.reason ?? selected.action, result.status, effects];
}

const cancelled = process.platform === 'darwin' ? 'cancel' : 'signal';
for (const mode of ['superseded', 'ineligible', cancelled, 'stop', 'dirty', 'fail']) {
  test(`local replacement: ${mode} prevents revival of an older A receipt after rotation`, async t => {
    const lane = await localPass(t);
    const { local } = lane.read().facts;
    const original = lane.live.localEnvironmentDigest;
    lane.live.localEnvironmentDigest = digest('B');
    if (mode === 'superseded' || mode === 'ineligible') {
      const id = await lane.run('verify-local');
      lane.live.localEnvironmentDigest = mode === 'superseded' ? original : digest('C');
      const result = await reconcileAttempt(id, lane.lead());
      assert.equal(result.status, mode === 'superseded' ? 'superseded' : 'passed');
      lane.rotate();
    } else {
      const result = await complete(lane, 'verify-local', mode);
      if (mode === 'fail') {
        assert.equal(result.status, 'failed');
        lane.live.recovery = { failure: result.ref.sha256, kind: 'external-recovery', evidence: digest(result.ref) };
      } else if (mode !== 'dirty') { assert.equal(result.status, 'stopped'); }
    }
    lane.live.localEnvironmentDigest = original;
    assert.equal(next(lane).action, 'verify-local');
    lane.update({ local, failedChecks: undefined });

    const stale = await publication(lane);

    assert.deepEqual(stale, ['verify-local', 'blocked', []]);
    assert.equal((await complete(lane, 'verify-local')).status, 'passed');
    assert.equal(lane.read().facts.usedRetries, mode === 'fail' ? 1 : undefined);
    assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
  });
}

for (const mode of [cancelled, 'normal']) {
  test(`general replacement: ${mode} invalidates downstream review and local credit`, async t => {
    const lane = await localPass(t);
    const prior = lane.read().facts;
    lane.update({ verification: undefined });
    const result = await complete(lane, 'verify', mode);
    assert.equal(result.status, mode === 'normal' ? 'passed' : 'stopped');
    assert.equal(lane.read().facts.review, undefined);
    assert.equal(lane.read().facts.local, undefined);
    lane.update({ verification: prior.verification, local: prior.local, review: prior.review });

    const stale = await publication(lane);

    assert.deepEqual(stale, [mode === 'normal' ? 'review' : 'verify', 'blocked', []]);
    if (mode !== 'normal') {
      review(lane, false);
      assert.deepEqual(await publication(lane), ['verify', 'blocked', []]);
      assert.equal((await complete(lane, 'verify')).status, 'passed');
    }
    review(lane, true);
    assert.equal(next(lane).action, 'verify-local');
    assert.equal((await complete(lane, 'verify-local')).status, 'passed');
    assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
  });
}

test('local replacement: a sealed non-start preserves A and spends no retry', async t => {
  const lane = await localPass(t);
  const io = lane.lead();
  const original = lane.live.localEnvironmentDigest;
  const approvals = [...lane.live.approvals];
  lane.live.localEnvironmentDigest = digest('B');
  const host = { ...io.host, async enroll(id, ref) {
    const gate = await io.host.enroll(id, ref);
    lane.live.approvals.pop();
    return gate;
  } };

  const result = await dispatchAttempt(lane.request('verify-local'), { ...io, host });

  assert.equal(result.status, 'stale');
  assert.equal((await reconcileAttempt(result.id, io)).status, 'not-started');
  lane.rotate();
  lane.live.approvals = approvals;
  lane.live.localEnvironmentDigest = original;
  assert.equal(lane.read().facts.usedRetries, undefined);
  assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
});

for (const timing of ['running', 'closed']) {
  test(`local recovery: retired credit projected while ${timing} cannot exhaust the last retry`, async t => {
    const lane = fixture(t);
    await lane.verified();
    review(lane, true);
    await complete(lane, 'verify-local');
    const { local } = lane.read().facts;
    lane.live.localEnvironmentDigest = digest('B');
    assert.equal((await complete(lane, 'verify-local', cancelled)).status, 'stopped');
    lane.live.localEnvironmentDigest = local.environmentDigest;
    const failure = digest('external');
    lane.update({ failure, usedRetries: 0 });
    lane.live.recovery = { failure, kind: 'external-recovery', evidence: digest('restored') };
    lane.mode('hold');
    const io = lane.lead();
    const { id } = await dispatchAttempt(lane.request('verify-local'), io);
    if (timing === 'running') { lane.update({ local }); }
    await lane.finish();
    const controller = new AbortController();
    await assert.rejects(reconcileAttempt(id, { ...io, signal: controller.signal, write(state) {
      io.write(state);
      if (state.attempt?.close) { controller.abort(); }
    } }), { name: 'AbortError' });
    if (timing === 'closed') { lane.update({ local }); }

    const settled = await reconcileAttempt(id, lane.lead());

    assert.equal(settled.status, 'passed');
    assert.equal(lane.read().facts.usedRetries, 1);
    assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
  });
}

for (const action of ['verify', 'verify-local']) {
  test(`replacement: binding ${action} retires only the affected credit before worker close`, async t => {
    const lane = await localPass(t);
    const prior = lane.read().facts;
    const environment = lane.live.localEnvironmentDigest;
    if (action === 'verify') { lane.update({ verification: undefined }); }
    else { lane.live.localEnvironmentDigest = digest('B'); }
    lane.mode('hold');
    const io = lane.lead();
    const started = await dispatchAttempt(lane.request(action), io);
    assert.equal(started.status, 'running');
    const { facts } = lane.read();
    assert.equal((await reconcileAttempt(started.id, io)).status, 'waiting');
    await lane.finish();
    lane.live.localEnvironmentDigest = environment;
    const result = await reconcileAttempt(started.id, io);

    assert.equal(facts.local, undefined);
    assert.deepEqual(facts.verification, action === 'verify' ? undefined : prior.verification);
    assert.deepEqual(facts.review, action === 'verify' ? undefined : prior.review);
    assert.equal(result.status, action === 'verify' ? 'passed' : 'superseded');
  });
}

test('replacement: replaying a policy-only version of a retired review needs a new acceptance', async t => {
  const lane = await localPass(t);
  const oldReview = lane.read().facts.review;
  delete oldReview.reviewDigest;
  lane.update({ verification: undefined, localRequested: false });
  await complete(lane, 'verify');
  lane.update({ review: oldReview });

  const stale = await publication(lane);

  assert.deepEqual(stale, ['review', 'blocked', []]);
  review(lane, false);
  assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
});

test('replacement: a failure before the first verified candidate does not retire its first review', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const failed = await complete(lane, 'verify', 'fail');
  lane.live.recovery = { failure: failed.ref.sha256, kind: 'cause-change', evidence: digest(failed.ref) };
  assert.equal((await complete(lane, 'verify')).status, 'passed');
  lane.update({ localRequested: false, review: { ...lane.read().facts.verification, policyDigest: lane.live.policyDigest } });

  const result = await publication(lane);

  assert.deepEqual(result, ['create-pr', 'pending', ['push']]);
  assert.equal(lane.read().facts.usedRetries, 1);
});
