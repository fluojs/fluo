import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { publishAndRead, repository } from './create-ledger-intake.test-support.js';

const root = process.cwd();
const { planIsCanonical, readyLedger } = await import(
  resolve(root, '.agents/skills/create-ledger/scripts/plan-contracts.mjs')
);
const { generatedHintDigest, searchArtifactDigest, assertLaneSourceBinding } = await import(
  resolve(root, '.agents/workflow-contracts/contracts.mjs')
);
const { issueDigest } = await import(resolve(root, '.agents/skills/issue-preflight/scripts/contracts.mjs'));
const { validateLedger } = await import(resolve(root, 'tooling/governance/lane-ledger-state.mjs'));
const { approvalBinding, validateApprovals } = await import(
  resolve(root, '.agents/skills/create-ledger/scripts/approval-contracts.mjs')
);
const { generatedConsumerGraph, withGeneratedConflicts } = await import(
  resolve(root, '.agents/skills/create-ledger/scripts/generated-conflicts.mjs')
);

const artifact = {
  version: 2,
  artifact_id: 'search:generated-fixture',
  search_run_id: 'generated-fixture',
  repository,
  selected_issues: [42, 43],
  sha256: '',
};
artifact.sha256 = searchArtifactDigest(artifact);
const plan = {
  preflight_overlap: 1,
  dependency_reasons: [],
  lane_id: 'generated-fixture',
  base_branch: 'main',
  source: { artifact_id: artifact.artifact_id, sha256: artifact.sha256 },
  merge_policy: 'supervisor-auto',
  pr_merge_method: 'squash',
  authority_scope: {
    issue_creation: false,
    pr_creation: true,
    pr_merge: true,
    cleanup_command_worktrees: true,
    root_main_sync_ff_only: true,
    publish_via_github_actions: false,
  },
  retry_policy: {
    retry_count_is_terminal: false,
    max_same_failure_repeats: null,
    max_wall_clock_minutes: null,
    stop_on_child_contract_error: true,
  },
  confirmed_issues: [42, 43],
  suggested_but_excluded: [],
  backlog_candidates: [],
  release_handoffs: [],
  lanes: [
    { name: 'first', queue: [42] },
    { name: 'second', queue: [43] },
  ],
  dependency_graph: {},
};
const hint = { surface: 'integration-apps/react-vite-ssr/src/generated/react-pages.ts', issues: [42, 43] };
const withHint = { ...plan, predicted_conflicts: [hint] };
const ledger = () => readyLedger(withHint, artifact, '.omo/search-issue/artifacts/generated-fixture.json');

describe('create-ledger generated conflicts', () => {
  it('preflight overlap: required marker -> bound receipt and lossless planning ledger', () => {
    const { preflight_overlap: _marker, ...missing } = plan;
    const approval = { gate: 'lane-plan', approval_id: 'overlap', approved: true, release_handoff_attestations: [] };

    expect(planIsCanonical(plan, artifact)).toBe(true);
    expect(approvalBinding(approval, artifact, plan)).not.toBe(approvalBinding(approval, artifact, missing));
    const value = readyLedger(plan, artifact, '.omo/search-issue/artifacts/generated-fixture.json');
    expect(value.preflight_overlap).toBe(1);
    expect(() => assertLaneSourceBinding(value, artifact)).not.toThrow();
    expect(() => validateLedger('fixture', value)).not.toThrow();
    expect(publishAndRead(plan, artifact, 42).ledger.preflight_overlap).toBe(1);
    expect(planIsCanonical(missing, artifact)).toBe(false);
    expect(() => publishAndRead(missing, artifact, 42)).toThrow('Fixture publication failed');
    expect(publishAndRead(withHint, artifact, 42).ledger.preflight_overlap).toBe(1);
  });

  it.each([null, true, '1', 0, 2])('preflight overlap: invalid marker %j -> rejected at every boundary', (marker) => {
    const invalid = { ...plan, preflight_overlap: marker };
    const value = { ...ledger(), preflight_overlap: marker };

    expect(planIsCanonical(invalid, artifact)).toBe(false);
    expect(() => assertLaneSourceBinding(value, artifact)).toThrow();
    expect(() => validateLedger('fixture', value)).toThrow();
    expect(() => publishAndRead(invalid, artifact, 42)).toThrow('Fixture publication failed');
  });

  it.each([0, 1])(
    'producer: valid old hint and %i current consumers -> stale hint removed through digest and intake',
    (consumerCount) => {
      const graph = {
        surface: hint.surface,
        command: 'node generator.mjs --check',
        inputs: [{ path: 'packages/react/src/typegen.ts', sha256: 'a'.repeat(64) }],
      };
      const previous = withGeneratedConflicts(
        plan,
        [42, 43].map((issue) => ({
          issue,
          title: 'Consumer change',
          body: 'packages/react/src/typegen.ts',
        })),
        graph,
      );
      expect(planIsCanonical(previous, artifact)).toBe(true);
      const observations = [42, 43].map((issue, index) => ({
        issue,
        title: 'Updated same-member issue',
        body: index < consumerCount ? 'packages/react/src/typegen.ts' : '.github/workflows/ci.yml',
      }));
      const approval = {
        gate: 'lane-plan',
        approval_id: `approval-${plan.lane_id}-lane-plan`,
        approved: true,
        release_handoff_attestations: [],
      };

      const updated = withGeneratedConflicts(previous, observations, graph);

      expect(updated.predicted_conflicts ?? []).toEqual([]);
      expect(planIsCanonical(updated, artifact)).toBe(true);
      expect(approvalBinding(approval, artifact, updated)).not.toBe(approvalBinding(approval, artifact, previous));
      const value = readyLedger(updated, artifact, '.omo/search-issue/artifacts/generated-fixture.json');
      expect(value.predicted_conflicts ?? []).toEqual([]);
      expect(() => assertLaneSourceBinding(value, artifact)).not.toThrow();
      expect(() => validateLedger('fixture', value)).not.toThrow();
      expect(publishAndRead(updated, artifact, 42).ledger.predicted_conflicts ?? []).toEqual([]);
      expect(previous.predicted_conflicts).toHaveLength(1);
    },
  );

  it.each([0, 1])(
    'producer: %i current consumers and unrelated hint -> only stale consumer hint removed',
    (consumerCount) => {
      const graph = {
        surface: hint.surface,
        command: 'node generator.mjs --check',
        inputs: [{ path: 'packages/react/src/typegen.ts', sha256: 'a'.repeat(64) }],
      };
      const unrelated = { surface: 'tooling/governance/lane-ledger-state.mjs', issues: [42, 43] };
      const previous = withGeneratedConflicts(
        { ...plan, predicted_conflicts: [unrelated] },
        [42, 43].map((issue) => ({ issue, title: 'Consumer change', body: 'packages/react/src/typegen.ts' })),
        graph,
      );
      expect(planIsCanonical(previous, artifact)).toBe(true);

      const updated = withGeneratedConflicts(
        previous,
        [42, 43].map((issue, index) => ({
          issue,
          title: 'Updated same-member issue',
          body: index < consumerCount ? 'packages/react/src/typegen.ts' : '.github/workflows/ci.yml',
        })),
        graph,
      );

      expect(updated.predicted_conflicts).toEqual([unrelated]);
      const value = readyLedger(updated, artifact, '.omo/search-issue/artifacts/generated-fixture.json');
      expect(() => assertLaneSourceBinding(value, artifact)).not.toThrow();
      expect(() => validateLedger('fixture', value)).not.toThrow();
      expect(publishAndRead(updated, artifact, 42).ledger.predicted_conflicts).toEqual([unrelated]);
      expect(previous.predicted_conflicts).toHaveLength(2);
    },
  );

  it('planIsCanonical: supported hint -> accepted without dependency edges', () => {
    expect(planIsCanonical(withHint, artifact)).toBe(true);
  });

  it('readyLedger: supported hint -> source-bound validators retain hint', () => {
    const value = ledger();

    expect(value.predicted_conflicts).toEqual([hint]);
    expect(() => assertLaneSourceBinding(value, artifact)).not.toThrow();
    expect(() => validateLedger('generated-fixture', value)).not.toThrow();
    expect(value.dependency_graph).toEqual({});
  });

  it('validators: supported optional root field -> accepted without relaxing unknown keys', () => {
    const value = {
      ...readyLedger(plan, artifact, '.omo/search-issue/artifacts/generated-fixture.json'),
      predicted_conflicts: [hint],
    };

    expect(() => assertLaneSourceBinding(value, artifact)).not.toThrow();
    expect(() => validateLedger('generated-fixture', value)).not.toThrow();
    expect(() => assertLaneSourceBinding({ ...value, surprise: true }, artifact)).toThrow();
    expect(() => validateLedger('generated-fixture', { ...value, surprise: true })).toThrow();
  });

  it('approvalBinding: substituted planning evidence -> receipt rejected', () => {
    const approvals = ['confirmed-issues', 'suggested-additions', 'lane-plan'].map((gate) => {
      const approval = {
        gate,
        approval_id: `approval-${plan.lane_id}-${gate}`,
        approved: true,
        ...(gate === 'lane-plan'
          ? { release_handoff_attestations: [] }
          : { issue_numbers: gate === 'confirmed-issues' ? [42, 43] : [] }),
      };
      return { ...approval, binding_sha256: approvalBinding(approval, artifact, withHint) };
    });

    expect(validateApprovals(approvals, artifact, withHint, [])).toBeNull();
    expect(validateApprovals(approvals, artifact, { ...withHint, predicted_conflicts: [] }, [])).toBe(
      'approval_binding_mismatch',
    );
  });

  it('readIntake: planning hints -> retained without serializing independent issues', () => {
    const { intake, ledger: published } = publishAndRead(withHint, artifact, 42);

    expect(published.predicted_conflicts).toEqual([hint]);
    expect(intake.retryPolicy).toEqual(plan.retry_policy);
    expect(intake.dependencies).toEqual([]);
    expect(publishAndRead(withHint, artifact, 43).intake.dependencies).toEqual([]);
    expect(planIsCanonical(plan, artifact)).toBe(true);
  });

  it.each([
    '../escape.ts',
    '/absolute.ts',
    'integration-apps/../escape.ts',
    'examples\\escape.ts',
    'integration-apps/**',
    '',
  ])('validators: malformed surface %s -> both boundaries reject', (surface) => {
    const value = { ...ledger(), predicted_conflicts: [{ ...hint, surface }] };

    expect(() => assertLaneSourceBinding(value, artifact)).toThrow();
    expect(() => validateLedger('fixture', value)).toThrow();
    expect(planIsCanonical({ ...withHint, predicted_conflicts: [{ ...hint, surface }] }, artifact)).toBe(false);
  });

  it.each([[42, 42], [42, 99], [42], [42, 43, 43]])(
    'validators: noncanonical membership %j -> both boundaries reject',
    (...issues) => {
      const value = { ...ledger(), predicted_conflicts: [{ ...hint, issues }] };

      expect(() => assertLaneSourceBinding(value, artifact)).toThrow();
      expect(() => validateLedger('fixture', value)).toThrow();
    },
  );

  it('producer: shared input -> only issue digests and matched paths survive publication', () => {
    const path = 'packages/react/src/typegen.ts';
    const graph = {
      surface: hint.surface,
      command: 'node generator.mjs --check',
      inputs: [{ path, sha256: 'a'.repeat(64) }],
    };
    const observations = [
      { issue: 42, title: `Adjust ${path}`, body: 'Private acceptance criteria' },
      { issue: 43, title: 'Consumer changes', body: `Verify ${path}` },
    ];
    const produced = withGeneratedConflicts(plan, observations, graph);

    const { ledger: published } = publishAndRead(produced, artifact, 42);

    expect(published.predicted_conflicts[0].generated.issue_evidence).toEqual(
      observations.map((item) => ({ issue: item.issue, issue_digest: issueDigest(item), paths: [path] })),
    );
    for (const { title, body } of observations) {
      expect(JSON.stringify([produced, published])).not.toContain(title);
      expect(JSON.stringify([produced, published])).not.toContain(body);
    }
    const approval = { gate: 'lane-plan', approval_id: 'generated', approved: true };
    const binding = approvalBinding(approval, artifact, produced);
    const conflict = produced.predicted_conflicts[0];
    conflict.generated.issue_evidence[0].issue_digest = 'f'.repeat(64);
    expect(planIsCanonical(produced, artifact)).toBe(false);
    conflict.generated.sha256 = generatedHintDigest(conflict);
    expect(planIsCanonical(produced, artifact)).toBe(true);
    expect(approvalBinding(approval, artifact, produced)).not.toBe(binding);
  });

  it.each([{ title: 'raw' }, { body: 'raw' }, { extra: true }, { issue_digest: 'invalid' }, { paths: ['unknown.ts'] }])(
    'validators: rehashed noncanonical issue evidence %j -> rejected before publication',
    (change) => {
      const path = 'packages/react/src/typegen.ts';
      const graph = {
        surface: hint.surface,
        command: 'node generator.mjs --check',
        inputs: [{ path, sha256: 'a'.repeat(64) }],
      };
      const invalid = withGeneratedConflicts(
        plan,
        [42, 43].map((issue) => ({ issue, title: 'Test', body: path })),
        graph,
      );
      const conflict = invalid.predicted_conflicts[0];
      Object.assign(conflict.generated.issue_evidence[0], change);
      conflict.generated.sha256 = generatedHintDigest(conflict);

      expect(planIsCanonical(invalid, artifact)).toBe(false);
      expect(() => validateLedger('fixture', { ...ledger(), predicted_conflicts: [conflict] })).toThrow();
      expect(() => publishAndRead(invalid, artifact, 42)).toThrow('Fixture publication failed');
    },
  );

  it('producer: actual compiler source/config graph -> receipt/schema/intake roundtrip', () => {
    // Model a tracked consumer independently of the checkout’s current tracking state.
    const graph = { ...generatedConsumerGraph(root), tracked: true };
    const produced = withGeneratedConflicts(
      plan,
      [
        { issue: 42, title: 'Adjust typegen', body: 'packages/cli/src/commands/typegen-compiler.ts' },
        { issue: 43, title: 'Adjust consumer types', body: 'packages/react/src/typegen.ts' },
        { issue: 99, title: 'Unrelated', body: '.github/workflows/ci.yml' },
      ],
      graph,
    );
    const { ledger: published, intake } = publishAndRead(produced, artifact, 42);

    expect(graph.inputs.map((input: { path: string }) => input.path)).toEqual(
      expect.arrayContaining([
        'integration-apps/react-vite-ssr/tsconfig.json',
        'integration-apps/tsconfig.json',
        'tsconfig.base.json',
        'packages/cli/src/commands/typegen-compiler.ts',
        'packages/react/src/typegen.ts',
      ]),
    );
    expect(published.dependency_graph).toEqual({});
    expect(() => assertLaneSourceBinding(published, artifact)).not.toThrow();
    expect(() => validateLedger('fixture', published)).not.toThrow();
    expect(published.predicted_conflicts).toEqual(produced.predicted_conflicts);
    expect(intake.retryPolicy).toEqual(published.retry_policy);
    expect(intake.dependencies).toEqual([]);
    const substituted = structuredClone(published);
    substituted.predicted_conflicts[0].generated.inputs[0].sha256 = 'f'.repeat(64);
    expect(() => assertLaneSourceBinding(substituted, artifact)).toThrow();
    expect(() => validateLedger('fixture', substituted)).toThrow();
  });

  it('producer: Git tracking removed -> new hints disappear while prior receipts and intake remain valid', () => {
    mkdirSync(resolve(root, '.worktrees'), { recursive: true });
    const temporary = mkdtempSync(resolve(root, '.worktrees/generated-tracking-'));
    const put = (path: string, text: string) => {
      const absolute = resolve(temporary, path);
      mkdirSync(resolve(absolute, '..'), { recursive: true });
      writeFileSync(absolute, text);
    };
    const observations = [42, 43].map((issue) => ({
      issue,
      title: 'Compiler change',
      body: 'packages/react/src/typegen.ts',
    }));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: temporary, encoding: 'utf8' }).trim();
    try {
      put(
        'integration-apps/react-vite-ssr/package.json',
        JSON.stringify({
          name: 'tracked-fixture',
          scripts: {
            typegen: 'node cli.mjs typegen src/app.ts --tsconfig tsconfig.json --output src/generated/react-pages.ts',
          },
        }),
      );
      put('integration-apps/react-vite-ssr/tsconfig.json', '{"include":["src/*.ts"]}');
      put('integration-apps/react-vite-ssr/src/app.ts', 'export class AppModule {}');
      put(hint.surface, '// generated fixture');
      put('pnpm-lock.yaml', 'lockfileVersion: 9');
      put('packages/react/src/typegen.ts', 'export const version = 2;');
      put('packages/cli/src/commands/typegen.ts', 'export const version = 2;');
      git('init', '-q');
      git('add', '.');
      const tracked = generatedConsumerGraph(temporary);
      expect(tracked.tracked).toBe(true);
      const previous = withGeneratedConflicts(plan, observations, tracked);
      expect(previous.predicted_conflicts).toHaveLength(1);
      const approvals = ['confirmed-issues', 'suggested-additions', 'lane-plan'].map((gate) => {
        const approval = {
          gate,
          approval_id: `approval-${plan.lane_id}-${gate}`,
          approved: true,
          ...(gate === 'lane-plan'
            ? { release_handoff_attestations: [] }
            : { issue_numbers: gate === 'confirmed-issues' ? [42, 43] : [] }),
        };
        return { ...approval, binding_sha256: approvalBinding(approval, artifact, previous) };
      });

      git('rm', '--cached', hint.surface);
      const untracked = generatedConsumerGraph(temporary);
      const updated = withGeneratedConflicts(previous, observations, untracked);

      expect(untracked.tracked).toBe(false);
      expect(updated.predicted_conflicts).toEqual([]);
      expect(generatedConsumerGraph(root).tracked).toBe(false);
      expect(validateApprovals(approvals, artifact, previous, [])).toBeNull();
      expect(validateApprovals(approvals, artifact, updated, [])).toBe('approval_binding_mismatch');
      const previousLedger = readyLedger(previous, artifact, '.omo/search-issue/artifacts/generated-fixture.json');
      expect(() => assertLaneSourceBinding(previousLedger, artifact)).not.toThrow();
      expect(() => validateLedger('fixture', previousLedger)).not.toThrow();
      expect(publishAndRead(previous, artifact, 42).ledger.predicted_conflicts).toEqual(previous.predicted_conflicts);
      expect(publishAndRead(updated, artifact, 42).ledger.predicted_conflicts).toEqual([]);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });
});
