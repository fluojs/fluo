import assert from 'node:assert/strict';
import { chmodSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { reconcileAttempt } from './attempt.mjs';
import { fixture } from './attempt-fixture.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { inspectChecks, load } from './evidence.mjs';
import { decideNext } from './decision.mjs';
import { assertOwnership } from './ownership.mjs';

test('evidence: dirty close freezes staged, unstaged and untracked bytes and blocks another writer', async t => {
  const lane = fixture(t);
  lane.mode('dirty');
  const id = await lane.run('implement');

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'frozen');
  const { target } = load(dirname(result.ref.path), result.ref);
  assert.match(target.dirty.staged, /\+staged/);
  assert.match(target.dirty.unstaged, /\+unstaged/);
  assert.equal(Buffer.from(target.dirty.untracked[0].bytes, 'base64').toString(), 'preserve');
  assert.equal(lane.read().facts.blocker, 'dirty-worktree');
  assert.equal(decideNext(lane.read().text, lane.read().facts, lane.observe().obs).reason, 'dirty-worktree');
  assert.equal((await dispatchAttempt(lane.request('implement'), lane.lead())).status, 'waiting');
  assert.equal(readFileSync(join(lane.lead().owner.checkout, 'new'), 'utf8'), 'preserve');
});

test('evidence: a lost return needs a fresh approval; missing original RED prevents independent verification', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();

  await assert.rejects(reconcileAttempt(id, { ...io, observe: () => ({ ...lane.observe(), approval: null }) }), /candidate approval/);

  assert.equal(lane.read().candidate, undefined);
  const result = await reconcileAttempt(id, lane.lead());
  assert.equal(result.status, 'candidate');
  lane.rotate();
  const dir = dirname(result.ref.path);
  unlinkSync(join(dir, process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log'));
  await assert.rejects(dispatchAttempt(lane.request('verify'), lane.lead()), { code: 'ENOENT' });
  assert.equal(lane.read().facts.verification, undefined);
});

test('evidence: edited request and cross-attempt receipt cannot authorize a result', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const { input } = lane.read().attempt;
  const io = lane.lead();
  const close = io.host.observe(id, input);
  const wrong = { ...io.host, observe: () => ({ ...close, id: 'previous' }) };

  const result = await reconcileAttempt(id, { ...io, host: wrong });

  assert.equal(result.status, 'waiting');
  chmodSync(input.path, 0o600);
  writeFileSync(input.path, '{}', { flag: 'w' });
  await assert.rejects(reconcileAttempt(id, io), /changed original/);
  assert.equal(lane.read().candidate, undefined);
});

test('evidence: replacement commit after recorded close cannot inherit approval or checks', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  await assert.rejects(reconcileAttempt(id, { ...io, observe: () => ({ ...lane.observe(), approval: null }) }), /candidate approval/);
  writeFileSync(join(io.owner.checkout, 'answer'), 'different');
  lane.git('commit', '-qam', 'another commit');

  await assert.rejects(reconcileAttempt(id, lane.lead()), /changed after close/);

  assert.equal(lane.read().candidate, undefined);
  assert.equal(lane.read().facts.verification, undefined);
});

test('evidence: actual SIGTERM closes the attempt without a grade and permits a new assignment', async t => {
  const lane = fixture(t);
  await lane.candidate();
  lane.mode('signal');
  const id = await lane.run('verify');
  const io = lane.lead();
  const { input } = lane.read().attempt;
  const [check] = io.host.observe(id, input).checks;
  const receipt = JSON.parse(readFileSync(check.receipt.path));
  if (process.platform === 'linux') {
    assert.match(receipt.events, /\nsignal 15\nsettled\n$/u);
  } else {
    assert.deepEqual([receipt.exit_code, receipt.signal, receipt.closed], [null, 'SIGTERM', true]);
  }

  const result = await reconcileAttempt(id, io);

  const { checked } = load(dirname(result.ref.path), result.ref);
  assert.deepEqual(checked, { status: 'interrupted', index: 0, signal: process.platform === 'linux' ? 15 : 'SIGTERM' });
  assert.equal(result.status, 'stopped');
  assert.equal(assertOwnership(io.owner).settled, true);
  assert.equal(lane.read().attempt, null);
  assert.equal(lane.read().facts.failure, undefined);
  assert.equal(lane.read().facts.verification, undefined);
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'stale');
  lane.rotate();
  lane.mode('normal');
  const fresh = await lane.run('verify');
  assert.notEqual(fresh, id);
  assert.equal((await reconcileAttempt(fresh, lane.lead())).status, 'passed');
});

test('evidence: failed GREEN alongside dirty work freezes bytes and keeps the first failure after unblocking', async t => {
  const lane = fixture(t);
  lane.mode('fail');
  const id = await lane.run('implement');
  const io = lane.lead();
  const { input } = lane.read().attempt;
  const dir = dirname(input.path);
  const { checks } = io.host.observe(id, input);
  assert.deepEqual(checks.map(check => check.exit), [1, 1]);
  assert.deepEqual(inspectChecks(dir, load(dir, input), checks), { status: 'failed', index: 1 });

  const result = await reconcileAttempt(id, io);

  const { facts, firstFailure, text } = lane.read();
  assert.equal(result.status, 'frozen');
  assert.match(load(dir, result.ref).target.dirty.unstaged, /\+42/);
  assert.equal(facts.blocker, 'dirty-worktree');
  assert.equal(facts.failure, result.ref.sha256);
  assert.deepEqual(firstFailure, result.ref);
  delete facts.blocker;
  assert.equal(decideNext(text, facts, lane.observe().obs).reason, 'recovery-evidence');
});

for (const action of ['verify', 'verify-local']) {
  test(`evidence: ${action} stream removed during observation cannot earn credit`, async t => {
    const lane = fixture(t);
    if (action === 'verify') {
      await lane.candidate();
    } else {
      await lane.verified();
      lane.update({ localRequested: true, review: { ...lane.read().facts.verification,
        policyDigest: lane.live.policyDigest, reviewDigest: 'a'.repeat(64) } });
    }
    const id = await lane.run(action);
    const io = lane.lead();
    const dir = dirname(lane.read().attempt.input.path);
    const path = join(dir, process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
    const original = readFileSync(path);
    const race = { ...io, async observe() {
      const live = await io.observe();
      unlinkSync(path);
      return live;
    } };

    await assert.rejects(reconcileAttempt(id, race), { code: 'ENOENT' });

    assert.equal(lane.read().facts[action === 'verify' ? 'verification' : 'local'], undefined);
    assert.equal(lane.read().attempt.id, id);
    writeFileSync(path, original, { flag: 'wx' });
    assert.equal((await reconcileAttempt(id, lane.lead())).status, 'passed');
  });
}

if (process.platform === 'darwin') {
  test('evidence: actual cancelled command exiting zero is stopped and a fresh run is required', async t => {
    const lane = fixture(t);
    await lane.candidate();
    lane.mode('cancel');
    const id = await lane.run('verify');
    const io = lane.lead();
    const [check] = io.host.observe(id, lane.read().attempt.input).checks;
    const receipt = JSON.parse(readFileSync(check.receipt.path));
    assert.deepEqual([receipt.closed, receipt.cancelled, receipt.forced, receipt.exit_code, receipt.signal],
      [true, true, false, 0, null]);

    const result = await reconcileAttempt(id, io);

    assert.equal(result.status, 'stopped');
    assert.equal(io.read().facts.verification, undefined);
    assert.equal(io.read().facts.failure, undefined);
    assert.equal(io.read().attempt, null);
    lane.rotate();
    lane.mode('normal');
    const retry = await lane.run('verify');
    assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
  });
}

test('evidence: changed receipt after observation inside the admission lock cannot project verification', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const id = await lane.run('verify');
  const io = lane.lead();
  const [check] = io.host.observe(id, lane.read().attempt.input).checks;
  const path = check.receipt.path;
  const original = readFileSync(path);
  const raced = { ...io, withLock(record) {
    if (io.read().attempt.close) { writeFileSync(path, Buffer.concat([original, Buffer.from(' ')])); }
    return io.withLock(record);
  } };

  await assert.rejects(reconcileAttempt(id, raced), /changed original/);

  assert.equal(io.read().facts.verification, undefined);
  writeFileSync(path, original);
  assert.equal((await reconcileAttempt(id, io)).status, 'passed');
});

test('evidence: the first failed check does not excuse a missing later command stream', async t => {
  const lane = fixture(t, 1, ['answer', 'repeat']);
  await lane.candidate();
  lane.mode('fail');
  const id = await lane.run('verify');
  const io = lane.lead();
  const { input } = io.read().attempt;
  const dir = dirname(input.path);
  const { checks } = io.host.observe(id, input);
  assert.deepEqual(checks.map(check => [check.id, check.exit]), [['answer', 1], ['repeat', 1]]);
  const path = join(dir, process.platform === 'linux' ? 'check-1.stdout' : 'native/check-1.stdout.raw.log');
  const bytes = readFileSync(path);
  const raced = { ...io, withLock(record) {
    if (io.read().attempt.close) { unlinkSync(path); }
    return io.withLock(record);
  } };

  await assert.rejects(reconcileAttempt(id, raced), { code: 'ENOENT' });

  assert.equal(io.read().attempt.id, id);
  assert.equal(io.read().firstFailure, undefined);
  writeFileSync(path, bytes, { flag: 'wx' });
  const result = await reconcileAttempt(id, io);
  assert.equal(result.status, 'failed');
  assert.deepEqual(load(dir, io.read().firstFailure).checked, { status: 'failed', index: 0 });
  assert.equal(io.read().facts.failure, result.ref.sha256);
  assert.equal((await reconcileAttempt(id, io)).status, 'stale');
});
