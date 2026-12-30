import { describe, expect, it } from 'vitest';

import { runMutatedReadyLedger } from './verify-lane-ledger.test-support';

describe('planning ledger excludes execution state', () => {
  it.each([
    'running',
    'done',
    'blocked-terminal',
    'needs-human-check-terminal',
    'blocked-budget-exhausted',
    'blocked-maintainer-decision',
    'blocked-child-contract-error',
    'blocked-ledger-conflict',
    'release-handoff',
    'mystery',
  ])('rejects root status %s', (status) => {
    expect(runMutatedReadyLedger((ledger) => (ledger.status = status))).toContain('ledger.status');
  });

  it.each([
    ['version', 1],
    ['version', 2],
    ['version', 3],
    ['created_at', '2026-08-01T00:00:00Z'],
    ['execution', { status: 'not-started', last_command: null, last_updated: null }],
    ['completed_issues', []],
    ['completed_issues', [1]],
    ['suggested_but_excluded', []],
    ['backlog_candidates', []],
    ['root_main_sync', { status: 'not-started', sha: null }],
    ['root_main_sync', { status: 'done', sha: 'a'.repeat(40) }],
    ['unexpected', true],
  ] as const)('rejects root field %s with %j', (key, value) => {
    expect(runMutatedReadyLedger((ledger) => (ledger[key] = value))).toContain(`unknown key ${key}`);
  });

  it.each([
    ['current_issue', null],
    ['current_issue', 1],
    ['status', 'queued'],
    ['status', 'done'],
    ['branch', null],
    ['branch', 'issue-1'],
    ['worktree', null],
    ['worktree', '.worktrees/issue-1'],
    ['pr', null],
    ['pr', 501],
    ['pr', 'https://github.com/fluojs/fluo/pull/501'],
    ['retry_count', 0],
    ['retry_count', -1],
    ['current_blocker', { signature: 'error', evidence: 'blocked' }],
    ['review', null],
    ['merge', null],
    ['cleanup', null],
    ['unexpected', true],
  ] as const)('rejects lane field %s with %j', (key, value) => {
    const error = runMutatedReadyLedger((ledger) => Object.assign(ledger.lanes[0], { [key]: value }));

    expect(error).toContain(`lanes[0] has unknown key ${key}`);
  });
});
