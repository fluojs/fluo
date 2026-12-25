import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { bindWorker, cooldownCapacity, reserveCapacity, settleCapacity } from './capacity.mjs';
import {
  acquireOwnership, assertOwnership, interruptOwnership, pauseOwnership, releaseOwnership, resumeOwnership,
} from './ownership.mjs';

/** @param {import('node:test').TestContext} t */
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'v5-capacity-')));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, '.omo'));
  const repository = join(root, 'origin.git');
  execFileSync('git', ['init', '--quiet', '--bare', repository]);
  /** @param {number} issue */
  function claim(issue) {
    const checkout = join(root, String(issue));
    execFileSync('git', ['clone', '--quiet', repository, checkout], { stdio: 'pipe' });
    const { owner } = acquireOwnership({ root, checkout, repository, lane: `lane-${issue}`, issue, execution: `run-${issue}` });
    assert.ok(owner);
    return owner;
  }
  return claim;
}

const review = { stage: 'review', axes: ['contract', 'code', 'verification'] };
const implement = { stage: 'implement' };
const node = { stage: 'node' };
/** @param {import('./capacity.mjs').Probe} probe */
const unstarted = ({ token, workers }) => workers.map(({ worker }) => ({ token, worker, state: 'not-started', sealed: true }));
const worker = { worker: 'node', pid: 777, birth: 'boot-1/start-1' };

test('capacity: queued three-axis review precedes small jobs across lanes without blocking Node', async t => {
  const claim = fixture(t);
  const [first, waiting, small, other] = [1, 2, 3, 4].map(claim);
  const held = reserveCapacity(first, review);
  assert.ok(held.token);
  assert.equal(reserveCapacity(waiting, review).reason, 'capacity');

  assert.equal(reserveCapacity(small, implement).reason, 'queue');
  assert.equal(reserveCapacity(other, node).status, 'reserved');
  await settleCapacity(first, held.token, unstarted);

  assert.equal(reserveCapacity(small, implement).reason, 'queue');
  assert.equal(reserveCapacity(waiting, review).units, 3);
  assert.equal(reserveCapacity(small, implement).units, 1);
});

test('capacity: invalid axes cannot block followers; cooldown preserves a running group and independent Node', t => {
  const claim = fixture(t);
  const [first, next, other] = [1, 2, 3].map(claim);
  assert.throws(() => reserveCapacity(first, { stage: 'review', axes: ['code', 'code'] }), /axes/);
  const held = reserveCapacity(first, review);
  assert.ok(held.token);
  const token = held.token;
  assert.throws(() => cooldownCapacity(next, token, 30000), /receipt/);

  cooldownCapacity(first, held.token, 30000);

  assert.equal(reserveCapacity(first, review).reason, 'reserved');
  assert.equal(reserveCapacity(next, implement).reason, 'rate-limit');
  assert.equal(reserveCapacity(other, node).status, 'reserved');
});

test('capacity: pause withdraws queued demand and only fresh resume re-enters at the tail', async t => {
  const claim = fixture(t);
  const [first, waiting, small] = [1, 2, 3].map(claim);
  reserveCapacity(first, review);
  reserveCapacity(waiting, review);

  pauseOwnership(waiting);

  assert.equal(reserveCapacity(small, implement).status, 'reserved');
  assert.equal(reserveCapacity(waiting, review).reason, 'paused');
  assert.equal((await resumeOwnership(waiting, () => null)).status, 'waiting');
  const ready = { epoch: waiting.epoch, version: assertOwnership(waiting).version, ready: true };
  assert.equal((await resumeOwnership(waiting, () => ready)).state, 'active');
  assert.equal(reserveCapacity(waiting, review).reason, 'capacity');
  pauseOwnership(waiting);
  assert.equal((await resumeOwnership(waiting, () => ready)).status, 'waiting');
  assert.equal(assertOwnership(waiting).state, 'paused');
});

test('capacity: missing reservation is not proof of non-launch or grounds for handoff', t => {
  const owner = fixture(t)(1);
  const { token } = reserveCapacity(owner, node);
  assert.ok(token);
  bindWorker(owner, token, worker);
  using db = new DatabaseSync(join(owner.root, '.omo/dispatch-budget.sqlite'));

  db.prepare('DELETE FROM reservations WHERE token=?').run(token);

  assert.throws(() => interruptOwnership(owner), /receipt/);
  assert.throws(() => releaseOwnership(owner), /receipt/);
  assert.throws(() => reserveCapacity(owner, node), /receipt/);
});

test('capacity: truncated worker inventory cannot release an active review as an empty group', async t => {
  const owner = fixture(t)(1);
  const { token } = reserveCapacity(owner, review);
  assert.ok(token);
  using db = new DatabaseSync(join(owner.root, '.omo/dispatch-budget.sqlite'));

  db.prepare("UPDATE v5_queue SET workers='[]' WHERE epoch=?").run(owner.epoch);

  await assert.rejects(settleCapacity(owner, token, () => []), /inventory/);
  assert.equal(db.prepare('SELECT units FROM reservations WHERE token=?').get(token)?.units, 3);
});

test('capacity: interrupted execution retains Node until dedicated identity, streams and descendants settle', async t => {
  const claim = fixture(t);
  const [owner, other] = [1, 2].map(claim);
  const { token } = reserveCapacity(owner, node);
  assert.ok(token);
  bindWorker(owner, token, worker);
  const closed = { ...worker, token, state: 'exited', dedicated: true, streamsClosed: true, descendants: 0 };

  interruptOwnership(owner);
  interruptOwnership(owner);

  for (const sample of [null, { pid: 777 }, ...[
    { birth: 'reused' }, { dedicated: false }, { state: 'running' }, { streamsClosed: false },
    { descendants: 1 }, { token: 'stale' }, { state: 'not-started', sealed: true },
  ].map(change => ({ ...closed, ...change }))]) {
    assert.equal((await settleCapacity(owner, token, () => [sample])).status, 'waiting');
    assert.equal(reserveCapacity(other, node).reason, 'capacity');
  }
  assert.throws(() => releaseOwnership(owner), /settled/);
  assert.equal((await settleCapacity(owner, token, () => [closed])).state, 'interrupted');
  assert.equal(reserveCapacity(other, node).status, 'reserved');
  assert.equal(assertOwnership(owner).settled, true);
  releaseOwnership(owner);
  assert.throws(() => assertOwnership(owner), /owner/);
});

test('capacity: one missing axis or a late exit observation cannot settle the group', async t => {
  const owner = fixture(t)(1);
  const { token } = reserveCapacity(owner, review);
  assert.ok(token);

  const incomplete = await settleCapacity(owner, token, snapshot => unstarted(snapshot).slice(1));
  const late = await settleCapacity(owner, token, snapshot => {
    interruptOwnership(owner);
    return unstarted(snapshot);
  });

  assert.equal(incomplete.status, 'waiting');
  assert.equal(late.status, 'stale');
  assert.equal(assertOwnership(owner).settled, false);
});
