import { isDeepStrictEqual } from 'node:util';
import { digest, isDigest } from './contract.mjs';
import { prepareDecision } from './decision.mjs';
import { readEvent, requireEvidence } from './evidence.mjs';
import { checkoutIdentity } from './ownership.mjs';
import { completed, confirmedCleanup, operationFor } from './publication-operation.mjs';
import { admittedCredit } from './verification-credit.mjs';

export const candidateApproval = ({ id, input }, { head, tree }) => digest({ id, input, head, tree, action: 'verify' });

export function hasHistory(state) {
  return Boolean(state.committed?.attempt || state.last || state.firstFailure || state.candidate || state.facts.failedChecks);
}

// The first input may carry debt from outside this execution chain. Every
// subsequent input must start at exactly the preceding settled cost.
export function settledCost(start, close) {
  const debit = start.recovery && close.checks?.length ? 1 : 0;
  return (start.usedRetries ?? 0) + debit;
}

export function attemptCommit({ last, firstFailure }, spent) {
  return { tip: digest({ last, firstFailure }), spent };
}

export function matchesStart(state, start) {
  if (!isDeepStrictEqual(start.previous, state.last ?? null)) { return false; }
  if (start.previous === null) { return !state.committed?.attempt && !state.firstFailure; }
  return isDeepStrictEqual(state.committed?.attempt, attemptCommit(state, start.usedRetries ?? 0));
}

function matchesCandidate({ start, result }, candidate, ref) {
  const { target, input, approval } = result;
  return candidate?.id === start.id && start.action === 'implement' && start.head === start.base
    && isDeepStrictEqual(candidate.ref, ref) && candidate.head === target.head && candidate.tree === target.tree
    && target.parents === start.head && !target.dirty && result.checked.status === 'complete'
    && result.close.assignmentDigest === start.assignmentDigest
    && approval === candidateApproval({ id: start.id, input }, target);
}

// The index may be partial or absent. Keep only the newest decisive
// event of each stage. A proof permits a new attempt;
// only an explicitly eligible, attributable pass discharges its obligation.
function history(state, owner, gate) {
  const { facts, candidate, firstFailure, last, obs } = state;
  if (!hasHistory(state)) { return { facts }; }
  const spent = state.committed?.attempt?.spent;
  if (!owner || !last || !Number.isSafeInteger(spent) || spent < 0
    || !isDeepStrictEqual(state.committed.attempt, attemptCommit(state, spent))) { return null; }
  if (gate.retired && !confirmedCleanup(state, owner, gate.intake)) { return null; }
  const absent = gate.retired && obs.head === null && obs.tree === null;
  if (candidate && !absent && (candidate.head !== obs.head || candidate.tree !== obs.tree)) { return null; }
  // Only an observed cleanup key covers the immutable candidate and every
  // later event. All other reads require the actual checkout at its owner path.
  let identity = gate.retired ? undefined : checkoutIdentity(owner.checkout);
  const pending = new Set(candidate ? ['verify', 'verify-local'] : ['implement']);
  const replacements = [];
  const failedChecks = {};
  const next = { ...facts };
  let latest;
  let inherited;
  let earliestFailure;
  let expected = spent;
  let target;
  let cursor = last;
  while (cursor) {
    const ref = cursor;
    const event = readEvent(owner, ref, pending.has('verify') && Boolean(facts.review?.acceptanceDigest));
    const { start, result } = event;
    if (settledCost(start, result.close) !== expected || !isDeepStrictEqual(start.previous, result.previous)) { return null; }
    expected = start.usedRetries ?? 0;
    if (!Number.isSafeInteger(expected) || expected < 0) { return null; }
    identity ??= start.checkoutIdentity;
    requireEvidence(identity && identity === start.checkoutIdentity, 'mismatched owner or attempt');
    const { action } = start;
    const failed = result.checked.status === 'failed';
    const passed = result.status === 'passed';
    cursor = result.previous;
    if (failed) { earliestFailure = ref; }
    // Only an identity absent from the chain can introduce new external
    // debt. Known failures are restored below only if still outstanding.
    if (next.failure && (next.failure === start.recovery?.failure || (failed && next.failure === ref.sha256))) {
      delete next.failure;
    }
    // The candidate closes implementation debt, not evidence retention.
    // Older worker originals still have to authenticate the first failure.
    if (target) { continue; }
    if (candidate && result.status !== 'candidate') {
      if (!isDeepStrictEqual(start.candidate, candidate)) { return null; }
      replacements.push(event);
    }
    // A recovery without a stage index can predate all local failures.
    // Its first assignment identifies the stage, not a later cross-stage retry.
    if (start.recovery && !start.failedChecks && !failed && !result.eligible
      && result.status !== 'candidate' && pending.has(action)) {
      inherited = start.recovery.failure;
      if (candidate) { failedChecks[action] = inherited; }
    }
    if (!failed && !passed && result.status !== 'candidate') { continue; }
    if (start.contractDigest !== facts.contract?.digest || !isDeepStrictEqual(start.contract, facts.contract)
      || start.intakeDigest !== facts.intakeDigest || start.branch !== state.branch) { return null; }
    if (result.status === 'candidate') {
      if (!matchesCandidate(event, candidate, ref)) { return null; }
      target = result.target;
      continue;
    }
    if (candidate ? start.head !== candidate.head || start.tree !== candidate.tree
      : start.candidate !== undefined || start.head !== start.base) { return null; }
    if (passed) {
      if (result.checked.status !== 'complete' || result.close.completed !== true || result.target.dirty
        || result.target.head !== start.head || result.target.tree !== start.tree
        || typeof result.eligible !== 'boolean' || action === 'implement') { return null; }
      if (result.eligible) { pending.delete(action); }
    } else if (pending.delete(action)) {
      requireEvidence(facts.failure, 'missing failure');
      latest ??= ref.sha256;
      if (action === 'implement') { continue; }
      failedChecks[action] = ref.sha256;
      const field = action === 'verify' ? 'verification' : 'local';
      const receipt = facts[field];
      if (receipt?.status === 'failed' && receipt.head === start.head && receipt.tree === start.tree
        && receipt.contractDigest === start.contractDigest) { delete next[field]; }
    }
  }
  if (candidate && (!target || !isDeepStrictEqual(earliestFailure, firstFailure ?? undefined))) { return null; }
  if (Object.entries(facts.failedChecks ?? {}).some(([stage, failure]) => failedChecks[stage] !== failure)) { return null; }
  const outstanding = latest ?? inherited;
  if (outstanding) {
    if (facts.failure !== undefined && facts.failure !== outstanding) { return null; }
    next.failure = outstanding;
    if (candidate) { next.failedChecks = failedChecks; }
  }
  if (outstanding || earliestFailure || spent || facts.usedRetries !== undefined) { next.usedRetries = spent; }
  const admitted = admittedCredit(next, replacements);
  // A merge skips normal candidate selection, but a new cleanup still consumes
  // current review authority. An already observed cleanup has its own sealed key.
  if (candidate && obs.pr?.state === 'MERGED') {
    if (admitted.verification?.status !== 'passed' || admitted.review?.status !== 'passed') { return null; }
    if (!gate.retired && (!isDigest(obs.policyDigest) || admitted.review.policyDigest !== obs.policyDigest)) { return null; }
  }
  return { facts: admitted, target };
}

export function evaluate(state, owner, obs) {
  const { facts } = state;
  const gate = prepareDecision(state, obs);
  if (!('resolve' in gate)) { return { decision: gate, facts }; }
  if (owner && (state.owner !== owner.epoch || state.issue !== owner.issue || facts.issue !== owner.issue
    || state.lane !== owner.lane || gate.intake.lane !== owner.lane || owner.repository !== obs.repository
    || !isDigest(state.purposeVersion))) { return { facts, decision: gate.deny('lane binding') }; }
  const current = history({ ...state, obs }, owner, gate);
  if (!current) { return { facts, decision: gate.deny('unverified-history') }; }
  const decision = gate.resolve(current.facts);
  // Proposals have no branch tip. Only the writer can distinguish an
  // initial push from the subsequent PR creation.
  if (['push', 'merge', 'cleanup'].includes(decision.action)) {
    const operation = operationFor(state, { action: decision.action, owner, head: obs.head,
      tree: obs.tree, mergeSha: obs.pr?.mergeSha }, gate.intake);
    if (operation && completed(state, operation)) { return { ...current, decision: gate.deny('remote-conflict') }; }
  }
  return { ...current, decision };
}
