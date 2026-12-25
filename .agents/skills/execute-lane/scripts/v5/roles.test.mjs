import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test, { after } from 'node:test';
import { readRegisteredAgents, reviewerTargets, stageTargets } from '../dispatch-targets.mjs';
import { digest } from './contract.mjs';
import { admitRoleResult, resolveRole } from './roles.mjs';

const agents = readRegisteredAgents(resolve(import.meta.dirname, '../../../../..'));
const root = mkdtempSync(resolve(realpathSync(tmpdir()), 'roles-'));
after(() => rmSync(root, { recursive: true }));
const checkout = resolve(root, '.worktrees/issue-7');
mkdirSync(checkout, { recursive: true });
const alias = resolve(root, '.worktrees/alias');
symlinkSync(checkout, alias, 'dir');
const head = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const candidate = { head: 'c'.repeat(40), tree: 'd'.repeat(40) };
const blocked = { kind: 'input-preparation', fix_back_eligible: false };
const routes = [
  ['preflight', null, stageTargets.preflight, { proposalDigest: digest('proposal') }],
  ['implement', null, stageTargets.implement, { ...candidate, redDigest: digest('red'), greenDigest: digest('green') }],
  ...Object.entries(reviewerTargets).map(([axis, target]) => ['review', axis, target, { envelopeDigest: digest(axis) }]),
  ['retrospective', null, stageTargets.retro, { reportDigest: digest('report') }],
];

function fixture(index, path = checkout) {
  const [action, axis, dispatch, output] = routes[index];
  const agent = dispatch.subagent_type;
  const decision = {
    issue: 7, action, owner: 'lead', status: 'ready', reason: null, wakeOn: null,
    outcome: action === 'retrospective' ? 'merged' : null,
    evidence: { intakeDigest: digest('intake'), head: axis ? head : null, pr: null },
  };
  const assignment = {
    revision: 3, execution: 'attempt-1', checkout: path, head, tree, inputDigest: digest('input'),
    ...(['implement', 'review'].includes(action) && { contractDigest: digest('contract') }),
    ...(axis && { axis, policyDigest: digest('policy') }),
  };
  const runtime = { agent, model: agents[agent].models[0].model, available: true, checkout: path };
  return structuredClone({ context: { decision, assignment, agents, runtime }, output });
}

function completion(index, path = checkout) {
  const { context, output } = fixture(index, path);
  const { assignmentDigest } = resolveRole(context);
  const result = { agent: context.runtime.agent, assignmentDigest, output };
  const observed = {
    agent: result.agent, assignmentDigest, checkout: path, outputDigest: digest(output),
    ...(index === 1 ? candidate : { head, tree }),
  };
  return { context, result, observed };
}

test('resolveRole: regular file under .worktrees -> no local commit assignment', () => {
  const file = resolve(root, '.worktrees/file');
  writeFileSync(file, 'not a checkout');
  const { context } = fixture(1, file);

  const assign = () => resolveRole(context);

  assert.throws(assign, { ...blocked, code: 'role-checkout' });
});

test('admitRoleResult: review directory replaced by a file -> reject the original result', () => {
  const directory = mkdtempSync(resolve(root, '.worktrees/review-'));
  const { context, result, observed } = completion(3, directory);
  rmdirSync(directory);
  writeFileSync(directory, 'not a checkout');

  const admit = () => admitRoleResult(context, result, observed);

  assert.throws(admit, { ...blocked, code: 'role-checkout' });
});

for (const [index, [action, axis, dispatch]] of routes.entries()) {
  test(`resolveRole: ${axis ?? action} -> only its registered worker can return the observed artifact`, () => {
    const { context, result, observed } = completion(index);
    const before = structuredClone(context);

    const role = resolveRole(context);

    assert.deepEqual(role.dispatch, dispatch);
    assert.equal(role.worker, axis ?? (action === 'retrospective' ? 'retro' : action));
    assert.equal(role.access, action === 'implement' ? 'local-commit' : 'read-only');
    assert.deepEqual(admitRoleResult(context, result, observed), result);
    for (const agent of Object.keys(agents).filter(name => name !== result.agent)) {
      assert.throws(() => admitRoleResult(context, { ...result, agent }, observed), blocked);
    }
    assert.deepEqual(context, before);
  });
}

for (const [label, index, alter] of [
  ['missing registration', 0, c => delete c.agents[c.runtime.agent]],
  ['registered preflight without models', 0, c => { c.agents[c.runtime.agent].models = []; }],
  ['missing runtime', 0, c => delete c.runtime],
  ['provider unavailable', 3, c => { c.runtime.available = false; }],
  ['unregistered model', 1, c => { c.runtime.model = 'other/model'; }],
  ['category alias', 2, c => { c.runtime.agent = 'deep-high'; }],
  ['wrong actual agent', 1, c => { c.runtime.agent = stageTargets.preflight.subagent_type; }],
  ['missing owner', 0, c => delete c.decision.owner],
  ['child delegation', 1, c => { c.decision.owner = c.runtime.agent; }],
  ['paused', 2, c => { c.decision.status = 'paused'; }],
  ['remote action', 1, c => { c.decision.action = 'merge'; }],
  ['other checkout', 1, c => { c.runtime.checkout = resolve(checkout, '..'); }],
  ['relative checkout', 1, c => { c.runtime.checkout = c.assignment.checkout = '.'; }],
  ['checkout alias', 1, c => { c.runtime.checkout = c.assignment.checkout = alias; }],
  ['implementation in repository root', 1, c => { c.runtime.checkout = c.assignment.checkout = root; }],
  ['reviewer write tool', 4, c => { c.agents[c.runtime.agent].tools.apply_patch = true; }],
  ['delegation tool', 1, c => { c.agents[c.runtime.agent].tools.task = true; }],
  ['missing implementer tool', 1, c => { c.agents[c.runtime.agent].tools.bash = false; }],
  ['unknown assignment key', 2, c => { c.assignment.write = true; }],
  ['malformed assignment', 0, c => { c.assignment = []; }],
  ['missing input', 5, c => delete c.assignment.inputDigest],
  ['missing contract', 1, c => delete c.assignment.contractDigest],
  ['missing policy', 4, c => delete c.assignment.policyDigest],
  ['stale review head', 2, c => { c.assignment.head = candidate.head; }],
  ['inherited axis', 2, c => { c.assignment.axis = 'constructor'; }],
]) {
  test(`resolveRole: ${label} -> input-preparation without fix-back`, () => {
    const { context } = fixture(index);
    alter(context);
    const before = structuredClone(context);

    const attempt = () => resolveRole(context);

    assert.throws(attempt, blocked);
    assert.deepEqual(context, before);
  });
}

for (const [label, index, alter] of [
  ['success without evidence', 0, run => { run.observed = null; }],
  ['unassigned worker', 1, run => { run.observed.agent = 'other'; }],
  ['wrong observed checkout', 1, run => { run.observed.checkout += '/other'; }],
  ['stale execution', 1, run => { run.context.assignment.execution = 'attempt-2'; }],
  ['stale review revision', 3, run => { run.context.assignment.revision++; }],
  ['stale policy', 4, run => { run.context.assignment.policyDigest = digest('new'); }],
  ['stale observed tree', 2, run => { run.observed.tree = candidate.tree; }],
  ['stale observed head', 1, run => { run.observed.head = head; }],
  ['wrong evidence digest', 0, run => { run.observed.outputDigest = digest('other'); }],
  ['other assignment', 0, run => { run.observed.assignmentDigest = digest('other'); }],
  ['alias in return', 3, run => { run.result.agent = 'code'; }],
  ['command text', 0, run => { run.result = 'SUCCESS'; }],
]) {
  test(`admitRoleResult: ${label} -> no admission`, () => {
    const run = completion(index);
    alter(run);

    const attempt = () => admitRoleResult(run.context, run.result, run.observed);

    assert.throws(attempt, blocked);
  });
}

for (const [label, index, patch] of [
  ['contract acceptance', 0, { approved: true }],
  ['self-approval', 1, { approve: true }],
  ['missing RED', 1, { redDigest: null }],
  ['same proof twice', 1, { greenDigest: digest('red') }],
  ['unchanged commit', 1, { head }],
  ['reviewer write', 2, { write: true }],
  ['review vote', 3, { verdict: 'PASS' }],
  ['delegation', 4, { dispatch: stageTargets.implement }],
  ['automatic policy change', 5, { apply: true }],
]) {
  test(`admitRoleResult: even matching bytes cannot authorize ${label}`, () => {
    const { context, result, observed } = completion(index);
    Object.assign(result.output, patch);
    observed.outputDigest = digest(result.output);
    if (patch.head) { observed.head = patch.head; }

    const attempt = () => admitRoleResult(context, result, observed);

    assert.throws(attempt, blocked);
  });
}
