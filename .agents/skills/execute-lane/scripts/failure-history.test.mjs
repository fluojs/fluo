import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { cli, closed, digest, fixture } from './ownership.fixture.mjs';

test('old store: pending work outlives the limits, approval rows and first send stay intact', t => {
  const { root, first, second, repo, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'push-intent', token);
  for (let n = 1; n <= 3; n++) {
    if (n > 1) run(first, 'retry', token, 'build', digest(n + 99));
    run(first, 'fail', token, 'build', digest(n));
  }
  using db = new DatabaseSync(join(root, '.omo/issue-ownership.sqlite'));
  const { subject } = db.prepare('SELECT subject FROM attempts WHERE token=?').get(token);
  db.exec(`CREATE TABLE failure_extensions (
    approval_id TEXT PRIMARY KEY, subject TEXT NOT NULL, total_limit INTEGER, cause TEXT, cause_limit INTEGER
  ) STRICT`);
  db.prepare('INSERT INTO failure_extensions VALUES(?,?,?,?,?)').run('old', subject, 11, 'build', 4);
  const approvals = () => db.prepare('SELECT * FROM failure_extensions').all();
  const original = approvals();
  for (let n = 4; n <= 12; n++) {
    assert.doesNotThrow(() => run(first, 'retry', token, 'build', digest(n + 99)));
    run(first, 'fail', token, 'build', digest(n));
  }
  run(first, 'release', token, closed);
  const status = run(root, 'status');
  assert.equal(status.failures, 12);
  assert.deepEqual(status.causes, [{ name: 'build', failures: 12 }]);
  assert.equal(status.pending, 'build');
  assert.equal(Object.hasOwn(status, 'budget'), false);
  assert.equal(Object.hasOwn(status, 'exhausted'), false);
  assert.throws(() => run(root, 'extend', '-', closed, 'old'));
  assert.deepEqual(run(root, 'status'), status);
  const other = JSON.parse(execFileSync(process.execPath, [cli, 'status', repo, '43'], { cwd: root }));
  assert.equal(other.failures, 0);
  assert.deepEqual(other.causes, []);

  const next = randomUUID();
  assert.throws(() => run(second, 'claim', next, closed), /Inspect actual ref/);
  run(second, 'claim', next, closed, '--remote-checked');
  assert.throws(() => run(second, 'guard', next), /Failure/);
  assert.throws(() => run(second, 'retry', next, 'build', digest(101)), /evidence/);
  run(second, 'retry', next, 'build', digest(112));
  assert.throws(() => run(second, 'extend', next, closed, 'old'), /Unknown operation/);
  assert.throws(() => run(second, 'reset', next), /Unknown operation/);
  assert.throws(() => run(second, 'push-intent', next), /already attempted/);
  assert.equal(run(second, 'status').failures, 12);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM retries').get().n, 12);
  assert.deepEqual(approvals(), original);
});

test('one cause across stages: fresh preflight proof is not writer proof and only one retry can win', async t => {
  const { root, first, second, repo, token, run } = fixture(t);
  run(first, 'claim', token, closed);
  run(first, 'fail', token, 'build', digest(1));
  run(first, 'release', token, closed);
  const reserve = (...args) => run(root, 'reserve', '-', 'preflight', ...args).reservation;
  let id = reserve();
  for (let n = 2; n <= 11; n++) {
    run(root, 'finish', id, closed, '--failed', 'build', digest(n));
    assert.doesNotThrow(() => { id = reserve('build', digest(n + 100)); });
  }
  run(root, 'finish', id, closed, '--stopped');
  const next = randomUUID();
  assert.throws(() => run(second, 'claim', next, closed), /preflight/);
  assert.throws(() => reserve('build', digest(1)), /evidence/);
  assert.throws(() => reserve('build', digest(111)), /evidence/);
  run(root, 'finish', reserve('build', digest(112)), closed, '--completed');
  run(second, 'claim', next, closed);
  assert.equal(run(root, 'status').pending, 'build');
  assert.throws(() => run(second, 'retry', next, 'build', digest(112)), /evidence/);
  const attempts = await Promise.allSettled([113, 113, 114].map(n => promisify(execFile)(process.execPath,
    [cli, 'retry', repo, '42', next, 'build', digest(n)], { cwd: second })));
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  run(second, 'guard', next);
  run(second, 'fail', next, 'verify', digest(12));
  assert.deepEqual(run(root, 'status').causes, [{ name: 'build', failures: 11 }, { name: 'verify', failures: 1 }]);
  assert.throws(() => run(second, 'retry', next, 'build', digest(115)), /evidence/);
  run(second, 'retry', next, 'verify', digest(115));
  run(second, 'guard', next);
});
