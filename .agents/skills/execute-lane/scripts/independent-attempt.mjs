import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, realpathSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { failedAutoArchive, managedMarker, settledFollowupArchive, unservedTailArchive } from './managed-execution.mjs';
import { matchesCheckpoint, scopedCheckpointFiles } from './lane-checkpoint.mjs';
import { RECOVERY_BUDGET_MS } from './retry-budget.mjs';

const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = value => typeof value === 'string' && Boolean(value.trim());
const positive = value => Number.isSafeInteger(value) && value > 0;
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/u.test(value) && /[1-9a-f]/u.test(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const taskId = value => typeof value === 'string' && /^st_[a-f0-9]+$/u.test(value);
const identifier = value => typeof value === 'string' && /^[a-f0-9]{32}$/u.test(value);
const repoSlug = value => typeof value === 'string' && /^[a-z0-9-]+\/[a-z0-9_.-]+$/iu.test(value);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashRecord = value => hash(JSON.stringify(value));
export const branchFamily = issue => new RegExp(`^(?:isolated/)?issue-${issue}(?:$|[-/])`, 'iu');
const branchName = (issue, number) => `issue-${issue}-attempt-${number}`;
const check = (ok, message) => {
  if (!ok) {
    throw Object.assign(new TypeError(`independent attempt: ${message}`),
      { name: 'WorkflowPreparationError', kind: 'input-preparation', fix_back_eligible: false });
  }
};

const git = (cwd, ...args) => execFileSync('git', [
  '--no-optional-locks', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false', '-C', cwd, ...args,
], {
  stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, maxBuffer: 64 * 1024 * 1024,
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
});
const gitText = (cwd, ...args) => git(cwd, ...args).toString('utf8').trimEnd();
const attemptRoot = root => join(root, '.worktrees');
const originMain = root => gitText(root, 'rev-parse', '--verify', 'refs/remotes/origin/main^{commit}');
const commonDir = cwd => realpathSync(resolve(cwd, gitText(cwd, 'rev-parse', '--git-common-dir')));
const canonicalDir = path => realpathSync(path) === path && lstatSync(path).isDirectory();
const fileId = path => {
  const stat = lstatSync(path, { bigint: true });
  return [String(stat.dev), String(stat.ino), String(stat.birthtimeNs)];
};

function verifyRoot(root, repository) {
  check(repoSlug(repository) && isAbsolute(root ?? '') && canonicalDir(root)
    && gitText(root, 'rev-parse', '--show-toplevel') === root, 'invalid canonical root or repository');
  const origin = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu
    .exec(gitText(root, 'remote', 'get-url', '--all', 'origin'))?.[1];
  const pushOrigin = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu
    .exec(gitText(root, 'remote', 'get-url', '--push', '--all', 'origin'))?.[1];
  check(origin?.toLowerCase() === repository.toLowerCase()
    && pushOrigin?.toLowerCase() === repository.toLowerCase(), 'origin does not match repository');
  check(canonicalDir(attemptRoot(root)), 'worktree directory is missing or redirected');
}

function observeCheckout(root, branch) {
  const cwd = join(attemptRoot(root), branch);
  check(canonicalDir(cwd) && gitText(cwd, 'rev-parse', '--show-toplevel') === cwd
    && commonDir(cwd) === commonDir(root)
    && gitText(cwd, 'symbolic-ref', 'HEAD') === `refs/heads/${branch}`, `wrong checkout for ${branch}`);
  const gitDir = realpathSync(resolve(cwd, gitText(cwd, 'rev-parse', '--git-dir')));
  check(canonicalDir(gitDir) && dirname(gitDir) === join(commonDir(root), 'worktrees'),
    `wrong linked checkout metadata for ${branch}`);
  const head = gitText(cwd, 'rev-parse', '--verify', 'HEAD^{commit}');
  check(sha(head) && gitText(root, 'rev-parse', '--verify', `refs/heads/${branch}`) === head,
    `wrong ref for ${branch}`);
  return { cwd, head, identity: { directory: fileId(cwd), gitDir, metadata: fileId(gitDir) } };
}

function paths(cwd, ...args) {
  const bytes = git(cwd, ...args, '-z');
  const decoded = bytes.toString('utf8');
  check(Buffer.from(decoded).equals(bytes), 'unreadable preserved path');
  return decoded.split('\0').filter(Boolean);
}

function captureCheckout(root, branch) {
  const { cwd, head, identity } = observeCheckout(root, branch);
  const flags = paths(cwd, 'ls-files', '-v');
  check(flags.every(flag => flag.startsWith('H ') || flag.startsWith('M ')),
    `hidden or unsupported index entries for ${branch}`);
  const index = git(cwd, 'ls-files', '--stage', '-z');
  const changed = [
    ...paths(cwd, 'diff', '--name-only', '--no-renames', '--no-ext-diff', '--ignore-submodules=none'),
    ...paths(cwd, 'ls-files', '--others', '--exclude-standard'),
  ];
  const files = [...new Set(changed)].sort().map(path => {
    const absolute = join(cwd, path);
    check(absolute.startsWith(`${cwd}/`), `invalid preserved path for ${branch}`);
    let parent = dirname(absolute);
    while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
    check(canonicalDir(parent), `redirected preserved path for ${branch}`);
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat) return [path, null];
    if (stat.isSymbolicLink()) return [path, 'symlink', readlinkSync(absolute, { encoding: 'buffer' }).toString('base64')];
    check(stat.isFile() && realpathSync(absolute) === absolute, `unsupported preserved file for ${branch}`);
    return [path, stat.mode & 0o777, hash(readFileSync(absolute))];
  });
  return { head, identity, sha256: hashRecord([hash(index), files]), dirty:
    files.length > 0 || git(cwd, 'diff', '--cached', '--name-only', '-z', 'HEAD').length > 0 };
}

function selectedFrom(entry) {
  const attempts = entry?.independent_attempts;
  const selected = attempts?.selected;
  check(attempts?.version === 1 && Array.isArray(attempts.history) && attempts.history.length > 0
    && selected?.number === attempts.history.length && identifier(selected.id)
    && text(selected.lane_id) && selected.issue === entry.issue
    && repoSlug(selected.repository) && sha(selected.base)
    && selected.branch === branchName(entry.issue, selected.number) && selected.branch === entry.branch
    && record(selected.identity), 'missing or invalid selected attempt');
  return selected;
}

function recoveryArtifact(root, recovery, ref, name) {
  const file = join(root, '.omo/implementation-recovery', recovery.id, name);
  check(ref?.path === name && lstatSync(file, { throwIfNoEntry: false })?.isFile()
    && realpathSync(file) === file, 'missing or redirected recovery artifact');
  const bytes = readFileSync(file);
  check(bytes.length === ref.bytes && hash(bytes) === ref.sha256, 'changed recovery artifact');
  return JSON.parse(bytes);
}

export function sameTerminalTask(saved, current) {
  if (!record(saved) || !record(current)) return false;
  if (isDeepStrictEqual(saved, current)) return true;
  // RPC detachment retires a host claim after the native return was captured.
  const { host_pid, host_claim, ...retained } = saved;
  const updated = Date.parse(current.updated_at);
  return saved.residency_state === 'resident' && positive(host_pid) && host_claim?.pid === host_pid
    && saved.status === 'completed' && saved.updated_at === saved.terminal_at
    && Number.isFinite(updated) && updated >= Date.parse(saved.terminal_at)
    && current.updated_at === new Date(updated).toISOString()
    && isDeepStrictEqual(current, { ...retained, residency_state: 'rpc_detached', updated_at: current.updated_at });
}

function inspectFollowup(root, recovery, first, tasks) {
  const read = (ref, name) => recoveryArtifact(root, recovery, ref, name);
  const followup = read(recovery.followup, 'followup.json');
  check(isDeepStrictEqual(followup, { relationship: 'unchanged-head-resume', original: recovery.original,
    dispatch: recovery.dispatch, returned: recovery.returned, admission: recovery.incomplete, input: recovery.binding })
    && !recovery.followupReturn && !recovery.followupAdmission && !recovery.observationFailures,
  'changed follow-up assignment');
  const { identity, task: dispatched } = read(recovery.followupDispatch, 'followup-dispatch.json');
  check(taskId(identity?.id) && identity.id !== first.identity.id && identity.child !== first.identity.child
    && identity.parent === first.identity.parent && Number.isSafeInteger(identity.epoch) && identity.epoch >= 0
    && dispatched.task_id === identity.id && dispatched.run_start_epoch === identity.epoch,
  'changed follow-up dispatch');
  const file = join(tasks, `${identity.id}.json`);
  check(lstatSync(file, { throwIfNoEntry: false })?.isFile() && realpathSync(file) === file,
    'missing follow-up terminal');
  const task = JSON.parse(readFileSync(file));
  check(task.task_id === identity.id && task.agent_type === 'fluo-issue-implementer'
    && task.parent_session_id === identity.parent && task.root_session_id === identity.parent
    && task.child_session_id === identity.child && task.spawn_spec?.cwd === root
    && hash(task.spawn_spec.prompt) === identity.prompt_sha256 && task.run_start_epoch === identity.epoch + 1
    && task.notification?.run_epoch === task.run_start_epoch && text(task.terminal_at),
  'unverified follow-up terminal');
  return settledFollowupArchive(root, recovery.binding, first, { identity, task }, recovery.followup.sha256);
}

// A terminal task is not proof of descendant settlement. The separate fresh
// settlement, ownership and approval checks still apply before reservation.
function terminalRecovery(root, lane, entry, repository, checkout, selection) {
  const recovery = entry.facts?.['implementation-recovery']?.value;
  const input = recovery?.binding;
  const contract = entry.facts?.preflight?.value;
  const pending = recovery?.stage === 'return-pending';
  const followup = recovery?.stage === 'followup-bound';
  const partial = pending && checkout.dirty === true;
  const cleanAttempt = (pending && !partial) || followup;
  const preflight = entry.facts?.preflight?.independent_attempt;
  const eligible = pending || followup
    ? selection?.number === 1 && selection.branch === entry.branch && selection.base === checkout.head
      && preflight?.attempt_id === selection.id && preflight.contract_sha256 === contract?.sha256
      && taskId(preflight.task_id) && !entry.facts['independent-admission']
      && !recovery.history && !recovery.adoption && (followup || (!recovery.incomplete && !recovery.followup))
    : entry.branch === `issue-${entry.issue}` && ['bound', 'incomplete'].includes(recovery?.stage);
  check(eligible, 'ineligible recovery stage or independent attempt binding');
  check(entry.blocker === null && !entry.checkpoint_error
    && !entry.reassessment && !entry.retry_recovery?.active && identifier(recovery?.id)
    && input?.mode === 'implement'
    && input.issue_number === entry.issue && input.lane_id === lane.lane_id && input.branch === entry.branch
    && input.base_branch === 'main' && input.worktree === `.worktrees/${entry.branch}`
    && input.issue_url === `https://github.com/${repository}/issues/${entry.issue}` && input.existing_pr === null
    && digest(contract?.sha256) && input.preflight_sha256 === contract.sha256
    && entry.checkpoint?.contract === contract.sha256 && entry.checkpoint.dirty === !cleanAttempt
    && checkout.dirty === !cleanAttempt && checkout.head === input.starting_head_sha
    && entry.checkpoint.head === checkout.head && matchesCheckpoint(root, lane, entry),
  'missing or changed recovery checkpoint');
  const original = recoveryArtifact(root, recovery, recovery.original, 'original.json');
  const { identity, task } = recoveryArtifact(root, recovery, recovery.dispatch, 'dispatch.json');
  check(isDeepStrictEqual(original.input, input) && isDeepStrictEqual(original.contract, contract)
    && taskId(identity?.id) && text(identity.child) && text(identity.parent)
    && Number.isSafeInteger(identity.epoch) && identity.epoch >= 0
    && task?.task_id === identity.id && task.run_start_epoch === identity.epoch,
  'changed original recovery dispatch');
  const agent = process.env.OMO_CODING_AGENT_DIR ?? process.env.SENPI_CODING_AGENT_DIR;
  check(isAbsolute(agent ?? '') && canonicalDir(agent), 'native agent directory required');
  const project = `${basename(root).replace(/[^\p{L}\p{N}._-]/gu, '_')}-${hash(root).slice(0, 12)}`;
  const file = join(agent, 'projects', project, 'senpi-task/tasks', `${identity.id}.json`);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  check(!stat || (stat.isFile() && realpathSync(file) === file), 'redirected terminal task');
  let terminal = stat && JSON.parse(readFileSync(file, 'utf8'));
  let archive;
  if (pending) {
    const returned = recoveryArtifact(root, recovery, recovery.returned, 'return.json');
    check(stat && terminal.run_start_epoch === identity.epoch && identity.id !== preflight.task_id
      && returned.result === null && isDeepStrictEqual(returned.observed?.identity, identity)
      && sameTerminalTask(returned.observed.task, terminal) && recovery.observationFailures?.length === 1,
    'missing exact terminal return');
    terminal = returned.observed.task;
    const diagnostic = recoveryArtifact(root, recovery, recovery.observationFailures[0], 'observation-failure-1.json');
    const failure = partial ? 'native/producer coverage mismatch' : 'unmatched bash transport';
    check(diagnostic.kind === 'input-preparation' && diagnostic.fix_back_eligible === false
      && diagnostic.status === 'blocked' && diagnostic.error?.endsWith(`managed execution: ${failure}`),
    'unrelated observation failure');
    if (partial) {
      check(scopedCheckpointFiles(entry.checkpoint.files, contract),
        'partial attempt has out-of-scope edits');
      archive = unservedTailArchive(root, input, identity, terminal);
    } else {
      archive = failedAutoArchive(root, input, identity, terminal);
    }
  } else if (recovery.stage === 'incomplete' || followup) {
    const returned = recoveryArtifact(root, recovery, recovery.returned, 'return.json');
    const report = recoveryArtifact(root, recovery, recovery.incomplete, 'incomplete.json');
    check(returned.result === null && isDeepStrictEqual(returned.observed?.identity, identity)
      && report.kind === 'incomplete-run' && report.status === 'incomplete' && report.lane_id === lane.lane_id
      && report.issue_number === entry.issue && report.branch === entry.branch && report.preflight_sha256 === contract.sha256
      && report.starting_head_sha === input.starting_head_sha && report.current_head_sha === input.starting_head_sha
      && report.result?.present === false && report.result.valid === false && isDeepStrictEqual(report.processes, [])
      && isDeepStrictEqual(report.reasons, followup ? ['missing-result', 'unchanged-head']
        : ['missing-result', 'unchanged-head', 'dirty-worktree']),
    'not an unchanged incomplete recovery');
    check(!stat || sameTerminalTask(returned.observed.task, terminal), 'terminal task changed');
    terminal = returned.observed.task;
    if (followup) {
      check(stat && terminal.run_start_epoch === identity.epoch && identity.id !== preflight.task_id,
        'missing exact original terminal');
      archive = inspectFollowup(root, recovery, returned.observed, dirname(file));
    }
  } else {
    check(!recovery.returned && !recovery.incomplete && terminal?.run_start_epoch > identity.epoch,
      'bound recovery requires a later terminal epoch');
  }
  check(terminal?.task_id === identity.id && terminal.agent_type === 'fluo-issue-implementer'
    && terminal.parent_session_id === identity.parent && terminal.root_session_id === identity.parent
    && terminal.child_session_id === identity.child && terminal.spawn_spec?.cwd === root
    && hash(terminal.spawn_spec.prompt) === identity.prompt_sha256 && Number.isSafeInteger(terminal.run_start_epoch)
    && (recovery.stage !== 'incomplete' || terminal.run_start_epoch === identity.epoch)
    && terminal.notification?.run_epoch === terminal.run_start_epoch && text(terminal.terminal_at)
    && ['completed', 'error', 'interrupted', 'cancelled'].includes(terminal.status),
  'unverified terminal task');
  return { recovery_id: recovery.id, task_id: identity.id, terminal_sha256: hashRecord(terminal), ...archive };
}

function checkCommandReview(source, settlement) {
  if (source.recovery?.unserved) {
    check(isDeepStrictEqual(settlement.settled_wait_tokens, source.recovery.unserved)
      && text(settlement.waiter_settlement_ref) && text(settlement.checkpoint_review_ref),
    'unserved waits require settlement and checkpoint review');
  }
  if (source.recovery?.followup) {
    check(settlement.reviewed_followup_sha256 === source.recovery.followup.session_sha256
      && text(settlement.waiter_settlement_ref), 'missing independent waiter settlement');
  }
  if (source.recovery?.session_sha256) {
    check(settlement.reviewed_session_sha256 === source.recovery.session_sha256
      && settlement.unmanaged_effects === 'none' && text(settlement.command_review_ref),
    'unmanaged shell effects require independent review');
  }
}

function verifyHistory(root, lane, entry) {
  const selected = selectedFrom(entry);
  check(selected.lane_id === lane.lane_id, 'selected attempt belongs to another lane');
  const ids = new Set([selected.id]);
  const branches = new Set([selected.branch]);
  for (const [offset, archived] of entry.independent_attempts.history.entries()) {
    const { entry: previous, checkout, selection, settlement, approval } = archived ?? {};
    const expected = offset ? branchName(entry.issue, offset) : `issue-${entry.issue}`;
    check(previous?.issue === entry.issue && previous.branch === expected
      && !Object.hasOwn(previous, 'independent_attempts') && !branches.has(expected)
      && (offset ? selection?.branch === expected && selection.number === offset && identifier(selection.id)
        && !ids.has(selection.id) && selection.lane_id === lane.lane_id
        && selection.issue === entry.issue && selection.repository === selected.repository
        && sha(selection.base) && isDeepStrictEqual(checkout?.identity, selection.identity) : selection === null),
    'invalid archived attempt chain');
    const source = sourceBinding(root, lane, previous, selected.repository, checkout, selection);
    check(isDeepStrictEqual(settlement?.source, source) && isDeepStrictEqual(approval?.source, source)
      && settlement.state === 'settled' && approval.approved === true
      && approval.external_delegation === false && approval.resource_conflict === false,
    'archived source evidence changed');
    checkCommandReview(source, settlement);
    check(isDeepStrictEqual(captureCheckout(root, expected), checkout), `preserved checkout changed: ${expected}`);
    if (offset) ids.add(selection.id);
    branches.add(expected);
  }
}

function sourceBinding(root, lane, entry, repository, checkout, selection) {
  check(sha(checkout?.head) && digest(checkout?.sha256), 'invalid preserved checkout evidence');
  check(!['return-pending', 'followup-bound'].includes(entry.facts?.['implementation-recovery']?.value?.stage) || entry.blocker === null,
    'pending return with a phase blocker requires reconciliation');
  const { independent_attempts: _, ...previous } = entry;
  const recovery = record(entry.blocker) && text(entry.blocker.type) ? null : terminalRecovery(root, lane, entry, repository, checkout, selection);
  return { lane_id: lane.lane_id, issue: entry.issue, repository, branch: entry.branch, ...(recovery ? { recovery } : {}),
    attempt_id: selection?.id ?? null, head: checkout.head, entry_sha256: hashRecord(previous),
    checkout_sha256: hashRecord(checkout) };
}

function inspectSource(root, lane, issue, repository) {
  verifyRoot(root, repository);
  const entry = lane?.issues?.[issue];
  check(positive(issue) && text(lane?.lane_id) && lane.base_branch === 'main'
    && entry?.issue === issue && ((record(entry.blocker) && text(entry.blocker.type)) ||
      (entry.blocker === null && ['bound', 'incomplete', 'return-pending', 'followup-bound'].includes(entry.facts?.['implementation-recovery']?.value?.stage)))
    && !entry.retry_recovery?.active
    && (!entry.addition || entry.addition.issue?.repository?.toLowerCase() === repository.toLowerCase()),
  'source is not a blocked, settled-candidate lane member on main');
  const selection = Object.hasOwn(entry, 'independent_attempts') ? selectedFrom(entry) : null;
  if (selection) {
    check(selection.repository === repository, 'source repository changed');
    verifyHistory(root, lane, entry);
  } else {
    check(entry.branch === `issue-${issue}`, 'source is not the original branch');
  }
  const checkout = captureCheckout(root, entry.branch);
  check(!selection || isDeepStrictEqual(checkout.identity, selection.identity), 'selected source checkout replaced');
  return { entry, selection, checkout, source: sourceBinding(root, lane, entry, repository, checkout, selection) };
}

export function inspectIndependentAttemptSource(root, lane, issue, repository) {
  return inspectSource(root, lane, issue, repository).source;
}

const FRESH_MS = 600_000;
function checkFresh(value, now) {
  const time = Date.parse(value);
  check(Number.isFinite(time) && value === new Date(time).toISOString() &&
    time <= now && now - time <= FRESH_MS, 'missing or stale custody evidence');
}

function checkApproval(approval, source, now) {
  check(isDeepStrictEqual(approval?.source, source) && approval.purpose === 'independent-attempt'
    && approval.approved === true && approval.external_delegation === false && approval.resource_conflict === false
    && text(approval.approval_ref) && text(approval.resource_evidence), 'missing authority or unresolved external resource ownership');
  checkFresh(approval.checked_at, now);
}

function observeRemote(observation, { issue, repository, branches }, publication) {
  check(typeof observation === 'function', 'authoritative remote observation required');
  const value = observation({ issue, repository, branches });
  check(value?.repository === repository && value.issue === issue && value.issueState === 'OPEN'
    && Array.isArray(value.failures) && value.failures.length === 0 && sha(value.base)
    && record(value.remoteBranches) && Array.isArray(value.prs), 'remote issue, ref or PR observation is incomplete');
  const branchesOnOrigin = Object.entries(value.remoteBranches);
  if (!publication) {
    check(branchesOnOrigin.length === 0 && value.prs.length === 0, 'an issue branch or PR is already published');
  } else {
    check(branchesOnOrigin.length === 1 && branchesOnOrigin[0][0] === publication.branch
      && branchesOnOrigin[0][1] === publication.remote_head, 'published branch differs from selected publication');
    check(publication.pr === null ? value.prs.length === 0 : value.prs.length === 1
      && value.prs[0]?.number === publication.pr && value.prs[0].branch === publication.branch
      && value.prs[0].headSha === publication.remote_head, 'competing or changed PR');
  }
  return value.base;
}

function verifyLocalBranches(root, issue, expected) {
  const family = branchFamily(issue);
  const allowed = new Set(expected);
  const refs = gitText(root, 'for-each-ref', '--format=%(refname:strip=2)', 'refs/heads')
    .split('\n').filter(name => family.test(name));
  const paths = readdirSync(attemptRoot(root)).filter(name => family.test(name));
  check(refs.every(name => allowed.has(name)) && paths.every(name => allowed.has(name)),
    'another local attempt, branch or worktree already exists');
  const privatePrototype = join(attemptRoot(root), `isolated-fix-back-${issue}`);
  const isolated = join(attemptRoot(root), 'isolated');
  check(!lstatSync(privatePrototype, { throwIfNoEntry: false })
    && (!lstatSync(isolated, { throwIfNoEntry: false }) || (canonicalDir(isolated)
      && !readdirSync(isolated).some(name => family.test(`isolated/${name}`)))),
  'private isolated prototype ownership requires reconciliation');
}

export function beginIndependentAttempt(root, lane, issue, { repository, observation, settlement, approval, now = Date.now() }) {
  const current = inspectSource(root, lane, issue, repository);
  const { entry, checkout, source } = current;
  const budget = entry.retry_recovery;
  check(entry.blocker?.type !== 'retry-time-exhausted' && (budget === undefined ||
    Number.isSafeInteger(budget?.used_ms) && budget.used_ms >= 0 && budget.used_ms < RECOVERY_BUDGET_MS),
  'exhausted or invalid recovery budget; operator reconciliation required');
  check(isDeepStrictEqual(settlement?.source, source) && settlement.state === 'settled'
    && text(settlement.evidence_ref), 'missing authenticated source settlement');
  checkCommandReview(source, settlement);
  checkFresh(settlement.checked_at, now);
  checkApproval(approval, source, now);
  const { independent_attempts: previous, ...previousEntry } = entry;
  const history = previous?.history ?? [];
  const number = history.length + 1;
  const branch = branchName(issue, number);
  const branches = [...history.map(item => item.entry.branch), entry.branch];
  verifyLocalBranches(root, issue, branches);
  check(!Object.values(lane.issues).some(member => member.issue !== issue && member.branch === branch),
    'branch is assigned to another lane member');
  const base = observeRemote(observation, { issue, repository, branches: [...branches, branch] });
  check(base === originMain(root), 'advertised main and local origin/main differ');
  check(isDeepStrictEqual(inspectSource(root, lane, issue, repository).source, source),
    'source changed during observation');
  check(base === originMain(root), 'origin/main changed before reserving checkout');
  const target = join(attemptRoot(root), branch);
  git(root, 'worktree', 'add', '--no-track', '-b', branch, target, base);

  const clean = captureCheckout(root, branch);
  check(clean.head === base && !clean.dirty && base === originMain(root)
    && isDeepStrictEqual(inspectSource(root, lane, issue, repository).source, source),
  'source or new checkout changed during reservation; preserve the new checkout for inspection');
  verifyLocalBranches(root, issue, [...branches, branch]);
  const selected = { id: randomUUID().replaceAll('-', ''), number, issue, lane_id: lane.lane_id, branch,
    repository, base, identity: clean.identity, created_at: new Date(now).toISOString() };
  const archived = { entry: previousEntry, checkout, selection: current.selection, settlement, approval };
  return structuredClone({ issue, branch, depends_on: entry.depends_on, ...(entry.addition ? { addition: entry.addition } : {}),
    ...(budget ? { retry_recovery: { used_ms: budget.used_ms, pending: {} } } : {}),
    blocker: null, attempts: {}, approvals: { merge: false }, facts: {},
    independent_attempts: { version: 1, history: [...history, archived], selected } });
}

export function requireIndependentPreflight(entry, contract, evidence) {
  const selected = selectedFrom(entry);
  check(contract?.issue === entry.issue && contract.base_sha === selected.base && digest(contract.sha256)
    && evidence?.attempt_id === selected.id && evidence.contract_sha256 === contract.sha256 && taskId(evidence.task_id)
    && entry.independent_attempts.history.every(({ entry: previous }) =>
      previous.facts?.preflight?.value?.sha256 !== contract.sha256 &&
      previous.facts?.preflight?.independent_attempt?.task_id !== evidence.task_id),
  'preflight must be fresh, registered and bound to the selected attempt and base');
  return structuredClone(evidence);
}

function checkImplementAssignment(entry, input) {
  const selected = selectedFrom(entry);
  const preflight = requireIndependentPreflight(entry, entry.facts?.preflight?.value, entry.facts?.preflight?.independent_attempt);
  check(input?.mode === 'implement' && input.lane_id === selected.lane_id && input.issue_number === selected.issue
    && input.branch === selected.branch && input.worktree === `.worktrees/${selected.branch}` && input.base_branch === 'main'
    && input.issue_url === `https://github.com/${selected.repository}/issues/${selected.issue}`
    && input.starting_head_sha === selected.base && input.preflight_sha256 === preflight.contract_sha256
    && input.existing_pr === null, 'implementation assignment differs from the selected attempt');
  return { selected, preflight };
}

export function requireIndependentDispatch(entry, input) {
  const { selected } = checkImplementAssignment(entry, input);
  check(!entry.blocker && !entry.facts?.['independent-admission'], 'selected attempt already blocked or admitted');
  return structuredClone(selected);
}

export function requireIndependentAdmission(entry, input, admission) {
  const { selected, preflight } = checkImplementAssignment(entry, input);
  check(admission?.attempt_id === selected.id && admission.profile === 'managed-linux'
    && admission.status === 'accepted' && taskId(admission.task_id)
    && admission.task_id !== preflight.task_id && admission.marker === managedMarker(input)
    && sha(admission.head_sha) && admission.head_sha !== selected.base
    && entry.independent_attempts.history.every(({ entry: previous }) => {
      const old = previous.facts?.['independent-admission']?.value;
      return old?.marker !== admission.marker && old?.task_id !== admission.task_id;
    }), 'implementation requires independent managed admission for the selected attempt');
  const captured = { ...structuredClone(admission), input: structuredClone(input) };
  const existing = entry.facts?.['independent-admission']?.value;
  check(!existing || isDeepStrictEqual(existing, captured), 'selected attempt already admitted a different execution');
  return captured;
}

export function guardIndependentAttempt(root, lane, issue, { observation, approval, head, publication, now = Date.now() }) {
  const entry = lane?.issues?.[issue];
  const selected = selectedFrom(entry);
  check(entry.issue === issue && lane.base_branch === 'main' && !entry.blocker && sha(head),
    'publication requires an unblocked selected attempt and an exact head');
  verifyRoot(root, selected.repository);
  verifyHistory(root, lane, entry);
  const archive = entry.independent_attempts.history.at(-1);
  const branches = entry.independent_attempts.history.map(item => item.entry.branch).concat(selected.branch);
  verifyLocalBranches(root, issue, branches);
  checkApproval(approval, archive.approval.source, now);
  check(approval.approval_ref === archive.approval.approval_ref &&
    Date.parse(approval.checked_at) > Date.parse(archive.approval.checked_at), 'publication requires refreshed custody for the same approval');
  check(!publication || (publication.branch === selected.branch && sha(publication.remote_head)
    && (publication.pr === null || positive(publication.pr))), 'invalid selected publication binding');
  const receipt = entry.facts?.['independent-admission']?.value;
  requireIndependentAdmission(entry, receipt?.input, receipt);
  const base = observeRemote(observation, { issue, repository: selected.repository, branches }, publication);
  check(base === originMain(root), 'advertised main and local origin/main differ');
  git(root, 'merge-base', '--is-ancestor', selected.base, base);
  git(root, 'merge-base', '--is-ancestor', selected.base, receipt.head_sha);
  git(root, 'merge-base', '--is-ancestor', receipt.head_sha, head);
  if (publication) git(root, 'merge-base', '--is-ancestor', publication.remote_head, head);
  const checkout = captureCheckout(root, selected.branch);
  check(checkout.head === head && !checkout.dirty && isDeepStrictEqual(checkout.identity, selected.identity),
    'selected checkout, clean state or publication head changed');
  verifyHistory(root, lane, entry);
  check(base === originMain(root) && isDeepStrictEqual(captureCheckout(root, selected.branch), checkout),
    'base or selected checkout changed during publication guard');
  return structuredClone(selected);
}
