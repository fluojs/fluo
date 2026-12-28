import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function requireThat(condition, reason) {
  if (!condition) { throw new Error(reason); }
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

export function repositoryKey(url) {
  if (isAbsolute(url)) { return `local:${directory(url)}`; }
  const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/iu.exec(url);
  requireThat(match && !match[1].split('/').some(part => part === '.' || part === '..'), 'Invalid GitHub origin');
  return match[1].toLowerCase();
}

const entryAt = path => lstatSync(path, { throwIfNoEntry: false });

// Historical data is a conflict signal only. Never revive workers or use old grants.
function checkLegacy(root, primary, issue) {
  requireThat(!git(root, 'for-each-ref', `refs/fluo/issue-ownership/${issue}`), 'Legacy ownership ref');
  for (const base of new Set([root, primary])) {
    const state = join(base, '.omo');
    for (const name of ['lanes', 'lanes-v4']) {
      const path = join(state, name);
      if (!entryAt(path)) { continue; }
      for (const file of readdirSync(path).filter(item => item.endsWith('.json'))) {
        const lane = JSON.parse(readFileSync(join(path, file), 'utf8'));
        requireThat(lane.version === 2 || (lane.issues && !Array.isArray(lane.issues) &&
          typeof lane.issues === 'object' && !Object.hasOwn(lane.issues, issue)), 'Legacy issue requires manual reconciliation');
      }
    }
    const file = join(state, 'dispatch-budget.sqlite');
    if (entryAt(file)) {
      using db = new DatabaseSync(file, { readOnly: true });
      for (const table of ['reservations', 'v5_owners']) {
        if (db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table)) {
          requireThat(!db.prepare(`SELECT 1 FROM ${table} WHERE issue=?`).get(issue), 'Legacy worker ownership');
        }
      }
    }
  }
}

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

function ownership(root, repository, issue, action, token, ...args) {
  requireThat(Number.isSafeInteger(issue) && issue > 0, 'Invalid issue');
  requireThat(realpathSync(root) === git(root, 'rev-parse', '--show-toplevel'), 'Expected worktree root');
  const repo = repositoryKey(/^[\w.-]+\/[\w.-]+$/u.test(repository) ? `https://github.com/${repository}` : repository);
  for (const options of [[], ['--push']]) {
    requireThat(repositoryKey(git(root, 'remote', 'get-url', '--all', ...options, 'origin')) === repo, 'Origin mismatch');
  }
  const primary = dirname(realpathSync(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  checkLegacy(root, primary, issue);
  const checkout = directory(root);
  const branch = git(root, 'branch', '--show-current');
  const key = `${repo}#${issue}`;
  const readOnly = action === 'guard' || action === 'status';
  if (action !== 'status') {
    requireThat(typeof token === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(token),
      'Expected fresh attempt UUID');
  }
  if (action === 'claim' || action === 'release') {
    requireThat(args.shift() === '--workers-closed', 'Confirm ownership and worker closure first');
  }
  if (action === 'claim') {
    requireThat(branch, 'Expected assigned branch');
    requireThat(!git(root, 'status', '--porcelain', '--untracked-files=all'), 'Preserve dirty worktree');
    requireThat(!args.length || (args.length === 1 && args[0] === '--remote-checked'), 'Unexpected arguments');
  }
  const file = storage(primary, action === 'claim');
  if (!file && action === 'status' && token === undefined) {
    return { owned: false, attempts: 0, pushAttempted: false, failures: 0, pending: null, exhausted: false };
  }
  requireThat(file, 'Missing ownership store');
  using db = new DatabaseSync(file, { readOnly, timeout: 5000 });
  db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
  if (action === 'claim') {
    db.exec(`CREATE TABLE IF NOT EXISTS attempts (
      token TEXT PRIMARY KEY, subject TEXT NOT NULL, checkout TEXT NOT NULL, branch TEXT NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0, push_head TEXT
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS writer ON attempts(subject) WHERE closed=0;
    CREATE UNIQUE INDEX IF NOT EXISTS workspace ON attempts(checkout) WHERE closed=0;
    CREATE TABLE IF NOT EXISTS failures (
      subject TEXT NOT NULL, cause TEXT NOT NULL, evidence TEXT NOT NULL, send_token TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS retries (
      failure INTEGER NOT NULL, token TEXT NOT NULL, evidence TEXT NOT NULL, PRIMARY KEY(failure,token)
    ) STRICT;`);
  }
  const history = db.prepare('SELECT * FROM attempts WHERE subject=? ORDER BY rowid').all(key);
  const owner = history.find(attempt => !attempt.closed);
  const sends = history.filter(attempt => attempt.push_head !== null);
  const send = sends.at(-1);
  let pushAttempted = Boolean(send);
  const failures = db.prepare('SELECT rowid,* FROM failures WHERE subject=? ORDER BY rowid').all(key);
  const last = failures.at(-1);
  const exhausted = failures.length >= 5 || failures.some(f => failures.filter(g => f.cause === g.cause).length >= 3);
  const pending = last && (!owner || !db.prepare('SELECT 1 FROM retries WHERE failure=? AND token=?').get(last.rowid, owner.token));
  if (action === 'status') {
    requireThat(token === undefined, 'Unexpected status arguments');
    return { owned: !!owner, attempts: history.length, pushAttempted, failures: failures.length,
      pending: pending ? last.cause : null, exhausted };
  }
  if (action !== 'claim') {
    requireThat(owner?.token === token && owner.checkout === checkout, 'Not current owner');
    requireThat(action === 'release' || owner.branch === branch, 'Owner branch changed');
  }
  // A confirmed non-send applies to exactly one closed attempt, not every
  // future attempt on this issue. Recording the next intent consumes it.
  const retryPush = sends.length === 1 && last?.cause === 'push-not-sent' && !pending && send.closed === 1
    && last.send_token === send.token && send.branch === branch && send.push_head === git(root, 'rev-parse', 'HEAD');
  if (action === 'fail' || action === 'retry') {
    const [cause, digest] = args.splice(0, 2);
    requireThat(cause && /^[a-z][a-z0-9.-]{0,95}$/u.test(cause) && /^[0-9a-f]{64}$/u.test(digest), 'Expected cause and evidence digest');
    if (action === 'fail') {
      requireThat(!pending && !exhausted, 'Unresolved failure or exhausted budget');
      db.prepare('INSERT INTO failures(subject,cause,evidence,send_token) VALUES(?,?,?,?)')
        .run(key, cause, digest, send?.token ?? null);
    } else {
      requireThat(!exhausted && pending && last.cause === cause && !failures.some(f => f.evidence === digest) &&
        !db.prepare('SELECT 1 FROM retries JOIN attempts USING(token) WHERE subject=? AND evidence=?').get(key, digest),
      'New evidence and available budget required');
      db.prepare('INSERT INTO retries VALUES(?,?,?)').run(last.rowid, token, digest);
    }
  } else if (action === 'release') {
    db.prepare('UPDATE attempts SET closed=1 WHERE token=?').run(token);
  } else if (action === 'claim') {
    requireThat(!owner && !exhausted, 'Already owned or exhausted budget');
    if (args[0] === '--remote-checked') {
      args.shift();
      pushAttempted = true;
    } else {
      requireThat(!pushAttempted, 'Inspect actual ref, PR and merge first');
      requireThat(!history.some(prior => prior.checkout === checkout || prior.branch === branch),
        'Preserve previous checkout; use a new worktree and branch');
    }
    db.prepare('INSERT INTO attempts(token,subject,checkout,branch,push_head) VALUES(?,?,?,?,?)')
      .run(token, key, checkout, branch, pushAttempted && !send ? 'unknown' : null);
  } else {
    requireThat(!pending && !exhausted, 'Failure requires new evidence or budget exhausted');
    if (action === 'push-intent') {
      requireThat(!pushAttempted || retryPush, 'Push already attempted; reconcile remote');
      db.prepare('UPDATE attempts SET push_head=? WHERE token=?').run(git(root, 'rev-parse', 'HEAD'), token);
    } else {
      requireThat(action === 'guard', 'Unknown operation');
    }
  }
  requireThat(!args.length, 'Unexpected arguments');
  db.exec('COMMIT');
  return { pushAttempted: pushAttempted || action === 'push-intent', attempts: history.length + Number(action === 'claim'),
    ...(action === 'guard' && retryPush && { retryPush: true }) };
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
