import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export class IssueOwnershipError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IssueOwnershipError';
    this.code = code;
  }
}

export const fail = (code, message) => { throw new IssueOwnershipError(code, message); };
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isOid = value => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value) && /[1-9a-f]/u.test(value);
export const isDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
export const refFor = issue => {
  if (!Number.isSafeInteger(issue) || issue < 1) { fail('invalid-input', 'issue must be a positive integer'); }
  return `refs/fluo/issue-ownership/${issue}`;
};

const gitEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', LC_ALL: 'C',
  GIT_AUTHOR_NAME: 'Fluo issue ownership', GIT_AUTHOR_EMAIL: 'issue-ownership@fluo.invalid',
  GIT_COMMITTER_NAME: 'Fluo issue ownership', GIT_COMMITTER_EMAIL: 'issue-ownership@fluo.invalid',
});

export function git(root, args, { input, allow = [0], code = 'git-unavailable' } = {}) {
  const result = spawnSync('git', [
    '--no-replace-objects', '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always',
    '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always',
    '-c', 'http.followRedirects=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args,
  ], {
    input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], encoding: 'utf8',
    env: gitEnv(), timeout: 30_000, maxBuffer: 1024 * 1024,
  });
  if (result.error || !allow.includes(result.status)) { fail(code, `Git ${args[0]} did not complete successfully`); }
  return result;
}

const directUrl = value => /^(?:https:\/\/|ssh:\/\/(?:[a-zA-Z0-9._-]+@)?)[a-zA-Z0-9][a-zA-Z0-9.-]*(?::[0-9]+)?\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+$/u.test(value) &&
  !value.split('/').some(segment => segment === '..' || segment === '.');

function verifyAuthority(authority) {
  if (typeof authority !== 'string' || !authority || /[\x00-\x1f\x7f]/u.test(authority)) {
    fail('invalid-authority', 'provide one explicit absolute bare path or HTTPS/SSH authority URL');
  }
  if (isAbsolute(authority)) {
    let canonical;
    try { canonical = realpathSync(authority); } catch { fail('authority-unavailable', 'authority path is unavailable'); }
    if (authority !== canonical || git(authority, ['rev-parse', '--is-bare-repository'], { code: 'authority-unavailable' }).stdout.trim() !== 'true') {
      fail('invalid-authority', 'local authority must be a canonical bare Git repository path');
    }
  } else if (!directUrl(authority)) {
    fail('invalid-authority', 'authority must be a literal HTTPS/SSH URL without credentials, query, or fragment');
  }
  return authority;
}

// GitHub's standard clone URL spellings refer to the same repository. Do
// not infer equivalence for arbitrary server URLs, ports, or aliases.
export const originIdentity = url => {
  const github = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9_.-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu.exec(url);
  return github ? `github.com/${github[1].toLowerCase()}` : url;
};

export function repositoryIdentity(repository) {
  if (typeof repository !== 'string' || !repository || /[\x00-\x1f\x7f]/u.test(repository)) {
    fail('invalid-repository', 'expected repository must be an explicit URL or absolute Git path');
  }
  const identity = originIdentity(repository);
  if (identity !== repository || directUrl(repository) || isAbsolute(repository) && resolve(repository) === repository) {
    return identity;
  }
  fail('invalid-repository', 'expected repository must be an explicit URL or absolute Git path');
}

const observeTip = (scratch, authority, ref) => {
  if (isAbsolute(authority) && git(authority, ['symbolic-ref', '--quiet', ref],
    { allow: [0, 1], code: 'authority-unavailable' }).status === 0) {
    fail('invalid-authority-response', 'authority ref must not be symbolic');
  }
  const result = git(scratch, ['ls-remote', '--exit-code', '--refs', '--', authority, ref],
    { allow: [0, 2], code: 'authority-unavailable' });
  if (result.status === 2 && result.stdout === '') { return null; }
  const match = /^([0-9a-f]+)\t([^\n]+)\n$/u.exec(result.stdout);
  if (result.status !== 0 || !isOid(match?.[1]) || match?.[2] !== ref) {
    fail('invalid-authority-response', 'authority did not advertise exactly the requested ref');
  }
  return match[1];
};

function history(scratch, tip, emptyTree, authorityId, issue) {
  const limit = 256;
  const commits = git(scratch, ['rev-list', '--reverse', `--max-count=${limit + 1}`, tip, '--'],
    { code: 'invalid-history' }).stdout.trimEnd().split('\n');
  if (commits.length > limit) { fail('invalid-history', 'ownership history exceeds the supported bound'); }
  let owner = null;
  let parent = null;
  for (const commit of commits) {
    const object = git(scratch, ['cat-file', 'commit', commit], { code: 'invalid-history' }).stdout;
    const separator = object.indexOf('\n\n');
    const headers = object.slice(0, separator).split('\n');
    const parents = headers.filter(line => line.startsWith('parent '));
    const trees = headers.filter(line => line.startsWith('tree '));
    const body = object.slice(separator + 2);
    let event;
    try { event = JSON.parse(body); } catch { fail('invalid-history', 'ownership event is not JSON'); }
    if (separator < 0 || trees.length !== 1 || trees[0] !== `tree ${emptyTree}` ||
        (parent === null ? parents.length !== 0 : parents.length !== 1 || parents[0] !== `parent ${parent}`) ||
        event?.version !== 1 || event.authorityId !== authorityId || event.issue !== issue || event.previous !== parent ||
        !isDigest(event.subject) || !isDigest(event.candidateId) || !isDigest(event.comparison) ||
        typeof event.nonce !== 'string' || !/^[0-9a-f]{32}$/u.test(event.nonce) ||
        `${JSON.stringify(event)}\n` !== body ||
        Object.keys(event).sort().join(',') !== 'authorityId,candidateId,comparison,issue,kind,nonce,previous,subject,version') {
      fail('invalid-history', 'ownership event or its parent/tree binding is invalid');
    }
    if (event.kind === 'acquire' && owner === null) {
      owner = event;
    } else if (event.kind === 'release' && owner?.subject === event.subject &&
        owner.candidateId === event.candidateId && owner.comparison === event.comparison) {
      owner = null;
    } else {
      fail('invalid-history', 'ownership history contains an invalid acquire/release transition');
    }
    parent = commit;
  }
  return owner;
}

export function withJournal({ authority, issue, repository = authority }, operation) {
  const ref = refFor(issue);
  const repositoryId = repositoryIdentity(repository);
  verifyAuthority(authority);
  const authorityId = digest([authority, repositoryId]);
  const scratch = mkdtempSync(join(tmpdir(), 'fluo-issue-ownership-'));
  try {
    git(scratch, ['init', '--bare', '--template=', '--object-format=sha1', '.']);
    const tip = observeTip(scratch, authority, ref);
    if (tip && tip.length !== 40) { fail('invalid-authority-response', 'ownership authority must use SHA-1 Git object IDs'); }
    const emptyTree = git(scratch, ['mktree'], { input: '' }).stdout.trim();
    let owner = null;
    if (tip) {
      git(scratch, ['fetch', '--no-tags', '--no-recurse-submodules', '--', authority, ref], { code: 'authority-unavailable' });
      if (git(scratch, ['rev-parse', '--verify', 'FETCH_HEAD']).stdout.trim() !== tip) {
        fail('authority-changed', 'authority changed while fetching ownership history');
      }
      owner = history(scratch, tip, emptyTree, authorityId, issue);
      if (observeTip(scratch, authority, ref) !== tip) { fail('authority-changed', 'authority changed during validation'); }
    }
    const append = (kind, { subject, candidateId, comparison }) => {
      if (observeTip(scratch, authority, ref) !== tip) {
        fail('authority-changed', 'authority changed before publishing ownership event');
      }
      const event = { version: 1, authorityId, issue, previous: tip, kind, subject, candidateId, comparison, nonce: randomBytes(16).toString('hex') };
      const next = git(scratch, ['commit-tree', emptyTree, ...(tip ? ['-p', tip] : [])],
        { input: `${JSON.stringify(event)}\n` }).stdout.trim();
      if (!isOid(next)) { fail('git-unavailable', 'Git did not produce an ownership event'); }
      // Pin the exact advertisement checked by this push, not merely an
      // ancestor. Receive-pack then atomically compares that old OID on write.
      const expected = tip ?? '0'.repeat(next.length);
      writeFileSync(join(scratch, 'pre-push'), `#!/bin/sh
IFS=' ' read -r src new dst old || exit 1
[ "$src" = '${next}' ] && [ "$new" = '${next}' ] &&
[ "$dst" = '${ref}' ] && [ "$old" = '${expected}' ] || exit 1
if IFS= read -r extra; then exit 1; fi
`, { mode: 0o700, flag: 'wx' });
      git(scratch, ['-c', `core.hooksPath=${scratch}`, 'push', '--atomic', '--porcelain',
        '--no-follow-tags', '--recurse-submodules=no', '--', authority, `${next}:${ref}`], { code: 'publish-unconfirmed' });
      if (observeTip(scratch, authority, ref) !== next) {
        fail('publish-unconfirmed', 'ownership tip could not be confirmed; inspect before proceeding');
      }
      return next;
    };
    return operation({ ref, tip, owner, authorityId, append });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
