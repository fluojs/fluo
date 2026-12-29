import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { reviewerTargets, stageTargets } from './dispatch-targets.mjs';
import { extendBudget, failureBudget } from './failure-budget.mjs';

const requestLocal = Symbol('request local verification');
const inspect = Symbol('retain review floor');

export const issueBranch = (issue, branch) => typeof branch === 'string'
  && new RegExp(`^issue-${issue}(?:-[a-zA-Z0-9._-]+)?$`, 'u').test(branch);

function requireThat(condition, reason) {
  if (!condition) { throw new Error(reason); }
}

export function checkReviewFloor(floor, selection) {
  requireThat(!floor || (floor.axes.every(axis => selection.axes.includes(axis))
    && (!floor.node || selection.node)), 'stale review floor');
}

function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
    env: { ...env, GIT_NO_LAZY_FETCH: '1' }, stdio: 'pipe', encoding: 'utf8', timeout: 10000,
  }).replace(/\n$/u, '');
}

function directory(path) {
  const entry = statSync(path, { bigint: true });
  requireThat(entry.isDirectory(), 'Not a directory');
  return `${entry.dev}:${entry.ino}`;
}

function repositoryKey(url) {
  if (isAbsolute(url)) { return `local:${directory(url)}`; }
  const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/iu.exec(url);
  requireThat(match && !match[1].split('/').some(part => part === '.' || part === '..'), 'Invalid GitHub origin');
  return match[1].toLowerCase();
}

function assertOrigin(root, repo) {
  for (const options of [[], ['--push']]) {
    requireThat(repositoryKey(git(root, 'remote', 'get-url', '--all', ...options, 'origin')) === repo,
      `Origin mismatch: check the ${options.length ? 'push' : 'fetch'} URL for origin`);
  }
}

// Registration and intake must see the same store, not a linked worktree's .omo.
export function assertPrimaryRepository(root, repository) {
  const identity = git(root, 'rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir');
  requireThat(identity === `${root}\n${join(root, '.git')}`, 'Expected primary checkout');
  requireThat(typeof repository === 'string' && /^[\w-]+\/[\w.-]+$/u.test(repository), 'Expected owner/repo');
  assertOrigin(root, repositoryKey(`https://github.com/${repository}`));
}

const entryAt = path => lstatSync(path, { throwIfNoEntry: false });

function storage(primary, create) {
  const path = join(primary, '.omo');
  if (create) { mkdirSync(path, { recursive: true, mode: 0o700 }); }
  if (!entryAt(path)) { return null; }
  const dir = lstatSync(path);
  requireThat(dir.isDirectory() && dir.uid === process.getuid(), 'Unsafe ownership directory');
  const file = join(path, 'issue-ownership.sqlite');
  const entry = entryAt(file);
  if (!entry && !create) { return null; }
  requireThat(!entry || (entry.isFile() && entry.nlink === 1 && entry.uid === dir.uid), 'Unavailable ownership store');
  return file;
}

// A reservation covers one whole OMO group, not a worker lifecycle or permission.
function reserve(db, key, checkout, [stage, ...axes], { agents, node, retryAfterMs }) {
  const model = stage !== 'node';
  if (stage === 'review') {
    requireThat(axes.length && new Set(axes).size === axes.length &&
      axes.every(axis => Object.hasOwn(reviewerTargets, axis)), 'Expected complete review axes');
  } else {
    requireThat((!model || Object.hasOwn(stageTargets, stage)) && !axes.length, 'Unknown stage');
  }
  const units = axes.length || 1;
  requireThat(!db.prepare('SELECT 1 FROM slots WHERE subject=? AND model=?').get(key, Number(model)), 'Already reserved');
  requireThat(!model || !retryAfterMs, 'Shared model cooldown');
  requireThat(model ? agents + units <= 5 : !node, 'Insufficient shared capacity');
  const reservation = randomUUID();
  db.prepare('INSERT INTO slots VALUES(?,?,?,?,?,?)').run(reservation, key, checkout, Number(model), units, stage);
  return { reservation, units };
}

function recordFailure(db, key, args, sendToken, stage) {
  const [cause, digest] = args.splice(0, 2);
  requireThat(cause && /^[a-z][a-z0-9.-]{0,95}$/u.test(cause) && /^[0-9a-f]{64}$/u.test(digest), 'Expected cause and evidence digest');
  db.prepare('INSERT INTO failures(subject,cause,evidence,send_token,stage) VALUES(?,?,?,?,?)')
    .run(key, cause, digest, sendToken, stage);
}

function startRetry(db, last, failures, retries, id, [cause, digest], now) {
  requireThat(last.cause === cause && /^[0-9a-f]{64}$/u.test(digest)
    && ![...failures, ...retries].some(entry => entry.evidence === digest), 'New evidence and available budget required');
  db.prepare('INSERT INTO retries(failure,token,evidence,started) VALUES(?,?,?,?)').run(last.rowid, id, digest, now);
}

function updateSlots(db, key, checkout, action, id, args, now) {
  const slot = db.prepare('SELECT * FROM slots WHERE id=? AND subject=? AND checkout=?').get(id, key, checkout);
  requireThat(slot, 'Unknown reservation');
  if (action === 'finish') {
    requireThat(args.shift() === '--workers-closed', 'Confirm worker closure first');
    if (slot.stage === 'preflight') {
      const outcome = args.shift();
      requireThat(['--completed', '--failed', '--stopped'].includes(outcome), 'Expected preflight outcome');
      if (outcome === '--failed') { recordFailure(db, key, args, null, 'preflight'); }
      db.prepare('UPDATE retries SET finished=?, stopped=? WHERE token=? AND finished IS NULL')
        .run(now, Number(outcome === '--stopped'), id);
    }
    db.prepare('DELETE FROM slots WHERE id=?').run(id);
  }
  if (action === 'cooldown' || args.length) {
    const delay = Number(args.shift() ?? 60000);
    requireThat(slot.model && Number.isSafeInteger(delay) && delay > 0 && Number.isSafeInteger(now + delay),
      'Expected model backoff in milliseconds');
    db.prepare('UPDATE cooldown SET until_ms=MAX(until_ms,?)').run(now + delay);
  }
  requireThat(!args.length, 'Unexpected arguments');
}

function ownership(root, repository, issue, action, token, ...args) {
  requireThat(Number.isSafeInteger(issue) && issue > 0, 'Invalid issue');
  requireThat(realpathSync(root) === git(root, 'rev-parse', '--show-toplevel'), 'Expected worktree root');
  const repo = repositoryKey(/^[\w.-]+\/[\w.-]+$/u.test(repository) ? `https://github.com/${repository}` : repository);
  assertOrigin(root, repo);
  const common = realpathSync(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  const primary = dirname(common);
  requireThat(!git(root, 'for-each-ref', `refs/fluo/issue-ownership/${issue}`), 'Unresolved ownership ref');
  const checkout = directory(root);
  const branch = git(root, 'branch', '--show-current');
  const key = `${repo}#${issue}`;
  const readOnly = action === 'guard' || action === 'status';
  const preflight = action === 'reserve' && args[0] === 'preflight';
  if (preflight) { requireThat(token === '-', 'Reserve preflight without a writer'); }
  const unowned = preflight || (action === 'reserve' && token === '-' && args[0] === 'retro');
  if (action === 'claim' || (action === 'reserve' && !unowned)) {
    const path = realpathSync(root);
    requireThat(issueBranch(issue, branch) && path === join(primary, '.worktrees', branch)
      && common === join(primary, '.git')
      && dirname(realpathSync(git(root, 'rev-parse', '--absolute-git-dir'))) === join(common, 'worktrees')
      && git(root, 'worktree', 'list', '--porcelain', '-z').split('\0').includes(`worktree ${path}`),
    'Expected the assigned linked issue worktree');
  }
  if (action !== 'status' && !unowned && !(action === 'extend' && token === '-')) {
    requireThat(typeof token === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(token),
      'Expected fresh attempt UUID');
  }
  if (action === 'claim' || action === 'release' || action === 'recovered' || action === 'extend') {
    requireThat(args.shift() === '--workers-closed', 'Confirm ownership and worker closure first');
  }
  const requireLocal = action === 'claim' && args.at(-1) === '--require-local';
  if (requireLocal) { args.pop(); }
  if (action === 'claim') {
    requireThat(!git(root, 'status', '--porcelain', '--untracked-files=all'), 'Preserve dirty worktree');
    requireThat(!args.length || (args.length === 1 && args[0] === '--remote-checked'), 'Unexpected arguments');
  }
  const initialize = action === 'claim' || unowned;
  const file = storage(primary, initialize);
  if (!file && action === 'status' && token === undefined) {
    return { owned: false, attempts: 0, pushAttempted: false, failures: 0, pending: null, exhausted: false,
      budget: failureBudget(), agents: 0, node: 0, retryAfterMs: 0, retryMs: 0, reservations: [], localRequired: false };
  }
  requireThat(file, 'Missing ownership store');
  using db = new DatabaseSync(file, { readOnly, timeout: 5000 });
  db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
  if (initialize) {
    db.exec(`CREATE TABLE IF NOT EXISTS attempts (
      token TEXT PRIMARY KEY, subject TEXT NOT NULL, checkout TEXT NOT NULL, branch TEXT NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0, push_head TEXT, local_request TEXT, review_floor TEXT
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS writer ON attempts(subject) WHERE closed=0;
    CREATE UNIQUE INDEX IF NOT EXISTS workspace ON attempts(checkout) WHERE closed=0;
    CREATE TABLE IF NOT EXISTS failures (
      subject TEXT NOT NULL, cause TEXT NOT NULL, evidence TEXT NOT NULL, send_token TEXT, stage TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS retries (
      failure INTEGER NOT NULL, token TEXT NOT NULL, evidence TEXT NOT NULL,
      started INTEGER NOT NULL, finished INTEGER CHECK(finished >= started),
      stopped INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(failure,token)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS slots (
      id TEXT PRIMARY KEY, subject TEXT NOT NULL, checkout TEXT NOT NULL, model INTEGER NOT NULL,
      units INTEGER NOT NULL, stage TEXT NOT NULL, UNIQUE(subject,model)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO cooldown VALUES (1,0);`);
  }
  const now = Date.now();
  if (action === 'finish' || action === 'cooldown') {
    updateSlots(db, key, checkout, action, token, args, now);
    db.exec('COMMIT');
    return {};
  }
  const slots = db.prepare('SELECT * FROM slots').all();
  const reservations = slots.filter(s => s.subject === key).map(s => s.id);
  const capacity = { agents: slots.reduce((n, s) => n + s.model * s.units, 0),
    node: slots.filter(s => !s.model).length,
    retryAfterMs: Math.max(0, db.prepare('SELECT until_ms FROM cooldown').get().until_ms - now) };
  const history = db.prepare('SELECT * FROM attempts WHERE subject=? ORDER BY rowid').all(key);
  const owner = history.find(attempt => !attempt.closed);
  const localRequired = history.some(attempt => attempt.local_request !== null);
  const sends = history.filter(attempt => attempt.push_head !== null);
  const send = sends.at(-1);
  let pushAttempted = Boolean(send);
  const failures = db.prepare('SELECT rowid,* FROM failures WHERE subject=? ORDER BY rowid').all(key);
  // A retry belongs to the issue through its failure, even before there is a writer.
  const retries = db.prepare('SELECT r.* FROM retries r JOIN failures f ON f.rowid=r.failure WHERE f.subject=?').all(key);
  const active = retries.find(r => r.finished === null);
  requireThat(!active || now >= active.started, 'Retry clock moved backwards');
  const budget = failureBudget(db, key, failures);
  const exhausted = failures.length >= budget.totalLimit || budget.causes.some(row => row.failures >= row.limit);
  if (action === 'extend') {
    requireThat(realpathSync(root) === primary, 'Expected primary checkout');
    requireThat(token === (owner?.token ?? '-'), 'Not current owner');
    requireThat(!reservations.length && !active, 'Outstanding reservation or retry');
    requireThat(exhausted && args.length === 1, 'Expected one approval for an exhausted issue');
    extendBudget(db, { primary, repository, issue, subject: key }, { id: args[0], budget });
    db.exec('COMMIT');
    return { approval_id: args[0] };
  }
  // A read-only investigation neither consumes nor replaces the writer's correction.
  const investigation = failures.findLast(f => f.stage === 'preflight');
  const gap = investigation && !retries.some(r => r.failure === investigation.rowid && r.finished !== null && !r.stopped);
  const last = gap ? investigation : failures.findLast(f => f.stage === 'writer');
  const pending = gap || (last && !retries.some(r => r.failure === last.rowid && r.token === owner?.token));
  const floor = owner?.review_floor && JSON.parse(owner.review_floor);
  if (action === 'status') {
    requireThat(token === undefined, 'Unexpected status arguments');
    const retryMs = retries.reduce((ms, r) => ms + (r.finished ?? now) - r.started, 0);
    return { owned: !!owner, attempts: history.length, pushAttempted, failures: failures.length,
      pending: pending ? last.cause : null, exhausted, budget, ...capacity, reservations, retryMs, localRequired };
  }
  if (unowned) {
    requireThat(!owner && realpathSync(root) === primary, 'Expected unowned issue at primary checkout');
  } else if (action !== 'claim') {
    requireThat(owner?.token === token && owner.checkout === checkout, 'Not current owner');
    requireThat(action === 'release' || owner.branch === branch, 'Owner branch changed');
  }
  if (action === 'reserve') {
    const retryGap = preflight && gap;
    requireThat((unowned && args[0] === 'retro') || ((!pending || preflight) && !exhausted), 'Unresolved failure or exhausted budget');
    if (floor && args[0] === 'review') {
      requireThat(floor.axes.every(axis => args.includes(axis)), 'stale review floor');
    }
    const proof = retryGap ? args.splice(1, 2) : [];
    const result = reserve(db, key, checkout, args, capacity);
    if (retryGap) {
      startRetry(db, last, failures, retries, result.reservation, proof, now);
    }
    db.exec('COMMIT');
    return result;
  }
  requireThat(!reservations.length, 'Outstanding reservation');
  if (active && ['fail', 'release', 'recovered'].includes(action)) {
    db.prepare('UPDATE retries SET finished=? WHERE token=? AND finished IS NULL').run(now, token);
  }
  // A confirmed non-send applies to exactly one closed attempt, not every
  // future attempt on this issue. Recording the next intent consumes it.
  const retryPush = sends.length === 1 && last?.cause === 'push-not-sent' && !pending && send.closed === 1
    && last.send_token === send.token && send.branch === branch && send.push_head === git(root, 'rev-parse', 'HEAD');
  if (action === 'fail') {
    requireThat(!pending && !exhausted, 'Unresolved failure or exhausted budget');
    recordFailure(db, key, args, send?.token ?? null, 'writer');
  } else if (action === 'retry') {
    requireThat(!exhausted && pending && !gap, 'New evidence and available budget required');
    startRetry(db, last, failures, retries, token, args.splice(0, 2), now);
  } else if (action === 'recovered') {
    requireThat(active && !exhausted, 'No active retry or exhausted budget');
  } else if (action === 'release') {
    db.prepare('UPDATE attempts SET closed=1 WHERE token=?').run(token);
  } else if (action === 'claim') {
    requireThat(!owner && !exhausted, 'Already owned or exhausted budget');
    requireThat(!gap, 'Unresolved preflight failure');
    if (args[0] === '--remote-checked') {
      args.shift();
      pushAttempted = true;
    } else {
      requireThat(!pushAttempted, 'Inspect actual ref, PR and merge first');
      requireThat(!history.some(prior => prior.checkout === checkout || prior.branch === branch),
        'Preserve previous checkout; use a new worktree and branch');
    }
    db.prepare('INSERT INTO attempts(token,subject,checkout,branch,push_head,local_request) VALUES(?,?,?,?,?,?)')
      .run(token, key, checkout, branch, pushAttempted && !send ? 'unknown' : null, requireLocal ? 'required' : null);
  } else {
    requireThat(!pending && !exhausted, 'Failure requires new evidence or budget exhausted');
    if (action === inspect) {
      const selection = args.shift();
      checkReviewFloor(floor, selection);
      db.prepare('UPDATE attempts SET review_floor=? WHERE token=?').run(JSON.stringify(selection), token);
    } else if (action === requestLocal) {
      db.prepare('UPDATE attempts SET local_request=? WHERE token=?').run(args.shift(), token);
    } else if (action === 'push-intent') {
      requireThat(!pushAttempted || retryPush, 'Push already attempted; reconcile remote');
      db.prepare('UPDATE attempts SET push_head=? WHERE token=?').run(git(root, 'rev-parse', 'HEAD'), token);
    } else {
      requireThat(action === 'guard', 'Unknown operation');
    }
  }
  requireThat(!args.length, 'Unexpected arguments');
  db.exec('COMMIT');
  return { pushAttempted: pushAttempted || action === 'push-intent', attempts: history.length + Number(action === 'claim'),
    ...(action === 'guard' && floor && { floor }),
    ...(action === 'guard' && localRequired && { localRequest: owner.local_request ?? 'required' }),
    ...(action === 'guard' && retryPush && { retryPush: true }) };
}

export function recordReviewFloor(root, repository, issue, token, selection) {
  ownership(root, repository, issue, inspect, token, selection);
}

// Only a requirement survives reassignment. Never store a passing result.
export function recordLocalRequest(root, repository, issue, token, digest) {
  requireThat(typeof digest === 'string' && /^[0-9a-f]{64}$/u.test(digest), 'Invalid local request digest');
  ownership(root, repository, issue, requestLocal, token, digest);
}

export function assertOwner(root, repository, issue, token) {
  return ownership(root, repository, issue, 'guard', token);
}

if (import.meta.main) {
  try {
    const [action, repository, issue, ...args] = process.argv.slice(2);
    requireThat(/^[1-9]\d*$/u.test(issue), 'Invalid issue number');
    process.stdout.write(`${JSON.stringify(ownership(process.cwd(), repository, Number(issue), action, ...args))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
