import { assertContract } from '../../../workflow-contracts/contracts.mjs';
import { assertAgentIdentity, reviewerTargets } from '../../execute-lane/scripts/dispatch-targets.mjs';
import { REVIEW_AXES } from '../../issue-preflight/scripts/contracts.mjs';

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

export const assertReview = (review, headSha, policySha, workSha, ...extra) => {
  if (extra.length) fail('unexpected review arguments');
  if (!isRecord(review)) {
    fail('each reviewer result must be an object');
  }
  const keys = ['reviewer', 'agent', 'reviewed_head_sha', 'preflight_sha256', 'verdict_signal',
    'blockers', 'evidence', 'observations'];
  if (workSha !== undefined) {
    if (typeof workSha !== 'string' || !/^[a-f0-9]{64}$/u.test(workSha) || review.work_sha256 !== workSha) {
      fail('stale review attempt');
    }
    keys.push('work_sha256');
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
  if (typeof policySha !== 'string' || !/^[a-f0-9]{64}$/u.test(policySha) || review.preflight_sha256 !== policySha) {
    fail('every reviewer must bind the current preflight policy');
  }
  if (!SIGNALS.includes(review.verdict_signal)) {
    fail('verdict_signal must be PASS, BLOCK, or NEEDS-HUMAN-CHECK');
  }
  if (!Array.isArray(review.evidence) || review.verdict_signal === 'PASS' && review.evidence.length === 0) {
    fail('PASS requires at least one acceptance evidence entry');
  }
  for (const entry of review.evidence) {
    if (!isRecord(entry) || !hasExactKeys(entry, ['acceptance', 'locations'])
      || typeof entry.acceptance !== 'string' || !entry.acceptance.trim()
      || !Array.isArray(entry.locations) || entry.locations.length === 0
      || entry.locations.some((location) => {
        if (typeof location !== 'string') return true;
        const match = /^(.*):([1-9][0-9]*)$/u.exec(location);
        return !match || !safePath(match[1]) || match[1].includes(':');
      })) fail('evidence requires acceptance and repository-relative file:line locations');
  }
  if (!Array.isArray(review.observations)
    || review.observations.some((item) => typeof item !== 'string' || !item.trim())) {
    fail('observations must be an array of non-empty strings');
  }
  if (!Array.isArray(review.blockers)) {
    fail('blockers must be an array');
  }
  for (const blocker of review.blockers) {
    assertContract('blocker', blocker);
    if (blocker.reviewer !== review.reviewer) {
      fail('blocker reviewer must match its reviewer result');
    }
  }
  if (review.verdict_signal === 'BLOCK' && review.blockers.length === 0) {
    fail('BLOCK must contain at least one canonical blocker');
  }
  if (review.verdict_signal !== 'BLOCK' && review.blockers.length !== 0) {
    fail('only BLOCK may contain blockers');
  }
};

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
  && !path.includes('\\') && !/[\x00-\x1f*?]/u.test(path)
  && path.split('/').every((part) => part && part !== '.' && part !== '..');

export const aggregateReviewerGate = (input, policy, ...extra) => {
  if (extra.length) fail('review retention is not supported');
  if (!isRecord(input) || !hasExactKeys(input, ['head_sha', 'preflight_sha256', 'active_axes', 'reviews'])) {
    fail('input must contain exactly head_sha, preflight_sha256, active_axes, reviews');
  }
  if (!isRecord(policy) || !hasExactKeys(policy, policy.work_sha256 !== undefined
    ? ['sha256', 'active_axes', 'work_sha256'] : ['sha256', 'active_axes'])
    || typeof policy.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(policy.sha256)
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
