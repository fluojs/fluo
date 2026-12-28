import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Evidence from the retired simulations is audit data, never a source of live decisions.
const snapshot = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const gates = ['ci', 'focused', 'review:code', 'review:contract', 'review:verification'];

describe('historical integration simulations', () => {
  it('generated consumer: equivalent final source -> each distinct head has all recorded checks, not a timing claim', () => {
    const report = snapshot('create-lane-generated-conflicts/historical');

    expect(report.before.inputSha256).toEqual(report.after.inputSha256);
    expect(report.before.finalSourceSha256).toEqual(report.after.finalSourceSha256);
    for (const [side, integrations] of [['before', 3], ['after', 1]] as const) {
      const runs: { head: string; stages: string[] }[] = report[side].executions;
      expect(runs).toHaveLength(integrations + 1);
      expect(new Set(runs.map(({ head }) => head)).size).toBe(integrations + 1);
      for (const [index, run] of runs.entries()) {
        expect(run.stages.sort()).toEqual([...gates, 'browser', ...(index ? ['integration'] : [])].sort());
      }
    }
    expect(report.verdict).toBe('INCONCLUSIVE');
  });

  it('overlap: equivalent inputs and coverage -> preserves distinct per-issue review and CI counts', () => {
    const report = snapshot('preflight-overlap/comparison');

    expect(report.comparable).toBe(true);
    expect(report.before.initialStateSha256).toEqual(report.after.initialStateSha256);
    expect(report.before.finalSourceSha256).toEqual(report.after.finalSourceSha256);
    expect(report.before.finalGateCoverage).toEqual(report.after.finalGateCoverage);
    for (const side of ['before', 'after']) {
      const { perIssue, executions, finalGateCoverage } = report[side];
      expect(Object.keys(perIssue)).toEqual(['42', '43', '44']);
      for (const issue of [42, 43, 44]) {
        const count = side === 'before' && issue === 43 ? 2 : 1;
        const row = perIssue[issue];
        expect([row.reviewedHeadCount, row.ciRunCount]).toEqual([count, count]);
        expect(new Set(row.reviewedHeads).size).toBe(count);
        expect(row.ciRuns.map((run: { head: string }) => run.head).sort()).toEqual(row.reviewedHeads);
        expect(finalGateCoverage[issue]).toEqual(gates);
        for (const head of row.reviewedHeads) {
          const matching = executions.filter((run: { issue: number; head: string }) => run.issue === issue && run.head === head);
          expect(matching.map((run: { stage: string }) => run.stage).sort()).toEqual(gates);
        }
      }
    }
    expect(report.before.trace).toContainEqual(expect.objectContaining({ decision: expect.objectContaining({ action: 'resolve-conflict' }) }));
    expect(report.after.trace).toContainEqual(expect.objectContaining({ decision: expect.objectContaining({ action: 'wait-preflight-overlap' }) }));
    expect(report.after.trace).toContainEqual(expect.objectContaining({ decision: expect.objectContaining({ reason: 'preflight-overlap-base-integration' }) }));
    expect(report).toMatchObject({ clock: 'simulation', duration: null, verdict: 'INCONCLUSIVE' });
  });

  it('overlap: historical admission permutations -> preserve independent decisions and incumbent ordering', () => {
    const { waiting, star } = snapshot('preflight-overlap/comparison').admission;

    expect(waiting).toHaveLength(2);
    for (const [index, { decisions, sharedFile }] of waiting.entries()) {
      expect(decisions[1].decision.action).toBe(index ? 'review' : 'wait-preflight-overlap');
      expect(decisions[1].decision.overlaps[0].files).toEqual([sharedFile]);
    }
    expect(star).toHaveLength(2);
    for (const { currentGrant, traces } of star) {
      expect(traces).toHaveLength(6);
      for (const { decisions } of traces) {
        const reviews = decisions.filter((row: { decision: { action: string } }) => row.decision.action === 'review');
        expect(reviews.map((row: { issue: number }) => row.issue)).toEqual(currentGrant ? [4128] : [4129, 4130]);
        if (!currentGrant) {
          expect(decisions[0].decision.siblings.map((row: { issue: number }) => row.issue)).toEqual([4129, 4130]);
        }
      }
    }
  });
});
