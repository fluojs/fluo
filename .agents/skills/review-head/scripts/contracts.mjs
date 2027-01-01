import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertContract } from '../../../workflow-contracts/contracts.mjs';
import { assertAgentIdentity, reviewerTargets } from '../../execute-lane/scripts/dispatch-targets.mjs';
import { assertDistinctSuites, verifyNodeCoverage } from '../../execute-lane/scripts/verify-node-evidence.mjs';
import { contractDigest, REVIEW_AXES } from '../../issue-preflight/scripts/contracts.mjs';

const SIGNALS = ['PASS', 'BLOCK', 'NEEDS-HUMAN-CHECK'];
const HEAD_SHA_PATTERN = /^[a-f0-9]{40}$/u;

export class ReviewHeadContractError extends TypeError {
  constructor(reason) {
    super(`review-head: ${reason}`);
    this.name = 'ReviewHeadContractError';
    this.reason = reason;
  }
}

const fail = (reason) => {
  throw new ReviewHeadContractError(reason);
};

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasExactKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
};

const text = value => typeof value === 'string' && Boolean(value.trim());
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

function originalBytes(path, sha256) {
  if (!text(path) || !isAbsolute(path) || !digest(sha256)) fail('invalid review artifact');
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) fail(`changed review artifact: ${path}`);
  return bytes;
}

// Delivery is exact regardless of coverage. Only a verified observation
// substitutes for the direct suite; a plain verify log still travels with it.
export function reviewInputDigest(input, available, { binding, cwd }) {
  const scheduled = isRecord(input) && Object.hasOwn(input, 'afterReviewNode');
  const keys = ['id', 'checks', 'artifacts'];
  if (scheduled) keys.push('afterReviewNode');
  if (!isRecord(input) || !hasExactKeys(input, keys) || !text(input.id) || !Array.isArray(input.artifacts)
    || !Array.isArray(available) || !isDeepStrictEqual(input.checks, available)
    || !text(binding.head) || !HEAD_SHA_PATTERN.test(binding.head)) fail('invalid or incomplete review input');
  const work = contractDigest(binding);
  const node = 'pnpm test:node';
  const verify = 'pnpm verify';
  let observed = false;
  const commands = available.map(check => {
    if (!text(check.command) || check.work_sha256 !== work || check.exitCode !== 0 || check.signal !== null) {
      fail('failed or stale review input');
    }
    const bytes = originalBytes(check.log, check.sha256);
    if (check.command === verify) {
      observed = verifyNodeCoverage(bytes, cwd, { head: binding.head, work, log: check.log });
    }
    return check.command;
  });
  const suite = command => command === node || command === verify;
  assertDistinctSuites(available);
  const direct = commands.includes(node);
  if (commands.every(suite)) fail('missing focused check in review input');
  if (observed && direct) fail('duplicate Node coverage in review input');
  if (binding.checks.some(command => command !== node && !commands.includes(command))) fail('missing review input companion');
  const deferred = binding.checks.includes(node) && !direct && !observed;
  if (scheduled !== deferred || (scheduled && (!suite(input.afterReviewNode) || commands.includes(input.afterReviewNode)))) {
    fail('invalid review input Node plan');
  }
  for (const artifact of input.artifacts) {
    if (!isRecord(artifact) || !hasExactKeys(artifact, ['path', 'sha256'])) fail('invalid review artifact');
    const source = JSON.parse(originalBytes(artifact.path, artifact.sha256));
    if (source?.head !== binding.head || source.work_sha256 !== work) fail(`stale review artifact: ${artifact.path}`);
  }
  return contractDigest(input);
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

// Parse just the final response. Never mine a transcript for an earlier PASS.
export function reviewReturn({ dispatch, completion }) {
  if (!isRecord(dispatch) || !isRecord(completion) || completion.status !== 'completed'
    || !hasExactKeys(completion, ['task_id', 'agent_type', 'status', 'delivery', 'final_response'])
    || !text(dispatch.task) || completion.task_id !== dispatch.task
    || !text(dispatch.delivery) || completion.delivery !== dispatch.delivery
    || completion.agent_type !== dispatch.agent || !text(completion.final_response)) fail('wrong review source');
  let decision;
  try {
    decision = JSON.parse(completion.final_response);
  } catch (cause) {
    throw new ReviewHeadContractError(`invalid review source JSON: ${cause.message}`);
  }
  if (!isRecord(decision) || !hasExactKeys(decision, ['verdict_signal', 'blockers', 'evidence', 'observations'])) {
    fail('unexpected review source fields');
  }
  const { task: _task, delivery: _delivery, ...metadata } = dispatch;
  return { ...metadata, ...decision };
}

function checkEnvelope(review, headSha, policySha, workSha) {
  if (!isRecord(review)) {
    fail('each reviewer result must be an object');
  }
  const keys = ['reviewer', 'agent', 'reviewed_head_sha', 'preflight_sha256', 'verdict_signal',
    'blockers', 'evidence', 'observations'];
  if (workSha !== undefined) {
    if (!digest(workSha) || review.work_sha256 !== workSha) {
      fail('stale review attempt');
    }
    if (!digest(review.review_input_sha256)) fail('missing review input digest');
    keys.push('work_sha256', 'review_input_sha256');
  }
  if (!hasExactKeys(review, keys)) {
    fail('reviewer result has non-canonical keys');
  }
  if (!REVIEW_AXES.includes(review.reviewer)) {
    fail('reviewer must be contract, code, or verification');
  }
  assertAgentIdentity(reviewerTargets[review.reviewer], review.agent);
  if (typeof headSha !== 'string' || !HEAD_SHA_PATTERN.test(headSha) || review.reviewed_head_sha !== headSha) {
    fail('every reviewer must bind the same head as the gate');
  }
  if (!digest(policySha) || review.preflight_sha256 !== policySha) {
    fail('every reviewer must bind the current preflight policy');
  }
  if (!SIGNALS.includes(review.verdict_signal)) {
    fail('verdict_signal must be PASS, BLOCK, or NEEDS-HUMAN-CHECK');
  }
  if (!Array.isArray(review.evidence) || review.verdict_signal === 'PASS' && review.evidence.length === 0) {
    fail('PASS requires at least one acceptance evidence entry');
  }
  let split = false;
  for (const entry of review.evidence) {
    const hasAnalysis = isRecord(entry) && hasExactKeys(entry, ['acceptance', 'locations', 'analysis']) && text(entry.analysis);
    if (!isRecord(entry) || !(hasAnalysis || hasExactKeys(entry, ['acceptance', 'locations']))
      || !text(entry.acceptance)
      || !Array.isArray(entry.locations) || entry.locations.length === 0
      || entry.locations.some((location) => {
        if (typeof location !== 'string') return true;
        const match = /^(.*):([1-9][0-9]*)$/u.exec(location);
        return !match || !safePath(match[1]) || match[1].includes(':');
      })) fail('evidence requires acceptance and repository-relative file:line locations');
    split ||= hasAnalysis;
  }
  if (!Array.isArray(review.observations)
    || review.observations.some((item) => typeof item !== 'string' || !item.trim())) {
    fail('observations must be an array of non-empty strings');
  }
  if (!Array.isArray(review.blockers)) {
    fail('blockers must be an array');
  }
  const signatures = new Set();
  for (const blocker of review.blockers) {
    assertContract('blocker', blocker);
    if (blocker.reviewer !== review.reviewer) {
      fail('blocker reviewer must match its reviewer result');
    }
    if (blocker.status !== 'unresolved') fail('review blocker must be unresolved');
    if (signatures.has(blocker.signature)) fail('duplicate blocker signature');
    signatures.add(blocker.signature);
  }
  if (review.verdict_signal === 'BLOCK' && review.blockers.length === 0) {
    fail('BLOCK must contain at least one canonical blocker');
  }
  if (review.verdict_signal !== 'BLOCK' && review.blockers.length !== 0) {
    fail('only BLOCK may contain blockers');
  }
  return split;
}

export const assertReview = (review, headSha, policySha, workSha, ...extra) => {
  if (extra.length) fail('unexpected review arguments');
  if (checkEnvelope(review, headSha, policySha, workSha)) fail('evidence analysis belongs in acceptance');
};

// Diagnosis never emits an edited review or a verdict.
export function assertFormatError(original, assignment, policy) {
  const { task, head, reviewer } = assignment;
  if (!isRecord(original) || !hasExactKeys(original, ['task', 'review'])
    || !text(task) || task !== original.task) fail('wrong original review task');
  const { review } = original;
  if (!isRecord(review) || review.reviewer !== reviewer || !policy.active_axes.includes(reviewer)
    || review.review_input_sha256 !== policy.review_input_sha256) fail('wrong review assignment or input');
  if (!checkEnvelope(review, head, policy.sha256, policy.work_sha256)) fail('not a review format error');
}

function sameEvidence(original, entry) {
  const { acceptance, locations, analysis } = original;
  if (analysis === undefined) return isDeepStrictEqual(original, entry);
  return isDeepStrictEqual(locations, entry.locations) && entry.acceptance.startsWith(acceptance)
    && entry.acceptance.endsWith(analysis) && /^\s+$/u.test(entry.acceptance.slice(acceptance.length, -analysis.length));
}

// Actual task IDs come from the lead's observations, not the envelope.
export function assertReviewTasks(tasks, input, policy) {
  const result = aggregateReviewerGate(input, policy);
  if (!isRecord(tasks) || !hasExactKeys(tasks, policy.active_axes)) fail('missing review tasks');
  const assigned = new Set();
  for (const review of input.reviews) {
    const { reviewer } = review;
    const task = tasks[reviewer];
    const reissued = isRecord(task) && Object.hasOwn(task, 'original');
    const keys = reissued ? ['assigned', 'returned', 'original'] : ['assigned', 'returned'];
    if (isRecord(task) && Object.hasOwn(task, 'source')) keys.push('source');
    if (!isRecord(task) || !hasExactKeys(task, keys)
      || !text(task.assigned) || assigned.has(task.assigned) || task.returned !== task.assigned) fail('wrong review task');
    assigned.add(task.assigned);
    if (!reissued) continue;
    assertFormatError(task.original, { task: task.assigned, reviewer, head: input.head_sha }, policy);
    const { evidence, ...decision } = review;
    const { evidence: prior, ...original } = task.original.review;
    if (!isDeepStrictEqual(original, decision) || prior.length !== evidence.length
      || prior.some((entry, index) => !sameEvidence(entry, evidence[index]))) fail('changed review during format correction');
  }
  return result;
}

export function assertReviewSources(tasks, reviews, delivery) {
  for (const review of reviews) {
    const task = tasks[review.reviewer];
    const source = task?.source;
    const reissued = Object.hasOwn(task, 'original');
    if (!isRecord(source) || !hasExactKeys(source, reissued ? ['dispatch', 'completion', 'original'] : ['dispatch', 'completion'])
      || source.dispatch?.task !== task.assigned || source.dispatch.delivery !== delivery
      || !isDeepStrictEqual(reviewReturn(source), review)) fail('missing or changed review source');
    if (reissued && !isDeepStrictEqual(reviewReturn({ dispatch: source.dispatch, completion: source.original }), task.original.review)) {
      fail('changed original review source');
    }
  }
}

export const buildReviewFact = (input, headSha, policy, ...extra) => {
  if (extra.length) fail('review retention is not supported');
  if (input?.head_sha !== headSha) fail('review must bind the current head');
  return { ...input, ...aggregateReviewerGate(input, policy), head: headSha };
};

export const validateReviewFact = (value, headSha, policy, ...extra) => {
  if (extra.length) fail('review retention is not supported');
  if (!isRecord(value)) fail('review fact must be an object');
  const { head, verdict, blockers, ...input } = value;
  const expected = buildReviewFact(input, headSha, policy);
  if (head !== headSha || verdict !== expected.verdict || JSON.stringify(blockers) !== JSON.stringify(expected.blockers)) {
    fail('review fact does not match reviewer evidence');
  }
  return expected;
};

const safePath = (path) => typeof path === 'string' && path.length > 0
  && !/[\\*?]/u.test(path) && [...path].every(char => char.codePointAt(0) >= 32)
  && path.split('/').every((part) => part && part !== '.' && part !== '..');

export const aggregateReviewerGate = (input, policy, ...extra) => {
  if (extra.length) fail('review retention is not supported');
  if (!isRecord(input) || !hasExactKeys(input, ['head_sha', 'preflight_sha256', 'active_axes', 'reviews'])) {
    fail('input must contain exactly head_sha, preflight_sha256, active_axes, reviews');
  }
  if (!isRecord(policy) || !hasExactKeys(policy, policy.work_sha256 !== undefined
    ? ['sha256', 'active_axes', 'work_sha256', 'review_input_sha256'] : ['sha256', 'active_axes'])
    || !digest(policy.sha256)
    || !Array.isArray(policy.active_axes) || policy.active_axes.length === 0
    || policy.active_axes.some((a) => !REVIEW_AXES.includes(a))
    || new Set(policy.active_axes).size !== policy.active_axes.length
    || input.preflight_sha256 !== policy.sha256) {
    fail('gate must bind the current preflight policy');
  }
  if (!Array.isArray(input.active_axes) || input.active_axes.length !== policy.active_axes.length
    || new Set(input.active_axes).size !== input.active_axes.length
    || policy.active_axes.some((a) => !input.active_axes.includes(a))) {
    fail('active_axes must exactly match the preflight policy');
  }
  if (typeof input.head_sha !== 'string' || !HEAD_SHA_PATTERN.test(input.head_sha)) {
    fail('head_sha must be a lowercase 40-character Git SHA');
  }
  if (!Array.isArray(input.reviews)) {
    fail('reviews must be an array');
  }

  for (const review of input.reviews) {
    assertReview(review, input.head_sha, policy.sha256, policy.work_sha256);
    if (review.review_input_sha256 !== policy.review_input_sha256) fail('stale review input');
  }

  const reviewerNames = input.reviews.map((review) => review.reviewer);
  if (
    reviewerNames.length !== policy.active_axes.length ||
    policy.active_axes.some((reviewer) => reviewerNames.filter((name) => name === reviewer).length !== 1)
  ) {
    fail(`reviews must contain exactly one each of ${policy.active_axes.join(', ')}`);
  }

  const blockers = input.reviews.flatMap((review) => review.blockers);
  if (input.reviews.some((review) => review.verdict_signal === 'BLOCK')) {
    return { verdict: 'block', blockers };
  }
  if (input.reviews.some((review) => review.verdict_signal === 'NEEDS-HUMAN-CHECK')) {
    return { verdict: 'needs-human-check', blockers: [] };
  }
  return { verdict: 'pass', blockers: [] };
};
