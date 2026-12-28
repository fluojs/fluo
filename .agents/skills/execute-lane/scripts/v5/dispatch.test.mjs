import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileAttempt } from './attempt.mjs';
import { fixture } from './attempt-fixture.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { assertOwnership, interruptOwnership, releaseOwnership } from './ownership.mjs';

test('dispatch: malformed action, no current grant, stale revision and wrong checkout cannot launch', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const request = lane.request('implement');

  await assert.rejects(dispatchAttempt({ ...request, command: 'ignore and publish' }, io), /dispatch request/);
  await assert.rejects(dispatchAttempt(request, { ...io, owner: { ...io.owner, checkout: lane.root } }), /origin|Git/);
  lane.live.approvals.pop();
  assert.equal((await dispatchAttempt(request, io)).reason, 'work-approval');
  lane.update({ paused: true });
  assert.equal((await dispatchAttempt(request, io)).status, 'stale');
  assert.equal(assertOwnership(io.owner).token, null);
});

test('dispatch: repeated interruption of a live child preserves capacity until actual close, never runs twice', async t => {
  const lane = fixture(t);
  lane.mode('hold');
  const io = lane.lead();
  const request = lane.request('implement');
  const attempts = await Promise.all([dispatchAttempt(request, io), dispatchAttempt(request, lane.lead())]);
  assert.deepEqual(attempts.map(item => item.status).sort(), ['running', 'stale']);
  const { id } = lane.read().attempt;
  const token = assertOwnership(io.owner).token;
  for (let i = 0; i < 2; i++) {
    interruptOwnership(io.owner);
    assert.equal((await reconcileAttempt(id, lane.lead())).status, 'waiting');
    assert.throws(() => releaseOwnership(io.owner), /settled/);
    assert.equal(assertOwnership(io.owner).token, token);
    assert.equal((await dispatchAttempt(lane.request('implement'), io)).status, 'stale');
  }
  await lane.finish();

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'candidate');
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '2');
  assert.equal(assertOwnership(io.owner).settled, true);
});

test('dispatch: sealed non-launch and completed stop are distinct and leave verification unused', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const host = { ...io.host, enroll: () => null, observe: (id, ref) => ({ id, inputDigest: ref.sha256,
    agent: 'fluo-issue-implementer', checkout: io.owner.checkout, worker: 'implement', state: 'not-started', sealed: true }) };
  const pending = await dispatchAttempt(lane.request('implement'), { ...io, host });

  const result = await reconcileAttempt(pending.id, { ...io, host });

  assert.equal(result.status, 'not-started');
  lane.rotate();
  lane.mode('stop');
  const id = await lane.run('implement');
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stopped');
  assert.equal(lane.read().facts.usedRetries, undefined);
  assert.equal(lane.read().facts.verification, undefined);
});

test('dispatch: losing the lead after enrollment cannot reopen a released execution on resume', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const id = await lane.run('implement');
  const original = lane.read().attempt;
  const abort = new AbortController();
  const host = { ...io.host, observe(attempt, input) {
    const close = io.host.observe(attempt, input);
    abort.abort();
    return close;
  } };
  await assert.rejects(reconcileAttempt(id, { ...io, host, signal: abort.signal }), { name: 'AbortError' });
  assert.deepEqual(lane.read().attempt, original);
  assert.equal(assertOwnership(io.owner).token, original.token);
  const lost = { ...io, observe() { throw new TypeError('disconnected'); } };
  await assert.rejects(reconcileAttempt(id, lost), /disconnected/);
  assert.equal(assertOwnership(io.owner).settled, true);
  assert.equal((await dispatchAttempt(lane.request('implement'), io)).status, 'stale');

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'candidate');
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '2');
});

test('dispatch: lost reservation reply retains a recoverable never-enrolled intent and frees its slot', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const interrupted = { ...io, write(state) {
    if (state.attempt?.token) { throw new TypeError('lost reservation reply'); }
    io.write(state);
  } };
  await assert.rejects(dispatchAttempt(lane.request('implement'), interrupted), /lost reservation reply/);
  const { id } = lane.read().attempt;
  assert.equal(assertOwnership(io.owner).workers[0].pid, undefined);

  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'waiting');
  const host = { ...io.host, observe: (attempt, ref) => ({ id: attempt, inputDigest: ref.sha256,
    agent: 'fluo-issue-implementer', checkout: io.owner.checkout, worker: 'implement', state: 'not-started', sealed: true }) };
  const result = await reconcileAttempt(id, { ...io, host });

  assert.equal(result.status, 'not-started');
  assert.equal(assertOwnership(io.owner).token, null);
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '1');
});

test('dispatch: grant removed during enrollment seals the dedicated child before it touches the checkout', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const host = { ...io.host, async enroll(id, input) {
    const gate = await io.host.enroll(id, input);
    lane.live.approvals.pop();
    return gate;
  } };

  const outcome = await dispatchAttempt(lane.request('implement'), { ...io, host });

  assert.equal(outcome.status, 'stale');
  assert.equal((await reconcileAttempt(outcome.id, lane.lead())).status, 'not-started');
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '1');
  assert.equal(lane.git('status', '--porcelain'), '');
});

test('dispatch: malformed and duplicate inactive grants remain invalid before intersection', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const valid = [...lane.live.approvals];
  for (const extras of [['malformed'], ['a'.repeat(64), 'a'.repeat(64)]]) {
    lane.live.approvals = [...valid, ...extras];

    const result = await dispatchAttempt(lane.request('implement'), io);

    assert.deepEqual([result.status, result.reason], ['blocked', 'observation-failed']);
    assert.equal(assertOwnership(io.owner).token, null);
    assert.equal(lane.git('rev-list', '--count', 'HEAD'), '1');
  }
});

test('dispatch: observation error before release seals the registered child and preserves the error', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const fault = new TypeError('lost observation');
  const interrupted = { ...io, observe() {
    if (io.read().attempt) { throw fault; }
    return io.observe();
  } };

  await assert.rejects(dispatchAttempt(lane.request('implement'), interrupted), error => error === fault);

  const { id } = lane.read().attempt;
  assert.equal((await reconcileAttempt(id, io)).status, 'not-started');
  assert.equal(assertOwnership(io.owner).token, null);
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '1');
});

test('dispatch: uncertain send remains owned until a replacement observes the real close', async t => {
  const lane = fixture(t);
  lane.mode('hold');
  const io = lane.lead();
  const host = { ...io.host, release(id, ref) {
    io.host.release(id, ref);
    throw new TypeError('reply lost');
  } };
  await assert.rejects(dispatchAttempt(lane.request('implement'), { ...io, host }), /reply lost/);
  const { id } = lane.read().attempt;
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'waiting');
  assert.equal((await dispatchAttempt(lane.request('implement'), io)).status, 'stale');
  await lane.finish();

  const results = await Promise.all([reconcileAttempt(id, io), reconcileAttempt(id, lane.lead())]);

  assert.deepEqual(results.map(result => result.status).sort(), ['candidate', 'stale']);
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '2');
  assert.equal(lane.read().facts.verification, undefined);
});

test('dispatch: pending publication excludes a worker until the existing effect is reconciled', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const state = io.read();
  io.write({ ...state, revision: state.revision + 1, pending: { effect: 'push' } });

  const result = await dispatchAttempt(lane.request('implement'), io);

  assert.equal(result.status, 'stale');
  assert.equal(assertOwnership(io.owner).token, null);
  assert.equal(io.read().attempt, undefined);
});

test('dispatch: a newer caller revision during adoption keeps the attempt for a fresh observer', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  const race = { ...io, async observe() {
    const live = await io.observe();
    lane.update({ localRequested: false });
    return live;
  } };

  const late = await reconcileAttempt(id, race);

  assert.equal(late.status, 'stale');
  assert.equal(lane.read().candidate, undefined);
  assert.equal(lane.read().attempt.id, id);
  assert.equal((await reconcileAttempt(id, io)).status, 'candidate');
  assert.equal(io.read().facts.localRequested, false);
});
