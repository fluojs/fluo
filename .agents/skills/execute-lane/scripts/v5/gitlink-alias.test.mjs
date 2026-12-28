import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { inspectRepository } from './attempt-checkout.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { inspectInputs } from './inputs.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';

function move(parent, from, to) {
  const temporary = join(parent, 'tmpdir');
  renameSync(join(parent, from), temporary);
  renameSync(temporary, join(parent, to));
}

for (const operation of ['git mv', 'git rm --cached']) {
  test(`gitlink: ${operation} and a case change freeze one initialized child under its physical name`, async t => {
    const lane = moduleLane(t, 'nested');
    const io = lane.lead();
    const parent = join(io.owner.checkout, 'library');
    const git = (...args) => lane.git('-C', parent, ...args);
    using db = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { readOnly: true });
    const reservations = () => db.prepare('SELECT count(*) n FROM reservations').get().n;
    lane.mode('hold');
    const { id } = await dispatchAttempt(lane.request('implement'), io);
    const { token } = assertOwnership(io.owner);
    for (let i = 0; i < 2; i++) {
      interruptOwnership(io.owner);
      assert.equal((await reconcileAttempt(id, io)).status, 'waiting');
      assert.equal(assertOwnership(io.owner).token, token);
      assert.equal(reservations(), 1);
    }
    const former = join(parent, 'inner');
    const inode = statSync(former).ino;
    if (operation === 'git mv') {
      git('mv', 'inner', 'tmpdir');
      git('mv', 'tmpdir', 'Inner');
    } else {
      git('rm', '--cached', 'inner');
    }
    // Unlike git mv, a physical rename leaves core.worktree pointing at inner.
    const moved = join(parent, 'Inner');
    const child = operation === 'git mv' ? moved : former;
    writeFileSync(join(child, 'answer'), 'stage');
    git('-C', child, 'add', 'answer');
    writeFileSync(join(child, 'answer'), 'edit');
    const note = Buffer.from([0, 255, 1]);
    writeFileSync(join(child, 'note'), note);
    const index = git('-C', child, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
    const snapshot = () => [statSync(index).ino, readFileSync(index)];
    const before = snapshot();
    if (operation === 'git rm --cached') { move(parent, 'inner', 'Inner'); }
    assert.equal(statSync(moved).ino, inode);
    assert.deepEqual(await lane.finish(), { code: 0, signal: null });
    let name = 'Inner';
    if (!existsSync(former) && operation === 'git rm --cached') {
      // An unrelated, untracked repository is not an alias on a case-sensitive volume.
      await assert.rejects(reconcileAttempt(id, io), /unsupported untracked entry/);
      assert.equal(io.read().attempt.id, id);
      assert.deepEqual(snapshot(), before);
      move(parent, 'Inner', 'inner');
      name = 'inner';
    }

    const result = await reconcileAttempt(id, lane.lead());

    assert.deepEqual([result.id, result.status, reservations(), assertOwnership(io.owner).token], [id, 'frozen', 0, null]);
    assert.deepEqual(snapshot(), before);
    const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    assert.match(library.dirty.staged, /deleted file mode 160000/u);
    const physical = library.dirty.gitlinks.filter(item => item.head);
    assert.deepEqual(physical.map(item => item.path), [name]);
    const { dirty } = physical[0];
    assert.match(dirty.staged, /\+stage/u);
    assert.match(dirty.unstaged, /\+edit/u);
    assert.deepEqual(Buffer.from(dirty.tracked[0].bytes, 'base64'), Buffer.from('edit'));
    assert.deepEqual(Buffer.from(dirty.untracked[0].bytes, 'base64'), note);
    assert.equal((await reconcileAttempt(id, io)).status, 'stale');
  });
}

test('gitlink: a moved vendor and its deleted path stay distinct across replacement and restoration', async t => {
  const lane = moduleLane(t, 'nested');
  const io = lane.lead();
  lane.mode('stop');
  const id = await lane.run('implement');
  const parent = join(io.owner.checkout, 'library');
  const former = join(parent, 'inner');
  lane.git('-C', parent, 'mv', 'inner', 'vendor');
  const vendor = join(parent, 'vendor');
  writeFileSync(join(vendor, 'note'), 'private');
  const pending = io.read();
  symlinkSync('vendor', former);
  await assert.rejects(reconcileAttempt(id, io), /redirected work/);
  unlinkSync(former);
  mkdirSync(former);
  writeFileSync(join(former, 'note'), 'other directory');
  await assert.rejects(reconcileAttempt(id, io), /invalid Git entry/);
  assert.deepEqual(io.read(), pending);
  renameSync(former, join(lane.root, 'separate'));
  const fence = inspectInputs(() => inspectRepository({ checkout: parent }));
  move(parent, 'vendor', 'Vendor');
  assert.throws(fence.confirm, /changed during inspection/);
  move(parent, 'Vendor', 'vendor');

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'frozen');
  const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
  assert.deepEqual(library.dirty.gitlinks.map(item => item.path), ['vendor', 'inner']);
  assert.equal(library.dirty.gitlinks[1].head, null);
});

test('gitlink: a parent component rename after close requires the original physical path', async t => {
  const lane = moduleLane(t, 'nested');
  const io = lane.lead();
  lane.mode('stop');
  const id = await lane.run('implement');
  const parent = join(io.owner.checkout, 'library');
  mkdirSync(join(parent, 'modules'));
  lane.git('-C', parent, 'mv', 'inner', 'modules/leaf');
  writeFileSync(join(parent, 'modules/leaf/note'), 'private');
  const alias = existsSync(join(parent, 'Modules'));
  if (alias) { move(parent, 'modules', 'Modules'); }
  const original = alias ? 'Modules' : 'modules';
  const other = alias ? 'modules' : 'Modules';
  const stop = new AbortController();
  await assert.rejects(reconcileAttempt(id, { ...io, signal: stop.signal, write(next) {
    io.write(next);
    if (next.attempt?.close) { stop.abort(); }
  } }), { name: 'AbortError' });
  const pending = io.read();
  const [library] = JSON.parse(readFileSync(pending.attempt.close.path)).target.dirty.gitlinks;
  assert.equal(library.dirty.gitlinks.find(item => item.head).path, `${original}/leaf`);
  move(parent, original, other);

  await assert.rejects(reconcileAttempt(id, lane.lead()), /changed after close|unsupported untracked entry/);

  assert.deepEqual(io.read(), pending);
  move(parent, other, original);
  assert.equal((await reconcileAttempt(id, lane.lead())).status, 'frozen');
});
