import assert from 'node:assert/strict';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';

async function fail(lane, action) {
  lane.mode('fail');
  const result = await reconcileAttempt(await lane.run(action), lane.lead());
  assert.equal(result.status, 'failed');
  lane.rotate();
  lane.live.recovery = { failure: result.ref.sha256, kind: 'external-recovery', evidence: digest(result.ref) };
  return result.ref;
}

async function close(lane, id) {
  const io = lane.lead();
  const controller = new AbortController();
  await assert.rejects(reconcileAttempt(id, { ...io, signal: controller.signal, write(next) {
    io.write(next);
    if (next.attempt?.close) { controller.abort(); }
  } }), { name: 'AbortError' });
  assert.equal(io.read().attempt.id, id);
}

for (const budget of [1, 2]) {
  test(`recovery: replaying facts after cancellation cannot refund ${budget} spent retries`, async t => {
    const lane = fixture(t, budget);
    await lane.candidate();
    const first = await fail(lane, 'verify');
    const initial = lane.read().facts;
    if (budget === 2) {
      lane.mode('signal');
      assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'stopped');
      lane.rotate();
    }
    lane.mode('cancel');
    const id = await lane.run('verify');
    await close(lane, id);
    if (budget === 2) { lane.update(initial); }

    const stopped = await reconcileAttempt(id, lane.lead());

    assert.equal(stopped.status, 'stopped');
    assert.equal(lane.read().facts.usedRetries, budget);
    assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stale');
    lane.rotate();
    const paid = lane.read();
    assert.deepEqual(paid.firstFailure, first);
    assert.equal(paid.facts.failure, first.sha256);
    assert.equal((await dispatchAttempt(lane.request('verify'), lane.lead())).reason, 'retry-budget');
    for (const usedRetries of [0, undefined]) {
      lane.update({ ...initial, usedRetries });
      const before = lane.read();
      const next = proposal(before, lane.lead().owner, lane.observe().obs);
      lane.mode('hold');
      const extra = await dispatchAttempt(lane.request('verify'), lane.lead());
      if (extra.status === 'running') {
        await lane.finish();
        t.diagnostic(JSON.stringify(await reconcileAttempt(extra.id, lane.lead())));
      }
      assert.deepEqual([next.reason, extra.reason], ['retry-budget', 'retry-budget']);
      assert.deepEqual(lane.read(), before);
    }
    lane.update(paid.facts);
    assert.deepEqual(lane.read().last, stopped.ref);
  });
}

for (const outcome of ['superseded', 'frozen', 'passed']) {
  test(`recovery: the starting cost survives a stale projection before ${outcome} settlement`, async t => {
    const lane = fixture(t, 2);
    await lane.candidate();
    const first = await fail(lane, 'verify');
    await fail(lane, 'verify');
    assert.equal(lane.read().facts.usedRetries, 1);
    lane.mode('normal');
    const id = await lane.run('verify');
    const io = lane.lead();
    lane.update({ usedRetries: undefined });
    if (outcome === 'superseded') { io.write({ ...io.read(), purposeVersion: digest('replaced') }); }
    if (outcome === 'frozen') { writeFileSync(join(io.owner.checkout, 'note'), 'preserve'); }

    const result = await reconcileAttempt(id, lane.lead());

    assert.equal(result.status, outcome);
    assert.equal(lane.read().facts.usedRetries, 2);
    assert.deepEqual(lane.read().firstFailure, first);
    assert.equal(JSON.parse(readFileSync(result.ref.path)).close.checks.length, 1);
    if (outcome === 'passed') {
      lane.rotate();
      const { verification } = lane.read().facts;
      lane.update({ usedRetries: 0, localRequested: true, review: { ...verification,
        policyDigest: lane.live.policyDigest, reviewDigest: digest('accepted') } });
      await fail(lane, 'verify-local');
      assert.equal(lane.read().facts.usedRetries, 2);
      assert.equal((await dispatchAttempt(lane.request('verify-local'), lane.lead())).reason, 'retry-budget');
    }
  });
}

test('recovery: a sealed non-start preserves an earlier debit while the failure original is absent', async t => {
  const lane = fixture(t, 2);
  await lane.candidate();
  const first = await fail(lane, 'verify');
  lane.mode('signal');
  assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'stopped');
  lane.rotate();
  lane.mode('normal');
  lane.update({ usedRetries: undefined });
  const io = lane.lead();
  const held = `${first.path}.held`;
  const interrupted = { ...io, withLock(record) {
    if (io.read().attempt?.token) { renameSync(first.path, held); }
    return io.withLock(record);
  } };
  await assert.rejects(dispatchAttempt(lane.request('verify'), interrupted), { code: 'ENOENT' });
  const { id } = lane.read().attempt;
  lane.update({ usedRetries: 0 });

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'not-started');
  assert.equal(lane.read().facts.usedRetries, 1);
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stale');
  lane.rotate();
  await assert.rejects(dispatchAttempt(lane.request('verify'), lane.lead()), { code: 'ENOENT' });
  renameSync(held, first.path);
  assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'passed');
  assert.equal(lane.read().facts.usedRetries, 2);
  assert.deepEqual(lane.read().firstFailure, first);
});
