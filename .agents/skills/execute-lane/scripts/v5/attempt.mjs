import { isDeepStrictEqual } from 'node:util';
import { attemptCommit, candidateApproval, evaluate, matchesStart, settledCost } from './admission.mjs';
import { inspectCheckout } from './attempt-checkout.mjs';
import { settleCapacity } from './capacity.mjs';
import { isDigest } from './contract.mjs';
import { satisfiesLocal } from './decision.mjs';
import { directory, inspectChecks, load, requireEvidence, save } from './evidence.mjs';
import { handoff } from './handoff.mjs';
import { inspectInputs } from './inputs.mjs';
import { observeAndRecord, observeAttempt, synchronous } from './observation.mjs';
import { assertOwnership, interruptOwnership } from './ownership.mjs';
import { replaceCredit } from './verification-credit.mjs';

const stale = { status: 'stale', reason: 'fresh-observation' };
const wait = { status: 'waiting', wakeOn: 'worker-close' };

// Only the independent supervisor may seal a never-started gate or report
// actual process closure. Persist its raw observation before retiring capacity.
async function capture(io, state, context) {
  const { owner, dir, start } = context;
  const { attempt } = state;
  const { id, input, token, worker, binding } = attempt;
  let recorded;
  const result = await observeAndRecord({
    read: () => io.read(), withLock: fn => io.withLock(fn),
    write(observed) {
      requireEvidence(io.actor === 'lead' && isDeepStrictEqual(io.read(), state), 'stale capture');
      const facts = binding ? replaceCredit(state.facts, start) : state.facts;
      const closed = { ...attempt, ...observed };
      recorded = { ...state, facts, revision: state.revision + 1, attempt: closed };
      io.write(structuredClone(recorded));
    },
  }, async () => {
    const close = structuredClone(await io.host.observe(id, structuredClone(input)));
    if (!close || close.id !== id || close.inputDigest !== input.sha256 || close.checkout !== owner.checkout
      || close.agent !== start.agent || close.worker !== worker) { return null; }
    const held = assertOwnership(owner);
    if (binding && (close.cwdIdentity !== held.identity || binding.cwdIdentity !== held.identity)) { return null; }
    if ((token !== null && held.token !== token) || (held.job && held.job.stage !== worker)) { return null; }
    const seal = attempt.seal && load(dir, attempt.seal);
    if (seal && (binding || !token || seal.token !== token || !isDeepStrictEqual(seal.input, input)
      || (seal.confirmed !== true && close.sealed !== true)
      || seal.binding.worker !== worker || !Array.isArray(close.checks) || close.checks.length)) { return null; }
    const actual = seal?.binding ?? held.workers[0];
    if (!actual?.pid) {
      if (binding || close.state !== 'not-started' || close.sealed !== true) { return null; }
    } else if (!token || close.pid !== actual.pid || close.birth !== actual.birth || close.state !== 'exited'
      || close.transport !== (start.platform === 'linux' ? 'managed' : 'native') || close.model !== start.model
      || close.dedicated !== true || close.descendants !== 0 || close.streamsClosed !== true) { return null; }
    const { result: target } = inspectInputs(() => inspectCheckout(owner, start.contract, start.base));
    const replacement = binding ?? null;
    return { token: held.token, close: save(dir, { input, close, target, token: held.token, seal: attempt.seal, replacement }) };
  }, io.signal);
  if (result.status === 'recorded') { return recorded; }
  return result.status === 'stale' ? stale : wait;
}

export { candidateApproval };

function classify(context, state, evidence) {
  const { start, checked, live, decision } = context;
  const { close, target } = evidence;
  const { attempt } = state;
  if (target.dirty) { return 'frozen'; }
  if (!context.currentPurpose) { return 'superseded'; }
  requireEvidence(target.branch === start.branch && state.branch === start.branch, 'branch drift');
  const same = target.head === start.head && target.tree === start.tree;
  if (!attempt.binding) {
    requireEvidence(same && !close.checks?.length, 'work before release');
    return 'not-started';
  }
  requireEvidence(close.environmentDigest === start.environmentDigest && close.head === target.head
    && close.tree === target.tree && close.pid === attempt.binding.pid && close.birth === attempt.binding.birth,
  'unattributed close');
  if (checked.status === 'failed') { return 'failed'; }
  if (checked.status === 'interrupted') { return 'stopped'; }
  if (same && (start.action === 'implement' || checked.status !== 'complete' || close.completed !== true)) {
    return 'stopped';
  }
  requireEvidence(checked.status === 'complete', 'missing implementation evidence');
  const { obs } = live;
  requireEvidence(obs.head === target.head && obs.tree === target.tree && isDeepStrictEqual(obs.changedFiles, target.changedFiles),
    'target drift');
  const expected = start.action === 'implement' ? 'verify' : start.action;
  if (start.action === 'verify-local' && state.facts.localRequested !== true) { return 'superseded'; }
  requireEvidence(decision.status === 'ready', decision.reason ?? 'decision drift');
  if (decision.action !== expected || (expected === 'verify-local'
    && !state.facts.failedChecks?.['verify-local']
    && satisfiesLocal(attempt.previousLocal, state.facts.review, obs))) { return 'superseded'; }
  if (start.action === 'implement') {
    requireEvidence(!same && target.parents === start.head
      && close.assignmentDigest === start.assignmentDigest, 'missing implementation evidence');
    requireEvidence(live.approval === candidateApproval(attempt, target), 'candidate approval');
    return 'candidate';
  }
  requireEvidence(same && isDeepStrictEqual(state.candidate, start.candidate), 'verification target changed');
  return 'passed';
}

function project(state, context, evidence) {
  const { dir, start, status, checked } = context;
  const approval = status === 'candidate' ? candidateApproval(state.attempt, evidence.target) : null;
  const facts = state.attempt.binding ? replaceCredit(state.facts, start, status === 'passed') : { ...state.facts };
  // An exit-zero local run may no longer satisfy the requested environment.
  // A later recovery must distinguish that event from a resolved obligation.
  const eligible = status === 'passed' && (start.action === 'verify' || satisfiesLocal(facts.local, facts.review, context.live.obs));
  const last = save(dir, { ...evidence, status, checked, approval, eligible, previous: start.previous });
  const next = { ...state, last, attempt: null, revision: state.revision + 1 };
  const spent = settledCost(start, evidence.close);
  if (start.recovery) { facts.failure = start.recovery.failure; }
  if (start.usedRetries !== undefined) { facts.usedRetries = spent; }
  else { delete facts.usedRetries; }
  // Check outcome and worktree custody are independent facts. A freeze
  // must not hide the first failure when its blocker is later resolved.
  if (checked.status === 'failed') {
    next.firstFailure ??= last;
    facts.failure = last.sha256;
    facts.usedRetries ??= 0;
    if (start.action !== 'implement') {
      facts.failedChecks = { ...facts.failedChecks, [start.action]: last.sha256 };
    }
  }
  switch (status) {
    case 'frozen': facts.blocker = 'dirty-worktree'; break;
    case 'candidate':
      next.candidate = { id: start.id, ref: last, head: evidence.target.head, tree: evidence.target.tree };
      if (!facts.failedChecks) { delete facts.failure; }
      break;
    case 'passed': {
      if (!eligible) { break; }
      // A proof authorizes a retry, not forgiveness. Rebind recovery to
      // the remaining stage's own failure, never the one just resolved.
      const remaining = { ...facts.failedChecks };
      delete remaining[start.action];
      const [failure] = Object.values(remaining);
      if (failure) {
        facts.failedChecks = remaining;
        facts.failure = failure;
      } else {
        delete facts.failure;
        delete facts.failedChecks;
      }
      break;
    }
    case 'failed':
    case 'superseded':
    case 'stopped':
    case 'not-started': break;
    default: throw new TypeError('Invalid attempt transition');
  }
  return { ...next, facts, committed: { ...state.committed, attempt: attemptCommit(next, spent) } };
}

// A replacement lead needs the current issue store and supervisor, never a
// historical session or a pasted result. A stale write cannot retire a new ID.
export async function reconcileAttempt(id, io) {
  const before = structuredClone(io.read());
  if (io.actor !== 'lead' || !before.attempt || before.attempt.id !== id) { return stale; }
  const owner = { ...io.owner };
  const dir = directory(owner, id);
  const start = load(dir, before.attempt.input);
  if (!matchesStart(before, start)) { return { status: 'blocked', reason: 'unverified-history' }; }
  requireEvidence(before.facts.pendingAttempt === before.attempt.input.sha256
    && start.id === id && before.owner === owner.epoch && start.epoch === owner.epoch
    && start.execution === owner.execution && owner.lane === before.lane && owner.issue === before.issue
    && start.checkout === owner.checkout && start.repository === owner.repository && start.platform === process.platform
    && start.lane === owner.lane && start.issue === owner.issue && start.contract.digest === start.contractDigest
    && start.contract.intakeDigest === start.intakeDigest, 'attempt binding');
  const current = assertOwnership(owner);
  requireEvidence(start.checkoutIdentity === current.identity, 'checkout identity');
  if (!before.attempt.close && before.attempt.token && current.token !== before.attempt.token) { return wait; }
  const context = { owner, dir, start };
  const captured = before.attempt.close ? before : await capture(io, before, context);
  if (!captured.attempt) { return captured; }
  const { input, close, token } = captured.attempt;
  const { pendingAttempt, ...projected } = captured.facts;
  // A resumed close may have been reprojected from an older store view.
  const facts = before.attempt.close && captured.attempt.binding ? replaceCredit(projected, start) : projected;
  requireEvidence(pendingAttempt === input.sha256, 'pending attempt mismatch');
  const state = { ...captured, facts };
  const evidence = load(dir, close);
  if (state.attempt.binding) {
    requireEvidence(state.attempt.binding.cwdIdentity === start.checkoutIdentity
      && evidence.close.cwdIdentity === start.checkoutIdentity, 'worker checkout mismatch');
  }
  requireEvidence(isDeepStrictEqual(input, evidence.input) && token === evidence.token
    && isDeepStrictEqual(captured.attempt.seal, evidence.seal), 'wrong close');
  if (evidence.seal) { load(dir, evidence.seal); }
  if (token === null) {
    requireEvidence(evidence.close.sealed === true && evidence.close.state === 'not-started', 'unsealed intent');
    interruptOwnership(owner);
  } else if (!assertOwnership(owner).settled) {
    // An enrolled process is not a launched check. Only the independently
    // matched, closed gate above proves non-launch for an unbound slot.
    const outcome = await settleCapacity(owner, token, ({ workers }) => [
      evidence.seal && !workers[0].pid
        ? { token, worker: evidence.close.worker, state: 'not-started', sealed: true }
        : { ...evidence.close, token },
    ]);
    if (!outcome.settled) { return outcome; }
  }
  // Closure belongs to the original execution. A replaced contract can never
  // admit its result, but it must not strand the owner or lose dirty bytes.
  const currentPurpose = start.intakeDigest === state.facts.intakeDigest
    && isDeepStrictEqual(start.contract, state.facts.contract) && start.purposeVersion === state.purposeVersion;
  const checks = state.attempt.binding ? evidence.close.checks : evidence.close.checks ?? [];
  requireEvidence(Array.isArray(checks) && (state.attempt.binding || checks.length === 0), 'invalid close checks');
  const canAdopt = currentPurpose && !evidence.target.dirty && checks.length === start.operations.length
    && inspectChecks(dir, start, checks).status === 'complete';
  const live = canAdopt ? await observeAttempt(io) : null;
  io.signal?.throwIfAborted();
  // Only local receipts carry the starting environment into the projection.
  // Other credits would silently transfer to the replacement environment.
  if (live && live.environmentDigest !== (start.action === 'verify-local'
    ? live.obs.localEnvironmentDigest : start.environmentDigest)) { return stale; }
  if (currentPurpose && (start.recovery || state.facts.failure)) {
    requireEvidence(isDigest(start.recovery?.evidence) && state.facts.failure === start.recovery.failure,
      'recovery drift');
  }
  function prepareSettlement(layout) {
    const target = inspectCheckout({ ...owner, layout }, start.contract, start.base);
    requireEvidence(isDeepStrictEqual(target, evidence.target), 'changed after close');
    // Every outcome consumes the pending reference, including failure,
    // cancellation and dirty custody. None may commit from cached bytes.
    load(dir, input);
    load(dir, close);
    if (evidence.seal) { load(dir, evidence.seal); }
    const checked = inspectChecks(dir, start, checks);
    // Even a sealed non-start must preserve the obligations reconstructed
    // from history at dispatch. It cannot require the very raw file whose
    // disappearance prevented release. Any credit needs fresh evidence.
    if (start.failedChecks) {
      requireEvidence(Object.entries(facts.failedChecks ?? {}).every(([stage, failure]) =>
        start.failedChecks[stage] === failure), 'recovery drift');
      facts.failedChecks = start.failedChecks;
    }
    const evaluated = canAdopt ? evaluate(state, owner, live.obs) : { facts };
    const settlement = { ...state, facts: evaluated.facts };
    const status = classify({ ...context, live, currentPurpose, checked, decision: evaluated.decision }, settlement, evidence);
    if (status === 'passed') { requireEvidence(isDeepStrictEqual(evaluated.target, target), 'candidate evidence'); }
    return { status, next: project(settlement, { ...context, live, status, checked }, evidence) };
  }
  return io.withLock(() => {
    const matches = () => isDeepStrictEqual(io.read(), captured) && io.actor === 'lead' && isDeepStrictEqual(io.owner, owner);
    if (!matches()) { return stale; }
    io.signal?.throwIfAborted();
    const fence = handoff(owner, prepareSettlement, live && { io, expected: live });
    if (!fence) { return stale; }
    const { next, status } = fence.result;
    return fence.commit(held => {
      io.signal?.throwIfAborted();
      if (!held.settled || held.identity !== start.checkoutIdentity || !matches()) { return stale; }
      // Only commit can advance the issue's settlement tip. Ordinary writes
      // (including close capture) must preserve it, not accept a caller's copy.
      synchronous(io.commit(next, captured.revision), 'attempt commit');
      return { status, id, ref: next.last };
    });
  });
}
