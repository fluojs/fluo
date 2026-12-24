import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { reviewerTargets, stageTargets } from './dispatch-targets.mjs';

// A capacity receipt is not a stage authorization. One review must fit as
// a whole even when its three axes contend with other lanes in this checkout.
const limits = { agents: 5, node: 1 };

function capacity(job) {
  const { issue, stage, axes } = job;
  if (!Number.isSafeInteger(issue) || issue < 1) throw new TypeError('Expected a lane issue');
  if (stage === 'review') {
    if (!Array.isArray(axes) || !axes.length || new Set(axes).size !== axes.length ||
      !axes.every(axis => typeof axis === 'string' && Object.hasOwn(reviewerTargets, axis))) {
      throw new TypeError('Expected the complete selected review axes');
    }
    return { pool: 'agents', units: axes.length };
  }
  if (typeof stage !== 'string' || axes !== undefined ||
    !(stage === 'node' || Object.hasOwn(stageTargets, stage))) {
    throw new TypeError('Invalid dispatch stage');
  }
  return { pool: stage === 'node' ? 'node' : 'agents', units: 1 };
}

export function dispatchCapacity(issue, decision) {
  const stage = decision.action;
  if (stage === 'review') return { issue, stage, axes: Object.keys(decision.dispatch) };
  return Object.hasOwn(stageTargets, stage) ? { issue, stage } : undefined;
}

function reserve(db, lane, jobs, now, blockedUntil) {
  if (!Array.isArray(jobs) || !jobs.length) throw new TypeError('Expected a nonempty dispatch wave');
  const reserved = [];
  const deferred = [];
  for (const job of jobs) {
    const { pool, units } = capacity(job);
    const { issue, stage } = job;
    if (!Object.hasOwn(lane.issues, issue)) throw new TypeError('Unknown lane issue');
    const existing = db.prepare('SELECT 1 FROM reservations WHERE lane=? AND issue=? AND pool=?')
      .get(lane.lane_id, issue, pool);
    const { used } = db.prepare('SELECT COALESCE(SUM(units),0) AS used FROM reservations WHERE pool=?').get(pool);
    const reason = existing ? 'reserved' : pool === 'agents' && now < blockedUntil ? 'rate-limit'
      : used + units > limits[pool] ? 'capacity' : undefined;
    if (reason) {
      deferred.push({ issue, stage, reason });
      continue;
    }
    const token = randomUUID();
    db.prepare('INSERT INTO reservations VALUES (?,?,?,?,?,?,?)')
      .run(token, lane.lane_id, issue, stage, pool, units, now);
    reserved.push({ issue, stage, token, units });
  }
  return { reserved, deferred };
}

function updateReservation(db, lane, action, input, now) {
  const { token, retryAfterMs = 0 } = input;
  if (typeof token !== 'string' || !Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0 ||
    (action === 'cooldown' && !retryAfterMs) ||
    !Number.isSafeInteger(now + retryAfterMs)) throw new TypeError('Invalid capacity update');
  const row = db.prepare('SELECT pool FROM reservations WHERE token=? AND lane=?')
    .get(token, lane.lane_id);
  if (!row || (retryAfterMs && row.pool !== 'agents')) throw new TypeError('Missing or mismatched capacity receipt');
  if (retryAfterMs) {
    db.prepare('UPDATE cooldown SET until_ms=MAX(until_ms, ?)').run(now + retryAfterMs);
  }
  if (action === 'release') {
    db.prepare('DELETE FROM reservations WHERE token=? AND lane=?').run(token, lane.lane_id);
  }
}

// Only hold the SQLite transaction during admission. A lost terminal must
// reconcile the retained token; age or a disconnected observer proves nothing.
export function dispatchBudget(DatabaseSync, root, lane, action, input) {
  const state = resolve(realpathSync(root), '.omo');
  if (realpathSync(state) !== state) throw new TypeError('Redirected state root');
  const file = resolve(state, 'dispatch-budget.sqlite');
  const prior = lstatSync(file, { throwIfNoEntry: false });
  if (prior && (!prior.isFile() || prior.nlink !== 1)) throw new TypeError('Unsafe dispatch budget');
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS reservations (
        token TEXT PRIMARY KEY, lane TEXT, issue INTEGER, stage TEXT, pool TEXT,
        units INTEGER, started INTEGER, UNIQUE(lane, issue, pool)
      );
      CREATE TABLE IF NOT EXISTS cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER);
      INSERT OR IGNORE INTO cooldown VALUES (1,0);`);
    const now = Date.now();
    const cooldown = () => db.prepare('SELECT until_ms FROM cooldown WHERE id=1').get().until_ms;
    let result;
    switch (action) {
      case 'reserve':
        result = reserve(db, lane, input, now, cooldown());
        break;
      case 'cooldown':
      case 'release':
        updateReservation(db, lane, action, input, now);
        break;
      case 'status':
        break;
      default:
        throw new TypeError('Unknown dispatch budget action');
    }
    const active = db.prepare(`SELECT lane, issue, stage, units, started,
      CASE WHEN lane=? THEN token END AS token FROM reservations ORDER BY started, issue`).all(lane.lane_id);
    const retryAfterMs = Math.max(0, cooldown() - now);
    db.exec('COMMIT');
    return { ...result, limits, active, retryAfterMs };
  } finally {
    db.close();
  }
}
