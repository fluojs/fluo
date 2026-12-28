import { describe, expect, it } from 'vitest';

import { runInvalidValidator, runMutatedReadyLedger, runValidatorPath } from './verify-lane-ledger.test-support';

describe('planning ledger identity', () => {
  it('rejects ledgers that do not grant PR merge authority', () => {
    expect(runInvalidValidator('invalid-pr-merge-false.json')).toContain('authority_scope.pr_merge');
  });

  it.each(['other-command', 'create-lane'])('rejects creator %s', (creator) => {
    expect(runMutatedReadyLedger((ledger) => (ledger.created_by = creator))).toContain('created_by');
  });

  it.each([
    '',
    '-danger',
    'feature bad',
    'feature\nbad',
    'feature;rm',
    'feature..bad',
    'feature@{bad',
    '/feature',
    'feature/',
    'feature//bad',
    '.feature',
    'feature.',
    'feature.lock',
    'safe/.lock',
    'HEAD',
    'refs/heads/main',
  ])('rejects unsafe base branch %s', (baseBranch) => {
    expect(
      runMutatedReadyLedger((ledger) => {
        ledger.base_branch = baseBranch;
      }),
    ).toMatch(/branch/iu);
  });

  it.each(['main', 'release/2026-08'])('accepts safe base branch %s', (baseBranch) => {
    const output = runMutatedReadyLedger((ledger) => {
      ledger.base_branch = baseBranch;
    }, runValidatorPath);

    expect(output).toContain('Lane ledger check passed for 1 file(s).');
  });

  it.each(['', '../lane', 'nested/lane', '.hidden', 'lane.lock', 'lane.'])('rejects unsafe identity %s', (identity) => {
    const error = runMutatedReadyLedger((ledger) => {
      ledger.run_id = identity;
      ledger.lane_id = identity;
    });

    expect(error).toContain('run_id');
  });

  it('rejects mismatched run and lane identity', () => {
    expect(runMutatedReadyLedger((ledger) => (ledger.lane_id = 'other-lane'))).toContain('lane_id');
  });
});
