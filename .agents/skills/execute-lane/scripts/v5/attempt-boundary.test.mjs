import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';

function onLock(io, change) {
  const lead = { ...io, withLock(record) {
    if (io.read().attempt?.token) { change(lead); }
    return io.withLock(record);
  } };
  return lead;
}

const createSide = ({ owner }) => writeFileSync(join(owner.checkout, 'side'), 'preserve', { flag: 'wx' });

for (const action of ['implement', 'verify']) {
  test(`admission: ${action} cannot transfer credit to a different execution environment`, async t => {
    const lane = fixture(t);
    if (action === 'verify') { await lane.candidate(); }
    const id = await lane.run(action);
    const original = lane.live.localEnvironmentDigest;
    lane.live.localEnvironmentDigest = digest('replacement');

    const outcome = await reconcileAttempt(id, lane.lead());

    assert.equal(outcome.status, 'stale');
    assert.equal(lane.read().attempt.id, id);
    lane.live.localEnvironmentDigest = original;
    const restored = await reconcileAttempt(id, lane.lead());
    assert.equal(restored.status, action === 'verify' ? 'passed' : 'candidate');
  });
}

for (const phase of ['release', 'admission']) {
  for (const input of ['checkout', 'original']) {
    test(`${phase}: ${input} changes inside current invalidate the grant but allow recovery`, async t => {
      const lane = fixture(t);
      await lane.candidate();
      const io = lane.lead();
      const id = phase === 'admission' ? await lane.run('verify') : null;
      const { checkout } = io.owner;
      const file = join(checkout, 'scratch/keep/new');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(join(checkout, '.git/info/exclude'), 'scratch/*\n!scratch/keep/\n');
      const { attempt, candidate } = io.read();
      const dir = dirname((attempt?.input ?? candidate.ref).path);
      const raw = join(dir, process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
      const lead = { ...io, current() {
        const view = io.current();
        if (io.read().attempt.binding) {
          if (input === 'checkout') { writeFileSync(file, 'preserve', { flag: 'wx' }); }
          else { renameSync(raw, `${raw}.held`); }
        }
        return view;
      } };

      const action = id ? reconcileAttempt(id, lead) : dispatchAttempt(lane.request('verify'), lead);

      await assert.rejects(action, new RegExp(`${input} changed during inspection`));
      const pending = io.read().attempt;
      assert.equal(io.read().facts.verification, undefined);
      if (id) { assert.equal(pending.id, id); }
      else { assert.deepEqual(io.host.observe(pending.id, pending.input).checks, []); }
      if (input === 'checkout') {
        assert.equal(lane.git('status', '--porcelain', '-uall'), '?? scratch/keep/new');
        assert.equal(readFileSync(file, 'utf8'), 'preserve');
        unlinkSync(file);
      } else { renameSync(`${raw}.held`, raw); }
      assert.equal((await reconcileAttempt(pending.id, io)).status, id ? 'passed' : 'stopped');
      if (!id) {
        lane.rotate();
        assert.equal((await reconcileAttempt(await lane.run('verify'), lane.lead())).status, 'passed');
      }
    });
  }
}

test('dispatch: work arriving during binding persistence cannot be used by the released process', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  const lead = { ...io, write(state) {
    io.write(state);
    if (state.attempt?.binding) { createSide(io); }
  } };

  const result = await dispatchAttempt(lane.request('verify'), lead);

  assert.equal(result.status, 'stale');
  assert.deepEqual(io.host.observe(result.id, io.read().attempt.input).checks, []);
  assert.equal((await reconcileAttempt(result.id, io)).status, 'frozen');
  assert.equal(readFileSync(join(io.owner.checkout, 'side'), 'utf8'), 'preserve');
});

test('dispatch: untracked input on release seals the child, freezes the bytes and runs no checks', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();

  const result = await dispatchAttempt(lane.request('verify'), onLock(io, createSide));

  assert.equal(result.status, 'stale');
  assert.deepEqual(io.host.observe(result.id, io.read().attempt.input).checks, []);
  assert.equal((await reconcileAttempt(result.id, io)).status, 'frozen');
  assert.equal(readFileSync(join(io.owner.checkout, 'side'), 'utf8'), 'preserve');
  assert.equal(io.read().facts.verification, undefined);
});

test('dispatch: missing required RED at release seals the child; restoration permits a fresh worker', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const io = lane.lead();
  const dir = dirname(io.read().candidate.ref.path);
  const path = join(dir, process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
  const original = readFileSync(path);

  await assert.rejects(dispatchAttempt(lane.request('verify'), onLock(io, () => unlinkSync(path))), { code: 'ENOENT' });

  const { id, input } = io.read().attempt;
  assert.deepEqual(io.host.observe(id, input).checks, []);
  writeFileSync(path, original, { flag: 'wx' });
  assert.equal((await reconcileAttempt(id, io)).status, 'not-started');
  lane.rotate();
  const retry = await lane.run('verify');
  assert.notEqual(retry, id);
  assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
});

for (const [name, change] of [
  ['grant', lane => lane.live.approvals.pop()],
  ['lead', (_, io) => { io.actor = 'worker'; }],
  ['ownership', (_, io) => interruptOwnership(io.owner)],
  ['environment', lane => { lane.live.localEnvironmentDigest = digest('other'); }],
  ['operation', lane => lane.mode('signal')],
]) {
  test(`dispatch: ${name} drift on release cannot start implementation`, async t => {
    const lane = fixture(t);
    const io = lane.lead();

    const result = await dispatchAttempt(lane.request('implement'), onLock(io, lead => change(lane, lead)));

    assert.equal(result.status, 'stale');
    assert.equal((await reconcileAttempt(result.id, io)).status, 'not-started');
    assert.equal(assertOwnership(io.owner).token, null);
    assert.equal(lane.git('rev-list', '--count', 'HEAD'), '1');
  });
}

for (const [action, file] of [['implement', 'side'], ['verify', 'answer'], ['verify-local', 'side']]) {
  test(`admission: ${action} preserves changed work at lock entry without credit until restoration`, async t => {
    const lane = fixture(t);
    if (action === 'verify') { await lane.candidate(); }
    if (action === 'verify-local') {
      await lane.verified();
      lane.update({ localRequested: true, review: { ...lane.read().facts.verification,
        policyDigest: lane.live.policyDigest, reviewDigest: digest('review') } });
    }
    const id = await lane.run(action);
    const io = lane.lead();
    const path = join(io.owner.checkout, file);
    const raced = onLock(io, () => {
      if (!io.read().attempt.close) { return; }
      writeFileSync(path, 'preserve');
      if (file === 'answer') { lane.git('add', file); }
    });

    await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

    assert.equal(io.read().attempt.id, id);
    assert.equal(readFileSync(path, 'utf8'), 'preserve');
    if (file === 'answer') {
      assert.equal(lane.git('show', ':answer'), 'preserve');
      lane.git('restore', '--staged', '--worktree', file);
    } else { unlinkSync(path); }
    assert.equal((await reconcileAttempt(id, io)).status, action === 'implement' ? 'candidate' : 'passed');
    assert.equal((await reconcileAttempt(id, io)).status, 'stale');
  });
}

test('admission: a clean replacement HEAD with the same tree cannot inherit the candidate', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  const race = onLock(io, () => {
    if (io.read().attempt.close) { lane.git('commit', '--allow-empty', '-qm', 'replacement'); }
  });

  await assert.rejects(reconcileAttempt(id, race), /changed after close/);

  assert.equal(io.read().candidate, undefined);
  assert.equal(io.read().attempt.id, id);
  assert.equal(lane.git('rev-list', '--count', 'HEAD'), '3');
});

test('admission: another connection cannot transfer the settled epoch during the candidate write', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  using other = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  const lead = { ...io, write(next) {
    if (next.candidate) {
      assert.throws(() => other.exec('BEGIN IMMEDIATE'), { errcode: 5 });
    }
    io.write(next);
  } };

  const result = await reconcileAttempt(id, lead);

  assert.equal(result.status, 'candidate');
  lane.rotate();
  assert.notEqual(lane.lead().owner.epoch, io.owner.epoch);
});

test('admission: loss of lead, authority or observation cannot consume a closed candidate', async t => {
  const lane = fixture(t);
  const id = await lane.run('implement');
  const io = lane.lead();
  const controller = new AbortController();
  const abort = onLock({ ...io, signal: controller.signal }, () => {
    if (io.read().attempt.close) { controller.abort(); }
  });
  await assert.rejects(reconcileAttempt(id, abort), { name: 'AbortError' });
  const approvals = [...lane.live.approvals];
  for (const change of [
    lead => { lead.actor = 'worker'; },
    lead => { lead.owner = { ...io.owner, execution: 'another' }; },
    () => { lane.live.approvals.pop(); },
    lead => { lead.current = () => ({ ...io.observe(), approval: null }); },
  ]) {
    const result = await reconcileAttempt(id, onLock(io, change));

    assert.equal(result.status, 'stale');
    assert.equal(io.read().attempt.id, id);
    assert.equal(io.read().candidate, undefined);
    lane.live.approvals = [...approvals];
  }
  assert.equal((await reconcileAttempt(id, io)).status, 'candidate');
});
