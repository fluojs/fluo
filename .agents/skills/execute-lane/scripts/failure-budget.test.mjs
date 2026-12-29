import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { cli, closed, digest, fixture } from './ownership.fixture.mjs';

function scenario(t) {
  const ctx = fixture(t);
  const { root, repo, first, token, run } = ctx;
  const directory = join(root, '.omo/approvals');
  mkdirSync(directory, { recursive: true });
  const file = id => join(directory, `failure-budget-${id}.json`);
  const status = () => run(root, 'status');
  const approve = (change, id = randomUUID()) => {
    writeFileSync(file(id), JSON.stringify({
      repository: repo, issue: 42, approved: true, approval_id: id,
      before: status().budget, totalLimit: null, cause: null, ...change,
    }), { flag: 'wx' });
    return id;
  };
  const extend = (id, owner = token) => run(root, 'extend', owner, closed, id);
  const fail = causes => {
    run(first, 'claim', token, closed);
    for (const [i, cause] of causes.entries()) {
      if (i) { run(first, 'retry', token, causes[i - 1], digest(100 + i)); }
      run(first, 'fail', token, cause, digest(i + 1));
    }
  };
  return { ...ctx, status, approve, extend, fail, file };
}

const buildLimit = { cause: { name: 'build', limit: 5 } };
const ten = Array.from({ length: 10 }, (_, i) => `check-${i}`);

test('extend: an approval cannot pre-authorize a future stop', t => {
  const { first, token, run, fail, approve, extend, status } = scenario(t);
  fail(['build', 'build']);
  const id = approve(buildLimit);

  assert.throws(() => extend(id), /exhausted/);

  run(first, 'retry', token, 'build', digest(12));
  run(first, 'fail', token, 'build', digest(3));
  assert.throws(() => extend(id), /approval/);
  assert.equal(status().exhausted, true);
});

test('extend: a paused writer needs matching approval and still owes new evidence after a cause increase', t => {
  const { first, token, repo, run, approve, extend, status, file } = scenario(t);
  run(first, 'claim', token, closed);
  run(first, 'push-intent', token);
  for (let i = 1; i <= 3; i++) {
    run(first, 'fail', token, 'build', digest(i));
    if (i < 3) { run(first, 'retry', token, 'build', digest(i + 10)); }
  }
  const before = status();
  const id = approve(buildLimit);
  assert.throws(() => extend(id, '-'), /owner/);
  assert.throws(() => extend(id, randomUUID()), /owner/);
  assert.throws(() => run(first, 'extend', token, closed, id), /primary/);
  assert.throws(() => run(first, 'retry', token, 'build', digest(14)), /budget/);

  extend(id);

  assert.deepEqual(status(), { ...before, exhausted: false, budget: {
    totalLimit: 10, defaultCauseLimit: 3, causes: [{ name: 'build', failures: 3, limit: 5 }],
  } });
  assert.throws(() => run(first, 'guard', token), /Failure/);
  assert.throws(() => run(first, 'retry', token, 'build', digest(11)), /evidence/);
  run(first, 'retry', token, 'build', digest(14));
  assert.throws(() => run(first, 'push-intent', token), /already attempted/);
  run(first, 'fail', token, 'build', digest(4));
  run(first, 'retry', token, 'build', digest(15));
  run(first, 'fail', token, 'build', digest(5));
  assert.throws(() => extend(id), /approval/);
  const next = { cause: { name: 'build', limit: 6 } };
  const newId = approve(next);
  const replacement = { repository: repo, approval_id: id, approved: true, issue: 42,
    before: status().budget, totalLimit: null, ...next };
  writeFileSync(file(id), JSON.stringify(replacement));
  assert.throws(() => extend(id), /approval/);
  assert.throws(() => run(first, 'retry', token, 'build', digest(16)), /budget/);
  assert.equal(status().failures, 5);
  extend(newId);
  run(first, 'retry', token, 'build', digest(16));
});

test('extend: a total increase survives reassignment without granting another issue extra failures', t => {
  const { root, first, second, token, repo, run, fail, approve, extend, status } = scenario(t);
  fail(ten);
  run(first, 'release', token, closed);
  const id = approve({ totalLimit: 11 });

  extend(id, '-');

  assert.equal(status().budget.totalLimit, 11);
  const other = JSON.parse(execFileSync(process.execPath, [cli, 'status', repo, '43'], { cwd: root, encoding: 'utf8' }));
  assert.equal(other.budget.totalLimit, 10);
  const next = randomUUID();
  run(second, 'claim', next, closed);
  assert.throws(() => run(second, 'guard', next), /Failure/);
  run(second, 'retry', next, ten.at(-1), digest(111));
  run(second, 'fail', next, 'another', digest(112));
  assert.equal(status().failures, 11);
  assert.throws(() => run(second, 'retry', next, 'another', digest(113)), /budget/);
});

test('extend: a mixed preflight and writer cause still blocks when only the total is raised', t => {
  const { root, first, token, run, fail, approve, extend, status } = scenario(t);
  fail([...ten.slice(0, 7), 'build', 'build']);
  run(first, 'release', token, closed);
  const gap = run(root, 'reserve', '-', 'preflight');
  run(root, 'finish', gap.reservation, closed, '--failed', 'build', digest(10));
  const retry = () => run(root, 'reserve', '-', 'preflight', 'build', digest(20));
  const stale = approve(buildLimit);

  extend(approve({ totalLimit: 15 }), '-');

  assert.equal(status().exhausted, true);
  assert.throws(retry, /exhausted/);
  assert.throws(() => extend(stale, '-'), /approval/);
  const retro = run(root, 'reserve', '-', 'retro');
  const id = approve(buildLimit);
  assert.throws(() => extend(id, '-'), /reservation/);
  run(root, 'finish', retro.reservation, closed);
  extend(id, '-');
  assert.throws(() => run(root, 'reserve', '-', 'preflight', 'build', digest(10)), /evidence/);
  run(root, 'finish', retry().reservation, closed, '--completed');
  assert.equal(status().pending, 'build');
  assert.equal(status().failures, 10);
});

test('extend: competing approvals for both limits apply once and leave unrelated causes at three', async t => {
  const { root, repo, first, token, run, fail, approve, status } = scenario(t);
  fail([...ten.slice(0, 7), 'build', 'build', 'build']);
  const change = { totalLimit: 15, ...buildLimit };
  const id = approve(change);
  const apply = key => promisify(execFile)(process.execPath,
    [cli, 'extend', repo, '42', token, closed, key], { cwd: root });

  const results = await Promise.allSettled([id, id, approve(change)].map(apply));

  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(status().budget.totalLimit, 15);
  assert.deepEqual(status().budget.causes.at(-1), { name: 'build', failures: 3, limit: 5 });
  for (let i = 0; i < 3; i++) {
    run(first, 'retry', token, i ? 'verify' : 'build', digest(20 + i));
    run(first, 'fail', token, 'verify', digest(30 + i));
  }
  assert.equal(status().exhausted, true);
  assert.equal(status().failures, 13);
});

test('extend: absent, mismatched, redirected or invalid decisions leave exhaustion intact', t => {
  const { root, first, token, run, fail, approve, extend, status, file } = scenario(t);
  fail(['build', 'build', 'build']);
  const before = status();
  const redirected = randomUUID();
  symlinkSync(file(approve(buildLimit)), file(redirected));

  for (const id of [randomUUID(), redirected, '../other', ...[
    { approved: false }, { issue: 43 }, { repository: 'another/repo' }, { approval_id: 'different' },
    { before: {} }, { reset: true }, { cause: null }, { cause: { name: 'other', limit: 5 } },
    { cause: { name: 'build', limit: 3 } }, { totalLimit: 9 }, { totalLimit: 10.5 },
    { totalLimit: '15' }, { totalLimit: Number.MAX_SAFE_INTEGER + 1 },
  ].map(change => approve({ ...buildLimit, ...change }))]) {
    assert.throws(() => extend(id), /approval/);
  }
  assert.throws(() => run(root, 'extend', token, approve(buildLimit)), /closure/);
  assert.throws(() => run(first, 'reset', token), /exhausted/);
  assert.deepEqual(status(), before);
});
