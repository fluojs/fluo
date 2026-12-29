import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const defaultTotalLimit = 10;
const defaultCauseLimit = 3;

// The original store has no extensions table. Even status on a stopped issue must
// work without migrating it or obtaining a new claim.
export function failureBudget(db, subject, failures = []) {
  const causes = new Map();
  for (const { cause } of failures) {
    const row = causes.get(cause) ?? { name: cause, failures: 0, limit: defaultCauseLimit };
    row.failures++;
    causes.set(cause, row);
  }
  let totalLimit = defaultTotalLimit;
  if (db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='failure_extensions'").get()) {
    for (const row of db.prepare('SELECT * FROM failure_extensions WHERE subject=?').all(subject)) {
      if (row.total_limit !== null) { totalLimit = Math.max(totalLimit, row.total_limit); }
      if (row.cause !== null) {
        const entry = causes.get(row.cause);
        entry.limit = Math.max(entry.limit, row.cause_limit);
      }
    }
  }
  return { totalLimit, defaultCauseLimit, causes: [...causes.values()] };
}

const increases = (limit, current) => Number.isSafeInteger(limit) && limit > current;

// The trusted lead records the user's decision outside the issue worktree.
// Compare the entire observed budget and consume its ID under the writer lock.
export function extendBudget(db, { primary, repository, issue, subject }, { id, budget }) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(id)) {
    throw new TypeError('Invalid approval ID');
  }
  const path = join(primary, '.omo/approvals', `failure-budget-${id}.json`);
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.nlink !== 1 || realpathSync(path) !== path) {
    throw new TypeError('Missing or redirected budget approval');
  }
  const approval = JSON.parse(readFileSync(path, 'utf8'));
  const { totalLimit, cause } = approval ?? {};
  const entry = budget.causes.find(row => row.name === cause?.name);
  if (!isDeepStrictEqual(approval, {
    repository, issue, approval_id: id, approved: true, before: budget, totalLimit,
    cause: cause === null ? null : { name: entry?.name, limit: cause?.limit },
  }) || (totalLimit === null && cause === null)
    || (totalLimit !== null && !increases(totalLimit, budget.totalLimit))
    || (cause !== null && (!entry || !increases(cause.limit, entry.limit)))) {
    throw new TypeError('Invalid or stale budget approval');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS failure_extensions (
    approval_id TEXT PRIMARY KEY, subject TEXT NOT NULL,
    total_limit INTEGER, cause TEXT, cause_limit INTEGER
  ) STRICT`);
  const result = db.prepare('INSERT INTO failure_extensions VALUES(?,?,?,?,?) ON CONFLICT(approval_id) DO NOTHING')
    .run(id, subject, totalLimit, cause?.name ?? null, cause?.limit ?? null);
  if (!result.changes) { throw new TypeError('Budget approval already applied'); }
}
