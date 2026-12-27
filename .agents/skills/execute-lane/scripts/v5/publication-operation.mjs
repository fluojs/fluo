import { isDeepStrictEqual } from 'node:util';
import { digest, exactKeys, isDigest, isSha } from './contract.mjs';

/** @import {State, Request} from './publish.mjs' */

// This index belongs to the issue store, not the link/receipt projection.
// A completion consumes preceding hops, not earlier merge identities.
function publications({ committed, facts }) {
  const saved = committed?.publication;
  return saved?.issue === facts.issue && saved.intake === facts.intakeDigest ? saved.byNumber : {};
}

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
 *   mergeSha?:string, tree?:string|null, retired?:{after?:string}}} request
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
  const cursor = publications(state)[link?.number];
  const after = request.retired ? request.retired.after : cursor && digest(cursor);
  const target = { repository, issue, branch, baseRef, action, effect, head, previous, number: link?.number ?? null, scope,
    ...(custody && { custody }), ...(after && { after }) };
  return { ...target, key: digest(target) };
}

// A reservation and its marker still identify the exact authorizing owner
// and custody. Neither a new owner nor a new review changes a completed
// remote transition with the same approved target and old-ref condition.
export function effectKey({ facts }, { key, scope, custody, after, ...transition }) {
  return digest({ transition, intake: facts.intakeDigest, contract: facts.contract?.digest });
}

export function completed(state, operation) {
  const { action, key } = operation;
  const identity = effectKey(state, operation);
  const matches = receipt => receipt?.status === 'observed' && (receipt.key === key || receipt.effectKey === identity);
  return Object.hasOwn(state.committed?.effects ?? {}, identity)
    || matches(state[action]) || Object.hasOwn(state.observed ?? {}, key)
    || Object.values(state.observed ?? {}).some(matches);
}

// A cleanup may be the only witness to an external merge. A checkout
// observation never selects which of these results still exist.
export function mergeConflict(state, { pr, head, tree, issueState }) {
  const { facts, pending, push } = state;
  const link = facts.links.find(item => item.issue === facts.issue);
  const cursors = publications(state);
  const byNumber = new Map();
  for (const [number, { head, mergeSha, earlier }] of Object.entries(cursors)) {
    const results = new Map(Object.entries(earlier ?? {}));
    results.set(head, mergeSha);
    byNumber.set(Number(number), results);
  }
  let hasRecordedEffect = false;
  for (const receipt of [state.merge, state.cleanup, ...Object.values(state.observed ?? {})]) {
    if (receipt?.status !== 'observed' || receipt.link?.issue !== facts.issue) { continue; }
    const { number, head: mergedHead } = receipt.link;
    if (number === link?.number && isDigest(receipt.key)) { hasRecordedEffect = true; }
    if (receipt !== state.merge && receipt.mergeSha === undefined) {
      if (number === link?.number) { hasRecordedEffect = true; }
      continue;
    }
    const results = byNumber.get(number) ?? new Map();
    if (!isSha(receipt.mergeSha) || (results.has(mergedHead) && results.get(mergedHead) !== receipt.mergeSha)) {
      return true;
    }
    results.set(mergedHead, receipt.mergeSha);
    byNumber.set(number, results);
  }
  if (!byNumber.size) { return false; }

  const { verification, contract } = facts;
  const candidate = state.candidate ?? (verification?.status === 'passed' && contract
    && verification.contractDigest === contract.digest ? verification : null);
  const current = candidate && isSha(candidate.head) && isSha(candidate.tree) ? candidate.head : null;
  const matchesCheckout = current && current === head && candidate.tree === tree;
  if (!pr) {
    // A new branch can still be proposed, but losing a PR cannot close an issue.
    return issueState !== 'OPEN' || facts.cancelled === true || Boolean(link) || !matchesCheckout
      || [...byNumber.values()].some(results => results.has(current));
  }
  const results = byNumber.get(pr.number);
  if (!link && pending?.effect === 'create-pr') { return Boolean(results); }
  if (!link || link.number !== pr.number) { return true; }
  if (!results) { return false; }

  // The slot corroborates a committed hop; even a genuine old receipt
  // cannot establish that the push occurred after this completion.
  const cursor = cursors[link.number];
  if (cursor && link.head !== (cursor.hop?.head ?? cursor.head)) { return true; }
  if (cursor?.hop && (!push || digest(push) !== cursor.hop.receipt)) { return true; }
  const pushed = push?.link?.issue === facts.issue && push.link.number === link.number;
  if (pushed) {
    if (push.status !== 'observed' || !isDigest(push.key) || !isDeepStrictEqual(push.link, link)) { return true; }
    if (Object.hasOwn(state.observed ?? {}, push.key) && !isDeepStrictEqual(state.observed[push.key], push)) { return true; }
  }
  // Unordered legacy effects can corroborate an exact completion, but
  // cannot establish a later OPEN generation.
  const established = Boolean(cursor) || (results.size === 1 && results.has(link.head));
  if (!cursor && (pushed || hasRecordedEffect || results.size !== 1)
    && (!established || pr.state !== 'MERGED')) { return true; }
  const recorded = results.get(pr.head);
  if (pr.state === 'MERGED') {
    if (pr.head !== link.head || (!established && pending?.action !== 'merge')) { return true; }
    if (recorded && recorded !== pr.mergeSha) { return true; }
    return !recorded && pr.head !== current;
  }

  // A reserved push has not moved the stored link yet. The writer still
  // recomputes the complete operation and reconciles the remote before recording.
  if (pending?.action === 'push' && pending.previous === link.head && pending.number === link.number
    && pr.state === 'OPEN' && pr.head === pending.head) {
    return !established || Boolean(recorded);
  }
  // Only a distinct stored candidate can enter the ordinary publication
  // gates (verification, review, local checks and active approvals).
  if (!matchesCheckout || results.has(current)) { return true; }
  return pr.state !== 'OPEN' || link.head !== pr.head || (!established && pr.head !== current);
}

export function recordObservation(state, receipt) {
  const { pending, facts, revision } = state;
  const prior = state[pending.action];
  const observed = { ...state.observed };
  if (prior?.status === 'observed' && !Object.hasOwn(observed, prior.key)) { observed[prior.key] = prior; }
  observed[pending.key] = receipt;
  const links = receipt.link
    ? [...facts.links.filter(link => link.issue !== pending.issue), receipt.link] : facts.links;
  // The receipt projection can be partial. Keep the consumed conditional
  // effect identities even when an owner change gives a reservation a new key.
  const effects = { ...state.committed?.effects, [receipt.effectKey]: true };
  const committed = { ...state.committed, effects };
  const next = { ...state, committed, revision: revision + 1, pending: null, observed, [pending.action]: receipt,
    facts: { ...facts, links } };
  const { number, head, previous } = pending;
  const byNumber = publications(state);
  const cursor = byNumber[number];
  if (!receipt.mergeSha && !(cursor && pending.effect === 'push')) { return next; }
  let updated;
  if (receipt.mergeSha) {
    // A direct merge and its cleanup share one boundary. Only a distinct
    // completion moves the prior identity into the per-PR index.
    const earlier = cursor && cursor.head !== head
      ? { ...cursor.earlier, [cursor.head]: cursor.mergeSha } : cursor?.earlier;
    updated = { head, mergeSha: receipt.mergeSha, ...(earlier && { earlier }) };
  } else {
    updated = { ...cursor, hop: { previous, head, key: pending.key, receipt: digest(receipt) } };
  }
  const publication = { intake: facts.intakeDigest, issue: facts.issue, byNumber: { ...byNumber, [number]: updated } };
  return { ...next, committed: { ...committed, publication } };
}

// This is the lead-recorded observed result, not a pending operation or
// transport acknowledgement. A different prefix, owner or merge has a new key.
export function confirmedCleanup(state, owner, intake) {
  const { cleanup, candidate, pending, attempt, revision } = state;
  if (!owner || !candidate || !state.last || pending !== null || attempt || cleanup?.status !== 'observed') { return false; }
  const { head, number, mergeSha } = state.obs.pr;
  const operation = operationFor(state, { action: 'cleanup', head, revision, owner, mergeSha, retired: cleanup }, intake);
  if (state.observed && !isDeepStrictEqual(state.observed[cleanup.key], cleanup)) { return false; }
  return candidate.head === head && operation?.number === number && isDeepStrictEqual(cleanup, {
    status: 'observed', key: operation.key, link: { issue: state.issue, head, number }, mergeSha,
    ...(operation.after && { after: operation.after }),
    ...(cleanup.effectKey !== undefined && { effectKey: effectKey(state, operation) }),
  });
}
