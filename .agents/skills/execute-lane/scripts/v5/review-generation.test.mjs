import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureFor } from './attempt-fixture.mjs';
import { reviewWave } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { publish } from './publish.mjs';
import { aggregateReview } from './review.mjs';

async function verified(t, checks = ['answer']) {
  const lane = fixtureFor(t, ['admit', 'publish', 'merge', 'cleanup', 'work'], { retryBudget: 3, checks });
  await lane.verified();
  lane.update({ localRequested: false });
  return lane;
}

const next = lane => proposal(lane.read(), lane.lead().owner, lane.observe().obs);

async function check(lane, mode, expected) {
  lane.mode(mode);
  const result = await reconcileAttempt(await lane.run('verify'), lane.lead());
  assert.equal(result.status, expected);
  lane.rotate();
  return result.ref;
}

async function seal(lane, action) {
  const io = lane.lead();
  const grants = [...lane.live.approvals];
  const host = { ...io.host, async enroll(id, ref) {
    const gate = await io.host.enroll(id, ref);
    lane.live.approvals.pop();
    return gate;
  } };
  const sealed = await dispatchAttempt(lane.request(action), { ...io, host });
  assert.equal(sealed.status, 'stale');
  assert.equal((await reconcileAttempt(sealed.id, io)).status, 'not-started');
  lane.rotate();
  lane.live.approvals = grants;
}

function link(lane, action) {
  const { head } = lane.read().candidate;
  lane.update({ links: [{ issue: 7, number: 13, head }] });
  lane.live.pr = { number: 13, head, baseRef: 'main', state: 'OPEN',
    verify: { head, status: 'passed' }, mergeable: 'MERGEABLE' };
  if (action === 'cleanup') {
    lane.live.issueState = 'CLOSED';
    Object.assign(lane.live.pr, { state: 'MERGED', mergeSha: head });
  }
}

async function publication(lane, action) {
  const io = lane.lead();
  const { branch, owner, revision } = io.read();
  const { obs } = io.observe();
  const effects = [];
  const result = await publish({ action, head: obs.head, revision }, { ...io,
    observe: () => ({ branch, owner, obs, marker: null, tip: obs.pr?.head ?? null }),
    write: pending => io.write({ ...io.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });
  return [result.status, effects];
}

for (const [scenario, action] of [
  ['sealed', 'merge'], ['unrequested', 'merge'], ['omitted', 'create-pr'], ['same policy', 'create-pr'],
  ['omitted', 'cleanup'],
]) {
  test(`review: ${scenario} earlier acceptance cannot authorize ${action} after verification replacement`, async t => {
    const lane = await verified(t);
    const first = reviewWave(lane);
    lane.update({ review: first.review });
    assert.equal(next(lane).action, 'create-pr');
    if (scenario === 'sealed') {
      lane.update({ localRequested: true });
      await seal(lane, 'verify-local');
      lane.update({ localRequested: false });
      assert.equal(next(lane).action, 'create-pr');
    }
    if (scenario !== 'omitted') {
      if (scenario !== 'same policy') { lane.live.policyDigest = digest('B'); }
      const second = reviewWave(lane);
      lane.update({ review: second.review, verification: undefined });
      const failure = await check(lane, 'fail', 'failed');
      lane.live.recovery = { failure: failure.sha256, kind: 'cause-change', evidence: digest(failure) };
      await check(lane, 'normal', 'passed');
      assert.equal(lane.read().facts.usedRetries, 1);
      lane.update({ review: second.review });
      assert.equal(next(lane).action, 'review');
    } else {
      lane.update({ verification: undefined, review: undefined });
      await check(lane, 'normal', 'passed');
    }
    lane.live.policyDigest = first.review.policyDigest;
    lane.update({ review: first.review });
    if (action !== 'create-pr') { link(lane, action); }

    const stale = await publication(lane, action);

    assert.deepEqual(stale, ['blocked', []]);
    assert.equal(lane.read().pending, null);
    if (action !== 'cleanup') { assert.equal(next(lane).action, 'review'); }
    const fresh = reviewWave(lane, first.input.revision);
    lane.update({ review: fresh.review });
    assert.deepEqual(await publication(lane, action), ['pending', [action === 'create-pr' ? 'push' : action]]);
  });
}

test('review: stale vote and delivery cannot be accepted for new checks at the same wave revision', async t => {
  const lane = await verified(t);
  const first = reviewWave(lane);
  lane.update({ verification: undefined });
  await check(lane, 'normal', 'passed');
  const fresh = reviewWave(lane, first.input.revision);
  assert.notDeepEqual(fresh.input.checks, first.input.checks);
  const staleVotes = first.rows.map((row, index) => ({ ...row, read: fresh.rows[index].read }));
  const staleReads = fresh.rows.map((row, index) => ({ ...row, read: first.rows[index].read }));

  for (const rows of [first.rows, staleVotes, staleReads]) {
    const result = aggregateReview(fresh.input, rows, fresh.acceptanceId, first.confirmed);
    assert.equal(result.kind, 'input-preparation');
    assert.deepEqual(result.pending.map(item => item.axis), ['contract', 'code', 'verification']);
  }
  const withdrawn = aggregateReview(fresh.input, fresh.rows, fresh.acceptanceId, first.confirmed);
  assert.equal(withdrawn.review.status, 'needs-human-check');
  lane.update({ review: fresh.review });
  assert.deepEqual(await publication(lane, 'create-pr'), ['pending', ['push']]);
});

test('review: omitted earlier acceptance cannot start local verification against replacement checks', async t => {
  const lane = await verified(t);
  const first = reviewWave(lane);
  lane.update({ verification: undefined, review: undefined });
  await check(lane, 'normal', 'passed');
  lane.update({ localRequested: true, review: first.review });
  lane.mode('hold');

  const stale = await dispatchAttempt(lane.request('verify-local'), lane.lead());

  if (stale.status === 'running') { await lane.finish(); }
  assert.deepEqual([stale.status, stale.reason], ['blocked', 'review']);
  assert.equal(lane.read().attempt, null);
  const fresh = reviewWave(lane);
  lane.update({ review: fresh.review });
  lane.mode('normal');
  const id = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'passed');
  assert.equal(lane.read().facts.local.reviewDigest, fresh.review.reviewDigest);
  assert.deepEqual(await publication(lane, 'create-pr'), ['pending', ['push']]);
});

for (const mode of ['dirty', process.platform === 'darwin' ? 'cancel' : 'signal']) {
  test(`review: ${mode} general replacement cannot revive a previously accepted wave`, async t => {
    const lane = await verified(t);
    const first = reviewWave(lane);
    const previous = lane.read().facts.verification;
    lane.update({ verification: undefined });
    lane.mode(mode);
    const result = await reconcileAttempt(await lane.run('verify'), lane.lead());
    if (mode === 'dirty') {
      assert.equal(result.status, 'frozen');
      assert.equal(lane.git('show', ':answer'), 'staged');
      lane.git('restore', '--staged', '--worktree', '--', 'answer');
      unlinkSync(join(lane.lead().owner.checkout, 'new'));
      lane.update({ blocker: undefined });
    } else { assert.equal(result.status, 'stopped'); }
    lane.rotate();
    lane.update({ verification: previous, review: first.review });
    assert.equal(next(lane).action, 'verify');
    lane.update({ review: undefined, verification: undefined });

    await check(lane, 'normal', 'passed');

    lane.update({ review: first.review });
    assert.deepEqual(await publication(lane, 'create-pr'), ['blocked', []]);
    lane.update({ review: reviewWave(lane).review });
    assert.deepEqual(await publication(lane, 'create-pr'), ['pending', ['push']]);
  });
}

test('review: omitting or transplanting acceptance fields cannot substitute for another verification', async t => {
  const lane = await verified(t, ['answer', 'repeat']);
  const first = reviewWave(lane);
  lane.update({ verification: undefined });
  await check(lane, 'normal', 'passed');
  const second = reviewWave(lane);
  lane.update({ verification: undefined });
  await check(lane, 'normal', 'passed');
  const fresh = reviewWave(lane);
  const stripped = { ...first.review };
  delete stripped.acceptanceDigest;
  const mixed = reviewWave(lane, fresh.input.revision, [fresh.input.checks[0], first.input.checks[1]]);
  link(lane, 'cleanup');

  for (const review of [undefined, stripped, first.review, second.review, mixed.review,
    { ...first.review, acceptanceDigest: fresh.review.acceptanceDigest },
    { ...fresh.review, reviewDigest: first.review.reviewDigest }]) {
    lane.update({ review });
    assert.deepEqual(await publication(lane, 'cleanup'), ['blocked', []]);
    assert.equal(lane.read().pending, null);
  }
  lane.update({ review: fresh.review });
  assert.deepEqual(await publication(lane, 'cleanup'), ['pending', ['cleanup']]);
});

test('review: unrequested local verification does not exempt cleanup from the current review policy', async t => {
  const lane = await verified(t);
  const first = reviewWave(lane);
  lane.update({ review: first.review });
  link(lane, 'cleanup');
  lane.live.policyDigest = digest('replacement policy');

  const result = await publication(lane, 'cleanup');

  assert.deepEqual(result, ['blocked', []]);
  lane.update({ review: reviewWave(lane).review });
  assert.deepEqual(await publication(lane, 'cleanup'), ['pending', ['cleanup']]);
});

test('review: a sealed general non-start leaves the verified original and its acceptance current', async t => {
  const lane = await verified(t);
  const { verification } = lane.read().facts;
  const { review } = reviewWave(lane);
  lane.update({ verification: undefined, review: undefined });

  await seal(lane, 'verify');

  lane.update({ verification, review });
  assert.equal(lane.read().facts.usedRetries, undefined);
  assert.deepEqual(await publication(lane, 'create-pr'), ['pending', ['push']]);
});

test('review: accepting the same delivered originals again requires a new local run', async t => {
  const lane = await verified(t);
  const first = reviewWave(lane);
  lane.update({ review: first.review, localRequested: true });
  const id = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'passed');
  lane.rotate();
  assert.equal(next(lane).action, 'create-pr');

  const again = reviewWave(lane, first.input.revision);

  assert.deepEqual(again.rows, first.rows);
  lane.update({ review: again.review });
  assert.deepEqual(await publication(lane, 'create-pr'), ['blocked', []]);
  assert.equal(next(lane).action, 'verify-local');
});
