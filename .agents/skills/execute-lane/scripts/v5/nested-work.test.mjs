import assert from 'node:assert/strict';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { reviewWave } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { acquireOwnership, assertOwnership, interruptOwnership, releaseOwnership } from './ownership.mjs';
import { aggregateReview, prepareReview } from './review.mjs';

function hiddenChild(lane, checkout) {
  const parent = join(checkout, 'library');
  lane.git('-C', parent, 'config', 'submodule.inner.ignore', 'all');
  lane.git('-C', parent, 'config', 'status.showUntrackedFiles', 'no');
  return join(parent, 'inner');
}

const status = (lane, dir) =>
  lane.git('-C', dir, '--no-optional-locks', 'status', '--porcelain=v2', '-uall', '--ignore-submodules=none');

for (const depth of ['direct', 'nested']) {
  test(`ownership: hidden ${depth} work cannot acquire a row, restoration allows the same assignment`, t => {
    const lane = moduleLane(t, 'nested');
    const owner = lane.lead().owner;
    const { epoch, ...assignment } = owner;
    interruptOwnership(owner);
    releaseOwnership(owner);
    lane.git('config', 'submodule.library.ignore', 'all');
    lane.git('config', 'diff.ignoreSubmodules', 'all');
    const inner = hiddenChild(lane, owner.checkout);
    const dir = depth === 'nested' ? inner : join(owner.checkout, 'library');
    const path = join(dir, 'private');
    using db = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { readOnly: true });
    const rows = () => db.prepare('SELECT count(*) n FROM v5_owners').get().n;
    writeFileSync(path, 'private work');
    assert.equal(status(lane, dir), '? private');

    assert.throws(() => acquireOwnership(assignment), /dirty checkout/);

    assert.equal(rows(), 0);
    renameSync(path, join(lane.root, 'saved'));
    const acquired = acquireOwnership(assignment);
    assert.notEqual(acquired.owner.epoch, epoch);
    assert.equal(rows(), 1);
    interruptOwnership(acquired.owner);
    releaseOwnership(acquired.owner);
    assert.equal(rows(), 0);
  });
}

test('review: hidden nested work blocks both detached preparation and acceptance until restored', async t => {
  const lane = moduleLane(t, 'nested');
  await lane.verified();
  const { input, rows, confirmed, acceptanceId, review } = reviewWave(lane);
  const replay = () => aggregateReview(input, rows, acceptanceId, confirmed);
  lane.git('-C', input.checkout, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--recursive', '-q');
  const inner = hiddenChild(lane, input.checkout);
  assert.deepEqual(replay().review, review);
  const file = join(inner, 'private');
  writeFileSync(file, 'new work');
  assert.equal(status(lane, input.checkout), '');
  assert.equal(status(lane, inner), '? private');

  assert.equal(prepareReview(input).kind, 'input-preparation');
  assert.equal(replay().kind, 'input-preparation');

  renameSync(file, join(lane.root, 'saved'));
  assert.equal(prepareReview(input).kind, 'prepared');
  assert.deepEqual(replay().review, review);
});

for (const kind of ['untracked', 'tracked', 'staged', 'head']) {
  test(`custody: an interrupted child retains hidden ${kind} work below a clean parent`, async t => {
    const lane = moduleLane(t, 'nested');
    const io = lane.lead();
    const { checkout } = io.owner;
    lane.mode('hold');
    const { id } = await dispatchAttempt(lane.request('implement'), io);
    interruptOwnership(io.owner);
    assert.equal((await reconcileAttempt(id, io)).status, 'waiting');
    const inner = hiddenChild(lane, checkout);
    const path = join(inner, kind === 'untracked' ? 'private' : 'answer');
    const original = kind === 'untracked' ? Buffer.from([0, 255, 2]) : Buffer.from('original');
    writeFileSync(path, original);
    if (kind === 'staged' || kind === 'head') { lane.git('-C', inner, 'add', 'answer'); }
    if (kind === 'head') {
      lane.git('-C', inner, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'edit');
    }
    await lane.finish();
    assert.equal(status(lane, checkout), '');
    assert.notEqual(status(lane, join(checkout, 'library')), '');
    using db = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { readOnly: true });
    const reservations = () => db.prepare('SELECT count(*) n FROM reservations').get().n;
    assert.equal(reservations(), 1);
    if (kind === 'untracked') {
      const raced = { ...io, withLock(record) {
        if (io.read().attempt.close) { writeFileSync(path, 'later'); }
        return io.withLock(record);
      } };
      await assert.rejects(reconcileAttempt(id, raced), /changed after close/);
      assert.equal(io.read().attempt.id, id);
      writeFileSync(path, original);
    }

    const result = await reconcileAttempt(id, io);

    assert.equal(result.status, 'frozen');
    const { settled, token } = assertOwnership(io.owner);
    assert.deepEqual([settled, token, reservations()], [true, null, 0]);
    const [parent] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    const [child] = parent.dirty.gitlinks;
    assert.deepEqual([parent.path, child.path], ['library', 'inner']);
    switch (kind) {
      case 'untracked': assert.deepEqual(Buffer.from(child.dirty.untracked[0].bytes, 'base64'), original); break;
      case 'staged': assert.match(child.dirty.staged, /\+original/u); break;
      case 'tracked': assert.match(child.dirty.unstaged, /\+original/u); break;
      case 'head': assert.notEqual(child.head, child.expected); break;
      default: assert.fail(kind);
    }
  });
}
