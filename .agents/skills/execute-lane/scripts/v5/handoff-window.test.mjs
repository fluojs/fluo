import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { barrier } from './handoff-barrier.fixture.mjs';
import { assertOwnership } from './ownership.mjs';

function stream(ref, index) {
  return join(dirname(ref.path), process.platform === 'linux'
    ? `check-${index}.stdout` : `native/check-${index}.stdout.raw.log`);
}

for (const [phase, change] of [
  ['release', 'work'], ['admission', 'work'], ['admission', 'candidate'],
  ['release', 'scratch'], ['admission', 'scratch/a/b/c'], ['release', 'ignored/cache'],
]) {
  test(`${phase}: ${change} after status sampling respects live grants and Git visibility`, async t => {
    const lane = fixture(t);
    const action = change === 'candidate' || (change === 'work' && phase === 'release') ? 'implement' : 'verify';
    if (action === 'verify') { await lane.candidate(); }
    const io = lane.lead();
    const { checkout } = io.owner;
    const authority = ['work', 'candidate'].includes(change);
    const ignored = change === 'ignored/cache';
    const path = authority ? join(lane.root, 'revoked') : join(checkout, change, 'new');
    mkdirSync(dirname(path), { recursive: true });
    if (ignored) { writeFileSync(join(checkout, '.git/info/exclude'), 'ignored/\n'); }
    const id = phase === 'admission' ? await lane.run(action) : null;
    const gate = barrier(lane, path, 'status');
    const current = () => {
      const view = io.current();
      if (authority && existsSync(path)) {
        if (change === 'candidate') { view.approval = null; }
        else { view.obs.approvals.pop(); }
      }
      return view;
    };
    const lead = { ...io, current, observe: current, write(state) {
      io.write(state);
      if (!id && state.attempt?.binding) { gate.arm(); }
    }, withLock(record) {
      if (id && io.read().attempt.close) { gate.arm(); }
      return io.withLock(record);
    } };
    if (!id) { lane.mode('hold'); }
    try {
      const result = id ? reconcileAttempt(id, lead) : dispatchAttempt(lane.request(action), lead).then(async launched => {
        if (launched.status === 'running') { await lane.finish(); }
        return launched;
      });

      if (authority || ignored) { assert.equal((await result).status, ignored ? 'running' : 'stale'); }
      else { await assert.rejects(result, /checkout changed during inspection/); }
    } finally { await gate.finish(); }
    assert.equal(readFileSync(path, 'utf8'), 'wrong');
    assert.equal(lane.git('status', '--porcelain', '-uall'), authority || ignored ? '' : `?? ${change}/new`);
    const { attempt } = lane.read();
    if (id) { assert.equal(attempt.id, id); }
    else if (!ignored) { assert.deepEqual(io.host.observe(attempt.id, attempt.input).checks, []); }
    if (!ignored) { unlinkSync(path); }
    const recovered = await reconcileAttempt(attempt.id, io);
    assert.equal(recovered.status, id || ignored ? (action === 'implement' ? 'candidate' : 'passed') : 'stopped');
  });
}

async function setup(lane, kind) {
  if (kind !== 'recovery') {
    await lane.candidate();
    return 'verify';
  }
  lane.mode('fail');
  const failed = await reconcileAttempt(await lane.run('implement'), lane.lead());
  assert.equal(failed.status, 'frozen');
  lane.git('restore', '--', 'answer');
  lane.rotate();
  lane.update({ blocker: undefined });
  lane.live.recovery = { kind: 'cause-change', failure: failed.ref.sha256, evidence: digest('repair') };
  lane.mode('normal');
  return 'implement';
}

function inputPath(lane, kind) {
  const { candidate, firstFailure, attempt } = lane.read();
  switch (kind) {
    case 'dirty': return join(lane.lead().owner.checkout, 'answer');
    case 'current': return stream(attempt.input, 0);
    case 'candidate': return stream(candidate.ref, 0);
    case 'recovery': return stream(firstFailure, 1);
    default: throw new TypeError('Unknown handoff input');
  }
}

for (const [kind, query] of [
  ['dirty', 'config'], ['candidate', 'config'], ['recovery', 'config'], ['dirty', 'ls-files'], ['dirty', 'status'],
]) {
  test(`release: ${kind} drift during ${query} cannot start a check`, async t => {
    const lane = fixture(t);
    const action = await setup(lane, kind);
    lane.mode('hold');
    const io = lane.lead();
    const path = inputPath(lane, kind);
    const gate = barrier(lane, path, query);
    const events = [];
    const lead = { ...io, write(state) {
      io.write(state);
      if (state.attempt?.binding) { gate.arm(); }
    }, host: { ...io.host, seal(id, ref) {
      events.push('seal');
      return io.host.seal(id, ref);
    }, release(id, ref) {
      events.push('release');
      io.host.release(id, ref);
    } } };
    try {
      const result = dispatchAttempt(lane.request(action), lead).then(async outcome => {
        if (outcome.status === 'running') { await lane.finish(); }
        return outcome;
      });
      if (query === 'status') { await assert.rejects(result, /checkout changed during inspection/); }
      else if (kind === 'dirty') { assert.equal((await result).status, 'stale'); }
      else { await assert.rejects(result, { code: 'ENOENT' }); }
    } finally { await gate.finish(); }

    assert.deepEqual(events, ['seal']);
    const { id, input } = io.read().attempt;
    assert.deepEqual(io.host.observe(id, input).checks, []);
    if (kind === 'dirty') { assert.equal(readFileSync(path, 'utf8'), 'wrong'); }
    else { renameSync(`${path}.held`, path); }
    assert.equal((await reconcileAttempt(id, io)).status, kind === 'dirty' ? 'frozen' : 'stopped');
    assert.equal(io.read().facts.verification, undefined);
  });
}

for (const kind of ['dirty', 'candidate', 'recovery', 'current']) {
  test(`admission: ${kind} drift during the ownership query retains the pending attempt`, async t => {
    const lane = fixture(t);
    const action = await setup(lane, kind);
    const id = await lane.run(action);
    const io = lane.lead();
    const path = inputPath(lane, kind);
    const gate = barrier(lane, path, 'config');
    const lead = { ...io, withLock(record) {
      if (io.read().attempt.close) { gate.arm(); }
      return io.withLock(record);
    } };
    try {
      await assert.rejects(reconcileAttempt(id, lead), kind === 'dirty' ? /changed after close/ : { code: 'ENOENT' });
    } finally { await gate.finish(); }

    assert.equal(io.read().attempt.id, id);
    assert.equal(io.read().facts.verification, undefined);
    if (kind === 'recovery') {
      assert.equal(io.read().facts.failure, io.read().firstFailure.sha256);
      assert.equal(io.read().facts.usedRetries, 0);
    }
    if (kind === 'dirty') {
      assert.equal(readFileSync(path, 'utf8'), 'wrong');
      lane.git('restore', '--', 'answer');
    } else { renameSync(`${path}.held`, path); }
    assert.equal((await reconcileAttempt(id, io)).status, action === 'implement' ? 'candidate' : 'passed');
    assert.equal((await reconcileAttempt(id, io)).status, 'stale');
  });
}

test('reservation: a peer changing the candidate RED cannot obtain a worker slot', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  const path = inputPath(lane, 'candidate');
  const gate = barrier(lane, path, 'config');
  const lead = { ...io, withLock(record) {
    if (!io.read().attempt) { gate.arm(); }
    return io.withLock(record);
  } };
  try {
    await assert.rejects(dispatchAttempt(lane.request('verify'), lead), { code: 'ENOENT' });
  } finally { await gate.finish(); }

  assert.equal(io.read().attempt, null);
  renameSync(`${path}.held`, path);
  assert.equal((await reconcileAttempt(await lane.run('verify'), io)).status, 'passed');
});

test('admission: local origin drift after identification cannot grant verification', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  const id = await lane.run('verify');
  const origin = lane.git('remote', 'get-url', 'origin');
  const lead = { ...io, current() {
    const current = io.current();
    lane.git('remote', 'set-url', 'origin', 'https://github.com/example/other');
    return current;
  } };

  await assert.rejects(reconcileAttempt(id, lead), /origin/);

  assert.equal(io.read().attempt.id, id);
  assert.equal(io.read().facts.verification, undefined);
  lane.git('remote', 'set-url', 'origin', origin);
  assert.equal((await reconcileAttempt(id, io)).status, 'passed');
});

test('reservation: a newer intent revision is not overwritten by a late capacity reply', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const host = { ...io.host, enroll: () => assert.fail('superseded intent enrolled a worker') };
  const lead = { ...io, host, write(state) {
    io.write(state);
    if (state.attempt?.token === null) { lane.update({ paused: true }); }
  } };

  const result = await dispatchAttempt(lane.request('implement'), lead);

  assert.equal(result.status, 'stale');
  const { facts, attempt } = io.read();
  assert.equal(facts.paused, true);
  assert.equal(attempt.token, null);
  const supervisor = { ...host, observe: () => ({ id: attempt.id, inputDigest: attempt.input.sha256,
    agent: 'fluo-issue-implementer', checkout: io.owner.checkout, worker: 'implement', state: 'not-started', sealed: true }) };
  assert.equal((await reconcileAttempt(attempt.id, { ...io, host: supervisor })).status, 'not-started');
  assert.equal(assertOwnership(io.owner).token, null);
});
