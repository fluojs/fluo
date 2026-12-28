import assert from 'node:assert/strict';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';

const interruption = process.platform === 'linux' ? 'signal' : 'cancel';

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
  const { attempt } = io.read();
  assert.equal(attempt.id, id);
  const { close: observed } = JSON.parse(readFileSync(attempt.close.path));
  const receipt = JSON.parse(readFileSync(observed.checks[0].receipt.path));
  if (process.platform === 'linux') {
    assert.match(receipt.events, /\nsignal 15\nsettled\n$/u);
  } else {
    assert.deepEqual([receipt.cancelled, receipt.exit_code, receipt.signal], [true, 0, null]);
  }
}

test('recovery: neither replaying the predecessor nor an entire older projection refunds a retry', async t => {
  const lane = fixture(t, 2);
  await lane.candidate();
  const first = await fail(lane, 'verify');
  const initial = lane.read();
  lane.mode('signal');
  const signal = await reconcileAttempt(await lane.run('verify'), lane.lead());
  lane.rotate();
  lane.mode(interruption);
  const id = await lane.run('verify');
  assert.notEqual(id, signal.id);
  const io = lane.lead();
  const project = patch => io.write({ ...io.read(), ...patch, revision: io.read().revision + 1 });
  const restore = async () => {
    const exact = io.read();
    for (const last of [first, undefined, initial.candidate.ref]) {
      project({ last });
      const before = io.read();

      const result = await reconcileAttempt(id, io);

      assert.equal(result.status, 'blocked');
      assert.deepEqual(io.read(), before);
    }
    project(exact);
  };
  await restore();
  await close(lane, id);
  await restore();
  const stopped = await reconcileAttempt(id, io);
  assert.equal(stopped.status, 'stopped');
  assert.deepEqual(JSON.parse(readFileSync(stopped.ref.path)).previous, signal.ref);
  assert.equal(io.read().facts.usedRetries, 2);
  lane.rotate();
  const paid = lane.read();
  const current = lane.lead();
  for (const patch of [{ last: signal.ref }, { last: undefined }, { ...initial, owner: paid.owner }]) {
    project(patch);
    const before = current.read();
    const result = await dispatchAttempt(lane.request('verify'), current);
    assert.equal(result.reason, 'unverified-history');
    assert.deepEqual(current.read(), before);
    project(paid);
  }
  assert.equal((await dispatchAttempt(lane.request('verify'), current)).reason, 'retry-budget');
  assert.deepEqual(current.read().firstFailure, first);
});

test('recovery: the same spend cannot substitute a different predecessor of a sealed gate', async t => {
  const lane = fixture(t, 3);
  const failure = digest('inherited');
  lane.update({ usedRetries: 2, failure });
  lane.live.recovery = { failure, kind: 'external-recovery', evidence: digest('fixed') };
  const seal = async () => {
    const io = lane.lead();
    const approvals = [...lane.live.approvals];
    const host = { ...io.host, async enroll(id, input) {
      const gate = await io.host.enroll(id, input);
      lane.live.approvals.pop();
      return gate;
    } };
    const started = await dispatchAttempt(lane.request('implement'), { ...io, host });
    lane.live.approvals = approvals;
    assert.equal(started.status, 'stale');
    return started.id;
  };
  const first = await reconcileAttempt(await seal(), lane.lead());
  lane.rotate();
  const second = await reconcileAttempt(await seal(), lane.lead());
  lane.rotate();
  const id = await seal();
  const io = lane.lead();
  const exact = io.read();
  io.write({ ...exact, last: first.ref });

  const conflict = await reconcileAttempt(id, io);

  assert.equal(conflict.status, 'blocked');
  io.write(exact);
  const result = await reconcileAttempt(id, io);
  assert.equal(result.status, 'not-started');
  assert.deepEqual(JSON.parse(readFileSync(result.ref.path)).previous, second.ref);
  assert.equal(io.read().facts.usedRetries, 2);
  lane.rotate();
  const current = lane.lead();
  const settled = current.read();
  current.write({ ...settled, last: second.ref, revision: settled.revision + 1 });
  assert.equal(proposal(current.read(), current.owner, lane.observe().obs).reason, 'unverified-history');
  current.write({ ...settled, revision: settled.revision + 2 });
  await lane.candidate();
  assert.equal(lane.read().facts.usedRetries, 3);
});

for (const budget of [1, 2]) {
  test(`recovery: replaying facts after ${interruption === 'signal' ? 'SIGTERM' : 'cancellation'} cannot refund ${budget} spent retries`, async t => {
    const lane = fixture(t, budget);
    await lane.candidate();
    const first = await fail(lane, 'verify');
    const initial = lane.read().facts;
    if (budget === 2) {
      lane.mode('signal');
      assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'stopped');
      lane.rotate();
    }
    lane.mode(interruption);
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
