import { describe, expect, it } from 'vitest';

import type { LaneLedgerFixture } from './verify-lane-ledger.test-support';
import {
  runInvalidValidator,
  runMutatedReadyLedger,
  runValidator,
  runValidatorPath,
} from './verify-lane-ledger.test-support';

describe('planning ledger merge authority', () => {
  it('accepts create-ledger plans with PR merge authority and squash merge method', () => {
    expect(runValidator('valid-ready.json')).toContain('Lane ledger check passed for 1 file(s).');
  });

  it.each(['invalid-merge-method.json', 'invalid-missing-merge-method.json'])('rejects %s', (name) => {
    expect(runInvalidValidator(name)).toContain('pr_merge_method');
  });

  it.each([
    ['issue_creation', true],
    ['pr_creation', false],
    ['pr_merge', false],
    ['publish_via_github_actions', true],
    ['cleanup_command_worktrees', false],
    ['cleanup_command_worktrees', 'true'],
    ['root_main_sync_ff_only', 'true'],
    ['issue_selection', false],
  ] as const)('rejects authority_scope.%s set to %j', (key, value) => {
    expect(runMutatedReadyLedger((ledger) => (ledger.authority_scope[key] = value))).toContain(key);
  });

  it.each([
    'issue_creation',
    'pr_creation',
    'pr_merge',
    'publish_via_github_actions',
    'cleanup_command_worktrees',
    'root_main_sync_ff_only',
  ])('rejects missing authority_scope.%s', (key) => {
    expect(runMutatedReadyLedger((ledger) => Reflect.deleteProperty(ledger.authority_scope, key))).toContain(key);
  });

  it('accepts explicitly disabled root sync', () => {
    const output = runMutatedReadyLedger(
      (ledger) => (ledger.authority_scope.root_main_sync_ff_only = false),
      runValidatorPath,
    );

    expect(output).toContain('Lane ledger check passed for 1 file(s).');
  });
});

function setBoundedPolicy(ledger: LaneLedgerFixture, policy: string, terminal: boolean): void {
  ledger.merge_policy = policy;
  Object.assign(ledger.retry_policy, {
    max_same_failure_repeats: 3,
    max_wall_clock_minutes: 180,
    retry_count_is_terminal: terminal,
  });
}

describe('planning ledger retry limits', () => {
  it.each([
    'retry_count_is_terminal',
    'max_same_failure_repeats',
    'max_wall_clock_minutes',
    'stop_on_child_contract_error',
  ])('rejects missing retry_policy.%s', (key) => {
    expect(runMutatedReadyLedger((ledger) => Reflect.deleteProperty(ledger.retry_policy, key))).toContain(
      'retry_policy',
    );
  });

  it.each([
    ['unbounded', true],
    ['retry_count_is_terminal', 'true'],
    ['retry_count_is_terminal', true],
    ['stop_on_child_contract_error', 'true'],
    ['stop_on_child_contract_error', false],
    ['max_wall_clock_minutes', 180],
    ['max_same_failure_repeats', 3],
  ] as const)('rejects adaptive retry_policy.%s set to %j', (key, value) => {
    expect(runMutatedReadyLedger((ledger) => (ledger.retry_policy[key] = value))).toContain('retry_policy');
  });

  it.each([
    ['max_same_failure_repeats', 0],
    ['max_same_failure_repeats', Number.MAX_SAFE_INTEGER + 1],
    ['max_wall_clock_minutes', 0],
    ['max_wall_clock_minutes', Number.MAX_SAFE_INTEGER + 1],
  ] as const)('rejects unsafe bounded retry_policy.%s set to %s', (key, value) => {
    const error = runMutatedReadyLedger((ledger) => {
      setBoundedPolicy(ledger, 'supervisor-auto', true);
      ledger.retry_policy[key] = value;
    });

    expect(error).toContain('retry_policy');
  });

  it.each([
    ['developer-final', true],
    ['supervisor-auto', true],
    ['supervisor-with-human-escalation', true],
    ['supervisor-full-auto', false],
  ] as const)('requires bounded %s terminal count to be %s', (policy, terminal) => {
    const output = runMutatedReadyLedger((ledger) => setBoundedPolicy(ledger, policy, terminal), runValidatorPath);
    const error = runMutatedReadyLedger((ledger) => setBoundedPolicy(ledger, policy, !terminal));

    expect(output).toContain('Lane ledger check passed for 1 file(s).');
    expect(error).toContain('retry_count_is_terminal');
  });
});

describe('planning ledger exceptional release authority', () => {
  it('accepts a unique confirmed handoff in a dedicated lane with approval', () => {
    const output = runMutatedReadyLedger((ledger) => {
      ledger.release_handoffs = [1];
      ledger.lane_plan_approval_sha256 = 'a'.repeat(64);
    }, runValidatorPath);

    expect(output).toContain('Lane ledger check passed for 1 file(s).');
  });

  it.each([{ issues: [0] }, { issues: [1, 1] }, { issues: [2] }])('rejects invalid handoffs $issues', ({ issues }) => {
    const error = runMutatedReadyLedger((ledger) => {
      ledger.release_handoffs = issues;
      ledger.lane_plan_approval_sha256 = 'a'.repeat(64);
    });

    expect(error).toContain('release_handoffs');
  });

  it('rejects handoffs in shared lanes', () => {
    const error = runMutatedReadyLedger((ledger) => {
      ledger.release_handoffs = [1];
      ledger.lane_plan_approval_sha256 = 'a'.repeat(64);
      ledger.confirmed_issues.push(2);
      ledger.lanes[0].queue.push(2);
    });

    expect(error).toContain('dedicated single-issue lane');
  });

  it.each([undefined, 'A'.repeat(64), 'a'.repeat(63)])('rejects handoff with invalid binding %s', (binding) => {
    const error = runMutatedReadyLedger((ledger) => {
      ledger.release_handoffs = [1];
      ledger.lane_plan_approval_sha256 = binding;
    });

    expect(error).toContain('lane_plan_approval_sha256');
  });

  it('rejects an exceptional binding without a release handoff', () => {
    const error = runMutatedReadyLedger((ledger) => (ledger.lane_plan_approval_sha256 = 'a'.repeat(64)));

    expect(error).toContain('lane_plan_approval_sha256');
  });
});
