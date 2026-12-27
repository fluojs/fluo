import { isDeepStrictEqual } from 'node:util';
import { evaluate, hasHistory } from './admission.mjs';
import { inspectCheckout } from './attempt-checkout.mjs';
import { exactKeys, isDigest, isSha, parseIntake } from './contract.mjs';
import { handoff } from './handoff.mjs';
import { UnverifiedInput } from './inputs.mjs';
import { synchronous } from './observation.mjs';
import { completed, effectKey, mergeConflict, operationFor, recordObservation } from './publication-operation.mjs';

/** @import {Facts, Observation, Link} from './decision.mjs' */
/**
 * @typedef {{action:string, head:string, revision:number}} Request
 * @typedef {{key:string, repository:string, issue:number, action:string, effect:string, head:string,
 *   branch:string, baseRef:string, previous:string|null, number:number|null, scope:string, custody?:string, after?:string}} Operation
 * @typedef {{head:string, mergeSha:string, earlier?:Record<string,string>,
 *   hop?:{previous:string,head:string,key:string,receipt:string}}} Cursor
 * @typedef {import('./observation.mjs').Binding & {branch:string, text:string, facts:Facts,
 *   committed?:{attempt?:{tip:string,spent:number},effects?:Record<string,true>,
 *     publication?:{intake:string,issue:number,byNumber:Record<number,Cursor>}},
 *   active:string[], pending:Operation|null, observed?:Record<string,Result>, attempt?:object|null, candidate?:{head:string,tree:string}}} State
 * @typedef {{obs:Observation, branch:string, owner:string, tip:string|null, marker:string|null}} Remote
 * @typedef {{actor:string, owner?:import('./ownership.mjs').Owner, current?:()=>{obs:Observation},
 *   read:()=>State, withLock:<T>(record:()=>T)=>T,
 *   write:(operation:Operation)=>void, record?:(state:State, revision:number)=>void, observe:()=>Remote|Promise<Remote>,
 *   execute:(operation:Operation)=>unknown}} Adapter
 * @typedef {{status:string, reason?:string, key?:string, effectKey?:string, link?:Link|null, mergeSha?:string, after?:string}} Result
 */

/** @param {string} reason @returns {Result} */
const blocked = reason => ({ status: 'blocked', reason });

// Missing evidence is an admission denial, never a transport result. Do not
// catch errors from write or execute: either one can have taken effect.
function verifyInputs(inspect) {
  try { return inspect(); }
  catch (error) {
    if (error instanceof UnverifiedInput || error.code === 'ENOENT') { return null; }
    throw error;
  }
}

// A merged outcome bypasses candidate selection, but a new mutation still
// needs the requested run bound to this exact review and environment.
/** @param {Facts} facts @param {Observation} obs */
function hasLocalBinding({ localRequested, contract, review, local }, obs) {
  if (localRequested === false) { return true; }
  const { head, tree, policyDigest, localEnvironmentDigest } = obs;
  if (localRequested !== true || !contract || !isSha(tree) || !isDigest(policyDigest)
    || !review || !isDigest(review.reviewDigest) || !isDigest(localEnvironmentDigest)
    || (review.acceptanceDigest !== undefined && !isDigest(review.acceptanceDigest))) {
    return false;
  }
  const expected = { head, tree, contractDigest: contract.digest, policyDigest,
    reviewDigest: review.reviewDigest, status: 'passed' };
  const proof = review.acceptanceDigest === undefined ? {} : { acceptanceDigest: review.acceptanceDigest };
  const path = review.acceptancePath === undefined ? {} : { acceptancePath: review.acceptancePath };
  return isDeepStrictEqual(review, { ...expected, ...proof, ...path })
    && isDeepStrictEqual(local, { ...expected, ...(local?.acceptanceDigest !== undefined && proof),
      ...(local?.acceptancePath !== undefined && path),
      environmentDigest: localEnvironmentDigest });
}

// Pending means "possibly sent", even when the transport reported failure.
// Only a marked PR may create a new link. Existing links may advance, never change number.
/** @param {Operation} operation @param {Remote} remote @returns {Result} */
function reconcile(operation, { obs, marker, tip }) {
  const { effect, head, issue, key, number, baseRef } = operation;
  const { pr } = obs;
  if (obs.failed || tip !== (effect === 'cleanup' ? null : head)) {
    return blocked('unconfirmed');
  }
  if (effect === 'push' && number === null) {
    return pr === null ? { status: 'observed', key, link: null } : blocked('remote-conflict');
  }
  const merged = effect === 'merge' || effect === 'cleanup';
  if (!pr || !exactKeys(pr, ['number', 'head', 'baseRef', 'state'], ['mergeSha', 'verify', 'mergeable'])
    || !Number.isSafeInteger(pr.number) || pr.number < 1 || pr.head !== head || pr.baseRef !== baseRef
    || (effect === 'create-pr' ? marker !== key : pr.number !== number)
    || (merged ? pr.state !== 'MERGED' || !isSha(pr.mergeSha) : pr.state !== 'OPEN' || pr.mergeSha !== undefined)) {
    return blocked('unconfirmed');
  }
  return { status: 'observed', key, link: { issue, head, number: pr.number }, ...(merged && { mergeSha: pr.mergeSha }) };
}

// The trusted lead store supplies the owner epoch, admitted receipts and live
// grants. write installs pending without changing committed. Only record
// advances the publication cursor with the observed key, link and pending
// removal in one revision-checked write. Projection refreshes preserve committed.
// Without a recorder this is observation only: pending remains authoritative.
// execute must condition the mutation on the given old ref / PR head (no force).
/** @param {Request} request @param {Adapter} io @returns {Promise<Result>} */
export async function publish(request, io) {
  if (!exactKeys(request, ['action', 'head', 'revision']) || !isSha(request.head)
    || !Number.isSafeInteger(request.revision) || request.revision < 0
    || !['create-pr', 'push', 'merge', 'cleanup'].includes(request.action)) {
    throw new TypeError('Invalid publication request');
  }
  if (io.actor !== 'lead') { return blocked('lead-required'); }
  request = { ...request };
  const expected = structuredClone(io.read());
  const remote = structuredClone(await io.observe());
  const result = io.withLock(() => {
    const state = io.read();
    if (io.actor !== 'lead' || request.revision !== state.revision || !isDeepStrictEqual(state, expected)) {
      return { status: 'stale', reason: 'fresh-observation' };
    }
    const { facts, issue, branch, pending } = state;
    if (!exactKeys(remote, ['obs', 'branch', 'owner', 'tip', 'marker']) || !remote.obs) {
      return blocked('observation-failed');
    }
    const { obs, tip } = remote;
    const intake = parseIntake(state.text, obs.repository);
    const owner = io.owner && { ...io.owner };
    const target = { ...request, owner, mergeSha: obs.pr?.mergeSha, tree: obs.tree };
    // Cleanup can retire the whole local target, never only one half.
    const retiring = pending?.effect === 'cleanup' && request.action === 'cleanup' && state.candidate;
    const matchesTarget = retiring
      ? retiring.head === request.head && ((obs.head === retiring.head && obs.tree === retiring.tree)
        || (obs.resources === false && obs.head === null && obs.tree === null))
      : obs.head === request.head;
    if (intake.lane !== state.lane || facts.intakeDigest !== intake.intakeDigest || facts.issue !== issue
      || issue !== obs.issue || typeof state.owner !== 'string' || !state.owner.trim() || state.owner !== remote.owner
      || typeof state.purposeVersion !== 'string' || !state.purposeVersion.trim() || remote.branch !== branch
      || typeof branch !== 'string' || branch.includes('..') || branch.endsWith('.') || branch.endsWith('.lock')
      || branch === intake.baseRef || !new RegExp(`^(?:isolated/)?issue-${issue}(?:-[a-zA-Z0-9._-]+)?$`, 'u').test(branch)
      || !matchesTarget || (tip !== null && !isSha(tip))) {
      return blocked('target-mismatch');
    }
    if (pending !== null) {
      if (mergeConflict(state, obs)) { return blocked('remote-conflict'); }
      const creatingBranch = request.action === 'create-pr' && pending?.effect === 'push';
      if (!pending || !isDeepStrictEqual(pending, operationFor(state, { ...target, creatingBranch }, intake))
        || facts.links.some(link => link.issue !== issue && link.number === obs.pr?.number)) {
        return blocked('operation-mismatch');
      }
      const result = reconcile(pending, remote);
      if (result.status !== 'observed') { return result; }
      if (completed(state, pending)) { return blocked('remote-conflict'); }
      const receipt = { ...result, effectKey: effectKey(state, pending),
        ...(pending.effect === 'cleanup' && pending.after && { after: pending.after }) };
      if (io.record) {
        const next = recordObservation(state, receipt);
        synchronous(io.record(structuredClone(next), state.revision), 'publication record');
        if (!isDeepStrictEqual(io.read(), next)) { return blocked('record-unconfirmed'); }
      }
      return receipt;
    }
    if (state.attempt !== undefined && state.attempt !== null) { return blocked('attempt-pending'); }
    const history = hasHistory(state);
    if (history && (!owner || !io.current)) { return blocked('unverified-history'); }
    const admission = layout => {
      const grant = evaluate(state, owner, obs);
      if (history && grant.decision.action === request.action
        && (!grant.target || !isDeepStrictEqual(inspectCheckout({ ...owner, layout }, facts.contract, obs.baseSha), grant.target))) {
        return null;
      }
      return grant;
    };
    const fence = history ? verifyInputs(() => handoff(owner, admission,
      { io, expected: obs, select: view => view.obs })) : null;
    const grant = history ? fence?.result : admission();
    if (!grant) { return blocked('fresh-observation'); }
    const { decision } = grant;
    if (decision.status !== 'ready' || decision.action !== request.action) {
      return blocked(decision.reason ?? decision.action);
    }
    if (!hasLocalBinding(grant.facts, obs)) {
      return blocked('local-binding');
    }
    if (obs.pr ? tip !== obs.pr.head : tip !== null && tip !== request.head) {
      return blocked('remote-conflict');
    }
    const operation = operationFor(state, { ...target, creatingBranch: tip === null }, intake);
    if (!operation) { return blocked('operation-mismatch'); }
    if (completed(state, operation)) { return blocked('remote-conflict'); }
    const matches = snapshot => io.actor === 'lead' && isDeepStrictEqual(io.read(), snapshot)
      && isDeepStrictEqual(io.owner, owner);
    const reserve = () => {
      if (!matches(expected)) { return false; }
      io.write(structuredClone(operation));
      return true;
    };
    const receipt = fence ? fence.commit(held =>
      !held.token && held.state !== 'paused' && reserve() && held) : reserve();
    if (!receipt) { return blocked('ownership'); }
    const reserved = { ...expected, revision: expected.revision + 1, pending: operation };
    if (!matches(reserved)) { return blocked('reservation-unconfirmed'); }
    if (fence && (!verifyInputs(fence.recheck) || !fence.commit(held =>
      isDeepStrictEqual(held, receipt) && matches(reserved)))) { return blocked('fresh-observation'); }
    // Notify while the issue is still serialized, outside the shared writer.
    // A lost response leaves pending intact; never retransmit on recovery.
    return { sent: io.execute(operation), key: operation.key };
  });
  if ('status' in result) { return result; }
  await result.sent;
  return { status: 'pending', key: result.key };
}
