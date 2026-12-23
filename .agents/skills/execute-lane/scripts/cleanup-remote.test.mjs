import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cleanupRemote } from './cleanup-remote.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-remote-test-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = join(root, 'remote.git');
  git(root, 'init', '--bare', '--initial-branch=main', repository);
  git(root, 'init', '--initial-branch=main');
  git(root, 'remote', 'add', 'origin', repository);
  const commit = () => git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'fixture');
  commit();
  const branch = 'issue-42';
  const head = git(root, 'rev-parse', 'HEAD');
  git(root, 'branch', branch);
  git(root, 'push', 'origin', 'main', branch, 'HEAD:refs/heads/issue-43');
  const plan = { issue: 42, decision: { action: 'cleanup', pr: 51 }, obs: {
    issue: 42, branch, headSha: head, observationFailures: [], pr: { number: 51, state: 'MERGED', headSha: head },
  } };
  const approval = { repository, pr: 51, ref: 'refs/heads/issue-42', head };
  return { root, plan, approval, commit, refs: () => git(repository, 'show-ref', '--heads') };
}

test('remote cleanup: exact approval deletes only the merged branch and confirms absence', (t) => {
  const { root, plan, approval, refs } = fixture(t);
  const expected = refs().split('\n').filter(row => !row.endsWith(approval.ref)).join('\n');
  assert.equal(cleanupRemote(root, plan, approval).status, 'deleted');
  assert.equal(refs(), expected);
  assert.equal(cleanupRemote(root, plan, approval).status, 'already-absent');
});

test('remote cleanup: Git would ignore a non-executable hook, so fail before deletion', (t) => {
  const { root, plan, approval, refs } = fixture(t);
  const before = refs();
  const mask = process.umask(0o111);
  try {
    assert.throws(() => cleanupRemote(root, plan, approval), { code: 'EACCES' });
  } finally {
    process.umask(mask);
  }
  assert.equal(refs(), before);
});

test('remote cleanup: wrong ref, PR, decision, destination or changed remote tip preserve all refs', (t) => {
  const { root, plan, approval, commit, refs } = fixture(t);
  const before = refs();
  for (const override of [{ ref: 'refs/heads/issue-43' }, { pr: 53 }, { repository: root }, { head: 'a'.repeat(40) }]) {
    assert.throws(() => cleanupRemote(root, plan, { ...approval, ...override }), /remote cleanup/u);
  }
  assert.throws(() => cleanupRemote(root, { ...plan, decision: { action: 'request-cleanup-approval', pr: 51 } }, approval), /cleanup/u);
  assert.equal(refs(), before);
  commit();
  git(root, 'push', 'origin', 'HEAD:refs/heads/issue-42');
  const advanced = refs();
  assert.throws(() => cleanupRemote(root, plan, approval), /remote head changed/u);
  assert.equal(refs(), advanced);
});
