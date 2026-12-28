import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { assertOwner } from './ownership.mjs';

const cli = join(import.meta.dirname, 'ownership.mjs');
const closed = '--workers-closed';
const checked = '--remote-checked';
const digest = n => String(n).padStart(64, '0');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-claim-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  git(root, '-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'base');
  const repo = join(root, 'origin.git');
  git(root, 'init', '--bare', repo);
  git(root, 'remote', 'add', 'origin', repo);
  const work = name => {
    const cwd = join(root, '.worktrees', name);
    git(root, 'worktree', 'add', '-b', name, cwd, 'main');
    return cwd;
  };
  const run = (cwd, action, ...args) => JSON.parse(execFileSync(process.execPath,
    [cli, action, repo, '42', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' }));
  return { root, repo, work, run, token: randomUUID(), first: work('one'), second: work('two') };
}

test('claim: simultaneous linked worktrees and aliased origins admit just one writer', async t => {
  const { first, second, root, repo } = fixture(t);
  const alias = join(root, 'alias.git');
  symlinkSync(repo, alias);
  const candidates = [first, second].map(cwd => ({ cwd, token: randomUUID() }));

  const results = await Promise.allSettled(candidates.map(({ cwd, token }, i) =>
    promisify(execFile)(process.execPath, [cli, 'claim', i ? alias : repo, '42', token, closed], { cwd })));

  const index = results.findIndex(result => result.status === 'fulfilled');
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1, JSON.stringify(results));
  const winner = candidates[index];
  assert.deepEqual(assertOwner(winner.cwd, repo, 42, winner.token), { pushAttempted: false, attempts: 1 });
  assert.throws(() => assertOwner(candidates[1 - index].cwd, repo, 42, winner.token), /Not current owner/);
  assert.throws(() => assertOwner(winner.cwd, repo, 43, winner.token), /Not current owner/);
});

test('release: missing closure, wrong checkout or stale ID cannot retire an owner', t => {
  const { first, second, token, run, repo } = fixture(t);
  assert.equal(run(first, 'status').owned, false);
  assert.throws(() => run(first, 'claim', token), /closure/);
  run(first, 'claim', token, closed);

  assert.throws(() => run(first, 'release', token), /closure/);
  assert.throws(() => run(second, 'release', token, closed), /Not current owner/);
  assert.throws(() => run(first, 'release', randomUUID(), closed), /Not current owner/);
  assert.throws(() => run(second, 'claim', randomUUID(), closed), /Already owned/);
  assert.equal(assertOwner(first, repo, 42, token).attempts, 1);
});

test('restart: before push preserves dirty files and requires a new branch, checkout and attempt', t => {
  const { first, second, token, run, repo } = fixture(t);
  run(first, 'claim', token, closed);
  const dirty = join(first, 'draft');
  writeFileSync(dirty, 'partial changes');

  run(first, 'release', token, closed);

  assert.throws(() => run(first, 'claim', randomUUID(), closed), /dirty/);
  assert.throws(() => run(second, 'claim', token, closed), /UNIQUE/);
  assert.deepEqual(run(second, 'claim', randomUUID(), closed), { pushAttempted: false, attempts: 2 });
  assert.throws(() => assertOwner(first, repo, 42, token), /Not current owner/);
  assert.equal(readFileSync(dirty, 'utf8'), 'partial changes');
});

test('restart: even a clean pre-push worktree cannot be reassigned to the same issue', t => {
  const { first, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'release', token, closed);

  assert.throws(() => run(first, 'claim', randomUUID(), closed), /new worktree/);

  assert.equal(run(first, 'status').attempts, 1);
});

test('push-intent: no remote result still fences duplicate first sends and requires reconciliation', t => {
  const { first, second, token, run, repo } = fixture(t);
  run(first, 'claim', token, closed);

  run(first, 'push-intent', token);

  assert.equal(git(repo, 'for-each-ref'), '');
  assert.equal(run(second, 'status').pushAttempted, true);
  assert.throws(() => run(first, 'push-intent', token), /already attempted/);
  run(first, 'release', token, closed);
  const next = randomUUID();
  assert.throws(() => run(second, 'claim', next, closed), /Inspect actual ref/);
  run(second, 'claim', next, closed, checked);
  assert.throws(() => run(second, 'push-intent', next), /already attempted/);
});

test('claim: externally uncertain push remains attempted after reconciliation', t => {
  const { first, token, run } = fixture(t);

  run(first, 'claim', token, closed, checked);

  assert.equal(run(first, 'guard', token).pushAttempted, true);
  assert.throws(() => run(first, 'push-intent', token), /already attempted/);
});

test('retry: confirmed non-send cannot authorize another branch, changed HEAD or occupied ref', t => {
  const { first, second, token, run, repo } = fixture(t);
  const branch = git(first, 'branch', '--show-current');
  const head = git(first, 'rev-parse', 'HEAD');
  const cause = 'push-not-sent';
  run(first, 'claim', token, closed);
  run(first, 'push-intent', token);
  run(first, 'fail', token, cause, digest(1));
  run(first, 'release', token, closed);
  const wrong = randomUUID();
  run(second, 'claim', wrong, closed, checked);
  run(second, 'retry', wrong, cause, digest(2));
  assert.throws(() => run(second, 'push-intent', wrong), /already attempted/);
  run(second, 'release', wrong, closed);
  const next = randomUUID();
  run(first, 'claim', next, closed, checked);
  run(first, 'retry', next, cause, digest(3));
  assert.equal(run(first, 'guard', next).retryPush, true);
  git(first, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'drift');
  assert.throws(() => run(first, 'push-intent', next), /already attempted/);
  const ref = `refs/heads/${branch}`;
  git(first, 'push', 'origin', `${head}:${ref}`);

  assert.throws(() => git(first, 'push', `--force-with-lease=${ref}:`, 'origin', `HEAD:${ref}`));

  assert.equal(git(repo, 'rev-parse', ref), head);
  assert.equal(run(first, 'status').failures, 1);
});

test('retry: same cause cannot reuse evidence across releases and stops at three failures', t => {
  const { first, second, token, run, repo } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'fail', token, 'check', digest(1));
  assert.throws(() => run(first, 'retry', token, 'check', digest(1)), /New evidence/);
  run(first, 'retry', token, 'check', digest(2));
  run(first, 'release', token, closed);
  const next = randomUUID();

  run(second, 'claim', next, closed);

  assert.throws(() => assertOwner(second, repo, 42, next), /Failure/);
  assert.throws(() => run(second, 'retry', next, 'check', digest(2)), /New evidence/);
  assert.throws(() => run(second, 'retry', next, 'other', digest(3)), /New evidence/);
  run(second, 'retry', next, 'check', digest(3));
  run(second, 'fail', next, 'check', digest(4));
  run(second, 'retry', next, 'check', digest(5));
  run(second, 'fail', next, 'check', digest(6));
  assert.throws(() => run(second, 'retry', next, 'check', digest(7)), /budget/);
  run(second, 'release', next, closed);
  assert.equal(run(first, 'status').exhausted, true);
  assert.throws(() => run(first, 'claim', randomUUID(), closed), /exhausted/);
});

test('budget: five distinct failures stop work even with fresh evidence', t => {
  const { first, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  for (let i = 1; i <= 5; i++) {
    run(first, 'fail', token, `cause-${i}`, digest(i));
    if (i !== 5) { run(first, 'retry', token, `cause-${i}`, digest(i + 10)); }
  }

  const status = run(first, 'status');

  assert.equal(status.failures, 5);
  assert.equal(status.exhausted, true);
  assert.throws(() => run(first, 'push-intent', token), /exhausted/);
});

test('guard: GitHub aliases agree but origin, push destination or branch drift blocks', t => {
  const { first, token } = fixture(t);
  git(first, 'remote', 'set-url', 'origin', 'git@github.com:Example/Repo.git');
  execFileSync(process.execPath, [cli, 'claim', 'example/repo', '42', token, closed], { cwd: first, stdio: 'pipe' });

  assertOwner(first, 'https://github.com/example/repo', 42, token);

  assert.throws(() => assertOwner(first, 'example/other', 42, token), /Origin mismatch/);
  git(first, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/other');
  assert.throws(() => assertOwner(first, 'example/repo', 42, token), /Origin mismatch/);
  git(first, 'remote', 'set-url', '--push', 'origin', 'ssh://git@github.com/example/repo');
  git(first, 'switch', '-c', 'different');
  assert.throws(() => assertOwner(first, 'example/repo', 42, token), /branch changed/);
});

test('claim: legacy issue or unresolved worker at the primary root prevents new work', t => {
  const { root, first, token, run } = fixture(t);
  const state = join(root, '.omo');
  mkdirSync(join(state, 'lanes'), { recursive: true });
  const legacy = join(state, 'lanes', 'prior.json');
  writeFileSync(legacy, JSON.stringify({ version: 4, issues: { 42: {} } }));

  assert.throws(() => run(first, 'claim', token, closed), /Legacy issue/);

  assert.ok(readFileSync(legacy, 'utf8').includes('42'));
  using db = new DatabaseSync(join(state, 'dispatch-budget.sqlite'));
  db.exec('CREATE TABLE v5_owners(issue INTEGER); INSERT INTO v5_owners VALUES (43)');
  assert.throws(() => execFileSync(process.execPath, [cli, 'claim', join(root, 'origin.git'), '43', token, closed],
    { cwd: first, stdio: 'pipe' }), /Legacy worker/);
});

test('claim: dirty checkout and redirected state are rejected without modifying files', t => {
  const { first, second, root, token, run } = fixture(t);
  writeFileSync(join(first, 'draft'), 'preserve');

  assert.throws(() => run(first, 'claim', token, closed), /dirty/);

  assert.equal(readFileSync(join(first, 'draft'), 'utf8'), 'preserve');
  mkdirSync(join(root, '.omo'));
  symlinkSync(join(root, 'origin.git'), join(root, '.omo', 'issue-ownership.sqlite'));
  assert.throws(() => run(second, 'claim', token, closed), /Unavailable ownership store/);
});
