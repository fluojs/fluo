import { isDeepStrictEqual } from 'node:util';
import { reviewerTargets } from '../../execute-lane/scripts/dispatch-targets.mjs';
import { REVIEW_AXES } from '../../issue-preflight/scripts/contracts.mjs';

export class ReviewHeadContractError extends TypeError {
  constructor(reason) {
    super(`review-head: ${reason}`);
    this.name = 'ReviewHeadContractError';
    this.reason = reason;
  }
}

export const fail = reason => {
  throw new ReviewHeadContractError(reason);
};

export const HEAD_SHA_PATTERN = /^[a-f0-9]{40}$/u;
export const text = value => typeof value === 'string' && Boolean(value.trim());
export const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
export const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);

export function hasExactKeys(value, keys) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// Capture host observations at dispatch, not from the reviewer's answer.
export function reviewDispatch(assignment, reviewer, head, policy, delivery) {
  if (!text(assignment?.task_id) || !text(delivery) || !REVIEW_AXES.includes(reviewer)
    || !policy.active_axes.includes(reviewer) || !HEAD_SHA_PATTERN.test(head) || !digest(policy.sha256)
    || assignment.subagent_type !== reviewerTargets[reviewer].subagent_type) fail('invalid review source assignment');
  const lane = policy.work_sha256 !== undefined || policy.review_input_sha256 !== undefined;
  if (lane && (!digest(policy.work_sha256) || !digest(policy.review_input_sha256))) fail('invalid review source binding');
  return Object.freeze({
    task: assignment.task_id, delivery, reviewer, agent: assignment.subagent_type,
    reviewed_head_sha: head, preflight_sha256: policy.sha256,
    ...(lane && { work_sha256: policy.work_sha256, review_input_sha256: policy.review_input_sha256 }),
  });
}

function parseDecision(raw) {
  let retainedKeys = 0;
  let decision;
  try {
    decision = JSON.parse(raw, (_, value) => {
      if (isRecord(value)) { retainedKeys += Object.keys(value).length; }
      return value;
    });
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) { throw cause; }
    fail(`invalid review source JSON: ${cause.message}`);
  }
  // In valid JSON each colon outside a string introduces one member. A
  // duplicate (even an escaped spelling) can only reduce the retained count.
  const members = raw.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length - 1;
  if (members !== retainedKeys) { fail('duplicate review source key'); }
  if (!isRecord(decision) || !hasExactKeys(decision, ['verdict_signal', 'blockers', 'evidence', 'observations'])) {
    fail('unexpected review source fields');
  }
  return decision;
}

// Parse just the final response. Never mine a transcript for an earlier PASS.
export function reviewReturn({ dispatch, completion }) {
  if (!isRecord(dispatch) || !isRecord(completion) || completion.status !== 'completed'
    || !hasExactKeys(completion, ['task_id', 'agent_type', 'status', 'delivery', 'final_response'])
    || !text(dispatch.task) || completion.task_id !== dispatch.task
    || !text(dispatch.delivery) || completion.delivery !== dispatch.delivery
    || completion.agent_type !== dispatch.agent || !text(completion.final_response)) fail('wrong review source');
  const { task: _task, delivery: _delivery, ...metadata } = dispatch;
  return { ...metadata, ...parseDecision(completion.final_response) };
}

export function assertReviewSources(tasks, reviews, delivery) {
  for (const review of reviews) {
    const task = tasks[review.reviewer];
    if (!isRecord(task)) { fail('missing review source task'); }
    const { source } = task;
    const reissued = Object.hasOwn(task, 'original');
    if (!isRecord(source) || !hasExactKeys(source, reissued ? ['dispatch', 'completion', 'original'] : ['dispatch', 'completion'])
      || source.dispatch?.task !== task.assigned || source.dispatch.delivery !== delivery
      || !isDeepStrictEqual(reviewReturn(source), review)) fail('missing or changed review source');
    if (reissued && !isDeepStrictEqual(reviewReturn({ dispatch: source.dispatch, completion: source.original }), task.original.review)) {
      fail('changed original review source');
    }
  }
}
