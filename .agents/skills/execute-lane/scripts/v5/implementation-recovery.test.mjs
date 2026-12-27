import assert from 'node:assert/strict';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { createContract, digest, parseIntake } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { load } from './evidence.mjs';
import { publish } from './publish.mjs';

function recover(lane, failure) {
  lane.live.recovery = { failure, kind: 'external-recovery', evidence: digest(lane.read().revision) };
}

async function fail(lane) {
  lane.mode('fail');
  const result = await reconcileAttempt(await lane.run('implement'), lane.lead());
  assert.equal(result.status, 'frozen');
  assert.equal(lane.read().facts.blocker, 'dirty-worktree');
  assert.equal(lane.read().facts.failure, result.ref.sha256);
  assert.equal(lane.git('diff', '--name-only'), 'answer');
  lane.git('restore', '--', 'answer');
  lane.update({ blocker: undefined });
  lane.rotate();
  lane.mode('normal');
  recover(lane, result.ref.sha256);
  return result.ref;
}

function stdout(ref, index) {
  const label = `check-${index}`;
  return join(dirname(ref.path), process.platform === 'linux' ? `${label}.stdout` : `native/${label}.stdout.raw.log`);
}

test('implementation: a missing failed GREEN at release seals the gate without spending a retry', async t => {
  const lane = fixture(t);
  const failure = await fail(lane);
  const path = stdout(failure, 1);
  const bytes = readFileSync(path);
  const io = lane.lead();
  const events = [];
  const host = { ...io.host, release(id, ref) {
    events.push('release');
    io.host.release(id, ref);
  }, seal(id, ref) {
    events.push('seal');
    return io.host.seal(id, ref);
  } };
  const lead = { ...io, host, withLock(record) {
    if (io.read().attempt?.token) { unlinkSync(path); }
    return io.withLock(record);
  } };

  await assert.rejects(dispatchAttempt(lane.request('implement'), lead), { code: 'ENOENT' });

  assert.deepEqual(events, ['seal']);
  const { id } = lane.read().attempt;
  assert.equal((await reconcileAttempt(id, io)).status, 'not-started');
  assert.equal(lane.read().facts.usedRetries, 0);
  lane.rotate();
  await assert.rejects(dispatchAttempt(lane.request('implement'), lane.lead()), { code: 'ENOENT' });
  writeFileSync(path, bytes, { flag: 'wx' });
  await lane.verified();
  assert.equal(lane.read().facts.usedRetries, 1);
  assert.deepEqual(lane.read().firstFailure, failure);
});

test('implementation: a changed latest RED inside admission cannot adopt a retry after two failures', async t => {
  const lane = fixture(t, 2);
  const first = await fail(lane);
  const latest = await fail(lane);
  const path = stdout(latest, 0);
  const bytes = readFileSync(path);
  const id = await lane.run('implement');
  const io = lane.lead();
  const lead = { ...io, withLock(record) {
    if (io.read().attempt.close) {
      unlinkSync(path);
      writeFileSync(path, 'PASS', { flag: 'wx' });
    }
    return io.withLock(record);
  } };

  await assert.rejects(reconcileAttempt(id, lead), /changed original|managed settlement mismatch/);

  assert.equal(lane.read().candidate, undefined);
  assert.equal(lane.read().facts.failure, latest.sha256);
  assert.equal(lane.read().facts.usedRetries, 1);
  assert.equal(lane.read().attempt.id, id);
  writeFileSync(path, bytes);
  assert.equal((await reconcileAttempt(id, io)).status, 'candidate');
  assert.equal(lane.read().facts.usedRetries, 2);
  assert.equal(lane.read().facts.failure, undefined);
  assert.deepEqual(lane.read().firstFailure, first);
});

test('implementation: a stopped attempt does not replace the latest failure or make it external', async t => {
  const lane = fixture(t, 2);
  const first = await fail(lane);
  const latest = await fail(lane);
  lane.mode('stop');
  assert.equal((await reconcileAttempt(await lane.run('implement'), lane.lead())).status, 'stopped');
  lane.rotate();
  lane.mode('normal');
  const retry = () => dispatchAttempt(lane.request('implement'), lane.lead());
  const { input } = load(dirname(latest.path), latest);
  for (const path of [latest.path, input.path, stdout(latest, 0)]) {
    const bytes = readFileSync(path);
    unlinkSync(path);
    await assert.rejects(retry(), { code: 'ENOENT' });
    assert.equal(lane.read().attempt, null);
    writeFileSync(path, bytes, { flag: 'wx' });
  }
  lane.update({ failure: first.sha256 });
  recover(lane, first.sha256);
  assert.equal((await retry()).status, 'blocked');
  lane.update({ failure: latest.sha256 });
  recover(lane, latest.sha256);
  await lane.candidate();
  assert.deepEqual(lane.read().firstFailure, first);
});

test('implementation: a pre-existing external failure needs proof but has no worker originals', async t => {
  const lane = fixture(t);
  const failure = digest('external');
  lane.update({ failure, usedRetries: 0 });
  assert.equal((await dispatchAttempt(lane.request('implement'), lane.lead())).reason, 'recovery-evidence');
  recover(lane, failure);
  lane.mode('stop');
  assert.equal((await reconcileAttempt(await lane.run('implement'), lane.lead())).status, 'stopped');
  lane.rotate();
  lane.mode('normal');
  await lane.verified();
  assert.equal(lane.read().facts.usedRetries, 1);
  assert.equal(lane.read().firstFailure, undefined);
});

test('implementation: recovered first failure still needs every original before publication without reviving debt', async t => {
  const lane = fixture(t, 2);
  const first = await fail(lane);
  await fail(lane);
  await lane.verified();
  review(lane, false);
  const io = lane.lead();
  const before = io.read();
  const { branch, owner, revision } = before;
  const { obs } = io.observe();
  const effects = [];
  const send = () => publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ branch, owner, obs, marker: null, tip: null }),
    write: pending => io.write({ ...before, revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });
  const { input, close } = load(dirname(first.path), first);
  for (const path of [first.path, input.path, close.checks[1].receipt.path, stdout(first, 0), stdout(first, 1)]) {
    renameSync(path, `${path}.held`);

    assert.equal((await send()).reason, 'fresh-observation');

    assert.deepEqual(io.read(), before);
    assert.deepEqual(effects, []);
    renameSync(`${path}.held`, path);
  }
  assert.equal(proposal({ ...before, firstFailure: undefined }, io.owner, obs).reason, 'unverified-history');
  assert.equal(proposal(before, io.owner, obs).action, 'create-pr');
  assert.equal((await send()).status, 'pending');
  assert.deepEqual(effects, ['push']);
  assert.equal(io.read().facts.usedRetries, 2);
  assert.equal(io.read().facts.failure, undefined);
});

test('implementation: changing the contract cannot relabel an unresolved failure', async t => {
  const lane = fixture(t);
  const failure = await fail(lane);
  const io = lane.lead();
  const state = lane.read();
  const intake = parseIntake(state.text, io.owner.repository);
  const contract = createContract(intake, state.issue, { scope: ['answer'], nonScope: [],
    acceptance: ['new requirement'], checks: ['answer'] });
  io.write({ ...state, purposeVersion: contract.digest, revision: state.revision + 1, facts: { ...state.facts, contract } });
  assert.equal((await dispatchAttempt(lane.request('implement'), io)).status, 'blocked');
  assert.equal(lane.read().attempt, null);
  io.write({ ...state, revision: state.revision + 2 });
  await lane.candidate();
  assert.deepEqual(lane.read().firstFailure, failure);
});

test('implementation: dropping the failure while the retry is active cannot confer free credit', async t => {
  const lane = fixture(t);
  const failure = await fail(lane);
  const id = await lane.run('implement');
  lane.update({ failure: undefined });

  await assert.rejects(reconcileAttempt(id, lane.lead()), /recovery drift/);

  assert.equal(lane.read().candidate, undefined);
  lane.update({ failure: failure.sha256 });
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'candidate');
  assert.equal(lane.read().facts.usedRetries, 1);
});

test('implementation: removing the recovery projection before dispatch cannot reset the retry budget', async t => {
  const lane = fixture(t);
  const failure = await fail(lane);
  lane.update({ failure: undefined });
  delete lane.live.recovery;

  await assert.rejects(dispatchAttempt(lane.request('implement'), lane.lead()), /missing failure/);

  assert.equal(lane.read().attempt, null);
  lane.update({ failure: failure.sha256 });
  recover(lane, failure.sha256);
  await lane.verified();
  assert.equal(lane.read().facts.usedRetries, 1);
});

test('implementation: a dirty retry preserves its changes and the original recovery obligation', async t => {
  const lane = fixture(t);
  const failure = await fail(lane);
  lane.mode('dirty');
  const id = await lane.run('implement');

  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'frozen');

  const { checkout } = lane.lead().owner;
  assert.equal(lane.git('show', ':answer'), 'staged');
  assert.equal(readFileSync(join(checkout, 'answer'), 'utf8'), 'unstaged');
  assert.equal(readFileSync(join(checkout, 'new'), 'utf8'), 'preserve');
  assert.equal(lane.read().facts.failure, failure.sha256);
  assert.equal(lane.read().facts.usedRetries, 0);
  lane.mode('normal');
  assert.equal(proposal(lane.read(), lane.lead().owner, lane.observe().obs).reason, 'dirty-worktree');
  assert.equal((await dispatchAttempt(lane.request('implement'), lane.lead())).reason, 'ownership');
  lane.git('restore', '--staged', '--worktree', '--', 'answer');
  unlinkSync(join(checkout, 'new'));
  lane.rotate();
  lane.update({ blocker: undefined });
  await lane.candidate();
  assert.deepEqual(lane.read().firstFailure, failure);
});
