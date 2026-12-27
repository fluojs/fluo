import assert from 'node:assert/strict';
import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';

const inherited = digest('prior failure');
const proof = failure => ({ failure, kind: 'external-recovery', evidence: digest({ failure }) });
const next = lane => proposal(lane.read(), lane.lead().owner, lane.observe().obs);

async function seal(lane) {
  const io = lane.lead();
  const approvals = [...lane.live.approvals];
  const host = { ...io.host, async enroll(id, input) {
    const gate = await io.host.enroll(id, input);
    lane.live.approvals.pop();
    return gate;
  } };
  const intent = await dispatchAttempt(lane.request('implement'), { ...io, host });
  lane.live.approvals = approvals;
  assert.equal(intent.status, 'stale');
  return intent.id;
}

const interruption = process.platform === 'darwin' ? 'cancel' : 'signal';
for (const [mode, afterSeal] of [[interruption, true], ['signal'], ['sealed'], ['dirty'], ['superseded']]) {
  test(`recovery: inherited failure survives ${mode}${afterSeal ? ' after seal' : ''} and missing or replaced projections`, async t => {
    const spent = mode === 'signal' && !afterSeal ? 2 : 1;
    const lane = fixture(t, spent + 1);
    const prior = lane.read().facts;
    lane.update({ failure: inherited, usedRetries: spent });
    lane.live.recovery = proof(inherited);
    if (afterSeal) {
      assert.equal((await reconcileAttempt(await seal(lane), lane.lead())).status, 'not-started');
      lane.rotate();
    }
    lane.mode(mode === 'superseded' ? 'stop' : mode);
    const id = mode === 'sealed' ? await seal(lane) : await lane.run('implement');
    const io = lane.lead();
    const { purposeVersion } = io.read();
    if (mode === 'superseded') {
      io.write({ ...io.read(), purposeVersion: digest('new'), facts: { ...io.read().facts, failure: undefined } });
    }
    const settled = await reconcileAttempt(id, io);
    if (mode === 'dirty') {
      assert.equal(settled.status, 'frozen');
      lane.git('restore', '--staged', '--worktree', '--', 'answer');
      unlinkSync(join(io.owner.checkout, 'new'));
      lane.update({ blocker: undefined });
    }
    if (mode === 'superseded') {
      assert.equal(settled.status, 'superseded');
      io.write({ ...io.read(), purposeVersion });
    }
    lane.rotate();
    const paid = lane.read();
    const exhausted = ['cancel', 'signal'].includes(mode);
    if (exhausted) { assert.equal(settled.status, 'stopped'); }
    if (mode === 'sealed') { assert.equal(settled.status, 'not-started'); }
    assert.equal(paid.facts.usedRetries, spent + Number(exhausted));
    assert.equal(paid.facts.failure, inherited);
    delete lane.live.recovery;
    const expected = exhausted ? 'retry-budget' : 'recovery-evidence';
    assert.equal(next(lane).reason, expected);
    const current = lane.lead();
    for (const facts of [{ ...paid.facts, failure: undefined }, prior, { ...paid.facts, failure: digest('swap') }]) {
      current.write({ ...lane.read(), facts, revision: lane.read().revision + 1 });
      if (facts.failure) { lane.live.recovery = proof(facts.failure); }
      const before = lane.read();

      const decision = next(lane);

      assert.equal(decision.status, 'blocked');
      assert.equal(decision.reason, facts.failure ? 'unverified-history' : expected);
      assert.equal((await dispatchAttempt(lane.request('implement'), current)).reason, decision.reason);
      assert.deepEqual(lane.read(), before);
    }
    lane.live.recovery = proof(inherited);
    current.write({ ...paid, revision: lane.read().revision + 1 });
    if (exhausted) {
      assert.equal(next(lane).reason, 'retry-budget');
    } else {
      lane.mode('normal');
      await lane.candidate();
      assert.equal(lane.read().facts.usedRetries, spent + 1);
      assert.equal(lane.read().facts.failure, undefined);
      assert.equal(next(lane).action, 'verify');
    }
  });
}

test('recovery: an interrupted inherited local retry remains due after a new general failure is resolved', async t => {
  const lane = fixture(t, 4);
  await lane.verified();
  review(lane, true);
  lane.update({ failure: inherited, usedRetries: 0 });
  lane.live.recovery = proof(inherited);
  const run = async (stage, mode) => {
    lane.mode(mode);
    const result = await reconcileAttempt(await lane.run(stage), lane.lead());
    lane.rotate();
    return result;
  };
  assert.equal((await run('verify-local', 'signal')).status, 'stopped');
  lane.update({ verification: undefined, localRequested: false });
  const failed = await run('verify', 'fail');
  assert.equal(failed.status, 'failed');
  lane.live.recovery = proof(failed.ref.sha256);
  lane.update({ failedChecks: undefined });

  const general = await run('verify', 'normal');

  assert.equal(general.status, 'passed');
  assert.equal(lane.read().facts.failure, inherited);
  assert.equal(next(lane).reason, 'recovery-evidence');
  lane.live.recovery = proof(inherited);
  review(lane, true);
  assert.equal((await run('verify-local', 'normal')).status, 'passed');
  assert.equal(lane.read().facts.usedRetries, 4);
  assert.deepEqual(lane.read().firstFailure, failed.ref);
  assert.equal(JSON.parse(readFileSync(failed.ref.path)).checked.status, 'failed');
  assert.equal(next(lane).action, 'create-pr');
});
