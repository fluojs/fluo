import { createContract, exactKeys, inScope, isDigest, isSha, parseIntake } from './contract.mjs';

/** @import {Dependency, Entry, Intake} from './contract.mjs' */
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
 * @typedef {Receipt & {reviewDigest?: string}} Reviewed
 * @typedef {{version: number, issue: number, intakeDigest: string, links: Link[], contract: ReturnType<typeof createContract> | null,
 *   verification?: Receipt, review?: Reviewed, local?: Reviewed & {environmentDigest?: string}, localRequested?: boolean, paused?: boolean,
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

// The operation ledger designates a PR *after* publication. A branch lookup,
// issue number or an old lane's PR cannot designate the current lane's change.
/** @param {PullRequest | null} pr @param {number} issue @param {Context} context */
function linked(pr, issue, context) {
  const link = context.links.get(issue);
  return pr === null ? !link : link
    && exactKeys(pr, ['number', 'state', 'head', 'baseRef'], ['mergeSha', 'verify', 'mergeable'])
    && (pr.state === 'MERGED' ? isSha(pr.mergeSha) : pr.mergeSha === undefined)
    && pr.number === link.number && pr.head === link.head && pr.baseRef === context.intake.baseRef;
}

/** @param {Dependency} edge @param {Prerequisite | null} observed @param {Context} context */
function unmet(edge, observed, context) {
  const { intake, obs } = context;
  const prior = intake.issues.find(entry => entry.issue === edge.issue);
  if (!prior || !observed || !exactKeys(observed, ['repository', 'issue', 'bodyDigest', 'issueState', 'pr'], ['proof'])
    || observed.repository !== intake.repository || observed.bodyDigest !== prior.bodyDigest
    || !['OPEN', 'CLOSED'].includes(observed.issueState)) {
    return 'dependency-observation';
  }
  const { pr, proof } = observed;
  const merged = pr?.state === 'MERGED' && linked(pr, edge.issue, context);
  if (edge.kind === 'after-terminal') {
    return merged || observed.issueState === 'CLOSED' ? null : 'dependency-terminal';
  }
  if (!merged) {
    return 'dependency-merge';
  }
  if (proof?.included !== true || !exactKeys(proof, ['included', 'tip', 'mergeSha', 'effects'])
    || proof.mergeSha !== pr.mergeSha || proof.tip !== obs.baseTip) {
    return 'dependency-inclusion';
  }
  // An ancestor can still have been reverted. Require every named effect on
  // this same tip, not an old success or an unchecked subset.
  const checks = proof.effects;
  if (!Array.isArray(checks) || checks.length !== edge.effects.length
    || !checks.every(check => exactKeys(check, ['id', 'passed']) && check.passed === true)
    || !edge.effects.every(id => checks.some(check => check.id === id))) {
    return 'dependency-effect';
  }
  return null;
}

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

/** @param {Context} context */
function candidateGate({ obs, facts }) {
  const { contract } = facts;
  if (!contract) {
    return ready('preflight');
  }
  if (obs.head === null && obs.tree === null && obs.changedFiles.length === 0 && !obs.pr) {
    return ready('implement');
  }
  if (!isSha(obs.head) || !isSha(obs.tree) || !obs.changedFiles.length) {
    return blocked('candidate-unavailable');
  }
  if (obs.changeset !== 'present' && obs.changeset !== 'not-required') {
    return blocked('changeset-missing');
  }
  // These are projections of admitted receipts, not worker-supplied verdicts.
  const required = ['head', 'tree', 'contractDigest', 'status'];
  const { verification, review, local } = facts;
  if ((verification !== undefined && !exactKeys(verification, required, ['policyDigest']))
    || (review !== undefined && !exactKeys(review, required, ['policyDigest', 'reviewDigest']))
    || (local !== undefined && !exactKeys(local, required, ['policyDigest', 'reviewDigest', 'environmentDigest']))) {
    return blocked('invalid-receipt');
  }
  /** @param {Receipt | undefined} receipt @returns {receipt is Receipt} */
  const current = receipt => receipt?.head === obs.head && receipt.tree === obs.tree
    && receipt.contractDigest === contract.digest;
  if (!current(verification)) {
    return ready('verify');
  }
  if (verification.status !== 'passed') {
    return blocked('verification-failed');
  }
  if (!isDigest(obs.policyDigest)) {
    return blocked('review-policy');
  }
  if (!current(review) || review.policyDigest !== obs.policyDigest
    || (review.reviewDigest !== undefined && !isDigest(review.reviewDigest))) {
    return ready('review');
  }
  if (review.status !== 'passed') {
    return blocked(review.status === 'needs-human-check' ? 'needs-human-check' : 'review-blocked');
  }
  // A new review cannot resolve a failure on the same candidate. Only a
  // success must additionally match the policy, review acceptance and runtime.
  if (current(local) && local.status !== 'passed') {
    return blocked('local-failed');
  }
  const satisfiesRequest = current(local) && local.policyDigest === review.policyDigest
    && local.reviewDigest === review.reviewDigest && local.environmentDigest === obs.localEnvironmentDigest;
  return facts.localRequested && !satisfiesRequest ? ready('verify-local') : null;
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
  if (obs.pr?.state === 'OPEN') {
    return blocked('preserve-work');
  }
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
function next(context, outcome) {
  const { entry, facts, obs, approved } = context;
  if (facts.blocker) {
    return blocked(facts.blocker);
  }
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
  if (changed) {
    return blocked(changed, 'recontract');
  }
  if (outcome) {
    return recoveryGate(context) ?? postWork(context, outcome);
  }
  for (const edge of entry.dependencies) {
    const matches = obs.dependencies.filter(dep => dep?.issue === edge.issue);
    const reason = unmet(edge, matches.length === 1 ? matches[0] : null, context);
    if (reason) {
      return wait(reason, { issue: edge.issue, event: 'dependency' });
    }
  }
  return recoveryGate(context) ?? candidateGate(context) ?? publication(context);
}

/**
 * Pure proposal. Only the lead supplies links, live grant bindings and checked receipts.
 * @param {string} text @param {Facts} facts @param {Observation} obs
 */
export function decideNext(text, facts, obs) {
  const intake = parseIntake(text, obs.repository);
  const entry = intake.issues.find(member => member.issue === facts.issue);
  if (!exactKeys(facts, ['version', 'issue', 'intakeDigest', 'links', 'contract'],
    ['verification', 'review', 'local', 'localRequested', 'paused', 'cancelled', 'blocker', 'failure', 'usedRetries', 'retrospective'])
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
    || !obs.approvals.every(isDigest)) {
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
    && grant.action === action && obs.approvals.includes(grant.binding));
  const context = { intake, entry, facts, obs, links, approved };
  const { pr } = obs;
  if (!linked(pr, entry.issue, context) || (pr && !['OPEN', 'MERGED', 'CLOSED'].includes(pr.state))) {
    return result(blocked('pr-mismatch'));
  }
  if (pr?.state === 'CLOSED' && obs.issueState === 'OPEN') {
    return result(blocked('pr-closed'));
  }
  const outcome = pr?.state === 'MERGED' ? 'merged' : facts.cancelled === true ? 'cancelled'
    : obs.issueState === 'CLOSED' ? 'externally-closed' : null;
  return result(next(context, outcome), outcome);
}
