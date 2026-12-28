import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dispatchBudget } from '../dispatch-budget.mjs';
import { git, repositoryIdentity } from '../issue-ownership-git.mjs';
import { inspectRepository } from './attempt-checkout.mjs';
import { gitLayout } from './git-layout.mjs';
import { inspectInputs } from './inputs.mjs';

/**
 * @typedef {{root:string, repository:string, issue:number, checkout:string, lane:string, execution:string}} Assignment
 * @typedef {Assignment & {epoch:string}} Owner
 * @typedef {{worker:string, pid?:number, birth?:string}} Worker
 * @typedef {{issue:number, stage:string, axes?:string[]}} Job
 * @typedef {{identity:string, state:string, version:number, settled:boolean, ticket:string|null, token:string|null,
 *   job:Job|null, workers:Worker[]}} Snapshot
 */
/** @param {unknown} text */
const label = text => typeof text === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,127}$/iu.test(text);

/** @param {string} path */
export function checkoutIdentity(path) {
  const { dev, ino } = statSync(path, { bigint: true });
  return `${dev}:${ino}`;
}

// Local clone URLs can name the same directory through different symlinks.
// Follow them on every guard so a retargeted link cannot carry an old epoch.
/** @param {string} repository */
function repositoryKey(repository) {
  const identity = repositoryIdentity(repository);
  if (!isAbsolute(identity)) { return identity; }
  const directory = statSync(identity, { bigint: true, throwIfNoEntry: false });
  if (!directory?.isDirectory()) { throw new TypeError('Local origin directory unavailable'); }
  return `local:${directory.dev}:${directory.ino}`;
}

// All leads share one trusted budget root, including leads using different
// checkouts. A claim fences one execution, not a session, PID or lane approval.
/** @param {Assignment} assignment */
function identify({ root, repository, issue, checkout, lane, execution }) {
  if (!Number.isSafeInteger(issue) || issue < 1 || !label(lane) || !label(execution) ||
      typeof root !== 'string' || realpathSync(root) !== root ||
      typeof checkout !== 'string' || realpathSync(checkout) !== checkout) {
    throw new TypeError('Invalid ownership binding');
  }
  const expected = typeof repository === 'string' && /^[\w.-]+\/[\w.-]+$/u.test(repository)
    ? `https://github.com/${repository}` : repository;
  const repo = repositoryKey(expected);
  const identity = checkoutIdentity(checkout);
  const { result: layout, confirm: sameOrigin } = inspectInputs(() => gitLayout(checkout));
  const origin = git(checkout, ['config', '--local', '--null', '--get-all', 'remote.origin.url']).stdout.split('\0');
  if (origin.length !== 2) { throw new TypeError('Checkout origin or root mismatch'); }
  function confirm() {
    if (realpathSync(checkout) !== checkout || checkoutIdentity(checkout) !== identity) {
      throw new TypeError('Checkout changed while acquiring ownership');
    }
    sameOrigin();
    if (repositoryKey(expected) !== repo || repositoryKey(origin[0]) !== repo) {
      throw new TypeError('Checkout origin or root mismatch');
    }
  }
  return { repo, identity, confirm, layout };
}

/** @param {string} root @param {boolean} readOnly @param {number} [timeout] */
function open(root, readOnly, timeout = 5000) {
  const state = join(root, '.omo');
  const file = join(state, 'dispatch-budget.sqlite');
  const entry = lstatSync(file);
  if (realpathSync(state) !== state || !entry.isFile() || entry.nlink !== 1) {
    throw new TypeError('Unsafe ownership storage');
  }
  return new DatabaseSync(file, { timeout, readOnly });
}

/** @param {Assignment} input */
export function acquireOwnership(input) {
  const { root, repository, issue, checkout, lane, execution } = input;
  const { repo, identity, confirm, layout } = identify(input);
  const fence = inspectInputs(() => inspectRepository({ checkout, layout, cleanOnly: true }));
  dispatchBudget(DatabaseSync, root, { lane_id: lane }, 'status');
  using db = open(root, false);
  fence.confirm();
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS v5_owners (
      epoch TEXT PRIMARY KEY, repo TEXT, issue INTEGER, checkout TEXT UNIQUE, identity TEXT UNIQUE,
      lane TEXT, execution TEXT UNIQUE, state TEXT DEFAULT 'active', version INTEGER DEFAULT 0,
      settled INTEGER DEFAULT 0, receipt TEXT, UNIQUE(repo,issue)
    );
    CREATE TABLE IF NOT EXISTS v5_queue (
      seq INTEGER PRIMARY KEY, epoch TEXT UNIQUE REFERENCES v5_owners(epoch) ON DELETE CASCADE,
      ticket TEXT UNIQUE, pool TEXT, job TEXT, workers TEXT
    );`);
  const epoch = randomUUID();
  confirm();
  const result = db.prepare(`INSERT INTO v5_owners(epoch,repo,issue,checkout,identity,lane,execution)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(epoch, repo, issue, checkout, identity, lane, execution);
  db.exec('COMMIT');
  if (!result.changes) {
    return { status: 'waiting', reason: 'owned', wakeOn: 'owner-release' };
  }
  return { status: 'owned', owner: { root, repository, issue, checkout, lane, execution, epoch } };
}

// Never hold the shared writer across Git probes. An attempt committing
// freshly observed inputs uses a zero wait so contention invalidates the turn.
/** @overload @param {Owner} owner @returns {Snapshot} */
/** @template T @overload @param {Owner} owner @param {(db: DatabaseSync, current:Snapshot) => T} change @param {number} [timeout] @returns {T} */
/** @param {Owner} owner @param {((db:DatabaseSync, current:Snapshot) => unknown)} [change] @param {number} [timeout] */
export function withOwnership(owner, change, timeout = 5000) {
  return transact({ owner, ...identify(owner) }, change, timeout);
}

// Inside the single-writer issue lock, finish slow Git identification first.
// The caller now observes the actual inputs, then fences only the synchronous
// effect against a nonwaiting ownership row and the same physical origin.
/** @param {Owner} owner */
export function ownershipCommit(owner) {
  const binding = { owner, ...identify(owner) };
  /** @template T @param {(current: Snapshot) => T} effect */
  function commit(effect) {
    return transact(binding, (_, current) => effect(current), 0);
  }
  return { commit, layout: binding.layout };
}

/** @param {{owner:Owner} & ReturnType<typeof identify>} binding
 * @param {((db:DatabaseSync, current:Snapshot) => unknown) | undefined} change @param {number} timeout */
function transact({ owner, repo, identity, confirm }, change, timeout) {
  const { root, epoch, issue, lane, checkout, execution } = owner;
  using db = open(root, !change, timeout);
  if (change) { db.exec('BEGIN IMMEDIATE'); }
  confirm();
  const row = db.prepare(`SELECT state,version,settled,ticket,job,workers,token,receipt,r.units,r.stage
    FROM v5_owners o LEFT JOIN v5_queue q USING(epoch)
    LEFT JOIN reservations r ON r.lane=q.ticket
    WHERE o.epoch=? AND o.repo=? AND o.issue=? AND o.lane=? AND o.checkout=? AND o.identity=? AND o.execution=?`)
    .get(epoch, repo, issue, lane, checkout, identity, execution);
  if (!row) { throw new TypeError('Stale or mismatched owner'); }
  if (row.receipt !== row.token) { throw new TypeError('Missing or mismatched owner receipt'); }
  const { state, version, ticket, token, workers, job, settled } = row;
  if (typeof state !== 'string' || typeof version !== 'number' || (settled !== 0 && settled !== 1) ||
      (ticket !== null && typeof ticket !== 'string') || (token !== null && typeof token !== 'string') ||
      (workers !== null && typeof workers !== 'string') || (job !== null && typeof job !== 'string')) {
    throw new TypeError('Invalid owner record');
  }
  /** @type {Snapshot} */
  const snapshot = { identity, state, version, ticket, token, settled: settled === 1,
    workers: workers ? JSON.parse(workers) : [], job: job ? JSON.parse(job) : null };
  if (ticket) {
    const group = snapshot.job;
    const names = group?.axes ?? [group?.stage];
    if (group?.issue !== issue || !Array.isArray(names) || names.length === 0 ||
        !Array.isArray(snapshot.workers) || names.length !== snapshot.workers.length ||
        new Set(names).size !== names.length || names.some((name, i) => !label(name) || snapshot.workers[i]?.worker !== name) ||
        (token && (row.units !== names.length || row.stage !== group.stage))) {
      throw new TypeError('Invalid worker inventory');
    }
  }
  if (!change) { return snapshot; }
  const result = change(db, snapshot);
  if (result instanceof Promise) { throw new TypeError('Ownership update must be synchronous'); }
  db.exec('COMMIT');
  return result;
}

/** @param {Owner} owner */
export const assertOwnership = owner => withOwnership(owner);

/** @param {Owner} owner @param {'paused'|'interrupted'} state */
function stop(owner, state) {
  return withOwnership(owner, (db, current) => {
    if (current.settled || current.state === 'interrupted') { return current; }
    if (!current.token) {
      db.prepare('DELETE FROM v5_queue WHERE epoch=?').run(owner.epoch);
    }
    const settled = state === 'interrupted' && !current.token;
    db.prepare('UPDATE v5_owners SET state=?, settled=?, version=version+1 WHERE epoch=?')
      .run(state, Number(settled), owner.epoch);
    return { state, settled, wakeOn: settled ? 'owner-release' : state === 'paused' ? 'resume' : 'worker-close' };
  });
}

/** @param {Owner} owner */
export const pauseOwnership = owner => stop(owner, 'paused');
/** @param {Owner} owner */
export const interruptOwnership = owner => stop(owner, 'interrupted');

/**
 * @typedef {{epoch:string, version:number, ready:boolean}|null} Readiness
 * @param {Owner} input
 * @param {(owner:Owner & {version:number})=>Readiness|Promise<Readiness>} observe
 */
export async function resumeOwnership(input, observe) {
  const owner = { ...input };
  const before = assertOwnership(owner);
  if (before.state !== 'paused' || before.settled) { throw new TypeError('Expected a paused owner'); }
  const sample = await observe({ ...owner, version: before.version });
  if (sample?.epoch !== owner.epoch || sample.version !== before.version || sample.ready !== true) {
    return { status: 'waiting', wakeOn: 'fresh-observation' };
  }
  return withOwnership(owner, (db, current) => {
    if (current.version !== before.version) { return { status: 'stale', wakeOn: 'fresh-observation' }; }
    db.prepare("UPDATE v5_owners SET state='active',version=version+1 WHERE epoch=?").run(owner.epoch);
    return { state: 'active', wakeOn: current.token ? 'worker-close' : 'dispatch' };
  });
}

/** @param {Owner} owner */
export function releaseOwnership(owner) {
  return withOwnership(owner, (db, current) => {
    if (!current.settled || current.token) { throw new TypeError('Execution has not settled'); }
    db.prepare('DELETE FROM v5_owners WHERE epoch=?').run(owner.epoch);
    return { status: 'released' };
  });
}
