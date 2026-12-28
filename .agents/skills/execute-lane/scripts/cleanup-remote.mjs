import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const originIdentity = url => {
  const github = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9_.-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu.exec(url);
  return github ? `github.com/${github[1].toLowerCase()}` : url;
};

function requireMatch(condition, message) {
  if (!condition) throw new Error(`remote cleanup: ${message}`);
}

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], {
  encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
}).trimEnd();

// Git treats a non-executable hook as absent. Verify the path Git resolves,
// not just the file we intended to install.
function checkedPush(root, hooks, source, ref, head) {
  const config = ['-c', `core.hooksPath=${hooks}`];
  const path = git(root, ...config, 'rev-parse', '--git-path', 'hooks/pre-push');
  requireMatch(path === join(hooks, 'pre-push') && realpathSync(path) === path && lstatSync(path).isFile()
    && readFileSync(path, 'utf8') === source, 'unexpected pre-push hook');
  accessSync(path, constants.X_OK);
  git(root, ...config, 'push', '--atomic', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
    `--force-with-lease=${ref}:${head}`, '--', 'origin', `:${ref}`);
}

export function cleanupRemote(root, { issue, obs, decision }, { repository, pr, ref, head }) {
  requireMatch(Number.isSafeInteger(issue) && issue > 0 && obs.issue === issue && obs.observationFailures.length === 0
    && decision.action === 'cleanup' && decision.pr === pr && Number.isSafeInteger(pr) && pr > 0
    && obs.pr?.state === 'MERGED' && obs.pr.number === pr, 'no matching merged PR cleanup');
  requireMatch(/^[0-9a-f]{40}$/u.test(head) && obs.pr.headSha === head && obs.headSha === head
    && ref === `refs/heads/${obs.branch}` && new RegExp(`^(?:isolated/)?issue-${issue}(?:-[a-zA-Z0-9._-]+)?$`, 'u').test(obs.branch)
    && git(root, 'rev-parse', '--verify', ref) === head, 'unapproved branch or head');
  requireMatch(!obs.effectiveRepository || obs.effectiveRepository.toLowerCase() === repository, 'plan repository mismatch');
  for (const direction of [[], ['--push']]) {
    const url = git(root, 'remote', 'get-url', ...direction, '--all', 'origin');
    requireMatch(!url.includes('\n') && originIdentity(url) === repository, 'repository mismatch');
  }
  const observe = () => git(root, 'ls-remote', '--refs', 'origin', ref);
  if (observe() === '') return { ref, head, status: 'already-absent' };
  const hooks = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-cleanup-')));
  try {
    const source = `#!/bin/sh
IFS=' ' read -r src new dst old || exit 1
[ "$src" = '(delete)' ] && [ "$new" = '${'0'.repeat(40)}' ] &&
[ "$dst" = '${ref}' ] && [ "$old" = '${head}' ] || exit 1
if IFS= read -r extra; then exit 1; fi
`;
    writeFileSync(join(hooks, 'pre-push'), source, { mode: 0o700, flag: 'wx' });
    requireMatch(observe() === `${head}\t${ref}`, 'remote head changed');
    checkedPush(root, hooks, source, ref, head);
    requireMatch(observe() === '', 'removal not confirmed');
    return { ref, head, status: 'deleted' };
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
}
