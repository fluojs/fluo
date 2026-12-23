import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertWorkspacePackageManager, validateEnvironmentLock } from '../../../../tooling/ci/verification-environment.mjs';
import { matchesRootRepository } from './lane-membership.mjs';

const check = (condition, message) => {
  if (!condition) throw new TypeError(`isolated fix-back: ${message}`);
};
const git = (cwd, ...args) => execFileSync('git', ['--no-replace-objects', '--no-optional-locks', ...args], {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') || key === 'GIT_MASTER')),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
}).trim();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const controlFile = root => join(root, '.omo', 'isolated-fix-back.json');

// This trusted lead decision records ownership; independently observe open PRs.
export function observeIsolationDecision(root, source, action, head, path, currentPr = null) {
  const { issue, repository, execution_id } = source;
  check(path && path.startsWith(`${root}/.omo/`) && realpathSync(path) === path &&
    lstatSync(path).isFile(), 'owner decision required');
  const bytes = readFileSync(path);
  const decision = JSON.parse(bytes);
  const checked = Date.parse(decision.checked_at);
  const age = Date.now() - checked;
  check(decision.action === action && decision.issue === issue && decision.repository === repository
    && decision.execution_id === execution_id && decision.head === head && age >= 0 && age <= 600_000
    && new Date(checked).toISOString() === decision.checked_at
    && decision.approved === true && decision.external_delegation === false
    && decision.resource_conflict === false && [decision.approval_ref, decision.resource_evidence]
      .every(value => typeof value === 'string' && value.trim())
    && (!source.decision || (decision.approval_ref === source.decision.record.approval_ref
      && checked > Date.parse(source.decision.observed_at))),
  'missing, stale or conflicting owner decision');
  const [owner, name] = repository.split('/');
  const query = `query IsolatedFixBackPRs {
    repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) {
      pullRequests(first:100,states:OPEN) { totalCount pageInfo { hasNextPage } nodes {
        number headRefName headRefOid closingIssuesReferences(first:100) {
          totalCount pageInfo { hasNextPage } nodes { url }
        }
      } }
    }
  }`;
  const response = JSON.parse(execFileSync('gh', ['api', 'graphql', '-f', `query=${query}`],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GH_PAGER: 'cat' } }));
  const complete = connection => {
    check(Array.isArray(connection?.nodes) && Number.isSafeInteger(connection.totalCount)
      && connection.nodes.length === connection.totalCount
      && connection.pageInfo?.hasNextPage === false, 'incomplete PR observation');
    return connection.nodes;
  };
  check(!response.errors, 'unavailable PR observation');
  const prs = complete(response.data?.repository?.pullRequests);
  const seen = new Set();
  for (const pr of prs) {
    check(Number.isSafeInteger(pr?.number) && pr.number > 0 && !seen.has(pr.number)
      && typeof pr.headRefName === 'string' && pr.headRefName
      && /^[a-f0-9]{40}$/u.test(pr.headRefOid), 'invalid PR observation');
    seen.add(pr.number);
    const references = complete(pr.closingIssuesReferences);
    check(references.every(ref => typeof ref?.url === 'string'
      && /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/u.test(ref.url)), 'invalid PR references');
    if (pr.number === currentPr?.number) {
      check(currentPr.branch === `issue-${issue}-isolated` && pr.headRefName === currentPr.branch
        && pr.headRefOid === currentPr.headSha, 'current PR identity changed');
      continue;
    }
    check(!new RegExp(`^issue-${issue}(?:-|$)`, 'u').test(pr.headRefName)
      && !references.some(ref => ref.url.toLowerCase() === `https://github.com/${repository}/issues/${issue}`.toLowerCase()),
    'competing open PR');
  }
  check(currentPr === null || seen.has(currentPr.number), 'current PR missing from observation');
  return { record: decision, sha256: digest(bytes), prs, observed_at: new Date().toISOString() };
}

const toolInventory = () => ['/usr/local/bin/node', '/usr/local/bin/pnpm'].map(entry => {
  const path = realpathSync(entry);
  check(path.startsWith('/opt/fluo-tools/') && lstatSync(path).isFile(), 'unsupported tool layout');
  return { entry, path, sha256: digest(readFileSync(path)) };
});

// Authenticate the binary before host-specific tool or distribution lookups.
function checkSandboxBinary(sandbox) {
  check(realpathSync(sandbox.path) === sandbox.path && lstatSync(sandbox.path).isFile()
    && sandbox.sha256 === 'e318903862396f96de3df57264e0158682b952fd3fb53ac23d876413e7b30f71'
    && digest(readFileSync(sandbox.path)) === sandbox.sha256, 'changed isolation tool');
}

// Ubuntu noble-updates amd64 bubblewrap 0.9.0-1ubuntu0.3.
function checkSandbox(sandbox) {
  checkSandboxBinary(sandbox);
  const os = readFileSync('/etc/os-release', 'utf8');
  check(process.platform === 'linux' && process.arch === 'x64'
    && /^ID=ubuntu$/mu.test(os) && /^VERSION_CODENAME=noble$/mu.test(os), 'unsupported isolation profile');
  check(JSON.stringify(sandbox.tools) === JSON.stringify(toolInventory()), 'changed isolation toolchain');
}

export function isolatedLane(root, laneId) {
  if (!basename(root).startsWith('isolated-fix-back-') &&
    !laneId.startsWith('independent-fix-back-') &&
    !lstatSync(controlFile(root), { throwIfNoEntry: false })) return null;
  const file = controlFile(root);
  check(realpathSync(file) === file && lstatSync(file).isFile(), 'missing handoff');
  const bytes = readFileSync(file);
  const handoff = JSON.parse(bytes);
  const { issue, source, sandbox } = handoff;
  check(handoff.version === 1 && handoff.kind === 'independent-fix-back'
    && Number.isSafeInteger(issue) && issue > 0 && issue === source.issue
    && basename(root) === `isolated-fix-back-${issue}`
    && laneId === handoff.lane_id && /^[a-f0-9]{32}$/u.test(source.execution_id)
    && handoff.lane_id === `independent-fix-back-${issue}-${source.execution_id}`
    && matchesRootRepository(root, source.repository)
    && git(root, 'branch', '--show-current') === 'main'
    && git(root, 'rev-parse', 'HEAD') === source.base && handoff.base === source.base
    && git(root, 'rev-parse', 'refs/remotes/origin/main') === source.base,
  'independent assignment changed');
  const parent = dirname(dirname(root));
  check(realpathSync(source.lane) === source.lane && dirname(dirname(dirname(source.lane))) === parent
    && digest(readFileSync(source.lane)) === source.lane_sha256, 'source lane changed');
  checkSandbox(sandbox);
  return { issue, branch: `issue-${issue}-isolated`, source, sandbox, sha256: digest(bytes) };
}

export function isolatedProfile(root, input) {
  const lane = isolatedLane(root, input.lane_id);
  if (!lane) return null;
  const { issue, source, sandbox, sha256 } = lane;
  check(issue === input.issue_number && input.branch === lane.branch
    && input.worktree === `.worktrees/${input.branch}` && input.base_branch === source.branch
    && input.issue_url === `https://github.com/${source.repository}/issues/${issue}`
    && (input.mode !== 'implement' || input.starting_head_sha === source.base), 'independent assignment changed');
  return { issue, sandbox, sha256 };
}

// A new Git repository imports only reachable main history, never shared objects.
export function createIndependentCheckout(root, { issue, base, branch, repository }) {
  const parent = join(root, '.worktrees');
  check(realpathSync(parent) === parent && lstatSync(parent).isDirectory(), 'invalid worktree directory');
  check(Number.isSafeInteger(issue) && issue > 0 && branch === 'main' && /^[a-f0-9]{40}$/u.test(base),
    'invalid issue or base');
  check(matchesRootRepository(root, repository), 'origin mismatch');
  check(git(root, 'rev-parse', '--verify', 'refs/remotes/origin/main^{commit}') === base, 'base changed');
  const directory = join(parent, `isolated-fix-back-${issue}`);
  mkdirSync(directory, { mode: 0o700 });
  git(directory, 'init', '--quiet', '--template=', '-b', branch);
  git(directory, 'remote', 'add', 'origin', `https://github.com/${repository}.git`);
  git(directory, 'fetch', '--no-tags', '--no-recurse-submodules', pathToFileURL(root).href,
    `${base}:refs/remotes/origin/main`);
  git(directory, 'switch', '--quiet', '-c', branch, base);
  const candidate = `issue-${issue}-isolated`;
  const target = join(directory, '.worktrees', candidate);
  git(directory, 'worktree', 'add', '--quiet', '-b', candidate, target, base);
  check(git(target, 'rev-parse', '--path-format=absolute', '--git-common-dir') === join(directory, '.git')
    && git(target, 'rev-parse', 'HEAD') === base && git(target, 'status', '--porcelain') === '',
  'private checkout mismatch');
  return directory;
}

// Only the new issue checkout and private Git data are writable host mounts.
export function isolatedCommand(root, issue, sandbox, argv) {
  check(Number.isSafeInteger(issue) && issue > 0 && realpathSync(root) === root
    && root.endsWith(`/.worktrees/isolated-fix-back-${issue}`), 'wrong private root');
  const handoff = JSON.parse(readFileSync(controlFile(root)));
  const lane = isolatedLane(root, handoff.lane_id);
  check(lane.issue === issue && JSON.stringify(lane.sandbox) === JSON.stringify(sandbox), 'changed sandbox handoff');
  return privateSandboxCommand(root, issue, sandbox, argv);
}

function privateSandboxCommand(root, issue, sandbox, argv) {
  const cwd = join(root, '.worktrees', `issue-${issue}-isolated`);
  const common = join(root, '.git');
  check(realpathSync(cwd) === cwd && realpathSync(common) === common
    && git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir') === common
    && git(cwd, 'branch', '--show-current') === `issue-${issue}-isolated`, 'changed private checkout');
  check(!sandbox.path.startsWith(`${root}/`), 'isolation tool inside candidate');
  return [sandbox.path, '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts',
    '--cap-drop', 'ALL', '--new-session', '--die-with-parent', '--clearenv',
    ...['/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib64', '/usr/share', '/opt/fluo-tools']
      .flatMap(path => ['--ro-bind', path, path]),
    '--dir', '/usr/local/bin', ...sandbox.tools.flatMap(tool => ['--symlink', tool.path, tool.entry]),
    '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--symlink', 'usr/sbin', '/sbin', '--symlink', '/usr/bin/gcc', '/etc/alternatives/cc',
    '--symlink', '/usr/bin/gawk', '/etc/alternatives/awk',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/tmp/home',
    '--setenv', 'HOME', '/tmp/home', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/usr/sbin',
    '--bind', cwd, cwd, '--bind', common, common, '--chdir', cwd, '--', ...argv];
}

export function assertIsolatedToolchain(root, base, stdout) {
  // Read only the adopted main's Git objects, not candidate or worktree files.
  const trustedGit = (...args) => execFileSync('/usr/bin/git', ['--no-replace-objects', '--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();
  check(/^[a-f0-9]{40}$/u.test(base)
    && trustedGit('branch', '--show-current') === 'main'
    && trustedGit('rev-parse', 'HEAD') === base
    && trustedGit('rev-parse', 'refs/remotes/origin/main') === base
    && trustedGit('status', '--porcelain', '--untracked-files=all') === '', 'toolchain requires adopted clean main');
  const readBase = (path) => JSON.parse(trustedGit('cat-file', 'blob', `${base}:${path}`));
  const lock = validateEnvironmentLock(readBase('tooling/ci/environment.lock.json'));
  assertWorkspacePackageManager(lock, readBase('package.json'));
  const [node, pnpm, ...rest] = stdout.split('\0');
  check(node === `v${lock.node.primary.version}`, `Node version mismatch (expected v${lock.node.primary.version}, observed ${JSON.stringify(node)})`);
  check(pnpm === lock.pnpm.version, `pnpm version mismatch (expected ${lock.pnpm.version}, observed ${JSON.stringify(pnpm)})`);
  check(rest.length === 1 && rest[0] === '', 'unexpected toolchain probe output');
}

export function prepareIsolatedFixBack(root, source, sandbox) {
  const { issue, base, repository, branch } = source;
  checkSandboxBinary(sandbox);
  const profile = { ...sandbox, tools: toolInventory() };
  checkSandbox(profile);
  const author = ['user.name', 'user.email'].map(key => [key, git(root, 'config', '--get', key)]);
  const directory = createIndependentCheckout(root, { issue, base, repository, branch });
  for (const [key, value] of author) git(directory, 'config', '--local', key, value);
  const probe = privateSandboxCommand(directory, issue, profile, ['/bin/sh', '-ec',
    'test ! -e "$1/.git" && test ! -e "$2/.omo" && test ! -e /var/run/docker.sock && ' +
    'test "$(ip -o link | cut -d: -f2)" = " lo" && test "$(git rev-parse HEAD)" = "$3" && ' +
    'node_version=$(node --version) && pnpm_version=$(pnpm --version) && ' +
    'printf "%s\\0%s\\0" "$node_version" "$pnpm_version"',
    'probe', root, directory, base]);
  const observed = execFileSync(probe[0], probe.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assertIsolatedToolchain(root, base, observed);

  const control = join(directory, '.omo');
  mkdirSync(control, { recursive: true, mode: 0o700 });
  const handoff = { version: 1, kind: 'independent-fix-back', source, sandbox: profile,
    lane_id: `independent-fix-back-${issue}-${source.execution_id}`, issue, base };
  writeFileSync(join(control, 'isolated-fix-back.json'), JSON.stringify(handoff), { flag: 'wx', mode: 0o600 });
  isolatedLane(directory, handoff.lane_id);
  const cli = join(directory, '.agents/skills/execute-lane/scripts/lane-v4-cli.mjs');
  const lane = execFileSync(process.execPath, [cli, 'init', '--root', directory, '--lane-id', handoff.lane_id,
    '--issue', String(issue)], { cwd: directory, encoding: 'utf8' }).trim();
  return { status: 'prepared', kind: 'isolated-workspace', root: directory, lane_id: handoff.lane_id,
    lane, issue, base, next: 'preflight' };
}
