import assert from 'node:assert/strict';
import { readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';

const inherited = digest('inherited implementation failure');
const proof = failure => ({ failure, kind: 'cause-change', evidence: digest({ failure }) });
const next = lane => proposal(lane.read(), lane.lead().owner, lane.observe().obs);
const original = ref => JSON.parse(readFileSync(ref.path));

async function run(lane, action, mode) {
  lane.mode(mode);
  const result = await reconcileAttempt(await lane.run(action), lane.lead());
  lane.rotate();
  return result;
}

async function seal(lane, action) {
  const io = lane.lead();
  const approvals = [...lane.live.approvals];
  const host = { ...io.host, async enroll(id, input) {
    const gate = await io.host.enroll(id, input);
    lane.live.approvals.pop();
    return gate;
  } };
  const pending = await dispatchAttempt(lane.request(action), { ...io, host });
  lane.live.approvals = approvals;
  assert.equal(pending.status, 'stale');
  const result = await reconcileAttempt(pending.id, io);
  assert.equal(result.status, 'not-started');
  lane.rotate();
  return original(original(result.ref).input);
}

test('candidate: replayed implementation debt leaves the last retry for an actual first verification failure', async t => {
  const lane = fixture(t, 4);
  lane.update({ failure: inherited, usedRetries: 1 });
  lane.live.recovery = proof(inherited);
  await seal(lane, 'implement');
  const stopped = await run(lane, 'implement', process.platform === 'darwin' ? 'cancel' : 'signal');
  assert.equal(stopped.status, 'stopped');
  const prior = lane.read().facts;
  assert.equal((await run(lane, 'implement', 'normal')).status, 'candidate');
  assert.equal(lane.read().facts.usedRetries, 3);
  lane.update({ failure: inherited });
  delete lane.live.recovery;
  assert.equal(next(lane).action, 'verify');
  lane.live.recovery = proof(inherited);
  lane.update(prior);

  const failed = await run(lane, 'verify', 'fail');

  assert.equal(failed.status, 'failed');
  const event = original(failed.ref);
  assert.equal(original(event.input).recovery, null);
  assert.equal(event.close.checks[0].exit, 1);
  assert.equal(lane.read().facts.usedRetries, 3);
  assert.equal(next(lane).reason, 'recovery-evidence');
  lane.live.recovery = proof(failed.ref.sha256);
  lane.mode('normal');
  const retry = await lane.run('verify');
  const stream = join(dirname(failed.ref.path), process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
  renameSync(stream, `${stream}.held`);
  await assert.rejects(reconcileAttempt(retry, lane.lead()), { code: 'ENOENT' });
  assert.equal(lane.read().attempt.id, retry);
  renameSync(`${stream}.held`, stream);
  assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
  lane.rotate();
  assert.deepEqual(lane.read().firstFailure, failed.ref);
  assert.equal(lane.read().facts.usedRetries, 4);
  assert.equal(next(lane).action, 'review');
});

for (const stage of ['verify', 'verify-local']) {
  test(`recovery: eligible ${stage} retires its failure across a non-start and an interruption`, async t => {
    const lane = fixture(t, 3);
    await lane.candidate();
    if (stage === 'verify-local') {
      await run(lane, 'verify', 'normal');
      review(lane, true);
    }
    lane.update({ failure: inherited, usedRetries: 0 });
    lane.live.recovery = proof(inherited);
    const passed = await run(lane, stage, 'normal');
    assert.equal(passed.status, 'passed');
    assert.equal(lane.read().facts.usedRetries, 1);
    lane.update({ failure: inherited, verification: undefined });

    const sealed = await seal(lane, 'verify');

    assert.equal(sealed.recovery, null);
    lane.update({ failure: inherited });
    const stopped = await run(lane, 'verify', 'signal');
    assert.equal(stopped.status, 'stopped');
    assert.equal(original(original(stopped.ref).input).recovery, null);
    assert.equal(lane.read().facts.usedRetries, 1);
    const fresh = digest('new independent obligation');
    lane.update({ failure: fresh });
    assert.equal(next(lane).reason, 'recovery-evidence');
    lane.live.recovery = proof(fresh);
    const accepted = await run(lane, 'verify', 'normal');
    assert.equal(accepted.status, 'passed');
    assert.deepEqual(original(original(accepted.ref).input).recovery, proof(fresh));
    assert.equal(lane.read().facts.usedRetries, 2);
  });
}

test('recovery: after a local failure is settled only a distinct new external identity needs proof', async t => {
  const lane = fixture(t, 2);
  await lane.candidate();
  const failed = await run(lane, 'verify', 'fail');
  lane.live.recovery = proof(failed.ref.sha256);
  assert.equal((await run(lane, 'verify', 'normal')).status, 'passed');
  lane.update({ verification: undefined, failure: failed.ref.sha256 });
  delete lane.live.recovery;
  assert.equal(next(lane).action, 'verify');
  const fresh = digest('independent external failure');
  lane.update({ failure: fresh });
  assert.equal(next(lane).reason, 'recovery-evidence');
  lane.live.recovery = proof(fresh);

  const retry = await run(lane, 'verify', 'normal');

  assert.equal(retry.status, 'passed');
  assert.equal(lane.read().facts.usedRetries, 2);
  assert.deepEqual(lane.read().firstFailure, failed.ref);
});
