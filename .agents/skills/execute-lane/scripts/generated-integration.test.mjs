import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runComparison } from '../../../../tooling/governance/fixtures/create-lane-generated-conflicts/measure.mjs';
import { readRetroEvents, recordCiSnapshot } from '../../retrospective-lane/scripts/retro.mjs';
import { pullRequestFiles, coordinateGeneratedIntegration, summarizeIntegrationMeasurements, validateGeneratedIntegration, validateStageMeasurements } from './generated-integration.mjs';
import { summarizeTransitions } from './lane-v4.mjs';
import * as integration from './generated-integration.mjs';

test('external overlaps: exact paths and partial observations -> sorted matches without mutating candidates', () => {
  const candidates = { laneMatches: [
    { lane_id: 'other', issue: 99, files: ['src/z.ts', 'src/a.ts', 'src/a.ts', 'src/'] },
    { lane_id: 'clear', issue: 100, files: ['src/b.ts'] },
  ], prMatches: [{ pr: 199, head, files: ['src/z.ts', 'src/z.ts'] }],
  unknowns: [{ source: 'pr', subject: 200, code: 'files-incomplete' }] };
  const bytes = JSON.stringify(candidates);

  const result = integration.externalOverlapObservation(['src/z.ts', 'src/a.ts'], candidates);

  assert.deepEqual(result, { version: 1, status: 'unobservable',
    laneMatches: [{ lane_id: 'other', issue: 99, files: ['src/a.ts', 'src/z.ts'] }],
    prMatches: [{ pr: 199, head, files: ['src/z.ts'] }], unknowns: candidates.unknowns });
  assert.equal(JSON.stringify(candidates), bytes);
  assert.equal(integration.externalOverlapObservation(null, { laneMatches: [], prMatches: [], unknowns: [] }).status, 'unobservable');
  assert.deepEqual(integration.externalOverlapObservation(['src/a.ts'], { laneMatches: [], prMatches: [], unknowns: [] }),
    { version: 1, status: 'complete', laneMatches: [], prMatches: [], unknowns: [] });
});
import { createPreflight, evaluatePreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { buildReviewFact } from '../../review-head/scripts/contracts.mjs';

const overlapRow = (issue, files = ['src/shared.ts'], action = 'review', patch = {}) => {
  const preflight = createPreflight({ issue, issue_sha256: 'b'.repeat(64), base_sha: 'c'.repeat(40),
    scope: ['README.md', 'docs/', 'src/', '.agents/', 'package.json', 'pnpm-lock.yaml', 'CONTEXT.md'],
    non_scope: [], acceptance: ['Preserve behavior'], validation: ['node --test'], predicted_files: files });
  return { issue, decision: { action, head }, obs: { issueSha256: preflight.issue_sha256,
    baseSha: preflight.base_sha, changedFiles: [], preflight, issueState: 'OPEN', branch: `issue-${issue}`,
    worktree: `worktree-${issue}`, headSha: head, hasNewCommits: true, pr: null, ...patch } };
};
const coordinate = (rows, lane = { preflight_overlap: 1 }) => {
  assert.equal(typeof integration.coordinatePreflightOverlap, 'function', 'production overlap coordinator is required');
  return integration.coordinatePreflightOverlap(lane, rows);
};

const grant = (row, sequence) => {
  const policy = evaluatePreflight(row.obs.preflight, { ...row.obs, issue: row.issue }).policy;
  row.obs.facts = { 'review-readiness': { head: row.obs.headSha,
    value: { policy_sha256: policy.sha256, sequence, active: true } } };
};

test('readiness ordering: valid grants survive lower numbers and late OPEN PRs in every permutation', () => {
  const rows = [overlapRow(42), overlapRow(43), overlapRow(44)];
  grant(rows[1], 1);
  rows[0].obs.pr = { state: 'OPEN', number: 142, headSha: head };

  for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
    const result = coordinate(order.map(index => rows[index])).sort((a, b) => a.issue - b.issue);
    assert.deepEqual(result.map(row => row.decision.action), ['wait-preflight-overlap', 'review', 'wait-preflight-overlap']);
    assert.deepEqual(result[2].decision.siblings.map(row => row.issue), [43]);
  }
  rows[1].obs.facts['review-readiness'].value.active = false;
  assert.equal(coordinate(rows)[0].decision.action, 'review');
  grant(rows[1], 1);
  rows[1].obs.facts['review-readiness'].value.policy_sha256 = 'f'.repeat(64);
  assert.equal(coordinate(rows)[0].decision.action, 'review');
});

test('readiness ordering: fix-back, conflict and failed observation do not occupy or propagate', () => {
  for (const action of ['fix-back', 'resolve-conflict', 'observation-failed']) {
    const failure = { source: 'pr', subject: 'issue-42', code: 'command-failed' };
    const rows = [overlapRow(42, ['src/shared.ts'], action,
      { pr: { state: 'OPEN', number: 142 }, ...(action === 'observation-failed' ? { observationFailures: [failure] } : {}) }),
    overlapRow(43)];
    grant(rows[0], 1);

    const result = coordinate(rows);

    assert.equal(result[0].decision.action, action);
    assert.equal(result[1].decision.action, 'review');
    assert.equal(result[1].decision.overlaps[0].state, action);
  }
});

test('review eligibility: terminated overlapping row -> typed blocker while disjoint rows retain base decisions', () => {
  for (const [patch, reason] of [
    [{ pr: { state: 'CLOSED', number: 143 } }, 'pr-closed-externally'],
    [{ issueState: 'CLOSED', pr: { state: 'OPEN', number: 143 } }, 'issue-closed-externally'],
  ]) {
    const rows = [overlapRow(42, ['src/shared.ts'], 'implement'), overlapRow(43, ['src/shared.ts'], 'review', patch)];

    const result = coordinate(rows);

    assert.equal(result[1].decision.action, 'blocked');
    assert.equal(result[1].decision.reason, reason);
    const disjoint = [overlapRow(42, ['src/other.ts']), rows[1]];
    assert.deepEqual(coordinate(disjoint), disjoint);
  }
});

test('review eligibility: merged x, failed or integrating x/y, independent y -> failed integration never occupies', () => {
  for (const mode of ['unreadable', 'integrate']) {
    const merged = overlapRow(41, ['docs/x.md'], 'cleanup',
      { pr: { state: 'MERGED', number: 141, mergeCommit: mode === 'unreadable' ? null : 'd'.repeat(40) } });
    const target = overlapRow(42, ['docs/x.md', 'docs/y.md']);
    grant(target, 1);
    if (mode === 'integrate') target.obs.overlapIntegrations = [{
      issue: 41, commit: 'd'.repeat(40), base: 'e'.repeat(40), inBase: true, inHead: false,
    }];
    const independent = overlapRow(43, ['docs/y.md']);

    const result = coordinate([merged, target, independent]);

    assert.equal(result[1].decision.action, mode === 'unreadable' ? 'observation-failed' : 'resolve-conflict');
    assert.equal(result[2].decision.action, 'review');
    assert.equal(result[2].decision.siblings, undefined);
  }
});

test('preflight overlap measurement: identical source and gates -> per-issue distinct review heads and CI runs', async () => {
  const path = new URL('../../../../tooling/governance/fixtures/preflight-overlap/measure.mjs', import.meta.url);
  assert.equal(existsSync(path), true, 'comparison fixture must be executable');
  const { runComparison: compare } = await import(path);

  const report = compare();
  assert.equal(report.comparable, true);
  assert.equal(report.before.initialStateSha256, report.after.initialStateSha256);
  assert.equal(report.before.finalSourceSha256, report.after.finalSourceSha256);
  assert.deepEqual(report.before.finalGateCoverage, report.after.finalGateCoverage);
  assert.deepEqual(Object.values(report.before.perIssue).map(row => [row.reviewedHeadCount, row.ciRunCount]),
    [[1, 1], [2, 2], [1, 1]]);
  assert.deepEqual(Object.values(report.after.perIssue).map(row => [row.reviewedHeadCount, row.ciRunCount]),
    [[1, 1], [1, 1], [1, 1]]);
  assert.equal(report.clock, 'simulation');
  assert.equal(report.duration, null);
  assert.equal(report.verdict, 'INCONCLUSIVE');
  assert.equal(report.after.trace.some(event => event.decision.action === 'wait-preflight-overlap'), true);
  assert.equal(report.before.trace.some(event => event.decision.action === 'resolve-conflict'), true);
  assert.equal(report.after.trace.some(event => event.decision.reason === 'preflight-overlap-base-integration'), true);
});

test('preflight overlap: legacy generated all-pairs and disjoint predictions -> exact old decisions', () => {
  const rows = Array.from({ length: 10 }, (_, i) => overlapRow(4030 + i, ['src/generated.ts']));

  assert.deepEqual(coordinate(rows, {}), rows);
  const disjoint = [overlapRow(42, ['docs/a.md']), overlapRow(43, ['docs/b.md'])];
  assert.deepEqual(coordinate(disjoint), disjoint);
});

test('preflight overlap: full overlap and every permutation -> one selected review without cyclic waits', () => {
  const rows = [overlapRow(42), overlapRow(43), overlapRow(44)];

  for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [0, 2, 1], [1, 2, 0], [2, 0, 1]]) {
    const result = coordinate(order.map(i => rows[i])).sort((a, b) => a.issue - b.issue);
    assert.deepEqual(result.map(r => r.decision.action), ['review', 'wait-preflight-overlap', 'wait-preflight-overlap']);
    assert.deepEqual(result[1].decision.siblings.map(r => r.issue), [42]);
    assert.deepEqual(result[2].decision.siblings.map(r => r.issue), [42]);
    assert.deepEqual(result[0].decision.overlaps, [43, 44].map(issue => ({
      issue, head, pr: null, files: ['src/shared.ts'], state: 'review',
    })));
  }
  assert.deepEqual(rows.map(r => r.decision.action), ['review', 'review', 'review']);
});

test('preflight overlap: A-B B-C chain -> a returned grant survives OPEN PR and valid PASS transitions', () => {
  const rows = [overlapRow(42, ['docs/a.md']), overlapRow(43, ['docs/a.md', 'docs/c.md']), overlapRow(44, ['docs/c.md'])];

  assert.deepEqual(coordinate(rows).map(r => r.decision.action), ['review', 'wait-preflight-overlap', 'review']);
  grant(rows[1], 1);
  rows[1].obs.pr = { state: 'OPEN', number: 143, headSha: head };
  assert.deepEqual(coordinate(rows).map(r => r.decision.action), ['wait-preflight-overlap', 'review', 'wait-preflight-overlap']);
  rows[1].obs.pr = null;
  const policy = evaluatePreflight(rows[1].obs.preflight, { ...rows[1].obs, issue: 43 }).policy;
  rows[1].obs.review = buildReviewFact({ head_sha: head, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews: policy.active_axes.map(reviewer => ({
      reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: head,
      preflight_sha256: policy.sha256, verdict_signal: 'PASS', blockers: [],
      evidence: [{ acceptance: 'Retain generated consumer', locations: ['src/source.ts:1'] }], observations: [],
    })) }, head, policy);
  rows[1].decision.action = 'create-pr';
  assert.deepEqual(coordinate(rows).map(r => r.decision.action), ['wait-preflight-overlap', 'create-pr', 'wait-preflight-overlap']);
  rows[1].obs.review.head = 'f'.repeat(40);
  rows[1].obs.facts['review-readiness'].value.active = false;
  assert.equal(coordinate(rows)[0].decision.action, 'review');
});

test('preflight overlap: explicit files of every kind -> sorted metadata, scope prefixes alone never overlap', () => {
  const files = ['src/generated.ts', 'pnpm-lock.yaml', 'package.json', 'README.md', 'CONTEXT.md'];
  const result = coordinate([overlapRow(42, files), overlapRow(43, [...files].reverse())]);

  assert.deepEqual(result[1].decision.files, [...files].sort());
  for (const patch of [{ baseSha: 'f'.repeat(40) }, { issueSha256: 'f'.repeat(64) }, { changedFiles: ['outside.ts'] }, { preflight: null }]) {
    const rows = [overlapRow(42), overlapRow(43, ['src/shared.ts'], 'review', patch)];
    assert.deepEqual(coordinate(rows), rows);
  }
});

test('preflight overlap: all non-review actions -> never replaced with the new wait', () => {
  for (const action of ['preflight', 'implement', 'fix-back', 'create-pr', 'push', 'wait-ci', 'wait-mergeability',
    'request-merge-approval', 'merge', 'cleanup', 'done', 'blocked', 'observation-failed', 'wait-dependencies', 'resolve-conflict']) {
    assert.equal(coordinate([overlapRow(42), overlapRow(43, ['src/shared.ts'], action)])[1].decision.action, action);
  }
  for (const [action, patch] of [['blocked', {}], ['done', {}], ['cleanup', {}],
    ['review', { issueState: 'CLOSED' }], ['review', { pr: { state: 'CLOSED', number: 143 } }]]) {
    assert.equal(coordinate([overlapRow(42, ['src/shared.ts'], action, patch), overlapRow(43)])[1].decision.action, 'review');
  }
});

test('preflight overlap: relevant sibling observation failure -> failed issue alone loses eligibility', () => {
  const failure = { source: 'pr', subject: 'issue-42', code: 'command-failed' };
  const rows = [overlapRow(42, ['src/shared.ts'], 'observation-failed', { observationFailures: [failure] }), overlapRow(43)];
  rows[0].decision.failures = [failure];

  assert.equal(coordinate(rows)[0].decision.action, 'observation-failed');
  assert.deepEqual(coordinate(rows)[0].decision.failures, [failure]);
  assert.equal(coordinate(rows)[1].decision.action, 'review');
  assert.equal(coordinate([rows[0], overlapRow(43, ['src/other.ts'])])[1].decision.action, 'review');
});

test('preflight overlap: failed issue observation loses current digest -> sibling review remains eligible', () => {
  const failure = { source: 'issue', subject: 42, code: 'command-failed' };
  const rows = [overlapRow(42, ['src/shared.ts'], 'observation-failed',
    { issueSha256: null, observationFailures: [failure] }), overlapRow(43)];
  rows[0].decision.failures = [failure];

  assert.equal(coordinate(rows)[0].decision.action, 'observation-failed');
  assert.deepEqual(coordinate(rows)[0].decision.failures, [failure]);
  assert.equal(coordinate(rows)[1].decision.action, 'review');
});

for (const file of ['src/shared.ts', 'docs/guides/overlap.md']) {
test(`preflight overlap: merged sibling sharing ${file} -> base integration only with verified ancestry`, () => {
  const merged = overlapRow(42, [file], 'cleanup', { pr: { state: 'MERGED', number: 142, mergeCommit: 'd'.repeat(40) } });
  const reviewing = overlapRow(43, [file]);
  const evidence = { issue: 42, commit: 'd'.repeat(40), base: 'e'.repeat(40), inBase: true, inHead: false };
  reviewing.obs.overlapIntegrations = [evidence];

  const decision = coordinate([merged, reviewing])[1].decision;
  assert.equal(decision.action, 'resolve-conflict');
  assert.equal(decision.reason, 'preflight-overlap-base-integration');
  assert.equal(decision.base, evidence.base);
  assert.deepEqual(decision.siblings.map(s => s.commit), [evidence.commit]);
  assert.equal(Object.hasOwn(decision, 'pr'), false);
  reviewing.obs.overlapIntegrations[0].inHead = true;
  assert.equal(coordinate([merged, reviewing])[1].decision.action, 'review');
  reviewing.obs.overlapIntegrations[0].inBase = false;
  assert.equal(coordinate([merged, reviewing])[1].decision.action, 'observation-failed');
});
}

for (const action of ['review', 'wait-ci']) {
  for (const files of [
    ['docs/guides/overlap.md', 'README.md'],
    ['.agents/skills/execute-lane/references/operations.md'],
    ['docs/guides/overlap.md', 'src/shared.ts'],
  ]) {
    test(`#4140 overlap: ${action} sharing ${files.join(', ')} -> prose-only admission retains complete metadata`, () => {
      const rows = [overlapRow(4127, files, action), overlapRow(4129, [...files].reverse())];
      grant(rows[0], 1);
      const proseOnly = files.every(file => file === 'README.md' || file === 'docs/guides/overlap.md');

      const result = coordinate(rows);

      assert.equal(result[1].decision.action, proseOnly ? 'review' : 'wait-preflight-overlap');
      assert.deepEqual(result[1].decision.overlaps, [{
        issue: 4127, head, pr: null, state: action, files: [...files].sort(),
      }]);
      if (!proseOnly) {
        assert.deepEqual(result[1].decision.files, [...files].sort());
        assert.deepEqual(result[1].decision.siblings, result[1].decision.overlaps);
      }
    });
  }
}

test('#4140 overlap: measured star in every permutation -> independent leaves review unless the center already has a grant', () => {
  const operations = '.agents/skills/execute-lane/references/operations.md';
  const preparation = '.agents/skills/execute-lane/scripts/workflow-preparation.mjs';
  const cliTest = '.agents/skills/execute-lane/scripts/lane-v4-cli.test.mjs';
  const generatedTest = '.agents/skills/execute-lane/scripts/generated-integration.test.mjs';
  const rows = [
    overlapRow(4128, [operations, preparation, cliTest, generatedTest]),
    overlapRow(4129, [operations, preparation]),
    overlapRow(4130, [cliTest, generatedTest]),
  ];
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  rows[0].obs.pr = { state: 'OPEN', number: 4228, headSha: head };

  for (const order of permutations) {
    const result = coordinate(order.map(index => rows[index])).sort((a, b) => a.issue - b.issue);

    assert.deepEqual(result.map(row => row.decision.action), ['wait-preflight-overlap', 'review', 'review']);
    assert.deepEqual(result[0].decision.siblings.map(row => row.issue), [4129, 4130]);
    assert.deepEqual(result[0].decision.files, [operations, preparation, cliTest, generatedTest].sort());
    assert.equal(result[1].decision.siblings, undefined);
    assert.equal(result[2].decision.siblings, undefined);
  }
  grant(rows[0], 2);
  for (const order of permutations) {
    const result = coordinate(order.map(index => rows[index])).sort((a, b) => a.issue - b.issue);
    assert.deepEqual(result.map(row => row.decision.action), ['review', 'wait-preflight-overlap', 'wait-preflight-overlap']);
    assert.deepEqual(result[1].decision.siblings.map(row => row.issue), [4128]);
    assert.deepEqual(result[2].decision.siblings.map(row => row.issue), [4128]);
  }
});

const digest = (text) => createHash('sha256').update(text).digest('hex');
const head = 'a'.repeat(40);
const hint = { surface: 'src/generated.ts', issues: [42, 43], generated: { command: `${process.execPath} --version` } };
const row = (issue, action, patch = {}) => ({ issue, decision: { action },
  obs: { headSha: head, pr: { number: issue, state: 'OPEN', headSha: head, mergeable: 'CONFLICTING' }, ...patch } });

test('coordination: plain or unrelated hints -> no serialization', () => {
  const rows = [row(42, 'resolve-conflict'), row(43, 'merge')];
  assert.deepEqual(coordinateGeneratedIntegration({ predicted_conflicts: [] }, rows), rows);
  assert.deepEqual(coordinateGeneratedIntegration({ predicted_conflicts: [{ surface: hint.surface, issues: hint.issues }] }, rows), rows);
  assert.deepEqual(coordinateGeneratedIntegration({ predicted_conflicts: [{ ...hint, issues: [43, 44] }] }, rows), rows);
});

test('coordination: invalid target review on real conflicting head -> wait then integrate without old-head PASS reuse', () => {
  const rows = [row(42, 'review'), row(43, 'merge')];
  const lane = { predicted_conflicts: [hint] };
  assert.equal(coordinateGeneratedIntegration(lane, rows)[0].decision.action, 'wait-generated-integration');
  assert.equal(coordinateGeneratedIntegration(lane, [rows[0], row(43, 'review')])[0].decision.action, 'resolve-conflict');
  assert.equal(coordinateGeneratedIntegration(lane, [row(42, 'preflight'), rows[1]])[0].decision.action, 'preflight');
});

test('#4398 generated coordination: only a ready sibling in the same observed repository defers resolution', () => {
  const effectiveRepository = 'github.com/fluojs/fluo';
  const target = row(42, 'resolve-conflict', { effectiveRepository });
  const lane = { predicted_conflicts: [hint] };

  const decisions = [effectiveRepository, 'github.com/other/fluo'].map(repository =>
    coordinateGeneratedIntegration(lane, [target, row(43, 'merge', { effectiveRepository: repository })])[0].decision.action);

  assert.deepEqual(decisions, ['wait-generated-integration', 'resolve-conflict']);
});

test('watch: unchanged wait action with changed ready sibling head -> observable coordination transition', () => {
  const previous = [{ issue: 42, decision: { action: 'wait-generated-integration', siblings: [{ issue: 43, head }] } }];
  const next = [{ issue: 42, decision: { action: 'wait-generated-integration', siblings: [{ issue: 44, head }] } }];
  assert.deepEqual(summarizeTransitions(previous, next).changes,
    [{ issue: 42, from: 'wait-generated-integration', to: 'wait-generated-integration', reason: 'coordination-targets-changed' }]);
});

const receiptFixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-generated-receipt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, '.omo/generated-integration'), { recursive: true });
  const expected = `{"sourceFingerprint":"${'b'.repeat(64)}","whole":{"value":7}}\n`;
  const artifact = `{"sourceFingerprint":"${'c'.repeat(64)}","whole":{"value":7}}\n`;
  writeFileSync(join(root, '.omo/generated-integration/expected.ts'), expected);
  writeFileSync(join(root, 'src/generated.ts'), artifact);
  const log = 'Synthetic fixture gate evidence; not a real browser/CI verdict.\n';
  writeFileSync(join(root, '.omo/generated-integration/check.log'), log);
  const value = { head, outputs: [{ surface: hint.surface, expectedPath: '.omo/generated-integration/expected.ts',
    expectedSha256: digest(expected), artifactSha256: digest(artifact), command: hint.generated.command,
    exitCode: 0, normalizeSourceFingerprint: true }],
    checks: ['focused', 'browser'].map((kind) => ({ kind, head, command: `fixture ${kind}`,
      exitCode: 0, logPath: '.omo/generated-integration/check.log', logSha256: digest(log) })) };
  return { root, value, context: { head, hints: [hint], execute: true } };
};

test('generated receipt: normalized fingerprint and full byte equality -> current-head admission', (t) => {
  const f = receiptFixture(t);
  assert.equal(validateGeneratedIntegration(f.root, f.context, f.value), f.value);
  f.value.outputs[0].normalizeSourceFingerprint = false;
  assert.throws(() => validateGeneratedIntegration(f.root, f.context, f.value), /full byte equality/u);
});

test('generated receipt: non-fingerprint content difference -> rejected even with fresh digest', (t) => {
  const f = receiptFixture(t);
  const artifact = `{"sourceFingerprint":"${'c'.repeat(64)}","whole":{"value":8}}\n`;
  writeFileSync(join(f.root, 'src/generated.ts'), artifact);
  f.value.outputs[0].artifactSha256 = digest(artifact);
  assert.throws(() => validateGeneratedIntegration(f.root, f.context, f.value), /full byte equality/u);
});

test('generated receipt: missing browser, stale head, failed generation and tampered logs -> rejected', (t) => {
  const f = receiptFixture(t);
  const missing = structuredClone(f.value);
  missing.checks.pop();
  assert.throws(() => validateGeneratedIntegration(f.root, f.context, missing), /browser/u);
  assert.throws(() => validateGeneratedIntegration(f.root, { ...f.context, head: 'f'.repeat(40) }, f.value), /current-head/u);
  const failed = structuredClone(f.value);
  failed.outputs[0].exitCode = 1;
  assert.throws(() => validateGeneratedIntegration(f.root, f.context, failed), /authoritative/u);
  writeFileSync(join(f.root, '.omo/generated-integration/check.log'), 'tampered\n');
  assert.throws(() => validateGeneratedIntegration(f.root, f.context, f.value), /tampered/u);
});

test('measurement: recordedAt, simulation clock or missing duration -> no invented execution elapsed', () => {
  const measurement = { runId: 'stage-1', attempt: 1, stage: 'focused', head,
    clock: 'simulation', elapsedMs: null, scope: 'stage-execution' };
  const event = { issue: 42, kind: 'stage', eventId: 'fixture', recordedAt: '2026-01-01T00:00:00Z',
    data: { head, result: { measurements: [measurement] } } };
  const report = summarizeIntegrationMeasurements([event], { 42: head });
  assert.equal(report.status, 'inconclusive');
  assert.equal(report.counts.focused, 1);
  assert.equal(report.totalElapsedMs, null);
  assert.throws(() => validateStageMeasurements([{ ...measurement, clock: 'recordedAt' }], head), /Invalid/u);
  assert.throws(() => validateStageMeasurements([{ ...measurement, elapsedMs: -1 }], head), /Invalid/u);
  assert.equal(summarizeIntegrationMeasurements([]).status, 'inconclusive');
  const invalidClock = { issue: 42, kind: 'observation', eventId: 'fake-clock',
    data: { processId: 'fixture', clock: 'recordedAt', monotonicMs: 10, head, action: 'wait-generated-integration' } };
  assert.equal(summarizeIntegrationMeasurements([invalidClock]).status, 'inconclusive');
});

test('measurement: unique execution identity and restarted waits -> counts deduplicate while missing duration remains unknown', () => {
  const measurement = { runId: 'stage-1', attempt: 1, stage: 'ci', head,
    clock: 'monotonic', elapsedMs: 7, scope: 'stage-execution' };
  const stage = { issue: 42, kind: 'stage', eventId: 'stage', data: { head, result: { measurements: [measurement] } } };
  const observations = [
    { issue: 42, kind: 'observation', eventId: 'wait', data: { processId: 'before-restart', clock: 'monotonic', head, action: 'wait-generated-integration', monotonicMs: 10 } },
    { issue: 42, kind: 'observation', eventId: 'release', data: { processId: 'after-restart', clock: 'monotonic', head, action: 'resolve-conflict', monotonicMs: 100 } },
    { issue: 42, kind: 'observation', eventId: 'dependency', data: { processId: 'dependency', clock: 'monotonic', head, action: 'wait-dependencies', monotonicMs: 2 } },
    { issue: 42, kind: 'observation', eventId: 'dependency-release', data: { processId: 'dependency', clock: 'monotonic', head, action: 'implement', monotonicMs: 5 } },
  ];
  const report = summarizeIntegrationMeasurements([stage, stage, ...observations], { 42: 'f'.repeat(40) });
  assert.equal(report.counts.ci, 1);
  assert.equal(report.supersededValidationHeads, 1);
  assert.equal(report.waits.coordination[0].elapsedMs, null);
  assert.equal(report.waits.dependency[0].elapsedMs, 3);
  assert.equal(report.status, 'inconclusive');
});

test('measurement: actual CI recorder run/attempt -> preserved scope and counts rather than recordedAt duration', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-generated-ci-measure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = { id: 12, run_attempt: 2, head_sha: head, path: 'ci.yml', html_url: 'https://example.test/run/12',
    status: 'completed', conclusion: 'success', created_at: '2026-01-01T00:00:00Z', run_started_at: '2026-01-01T00:00:10Z' };
  recordCiSnapshot(root, 'fixture', 42, run, [{ run_id: 12, run_attempt: 2, id: 34,
    status: 'completed', conclusion: 'success', completed_at: '2026-01-01T00:00:15Z' }]);
  const events = readRetroEvents(root, 'fixture');
  const report = summarizeIntegrationMeasurements(events, { 42: head });
  assert.equal(report.counts.ci, 1);
  assert.equal(report.runs[0].measurement.elapsedMs, 5000);
  assert.equal(report.runs[0].measurement.scope, 'retry-attempt-excluding-queue');
  assert.equal(report.runs[0].measurement.clock, 'github-actions');
  assert.equal(report.totalElapsedMs, null);
});

test('BEFORE/AFTER: identical inputs/final source/gates -> fewer integrations with honest INCONCLUSIVE elapsed verdict', () => {
  const report = runComparison();
  assert.equal(report.comparable, true);
  assert.equal(report.before.report.counts.integration, 3);
  assert.equal(report.after.report.counts.integration, 1);
  assert.equal(report.before.report.supersededValidationHeads, 3);
  assert.equal(report.after.report.supersededValidationHeads, 1);
  for (const stage of ['focused', 'browser', 'review:contract', 'review:code', 'review:verification', 'ci']) {
    assert.equal(report.before.report.counts[stage], 4);
    assert.equal(report.after.report.counts[stage], 2);
  }
  assert.equal(report.before.finalSourceSha256, report.after.finalSourceSha256);
  assert.deepEqual(report.before.finalGateCoverage, report.after.finalGateCoverage);
  assert.equal(report.verdict, 'INCONCLUSIVE');
});

test('external file inventory: a stable second page reveals shared paths; stale heads cannot supply matches', () => {
  const files = { totalCount: 101, nodes: Array.from({ length: 100 }, (_, i) => ({ path: String(i) })),
    pageInfo: { hasNextPage: true, endCursor: 'next' } };
  const pr = { number: 41, state: 'OPEN', headRefOid: head, files };
  const next = (number, cursor) => {
    assert.equal(number, 41);
    assert.equal(cursor, 'next');
    return { ...pr, files: { totalCount: 101, nodes: [{ path: 'shared.ts' }], pageInfo: { hasNextPage: false } } };
  };
  const gaps = [];
  assert.equal(pullRequestFiles(pr, next, (...args) => gaps.push(args)).at(-1), 'shared.ts');
  assert.deepEqual(gaps, []);
  assert.equal(pullRequestFiles(pr, () => ({ ...next(41, 'next'), headRefOid: 'a-different-head' }),
    (...args) => gaps.push(args)).length, 100);
  assert.deepEqual(gaps, [['pr-files', 41, 'incomplete']]);
});
