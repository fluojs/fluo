import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// This process must be able to take the writer while the lead is in Git.
const { root, path, replacement, dirty, query } = JSON.parse(process.argv[2]);
const entered = readFileSync(join(root, 'entered'), 'utf8').trim();
try {
  using db = new DatabaseSync(join(root, '.omo/dispatch-budget.sqlite'), { timeout: 0 });
  if (entered !== query) { throw new TypeError('Unexpected Git query'); }
  db.exec('BEGIN IMMEDIATE');
  if (replacement) { renameSync(replacement, path); }
  else if (dirty) { writeFileSync(path, 'wrong'); }
  else { renameSync(path, `${path}.held`); }
  db.exec('COMMIT');
  writeFileSync(join(root, 'peer.json'), JSON.stringify({ entered, pid: process.pid, path }));
} finally {
  writeFileSync(join(root, 'resume'), 'resume\n');
}
