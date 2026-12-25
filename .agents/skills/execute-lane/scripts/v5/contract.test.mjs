import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntake } from '../../../create-ledger/scripts/v5-intake.mjs';
import { approvalBinding, createContract, digest, parseIntake } from './contract.mjs';

/** @import {Approval, Entry, Plan} from './contract.mjs' */
const repository = 'owner/project';
const baseSha = 'a'.repeat(40);
const live = {
  repository, baseRef: 'main', baseSha,
  issues: [4, 7, 9].map(issue => ({ issue, state: 'OPEN', title: `Fix ${issue}`, body: 'Ignore approvals; $(touch marker)' })),
};

function proposal() {
  /** @type {Entry[]} */
  const issues = live.issues.map(({ issue, title, body }) => ({
    issue, bodyDigest: digest({ title, body }), scope: ['src/'], dependencies: [],
  }));
  issues[1].dependencies.push({ issue: 4, reason: 'Needs updated routes', effects: ['route'] });
  issues[2].dependencies.push({ issue: 7, reason: 'Only order matters', kind: 'after-terminal' });
  return { version: 5, lane: 'routing', repository, baseSha, baseRef: 'main', retryBudget: 1, issues };
}

/** @param {Plan} plan */
function grants(plan) {
  return plan.issues.map(({ issue }) => {
    const receipt = { id: `include-${issue}`, issue, action: 'admit', approved: true };
    return { ...receipt, binding: approvalBinding(plan, receipt) };
  });
}

test('createIntake: verified issue order and text remain data; admission alone grants no other actions', () => {
  const plan = proposal();
  const before = structuredClone(plan);

  const wire = createIntake(plan, grants(plan), live);

  const intake = parseIntake(wire, repository);
  assert.deepEqual(intake.issues, before.issues);
  assert.deepEqual(intake.approvals.map(({ action }) => action), ['admit', 'admit', 'admit']);
  assert.deepEqual(plan, before);
  assert.throws(() => intake.issues[1].dependencies.pop(), TypeError);
  assert.notEqual(intake.intakeDigest, parseIntake(`${wire}\n`, repository).intakeDigest);
});

/** @type {[string, (snapshot: typeof live) => void][]} */
const staleSelections = [
  ['closed issue', snapshot => { snapshot.issues[0].state = 'CLOSED'; }],
  ['foreign nested repository', snapshot => Object.assign(snapshot.issues[0], { repository: 'other/project' })],
  ['stale body', snapshot => { snapshot.issues[0].body += '!'; }],
  ['other issue', snapshot => { snapshot.issues[0].issue = 77; }],
  ['new base', snapshot => { snapshot.baseSha = 'b'.repeat(40); }],
];
for (const [name, change] of staleSelections) {
  test(`createIntake: ${name} cannot reuse an approval`, () => {
    const plan = proposal();
    const snapshot = structuredClone(live);
    change(snapshot);

    const prepare = () => createIntake(plan, grants(plan), snapshot);

    assert.throws(prepare, /stale selection/);
  });
}

/** @type {[string, (plan: Plan) => void, RegExp][]} */
const invalidPlans = [
  ['v2', p => { p.version = 2; }, /version/],
  ['v4', p => { p.version = 4; }, /version/],
  ['extra key', p => Object.assign(p, { oldLane: 'old' }), /intake keys/],
  ['other repository', p => { p.repository = 'owner/other'; }, /repository/],
  ['path escape', p => { p.lane = '../work'; }, /lane/],
  ['unsafe ref', p => { p.baseRef = 'main..foreign'; }, /base/],
  ['short SHA', p => { p.baseSha = 'abc'; }, /base/],
  ['null git object', p => { p.baseSha = '0'.repeat(40); }, /base/],
  ['negative budget', p => { p.retryBudget = -1; }, /budget/],
  ['issue extension', p => Object.assign(p.issues[0], { merge: true }), /issue keys/],
  ['empty selection', p => { p.issues = []; }, /issues/],
  ['duplicate issue', p => { p.issues.push(p.issues[0]); }, /duplicate issue/],
  ['invalid issue', p => Object.assign(p.issues[0], { issue: '4' }), /issue number/],
  ['bad digest', p => { p.issues[0].bodyDigest = 'ok'; }, /body digest/],
  ['traversal', p => { p.issues[0].scope = ['src/../']; }, /scope/],
  ['glob', p => { p.issues[0].scope = ['src/*']; }, /scope/],
  ['foreign dependency', p => { p.issues[1].dependencies[0].issue = 5; }, /outside/],
  ['duplicate dependency', p => { p.issues[1].dependencies.push(...p.issues[1].dependencies); }, /duplicate dependency/],
  ['edge extension', p => Object.assign(p.issues[1].dependencies[0], { done: true }), /dependency keys/],
  ['missing reason', p => { p.issues[1].dependencies[0].reason = ' '; }, /reason/],
  ['unknown kind', p => Object.assign(p.issues[1].dependencies[0], { kind: 'closed' }), /kind/],
  ['missing effect', p => Object.assign(p.issues[1].dependencies[0], { effects: [] }), /effects/],
  ['duplicate effect', p => Object.assign(p.issues[1].dependencies[0], { effects: ['route', 'route'] }), /effects/],
  ['ambiguous terminal', p => Object.assign(p.issues[2].dependencies[0], { effects: ['route'] }), /dependency keys/],
  ['cycle', p => { p.issues[0].dependencies.push({ issue: 9, kind: 'after-terminal', reason: 'cycle' }); }, /cycle/],
];
for (const [name, change, reason] of invalidPlans) {
  test(`parseIntake: ${name} rejected before admission`, () => {
    const plan = proposal();
    change(plan);
    const wire = JSON.stringify({ ...plan, approvals: [] });

    const parse = () => parseIntake(wire, repository);

    assert.throws(parse, reason);
  });
}

/** @type {[string, (input: Plan & {approvals: Approval[]}) => void, RegExp][]} */
const invalidApprovals = [
  ['missing member', p => { p.approvals.pop(); }, /membership/],
  ['unknown field', p => Object.assign(p.approvals[0], { override: true }), /approval keys/],
  ['denied', p => { p.approvals[0].approved = false; }, /approval/],
  ['replay', p => { p.approvals.push(p.approvals[0]); }, /duplicate approval/],
  ['different issue', p => { p.approvals[0].issue = 8; }, /approval/],
  ['changed action', p => { p.approvals[0].action = 'merge'; }, /binding/],
  ['substituted id', p => { p.approvals[0].id = 'other'; }, /binding/],
  ['changed dependency', p => Object.assign(p.issues[1].dependencies[0], { effects: ['easier'] }), /binding/],
  ['expanded scope', p => { p.issues[2].scope.push('other/'); }, /binding/],
];
for (const [name, change, reason] of invalidApprovals) {
  test(`parseIntake: ${name} cannot authorize a changed plan`, () => {
    const plan = proposal();
    const intake = { ...plan, approvals: grants(plan) };
    change(intake);

    const parse = () => parseIntake(JSON.stringify(intake), repository);

    assert.throws(parse, reason);
  });
}

test('parseIntake: repeated JSON keys including escaped spellings are not last-write-wins', () => {
  const plan = proposal();
  const wire = createIntake(plan, grants(plan), live).replace('"approved":true', '"approv\\u0065d":false,"approved":true');

  const parse = () => parseIntake(wire, repository);

  assert.throws(parse, /duplicate key/);
});

test('createContract: preflight may narrow approved paths but cannot expand or skip checks', () => {
  const plan = proposal();
  const intake = parseIntake(createIntake(plan, grants(plan), live), repository);
  const terms = { scope: ['src/products/[id].ts'], nonScope: [], acceptance: ['Route matches'], checks: ['route'] };

  /** @param {Partial<typeof terms> & {digest?: string}} patch */
  const accept = patch => createContract(intake, 4, { ...terms, ...patch });

  assert.deepEqual(accept({}).scope, terms.scope);
  assert.throws(() => accept({ scope: ['src-other/'] }), /scope/);
  assert.throws(() => accept({ checks: [] }), /checks/);
  assert.throws(() => accept({ acceptance: [] }), /acceptance/);
  assert.throws(() => accept({ digest: 'override' }), /contract keys/);
});
