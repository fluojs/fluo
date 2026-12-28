import assert from 'node:assert/strict';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { decideNext } from './decision.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { publish } from './publish.mjs';

async function check(lane, action, mode) {
  lane.mode(mode);
  const id = await lane.run(action);
  const result = await reconcileAttempt(id, lane.lead());
  lane.rotate();
  return result;
}

function recover(lane, failure) {
  lane.live.recovery = { failure, kind: 'external-recovery', evidence: digest(lane.read().revision) };
}

const decide = lane => decideNext(lane.read().text, lane.read().facts, lane.observe().obs);

for (const stage of ['verify', 'verify-local']) {
  test(`attempt: a bound ${stage} failure receipt recovers directly with the only retry`, async t => {
    const lane = fixture(t);
    await lane.candidate();
    const { head, tree } = lane.read().candidate;
    const receipt = { head, tree, contractDigest: lane.read().facts.contract.digest, status: 'failed' };
    if (stage === 'verify-local') {
      await check(lane, 'verify', 'normal');
      review(lane, true);
    }
    const failed = await check(lane, stage, 'fail');
    const field = stage === 'verify' ? 'verification' : 'local';
    lane.update({ [field]: receipt, failedChecks: undefined });
    const next = () => proposal(lane.read(), lane.lead().owner, lane.observe().obs);
    recover(lane, digest('wrong failure'));
    assert.equal(next().reason, 'recovery-evidence');
    recover(lane, failed.ref.sha256);
    if (stage === 'verify-local') {
      lane.update({ localRequested: false });
      assert.equal(next().reason, 'local-failed');
      lane.update({ localRequested: true });
    }

    assert.equal(next().action, stage);
    const retry = await check(lane, stage, 'normal');

    assert.equal(retry.status, 'passed');
    assert.equal(lane.read().facts.usedRetries, 1);
    assert.deepEqual(lane.read().firstFailure, failed.ref);
    assert.equal(next().action, stage === 'verify' ? 'review' : 'create-pr');
  });
}

test('attempt: retained local failure survives later results and a renewed failure replaces its proof', async t => {
  const lane = fixture(t, 3);
  await lane.verified();
  review(lane, true);
  const local = { ...lane.read().facts.review, status: 'failed', environmentDigest: lane.live.localEnvironmentDigest };
  const first = await check(lane, 'verify-local', 'fail');
  recover(lane, first.ref.sha256);
  lane.update({ verification: undefined });
  await check(lane, 'verify', 'normal');
  review(lane, true);
  lane.update({ failedChecks: undefined, local });

  const second = await check(lane, 'verify-local', 'fail');

  assert.equal(second.status, 'failed');
  assert.notEqual(second.ref.sha256, first.ref.sha256);
  assert.equal(decide(lane).reason, 'recovery-evidence');
  recover(lane, second.ref.sha256);
  lane.update({ local });
  assert.equal((await check(lane, 'verify-local', 'normal')).status, 'passed');
  assert.equal(lane.read().facts.usedRetries, 3);
  assert.deepEqual(lane.read().firstFailure, first.ref);
  assert.equal(decide(lane).action, 'create-pr');
});

test('attempt: two failed receipts recover in order without writing off the older local failure', async t => {
  const lane = fixture(t, 3);
  await lane.verified();
  review(lane, true);
  const local = { ...lane.read().facts.review, status: 'failed' };
  const verification = { ...lane.read().facts.verification, status: 'failed' };
  const first = await check(lane, 'verify-local', 'fail');
  recover(lane, first.ref.sha256);
  lane.update({ verification: undefined });
  const second = await check(lane, 'verify', 'fail');
  lane.update({ verification, local, failedChecks: undefined, localRequested: false, failure: first.ref.sha256 });
  assert.equal(proposal(lane.read(), lane.lead().owner, lane.observe().obs).status, 'blocked');
  lane.update({ failure: second.ref.sha256 });
  recover(lane, second.ref.sha256);

  assert.equal((await check(lane, 'verify', 'normal')).status, 'passed');

  review(lane, false);
  assert.equal(decide(lane).reason, 'recovery-evidence');
  recover(lane, first.ref.sha256);
  assert.equal(decide(lane).reason, 'local-failed');
  lane.update({ localRequested: true });
  assert.equal((await check(lane, 'verify-local', 'normal')).status, 'passed');
  assert.equal(lane.read().facts.usedRetries, 3);
  assert.equal(decide(lane).action, 'create-pr');
});

test('attempt: missing failure original cannot authorize an indexed retry or spend its budget', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const failed = await check(lane, 'verify', 'fail');
  recover(lane, failed.ref.sha256);
  const path = join(dirname(failed.ref.path), process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
  const bytes = readFileSync(path);
  unlinkSync(path);
  lane.mode('normal');

  await assert.rejects(dispatchAttempt(lane.request('verify'), lane.lead()), { code: 'ENOENT' });

  assert.equal(lane.read().attempt, null);
  assert.equal(lane.read().facts.usedRetries, 0);
  writeFileSync(path, bytes, { flag: 'wx' });
  assert.equal((await check(lane, 'verify', 'normal')).status, 'passed');
});

for (const provenance of ['missing', 'bound']) {
  test(`attempt: ordinary verification cannot erase a local failure with ${provenance} provenance`, async t => {
    const lane = fixture(t, 3);
    await lane.verified();
    review(lane, true);
    const local = { ...lane.read().facts.review, status: 'failed', environmentDigest: lane.live.localEnvironmentDigest };
    if (provenance === 'bound') {
      const failed = await check(lane, 'verify-local', 'fail');
      recover(lane, failed.ref.sha256);
    }
    lane.update({ local, localRequested: false, failedChecks: undefined });
    assert.equal(decide(lane).reason, 'local-failed');
    lane.update({ verification: undefined });

    assert.equal((await check(lane, 'verify', 'normal')).status, 'passed');

    review(lane, false);
    assert.equal(decide(lane).reason, 'local-failed');
    lane.update({ localRequested: true });
    if (provenance === 'missing') {
      assert.equal((await dispatchAttempt(lane.request('verify-local'), lane.lead())).reason, 'local-failed');
    } else {
      assert.equal((await check(lane, 'verify-local', 'normal')).status, 'passed');
      assert.equal(decide(lane).action, 'create-pr');
      assert.equal(lane.read().facts.usedRetries, 2);
    }
  });
}

test('attempt: repeated general failures and success cannot discharge a withdrawn local failure', async t => {
  const lane = fixture(t, 4);
  await lane.verified();
  review(lane, true);
  const first = await check(lane, 'verify-local', 'fail');
  assert.equal(first.status, 'failed');
  lane.update({ verification: undefined, localRequested: false });
  recover(lane, first.ref.sha256);
  for (let i = 0; i < 2; i++) {
    const failed = await check(lane, 'verify', 'fail');
    assert.equal(failed.status, 'failed');
    assert.equal(decide(lane).reason, 'recovery-evidence');
    recover(lane, failed.ref.sha256);
  }
  assert.equal((await check(lane, 'verify', 'normal')).status, 'passed');
  review(lane, false);
  assert.equal(decide(lane).reason, 'recovery-evidence');
  recover(lane, first.ref.sha256);
  const io = lane.lead();
  const { owner, branch, revision } = io.read();
  const { obs } = io.observe();
  const effects = [];

  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ owner, branch, obs, marker: null, tip: null }),
    write: pending => io.write({ ...io.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });

  assert.deepEqual([result.reason, effects], ['local-failed', []]);
  assert.equal((await dispatchAttempt(lane.request('verify-local'), io)).reason, 'local-failed');
  lane.update({ localRequested: true });
  assert.equal((await check(lane, 'verify-local', 'normal')).status, 'passed');
  assert.equal(decide(lane).action, 'create-pr');
  assert.equal(lane.read().facts.usedRetries, 4);
  assert.deepEqual(lane.read().firstFailure, first.ref);
});

test('attempt: a cancelled retry and a pass for a different environment cannot discharge a local failure', async t => {
  const lane = fixture(t, 3);
  await lane.verified();
  review(lane, true);
  const failed = await check(lane, 'verify-local', 'fail');
  recover(lane, failed.ref.sha256);
  assert.equal((await check(lane, 'verify-local', 'signal')).status, 'stopped');
  lane.mode('normal');
  const id = await lane.run('verify-local');
  lane.live.localEnvironmentDigest = digest('another runtime');

  await reconcileAttempt(id, lane.lead());
  lane.update({ localRequested: false });

  assert.equal(decide(lane).reason, 'local-failed');
  lane.rotate();
  lane.live.localEnvironmentDigest = digest('env');
  lane.update({ localRequested: true });
  assert.equal((await check(lane, 'verify-local', 'normal')).status, 'passed');
  assert.equal(decide(lane).action, 'create-pr');
  assert.equal(lane.read().facts.usedRetries, 3);
  assert.deepEqual(lane.read().firstFailure, failed.ref);
});

test('attempt: a budget exhausted on general verification cannot fund the pending local retry', async t => {
  const lane = fixture(t, 2);
  await lane.verified();
  review(lane, true);
  const local = await check(lane, 'verify-local', 'fail');
  recover(lane, local.ref.sha256);
  lane.update({ verification: undefined });
  const general = await check(lane, 'verify', 'fail');
  recover(lane, general.ref.sha256);
  assert.equal((await check(lane, 'verify', 'normal')).status, 'passed');
  review(lane, true);
  recover(lane, local.ref.sha256);

  const retry = await dispatchAttempt(lane.request('verify-local'), lane.lead());

  assert.equal(retry.reason, 'retry-budget');
  lane.update({ localRequested: false });
  assert.equal(decide(lane).reason, 'retry-budget');
  assert.equal(lane.read().attempt, null);
});
