import assert from 'node:assert/strict';
import { cpSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';

for (const mode of ['replaced', 'missing', 'interrupted']) {
  test(`dispatch: ${mode} enrollment seals the gate without work or verification credit`, async t => {
    const lane = fixture(t);
    await lane.candidate();
    const io = lane.lead();
    const { checkout } = io.owner;
    const copy = join(lane.root, 'copy');
    const original = join(lane.root, 'original');
    const controller = new AbortController();
    const events = [];
    const host = { ...io.host, async enroll(id, ref) {
      if (mode === 'replaced') {
        cpSync(checkout, copy, { recursive: true });
        renameSync(checkout, original);
        renameSync(copy, checkout);
      }
      const gate = await io.host.enroll(id, ref);
      if (mode === 'replaced') {
        renameSync(checkout, copy);
        renameSync(original, checkout);
        writeFileSync(join(copy, 'answer'), 'wrong');
      }
      if (mode === 'interrupted') { controller.abort(); }
      return mode === 'missing' ? { ...gate, cwdIdentity: undefined } : gate;
    }, release(id, ref) {
      events.push('release');
      io.host.release(id, ref);
    }, seal(id, ref) {
      events.push('seal');
      return io.host.seal(id, ref);
    } };
    lane.mode('fail');

    const result = await dispatchAttempt(lane.request('verify'), { ...io, host, signal: controller.signal });

    assert.equal(result.status, 'stale');
    assert.deepEqual(events, ['seal']);
    assert.equal(assertOwnership(io.owner).state, 'active');
    assert.deepEqual(io.host.observe(result.id, io.read().attempt.input).checks, []);
    assert.equal((await reconcileAttempt(result.id, lane.lead())).status, 'not-started');
    assert.equal(io.read().facts.verification, undefined);
    assert.equal(io.read().facts.usedRetries, undefined);
    lane.rotate();
    lane.mode('normal');
    const fresh = await lane.run('verify');
    assert.notEqual(fresh, result.id);
    assert.equal((await reconcileAttempt(fresh, lane.lead())).status, 'passed');
  });
}

test('admission: a stale or missing worker cwd cannot earn a candidate approval', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  const { input, token } = io.read().attempt;
  const close = io.host.observe(id, input);
  for (const cwdIdentity of [undefined, '1:2']) {
    const host = { ...io.host, observe: () => ({ ...close, cwdIdentity }) };

    const result = await reconcileAttempt(id, { ...io, host });

    assert.equal(result.status, 'waiting');
    assert.equal(assertOwnership(io.owner).token, token);
    assert.equal(io.read().candidate, undefined);
  }
  assert.equal((await reconcileAttempt(id, io)).status, 'candidate');
});

test('dispatch: a second issue can acquire the budget writer during release and admission probes', async t => {
  const lane = fixture(t);
  lane.mode('hold');
  const io = lane.lead();
  using other = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  const lead = { ...io, current() {
    other.exec('BEGIN IMMEDIATE; ROLLBACK');
    return io.current();
  } };

  const started = await dispatchAttempt(lane.request('implement'), lead);

  assert.equal(started.status, 'running');
  await lane.finish();
  assert.equal((await reconcileAttempt(started.id, lead)).status, 'candidate');
});

test('dispatch: replacing the checkout with an identical copy during binding seals the original process', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  const { checkout } = io.owner;
  const replacement = join(lane.root, 'copy');
  const original = join(lane.root, 'original');
  cpSync(checkout, replacement, { recursive: true });
  const lead = { ...io, write(state) {
    io.write(state);
    if (state.attempt?.binding) {
      renameSync(checkout, original);
      renameSync(replacement, checkout);
      writeFileSync(join(original, 'answer'), 'wrong');
    }
  } };

  await assert.rejects(dispatchAttempt(lane.request('verify'), lead), /mismatched owner/);

  const { id, input } = io.read().attempt;
  assert.deepEqual(io.host.observe(id, input).checks, []);
  assert.equal(readFileSync(join(original, 'answer'), 'utf8'), 'wrong');
  renameSync(checkout, replacement);
  renameSync(original, checkout);
  assert.equal((await reconcileAttempt(id, io)).status, 'frozen');
  assert.equal(io.read().facts.verification, undefined);
});

for (const [mode, expected] of [['fail', 'failed'], ['signal', 'stopped']]) {
  test(`admission: missing ${mode} output retains the ungraded attempt until restored`, async t => {
    const lane = fixture(t);
    await lane.candidate();
    lane.mode(mode);
    const id = await lane.run('verify');
    const io = lane.lead();
    const dir = dirname(io.read().attempt.input.path);
    const path = join(dir, process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
    const original = readFileSync(path);
    const race = { ...io, withLock(record) {
      if (io.read().attempt?.close) { unlinkSync(path); }
      return io.withLock(record);
    } };

    await assert.rejects(reconcileAttempt(id, race), { code: 'ENOENT' });

    assert.equal(io.read().attempt.id, id);
    assert.equal(io.read().firstFailure, undefined);
    assert.equal(io.read().facts.failure, undefined);
    writeFileSync(path, original, { flag: 'wx' });
    const result = await reconcileAttempt(id, io);
    assert.equal(result.status, expected);
    assert.deepEqual(io.read().firstFailure, mode === 'fail' ? result.ref : undefined);
  });
}

test('dispatch: failed SQLite binding requires a sealed, matching exit before returning the Node slot', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  using peer = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  const host = { ...io.host, async enroll(id, input) {
    const gate = await io.host.enroll(id, input);
    peer.exec('BEGIN IMMEDIATE');
    return gate;
  }, seal(id, input) {
    peer.exec('ROLLBACK');
    return io.host.seal(id, input);
  } };
  await assert.rejects(dispatchAttempt(lane.request('verify'), { ...io, host }), { errcode: 5 });
  const { id, input, token } = io.read().attempt;
  const close = host.observe(id, input);
  assert.deepEqual(close.checks, []);
  interruptOwnership(io.owner);
  for (const patch of [{ birth: 'reused' }, { state: 'running' }, { descendants: 1 }, { streamsClosed: false },
    { checks: [{ exit: 0 }] }]) {
    const changed = { ...host, observe: () => ({ ...close, ...patch }) };
    assert.equal((await reconcileAttempt(id, { ...io, host: changed })).status, 'waiting');
    assert.equal(assertOwnership(io.owner).token, token);
  }

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'not-started');
  assert.equal(assertOwnership(io.owner).token, null);
  assert.equal(lane.read().facts.usedRetries, undefined);
  assert.equal((await reconcileAttempt(id, io)).status, 'stale');
  lane.rotate();
  const retry = await lane.run('verify');
  assert.notEqual(retry, id);
  assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
});

test('dispatch: async observation without a synchronous current view cannot enroll a worker', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const lead = { ...io, current: undefined, observe: async () => io.observe() };

  await assert.rejects(dispatchAttempt(lane.request('implement'), lead), /synchronous current/);

  assert.equal(io.read().attempt, undefined);
  assert.equal(assertOwnership(io.owner).token, null);
});

test('dispatch: losing a seal reply after failed binding requires separate supervisor confirmation', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  using peer = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  const host = { ...io.host, async enroll(id, input) {
    const gate = await io.host.enroll(id, input);
    peer.exec('BEGIN IMMEDIATE');
    return gate;
  }, async seal(id, input) {
    peer.exec('ROLLBACK');
    await io.host.seal(id, input);
    throw new TypeError('seal reply lost');
  } };
  await assert.rejects(dispatchAttempt(lane.request('implement'), { ...io, host }), error =>
    error.error?.message === 'seal reply lost' && error.suppressed?.errcode === 5);
  const { id, input, token } = io.read().attempt;
  const close = host.observe(id, input);
  assert.equal((await reconcileAttempt(id, io)).status, 'waiting');
  assert.equal(assertOwnership(io.owner).token, token);
  const confirmed = { ...host, observe: () => ({ ...close, sealed: true }) };

  const settled = await reconcileAttempt(id, { ...io, host: confirmed });

  assert.equal(settled.status, 'not-started');
  assert.equal(assertOwnership(io.owner).token, null);
  assert.equal(io.read().candidate, undefined);
});

test('dispatch: a rejected current view seals the child without an unhandled rejection', async t => {
  const lane = fixture(t);
  const io = lane.lead();
  const failure = new TypeError('current view unavailable');
  const lead = { ...io, current: () => Promise.reject(failure) };

  await assert.rejects(dispatchAttempt(lane.request('implement'), lead), error =>
    error.cause === failure && /synchronous current/.test(error.message));

  const { id } = io.read().attempt;
  assert.equal((await reconcileAttempt(id, io)).status, 'not-started');
});

test('dispatch: rejected transport after notification never seals or repeats the uncertain send', async t => {
  const lane = fixture(t);
  lane.mode('hold');
  const io = lane.lead();
  const failure = new TypeError('notification reply lost');
  const host = { ...io.host, release(id, input) {
    io.host.release(id, input);
    return Promise.reject(failure);
  } };

  await assert.rejects(dispatchAttempt(lane.request('implement'), { ...io, host }), error => error.cause === failure);

  const { id } = io.read().attempt;
  assert.equal((await reconcileAttempt(id, io)).status, 'waiting');
  assert.equal((await dispatchAttempt(lane.request('implement'), io)).status, 'stale');
  await lane.finish();
  assert.equal((await reconcileAttempt(id, io)).status, 'candidate');
});
