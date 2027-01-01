import assert from 'node:assert/strict';
import test from 'node:test';
import * as reviews from '../../review-head/scripts/contracts.mjs';
import { fixture } from './guard.fixture.mjs';

test('publication needs the observed dispatch and final return, not just a matching approval', t => {
  const { input, allow, deny } = fixture(t);
  const { proof } = input;
  allow('push');
  const task = proof.reviewTasks.code;
  delete task.source;
  deny('push', /review source/);
});

test('raw judgment cannot provide its own identity, silently discard a decision or cross deliveries', t => {
  const { input, allow, deny } = fixture(t);
  const { proof } = input;
  const task = proof.reviewTasks.code;
  const { dispatch, completion } = task.source;
  const raw = JSON.parse(completion.final_response);
  assert.deepEqual(Object.keys(raw).sort(), ['blockers', 'evidence', 'observations', 'verdict_signal']);
  for (const patch of [
    { task_id: 'other' }, { agent_type: 'fluo-contract-reviewer' }, { status: 'running' }, { refused: true },
    { delivery: 'old-delivery' }, { final_response: 'I already returned a JSON result.' },
    { final_response: JSON.stringify({ ...raw, review_input_sha256: 'a'.repeat(57) }) },
    { final_response: JSON.stringify({ ...raw, reviewed_head_sha: dispatch.reviewed_head_sha }) },
    { final_response: JSON.stringify({ ...raw, observations: ['Different judgment'] }) },
    { final_response: JSON.stringify({ ...raw, verdict_signal: 'NEEDS-HUMAN-CHECK' }) },
  ]) {
    task.source = { dispatch, completion: { ...completion, ...patch } };
    deny('push', /review source/);
  }
  task.source = { dispatch, completion };
  for (const field of ['reviewed_head_sha', 'preflight_sha256', 'work_sha256', 'review_input_sha256']) {
    task.source = { dispatch: { ...dispatch, [field]: 'f'.repeat(dispatch[field].length) }, completion };
    deny('push', /review source/);
  }
  task.source = { dispatch, completion };
  allow('push');
});

test('publication: duplicate decision or evidence keys cannot hide a conflicting review', t => {
  const { input, allow, deny } = fixture(t);
  const { completion } = input.proof.reviewTasks.code.source;
  const raw = completion.final_response;

  for (const ambiguous of [
    `{"verdict_signal":"NEEDS-HUMAN-CHECK",${raw.slice(1)}`,
    `{"blockers":[{"status":"unresolved"}],${raw.slice(1)}`,
    raw.replace('"acceptance":', '"\\u0061cceptance":"not covered","acceptance":'),
  ]) {
    completion.final_response = ambiguous;
    deny('push', /duplicate review source key/);
  }

  completion.final_response = raw;
  allow('push');
});

test('freshly labelling an old host return on the same task cannot credit a new shared input', t => {
  const { cwd, input, allow, deny } = fixture(t);
  const { proof } = input;
  const { binding, checks, reviewInput } = proof;
  reviewInput.id = 'replacement';
  const delivery = reviews.reviewInputDigest(reviewInput, checks, { binding, cwd });
  for (const review of proof.reviews) {
    review.review_input_sha256 = delivery;
    const source = proof.reviewTasks[review.reviewer].source;
    source.dispatch = { ...source.dispatch, delivery: reviewInput.id, review_input_sha256: delivery };
  }
  for (const { source } of Object.values(proof.reviewTasks)) {
    deny('push', /review source/);
    source.completion = { ...source.completion, delivery: reviewInput.id };
  }
  allow('push');
});

test('standalone dispatch binds a raw decision to the actual task without lane-only keys', () => {
  const assignment = { task_id: 'actual', subagent_type: 'fluo-contract-reviewer' };
  const head = 'b'.repeat(40);
  const policy = { sha256: 'c'.repeat(64), active_axes: ['contract'] };
  const dispatch = reviews.reviewDispatch(assignment, 'contract', head, policy, 'delivery');
  const completion = { task_id: 'actual', agent_type: assignment.subagent_type, status: 'completed',
    delivery: 'delivery', final_response: JSON.stringify({
      verdict_signal: 'BLOCK', blockers: [{ reviewer: 'contract', signature: 'missing-criterion',
        evidence: 'fixture.mjs:1', status: 'unresolved', fix_back_eligible: true }],
      evidence: [], observations: ['Trace: "verdict_signal":"PASS" in C:\\fixtures is not a vote.'],
    }) };
  const review = reviews.reviewReturn({ dispatch, completion });
  assert.equal(review.agent, assignment.subagent_type);
  assert.equal(review.reviewed_head_sha, head);
  assert.equal(review.preflight_sha256, policy.sha256);
  assert.equal(Object.hasOwn(review, 'work_sha256'), false);
  assert.equal(Object.hasOwn(review, 'review_input_sha256'), false);
  assert.equal(reviews.aggregateReviewerGate({ head_sha: head, preflight_sha256: policy.sha256,
    active_axes: ['contract'], reviews: [review] }, policy).verdict, 'block');
});
