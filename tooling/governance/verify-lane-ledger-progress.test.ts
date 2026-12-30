import { describe, expect, it } from 'vitest';

import { runMutatedReadyLedger } from './verify-lane-ledger.test-support';

describe('planning ledger cannot import issue progress', () => {
  it.each(['queued', 'running', 'in_review', 'merged', 'done', 'blocked-terminal', 'blocked-maintainer-decision'])(
    'rejects %s progress even with passing review, merge and cleanup evidence',
    (status) => {
      const progress = {
        status,
        branch: 'issue-1',
        worktree: '.worktrees/issue-1',
        pr: 501,
        verification: 'focused tests passed',
        retry_count: 0,
        review_verdict: 'merge',
        checks: 'PASS',
        reviewers: { contract: 'PASS', code: 'PASS', verification: 'PASS' },
        reviewed_head: 'a'.repeat(40),
        commits: ['aaaaaaa'],
        merge_commit: 'b'.repeat(40),
        issue_state: 'CLOSED',
        cleanup: { status: 'done', worktree_removed: true, local_branch_deleted: true, remote_branch_deleted: true },
        blockers: [
          { reviewer: 'code', signature: 'error', evidence: 'fixed', fix_back_eligible: true, status: 'remediated' },
        ],
      };

      const error = runMutatedReadyLedger((ledger) => (ledger.issue_progress = { '1': progress }));

      expect(error).toContain('unknown key issue_progress');
    },
  );

  it('rejects even an empty progress map', () => {
    expect(runMutatedReadyLedger((ledger) => (ledger.issue_progress = {}))).toContain('unknown key issue_progress');
  });
});
