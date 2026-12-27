import { isDeepStrictEqual } from 'node:util';
import { digest, exactKeys, isSha } from './contract.mjs';

/** @import {State, Request} from './publish.mjs' */

// The candidate reference commits to the original assignment, including
// dev:ino. Bind the exact history prefix and the owner that authorized its
// retirement without disclosing local paths to the transport.
function cleanupBinding(state, { owner, mergeSha, tree }) {
  const { candidate, last, firstFailure, purposeVersion, facts } = state;
  if (!candidate) { return digest({ mergeSha, tree }); }
  const { verification, review, local, localRequested } = facts;
  return digest({ candidate, last, firstFailure, purposeVersion, owner, mergeSha,
    verification, review, local, localRequested });
}

/** @param {State} state @param {Request & {creatingBranch?:boolean, owner?:import('./ownership.mjs').Owner,
 *   mergeSha?:string, tree?:string|null}} request
 * @param {import('./contract.mjs').Intake} intake */
export function operationFor(state, request, { repository, baseRef }) {
  const { action, head, creatingBranch } = request;
  const { issue, branch, facts } = state;
  // The stored link remains at the pre-push head until the receipt is recorded.
  // Creation has no link, and merge/cleanup must already target the linked head.
  const links = facts.links.filter(item => item.issue === issue);
  if (links.length !== (action === 'create-pr' ? 0 : 1)) { return null; }
  const [link] = links;
  if (link && (!exactKeys(link, ['issue', 'number', 'head']) || !isSha(link.head)
    || !Number.isSafeInteger(link.number) || link.number < 1
    || (action === 'push' ? link.head === head : link.head !== head))) {
    return null;
  }
  // Recompute from the observation on every comparison, never from pending.
  if (action === 'cleanup' && (!isSha(request.mergeSha)
    || (state.candidate ? !request.owner : !isSha(request.tree)))) { return null; }
  const custody = action === 'cleanup' ? cleanupBinding(state, request) : undefined;
  const effect = action === 'create-pr' && creatingBranch ? 'push' : action;
  const previous = link?.head ?? (creatingBranch ? null : head);
  const scope = digest({ intake: facts.intakeDigest, contract: facts.contract?.digest, owner: state.owner });
  const target = { repository, issue, branch, baseRef, action, effect, head, previous, number: link?.number ?? null, scope,
    ...(custody && { custody }) };
  return { ...target, key: digest(target) };
}

// A reservation and its marker still identify the exact authorizing owner
// and custody. Neither a new owner nor a new review changes a completed
// remote transition with the same approved target and old-ref condition.
export function effectKey({ facts }, { key, scope, custody, ...transition }) {
  return digest({ transition, intake: facts.intakeDigest, contract: facts.contract?.digest });
}

export function completed(state, operation) {
  const { action, key } = operation;
  const identity = effectKey(state, operation);
  const matches = receipt => receipt?.status === 'observed' && (receipt.key === key || receipt.effectKey === identity);
  return matches(state[action]) || Object.hasOwn(state.observed ?? {}, key)
    || Object.values(state.observed ?? {}).some(matches);
}

// A cleanup may be the only witness to an external merge. Without a
// checkout only a terminal receipt can distinguish older heads of that PR.
function recordedMerges(state, candidate) {
  const hasCandidate = isSha(candidate);
  const current = receipt => receipt?.status === 'observed' && receipt.link?.issue === state.facts.issue
    && (!hasCandidate || receipt.link.head === candidate);
  const merged = receipt => receipt?.mergeSha !== undefined && current(receipt);
  const latest = [];
  if (current(state.merge)) { latest.push(state.merge); }
  if (merged(state.cleanup)) { latest.push(state.cleanup); }
  const history = Object.values(state.observed ?? {}).filter(merged);
  return latest.concat(history.filter(({ link }) => hasCandidate || !latest.some(item =>
    item.link.number === link.number && item.link.head !== link.head)));
}

export function mergeConflict(state, { pr, head }) {
  const receipts = recordedMerges(state, state.candidate?.head ?? head);
  if (!receipts.length) { return false; }
  // Only a separately linked PR is independent work. Its tip cannot
  // supersede a recorded result on the same PR.
  const linked = state.facts.links.find(link => link.issue === state.facts.issue);
  const [recorded, ...others] = linked && linked.number === pr?.number
    ? receipts.filter(receipt => receipt.link.number === linked.number) : receipts;
  if (!recorded) { return false; }
  const { number, head: mergedHead } = recorded.link;
  return pr?.state !== 'MERGED' || pr.number !== number || pr.head !== mergedHead || pr.mergeSha !== recorded.mergeSha
    || others.some(item => !isDeepStrictEqual(item.link, recorded.link) || item.mergeSha !== recorded.mergeSha);
}

export function recordObservation(state, receipt) {
  const { pending, facts, revision } = state;
  const prior = state[pending.action];
  const observed = { ...state.observed };
  if (prior?.status === 'observed') { observed[prior.key] = prior; }
  observed[pending.key] = receipt;
  const links = receipt.link
    ? [...facts.links.filter(link => link.issue !== pending.issue), receipt.link] : facts.links;
  return { ...state, revision: revision + 1, pending: null, observed, [pending.action]: receipt,
    facts: { ...facts, links } };
}

// This is the lead-recorded observed result, not a pending operation or
// transport acknowledgement. A different prefix, owner or merge has a new key.
export function confirmedCleanup(state, owner, intake) {
  const { cleanup, candidate, pending, attempt, revision } = state;
  if (!owner || !candidate || !state.last || pending !== null || attempt || cleanup?.status !== 'observed') { return false; }
  const { head, number, mergeSha } = state.obs.pr;
  const operation = operationFor(state, { action: 'cleanup', head, revision, owner, mergeSha }, intake);
  if (state.observed && !isDeepStrictEqual(state.observed[cleanup.key], cleanup)) { return false; }
  return candidate.head === head && operation?.number === number && isDeepStrictEqual(cleanup, {
    status: 'observed', key: operation.key, link: { issue: state.issue, head, number }, mergeSha,
    ...(cleanup.effectKey !== undefined && { effectKey: effectKey(state, operation) }),
  });
}
