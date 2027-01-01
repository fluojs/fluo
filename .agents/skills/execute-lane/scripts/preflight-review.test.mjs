import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyReviewAxes, issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { aggregateReviewerGate, assertFormatError, assertReview, assertReviewTasks,
  buildReviewFact, validateReviewFact } from '../../review-head/scripts/contracts.mjs';

const all = ['contract', 'code', 'verification'];
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const issue = { title: 'Keep public behavior', body: 'Check route precedence' };
const policy = { sha256: issueDigest(issue), active_axes: all, work_sha256: 'c'.repeat(64),
  review_input_sha256: 'd'.repeat(64) };
const gate = () => ({
  head_sha: head, preflight_sha256: policy.sha256, active_axes: all,
  reviews: all.map((reviewer) => ({
    reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: head,
    preflight_sha256: policy.sha256, work_sha256: policy.work_sha256,
    review_input_sha256: policy.review_input_sha256,
    verdict_signal: 'PASS', blockers: [],
    evidence: [{ acceptance: issue.title, locations: ['src/a.ts:1'] }], observations: [],
  })),
});

test('#4128 new review admission: unsubstantiated PASS -> rejected instead of accepted fact', () => {
  const { reviews } = gate();
  for (const review of reviews) review.evidence = [];

  assert.throws(() => buildReviewFact({ head_sha: head, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews }, head, policy), TypeError);
  for (const review of reviews) { delete review.evidence; delete review.observations; }
  assert.throws(() => buildReviewFact({ head_sha: head, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews }, head, policy), TypeError);
});

test('#4128 review evidence: exact structure and observations -> enforced without changing verdict', () => {
  const input = gate();
  const fact = buildReviewFact(input, head, policy);
  assert.equal(fact.verdict, 'pass');
  for (const patch of [
    { evidence: undefined }, { observations: undefined }, { evidence: [] },
    { evidence: [{ acceptance: '', locations: ['src/a.ts:1'] }] },
    { evidence: [{ acceptance: 'behavior', locations: [] }] },
    { evidence: [{ acceptance: 'behavior', locations: ['/src/a.ts:1'] }] },
    { evidence: [{ acceptance: 'behavior', locations: ['../a.ts:1'] }] },
    { evidence: [{ acceptance: 'behavior', locations: ['src/a.ts:0'] }] },
    { evidence: [{ acceptance: 'behavior', locations: ['src/a.ts'] }] },
    { evidence: [{ acceptance: 'behavior', locations: ['src/a.ts:1'], extra: true }] },
    { observations: [''] }, { observations: [1] }, { observations: 'optional' },
  ]) {
    assert.throws(() => buildReviewFact({ ...input,
      reviews: [{ ...fact.reviews[0], ...patch }, ...fact.reviews.slice(1)] }, head, policy), TypeError);
  }
  for (const signal of ['PASS', 'NEEDS-HUMAN-CHECK', 'BLOCK']) {
    const blockers = signal === 'BLOCK' ? [{ reviewer: 'contract', signature: 'regression',
      evidence: 'src/a.ts:1', fix_back_eligible: true, status: 'unresolved' }] : [];
    const reviews = [{ ...fact.reviews[0], verdict_signal: signal, blockers }, ...fact.reviews.slice(1)];
    const plain = buildReviewFact({ ...input, reviews }, head, policy);
    const observed = buildReviewFact({ ...input, reviews: reviews.map((review) => ({
      ...review, observations: ['Unrelated baseline behavior remains unchanged'],
    })) }, head, policy);
    assert.equal(observed.verdict, plain.verdict);
    assert.deepEqual(observed.blockers, plain.blockers);
    assert.throws(() => buildReviewFact({ ...input, reviews: [{ ...reviews[0],
      observations: [null] }, ...reviews.slice(1)] }, head, policy), TypeError);
  }
});

test('review locations reject controls and wildcards but allow spaces and Unicode', () => {
  const input = gate();
  const [entry] = input.reviews[0].evidence;
  for (const char of [...Array.from({ length: 32 }, (_, n) => String.fromCodePoint(n)), '?', '*', '\\']) {
    entry.locations = [`src/a${char}b.ts:1`];
    assert.throws(() => aggregateReviewerGate(input, policy), /locations/);
  }
  entry.locations = ['src/경로 예시.ts:1'];
  assert.equal(aggregateReviewerGate(input, policy).verdict, 'pass');
});

test('review blockers must be unresolved and unique per reviewer even with different evidence', () => {
  const input = gate();
  const code = input.reviews[1];
  const blocker = { reviewer: 'code', signature: 'precedence', status: 'unresolved',
    evidence: 'src/a.ts:1', fix_back_eligible: false };
  const second = { ...blocker, signature: 'fallback', evidence: 'src/a.ts:2' };
  const blocked = { ...code, verdict_signal: 'BLOCK', blockers: [blocker, second] };
  const assignment = { task: 'code-task', reviewer: 'code', head };
  const diagnose = review => assertFormatError({ task: assignment.task, review: {
    ...review, evidence: [{ ...code.evidence[0], analysis: 'Fallback precedes the explicit route.' }],
  } }, assignment, policy);
  input.reviews[1] = blocked;
  assert.doesNotThrow(() => diagnose(blocked));
  assert.deepEqual(aggregateReviewerGate(input, policy), { verdict: 'block', blockers: blocked.blockers });
  for (const [invalid, reason] of [
    [{ ...second, status: 'remediated' }, /unresolved/],
    [{ ...second, signature: blocker.signature }, /signature/],
  ]) {
    input.reviews[1] = { ...blocked, blockers: [blocker, invalid] };
    assert.throws(() => aggregateReviewerGate(input, policy), reason);
    assert.throws(() => assertReview(input.reviews[1], head, policy.sha256, policy.work_sha256), reason);
    assert.throws(() => diagnose(input.reviews[1]), reason);
  }
});

test('only split analysis is a presentation error, not a refusal, missing evidence or wrong assignment', () => {
  const [, code, verification] = gate().reviews;
  const assignment = { task: 'verification-task', reviewer: 'verification', head };
  const entry = { ...verification.evidence[0], analysis: 'Numeric equality holds.' };
  const review = { ...verification, evidence: [entry] };
  const original = { task: assignment.task, review };
  assert.throws(() => assertReview(review, head, policy.sha256, policy.work_sha256), /evidence/);
  assert.doesNotThrow(() => assertFormatError(original, assignment, policy));
  for (const patch of [{ task: 'other' }, { refused: true }, { unavailable: true }, { review: undefined }]) {
    assert.throws(() => assertFormatError({ ...original, ...patch }, assignment, policy), TypeError);
  }
  for (const patch of [
    { agent: code.agent }, { reviewer: 'code', agent: code.agent }, { reviewed_head_sha: base },
    { preflight_sha256: 'b'.repeat(64) }, { work_sha256: 'a'.repeat(64) }, { review_input_sha256: 'a'.repeat(64) },
    { verdict_signal: 'REFUSED' }, { verdict_signal: 'BLOCK' }, { observations: [null] }, { blockers: [{}] },
    { evidence: [] }, { evidence: verification.evidence }, { evidence: [{ ...entry, locations: ['../file:2'] }] },
    { evidence: [{ ...entry, analysis: ' ' }] }, { evidence: [{ ...entry, extra: true }] },
  ]) assert.throws(() => assertFormatError({ ...original, review: { ...review, ...patch } }, assignment, policy), TypeError);
});

test('canonical reissue preserves BLOCK, eligibility and unresolved questions; it never grants a pass', () => {
  const input = gate();
  const code = input.reviews[1];
  const blocker = { reviewer: 'code', signature: 'fallback', status: 'unresolved',
    evidence: 'src/a.ts:1', fix_back_eligible: false };
  const tasks = Object.fromEntries(all.map(axis => [axis, { assigned: axis, returned: axis }]));
  const check = () => assertReviewTasks(tasks, input, policy);
  const [entry] = code.evidence;
  const analysis = 'Fallback precedes the explicit route.';
  for (const verdict_signal of ['BLOCK', 'NEEDS-HUMAN-CHECK']) {
    const decision = { ...code, verdict_signal, observations: ['Should fallbacks take precedence?'],
      blockers: verdict_signal === 'BLOCK' ? [blocker] : [] };
    tasks.code.original = { task: 'code', review: { ...decision, evidence: [{ ...entry, analysis }] } };
    const evidence = [{ ...entry, acceptance: `${entry.acceptance} ${analysis}` }];
    input.reviews[1] = { ...decision, evidence };
    assert.doesNotThrow(check);
    assert.equal(aggregateReviewerGate(input, policy).verdict, verdict_signal === 'BLOCK' ? 'block' : 'needs-human-check');
    input.reviews[1] = { ...decision, evidence, observations: [] };
    assert.throws(check, /changed review/);
    if (verdict_signal === 'BLOCK') {
      input.reviews[1] = { ...decision, evidence, blockers: [{ ...blocker, fix_back_eligible: true }] };
      assert.throws(check, /changed review/);
    }
    input.reviews[1] = { ...code, evidence };
    assert.throws(check, /changed review/);
  }
});

test('review admission: a different or missing work digest cannot credit the same HEAD', () => {
  const input = gate();
  const fact = buildReviewFact(input, head, policy);

  assert.deepEqual(validateReviewFact(fact, head, policy), fact);
  for (const work_sha256 of ['d'.repeat(64), undefined, null, '']) {
    assert.throws(() => validateReviewFact(fact, head, { ...policy, work_sha256 }), TypeError);
  }
  assert.doesNotThrow(() => assertReview(input.reviews[0], head, policy.sha256, policy.work_sha256));
  delete input.reviews[0].work_sha256;
  assert.throws(() => assertReview(input.reviews[0], head, policy.sha256, undefined, policy.work_sha256), /unexpected/u);
  assert.throws(() => aggregateReviewerGate(input, policy), /stale review attempt/u);
  assert.throws(() => assertReview(input.reviews[0], head, policy.sha256, true), TypeError);
});

test('review admission: prior approvals cannot replace any current reviewer', () => {
  const input = gate();
  const fact = buildReviewFact(input, head, policy);
  const retention = { previous_review: fact };

  assert.throws(() => aggregateReviewerGate(input, policy, retention), /retention/u);
  assert.throws(() => buildReviewFact(input, head, policy, retention), /retention/u);
  assert.throws(() => validateReviewFact(fact, head, policy, retention), /retention/u);
  assert.throws(() => validateReviewFact({ ...fact, retention }, head, policy), /exactly/u);
  assert.throws(() => aggregateReviewerGate(input, { ...policy, retention }), TypeError);
  assert.throws(() => aggregateReviewerGate({ ...input, reviews: input.reviews.slice(0, 1) }, policy), /exactly one/u);
});

test('#4091 review admission: assigned identities -> accepted; missing or substituted identities -> rejected', () => {
  const input = gate();

  assert.equal(buildReviewFact(input, head, policy).verdict, 'pass');
  for (const agent of [undefined, 'fluo-code-reviewer', 'unregistered', 'deep-high']) {
    const invalid = structuredClone(input);
    if (agent === undefined) delete invalid.reviews[0].agent;
    else invalid.reviews[0].agent = agent;
    assert.throws(() => buildReviewFact(invalid, head, policy), TypeError);
  }
});

test('review fact: only current substantiated verdicts and exact blockers survive validation', () => {
  const fact = buildReviewFact(gate(), head, policy);

  for (const [verdict_signal, verdict] of [
    ['BLOCK', 'block'], ['NEEDS-HUMAN-CHECK', 'needs-human-check'],
  ]) {
    const blockers = verdict === 'block' ? [{ reviewer: 'contract', signature: 'fact:regression',
      evidence: 'src/a.ts:1', fix_back_eligible: true, status: 'unresolved' }] : [];
    const result = { ...fact, verdict, blockers, reviews: fact.reviews.map((review, i) =>
      i === 0 ? { ...review, verdict_signal, blockers } : review) };
    assert.equal(validateReviewFact(result, head, policy).verdict, verdict);
  }
  for (const patch of [
    { verdict: 'merge' }, { blockers: [{ signature: 'forged' }] }, { head: base },
    { preflight_sha256: 'e'.repeat(64) }, { reviews: [] },
    { reviews: [...fact.reviews, fact.reviews[0]] },
    { reviews: [{ ...fact.reviews[0], reviewed_head_sha: base }, ...fact.reviews.slice(1)] },
    { reviews: [{ ...fact.reviews[0], agent: 'fluo-code-reviewer' }, ...fact.reviews.slice(1)] },
  ]) assert.throws(() => validateReviewFact({ ...fact, ...patch }, head, policy), TypeError);
});

for (const [name, files, axes] of [
  ['localized prose', ['README.md', 'packages/http/README.ko.md', 'docs/guides/routing.md',
    'docs/getting-started/install.ko.md', 'docs/architecture/http.md', 'docs/guides/generated.md', 'docs/guides/GOVERNANCE.md'], ['contract']],
  ['unsafe prose', ['docs/guides/../runtime.md'], all],
  ['docs', ['docs/guide.md', 'README.ko.md'], ['contract']],
  ['test', ['packages/http/src/a.test.ts', 'tests/fixture.json'], ['code', 'verification']],
  ['fixture', ['packages/http/test-fixtures/input.json'], ['code', 'verification']],
  ['mixed', ['docs/guide.md', 'src/a.test.ts'], all],
  ['runtime', ['src/a.ts'], all],
  ['unknown', ['data.bin'], all],
  ['empty', [], all],
  ['governance test', ['tooling/governance/a.test.ts'], all],
  ['contract prose', ['docs/contracts/runtime.md'], ['contract']],
  ['governance doc', ['docs/contracts/release-governance.md'], all],
  ['fixture markdown', ['tests/fixtures/README.md'], ['code', 'verification']],
  ['localized instruction', ['packages/http/CONTEXT.ko.md'], all],
  ['claude instruction', ['CLAUDE.md'], all],
  ['copilot instruction', ['.github/copilot-instructions.md'], all],
  ['standalone copilot instruction', ['copilot-instructions.md'], all],
  ['scoped instruction', ['docs/guide.instructions.md'], all],
  ['MDX executable document', ['docs/guide.mdx'], all],
  ['executable doc example', ['docs/examples/app.test.ts'], all],
  ['skill instruction', ['.agents/skills/review-head/SKILL.md'], all],
  ['agent instruction', ['packages/http/AGENTS.md'], all],
]) {
  test(`classification: ${name}`, () => assert.deepEqual(classifyReviewAxes(files), axes));
}

test('review fact: changed title, body, head or expanded axes invalidate earlier evidence', () => {
  const docs = { ...policy, active_axes: classifyReviewAxes(['docs/guide.md']) };
  const fact = buildReviewFact({ ...gate(), active_axes: docs.active_axes, reviews: gate().reviews.slice(0, 1) }, head, docs);

  assert.equal(validateReviewFact(fact, head, docs).verdict, 'pass');
  assert.throws(() => validateReviewFact(fact, base, docs), /current head/u);
  assert.throws(() => validateReviewFact(fact, head, policy), /active_axes/u);
  for (const change of [{ title: 'Other' }, { body: 'New criteria' }]) {
    const sha256 = issueDigest({ ...issue, ...change });
    assert.throws(() => validateReviewFact(fact, head, { ...docs, sha256 }), /current preflight/u);
  }
});
