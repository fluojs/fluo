import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { hostname } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const snapshotKind = 'fluo-lane-status-snapshot';
export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isToken = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,100}$/iu.test(value);
const isHead = value => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');
const contains = (parent, path) => {
  const child = relative(parent, path);
  return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
};
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const readJsonBytes = path => {
  const info = stat(path);
  if (!info?.isFile() || realpathSync(path) !== path || info.size > 8 * 1024 * 1024) {
    throw new TypeError('inventory JSON is not a bounded regular file inside the checkout');
  }
  return readFileSync(path);
};

// Never refresh the index or invoke a configured fsmonitor, and never let a
// promisor repository fetch missing objects as a side effect of observation.
const gitWithInput = (root, args, input) => {
  try {
    return execFileSync('git', [
      '--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', '-C', root, ...args,
    ], {
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
        GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
      },
      input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      timeout: 10_000, maxBuffer: 8 * 1024 * 1024,
    });
  } catch {
    return null;
  }
};
const git = (root, ...args) => gitWithInput(root, args);
export const isRepository = value => typeof value === 'string' && /^[a-z0-9-]+\/[a-z0-9_.-]+$/iu.test(value);
const originRepository = root => /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu
  .exec(git(root, 'remote', 'get-url', 'origin')?.trim() ?? '')?.[1].toLowerCase() ?? null;

const directories = (path, fail) => {
  try {
    const info = stat(path);
    if (!info) { return []; }
    if (!info.isDirectory() || realpathSync(path) !== path) { throw new TypeError('not a real directory'); }
    return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    fail(path, 'directory-unavailable');
    return [];
  }
};

function observeCheckout(path, fail) {
  if (!stat(path)?.isDirectory() || realpathSync(path) !== path) {
    fail(path, 'checkout-missing-or-unsafe');
    return null;
  }
  const top = git(path, 'rev-parse', '--show-toplevel')?.trimEnd();
  const common = git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')?.trimEnd();
  const identity = () => git(path, 'rev-parse', '--verify', 'HEAD')?.trim();
  const branch = () => git(path, 'symbolic-ref', '--quiet', '--short', 'HEAD')?.trim() ?? null;
  if (top !== path || !common || !isAbsolute(common)) {
    fail(path, 'checkout-identity-unavailable');
    return null;
  }
  const head = identity();
  const currentBranch = branch();
  const config = git(path, 'config', '--null', '--name-only', '--list');
  const filters = new Set(config?.split('\0').flatMap(key => {
    const match = /^filter\.(.+)\.(?:clean|process|required)$/iu.exec(key);
    return match ? [match[1]] : [];
  }));
  const tracked = filters.size ? git(path, 'ls-files', '-z') : '';
  const attrs = tracked === null ? null :
    tracked === '' ? '' : gitWithInput(path, ['check-attr', '-z', '--stdin', 'filter'], tracked);
  const fields = attrs?.split('\0');
  const needsFilter = fields?.some((field, index) => index % 3 === 2 && filters.has(field));
  // A status calculation can execute a clean driver. Do not run one even
  // if attributes change between the check and status.
  const noFilters = [...filters].flatMap(name => [
    '-c', `filter.${name}.clean=`, '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`,
  ]);
  const porcelain = config === null || attrs === null || needsFilter ? null : git(path, ...noFilters,
    'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal', '--ignore-submodules=all');
  const unborn = !head && currentBranch && porcelain !== null && git(path, ...noFilters,
    'status', '--porcelain=v2', '--branch', '--untracked-files=no', '--ignore-submodules=all')
    ?.startsWith(`# branch.oid (initial)\n# branch.head ${currentBranch}\n`);
  const changed = head !== identity() || currentBranch !== branch();
  if (changed || (!isHead(head) && !unborn) || porcelain === null) {
    fail(path, changed ? 'checkout-changed-during-scan' :
      needsFilter ? 'configured-git-filters-not-run' : 'checkout-status-unavailable');
  }
  const isolation = join(path, '.omo', 'isolated-fix-back.json');
  return {
    path, commonDir: realpathSync(common), head: !changed && isHead(head) ? head : null,
    branch: changed ? null : currentBranch, dirty: changed || porcelain === null ? null : porcelain.length > 0,
    isolated: stat(isolation)?.isFile() === true && realpathSync(isolation) === isolation,
  };
}

function registeredWorktrees(path, fail) {
  const list = git(path, 'worktree', 'list', '--porcelain', '-z');
  if (list === null) {
    fail(path, 'worktree-list-unavailable');
    return [];
  }
  return list.split('\0').filter(row => row.startsWith('worktree ')).map(row => row.slice(9));
}

function recoverySummary(root, lane, issue, entry, fail) {
  const recovery = entry.facts?.['implementation-recovery']?.value;
  if (recovery === undefined) { return null; }
  if (!isToken(recovery?.stage)) {
    fail(root, 'recovery-state-unavailable');
    return { stage: null, reasons: [], start: null, candidateHead: null };
  }
  const { binding } = recovery;
  const start = binding?.lane_id === lane.lane_id && binding?.issue_number === issue &&
    binding?.branch === entry.branch && isHead(binding?.starting_head_sha) ? binding.starting_head_sha : null;
  const ref = recovery.followupAdmission ?? recovery.incomplete;
  const reasons = [];
  let candidateHead = null;
  let interruption = false;
  if (ref && recovery.stage !== 'recorded') {
    const { id } = recovery;
    try {
      if (!/^[a-f0-9]{32}$/u.test(id) || !['incomplete.json', 'followup-admission.json'].includes(ref.path)) {
        throw new TypeError('unexpected recovery reference');
      }
      const path = join(root, '.omo', 'implementation-recovery', id, ref.path);
      const bytes = readJsonBytes(path);
      const admission = JSON.parse(bytes);
      if (hash(bytes) !== ref.sha256 || bytes.length !== ref.bytes ||
          (admission.kind === 'incomplete-run' && (admission.lane_id !== lane.lane_id ||
            admission.issue_number !== issue || admission.branch !== entry.branch))) {
        throw new TypeError('unexpected recovery contents');
      }
      if (admission.kind === 'incomplete-run' && Array.isArray(admission.reasons)) {
        reasons.push(...admission.reasons.filter(isToken));
        interruption = Boolean(start) && ['incomplete', 'followup-incomplete'].includes(recovery.stage);
        if (start && isHead(admission.current_head_sha) && admission.current_head_sha !== start) {
          candidateHead = admission.current_head_sha;
        }
      }
    } catch {
      fail(root, 'recovery-admission-unavailable');
    }
  }
  return { stage: recovery.stage, reasons, start, candidateHead, interruption };
}

function observePause(lane, issue) {
  if (!lane.pause) return false;
  if (!lane.pause.issue) return true;
  const seen = new Set();
  const visit = (number, path = new Set()) => {
    const dependencies = lane.issues[number]?.depends_on;
    if (path.has(number) || !Array.isArray(dependencies)) throw new TypeError('pause closure is unavailable');
    if (seen.has(number)) return;
    seen.add(number);
    path.add(number);
    for (const dependency of dependencies) visit(dependency, path);
    path.delete(number);
  };
  visit(lane.pause.issue);
  return !seen.has(issue);
}

function observeIssue(root, lane, lanePath, issue, entry, checkouts, fail, repository, worktreeListAvailable) {
  const expected = resolve(root.path, '.worktrees', entry.branch);
  const checkout = checkouts.get(expected);
  const branchRef = `refs/heads/${entry.branch}`;
  const ref = git(root.path, 'for-each-ref', '--format=%(refname) %(objectname)', branchRef);
  const head = ref?.split('\n').find(row => row.startsWith(`${branchRef} `))?.slice(branchRef.length + 1) ?? null;
  const bound = checkout && checkout.commonDir === root.commonDir && checkout.branch === entry.branch &&
    checkout.head !== null && checkout.head === head;
  const reasons = [];
  const branchObserved = ref !== null && (head === null || isHead(head));
  if (!branchObserved) { reasons.push('branch-observation-unavailable'); }
  if (checkout && !bound) { reasons.push('checkout-binding-unavailable'); }
  if (!checkout) {
    reasons.push(head || stat(expected) ? 'issue-worktree-unavailable' : 'issue-worktree-not-observed');
  }
  const recovery = recoverySummary(root.path, lane, issue, entry, fail);
  const baseRef = `refs/remotes/origin/${lane.base_branch}`;
  const base = head && git(root.path, 'merge-base', head, baseRef)?.trim();
  const candidate = recovery?.candidateHead ||
    isHead(head) && ((isHead(base) && base !== head) || (recovery?.start && recovery.start !== head));
  if (head && !base && !recovery?.start) { reasons.push('comparison-base-unavailable'); }
  const facts = Object.entries(entry.facts ?? {}).filter(([, fact]) => isHead(fact?.head))
    .map(([kind, fact]) => ({ kind, head: fact.head, freshness: !head ? 'unknown' : fact.head === head ? 'matching-head' : 'stale' }));
  const blocker = isRecord(entry.blocker) ? {
    type: isToken(entry.blocker.type) ? entry.blocker.type : 'unknown-blocker',
    phase: isToken(entry.blocker.phase) ? entry.blocker.phase : null,
    reason: isToken(entry.blocker.reason) ? entry.blocker.reason : isToken(entry.blocker.code) ? entry.blocker.code : null,
    head: isHead(entry.blocker.head_sha) ? entry.blocker.head_sha : null,
  } : null;
  const retry = Object.entries(entry.retry_telemetry ?? {}).flatMap(([phase, item]) =>
    isToken(phase) && typeof item?.failure === 'string'
      ? [{ phase, fingerprint: hash(item.failure), repeats: Number.isSafeInteger(item.same_failure_repeats) ? item.same_failure_repeats : null }]
      : []);
  for (const [phase, pending] of Object.entries(entry.retry_recovery?.pending ?? {})) {
    if (isToken(phase) && /^[0-9a-f]{64}$/u.test(pending?.fingerprint)) {
      retry.push({ phase, fingerprint: pending.fingerprint, repeats: pending.same_failure_repeats });
    }
  }
  const hasPreflight = isRecord(entry.facts?.preflight?.value);
  let paused = null;
  try {
    paused = observePause(lane, issue);
  } catch {
    fail(lanePath, 'pause-state-unavailable');
  }
  if (paused) reasons.push('lane-pause-recorded');
  if (entry.reassessment) reasons.push('scope-reassessment');
  if (entry.retry_recovery?.active) reasons.push('recovery-in-flight');
  if (entry.checkpoint) reasons.push('checkpoint-available');
  const retainedHead = entry.facts?.review?.head;
  const expectedHead = branchObserved ? head ?? (isHead(retainedHead) ? retainedHead : null) : null;
  const admitted = entry.addition?.issue?.repository;
  const boundRepository = !Object.hasOwn(entry, 'addition') ||
    isRepository(admitted) && admitted.toLowerCase() === repository ? repository : null;
  const reviewWorktrees = [...checkouts.values()].filter(item => {
    const name = relative(join(root.path, '.worktrees'), item.path);
    const prefix = new RegExp(`^review-${issue}-([a-f0-9]{7,64})$`, 'u').exec(name)?.[1];
    return prefix && item.commonDir === root.commonDir && item.branch === null && item.head?.startsWith(prefix);
  }).map(item => item.path);
  const issueWorktree = checkout || stat(expected) ? expected : null;
  return {
    lane: lane.lane_id, lanePath, root: root.path, commonDir: root.commonDir,
    issue, branch: entry.branch, expectedWorktree: expected, head: branchObserved ? head : null,
    bound: Boolean(bound), dirty: checkout?.dirty ?? null,
    candidate: candidate ? 'preserve' : !head || !base && !recovery?.start ? 'unknown' : 'not-observed',
    hasPreflight, facts, blocker, retry, recovery, reasons, paused,
    remoteBinding: { repository: boundRepository, base: lane.base_branch, head: expectedHead,
      headSource: expectedHead ? head ? 'local-branch' : 'retained-review' : null },
    localResidue: { branch: branchObserved ? head !== null : null, issueWorktree, reviewWorktrees,
      worktreeObservationComplete: worktreeListAvailable },
  };
}

export function collectSnapshot(root, { hostId = hostname(), now = Date.now() }, [executionLaneDirectory, legacyExecutionLaneDirectory]) {
  const failures = [];
  const checkouts = new Map();
  const visited = new Set();
  const visitedLists = new Set();
  const failedWorktreeLists = new Set();
  const fail = (path, code) => failures.push({ path, code });
  const visit = path => {
    if (visited.has(path)) { return; }
    visited.add(path);
    try {
      const checkout = observeCheckout(path, fail);
      if (!checkout) { return; }
      checkouts.set(path, checkout);
      const children = join(path, '.worktrees');
      for (const entry of directories(children, fail)) {
        const child = join(children, entry.name);
        if (entry.isDirectory() && stat(join(child, '.git'))) { visit(child); }
      }
      const key = JSON.stringify([checkout.commonDir, children]);
      if (!visitedLists.has(key)) {
        visitedLists.add(key);
        for (const worktree of registeredWorktrees(path, (path, code) => {
          failedWorktreeLists.add(checkout.commonDir);
          fail(path, code);
        })) {
          if (worktree !== children && contains(children, worktree)) { visit(worktree); }
        }
      }
    } catch {
      fail(path, 'checkout-observation-unavailable');
    }
  };
  try {
    visit(realpathSync(root));
  } catch {
    fail(root, 'root-unavailable');
  }
  const issues = [];
  const repositories = new Map();
  for (const checkout of checkouts.values()) {
    for (const storage of [executionLaneDirectory, legacyExecutionLaneDirectory]) {
      for (const file of directories(join(checkout.path, storage), fail)) {
        if (!file.name.endsWith('.json')) { continue; }
        const path = join(checkout.path, storage, file.name);
        try {
          const lane = JSON.parse(readJsonBytes(path));
          if (lane?.version === 2 && storage === executionLaneDirectory) { continue; }
          if (lane?.version !== 4 || !isToken(lane.lane_id) || typeof lane.base_branch !== 'string' ||
              !lane.base_branch || !isRecord(lane.issues)) {
            throw new TypeError('invalid execution lane');
          }
          for (const [key, entry] of Object.entries(lane.issues)) {
            const issue = Number(key);
            const branch = entry?.branch;
            if (!Number.isSafeInteger(issue) || issue <= 0 || String(issue) !== key ||
                typeof branch !== 'string' || isAbsolute(branch) || branch.split('/').some(part => !part || part === '..' || part === '.')) {
              fail(path, 'lane-entry-unavailable');
              continue;
            }
            if (!repositories.has(checkout.path)) repositories.set(checkout.path, originRepository(checkout.path));
            const worktreeListAvailable = !failedWorktreeLists.has(checkout.commonDir) &&
              !failures.some(failure => failure.path === join(checkout.path, '.worktrees') ||
                contains(join(checkout.path, '.worktrees'), failure.path));
            issues.push(observeIssue(checkout, lane, path, issue, entry, checkouts, fail,
              repositories.get(checkout.path), worktreeListAvailable));
          }
        } catch {
          fail(path, 'lane-file-unavailable');
        }
      }
    }
  }
  return {
    kind: snapshotKind, version: 1, capturedAt: new Date(now).toISOString(),
    source: { hostId, platform: process.platform, root }, checkouts: [...checkouts.values()], issues, failures,
  };
}
