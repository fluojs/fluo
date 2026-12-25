import { isDeepStrictEqual } from 'node:util';
import { digest, exactKeys, isDigest, isSha, parseIntake } from './contract.mjs';
import { decideNext } from './decision.mjs';

/** @import {Facts, Observation, Link} from './decision.mjs' */
/**
 * @typedef {{action:string, head:string, revision:number}} Request
 * @typedef {{key:string, repository:string, issue:number, action:string, effect:string, head:string,
 *   branch:string, baseRef:string, previous:string|null, number:number|null, scope:string}} Operation
 * @typedef {import('./observation.mjs').Binding & {branch:string, text:string, facts:Facts,
 *   active:string[], pending:Operation|null}} State
 * @typedef {{obs:Observation, branch:string, owner:string, tip:string|null, marker:string|null}} Remote
 * @typedef {{actor:string, read:()=>State, withLock:<T>(record:()=>T)=>T,
 *   write:(operation:Operation)=>void, observe:()=>Remote|Promise<Remote>,
 *   execute:(operation:Operation)=>unknown}} Adapter
 * @typedef {{status:string, reason?:string, key?:string, link?:Link|null, mergeSha?:string}} Result
 */

/** @param {string} reason @returns {Result} */
const blocked = reason => ({ status: 'blocked', reason });

/** @param {State} state @param {Request} request @param {string|null} previous
 * @param {import('./contract.mjs').Intake} intake */
function operationFor(state, { action, head }, previous, { repository, baseRef }) {
  const { issue, branch, facts } = state;
  const link = facts.links.find(item => item.issue === issue);
  const effect = action === 'create-pr' && previous === null ? 'push' : action;
  const scope = digest({ intake: facts.intakeDigest, contract: facts.contract?.digest, owner: state.owner });
  const target = { repository, issue, branch, baseRef, action, effect, head, previous, number: link?.number ?? null, scope };
  return { ...target, key: digest(target) };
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
  return { status: 'observed', key, link: { issue, head, number: pr.number }, mergeSha: pr.mergeSha };
}

// The trusted lead store supplies the owner epoch, admitted receipts and live
// grants. write atomically installs pending and advances revision. The caller
// records an observed result against that key + revision, never a transport reply.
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
  const remote = await io.observe();
  const result = io.withLock(() => {
    const state = io.read();
    if (io.actor !== 'lead' || request.revision !== state.revision || !isDeepStrictEqual(state, expected)) {
      return { status: 'stale', reason: 'fresh-observation' };
    }
    const { facts, issue, branch, pending, active } = state;
    if (!exactKeys(remote, ['obs', 'branch', 'owner', 'tip', 'marker']) || !remote.obs) {
      return blocked('observation-failed');
    }
    const { obs, tip } = remote;
    const intake = parseIntake(state.text, obs.repository);
    if (intake.lane !== state.lane || facts.intakeDigest !== intake.intakeDigest || facts.issue !== issue
      || issue !== obs.issue || typeof state.owner !== 'string' || !state.owner.trim() || state.owner !== remote.owner
      || typeof state.purposeVersion !== 'string' || !state.purposeVersion.trim() || remote.branch !== branch
      || typeof branch !== 'string' || branch.includes('..') || branch.endsWith('.') || branch.endsWith('.lock')
      || branch === intake.baseRef || !new RegExp(`^(?:isolated/)?issue-${issue}(?:-[a-zA-Z0-9._-]+)?$`, 'u').test(branch)
      || obs.head !== request.head || (tip !== null && !isSha(tip))) {
      return blocked('target-mismatch');
    }
    if (pending !== null) {
      if (!pending || !isDeepStrictEqual(pending, operationFor(state, request, pending.previous, intake))) {
        return blocked('operation-mismatch');
      }
      return reconcile(pending, remote);
    }
    if (!Array.isArray(active) || !Array.isArray(obs.approvals) || !obs.approvals.every(isDigest)
      || new Set(obs.approvals).size !== obs.approvals.length) {
      return blocked('observation-failed');
    }
    const approvals = obs.approvals.filter(binding => active.includes(binding));
    const decision = decideNext(state.text, facts, { ...obs, approvals });
    if (decision.status !== 'ready' || decision.action !== request.action) {
      return blocked(decision.reason ?? decision.action);
    }
    if (request.action !== 'cleanup' && (typeof facts.localRequested !== 'boolean'
      || (facts.localRequested && (!isDigest(facts.review?.reviewDigest) || !isDigest(obs.localEnvironmentDigest))))) {
      return blocked('local-binding');
    }
    if (obs.pr ? tip !== obs.pr.head : tip !== null && tip !== request.head) {
      return blocked('remote-conflict');
    }
    const operation = operationFor(state, request, tip, intake);
    io.write(structuredClone(operation));
    return operation;
  });
  if ('status' in result) { return result; }
  const reserved = { ...expected, revision: expected.revision + 1, pending: result };
  if (io.actor !== 'lead' || !isDeepStrictEqual(io.read(), reserved)) {
    return blocked('reservation-unconfirmed');
  }
  await io.execute(result);
  return { status: 'pending', key: result.key };
}
