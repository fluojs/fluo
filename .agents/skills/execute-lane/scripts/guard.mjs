// Publication checks are read-only. Inspect and accept-local record requirements. GitHub observations
// and command outcomes come from the trusted lead, never a worker or issue body.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  buildVerificationPlan, laneReviewKey, manifestPath, readVerificationManifest, receiptMatchesPlan,
  validateReceiptEvidence,
} from '../../../../tooling/ci/local-verification.mjs';
import { loadWorkspaceEnvironmentLock } from '../../../../tooling/ci/verification-environment.mjs';
import { collectIdentity } from '../../../../tooling/ci/verify-local.mjs';
import { verifyChangesetCoverage } from '../../../../tooling/release/changeset-coverage.mjs';
import { classifyReviewAxes, contractDigest, issueDigest, REVIEW_AXES } from '../../issue-preflight/scripts/contracts.mjs';
import { assertReviewSources, assertReviewTasks, reviewInputDigest } from '../../review-head/scripts/contracts.mjs';
import { hasRegistrationMarker } from '../../search-issue/scripts/issue-text.mjs';
import { readRegisteredAgents, validateDispatchRegistration } from './dispatch-targets.mjs';
import { selectFocusedCompanions, selectNodeImpact } from './focused-companions.mjs';
import { baseSource, git, gitBytes } from './git-source.mjs';
import { assertDistinctSuites, externalLog, verifyNodeCoverage } from './verify-node-evidence.mjs';
import { checkRegistration } from '../../../workflow-contracts/issue-approval.mjs';
import { readIntake } from './intake.mjs';
import { assertOwner, checkReviewFloor, issueBranch, recordLocalRequest, recordReviewFloor } from './ownership.mjs';

function requireMatch(condition, reason) {
  if (!condition) { throw new TypeError(reason); }
}

const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value) && /[1-9a-f]/u.test(value);
const text = value => typeof value === 'string' && Boolean(value.trim());
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function candidate(root, input, intake, cleaning) {
  const { branch, base, issue, repository, token } = input;
  requireMatch(issueBranch(issue.number, branch)
    && branch !== intake.baseBranch && sha(base), 'invalid branch or base');
  const cwd = resolve(root, '.worktrees', branch);
  requireMatch(realpathSync(cwd) === cwd && git(cwd, 'branch', '--show-current') === branch
    && git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir') === git(root, 'rev-parse', '--absolute-git-dir'),
  'wrong worktree');
  const owner = assertOwner(cwd, repository, issue.number, token);
  const head = git(cwd, 'rev-parse', 'HEAD');
  const upstream = git(root, 'rev-parse', '--verify', `refs/remotes/origin/${intake.baseBranch}^{commit}`);
  git(cwd, 'merge-base', '--is-ancestor', base, upstream);
  git(cwd, 'merge-base', '--is-ancestor', base, head);
  const mergeBase = git(cwd, 'merge-base', upstream, head);
  const paths = git(cwd, 'diff', '--no-renames', '--name-only', '-z', mergeBase, head, '--').split('\0').filter(Boolean);
  requireMatch((cleaning || paths.length) && !git(cwd, 'status', '--porcelain=v1', '--untracked-files=all'), 'empty or dirty change');
  const floor = input.axes ?? [];
  requireMatch(Array.isArray(floor) && floor.every(axis => REVIEW_AXES.includes(axis)), 'invalid review floor');
  const required = classifyReviewAxes(paths);
  const axes = REVIEW_AXES.filter(axis => required.includes(axis) || floor.includes(axis));
  const checks = selectFocusedCompanions(paths).map(({ argv }) => argv.join(' '));
  if (selectNodeImpact(paths, input.resourceImpact, cwd, baseSource(cwd, mergeBase)).impacted) {
    checks.push('pnpm test:node');
  }
  const binding = { repository, issue: issue.number, digest: issueDigest(issue), branch, base, mergeBase, head, axes, checks,
    attempt: hash(token), intake: intake.sha256 };
  return { cwd, owner, paths, axes, checks, binding, upstream, baseBranch: intake.baseBranch };
}

function verifyLocal(subject, local, accepted) {
  const { localRequest } = subject.owner;
  if (local === null && !localRequest) { return; }
  const { cwd, binding } = subject;
  requireMatch(text(local?.receiptPath), 'local verification required');
  const receiptPath = localRequest ? `.omo/verification/ci-parity/runner/${binding.head}-${localRequest}/receipt.json`
    : `.omo/verification/${binding.head}.json`;
  const path = resolve(cwd, receiptPath);
  requireMatch(local.receiptPath === receiptPath && realpathSync(path) === path,
    localRequest ? 'invalid local verification' : 'local verification required');
  const bytes = readFileSync(path);
  const receipt = JSON.parse(bytes);
  requireMatch(local.work_sha256 === accepted.work_sha256
    && isDeepStrictEqual(receipt.laneReview, { ...accepted, reviewAcceptedAt: local.reviewAcceptedAt })
    && laneReviewKey(receipt.laneReview) === localRequest,
  'invalid local verification');
  const identity = collectIdentity(cwd, binding.base);
  // Verify the exact image inputs as bytes; never import code from the issue branch.
  const blob = name => gitBytes(cwd, 'cat-file', 'blob', `${binding.head}:tooling/ci/${name}`);
  const recipe = { dockerfile: blob('Dockerfile'), installer: blob('verification-environment.mjs') };
  const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root: cwd, recipe,
    manifest: readVerificationManifest(manifestPath(cwd)), lock: loadWorkspaceEnvironmentLock(cwd),
    forceFull: receipt.forceFull ?? false });
  requireMatch(receiptMatchesPlan(receipt, identity, plan, recipe)
    && validateReceiptEvidence(receipt, { worktree: cwd, receiptPath, receiptSha256: local.receiptSha256 }, recipe).valid,
  'invalid local verification');
}

function verifyWork(subject, proof) {
  const { binding, axes, checks } = subject;
  requireMatch(isDeepStrictEqual(binding, proof?.binding), 'stale issue, checkout or attempt');
  requireMatch(Array.isArray(proof.checks) && proof.checks.length, 'failed or missing check');
  // A new outer binding alone must not confer this attempt on old worker outputs.
  const work = contractDigest(binding);
  const actual = new Set(proof.checks.map(check => check.command));
  const node = 'pnpm test:node';
  const needsCoverage = checks.includes(node) && !actual.has(node);
  for (const check of proof.checks) {
    requireMatch(text(check.command) && check.exitCode === 0 && check.signal === null && text(check.log),
      'failed or missing check');
    const substitute = needsCoverage && check.command === 'pnpm verify';
    const bytes = readFileSync(substitute ? externalLog(subject.cwd, check.log) : check.log);
    requireMatch(hash(bytes) === check.sha256, 'failed or missing check');
    if (substitute) {
      requireMatch(!actual.has(node), 'duplicate verify Node evidence');
      requireMatch(verifyNodeCoverage(bytes, subject.cwd, { head: binding.head, work, log: check.log }),
        'Missing pnpm verify Node evidence');
      actual.add(node);
    }
  }
  requireMatch(checks.every(command => actual.has(command)), 'missing required companion check');
  requireMatch(proof.checks.some(({ command }) => command !== node && command !== 'pnpm verify'), 'missing focused check');
  const policy = { sha256: binding.digest, active_axes: axes, work_sha256: work,
    review_input_sha256: contractDigest(proof.reviewInput ?? null) };
  const review = assertReviewTasks(proof.reviewTasks, { head_sha: binding.head, preflight_sha256: binding.digest,
    active_axes: axes, reviews: proof.reviews }, policy);
  requireMatch(review.verdict === 'pass', 'review did not pass');
  requireMatch(proof.checks.every(check => check.work_sha256 === work), 'stale check attempt');
  // Only the declared additional suite can follow the complete reviewed prefix.
  const scheduled = proof.reviewInput?.afterReviewNode;
  if (scheduled !== undefined) {
    requireMatch(proof.checks.at(-1).command === scheduled, 'review input does not match the final Node run');
    assertDistinctSuites(proof.checks);
  }
  reviewInputDigest(proof.reviewInput, scheduled === undefined ? proof.checks : proof.checks.slice(0, -1), subject);
  assertReviewSources(proof.reviewTasks, proof.reviews, proof.reviewInput.id);
  return { work_sha256: work, reviews_sha256: contractDigest(proof.reviews), headSha: binding.head, baseSha: binding.base };
}

function verifyRemote(action, input, subject, authority) {
  const { remote, issue, branch, repository } = input;
  const { head } = subject.binding;
  requireMatch(remote?.repository === repository && remote.branch === branch && remote.issue === issue.number
    && Array.isArray(remote.prs) && remote.prs.length <= 1 && (remote.tip === null || sha(remote.tip)),
  'ambiguous remote');
  const [pr] = remote.prs;
  if (remote.prs.length) {
    requireMatch(Number.isSafeInteger(pr?.number) && pr.number > 0 && pr.number === input.prNumber
      && pr.headBranch === branch && (pr.headSha === remote.tip || (action === 'cleanup' && remote.tip === null))
      && pr.baseBranch === subject.baseBranch
      && pr.repository === repository && pr.issue === issue.number, 'wrong PR');
  } else {
    requireMatch(input.prNumber === null, 'lost PR');
  }
  if (action === 'cleanup') {
    requireMatch(authority.cleanup_command_worktrees === true && pr?.state === 'MERGED'
      && sha(pr.mergeSha) && pr.headSha === head, 'cleanup requires an approved observed merge');
    requireMatch(git(subject.cwd, 'merge-base', pr.mergeSha, subject.upstream) === pr.mergeSha,
      'merge not on the base');
    return;
  }
  requireMatch(issue.state === 'OPEN' && (!pr || pr.state === 'OPEN'), 'not open');
  if (action === 'merge') {
    requireMatch(authority.pr_merge === true && pr?.headSha === head && pr.mergeable === 'MERGEABLE'
      && pr.unresolved === 0 && pr.draft === false && pr.verify?.headSha === head
      && pr.verify.conclusion === 'SUCCESS', 'merge requires authority and current green CI');
    return;
  }
  requireMatch(authority.pr_creation === true, 'publication not authorized');
  if (action === 'create-pr') {
    requireMatch(!pr && remote.tip === head && subject.owner.pushAttempted, 'duplicate or unconfirmed PR');
    return;
  }
  requireMatch(action === 'push' && remote.tip === input.expectedTip && remote.tip !== head, 'unexpected remote tip');
  if (remote.tip) {
    git(subject.cwd, 'merge-base', '--is-ancestor', remote.tip, head);
  } else {
    requireMatch(!subject.owner.pushAttempted || (subject.owner.retryPush && remote.delivery === 'not-sent'),
      'unconfirmed prior push');
  }
}

export function guard(root, action, input) {
  const { issue, ledger, repository, token } = input;
  requireMatch(text(issue?.title) && text(issue.body) && issue.repository === repository
    && Number.isSafeInteger(issue.number) && issue.number > 0 && sha(input.base), 'missing issue or base');
  const intake = readIntake(root, ledger, repository, issue.number);
  const digest = issueDigest(issue);
  checkRegistration(root, repository, issue.number, intake.registeredDigest, digest);
  if (!intake.registeredDigest && hasRegistrationMarker(issue.body)) {
    throw new TypeError('missing registration evidence; use the original search handoff');
  }
  for (const number of intake.dependencies) {
    const dependency = input.dependencies?.[number];
    requireMatch(dependency?.repository === repository && dependency.number === number && sha(dependency.mergeSha)
      && dependency.state === 'MERGED', 'unmet dependency');
    git(root, 'merge-base', '--is-ancestor', dependency.mergeSha, input.base);
  }
  validateDispatchRegistration(readRegisteredAgents(root));
  if (action === 'issue') {
    requireMatch(issue.state === 'OPEN', 'not open');
    git(root, 'merge-base', '--is-ancestor', input.base, `refs/remotes/origin/${intake.baseBranch}`);
    return { digest };
  }
  const subject = candidate(root, input, intake, action === 'cleanup');
  const { paths, binding, axes, checks, cwd } = subject;
  const selection = { axes, node: checks.includes('pnpm test:node') };
  if (action === 'inspect') {
    requireMatch(issue.state === 'OPEN', 'not open');
    recordReviewFloor(cwd, repository, issue.number, token, selection);
    return { binding, paths, axes, checks, work_sha256: contractDigest(binding) };
  }
  if (action !== 'cleanup') {
    checkReviewFloor(subject.owner.floor, selection);
    verifyChangesetCoverage(root, { base: binding.mergeBase, head: binding.head });
    const accepted = verifyWork(subject, input.proof);
    if (action === 'accept-local') {
      requireMatch(issue.state === 'OPEN', 'not open');
      const request = { ...accepted, reviewAcceptedAt: new Date().toISOString() };
      recordLocalRequest(cwd, repository, issue.number, token, laneReviewKey(request));
      return request;
    }
    verifyLocal(subject, input.proof.local, accepted);
  }
  verifyRemote(action, input, subject, intake.authority);
  requireMatch(isDeepStrictEqual(subject.owner, assertOwner(cwd, repository, issue.number, token))
    && git(cwd, 'rev-parse', 'HEAD') === binding.head && !git(cwd, 'status', '--porcelain=v1', '--untracked-files=all'),
  'checkout changed');
  return { action, head: binding.head, branch: binding.branch, pr: input.prNumber };
}

if (import.meta.main) {
  try {
    const result = guard(realpathSync('.'), process.argv[2], JSON.parse(readFileSync(0, 'utf8')));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
