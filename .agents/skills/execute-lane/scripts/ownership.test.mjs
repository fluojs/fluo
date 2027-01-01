import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { assertOwner } from './ownership.mjs';
import { cli, closed, digest, fixture, git } from './ownership.fixture.mjs';

const checked = '--remote-checked';

test('writer: reject primary, wrong issue, mismatched branch and moved checkout before dispatch', t => {
  const { root, work, first, token, run } = fixture(t);
  const wrong = work('issue-420');
  assert.throws(() => run(wrong, 'claim', token, closed), /issue worktree/);
  assert.throws(() => run(root, 'claim', token, closed), /issue worktree/);
  git(wrong, 'branch', '-m', 'issue-42-other');
  assert.throws(() => run(wrong, 'claim', token, closed), /issue worktree/);
  assert.equal(run(first, 'status').attempts, 0);
  run(first, 'claim', token, closed);
  const moved = join(root, '.worktrees', 'issue-43');
  git(root, 'worktree', 'move', first, moved);
  for (const stage of ['implement', 'fix-back']) {
    assert.throws(() => run(moved, 'reserve', token, stage), /issue worktree/);
  }
  assert.equal(run(moved, 'status').agents, 0);
  run(moved, 'release', token, closed);
});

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

test('retry: same cause requires new evidence across releases and beyond three failures', t => {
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
  assert.throws(() => run(second, 'retry', next, 'check', digest(5)), /New evidence/);
  assert.throws(() => run(second, 'guard', next), /Failure/);
  run(second, 'retry', next, 'check', digest(7));
  run(second, 'guard', next);
  run(second, 'fail', next, 'check', digest(8));
  run(second, 'release', next, closed);
  assert.deepEqual(run(first, 'status').causes, [{ name: 'check', failures: 4 }]);
  assert.throws(() => run(first, 'claim', randomUUID(), closed), /new worktree/);
});

test('retry: the tenth cause blocks work until proved, even across attempts', t => {
  const { root, first, second, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  for (let i = 1; i <= 9; i++) {
    run(first, 'fail', token, `cause-${i}`, digest(i));
    run(first, 'retry', token, `cause-${i}`, digest(i + 10));
  }
  run(first, 'guard', token);

  run(first, 'fail', token, 'cause-10', digest(10));

  const status = run(first, 'status');
  assert.equal(status.failures, 10);
  assert.equal(status.pending, 'cause-10');
  assert.throws(() => run(first, 'retry', token, 'cause-10', digest(19)), /evidence/);
  assert.throws(() => run(first, 'guard', token), /Failure/);
  assert.throws(() => run(first, 'reserve', token, 'implement'), /Unresolved/);
  assert.throws(() => run(first, 'push-intent', token), /Failure/);
  run(first, 'release', token, closed);
  const gap = run(root, 'reserve', '-', 'preflight');
  run(root, 'finish', gap.reservation, closed, '--completed');
  const retro = run(root, 'reserve', '-', 'retro');
  run(root, 'finish', retro.reservation, closed);
  const next = randomUUID();
  run(second, 'claim', next, closed);
  assert.equal(run(root, 'status').pending, 'cause-10');
  assert.throws(() => run(first, 'claim', randomUUID(), closed), /Already owned/);
  assert.throws(() => run(second, 'guard', next), /Failure/);
  run(second, 'retry', next, 'cause-10', digest(20));
  const writer = run(second, 'reserve', next, 'implement');
  run(second, 'finish', writer.reservation, closed);
  run(second, 'recovered', next, closed);
  run(second, 'guard', next);
  assert.equal(run(root, 'status').failures, 10);
});

test('capacity: independent three-axis reviews coexist and close separately across linked worktrees', async t => {
  const { first, work, repo, token, run } = fixture(t);
  const second = work('issue-43');
  const other = randomUUID();
  run(first, 'claim', token, closed);
  const next = (action, ...args) => JSON.parse(execFileSync(process.execPath,
    [cli, action, repo, '43', ...args], { cwd: second, stdio: 'pipe', encoding: 'utf8' }));
  next('claim', other, closed);
  const axes = ['contract', 'code', 'verification'];
  const entries = [[first, token], [second, other]];

  const wave = await Promise.allSettled(entries.map(([cwd, id], index) =>
    promisify(execFile)(process.execPath, [cli, 'reserve', repo, String(42 + index), id, 'review', ...axes], { cwd })));

  const [a, b] = wave.map(result => {
    if (result.status === 'rejected') { throw result.reason; }
    return JSON.parse(result.value.stdout);
  });
  assert.deepEqual([a.units, b.units], [3, 3]);
  assert.equal(next('status').agents, 6);
  assert.throws(() => next('finish', a.reservation, closed), /reservation/);
  assert.throws(() => run(first, 'release', token, closed), /reservation/);
  assert.throws(() => run(first, 'guard', token), /reservation/);
  assert.throws(() => run(first, 'fail', token, 'test', digest(1)), /reservation/);
  assert.throws(() => run(first, 'finish', a.reservation), /closure/);
  assert.throws(() => run(first, 'reserve', token, 'implement'), /reserved/);
  run(first, 'finish', a.reservation, closed);
  assert.throws(() => run(first, 'finish', a.reservation, closed), /reservation/);
  assert.equal(next('status').agents, 3);
  assert.throws(() => next('guard', other), /reservation/);
  next('finish', b.reservation, closed);
  assert.equal(next('status').agents, 0);
  assert.throws(() => next('reserve', other, 'review'), /axes/);
  assert.throws(() => next('reserve', other, 'review', 'code', 'code'), /axes/);
  assert.equal(next('reserve', other, 'review', ...axes).units, 3);
});

test('capacity: first 429 pauses only new model reservations without releasing siblings', t => {
  const { first, work, repo, root, token, run } = fixture(t);
  const second = work('issue-43');
  const other = randomUUID();
  const next = (action, ...args) => JSON.parse(execFileSync(process.execPath,
    [cli, action, repo, '43', ...args], { cwd: second, stdio: 'pipe', encoding: 'utf8' }));
  const gap = run(root, 'reserve', '-', 'preflight');
  assert.throws(() => run(first, 'claim', token, closed), /reservation/);
  run(root, 'finish', gap.reservation, closed, '--completed');
  run(first, 'claim', token, closed);
  next('claim', other, closed);
  const review = run(first, 'reserve', token, 'review', 'contract', 'code', 'verification');
  const active = next('reserve', other, 'implement');
  assert.throws(() => run(first, 'cooldown', review.reservation, '0'), /backoff/);
  assert.throws(() => next('cooldown', review.reservation), /reservation/);
  run(first, 'cooldown', review.reservation);
  run(first, 'cooldown', review.reservation, '1');
  assert.equal(next('status').agents, 4);
  assert.ok(next('status').retryAfterMs > 30000);
  next('finish', active.reservation, closed);
  assert.throws(() => next('reserve', other, 'implement'), /cooldown/);
  const node = next('reserve', other, 'node');
  assert.throws(() => run(first, 'reserve', token, 'node'), /capacity/);
  assert.throws(() => next('cooldown', node.reservation), /model/);
  next('finish', node.reservation, closed);
  run(first, 'finish', review.reservation, closed, '120000');
  assert.equal(next('status').agents, 0);
  assert.ok(next('status').retryAfterMs > 90000);
});

test('preflight: closure records failures without a writer and still requires fresh evidence after three', t => {
  const { root, first, token, run } = fixture(t);
  const reserve = (...proof) => run(root, 'reserve', '-', 'preflight', ...proof);
  const fail = (id, n) => run(root, 'finish', id, closed, '--failed', 'provider', digest(n));
  const gap = reserve();
  assert.throws(() => run(root, 'finish', gap.reservation, closed), /outcome/);
  assert.throws(() => fail(gap.reservation, 'invalid'), /digest/);
  assert.throws(() => run(first, 'finish', gap.reservation, closed, '--completed'), /reservation/);
  fail(gap.reservation, 1);
  assert.throws(() => fail(gap.reservation, 1), /reservation/);
  assert.equal(run(first, 'status').pending, 'provider');
  assert.throws(() => run(first, 'claim', token, closed), /preflight/);
  assert.throws(() => reserve(), /evidence/);
  assert.throws(() => reserve('provider', digest(1)), /evidence/);
  assert.throws(() => reserve('other', digest(2)), /evidence/);
  const retry = reserve('provider', digest(2));
  assert.equal(Object.hasOwn(retry, 'deadline'), false);
  assert.throws(() => run(root, 'guard', retry.reservation), /Not current owner/);
  fail(retry.reservation, 3);
  assert.throws(() => reserve('provider', digest(2)), /evidence/);
  fail(reserve('provider', digest(4)).reservation, 5);
  const status = run(first, 'status');
  assert.equal(status.failures, 3);
  assert.deepEqual(status.causes, [{ name: 'provider', failures: 3 }]);
  assert.equal(status.attempts, 0);
  assert.equal(status.agents, 0);
  assert.throws(() => reserve('provider', digest(4)), /evidence/);
  assert.throws(() => run(first, 'claim', token, closed), /preflight/);
  fail(reserve('provider', digest(6)).reservation, 7);
  assert.equal(run(root, 'status').pending, 'provider');
  run(root, 'finish', reserve('provider', digest(8)).reservation, closed, '--completed');
  run(first, 'claim', token, closed);
  assert.equal(run(first, 'status').failures, 4);
});

test('preflight: interruption preserves debt and combined retry time is only reported', t => {
  const { root, first, token, run } = fixture(t);
  const gap = run(root, 'reserve', '-', 'preflight');
  run(root, 'finish', gap.reservation, closed, '--failed', 'dispatch', digest(1));
  const retry = n => run(root, 'reserve', '-', 'preflight', 'dispatch', digest(n));
  const stopped = retry(2);
  using db = new DatabaseSync(join(root, '.omo/issue-ownership.sqlite'));
  const elapse = db.prepare('UPDATE retries SET started=started-? WHERE finished IS NULL');
  assert.equal(elapse.run(700000).changes, 1);
  assert.ok(run(first, 'status').retryMs >= 700000);
  run(root, 'finish', stopped.reservation, closed, '--stopped');
  assert.equal(run(first, 'status').pending, 'dispatch');
  assert.throws(() => retry(2), /evidence/);
  const next = retry(3);
  run(root, 'finish', next.reservation, closed, '--completed');
  const status = run(first, 'status');
  assert.equal(status.pending, null);
  assert.equal(status.failures, 1);
  assert.ok(status.retryMs >= 700000);
  run(first, 'claim', token, closed);
  run(first, 'fail', token, 'build', digest(4));
  assert.throws(() => run(first, 'retry', token, 'build', digest(3)), /evidence/);
  run(first, 'retry', token, 'build', digest(5));
  assert.equal(elapse.run(500000).changes, 1);
  run(first, 'release', token, closed);
  assert.ok(run(root, 'status').retryMs >= 1_200_000);
  assert.equal(run(root, 'status').pending, 'build');
  const inspection = run(root, 'reserve', '-', 'preflight');
  run(root, 'finish', inspection.reservation, closed, '--completed');
  assert.equal(run(root, 'status').pending, 'build');
});

test('preflight: a new gap can be investigated without consuming a pending writer correction', t => {
  const { root, first, second, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'fail', token, 'build', digest(1));
  run(first, 'release', token, closed);
  const inspect = (...proof) => run(root, 'reserve', '-', 'preflight', ...proof).reservation;
  run(root, 'finish', inspect(), closed, '--completed');
  assert.equal(run(root, 'status').pending, 'build');
  run(root, 'finish', inspect(), closed, '--failed', 'dispatch', digest(2));
  assert.equal(run(root, 'status').pending, 'dispatch');
  const next = randomUUID();
  assert.throws(() => run(second, 'claim', next, closed), /preflight/);
  run(root, 'finish', inspect('dispatch', digest(3)), closed, '--completed');
  assert.equal(run(root, 'status').pending, 'build');
  run(second, 'claim', next, closed);
  assert.throws(() => run(second, 'guard', next), /Failure/);
  assert.throws(() => run(second, 'retry', next, 'build', digest(3)), /evidence/);
  run(second, 'retry', next, 'build', digest(4));
  run(second, 'guard', next);
  run(second, 'fail', next, 'build', digest(5));
  run(second, 'release', next, closed);
  run(root, 'finish', inspect(), closed, '--failed', 'dispatch', digest(6));
  run(root, 'finish', inspect('dispatch', digest(7)), closed, '--failed', 'other', digest(8));
  assert.equal(run(root, 'status').failures, 5);
  for (let i = 5; i < 10; i++) {
    const retry = inspect(i === 5 ? 'other' : `gap-${i}`, digest(i * 2));
    run(root, 'finish', retry, closed, '--failed', `gap-${i + 1}`, digest(i * 2 + 1));
  }
  assert.equal(run(root, 'status').failures, 10);
  assert.throws(() => inspect('gap-10', digest(19)), /evidence/);
  run(root, 'finish', inspect('gap-10', digest(21)), closed, '--completed');
  assert.equal(run(root, 'status').pending, 'build');
});

test('preflight: a long retry releases its slot and retains the failure and cooldown', t => {
  const { root, first, token, run } = fixture(t);
  const gap = run(root, 'reserve', '-', 'preflight');
  run(root, 'finish', gap.reservation, closed, '--failed', 'dispatch', digest(1));
  const retry = run(root, 'reserve', '-', 'preflight', 'dispatch', digest(2));
  using db = new DatabaseSync(join(root, '.omo/issue-ownership.sqlite'));
  const shift = db.prepare('UPDATE retries SET started=started+? WHERE token=?');
  assert.equal(shift.run(600000, retry.reservation).changes, 1);
  assert.throws(() => run(root, 'finish', retry.reservation, closed, '--completed'), /CHECK/);
  shift.run(-1800000, retry.reservation);
  assert.equal(run(root, 'status').pending, 'dispatch');
  run(root, 'finish', retry.reservation, closed, '--failed', 'dispatch', digest(3), '60000');
  const status = run(root, 'status');
  assert.equal(status.agents, 0);
  assert.equal(status.failures, 2);
  assert.ok(status.retryMs >= 1_200_000);
  assert.ok(status.retryAfterMs > 0);
  assert.throws(() => run(root, 'reserve', '-', 'preflight', 'dispatch', digest(4)), /cooldown/);
  assert.throws(() => run(first, 'claim', token, closed), /preflight/);
});

test('history: writer retry time survives a restart without limiting recovery or publication', t => {
  const { root, first, second, run, token } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'fail', token, 'build', digest(1));
  assert.equal(run(first, 'status').retryMs, 0);
  assert.equal(Object.hasOwn(run(first, 'retry', token, 'build', digest(2)), 'deadline'), false);
  using db = new DatabaseSync(join(root, '.omo/issue-ownership.sqlite'));
  // Advance only the active retry's elapsed time, without sleeping or changing the system clock.
  const elapse = db.prepare('UPDATE retries SET started=started-? WHERE finished IS NULL');
  assert.equal(elapse.run(700000).changes, 1);
  run(first, 'recovered', token, closed);
  const spent = run(first, 'status').retryMs;
  assert.ok(spent >= 700000);
  run(first, 'fail', token, 'test', digest(3));
  run(first, 'release', token, closed);
  const attempt = randomUUID();
  run(second, 'claim', attempt, closed);
  assert.equal(run(second, 'status').retryMs, spent);
  run(second, 'retry', attempt, 'test', digest(4));
  assert.equal(elapse.run(500000).changes, 1);
  run(second, 'guard', attempt);
  const writer = run(second, 'reserve', attempt, 'implement');
  run(second, 'finish', writer.reservation, closed);
  run(second, 'recovered', attempt, closed);
  run(second, 'push-intent', attempt);
  run(second, 'release', attempt, closed);
  const status = run(root, 'status');
  assert.equal(status.pending, 'test');
  assert.equal(status.failures, 2);
  assert.equal(status.pushAttempted, true);
  assert.ok(status.retryMs >= spent + 500000);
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

test('claim: live ownership ref prevents assignment without altering it', t => {
  const { root, first, token, run } = fixture(t);
  const ref = 'refs/fluo/issue-ownership/42';
  const head = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', ref, head);

  assert.throws(() => run(first, 'claim', token, closed), /Unresolved ownership ref/);

  assert.equal(git(root, 'rev-parse', ref), head);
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
