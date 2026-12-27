import assert from 'node:assert/strict';
import { approvalBinding, createContract, digest, parseIntake } from './contract.mjs';
import { publish } from './publish.mjs';

export const head = 'a'.repeat(40);
export const previous = 'b'.repeat(40);
export const tree = 'c'.repeat(40);
const repository = 'owner/project';
export const issue = 7;
const lane = 'lane';
const branch = 'issue-7';
const owner = 'epoch';
export const baseRef = 'main';
const bodyDigest = digest('body');
const policyDigest = digest('axes');

/** @param {string} action */
export function fixture(action) {
  const plan = { version: 5, lane, repository, baseRef, baseSha: previous, retryBudget: 0,
    issues: [{ issue, bodyDigest, scope: ['src/'], dependencies: [] }] };
  const approvals = ['admit', 'work', 'publish', 'merge', 'cleanup'].map(id => {
    const grant = { id, issue, action: id, approved: true };
    return { ...grant, binding: approvalBinding(plan, grant) };
  });
  const text = JSON.stringify({ ...plan, approvals });
  const intake = parseIntake(text, repository);
  const contract = createContract(intake, issue, {
    scope: ['src/'], nonScope: [], acceptance: ['route'], checks: ['unit'],
  });
  const verification = { head, tree, contractDigest: contract.digest, status: 'passed' };
  const review = { ...verification, policyDigest, reviewDigest: digest('review') };
  const tip = action === 'push' ? previous : head;
  const link = { issue, number: 13, head: tip };
  const merged = action === 'cleanup';
  /** @type {import('./decision.mjs').Facts} */
  const facts = { version: 5, issue, intakeDigest: intake.intakeDigest, contract, verification, review,
    localRequested: true, local: { ...review, environmentDigest: digest('env') },
    links: action === 'create-pr' ? [] : [link] };
  const active = approvals.map(grant => grant.binding);
  /** @type {import('./decision.mjs').Observation} */
  const obs = { issue, repository, baseRef, bodyDigest, baseSha: previous, baseTip: previous,
    issueState: merged ? 'CLOSED' : 'OPEN', head, tree, policyDigest, localEnvironmentDigest: digest('env'),
    clean: true, resources: true, ownership: 'idle', approvals: [...active], changedFiles: ['src/app'],
    changeset: 'not-required', dependencies: [], pr: facts.links.length ? {
      number: 13, head: tip, baseRef, state: merged ? 'MERGED' : 'OPEN', mergeable: 'MERGEABLE',
      verify: { head, status: 'passed' }, ...(merged ? { mergeSha: previous } : {}),
    } : null };
  let revision = 1;
  /** @type {import('./publish.mjs').State} */
  const state = { lane, issue, get revision() { return revision; }, purposeVersion: digest(action),
    owner, branch, text, facts, active, pending: null };
  /** @type {import('./publish.mjs').Remote} */
  const remote = { obs, branch, owner, tip, marker: null };
  /** @type {import('./publish.mjs').Operation[]} */
  const writes = [];
  /** @type {import('./publish.mjs').Adapter} */
  const io = {
    actor: 'lead', read: () => structuredClone(state), observe: () => structuredClone(remote),
    withLock: record => record(),
    write(operation) { state.pending = operation; revision++; },
    execute(operation) { writes.push(operation); return 'success'; },
  };
  const invoke = () => publish({ action, head, revision: state.revision }, io);
  return { invoke, io, remote, state, writes, facts, obs };
}

export function store(action) {
  const lane = fixture(action);
  // state() exposes mutable projections for fault injection. Only record
  // replaces the committed part of the same issue; read returns both.
  let issue = { projection: structuredClone(lane.state) };
  const { io } = lane;
  io.read = () => {
    const { committed, ...projection } = issue.projection;
    return structuredClone(issue.committed ? { ...projection, committed: issue.committed } : projection);
  };
  io.write = pending => {
    const state = issue.projection;
    issue.projection = { ...state, revision: state.revision + 1, pending };
  };
  io.record = (next, revision) => {
    const state = issue.projection;
    assert.equal(revision, state.revision);
    assert.equal(next.revision, revision + 1);
    assert.equal(next.pending, null);
    assert.equal(next.observed[state.pending.key].status, 'observed');
    const { committed, ...projection } = next;
    issue = { committed, projection };
  };
  const invoke = () => publish({ action, head, revision: issue.projection.revision }, io);
  function select(next, nextTree) {
    const target = { head: next, tree: nextTree };
    Object.assign(lane.obs, target);
    const { verification, review, local } = issue.projection.facts;
    for (const proof of [verification, review, local]) { Object.assign(proof, target); }
  }
  return { ...lane, invoke, select, state: () => issue.projection };
}
