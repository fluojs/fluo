import { createContract, exactKeys, inScope, isDigest, isSha, parseIntake } from './contract.mjs';
import { linked, unmet } from './dependency.mjs';
import { mergeConflict } from './publication-operation.mjs';

/** @import {Entry, Intake} from './contract.mjs' */
/**
 * @typedef {{issue: number, number: number, head: string}} Link
 * @typedef {{number: number, head: string, state: string, baseRef: string, mergeSha?: string,
 *   verify?: {head: string, status: string}, mergeable?: string}} PullRequest
 * @typedef {{repository: string, issue: number, bodyDigest: string, issueState: string, pr: PullRequest | null}} Remote
 * @typedef {Remote & {proof?: {mergeSha: string, tip: string, included: boolean,
 *   effects: {id: string, passed: boolean}[]}}} Prerequisite
 * @typedef {Remote & {baseRef: string, baseSha: string | null, baseTip: string, head: string | null,
 *   tree: string | null, changedFiles: string[], ownership: string, clean: boolean, resources: boolean,
 *   dependencies: Prerequisite[], approvals: string[], failed?: boolean, changeset?: string,
 *   policyDigest?: string, localEnvironmentDigest?: string,
 *   recovery?: {failure: string, kind: 'cause-change' | 'external-recovery', evidence: string}}} Observation
 * @typedef {{head: string, tree: string, contractDigest: string, status: string, policyDigest?: string}} Receipt
 * @typedef {Receipt & {reviewDigest?: string, acceptanceDigest?: string, acceptancePath?: string}} Reviewed
 * @typedef {{version: number, issue: number, intakeDigest: string, links: Link[], contract: ReturnType<typeof createContract> | null,
 *   verification?: Receipt, review?: Reviewed, local?: Reviewed & {environmentDigest?: string}, localRequested?: boolean, paused?: boolean,
 *   pendingAttempt?: string, failedChecks?: Partial<Record<'verify'|'verify-local', string>>,
 *   cancelled?: boolean, blocker?: string, failure?: string, usedRetries?: number, retrospective?: string}} Facts
 * @typedef {{intake: Intake, entry: Entry, facts: Facts, obs: Observation,
 *   links: Map<number, Link>, approved: (action: string) => boolean}} Context
 * @typedef {'merged' | 'cancelled' | 'externally-closed'} Outcome
 * @typedef {{event: string, issue?: number}} Wake
 * @typedef {{action: string, status: string, owner: string | null, reason: string | null, wakeOn: Wake | null}} Proposal
 */

/** @param {string} action */
const ready = action => ({ action, status: 'ready', owner: 'lead', reason: null, wakeOn: null });
/** @param {string} reason */
const blocked = (reason, action = 'blocked') => ({
  action, reason, status: 'blocked', owner: 'lead', wakeOn: { event: reason },
});
/** @param {string} reason @param {Wake} [wakeOn] */
const wait = (reason, wakeOn = { event: reason }) => ({
  action: 'wait', reason, status: 'waiting', owner: 'lead', wakeOn,
});

/** @param {Context} context */
function drift({ intake, entry, facts, obs }) {
  if (obs.bodyDigest !== entry.bodyDigest) {
    return 'body-drift';
  }
  // baseSha is the pinned ancestor verified on both refs, not the moving tip.
  if (obs.baseRef !== intake.baseRef || obs.baseSha !== intake.baseSha) {
    return 'base-drift';
  }
  const { contract } = facts;
  if (contract) {
    const { digest, issue, intakeDigest, ...terms } = contract;
    if (issue !== entry.issue || intakeDigest !== intake.intakeDigest
      || createContract(intake, issue, terms).digest !== digest) {
      return 'contract-drift';
    }
  }
  return obs.changedFiles.every(path => inScope(contract ?? entry, path)) ? null : 'scope-drift';
}

/** @param {Context} context */
function recoveryGate({ intake, facts, obs }) {
  if (facts.failure === undefined) {
    return null;
  }
  if (facts.usedRetries === undefined || !Number.isSafeInteger(facts.usedRetries)
    || facts.usedRetries < 0 || facts.usedRetries >= intake.retryBudget) {
    return blocked('retry-budget');
  }
  const proof = obs.recovery;
  if (!isDigest(facts.failure) || proof?.failure !== facts.failure || !exactKeys(proof, ['failure', 'kind', 'evidence'])
    || !['cause-change', 'external-recovery'].includes(proof.kind)
    || !isDigest(proof.evidence) || proof.evidence === facts.failure) {
    return blocked('recovery-evidence');
  }
  return null;
}

/** @param {Facts['local']} local @param {Reviewed} review @param {Observation} obs */
export function satisfiesLocal(local, review, obs) {
  return local?.status === 'passed' && local.head === obs.head && local.tree === obs.tree
    && local.contractDigest === review.contractDigest && local.policyDigest === review.policyDigest
    && local.reviewDigest === review.reviewDigest && local.environmentDigest === obs.localEnvironmentDigest
    && (local.acceptanceDigest === undefined || local.acceptanceDigest === review.acceptanceDigest)
    && (local.acceptancePath === undefined || local.acceptancePath === review.acceptancePath);
}

/** @param {Context} context */
function candidateInput({ obs, facts }) {
  const { contract } = facts;
  if (!contract) {
    return null;
  }
  if (obs.head === null && obs.tree === null && obs.changedFiles.length === 0 && !obs.pr) {
    return null;
  }
  if (!isSha(obs.head) || !isSha(obs.tree) || !obs.changedFiles.length) {
    return blocked('candidate-unavailable');
  }
  if (obs.changeset !== 'present' && obs.changeset !== 'not-required') {
    return blocked('changeset-missing');
  }
  // These are projections of admitted receipts, not worker-supplied verdicts.
  const required = ['head', 'tree', 'contractDigest', 'status'];
  const reviewed = ['policyDigest', 'reviewDigest', 'acceptanceDigest', 'acceptancePath'];
  const { verification, review, local } = facts;
  if ((verification !== undefined && !exactKeys(verification, required, ['policyDigest']))
    || (review !== undefined && !exactKeys(review, required, reviewed))
    || (local !== undefined && !exactKeys(local, required, [...reviewed, 'environmentDigest']))) {
    return blocked('invalid-receipt');
  }
  return null;
}

/** @param {Context} context */
function candidateGate({ obs, facts }) {
  if (!facts.contract) { return ready('preflight'); }
  if (obs.head === null) { return ready('implement'); }
  const { verification, review, local } = facts;
  /** @param {Receipt | undefined} receipt @returns {receipt is Receipt} */
  const current = receipt => receipt?.head === obs.head && receipt.tree === obs.tree
    && receipt.contractDigest === facts.contract?.digest;
  if (!current(verification) || facts.failedChecks?.verify) {
    return ready('verify');
  }
  if (verification.status !== 'passed') {
    return blocked('verification-failed');
  }
  if (!isDigest(obs.policyDigest)) {
    return blocked('review-policy');
  }
  if (!current(review) || review.policyDigest !== obs.policyDigest
    || (review.acceptancePath !== undefined && (typeof review.acceptancePath !== 'string' || !isDigest(review.acceptanceDigest)))
    || (review.acceptanceDigest !== undefined && (!isDigest(review.acceptanceDigest) || !isDigest(review.reviewDigest)))
    || (review.reviewDigest !== undefined && !isDigest(review.reviewDigest))) {
    return ready('review');
  }
  if (review.status !== 'passed') {
    return blocked(review.status === 'needs-human-check' ? 'needs-human-check' : 'review-blocked');
  }
  // A new review cannot resolve a failure on the same candidate. Only a
  // success must additionally match the policy, review acceptance and runtime.
  const failed = facts.failedChecks?.['verify-local'];
  if ((current(local) && local.status !== 'passed') || (failed && !facts.localRequested)) {
    return blocked('local-failed');
  }
  return facts.localRequested && (failed || !satisfiesLocal(local, review, obs)) ? ready('verify-local') : null;
}

/** @param {Context} context */
function publication({ obs, approved }) {
  const { pr, head } = obs;
  if (!pr || pr.head !== head) {
    return approved('publish') ? ready(pr ? 'push' : 'create-pr') : blocked('publish-approval');
  }
  if (pr.verify?.head !== head || pr.verify.status === 'pending') {
    return wait('ci');
  }
  if (!exactKeys(pr.verify, ['head', 'status']) || pr.verify.status !== 'passed') {
    return blocked('ci-failed');
  }
  if (pr.mergeable === 'CONFLICTING') {
    return blocked('conflict');
  }
  if (pr.mergeable !== 'MERGEABLE') {
    return wait('mergeability');
  }
  return approved('merge') ? ready('merge') : blocked('merge-approval');
}

/** @param {Context} context @param {Outcome} outcome */
function postWork({ facts, obs, approved }, outcome) {
  if (obs.pr?.state === 'OPEN') { return blocked('preserve-work'); }
  /** @param {Receipt | undefined} receipt */
  const failed = receipt => receipt && receipt.status !== 'passed' && receipt.head === obs.head
    && receipt.tree === obs.tree && receipt.contractDigest === facts.contract?.digest;
  if (failed(facts.verification)) { return blocked('verification-failed'); }
  if (failed(facts.local)) { return blocked('local-binding'); }
  if (obs.resources !== false) {
    if (outcome !== 'merged' || obs.resources !== true || (obs.head !== null && obs.head !== obs.pr?.head)) {
      return blocked('preserve-work');
    }
    return approved('cleanup') ? ready('cleanup') : blocked('cleanup-approval');
  }
  return facts.retrospective === outcome
    ? { ...ready('finished'), status: 'finished', owner: null }
    : ready('retrospective');
}

/** @param {Context} context @param {Outcome | null} outcome */
function prerequisites(context, outcome) {
  const { entry, facts, obs, approved } = context;
  if (facts.pendingAttempt !== undefined) { return wait('attempt-pending'); }
  if (facts.blocker) { return blocked(facts.blocker); }
  if (facts.paused) {
    return { ...wait('paused', { event: 'resume' }), status: 'paused' };
  }
  if (obs.ownership === 'running') {
    return { ...wait('running', { event: 'exit' }), status: 'running' };
  }
  if (obs.ownership !== 'idle' || obs.clean !== true) {
    return blocked(obs.ownership === 'idle' ? 'dirty-worktree' : 'ownership');
  }
  if (!approved('admit') || !approved('work')) {
    return blocked('work-approval');
  }
  const changed = drift(context);
  if (changed) { return blocked(changed, 'recontract'); }
  if (outcome) { return null; }
  for (const edge of entry.dependencies) {
    const matches = obs.dependencies.filter(dep => dep?.issue === edge.issue);
    const reason = unmet(edge, matches.length === 1 ? matches[0] : null, context);
    if (reason) {
      return wait(reason, { issue: edge.issue, event: 'dependency' });
    }
  }
  return candidateInput(context);
}

/**
 * Pure proposal. Only the lead supplies links, live grant bindings and checked receipts.
 * @param {string} text @param {Facts} facts @param {Observation} obs
 */
export function decideNext(text, facts, obs) {
  const gate = prepareDecision({ text, facts, active: obs.approvals }, obs);
  return 'resolve' in gate ? gate.resolve(facts) : gate;
}

// Stop before consulting any receipts when work itself is inadmissible. The
// caller supplies the authoritative projection once, before review or CI.
/** @param {{text:string, facts:Facts, active:string[], pending?:object|null}} state @param {Observation} obs */
export function prepareDecision(state, obs) {
  const { text, facts, active, pending } = state;
  const intake = parseIntake(text, obs.repository);
  const entry = intake.issues.find(member => member.issue === facts.issue);
  if (!exactKeys(facts, ['version', 'issue', 'intakeDigest', 'links', 'contract'],
    ['verification', 'review', 'local', 'localRequested', 'paused', 'cancelled', 'blocker', 'failure', 'usedRetries',
      'retrospective', 'pendingAttempt', 'failedChecks'])
    || (facts.pendingAttempt !== undefined && !isDigest(facts.pendingAttempt))
    || (facts.failedChecks !== undefined && (!isDigest(facts.failure) || !exactKeys(facts.failedChecks, [], ['verify', 'verify-local'])
      || !Object.keys(facts.failedChecks).length || !Object.values(facts.failedChecks).every(isDigest)))
    || facts.version !== 5 || !entry || !Array.isArray(facts.links)
    || (facts.contract !== null && (typeof facts.contract !== 'object' || Array.isArray(facts.contract)))
    || [facts.paused, facts.cancelled, facts.localRequested].some(option => option !== undefined && typeof option !== 'boolean')
    || (facts.blocker !== undefined && (typeof facts.blocker !== 'string' || !facts.blocker.trim()))) {
    throw new TypeError('v5: invalid issue facts');
  }
  /** @param {Proposal} decision @param {Outcome | null} [outcome] */
  const result = (decision, outcome = null) => ({
    issue: entry.issue, outcome, ...decision,
    evidence: { intakeDigest: intake.intakeDigest, head: obs.head, pr: obs.pr?.number ?? null },
  });
  if (facts.intakeDigest !== intake.intakeDigest) {
    return result(blocked('stale-intake'));
  }
  if (obs.failed || !exactKeys(obs, ['repository', 'issue', 'issueState', 'bodyDigest', 'baseRef', 'baseSha',
    'baseTip', 'head', 'tree', 'changedFiles', 'pr', 'dependencies', 'ownership', 'clean', 'resources', 'approvals'],
    ['failed', 'changeset', 'policyDigest', 'localEnvironmentDigest', 'recovery'])
    || (obs.localEnvironmentDigest !== undefined && !isDigest(obs.localEnvironmentDigest))
    || obs.issue !== facts.issue || !isSha(obs.baseTip) || !['OPEN', 'CLOSED'].includes(obs.issueState)
    || typeof obs.resources !== 'boolean' || !Array.isArray(obs.changedFiles) || !Array.isArray(obs.dependencies)
    || !Array.isArray(obs.approvals) || new Set(obs.approvals).size !== obs.approvals.length
    || !obs.approvals.every(isDigest) || !Array.isArray(active) || !active.every(isDigest)
    || new Set(active).size !== active.length) {
    return result(blocked('observation-failed'));
  }
  const links = new Map();
  const numbers = new Set();
  for (const link of facts.links) {
    if (!exactKeys(link, ['issue', 'number', 'head']) || !intake.issues.some(member => member.issue === link.issue)
      || links.has(link.issue) || numbers.has(link.number) || !Number.isSafeInteger(link.number)
      || link.number < 1 || !isSha(link.head)) {
      throw new TypeError('v5: invalid PR link');
    }
    links.set(link.issue, link);
    numbers.add(link.number);
  }
  /** @param {string} action */
  const approved = action => intake.approvals.some(grant => grant.issue === entry.issue
    && grant.action === action && obs.approvals.includes(grant.binding) && active.includes(grant.binding));
  const context = { intake, entry, facts, obs, links, approved };
  const { pr } = obs;
  if (mergeConflict(state, obs)) { return result(blocked('remote-conflict')); }
  if (!linked(pr, entry.issue, context) || (pr && !['OPEN', 'MERGED', 'CLOSED'].includes(pr.state))) {
    return result(blocked('pr-mismatch'));
  }
  if (pr?.state === 'CLOSED' && obs.issueState === 'OPEN') {
    return result(blocked('pr-closed'));
  }
  const outcome = pr?.state === 'MERGED' ? 'merged' : facts.cancelled === true ? 'cancelled'
    : obs.issueState === 'CLOSED' ? 'externally-closed' : null;
  if (pending !== undefined && pending !== null) { return result(wait('publication-pending'), outcome); }
  const hold = prerequisites(context, outcome);
  if (hold) { return result(hold, outcome); }
  return {
    intake,
    // No path from this gate can grant execution, cleanup or publication.
    retired: outcome === 'merged' && obs.resources === false,
    /** @param {string} reason */
    deny: reason => result(blocked(reason), outcome),
    /** @param {Facts} admitted */
    resolve(admitted) {
      const current = { ...context, facts: admitted };
      const recovery = recoveryGate(current);
      if (recovery) { return result(recovery, outcome); }
      if (!outcome) { return result(candidateGate(current) ?? publication(current)); }
      return result(admitted.failedChecks ? blocked('verification-required') : postWork(current, outcome), outcome);
    },
  };
}
