import { execFileSync } from 'node:child_process';

export function gitBytes(cwd, ...args) {
  return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
    cwd, stdio: 'pipe', timeout: 30000, maxBuffer: 16 * 1024 * 1024,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  });
}

export const git = (cwd, ...args) => gitBytes(cwd, ...args).toString('utf8').replace(/\n$/u, '');

// Resolve once, on the first source path. A missing base is not a new file:
// propagate Git errors so the selector requires the full suite.
export function baseSource(cwd, base = 'refs/remotes/origin/main') {
  let mergeBase;
  return path => {
    mergeBase ??= git(cwd, 'merge-base', base, 'HEAD');
    return git(cwd, 'ls-tree', '-z', mergeBase, '--', `:(literal)${path}`)
      ? git(cwd, 'cat-file', 'blob', `${mergeBase}:${path}`) : '';
  };
}
