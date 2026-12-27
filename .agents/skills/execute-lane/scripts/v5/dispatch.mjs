import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { evaluate } from './admission.mjs';
import { inspectCheckout } from './attempt-checkout.mjs';
import { bindWorker, reserveCapacity } from './capacity.mjs';
import { digest, exactKeys, isDigest } from './contract.mjs';
import { directory, load, requireEvidence, save } from './evidence.mjs';
import { handoff } from './handoff.mjs';
import { observeAttempt, synchronous } from './observation.mjs';
import { assertOwnership } from './ownership.mjs';
import { resolveRole } from './roles.mjs';
import { replaceCredit } from './verification-credit.mjs';

const stale = { status: 'stale', reason: 'fresh-observation' };
const stages = new Map([['implement', 'implement'], ['verify', 'node'], ['verify-local', 'node']]);

// The trusted host resolves opaque check IDs; no caller-supplied argv or shell
// fragments cross the release boundary. The first focused check must turn green.
function plan(action, checks, host) {
  const ids = action === 'verify-local' ? [action] : checks;
  const operations = ids.map(id => {
    requireEvidence(action === 'verify-local' || id !== 'verify-local', 'local verification requires a request');
    const spec = host.describe(action, id);
    requireEvidence(exactKeys(spec, ['items', 'command']) && isDigest(spec.command) && Array.isArray(spec.items)
      && spec.items.length && new Set(spec.items).size === spec.items.length
      && spec.items.every(item => typeof item === 'string' && item.trim()), 'unknown operation');
    return { id, ...structuredClone(spec) };
  });
  return action === 'implement' ? [{ ...operations[0], red: true }, ...operations] : operations;
}

export function proposal(state, owner, obs) {
  return evaluate(state, owner, obs).decision;
}

function prepare(state, live, dispatch) {
  const { owner, host, agents, action, id, identity } = dispatch;
  const { obs, environmentDigest } = live;
  const { revision } = state;
  // The initial proposal already authorized this action. Resolve the host
  // and probe Git before reading any originals used by the commit.
  const operations = plan(action, state.facts.contract.checks, host);
  const target = inspectCheckout({ ...owner, layout: dispatch.layout }, state.facts.contract, obs.baseSha);
  const { decision, facts, target: candidate } = evaluate(state, owner, obs);
  if (decision.action !== action || decision.status !== 'ready') {
    return { status: 'blocked', reason: decision.reason ?? decision.action };
  }
  const { checkout, execution, epoch, lane, issue, repository } = owner;
  const { head, tree, branch } = target;
  if (target.dirty || branch !== state.branch || branch === obs.baseRef
    || !isDeepStrictEqual(target.changedFiles, obs.changedFiles)
    || (action === 'implement' ? head !== obs.baseSha : head !== obs.head || tree !== obs.tree)) {
    return { status: 'blocked', reason: 'checkout drift' };
  }
  if (action !== 'implement') { requireEvidence(isDeepStrictEqual(candidate, target), 'unattributed candidate'); }
  const contractDigest = facts.contract.digest;
  const start = { id, epoch, lane, issue, repository, execution, checkout, checkoutIdentity: identity, branch, head, tree, action, revision,
    base: obs.baseSha, contractDigest, contract: facts.contract, intakeDigest: facts.intakeDigest, environmentDigest, operations,
    platform: process.platform, purposeVersion: state.purposeVersion, previous: state.last ?? null,
    recovery: facts.failure ? obs.recovery : null };
  if (facts.usedRetries !== undefined) { start.usedRetries = facts.usedRetries; }
  if (facts.failedChecks) { start.failedChecks = facts.failedChecks; }
  requireEvidence(isDigest(environmentDigest) && ['darwin', 'linux'].includes(start.platform), 'environment');
  if (action === 'verify-local') {
    requireEvidence(isDigest(facts.review.reviewDigest) && obs.localEnvironmentDigest === environmentDigest,
      'local binding');
    Object.assign(start, { reviewDigest: facts.review.reviewDigest, policyDigest: obs.policyDigest });
  }
  if (action === 'implement') {
    const assignment = { revision, execution, checkout, head, tree, contractDigest, inputDigest: digest(start) };
    const role = resolveRole({ decision, assignment, agents, runtime: live.runtime });
    return { facts, start: { ...start, agent: role.dispatch.subagent_type, model: live.runtime.model,
      assignmentDigest: role.assignmentDigest } };
  }
  return { facts, start: { ...start, agent: 'node', candidate: state.candidate } };
}

// The same revisioned issue store as publication owns the pending reference.
// enroll starts a dedicated, gated worker. release only notifies that binding;
// an uncertain send is reconciled, never retried. No command runs in the lead.
export async function dispatchAttempt(request, io) {
  requireEvidence(exactKeys(request, ['action', 'revision']) && stages.has(request.action)
    && Number.isSafeInteger(request.revision) && request.revision >= 0 && io.actor === 'lead', 'dispatch request');
  const { action, revision } = request;
  const state = structuredClone(io.read());
  if (state.revision !== revision || state.attempt || (state.pending !== undefined && state.pending !== null)) { return stale; }
  const owner = { ...io.owner };
  const current = assertOwnership(owner);
  if (current.state !== 'active' || current.token) { return { status: 'waiting', reason: 'ownership' }; }
  io.signal?.throwIfAborted();
  const live = await observeAttempt(io);
  io.signal?.throwIfAborted();
  const decision = proposal(state, owner, live.obs);
  if (decision.status !== 'ready' || decision.action !== action) {
    return { status: 'blocked', reason: decision.reason ?? decision.action };
  }
  const id = randomUUID();
  const { host } = io;
  const worker = stages.get(action);
  const matches = expected => isDeepStrictEqual(io.read(), expected) && io.actor === 'lead'
    && isDeepStrictEqual(io.owner, owner) && io.host === host && !io.signal?.aborted;
  const booking = io.withLock(() => {
    if (!matches(state)) { return stale; }
    const { result, commit } = handoff(owner, layout => {
      const prepared = prepare(state, live, { owner, layout, action, id, identity: current.identity, host, agents: io.agents });
      if (prepared.status) { return prepared; }
      const dir = directory(owner, id, true);
      const input = save(dir, prepared.start);
      requireEvidence(isDeepStrictEqual(load(dir, input), prepared.start), 'unserializable input');
      return { prepared, dir, input };
    });
    if (result.status) { return result; }
    const { prepared, dir, input } = result;
    // A lost reservation reply must still have an issue reference, but no
    // enroll can precede the second write with its exact capacity receipt.
    const intent = { id, input, worker, token: null };
    const facts = { ...prepared.facts, pendingAttempt: input.sha256 };
    const pending = { ...state, revision: revision + 1, attempt: intent, facts };
    const recorded = commit(active => {
      if (active.state !== 'active' || active.token || active.version !== current.version || !matches(state)) { return false; }
      io.write(structuredClone(pending));
      return true;
    });
    if (!recorded || !matches(pending)) { return stale; }
    const capacity = reserveCapacity(owner, { stage: worker });
    if (!matches(pending)) { return stale; }
    if (!capacity.token) {
      io.write({ ...state, revision: revision + 2 });
      return capacity;
    }
    const next = { ...state, revision: revision + 2, attempt: { ...intent, token: capacity.token }, facts };
    io.write(structuredClone(next));
    return { reserved: next, input, dir, prepared };
  });
  if (!booking.reserved) { return booking; }
  const { reserved, input, dir, prepared } = booking;
  if (!matches(reserved)) { return stale; }
  const { start } = prepared;
  const { token } = reserved.attempt;
  const gate = await host.enroll(id, structuredClone(input));
  if (!gate) { return { id, status: 'pending' }; }
  // Until release is attempted this child is waiting at the gate. On stale
  // observations or errors seal it, but never treat an uncertain send as idle.
  let sent = false;
  let unregistered;
  let confirmed = false;
  await using gateCleanup = new AsyncDisposableStack();
  gateCleanup.defer(() => {
    if (!unregistered) { return; }
    // Even a lost seal reply must retain the actual gate identity so a
    // replacement can compare a supervisor's independent confirmation.
    io.withLock(() => {
      const current = io.read();
      if (io.actor !== 'lead' || !isDeepStrictEqual(io.owner, owner) || current.owner !== owner.epoch
        || !isDeepStrictEqual(current.attempt, reserved.attempt)) { return; }
      const seal = save(dir, { binding: unregistered, input, token, confirmed });
      io.write({ ...current, revision: current.revision + 1, attempt: { ...current.attempt, seal } });
    });
  });
  gateCleanup.defer(async () => {
    if (sent) { return; }
    await host.seal(id, structuredClone(input));
    confirmed = true;
  });
  requireEvidence(gate.id === id && gate.inputDigest === input.sha256 && gate.agent === start.agent
    && gate.model === start.model && gate.checkout === owner.checkout
    && Number.isSafeInteger(gate.pid) && gate.pid > 0 && typeof gate.birth === 'string' && gate.birth.trim()
    && gate.transport === (process.platform === 'linux' ? 'managed' : 'native'),
  'worker identity');
  const binding = { worker, pid: gate.pid, birth: gate.birth };
  unregistered = binding;
  // The directory occupied by the process can outlive a rename. A restored
  // pathname on the lead never establishes which directory the gate entered.
  const { cwdIdentity } = gate;
  if (cwdIdentity !== start.checkoutIdentity) { return { id, ...stale }; }
  const version = bindWorker(owner, token, binding);
  unregistered = undefined;
  const fresh = await observeAttempt(io);
  // Persisting the binding and notifying the gate are separate commits.
  // Recheck even the physical owner after the store write. Only the final
  // compare and synchronous effect hold the shared SQLite writer.
  function commit(expected, effect) {
    if (!matches(expected)) { return false; }
    const fence = handoff(owner, layout =>
      isDeepStrictEqual(prepare(state, fresh, { owner, layout, action, id, identity: cwdIdentity, host, agents: io.agents }), prepared)
      && isDeepStrictEqual(load(dir, input), start), { io, expected: fresh });
    if (!fence) { return false; }
    return fence.commit(active => {
      if (active.state !== 'active' || active.version !== version || active.token !== token || active.identity !== cwdIdentity
        || !isDeepStrictEqual(active.workers, [binding]) || !matches(expected)) { return false; }
      effect();
      return true;
    });
  }
  return io.withLock(() => {
    const attempt = { ...reserved.attempt, binding: { ...binding, cwdIdentity } };
    if (action === 'verify-local' && reserved.facts.local?.status === 'passed') {
      attempt.previousLocal = reserved.facts.local;
    }
    const bound = { ...reserved, revision: reserved.revision + 1, attempt,
      facts: replaceCredit(reserved.facts, start) };
    if (!isDeepStrictEqual(live.obs, fresh.obs) || live.environmentDigest !== fresh.environmentDigest
      || !isDeepStrictEqual(live.runtime, fresh.runtime)
      || !commit(reserved, () => io.write(structuredClone(bound)))) { return { id, ...stale }; }
    const released = commit(bound, () => {
      sent = true;
      synchronous(host.release(id, structuredClone(input)), 'gate notification');
    });
    return released ? { status: 'running', id } : { id, ...stale };
  });
}
