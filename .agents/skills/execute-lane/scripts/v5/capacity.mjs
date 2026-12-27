import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dispatchBudget } from '../dispatch-budget.mjs';
import { reviewerTargets, stageTargets } from '../dispatch-targets.mjs';
import { assertOwnership, withOwnership } from './ownership.mjs';

/** @import {Owner, Worker, Job, Snapshot} from './ownership.mjs' */
/**
 * @typedef {{token?:string, worker?:string, pid?:number, birth?:string, state?:string, sealed?:boolean,
 *   dedicated?:boolean, descendants?:number, streamsClosed?:boolean}} Sample
 * @typedef {{owner:Owner, token:string, workers:Worker[]}} Probe
 * @typedef {(Sample|null)[]|null} Observation
 */
// Only this admission connection sees the guard. A concurrent pause can
// withdraw a ticket between enqueue and dispatchBudget's atomic group insert.
class Admission extends DatabaseSync {
  /** @param {string} file @param {import('node:sqlite').DatabaseSyncOptions} options */
  constructor(file, options) {
    super(file, options);
    try {
      this.exec(`CREATE TEMP TRIGGER check_ticket BEFORE INSERT ON reservations BEGIN
        UPDATE v5_owners SET receipt=NEW.token, version=version+1
          WHERE epoch=(SELECT epoch FROM v5_queue WHERE ticket=NEW.lane)
            AND issue=NEW.issue AND state='active' AND receipt IS NULL;
        SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT, 'Withdrawn capacity ticket') END;
      END`);
    } catch (error) {
      this.close();
      throw error;
    }
  }
}

/** @param {number} issue @param {Omit<Job,'issue'>} request @returns {Job} */
function group(issue, request) {
  const { stage, axes } = request;
  if (Object.keys(request).some(key => key !== 'stage' && key !== 'axes')) {
    throw new TypeError('Unexpected capacity input');
  }
  if (stage === 'review') {
    if (!Array.isArray(axes) || !axes.length || new Set(axes).size !== axes.length ||
        !Array.from(axes).every(axis => typeof axis === 'string' && Object.hasOwn(reviewerTargets, axis))) {
      throw new TypeError('Invalid review axes');
    }
    return { issue, stage, axes: [...axes].sort() };
  }
  if (typeof stage !== 'string' || axes !== undefined || !(stage === 'node' || Object.hasOwn(stageTargets, stage))) {
    throw new TypeError('Invalid capacity stage');
  }
  return { issue, stage };
}

/** @param {string} reason @param {string} wakeOn */
const waiting = (reason, wakeOn) => ({ status: 'waiting', reason, wakeOn });

/**
 * @param {Owner} owner @param {Omit<Job,'issue'>} request
 * @returns {{status:string, token?:string, units?:number, reason?:string, wakeOn?:string, retryAfterMs?:number}}
 */
export function reserveCapacity(owner, request) {
  const job = group(owner.issue, request);
  const pool = job.stage === 'node' ? 'node' : 'agents';
  const queued = withOwnership(owner, (db, current) => {
    if (current.state !== 'active') {
      return waiting(current.state, current.state === 'paused' ? 'resume' : 'owner-release');
    }
    if (current.token) { return waiting('reserved', 'worker-close'); }
    if (current.job && JSON.stringify(current.job) !== JSON.stringify(job)) {
      throw new TypeError('Queued group changed');
    }
    const ticket = current.ticket ?? `v5/${randomUUID()}`;
    if (!current.ticket) {
      const workers = (job.axes ?? [job.stage]).map(worker => ({ worker }));
      db.prepare('INSERT INTO v5_queue(epoch,ticket,pool,job,workers) VALUES (?,?,?,?,?)')
        .run(owner.epoch, ticket, pool, JSON.stringify(job), JSON.stringify(workers));
    }
    const first = db.prepare(`SELECT ticket FROM v5_queue q
      WHERE pool=? AND NOT EXISTS (SELECT 1 FROM reservations WHERE lane=q.ticket)
      ORDER BY seq LIMIT 1`).get(pool);
    return first?.ticket === ticket ? { ticket } : waiting('queue', 'queue-change');
  });
  if (!('ticket' in queued)) { return queued; }
  const lane = { lane_id: queued.ticket, issues: { [owner.issue]: {} } };
  const result = dispatchBudget(Admission, owner.root, lane, 'reserve', [job]);
  if (!result.reserved || !result.deferred) { throw new TypeError('Missing budget decision'); }
  if (result.reserved.length) { return { status: 'reserved', ...result.reserved[0] }; }
  const { reason } = result.deferred[0];
  return reason === 'rate-limit' ? { ...waiting(reason, 'cooldown'), retryAfterMs: result.retryAfterMs }
    : waiting(reason, 'worker-close');
}

/** @param {Snapshot} current @param {string} token */
function checkReceipt(current, token) {
  if (!current.token || token !== current.token) { throw new TypeError('Mismatched capacity receipt'); }
}

/** @param {Owner} owner @param {string} token @param {number} retryAfterMs */
export function cooldownCapacity(owner, token, retryAfterMs) {
  const current = assertOwnership(owner);
  checkReceipt(current, token);
  const lane = { lane_id: current.ticket };
  return dispatchBudget(DatabaseSync, owner.root, lane, 'cooldown', { token, retryAfterMs }).retryAfterMs;
}

/** @param {Owner} owner @param {string} token @param {Required<Worker>} binding */
export function bindWorker(owner, token, { worker, pid, birth }) {
  return withOwnership(owner, (db, current) => {
    checkReceipt(current, token);
    if (!Number.isSafeInteger(pid) || pid < 1 || typeof birth !== 'string' || !birth.trim() ||
        !current.workers.some(item => item.worker === worker && !item.pid) ||
        current.workers.some(item => item.pid === pid && item.birth === birth)) {
      throw new TypeError('Invalid or duplicate worker binding');
    }
    const workers = current.workers.map(item => item.worker === worker ? { worker, pid, birth } : item);
    db.prepare('UPDATE v5_queue SET workers=? WHERE epoch=?').run(JSON.stringify(workers), owner.epoch);
    db.prepare('UPDATE v5_owners SET version=version+1 WHERE epoch=?').run(owner.epoch);
    return current.version + 1;
  });
}

/** @param {Worker} binding @param {Sample} sample */
function terminated(binding, sample) {
  if (!binding.pid) { return sample.state === 'not-started' && sample.sealed === true; }
  return sample.pid === binding.pid && sample.birth === binding.birth && sample.dedicated === true &&
    sample.state === 'exited' && sample.descendants === 0 && sample.streamsClosed === true;
}

// observe is the lead's trusted supervisor adapter, never a worker result.
// Drain every axis outside the lock, then release and fence the execution
// together. Returning capacity neither transfers ownership nor accepts work.
/**
 * @param {Owner} input @param {string} token
 * @param {(probe:Probe)=>Observation|Promise<Observation>} observe
 * @returns {Promise<{state?:string, status?:string, settled?:boolean, reason?:string, wakeOn:string}>}
 */
export async function settleCapacity(input, token, observe) {
  const owner = { ...input };
  const before = assertOwnership(owner);
  checkReceipt(before, token);
  const samples = await observe(structuredClone({ owner, token, workers: before.workers }));
  if (!Array.isArray(samples) || samples.length !== before.workers.length ||
      !before.workers.every(binding => samples.some(sample => sample?.token === token &&
        sample.worker === binding.worker && terminated(binding, sample)))) {
    return waiting('unconfirmed', 'worker-close');
  }
  return withOwnership(owner, (db, current) => {
    if (current.version !== before.version || current.token !== token) {
      return { status: 'stale', wakeOn: 'fresh-observation' };
    }
    const state = current.state === 'interrupted' ? 'interrupted' : 'finished';
    db.prepare('DELETE FROM reservations WHERE lane=? AND token=?').run(current.ticket, token);
    db.prepare('DELETE FROM v5_queue WHERE epoch=?').run(owner.epoch);
    db.prepare('UPDATE v5_owners SET state=?,settled=1,receipt=NULL,version=version+1 WHERE epoch=?').run(state, owner.epoch);
    return { state, settled: true, wakeOn: 'owner-release' };
  });
}
