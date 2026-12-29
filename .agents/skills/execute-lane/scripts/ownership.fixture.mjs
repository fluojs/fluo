import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const cli = join(import.meta.dirname, 'ownership.mjs');
export const closed = '--workers-closed';
export const digest = n => String(n).padStart(64, '0');
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();

export function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-claim-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  git(root, '-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'base');
  const repo = join(root, 'origin.git');
  git(root, 'init', '--bare', repo);
  git(root, 'remote', 'add', 'origin', repo);
  const work = name => {
    const cwd = join(root, '.worktrees', name);
    git(root, 'worktree', 'add', '-b', name, cwd, 'main');
    return cwd;
  };
  const run = (cwd, action, ...args) => JSON.parse(execFileSync(process.execPath,
    [cli, action, repo, '42', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' }));
  return { root, repo, work, run, token: randomUUID(), first: work('issue-42'), second: work('issue-42-fresh') };
}
