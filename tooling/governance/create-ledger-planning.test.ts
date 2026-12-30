import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { initRepository, publishAndRead, readIntake, repository } from './create-ledger-intake.test-support.js';

const root = process.cwd();
const { planIsCanonical, readyLedger } = await import(
  resolve(root, '.agents/skills/create-ledger/scripts/plan-contracts.mjs')
);
const { approvalBinding } = await import(resolve(root, '.agents/skills/create-ledger/scripts/approval-contracts.mjs'));
const { assertContract, assertLaneSourceBinding } = await import(
  resolve(root, '.agents/workflow-contracts/contracts.mjs')
);
const { validateLedger } = await import(resolve(root, 'tooling/governance/lane-ledger-state.mjs'));
const fixture = () =>
  JSON.parse(
    readFileSync(resolve(root, 'tooling/governance/fixtures/create-lane-native/valid-multi-issue.json'), 'utf8'),
  );
const rootState = ['execution', 'completed_issues', 'issue_progress', 'root_main_sync'];
const laneState = ['current_issue', 'status', 'branch', 'worktree', 'pr', 'retry_count'];
const withExecutionState = () => {
  const value = fixture();
  return {
    ...readyLedger(value.plan, value.artifacts[value.intake.artifact_path], value.intake.artifact_path),
    execution: { status: 'not-started', last_command: null, last_updated: null },
    completed_issues: [],
    issue_progress: {},
    suggested_but_excluded: [],
    backlog_candidates: [],
    root_main_sync: { status: 'not-started', sha: null },
    lanes: value.plan.lanes.map((lane: { name: string; queue: number[] }) => ({
      ...lane,
      current_issue: lane.queue[0],
      status: 'queued',
      branch: null,
      worktree: null,
      pr: null,
      retry_count: 0,
    })),
  };
};
const validators = [
  (ledger: unknown) => assertContract('ledger', ledger),
  (ledger: unknown) => validateLedger('ledger', ledger),
];

describe('create-ledger planning boundaries', () => {
  for (const [boundary, validate] of [
    ['assertContract', validators[0]],
    ['validateLedger', validators[1]],
    [
      'assertLaneSourceBinding',
      (ledger: unknown) => {
        const value = fixture();
        assertLaneSourceBinding(ledger, value.artifacts[value.intake.artifact_path]);
      },
    ],
  ] as const) {
    const policies = [
      {
        merge_policy: 'supervisor-auto',
        retry_count_is_terminal: true,
        max_same_failure_repeats: 1,
        max_wall_clock_minutes: Number.MAX_SAFE_INTEGER,
      },
      {
        merge_policy: 'supervisor-full-auto',
        retry_count_is_terminal: false,
        max_same_failure_repeats: 3,
        max_wall_clock_minutes: 180,
      },
      {
        merge_policy: 'supervisor-auto',
        retry_count_is_terminal: false,
        max_same_failure_repeats: null,
        max_wall_clock_minutes: null,
      },
    ];
    it.each(policies)(`${boundary}: valid retry policy %# -> accepted without mutation`, (policy) => {
      const value = fixture();
      const { merge_policy, ...limits } = policy;
      const retry_policy = { ...limits, stop_on_child_contract_error: true };
      const ledger = readyLedger(
        { ...value.plan, merge_policy, retry_policy },
        value.artifacts[value.intake.artifact_path],
        value.intake.artifact_path,
      );
      const before = structuredClone(ledger);

      expect(() => validate(ledger)).not.toThrow();
      expect(ledger).toEqual(before);
    });

    const bounded = {
      retry_count_is_terminal: true,
      max_same_failure_repeats: 3,
      max_wall_clock_minutes: 180,
      stop_on_child_contract_error: true,
    };
    const invalid: Record<string, unknown>[] = [
      { retry_count_is_terminal: true, stop_on_child_contract_error: true },
      { ...bounded, unknown: true },
      { ...bounded, stop_on_child_contract_error: false },
      { ...bounded, retry_count_is_terminal: 'true' },
      { ...bounded, max_same_failure_repeats: 0 },
      { ...bounded, max_wall_clock_minutes: Number.MAX_SAFE_INTEGER + 1 },
      { ...bounded, max_same_failure_repeats: null },
      { ...bounded, max_same_failure_repeats: null, max_wall_clock_minutes: null },
    ];
    for (const key of Object.keys(bounded)) {
      const missing: Record<string, unknown> = { ...bounded };
      delete missing[key];
      invalid.push(missing);
    }
    it.each(invalid)(`${boundary}: malformed retry policy %# -> rejected without mutation`, (retry_policy) => {
      const value = fixture();
      const ledger = readyLedger(
        { ...value.plan, merge_policy: 'supervisor-auto', retry_policy },
        value.artifacts[value.intake.artifact_path],
        value.intake.artifact_path,
      );
      const before = structuredClone(ledger);

      expect(() => validate(ledger)).toThrow();
      expect(ledger).toEqual(before);
    });
  }

  it('readyLedger: new planning value -> validates without legacy state or input mutation', () => {
    const value = fixture();
    const before = JSON.stringify(value);
    const ledger = readyLedger(value.plan, value.artifacts[value.intake.artifact_path], value.intake.artifact_path);

    for (const key of [...rootState, 'suggested_but_excluded', 'backlog_candidates']) {
      expect(Object.hasOwn(ledger, key)).toBe(false);
    }
    expect(ledger).not.toHaveProperty('version');
    expect(ledger).toMatchObject({
      created_by: 'create-ledger',
      status: 'ready',
      run_id: value.plan.lane_id,
      lane_id: value.plan.lane_id,
      dependency_reasons: value.plan.dependency_reasons,
      preflight_overlap: 1,
    });
    expect(ledger.lanes).toEqual(value.plan.lanes);
    for (const validate of validators) expect(() => validate(ledger)).not.toThrow();
    expect(JSON.stringify(value)).toBe(before);
    expect(ledger.confirmed_issues).toEqual([4101, 4102, 4103]);
    for (const issue of ledger.confirmed_issues) {
      expect(
        publishAndRead(value.plan, value.artifacts[value.intake.artifact_path], issue).intake.dependencies,
      ).toEqual(ledger.dependency_graph[issue] ?? []);
    }
  });

  for (const key of [...rootState, ...laneState]) {
    it(`validators: partial legacy missing ${key} -> rejected without backfill`, () => {
      const ledger = withExecutionState();
      const target = rootState.includes(key) ? ledger : ledger.lanes[0];
      delete target[key];
      const before = JSON.stringify(ledger);

      for (const validate of validators) expect(() => validate(ledger)).toThrow();
      expect(JSON.stringify(ledger)).toBe(before);
    });
  }

  it('validators: full execution state -> rejected without altering files or the approved plan', () => {
    const value = fixture();
    const ledger = withExecutionState();
    const temp = mkdtempSync(resolve(tmpdir(), 'fluo-4096-legacy-'));
    const bytes = `${JSON.stringify(ledger, null, 2)}\n`;
    const path = resolve(temp, `.omo/ledgers/${ledger.lane_id}.json`);
    try {
      initRepository(temp);
      mkdirSync(resolve(temp, '.omo/ledgers'), { recursive: true });
      writeFileSync(path, bytes);

      for (const validate of validators) expect(() => validate(ledger)).toThrow();
      expect(() => readIntake(temp, path, repository, 4101)).toThrow();
      expect(planIsCanonical(value.plan, value.artifacts[value.intake.artifact_path])).toBe(true);
      for (const approval of value.approvals) {
        expect(approvalBinding(approval, value.artifacts[value.intake.artifact_path], value.plan)).toBe(
          approval.binding_sha256,
        );
      }
      expect(readFileSync(path, 'utf8')).toBe(bytes);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  const reason = { issue: 4103, depends_on: 4101, reason: 'Tests require the runtime fix.' };
  for (const reasons of [
    [],
    [reason, reason],
    [{ ...reason, reason: ' ' }],
    [{ ...reason, depends_on: 4102 }],
    [{ ...reason, extra: true }],
    [{ ...reason, issue: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...reason, depends_on: 0 }],
    [{ ...reason, issue: '4103' }],
    null,
    undefined,
  ]) {
    it(`dependency reasons: malformed coverage ${JSON.stringify(reasons)} -> rejected by every boundary`, () => {
      const value = fixture();
      const plan = { ...value.plan, dependency_reasons: reasons };
      const ledger = readyLedger(plan, value.artifacts[value.intake.artifact_path], value.intake.artifact_path);

      expect(planIsCanonical(plan, value.artifacts[value.intake.artifact_path])).toBe(false);
      for (const validate of validators) expect(() => validate(ledger)).toThrow();
    });
  }

  it('dependency reasons: covered edges -> retained and approval-bound without changing intake prerequisites', () => {
    const value = fixture();
    const artifact = value.artifacts[value.intake.artifact_path];
    const plan = { ...value.plan, dependency_reasons: [reason] };
    const ledger = readyLedger(plan, artifact, value.intake.artifact_path);

    expect(planIsCanonical(plan, artifact)).toBe(true);
    for (const validate of validators) expect(() => validate(ledger)).not.toThrow();
    expect(ledger.dependency_reasons).toEqual([reason]);
    expect(approvalBinding(value.approvals[2], artifact, plan)).not.toBe(value.approvals[2].binding_sha256);
    expect(
      approvalBinding(value.approvals[2], artifact, {
        ...plan,
        dependency_reasons: [{ ...reason, reason: 'Changed acceptance evidence.' }],
      }),
    ).not.toBe(approvalBinding(value.approvals[2], artifact, plan));
    const { sha256, ...intake } = publishAndRead(plan, artifact, 4103).intake;
    const { sha256: previous, ...original } = publishAndRead(value.plan, artifact, 4103).intake;
    expect(sha256).not.toBe(previous);
    expect(intake).toEqual(original);
    expect(intake.dependencies).toEqual([4101]);
    expect(intake).not.toHaveProperty('dependency_reasons');
  });

  for (const mutation of [
    { version: 2 },
    { created_by: 'create-lane' },
    { run_id: 'another-run' },
    { created_by: 'other' },
    { authority_scope: {} },
    { source: {} },
    { base_branch: 'bad..branch' },
    { unknown: true },
    { status: 'running' },
  ]) {
    it(`validators: malformed planning properties ${JSON.stringify(mutation)} -> remain checked`, () => {
      const value = fixture();
      const ledger = {
        ...readyLedger(value.plan, value.artifacts[value.intake.artifact_path], value.intake.artifact_path),
        ...mutation,
      };

      for (const validate of validators) expect(() => validate(ledger)).toThrow();
    });
  }

  it('dependency reasons: external prerequisites pass through intake without any work grant', () => {
    const value = fixture();
    const artifact = value.artifacts[value.intake.artifact_path];
    const empty = { ...value.plan, dependency_graph: {}, dependency_reasons: [] };
    const external = {
      ...value.plan,
      dependency_graph: { '4103': [9999] },
      dependency_reasons: [{ issue: 4103, depends_on: 9999, reason: 'Requires external prerequisite.' }],
    };

    expect(planIsCanonical(empty, artifact)).toBe(true);
    expect(planIsCanonical(external, artifact)).toBe(true);
    for (const plan of [empty, external]) {
      for (const validate of validators)
        expect(() => validate(readyLedger(plan, artifact, value.intake.artifact_path))).not.toThrow();
    }
    expect(publishAndRead(empty, artifact, 4103).intake.dependencies).toEqual([]);
    const { ledger, intake } = publishAndRead(external, artifact, 4103);
    expect(intake.dependencies).toEqual([9999]);
    expect(ledger.confirmed_issues).toEqual(value.plan.confirmed_issues);
    expect(ledger.lanes).toEqual(value.plan.lanes);
    expect(() => publishAndRead(external, artifact, 9999)).toThrow('confirmed non-release issue');
  });

  it('dependency reasons: string prerequisite -> cannot impersonate a numeric graph edge', () => {
    const value = fixture();
    const ledger = {
      ...readyLedger(value.plan, value.artifacts[value.intake.artifact_path], value.intake.artifact_path),
      dependency_graph: { '4103': ['4101'] },
      dependency_reasons: [reason],
    };

    for (const validate of validators) expect(() => validate(ledger)).toThrow();
  });

  it('validators: matching issue progress and head -> cannot grant review credit in a plan', () => {
    const value = fixture();
    const artifact = value.artifacts[value.intake.artifact_path];
    const progress = { issue_progress: { '4101': { head_sha: 'a'.repeat(40) } } };
    const ledger = { ...readyLedger(value.plan, artifact, value.intake.artifact_path), ...progress };

    expect(planIsCanonical({ ...value.plan, ...progress }, artifact)).toBe(false);
    for (const validate of validators) expect(() => validate(ledger)).toThrow();
  });

  it.each(['preflight_overlap', 'dependency_reasons'])(
    'validators: absent %s -> rejected even without edges',
    (key) => {
      const value = fixture();
      const artifact = value.artifacts[value.intake.artifact_path];
      const plan = { ...value.plan, dependency_graph: {}, dependency_reasons: [] };
      const ledger = readyLedger(plan, artifact, value.intake.artifact_path);
      delete plan[key];
      delete ledger[key];

      expect(planIsCanonical(plan, artifact)).toBe(false);
      for (const validate of validators) expect(() => validate(ledger)).toThrow();
    },
  );
});
