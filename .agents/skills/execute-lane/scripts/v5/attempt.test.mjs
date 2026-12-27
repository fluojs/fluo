import assert from 'node:assert/strict';
import test from 'node:test';
import { decideNext } from './decision.mjs';
import { createContract, digest, parseIntake } from './contract.mjs';
import { assertOwnership } from './ownership.mjs';
import { publish } from './publish.mjs';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';

test('attempt: lost return after commit admits only a candidate; another execution must verify it', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');

  const recovered = await reconcileAttempt(id, lane.lead());

  assert.equal(recovered.status, 'candidate');
  assert.equal(lane.read().facts.verification, undefined);
  assert.equal(lane.read().candidate.head, lane.git('rev-parse', 'HEAD'));
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stale');
  lane.rotate();
  const next = await lane.run('verify');
  assert.notEqual(next, id);
  assert.equal((await reconcileAttempt(next, lane.lead())).status, 'passed');
  const { facts, text } = lane.read();
  assert.equal(decideNext(text, facts, lane.observe().obs).action, 'review');
});

test('attempt: local completion preserves the starting review, policy and environment', async t => {
  const lane = fixture(t);
  await lane.verified();
  const { head, tree, contractDigest } = lane.read().facts.verification;
  const start = { head, tree, contractDigest, status: 'passed', policyDigest: digest('policy'), reviewDigest: digest('review') };
  lane.update({ localRequested: true, review: start });
  const id = await lane.run('verify-local');
  lane.live.localEnvironmentDigest = digest('new environment');
  lane.live.policyDigest = digest('new policy');
  lane.update({ review: { ...start, policyDigest: lane.live.policyDigest, reviewDigest: digest('another') } });

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'passed');
  const { text, facts } = lane.read();
  assert.deepEqual(facts.local, { ...start, environmentDigest: digest('env') });
  assert.equal(decideNext(text, facts, lane.observe().obs).action, 'verify-local');
});

test('attempt: real nonzero exit survives success text; only new evidence within budget permits another attempt', async t => {
  const lane = fixture(t);
  await lane.candidate();
  lane.mode('fail');
  const id = await lane.run('verify');

  const failed = await reconcileAttempt(id, lane.lead());

  assert.equal(failed.status, 'failed');
  const { failure } = lane.read().facts;
  assert.equal(failure, lane.read().last.sha256);
  lane.rotate();
  const retry = () => dispatchAttempt(lane.request('verify'), lane.lead());
  assert.equal((await retry()).reason, 'recovery-evidence');
  lane.live.recovery = { failure, kind: 'external-recovery', evidence: digest('restored') };
  const second = await lane.run('verify');
  assert.equal((await reconcileAttempt(second, lane.lead())).status, 'failed');
  assert.equal(lane.read().firstFailure.sha256, failure);
  lane.rotate();
  assert.equal((await retry()).reason, 'retry-budget');
});

test('verify-local: returning to A after B failed cannot publish until a fresh verification passes', async t => {
  const lane = fixture(t);
  await lane.verified();
  const review = { ...lane.read().facts.verification, policyDigest: lane.live.policyDigest, reviewDigest: digest('current') };
  lane.update({ localRequested: true, review });
  const first = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(first, lane.lead())).status, 'passed');
  lane.rotate();
  const original = lane.live.localEnvironmentDigest;
  lane.live.localEnvironmentDigest = digest('B');
  lane.mode('fail');
  const failed = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(failed, lane.lead())).status, 'failed');
  const { facts, text, revision, owner, branch } = lane.read();
  assert.equal(decideNext(text, facts, lane.observe().obs).reason, 'recovery-evidence');
  lane.live.recovery = { failure: facts.failure, kind: 'external-recovery', evidence: digest('restored A') };
  lane.live.localEnvironmentDigest = original;
  const { obs } = lane.observe();
  const effects = [];
  const io = lane.lead();

  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ owner, branch, obs, marker: null, tip: null }),
    write: pending => io.write({ ...io.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });

  assert.deepEqual([decideNext(text, facts, obs).action, result.status, effects], ['verify-local', 'blocked', []]);
  lane.rotate();
  lane.mode('normal');
  const retry = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
  assert.equal(decideNext(text, lane.read().facts, obs).action, 'create-pr');
});

test('verify: an older receipt cannot supersede a later failed check on the same candidate', async t => {
  const lane = fixture(t);
  await lane.verified();
  const prior = lane.read().facts.verification;
  lane.update({ verification: undefined });
  lane.mode('fail');
  const id = await lane.run('verify');
  lane.update({ verification: prior });

  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'failed');

  const { text, facts } = lane.read();
  lane.live.recovery = { failure: facts.failure, kind: 'cause-change', evidence: digest('change') };
  assert.equal(decideNext(text, facts, lane.observe().obs).action, 'verify');
});

for (const mode of ['stop', 'dirty', 'normal']) {
  test(`attempt: replacement contract settles the original ${mode} worker without credit or duplicate`, async t => {
    const lane = fixture(t);
    lane.mode(mode);
    const id = await lane.run('implement');
    const io = lane.lead();
    const state = io.read();
    const intake = parseIntake(state.text, io.owner.repository);
    const contract = createContract(intake, state.issue, { scope: ['answer'], nonScope: [],
      acceptance: ['changed contract'], checks: ['answer'] });
    io.write({ ...state, purposeVersion: contract.digest, revision: state.revision + 1, facts: { ...state.facts, contract } });

    const results = await Promise.all([reconcileAttempt(id, io), reconcileAttempt(id, lane.lead())]);

    assert.deepEqual(results.map(result => result.status).sort(), mode === 'dirty' ? ['frozen', 'stale'] : ['stale', 'superseded']);
    assert.equal(assertOwnership(io.owner).settled, true);
    assert.equal(assertOwnership(io.owner).token, null);
    assert.equal(io.read().attempt, null);
    assert.equal(io.read().facts.contract.digest, contract.digest);
    assert.equal(io.read().facts.verification, undefined);
    assert.equal(io.read().candidate, undefined);
    assert.equal((await reconcileAttempt(id, io)).status, 'stale');
    if (mode === 'dirty') {
      assert.equal(io.read().facts.blocker, 'dirty-worktree');
    } else if (mode === 'stop') {
      lane.rotate();
      lane.mode('normal');
      const fresh = await lane.run('implement');
      assert.notEqual(fresh, id);
      assert.equal((await reconcileAttempt(fresh, lane.lead())).status, 'candidate');
    } else {
      lane.rotate();
      await assert.rejects(dispatchAttempt(lane.request('verify'), lane.lead()), /unattributed candidate/);
    }
  });
}

async function requested(t) {
  const lane = fixture(t);
  await lane.verified();
  const review = { ...lane.read().facts.verification, policyDigest: lane.live.policyDigest, reviewDigest: digest('current') };
  lane.update({ localRequested: true, review });
  return lane;
}

async function publication(lane, tip = null) {
  const io = lane.lead();
  const { owner, branch, revision, facts, text } = io.read();
  const { obs } = io.observe();
  const effects = [];
  const decision = decideNext(text, facts, obs);
  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ owner, branch, obs, marker: null, tip }),
    write: pending => io.write({ ...io.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });
  return [decision.action, result.status, effects];
}

async function afterLocalPass(t) {
  const lane = await requested(t);
  const first = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(first, lane.lead())).status, 'passed');
  lane.rotate();
  lane.live.localEnvironmentDigest = digest('B');
  return lane;
}

test('attempt: interrupted failure projection cannot expose old A credit or start a remote effect', async t => {
  const lane = await afterLocalPass(t);
  lane.mode('fail');
  const id = await lane.run('verify-local');
  const controller = new AbortController();
  const io = lane.lead();
  const interrupted = { ...io, signal: controller.signal, write(state) {
    io.write(state);
    if (state.attempt?.close) { controller.abort(); }
  } };
  await assert.rejects(reconcileAttempt(id, interrupted), { name: 'AbortError' });
  lane.live.localEnvironmentDigest = digest('env');

  const observed = await publication(lane);

  assert.deepEqual(observed, ['wait', 'blocked', []]);
  assert.equal(lane.read().facts.local, undefined);
  assert.equal(lane.read().attempt.id, id);
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'failed');
  assert.equal(lane.read().pending, null);
  assert.equal(lane.read().firstFailure.sha256, lane.read().facts.failure);
});

test('attempt: withdrawing a failed request blocks publication until explicitly re-requested and verified', async t => {
  const lane = await requested(t);
  lane.mode('fail');
  const id = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'failed');
  lane.live.recovery = { failure: lane.read().facts.failure, kind: 'external-recovery', evidence: digest('fixed') };
  lane.update({ localRequested: false });

  const observed = await publication(lane);

  assert.deepEqual(observed, ['blocked', 'blocked', []]);
  lane.rotate();
  assert.equal((await dispatchAttempt(lane.request('verify-local'), lane.lead())).status, 'blocked');
  lane.update({ localRequested: true });
  lane.mode('normal');
  const retry = await lane.run('verify-local');
  assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
  assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
});

test('attempt: B completes back in A without adopting B as A or leaving a stuck attempt', async t => {
  const lane = await afterLocalPass(t);
  const id = await lane.run('verify-local');
  lane.live.localEnvironmentDigest = digest('env');

  const settled = await reconcileAttempt(id, lane.lead());

  assert.equal(settled.status, 'superseded');
  assert.equal(lane.read().attempt, null);
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stale');
  assert.deepEqual(await publication(lane), ['verify-local', 'blocked', []]);
  lane.rotate();
  const fresh = await lane.run('verify-local');
  assert.notEqual(fresh, id);
  assert.equal((await reconcileAttempt(fresh, lane.lead())).status, 'passed');
});

test('attempt: a pending intent excludes publication but an existing operation is observed, never replayed', async t => {
  const lane = await afterLocalPass(t);
  const io = lane.lead();
  let intent;
  const stopped = { ...io, write(next) {
    io.write(next);
    if (next.attempt?.token === null) { intent = next; throw new TypeError('lost lead'); }
  } };
  await assert.rejects(dispatchAttempt(lane.request('verify-local'), stopped), /lost lead/);
  lane.live.localEnvironmentDigest = digest('env');

  assert.deepEqual(await publication(lane), ['wait', 'blocked', []]);

  const { id } = intent.attempt;
  const host = { ...io.host, observe: (_, ref) => ({ id, inputDigest: ref.sha256, checkout: io.owner.checkout,
    agent: 'node', worker: 'node', state: 'not-started', sealed: true }) };
  assert.equal((await reconcileAttempt(id, { ...io, host })).status, 'not-started');
  assert.deepEqual(await publication(lane), ['create-pr', 'pending', ['push']]);
  assert.deepEqual(await publication(lane), ['create-pr', 'blocked', []]);
  assert.deepEqual(await publication(lane, lane.git('rev-parse', 'HEAD')), ['create-pr', 'observed', []]);
});
