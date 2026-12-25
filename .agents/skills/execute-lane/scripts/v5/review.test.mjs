import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeReviews, selectReviewAxes } from '../../../review-head/scripts/v5-contracts.mjs';
import { reviewerTargets } from '../dispatch-targets.mjs';
import { digest } from './contract.mjs';

const all = ['contract', 'code', 'verification'];
const common = {
  head: 'a'.repeat(40), tree: 'b'.repeat(40), policyDigest: digest('policy'),
  contract: { digest: digest('contract'), acceptance: ['Keep public behavior'] }, axes: all,
  anchors: [{ acceptance: 'Keep public behavior', location: 'src/a.ts:1', check: 'release' }],
};
const commonDigest = digest(common);

/** @import {Axis, Vote} from '../../../review-head/scripts/v5-contracts.mjs' */
/** @param {Axis} axis @param {string} [verdict] @param {string} [claim] @returns {Vote} */
function vote(axis, verdict = 'PASS', claim = axis) {
  const evidence = [{
    acceptance: 'Keep public behavior', claim, location: 'src/a.ts:1',
    observation: `Caller ${axis} released ${verdict === 'BLOCK' ? 'twice' : 'once'}`,
    ...(verdict === 'BLOCK' ? { cause: 'double-release', remedy: 'release once' } : {}),
  }];
  return { axis, agent: reviewerTargets[axis].subagent_type, commonDigest, head: common.head,
    contractDigest: common.contract.digest, verdict, evidence };
}

/** @param {Vote[]} votes */
const judge = (...votes) => judgeReviews(common, commonDigest, votes, votes.map(item => digest(item)));

test('selection: prose, tests, mixed, executable and unknown changes respect the approved floor', () => {
  const docs = ['docs/guide.md'];
  const tests = ['src/a.test.ts'];

  assert.deepEqual(selectReviewAxes(docs, []), ['contract']);
  assert.deepEqual(selectReviewAxes(['README.md', 'packages/http/README.ko.md', 'docs/manual.rst'], []), ['contract']);
  assert.deepEqual(selectReviewAxes(['docs/payload.txt'], []), all);
  assert.deepEqual(selectReviewAxes([...docs, 'docs/inputs.txt'], ['code']), all);
  assert.deepEqual(selectReviewAxes(['tests/fixtures/request.txt'], []), ['code', 'verification']);
  assert.deepEqual(selectReviewAxes(tests, []), ['code', 'verification']);
  assert.deepEqual(selectReviewAxes([...docs, ...tests], []), all);
  assert.deepEqual(selectReviewAxes(['.agents/skills/review-head/SKILL.md'], []), all);
  assert.deepEqual(selectReviewAxes(['unknown.bin'], []), all);
  assert.deepEqual(selectReviewAxes([], []), all);
  assert.deepEqual(selectReviewAxes(docs, all), all);
  assert.deepEqual(selectReviewAxes(tests, ['contract']), all);
  assert.throws(() => selectReviewAxes(docs, ['other']), /approved/);
});

test('review: two passes cannot outvote a substantiated block', () => {
  const verdict = judge(vote('contract'), vote('code', 'BLOCK'), vote('verification'));

  assert.equal(verdict.status, 'blocked');
  assert.deepEqual(verdict.corrections.map(item => item.cause), ['double-release']);
});

test('review: one correction per cause keeps both independent reports', () => {
  const verdict = judge(vote('contract', 'BLOCK'), vote('code', 'BLOCK'), vote('verification'));

  assert.equal(verdict.corrections.length, 1);
  assert.deepEqual(verdict.corrections[0].reports.map(report => report.axis), ['contract', 'code']);
  assert.equal(verdict.corrections[0].reports[1].observation, 'Caller code released twice');
});

test('review: contradictory conclusions on one claim require reproduction and targeted re-review', () => {
  const verdict = judge(vote('contract', 'PASS', 'cancel'), vote('code', 'BLOCK', 'cancel'), vote('verification'));

  assert.equal(verdict.status, 'needs-human-check');
  assert.deepEqual(verdict.reconsider, ['contract', 'code']);
  assert.equal(verdict.corrections.length, 0);
});

test('review: a disputed claim does not erase an independent confirmed violation', () => {
  const independent = vote('verification', 'BLOCK');
  const votes = [vote('contract', 'PASS', 'cancel'), vote('code', 'BLOCK', 'cancel'), independent];

  const result = judge(...votes);

  assert.deepEqual(result.reconsider, ['contract', 'code']);
  assert.deepEqual(result.corrections, [{ cause: 'double-release',
    reports: [{ axis: 'verification', ...independent.evidence[0] }] }]);
});

test('review: unconfirmed reports never join a confirmed cause or create a separate correction', () => {
  const votes = [vote('contract', 'BLOCK'), vote('code', 'BLOCK'), vote('verification', 'BLOCK')];
  votes[2].evidence[0].cause = 'another';

  const result = judgeReviews(common, commonDigest, votes, [digest(votes[0])]);

  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.reconsider, ['code', 'verification']);
  assert.deepEqual(result.corrections, [{ cause: 'double-release',
    reports: [{ axis: 'contract', ...votes[0].evidence[0] }] }]);
  assert.deepEqual(judgeReviews(common, commonDigest, votes), {
    status: 'needs-human-check', reconsider: all, corrections: [],
  });
});

test('review: unresolved intent is not a correction or a pass', () => {
  const verdict = judge(vote('contract', 'NEEDS-HUMAN-CHECK'), vote('code'), vote('verification'));

  assert.equal(verdict.status, 'needs-human-check');
  assert.deepEqual(verdict.corrections, []);
});

test('review: unrelated evidence cannot pass, nor can an opinion or a wrong identity', () => {
  const original = vote('contract');
  const [entry] = original.evidence;
  /** @param {object} patch */
  const check = patch => judge({ ...original, ...patch }, vote('code'), vote('verification'));

  assert.throws(() => check({ evidence: [{ ...entry, acceptance: 'unrelated' }] }), /evidence/);
  assert.throws(() => check({ evidence: [] }), /evidence/);
  assert.throws(() => check({ evidence: [{ ...entry, location: '../a:1' }] }), /evidence/);
  assert.throws(() => check({ verdict: 'TENTATIVE' }), /verdict/);
  assert.throws(() => check({ verdict: 'BLOCK' }), /evidence/);
  assert.throws(() => check({ agent: vote('code').agent }), /identity/);
  assert.throws(() => check({ approve: true }), /shape/);
  assert.throws(() => check({ head: common.tree }), /binding/);
  assert.throws(() => check({ contractDigest: digest('old') }), /binding/);
  assert.throws(() => judge(original, original, vote('code')), /axis/);
});
