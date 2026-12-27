import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';

async function replaceGitlink(t, name) {
  const lane = moduleLane(t, 'nested');
  lane.mode('stop');
  const id = await lane.run('implement');
  const io = lane.lead();
  const dir = join(io.owner.checkout, 'library', name);
  lane.git('-C', 'library', 'rm', 'inner');
  mkdirSync(dir);
  writeFileSync(join(dir, 'answer'), 'staged');
  lane.git('-C', 'library', 'add', `${name}/answer`);
  writeFileSync(join(dir, 'answer'), 'working');
  const note = join(dir, 'note');
  writeFileSync(note, 'private');
  const former = join(io.owner.checkout, 'library/inner');
  if (!existsSync(former)) {
    // On a case-sensitive filesystem both directories can coexist.
    mkdirSync(former);
    writeFileSync(join(former, 'unowned'), 'preserve');
    await assert.rejects(reconcileAttempt(id, io), /invalid Git entry/);
    assert.equal(io.read().attempt.id, id);
    renameSync(former, join(lane.root, 'unowned'));
  }
  const raced = { ...io, withLock(record) {
    if (io.read().attempt.close) { writeFileSync(note, 'later'); }
    return io.withLock(record);
  } };

  await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

  assert.equal(io.read().attempt.id, id);
  writeFileSync(note, 'private');
  const result = await reconcileAttempt(id, lane.lead());
  assert.equal(result.status, 'frozen');
  const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
  assert.match(library.dirty.staged, /deleted file mode 160000/u);
  assert.match(library.dirty.staged, /\+staged/u);
  assert.match(library.dirty.unstaged, /\+working/u);
  const { tracked, untracked } = library.dirty;
  assert.equal(tracked.find(item => item.path === `${name}/answer`).bytes, Buffer.from('working').toString('base64'));
  assert.equal(untracked.find(item => item.path === `${name}/note`).bytes, Buffer.from('private').toString('base64'));
  assert.equal(assertOwnership(io.owner).token, null);
}

test('custody: a tracked directory replacing a deleted gitlink freezes parent and physical work',
  t => replaceGitlink(t, 'inner'));
test('custody: a case change from gitlink to tracked directory preserves work across restart',
  t => replaceGitlink(t, 'Inner'));

for (const name of ['inner', 'Inner']) {
  test(`custody: first reconciliation after applying a cached patch to ${name} leaves the index intact`, async t => {
    const lane = moduleLane(t, 'nested');
    const io = lane.lead();
    const cwd = join(io.owner.checkout, 'library');
    const git = (...args) => execFileSync('git', args, { cwd, timeout: 5000 });
    using db = new DatabaseSync(join(lane.root, '.omo/dispatch-budget.sqlite'), { readOnly: true });
    const reservations = () => db.prepare('SELECT count(*) n FROM reservations').get().n;
    lane.mode('hold');
    const { id } = await dispatchAttempt(lane.request('implement'), io);
    const { token } = assertOwnership(io.owner);
    for (let i = 0; i < 2; i++) {
      interruptOwnership(io.owner);
      assert.equal((await reconcileAttempt(id, lane.lead())).status, 'waiting');
      assert.equal(assertOwnership(io.owner).token, token);
      assert.equal(reservations(), 1);
    }
    git('rm', 'inner');
    mkdirSync(join(cwd, name));
    const path = `${name}/answer`;
    writeFileSync(join(cwd, path), 'staged');
    git('add', path);
    const patch = git('diff', '--cached', '--binary', '--', path);
    git('restore', '--staged', path);
    execFileSync('git', ['apply', '--cached'], { cwd, input: patch, timeout: 5000 });
    writeFileSync(join(cwd, name, 'note'), 'private');
    const index = lane.git('-C', cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
    const original = () => ({ inode: statSync(index).ino, bytes: readFileSync(index), stage: git('ls-files', '--stage') });
    const before = original();
    assert.deepEqual(await lane.finish(), { code: 0, signal: null });

    const result = await reconcileAttempt(id, lane.lead());

    assert.equal(result.status, 'frozen');
    assert.equal(result.id, id);
    assert.deepEqual(original(), before);
    const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    assert.match(library.dirty.staged, /deleted file mode 160000/u);
    assert.match(library.dirty.staged, /\+staged/u);
    assert.equal(library.dirty.unstaged, '');
    assert.equal(library.dirty.untracked.find(item => item.path === `${name}/note`).bytes, Buffer.from('private').toString('base64'));
    assert.equal(assertOwnership(io.owner).token, null);
    assert.equal(reservations(), 0);
    assert.equal((await reconcileAttempt(id, io)).status, 'stale');
  });
}

test('custody: unmerged stage changes retain the pending ID until the exact index is restored', async t => {
  const lane = moduleLane(t, 'nested');
  lane.mode('stop');
  const id = await lane.run('implement');
  const io = lane.lead();
  const cwd = join(io.owner.checkout, 'library/inner');
  const path = ' :conflict\tname\n ';
  const file = join(cwd, path);
  const stages = [1, 2, 3].map(stage => {
    const bytes = Buffer.from([0, 255, stage, 10]);
    writeFileSync(file, bytes);
    const oid = lane.git('-C', cwd, 'hash-object', '-w', '--no-filters', file);
    return { path, stage, mode: stage === 2 ? '100755' : '100644', oid, bytes: bytes.toString('base64') };
  });
  writeFileSync(file, 'working');
  function install(entries) {
    const rows = entries.map(({ stage, mode, oid }) => `${mode} ${oid} ${stage}\t${path}\0`);
    execFileSync('git', ['update-index', '-z', '--index-info'], {
      cwd, input: `0 ${'0'.repeat(40)}\t${path}\0${rows.join('')}`, timeout: 5000,
    });
  }
  install(stages);
  const stop = new AbortController();
  await assert.rejects(reconcileAttempt(id, { ...io, signal: stop.signal, write(next) {
    io.write(next);
    if (next.attempt?.close) { stop.abort(); }
  } }), { name: 'AbortError' });
  const { close } = io.read().attempt;

  for (const entries of [
    ...stages.map((entry, i) => stages.with(i, { ...entry, oid: stages[(i + 1) % stages.length].oid })),
    stages.with(0, { ...stages[0], mode: '100755' }), stages.slice(1),
  ]) {
    install(entries);
    await assert.rejects(reconcileAttempt(id, lane.lead()), /changed after close/);
    assert.equal(io.read().attempt.id, id);
    assert.deepEqual(io.read().attempt.close, close);
  }

  install(stages);
  const result = await reconcileAttempt(id, lane.lead());
  assert.equal(result.status, 'frozen');
  const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
  const [inner] = library.dirty.gitlinks;
  assert.deepEqual(inner.dirty.unmerged, stages);
  assert.equal(inner.dirty.tracked[0].path, path);
  assert.equal(inner.dirty.tracked[0].bytes, Buffer.from('working').toString('base64'));
  assert.equal(io.read().attempt, null);
  assert.equal(assertOwnership(io.owner).token, null);
});
