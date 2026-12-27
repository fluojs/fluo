import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalBinding, createContract, parseIntake } from './contract.mjs';
import { decideNext } from './decision.mjs';

const repository = 'owner/project';
const baseSha = '1'.repeat(40);
const baseTip = '2'.repeat(40);
const head = '3'.repeat(40);
const tree = '4'.repeat(40);
const mergeSha = '5'.repeat(40);
const policyDigest = '6'.repeat(64);
const bodyDigest = '7'.repeat(64);
const previous = { issue: 4, number: 12, head: '8'.repeat(40) };
const current = { issue: 7, number: 13, head };
const effect = { id: 'route', passed: true };

/** @param {{kind?: 'requires-change' | 'after-terminal', actions?: string[]}} [options] */
function scenario({ kind, actions = ['work', 'publish', 'merge', 'cleanup'] } = {}) {
  const edge = { issue: 4, reason: 'Routing change required' };
  /** @type {import('./contract.mjs').Entry[]} */
  const issues = [
    { issue: 4, bodyDigest, scope: ['lib/'], dependencies: [] },
    { issue: 7, bodyDigest, scope: ['src/'], dependencies: [
      kind === 'after-terminal' ? { ...edge, kind } : { ...edge, kind, effects: ['route', 'listener'] },
    ] },
  ];
  const plan = { version: 5, lane: 'routing', repository, baseRef: 'main', baseSha, retryBudget: 1, issues };
  const approvals = [4, 7].flatMap(issue => ['admit', ...(issue === 7 ? actions : ['work', 'merge', 'cleanup'])]
    .map(action => {
      const grant = { id: `${issue}-${action}`, issue, action, approved: true };
      return { ...grant, binding: approvalBinding(plan, grant) };
    }));
  const wire = JSON.stringify({ ...plan, approvals });
  const intake = parseIntake(wire, repository);
  const contract = createContract(intake, 7, {
    scope: ['src/'], nonScope: ['src/private/'], acceptance: ['Supports routes'], checks: ['route'],
  });
  const target = { head, tree, contractDigest: contract.digest };
  const facts = {
    version: 5, issue: 7, intakeDigest: intake.intakeDigest, contract, links: [previous, current],
    verification: { ...target, status: 'passed' }, review: { ...target, policyDigest, status: 'passed' },
  };
  const upstream = {
    repository, issue: 4, bodyDigest, issueState: 'CLOSED',
    pr: { number: 12, head: previous.head, state: 'MERGED', baseRef: 'main', mergeSha },
    proof: { mergeSha, tip: baseTip, included: true, effects: [effect, { id: 'listener', passed: true }] },
  };
  const obs = {
    repository, issue: 7, bodyDigest, issueState: 'OPEN', baseRef: 'main', baseSha, baseTip,
    head, tree, policyDigest, changedFiles: ['src/app.ts'], changeset: 'not-required',
    ownership: 'idle', clean: true, resources: true, dependencies: [upstream],
    approvals: approvals.map(({ binding }) => binding),
    pr: { number: 13, head, state: 'OPEN', baseRef: 'main', mergeable: 'MERGEABLE', verify: { head, status: 'passed' } },
  };
  return structuredClone({ wire, facts, obs, upstream });
}

/** @typedef {ReturnType<typeof scenario>} Scenario */
/** @param {Scenario} input */
const decide = ({ wire, facts, obs }) => decideNext(wire, facts, obs);

test('decideNext: exact linked merge and all current effects permit a deterministic read-only decision', () => {
  const scenarioInput = scenario();
  const before = structuredClone(scenarioInput);

  const decisions = [decide(scenarioInput), decide(scenarioInput)];

  assert.equal(decisions[0].action, 'merge');
  assert.equal(decisions[0].status, 'ready');
  assert.equal(decisions[0].outcome, null);
  assert.deepEqual(decisions[0], decisions[1]);
  assert.deepEqual(scenarioInput, before);
});

/** @type {[string, (prior: Scenario['upstream']) => void, string][]} */
const unmetCases = [
  ['closed only', u => Object.assign(u, { pr: null }), 'dependency-merge'],
  ['open PR', u => { u.pr.state = 'OPEN'; }, 'dependency-merge'],
  ['unrelated PR', u => { u.pr.number++; }, 'dependency-merge'],
  ['another head', u => { u.pr.head = head; }, 'dependency-merge'],
  ['wrong branch', u => { u.pr.baseRef = 'dev'; }, 'dependency-merge'],
  ['unreachable merge', u => { u.proof.included = false; }, 'dependency-inclusion'],
  ['unrelated merge proof', u => { u.proof.mergeSha = head; }, 'dependency-inclusion'],
  ['cached proof on old tip', u => { u.proof.tip = baseSha; }, 'dependency-inclusion'],
  ['reverted effect', u => { u.proof.effects[0].passed = false; }, 'dependency-effect'],
  ['unchecked effect', u => { u.proof.effects.pop(); }, 'dependency-effect'],
  ['duplicate effect', u => { u.proof.effects[1].id = 'route'; }, 'dependency-effect'],
  ['conflicting effect', u => Object.assign(u.proof.effects[0], { failed: true }), 'dependency-effect'],
  ['partial upstream lookup', u => Object.assign(u, { failed: true }), 'dependency-observation'],
  ['untrusted result', u => Object.assign(u.proof.effects[0], { passed: 'true' }), 'dependency-effect'],
  ['other repository', u => { u.repository = 'owner/fork'; }, 'dependency-observation'],
  ['different issue text', u => { u.bodyDigest = policyDigest; }, 'dependency-observation'],
];
for (const [name, change, reason] of unmetCases) {
  test(`requires-change: ${name} holds even a merge-ready dependent`, () => {
    const input = scenario({ kind: 'requires-change' });
    change(input.upstream);
    const before = structuredClone(input);

    const decision = decide(input);

    assert.deepEqual([decision.action, decision.status, decision.reason], ['wait', 'waiting', reason]);
    assert.deepEqual(decision.wakeOn, { issue: 4, event: 'dependency' });
    assert.deepEqual(input, before);
  });
}

/** @type {['after-terminal' | undefined, string, string][]} */
const terminalCases = [
  [undefined, 'CLOSED', 'wait'], ['after-terminal', 'OPEN', 'wait'], ['after-terminal', 'CLOSED', 'preflight'],
];
for (const [kind, issueState, expected] of terminalCases) {
  test(`dependency: ${kind ?? 'default'} + ${issueState} without change -> ${expected}`, () => {
    const input = scenario({ kind });
    Object.assign(input.upstream, { pr: null, issueState });
    Object.assign(input.facts, { contract: null });

    const decision = decide(input);

    assert.equal(decision.action, expected);
  });
}

/** @param {Scenario} input */
function merged({ obs }) {
  Object.assign(obs, { issueState: 'CLOSED', pr: { ...obs.pr, state: 'MERGED', mergeSha } });
}

/** @param {Scenario} input */
function unpublished({ facts, obs }) {
  facts.links.pop();
  Object.assign(obs, { pr: null });
}

/** @param {Scenario} input */
function behind({ obs, facts }) {
  obs.pr.head = facts.links[1].head = baseSha;
}

/** @param {Scenario} input @param {object} [patch] */
const requested = ({ facts }, patch = {}) => Object.assign(facts, { localRequested: true, local: { ...facts.review, ...patch } });

/** @param {Scenario} input @param {object} [patch] */
function reviewedAgain(input, patch = {}) {
  Object.assign(input.facts.review, { reviewDigest: '9'.repeat(64) });
  Object.assign(input.obs, { localEnvironmentDigest: 'a'.repeat(64) });
  requested(input, { environmentDigest: 'a'.repeat(64), ...patch });
}

/** @type {[string, (input: Scenario) => void, string][]} */
const stages = [
  ['no contract', ({ facts }) => Object.assign(facts, { contract: null }), 'preflight'],
  ['no candidate', input => {
    unpublished(input);
    Object.assign(input.obs, { head: null, tree: null, changedFiles: [] });
  }, 'implement'],
  ['new tree', ({ obs }) => { obs.tree = baseSha; }, 'verify'],
  ['new review policy', ({ obs }) => { obs.policyDigest = bodyDigest; }, 'review'],
  ['stale review head', ({ facts }) => { facts.review.head = baseSha; }, 'review'],
  ['requested reproduction', ({ facts }) => Object.assign(facts, { localRequested: true }), 'verify-local'],
  ['reviewed without optional local CI', unpublished, 'create-pr'],
  ['linked previous remote head', behind, 'push'],
  ['prior local policy before create-pr', input => { unpublished(input); requested(input, { policyDigest: bodyDigest }); }, 'verify-local'],
  ['prior local policy before push', input => { behind(input); requested(input, { policyDigest: bodyDigest }); }, 'verify-local'],
  ['prior local policy before merge', input => requested(input, { policyDigest: bodyDigest }), 'verify-local'],
  ['local without a policy', input => requested(input, { policyDigest: undefined }), 'verify-local'],
  ['current policy and requested local', requested, 'merge'],
  ['new review under the same policy', input => reviewedAgain(input, { reviewDigest: bodyDigest }), 'verify-local'],
  ['local missing the review identity', input => reviewedAgain(input, { reviewDigest: undefined }), 'verify-local'],
  ['changed local environment', input => reviewedAgain(input, { environmentDigest: bodyDigest }), 'verify-local'],
  ['exact review and local environment', reviewedAgain, 'merge'],
  ['authorized cleanup after merge', merged, 'cleanup'],
  ['unrelated main advancement', ({ obs, upstream }) => { obs.baseTip = upstream.proof.tip = tree; }, 'merge'],
  ['changed cause within budget', ({ facts, obs }) => {
    Object.assign(facts, { failure: bodyDigest, usedRetries: 0 });
    Object.assign(obs, { recovery: { failure: bodyDigest, kind: 'cause-change', evidence: policyDigest } });
  }, 'merge'],
];
for (const [name, change, expected] of stages) {
  test(`decideNext: ${name} selects ${expected}`, () => {
    const input = scenario();
    change(input);

    const decision = decide(input);

    assert.equal(decision.action, expected);
  });
}

/** @type {[string, (input: Scenario) => void, string, string][]} */
const holds = [
  ['changed body', ({ obs }) => { obs.bodyDigest = policyDigest; }, 'recontract', 'body-drift'],
  ['changed ref', ({ obs }) => { obs.baseRef = 'other'; }, 'recontract', 'base-drift'],
  ['lost pinned ancestor', ({ obs }) => Object.assign(obs, { baseSha: null }), 'recontract', 'base-drift'],
  ['sibling directory', ({ obs }) => { obs.changedFiles.push('src-other/code.ts'); }, 'recontract', 'scope-drift'],
  ['excluded path', ({ obs }) => { obs.changedFiles.push('src/private/key'); }, 'recontract', 'scope-drift'],
  ['unsafe path', ({ obs }) => { obs.changedFiles.push('src/../other'); }, 'recontract', 'scope-drift'],
  ['altered preflight', ({ facts }) => { facts.contract.acceptance.push('New goal'); }, 'recontract', 'contract-drift'],
  ['standing block', ({ facts, obs }) => { Object.assign(facts, { blocker: 'conflict' }); obs.dependencies = []; }, 'blocked', 'conflict'],
  ['observer unavailable', ({ obs }) => Object.assign(obs, { failed: true }), 'blocked', 'observation-failed'],
  ['pause', ({ facts }) => Object.assign(facts, { paused: true }), 'wait', 'paused'],
  ['live worker', ({ obs }) => { obs.ownership = 'running'; }, 'wait', 'running'],
  ['dirty checkout', ({ obs }) => { obs.clean = false; }, 'blocked', 'dirty-worktree'],
  ['stale intake', ({ facts }) => { facts.intakeDigest = policyDigest; }, 'blocked', 'stale-intake'],
  ['unlinked PR', ({ facts }) => { facts.links.pop(); }, 'blocked', 'pr-mismatch'],
  ['PR contradicted by nested origin', ({ obs }) => Object.assign(obs.pr, { repository: 'owner/fork' }), 'blocked', 'pr-mismatch'],
  ['open PR with a merge SHA', ({ obs }) => Object.assign(obs.pr, { mergeSha }), 'blocked', 'pr-mismatch'],
  ['closed issue with an open PR', ({ obs }) => Object.assign(obs, { issueState: 'CLOSED', resources: false }), 'blocked', 'preserve-work'],
  ['unlinked merged PR', input => { merged(input); input.obs.pr.number++; }, 'blocked', 'pr-mismatch'],
  ['missing observation', ({ obs }) => { obs.dependencies = []; }, 'wait', 'dependency-observation'],
  ['ambiguous dependency', ({ obs }) => { obs.dependencies.push(...obs.dependencies); }, 'wait', 'dependency-observation'],
  ['missing changeset', ({ obs }) => { obs.changeset = 'missing'; }, 'blocked', 'changeset-missing'],
  ['failed check', ({ facts }) => { facts.verification.status = 'failed'; }, 'blocked', 'verification-failed'],
  ['review block', ({ facts }) => { facts.review.status = 'blocked'; }, 'blocked', 'review-blocked'],
  ['review decision pending', ({ facts }) => { facts.review.status = 'needs-human-check'; }, 'blocked', 'needs-human-check'],
  ['extra review field', ({ facts }) => Object.assign(facts.review, { failed: true }), 'blocked', 'invalid-receipt'],
  ['applicable local failure', ({ facts }) => Object.assign(facts, { local: { ...facts.review, status: 'failed' } }), 'blocked', 'local-failed'],
  ['withdrawn failed local after merge', input => { merged(input); Object.assign(input.facts, { localRequested: false, local: { ...input.facts.review, status: 'failed' } }); }, 'blocked', 'local-binding'],
  ['failed verification after merge', input => { merged(input); input.facts.verification.status = 'failed'; }, 'blocked', 'verification-failed'],
  ['unresolved local failure after review change', input => requested(input, { policyDigest: bodyDigest, status: 'failed' }), 'blocked', 'local-failed'],
  ['old Verify', ({ obs }) => { obs.pr.verify.head = baseSha; }, 'wait', 'ci'],
  ['cancelled CI', ({ obs }) => { obs.pr.verify.status = 'cancelled'; }, 'blocked', 'ci-failed'],
  ['contradictory CI', ({ obs }) => Object.assign(obs.pr.verify, { cancelled: true }), 'blocked', 'ci-failed'],
  ['unknown mergeability', ({ obs }) => { obs.pr.mergeable = 'UNKNOWN'; }, 'wait', 'mergeability'],
  ['withdrawn merge approval', ({ obs }) => { obs.approvals.splice(-2, 1); }, 'blocked', 'merge-approval'],
  ['duplicate active approval', ({ obs }) => { obs.approvals.push(obs.approvals[0]); }, 'blocked', 'observation-failed'],
  ['failure without proof', ({ facts }) => Object.assign(facts, { failure: bodyDigest, usedRetries: 0 }), 'blocked', 'recovery-evidence'],
  ['recovery without new cause or external event', ({ facts, obs }) => {
    Object.assign(facts, { failure: bodyDigest, usedRetries: 0 });
    Object.assign(obs, { recovery: { failure: bodyDigest, kind: 'elapsed', evidence: policyDigest } });
  }, 'blocked', 'recovery-evidence'],
  ['no remaining budget', ({ facts, obs }) => {
    Object.assign(facts, { failure: bodyDigest, usedRetries: 1 });
    Object.assign(obs, { recovery: { failure: bodyDigest, kind: 'external-recovery', evidence: policyDigest } });
  }, 'blocked', 'retry-budget'],
];
for (const [name, change, action, reason] of holds) {
  test(`decideNext: ${name} prevents assignment and remote writes`, () => {
    const input = scenario();
    change(input);

    const decision = decide(input);

    assert.deepEqual([decision.action, decision.reason], [action, reason]);
    assert.ok(decision.wakeOn?.event);
  });
}

test('decideNext: invalid cancellation or contract shape cannot be interpreted as active work', () => {
  const { wire, facts, obs } = scenario();

  /** @param {object} patch */
  const plan = patch => decideNext(wire, { ...facts, ...patch }, obs);

  assert.throws(() => plan({ cancelled: 'true' }), /issue facts/);
  assert.throws(() => plan({ contract: false }), /issue facts/);
});

/** @type {[string[], (input: Scenario) => void, string][]} */
const permissions = [
  [[], ({ facts }) => Object.assign(facts, { contract: null }), 'work-approval'],
  [['work'], unpublished, 'publish-approval'],
  [['work', 'publish'], () => {}, 'merge-approval'],
  [['work', 'publish', 'merge'], merged, 'cleanup-approval'],
];
for (const [actions, change, reason] of permissions) {
  test(`decideNext: admission does not confer ${reason} from a sibling`, () => {
    const input = scenario({ actions });
    change(input);

    const decision = decide(input);

    assert.deepEqual([decision.action, decision.reason], ['blocked', reason]);
    assert.equal(decision.outcome, reason === 'cleanup-approval' ? 'merged' : null);
  });
}

for (const outcome of ['merged', 'externally-closed', 'cancelled']) {
  test(`decideNext: ${outcome} is separate from finishing post-work`, () => {
    const input = scenario();
    input.obs.resources = false;
    if (outcome === 'merged') {
      merged(input);
    } else {
      unpublished(input);
      input.obs.issueState = 'CLOSED';
      Object.assign(input.facts, { cancelled: outcome === 'cancelled' });
    }

    const next = decide(input);
    const final = decideNext(input.wire, { ...input.facts, retrospective: outcome }, input.obs);

    assert.deepEqual([next.outcome, next.action], [outcome, 'retrospective']);
    assert.deepEqual([final.outcome, final.status], [outcome, 'finished']);
  });
}
