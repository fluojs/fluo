import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const headSha = 'a'.repeat(40);
const otherHeadSha = 'b'.repeat(40);
const contractScriptUrl = pathToFileURL(
  resolve(process.cwd(), '.agents/skills/review-head/scripts/contracts.mjs'),
).href;
const loadContracts = () => import(contractScriptUrl);
const policy = { sha256: 'c'.repeat(64), active_axes: ['contract', 'code', 'verification'] };
const review = (
  reviewer: string,
  verdictSignal = 'PASS',
  blockers: readonly Record<string, unknown>[] = [],
  reviewedHeadSha = headSha,
) => ({
  reviewer,
  agent: `fluo-${reviewer}-reviewer`,
  reviewed_head_sha: reviewedHeadSha,
  preflight_sha256: policy.sha256,
  verdict_signal: verdictSignal,
  blockers,
  evidence: [{ acceptance: 'Preserve route precedence', locations: ['src/router.ts:42'] }],
  observations: [],
});
const gate = (
  reviews: readonly Record<string, unknown>[] = policy.active_axes.map((axis) => review(axis)),
  axes = policy.active_axes,
) => ({
  head_sha: headSha,
  preflight_sha256: policy.sha256,
  active_axes: axes,
  reviews,
});
const blocker = {
  reviewer: 'code',
  signature: 'src/router.ts:incorrect-fallback:preserve-route-precedence',
  evidence: 'src/router.ts:42 selects the fallback before the explicit route',
  fix_back_eligible: true,
  status: 'unresolved',
};

describe('$review-head native exact-head selective gate', () => {
  it('#4128 new admission: evidence required, observations cannot turn a PASS into a blocker', async () => {
    const { aggregateReviewerGate, buildReviewFact, validateReviewFact } = await loadContracts();
    const valid = gate();
    expect(aggregateReviewerGate(valid, policy)).toEqual({ verdict: 'pass', blockers: [] });
    for (const patch of [
      { evidence: [] },
      { evidence: undefined },
      { observations: undefined },
      { evidence: [{ acceptance: '', locations: ['src/router.ts:42'] }] },
      { evidence: [{ acceptance: 'precedence', locations: [] }] },
      { evidence: [{ acceptance: 'precedence', locations: ['../router.ts:42'] }] },
      { observations: [''] },
      { observations: [false] },
    ])
      expect(() =>
        aggregateReviewerGate(
          gate([{ ...review('contract'), ...patch }, review('code'), review('verification')]),
          policy,
        ),
      ).toThrow(TypeError);
    const observed = gate([
      { ...review('contract'), observations: ['Optional improvement'] },
      review('code'),
      review('verification'),
    ]);
    expect(aggregateReviewerGate(observed, policy)).toEqual({ verdict: 'pass', blockers: [] });
    const fact = buildReviewFact(observed, headSha, policy);
    expect(validateReviewFact(fact, headSha, policy)).toEqual(fact);
  });

  it('review validation: rejects unsubstantiated envelopes even alongside valid reviews', async () => {
    const { validateReviewFact } = await loadContracts();
    const { agent, evidence, observations, ...bare } = review('contract');

    for (const patch of [{}, { agent }, { agent, evidence }, { agent, observations }, { evidence, observations }]) {
      const input = gate([{ ...bare, ...patch }, review('code'), review('verification')]);
      const fact = { ...input, head: headSha, verdict: 'pass', blockers: [] };
      expect(() => validateReviewFact(fact, headSha, policy)).toThrow(/non-canonical keys/u);
    }
  });

  it('standalone review: rejects retention even when every axis passes', async () => {
    const { buildReviewFact, validateReviewFact, aggregateReviewerGate } = await loadContracts();
    const input = gate();
    const fact = buildReviewFact(input, headSha, policy);
    const retention = { previous_review: fact };

    expect(() => aggregateReviewerGate(input, policy, retention)).toThrow(/retention/u);
    expect(() => buildReviewFact(input, headSha, policy, retention)).toThrow(/retention/u);
    expect(() => buildReviewFact({ ...input, retention }, headSha, policy)).toThrow(/exactly/u);
    expect(() => validateReviewFact({ ...fact, retention }, headSha, policy)).toThrow(/exactly/u);
    expect(() =>
      aggregateReviewerGate(input, { ...policy, contract_sha256: 'd'.repeat(64), omitted_axes: {} }),
    ).toThrow(/current preflight/u);
  });

  it('#4099 contract-only policy: no retained axes are fabricated', async () => {
    const { buildReviewFact, validateReviewFact } = await loadContracts();
    const contractPolicy = { ...policy, active_axes: ['contract'] };
    const input = gate([review('contract')], ['contract']);

    const fact = buildReviewFact(input, headSha, contractPolicy);

    expect(validateReviewFact(fact, headSha, contractPolicy)).toEqual(fact);
    expect(fact.retention).toBeUndefined();
    expect(fact.reviews.map((envelope: { reviewer: string }) => envelope.reviewer)).toEqual(['contract']);
  });

  it('returns pass, never merge, without requiring a PR', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(aggregateReviewerGate(gate(), policy)).toEqual({ verdict: 'pass', blockers: [] });
  });

  it.each([['contract'], ['code', 'verification']])('accepts exactly selected axes: %s', async (...axes) => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(
      aggregateReviewerGate(
        gate(
          axes.map((a) => review(a)),
          axes,
        ),
        { ...policy, active_axes: axes },
      ),
    ).toEqual({ verdict: 'pass', blockers: [] });
  });

  it('returns block and preserves exactly the canonical blocker fields', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    const result = aggregateReviewerGate(
      gate([review('contract'), review('code', 'BLOCK', [blocker]), review('verification')]),
      policy,
    );
    expect(result).toEqual({ verdict: 'block', blockers: [blocker] });
    expect(Object.keys(result.blockers[0]).sort()).toEqual([
      'evidence',
      'fix_back_eligible',
      'reviewer',
      'signature',
      'status',
    ]);
  });

  it('returns needs-human-check only from a selected same-head reviewer', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(
      aggregateReviewerGate(
        gate([review('contract', 'NEEDS-HUMAN-CHECK'), review('code'), review('verification')]),
        policy,
      ),
    ).toEqual({ verdict: 'needs-human-check', blockers: [] });
  });

  it('rejects missing agent identity on new reviewer input', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    const { agent: _agent, ...unidentified } = review('contract');
    const input = gate([unidentified, review('code'), review('verification')]);

    expect(() => aggregateReviewerGate(input, policy)).toThrow(TypeError);
  });

  it.each(['fluo-code-reviewer', 'fluo-unregistered-reviewer', 'deep-high'])(
    'rejects substituted reviewer agent: %s',
    async (agent) => {
      const { aggregateReviewerGate } = await loadContracts();
      const input = gate([{ ...review('contract'), agent }, review('code'), review('verification')]);

      expect(() => aggregateReviewerGate(input, policy)).toThrow(TypeError);
    },
  );

  it.each([
    ['missing', [review('contract'), review('code')]],
    ['duplicate', [review('contract'), review('code'), review('code')]],
    ['extra', [...policy.active_axes.map((a) => review(a)), review('contract')]],
    ['wrong head', [review('contract'), review('code', 'PASS', [], otherHeadSha), review('verification')]],
    [
      'wrong policy',
      [review('contract'), { ...review('code'), preflight_sha256: 'd'.repeat(64) }, review('verification')],
    ],
    ['malformed', [review('contract'), { ...review('code'), verdict_signal: 'merge' }, review('verification')]],
    ['empty blocker', [review('contract'), review('code', 'BLOCK'), review('verification')]],
    ['unexpected blocker', [review('contract'), review('code', 'PASS', [blocker]), review('verification')]],
    [
      'malformed blocker',
      [review('contract'), review('code', 'BLOCK', [{ ...blocker, status: 'unknown' }]), review('verification')],
    ],
  ])('rejects %s reviewer evidence', async (_name, reviews) => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(() => aggregateReviewerGate(gate(reviews), policy)).toThrow();
  });

  it('rejects stale policy and unilateral axis narrowing even on the same head', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(() => aggregateReviewerGate(gate(), { ...policy, sha256: 'd'.repeat(64) })).toThrow();
    expect(() => aggregateReviewerGate(gate([review('contract')], ['contract']), policy)).toThrow();
    expect(() => aggregateReviewerGate(gate(), { ...policy, active_axes: ['contract'] })).toThrow();
    expect(() => aggregateReviewerGate(gate(), { ...policy, active_axes: ['contract', 'contract'] })).toThrow();
  });

  it('rejects non-canonical input and additional reviewer fields', async () => {
    const { aggregateReviewerGate } = await loadContracts();
    expect(() => aggregateReviewerGate({ ...gate(), verdict: 'pass' }, policy)).toThrow();
    expect(() =>
      aggregateReviewerGate(gate([{ ...review('contract'), pr: 1 }, review('code'), review('verification')]), policy),
    ).toThrow();
  });
});
