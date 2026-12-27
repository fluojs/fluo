import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { reconcileAttempt } from './attempt.mjs';
import { dispatchAttempt } from './dispatch.mjs';
import { moduleLane } from './gitlink.fixture.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';

for (const ignored of [false, true]) {
  test(`gitlink: staged removal retains initialized work with parent ignore=${ignored}`, async t => {
    const lane = moduleLane(t, 'nested');
    lane.mode('stop');
    const id = await lane.run('implement');
    const io = lane.lead();
    const parent = (...args) => lane.git('-C', 'library', ...args);
    const child = join(io.owner.checkout, 'library/inner');
    const note = join(child, 'note');
    parent('rm', '--cached', 'inner');
    if (ignored) {
      writeFileSync(parent('rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'), 'inner/\n');
    }
    writeFileSync(join(child, 'answer'), 'staged');
    parent('-C', 'inner', 'add', 'answer');
    writeFileSync(join(child, 'answer'), 'working');
    writeFileSync(note, 'first');
    const raced = { ...io, withLock(fn) {
      if (io.read().attempt.close) { writeFileSync(note, 'second'); }
      return io.withLock(fn);
    } };

    await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

    assert.equal(io.read().attempt.id, id);
    writeFileSync(note, 'first');
    const result = await reconcileAttempt(id, io);
    assert.equal(result.status, 'frozen');
    const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    assert.match(library.dirty.staged, /deleted file mode 160000/u);
    const [inner] = library.dirty.gitlinks;
    assert.equal(inner.head, parent('rev-parse', 'HEAD:inner'));
    assert.match(inner.dirty.staged, /\+staged/u);
    assert.match(inner.dirty.unstaged, /\+working/u);
    assert.equal(Buffer.from(inner.dirty.untracked[0].bytes, 'base64').toString(), 'first');
    assert.equal(assertOwnership(io.owner).token, null);
  });
}

for (const flag of ['assume-unchanged', 'skip-worktree']) {
  test(`gitlink: visible work cannot clear ${flag} custody`, async t => {
    const lane = moduleLane(t);
    lane.mode('stop');
    const id = await lane.run('implement');
    const io = lane.lead();
    const dir = join(io.owner.checkout, 'library');
    lane.git('-C', dir, 'update-index', `--${flag}`, 'answer');
    writeFileSync(join(dir, 'answer'), 'hidden');
    writeFileSync(join(dir, 'note'), 'visible');

    await assert.rejects(reconcileAttempt(id, io), /unobservable index/);

    assert.equal(io.read().attempt.id, id);
    assert.equal(io.read().attempt.close, undefined);
    lane.git('-C', dir, 'update-index', `--no-${flag}`, 'answer');
    const result = await reconcileAttempt(id, io);
    assert.equal(result.status, 'frozen');
    const [child] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    assert.match(child.dirty.unstaged, /\+hidden/u);
  });
}

for (const [rule, original, replacement] of [
  ['ident', 'work $Id: original $\n', 'work $Id: changed $\n'],
  ['text eol=crlf', 'working\r\n', 'working\n'],
]) {
  test(`gitlink: ${rule} cannot normalize away a different working original`, async t => {
    const lane = moduleLane(t, 'nested');
    lane.mode('stop');
    const id = await lane.run('implement');
    const io = lane.lead();
    const dir = join(io.owner.checkout, 'library/inner');
    const file = join(dir, 'answer');
    writeFileSync(lane.git('-C', dir, 'rev-parse', '--path-format=absolute', '--git-path', 'info/attributes'),
      `answer ${rule}\n`);
    writeFileSync(file, original);
    const normalized = lane.git('-C', dir, 'hash-object', file);
    const raced = { ...io, withLock(fn) {
      if (io.read().attempt.close) { writeFileSync(file, replacement); }
      return io.withLock(fn);
    } };

    await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

    assert.equal(normalized, lane.git('-C', dir, 'hash-object', file));
    writeFileSync(file, original);
    const result = await reconcileAttempt(id, io);
    assert.equal(result.status, 'frozen');
    const [library] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
    const [inner] = library.dirty.gitlinks;
    assert.equal(Buffer.from(inner.dirty.tracked[0].bytes, 'base64').toString(), original);
  });
}

test('gitlink: untracked-only work survives repeated interruption and actual child closure', async t => {
  const lane = moduleLane(t);
  const io = lane.lead();
  lane.mode('hold');
  const { id } = await dispatchAttempt(lane.request('implement'), io);
  for (let i = 0; i < 2; i++) {
    interruptOwnership(io.owner);
    assert.equal((await reconcileAttempt(id, io)).status, 'waiting');
  }
  const privateBytes = Buffer.from([0, 255, 10, 65]);
  writeFileSync(join(io.owner.checkout, 'library/note'), privateBytes);
  await lane.finish();
  assert.match(lane.git('status', '--porcelain=v2', '--ignore-submodules=none'), / S\.\.U /u);

  const result = await reconcileAttempt(id, lane.lead());

  assert.equal(result.status, 'frozen');
  const [link] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
  assert.equal(link.path, 'library');
  assert.equal(link.expected, lane.git('rev-parse', ':library'));
  assert.equal(link.head, lane.git('-C', 'library', 'rev-parse', 'HEAD'));
  assert.equal(link.tree, lane.git('-C', 'library', 'rev-parse', 'HEAD^{tree}'));
  assert.equal(link.dirty.untracked[0].path, 'note');
  assert.deepEqual(Buffer.from(link.dirty.untracked[0].bytes, 'base64'), privateBytes);
});

test('gitlink: changing nested bytes after close keeps the original work and pending ID until restored', async t => {
  const lane = moduleLane(t, 'nested');
  const io = lane.lead();
  lane.mode('stop');
  const id = await lane.run('implement');
  const dir = join(io.owner.checkout, 'library/inner');
  const file = join(dir, 'answer');
  const note = join(dir, 'note');
  writeFileSync(file, 'stage-111');
  lane.git('-C', dir, 'add', 'answer');
  writeFileSync(file, 'edit-111');
  writeFileSync(note, 'note-111');
  const raced = { ...io, withLock(record) {
    if (io.read().attempt.close) { writeFileSync(note, 'note-222'); }
    return io.withLock(record);
  } };

  await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

  const { attempt } = io.read();
  assert.equal(attempt.id, id);
  const [parent] = JSON.parse(readFileSync(attempt.close.path)).target.dirty.gitlinks;
  const [child] = parent.dirty.gitlinks;
  assert.deepEqual([parent.path, child.path], ['library', 'inner']);
  assert.match(child.dirty.staged, /\+stage-111/u);
  assert.match(child.dirty.unstaged, /\+edit-111/u);
  assert.equal(Buffer.from(child.dirty.untracked[0].bytes, 'base64').toString(), 'note-111');
  writeFileSync(note, 'note-111');
  writeFileSync(file, 'edit-222');
  await assert.rejects(reconcileAttempt(id, io), /changed after close/);
  writeFileSync(file, 'edit-111');
  assert.equal((await reconcileAttempt(id, io)).status, 'frozen');
});

test('gitlink: non-UTF8 tracked edits retain the exact diff rather than replacement characters', async t => {
  const lane = moduleLane(t);
  lane.mode('stop');
  const id = await lane.run('implement');
  const io = lane.lead();
  const file = join(io.owner.checkout, 'library/answer');
  const edit = Buffer.from([0x61, 0xff, 10]);
  writeFileSync(file, edit);

  const result = await reconcileAttempt(id, io);

  assert.equal(result.status, 'frozen');
  const [child] = JSON.parse(readFileSync(result.ref.path)).target.dirty.gitlinks;
  assert.ok(Buffer.from(child.dirty.unstaged.bytes, 'base64').includes(edit));
});

test('gitlink: a hidden staged pointer change after close preserves the original nested OID', async t => {
  const lane = moduleLane(t, 'nested');
  lane.mode('stop');
  const id = await lane.run('implement');
  const io = lane.lead();
  const parent = (...args) => lane.git('-C', 'library', ...args);
  parent('config', 'diff.ignoreSubmodules', 'all');
  parent('config', 'diff.submodule', 'log');
  const [a, b] = ['a', 'b'].map(label => parent('-C', 'inner', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', label));
  const stage = oid => {
    parent('-C', 'inner', 'switch', '--detach', '-q', oid);
    parent('add', 'inner');
    assert.equal(parent('rev-parse', ':inner'), oid);
  };
  stage(a);
  const raced = { ...io, withLock(fn) {
    if (io.read().attempt.close) { stage(b); }
    return io.withLock(fn);
  } };

  await assert.rejects(reconcileAttempt(id, raced), /changed after close/);

  const { attempt } = io.read();
  assert.equal(attempt.id, id);
  const [child] = JSON.parse(readFileSync(attempt.close.path)).target.dirty.gitlinks;
  assert.ok(child.dirty.staged.includes(`+Subproject commit ${a}`));
  stage(a);
  assert.equal((await reconcileAttempt(id, io)).status, 'frozen');
});

for (const dir of ['.', 'library/inner']) {
  test(`custody: a directory replaced by a file in ${dir} retains the deletion and replacement`, async t => {
    const lane = moduleLane(t, 'nested');
    const io = lane.lead();
    lane.mode('stop');
    const id = await lane.run('implement');
    const folder = join(io.owner.checkout, dir, 'folder');
    mkdirSync(folder);
    writeFileSync(join(folder, 'old'), 'initial');
    lane.git('-C', dir, 'add', 'folder/old');
    renameSync(folder, join(lane.root, 'archive'));
    writeFileSync(folder, 'private');

    const result = await reconcileAttempt(id, io);

    assert.equal(result.status, 'frozen');
    const { target } = JSON.parse(readFileSync(result.ref.path));
    const work = dir === '.' ? target.dirty : target.dirty.gitlinks[0].dirty.gitlinks[0].dirty;
    assert.match(work.staged, /\+initial/u);
    assert.match(work.unstaged, /-initial/u);
    assert.equal(work.untracked[0].path, 'folder');
    assert.equal(Buffer.from(work.untracked[0].bytes, 'base64').toString(), 'private');
    const held = assertOwnership(io.owner);
    assert.deepEqual([held.token, held.settled], [null, true]);
  });
}

test('gitlink: detached ref store changes with an identical tree invalidate the current observation', async t => {
  const lane = moduleLane(t);
  const child = (...args) => lane.git('-C', 'library', ...args);
  child('switch', '-q', '--detach');
  // Git versions before reftable support still exercise detached files.
  if (child('rev-parse', '--show-ref-format') === 'files') {
    child('refs', 'migrate', '--ref-format=reftable');
    assert.equal(child('rev-parse', '--show-ref-format'), 'reftable');
  }
  t.diagnostic(child('rev-parse', '--show-ref-format'));
  const first = child('rev-parse', 'HEAD');
  const second = child('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'same tree');
  await lane.candidate();
  const id = await lane.run('verify');
  const io = lane.lead();
  const changed = { ...io, current() {
    const view = io.current();
    child('update-ref', 'HEAD', second, first);
    return view;
  } };

  await assert.rejects(reconcileAttempt(id, changed), /changed during inspection/);

  assert.match(lane.git('status', '--porcelain=v2', '--ignore-submodules=none'), / SC\.\. /u);
  child('update-ref', 'HEAD', first, second);
  assert.equal((await reconcileAttempt(id, io)).status, 'passed');
});
