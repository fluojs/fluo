# Retrospective evidence capture

## Projected assertion incidents

At first observation of a projected assertion regression, and no later than
before assigning its fix-back, the lead follows the
[workflow input preparation rules](../../execute-lane/references/operations.md#workflow-input-preparation).
Preserve the original observed HEAD/tree, blocker/source, complete test-only
and necessary fixture patch bytes, runner, named selection, command/argv, first
assertion source file/positive line, actual exit/signal and full raw streams.
Keep the actual evidence files in lead-owned durable storage outside disposable
issue/reproduction/review worktrees and cleanup-targeted temporary paths; link
them to the existing incident's lane/issue/head and event/source references.
An event referencing a deleted file does not preserve its evidence.

Retain each subsequent reproduction as a separate observation with its own
source, HEAD, outcome and full streams, linked to the original incident.
Preserve diagnostic mutations and projection passes as such, never as
historical assertion RED. Before authorized cleanup, reopen the retained
files and references and verify the original and subsequent observations
remain linked and readable. Missing required original evidence blocks projected
fix-back preparation; retrospective records do not certify future GREEN,
retroactively recover #4258's missing RED, authorize cleanup or replace
canonical review admission. Later review and CI success never erase the
original failure or establish remediation of an unresolved blocker.

## Interpretation limits

- `recordedAt` and `accepted_at` are observation/acceptance times, not
  implementation start/end. `totalElapsedMs` remains `null` unless a separate
  measured lifecycle contract is introduced; never sum parallel CI, review,
  provisioning and soak timings into total work time.
- CI elapsed duration uses run/job timestamps only. Observation time cannot
  supply a missing execution start or completion time.
- Attempt counters reset and observations deduplicate. Describe distinct
  recorded outcomes, not a complete execution-count history.
- `externalOverlapObservations` retains per-event issue, match counts,
  status/unknowns and `eventId`. Repeated polling is repeated observation,
  not a sum of unique conflicts. Missing external fields in older events are
  linked in `externalOverlapUnknowns` and mean unknown, never zero overlaps.
- `conflictResolutions[].observedConflictResolutions` counts only successful
  recorded `resolve-conflict` results, deduplicated per issue by the actual
  resulting `result.head_sha`, with supporting heads and `eventIds`. Failed
  stages, pending-action observations and attempt counters are excluded.
  This observed success count is separate from measured integration executions;
  `history: unknown` leaves uncollected older resolutions unknown.
- Reviewer BLOCK is a claim. Verify its cited checkout/symbol and lead
  adjudication before calling it an implementation defect. Missing tools/input,
  false blockers and genuine regressions are different bottlenecks.
- CI job names and failing steps are facts. Test-level root causes require
  actual logs or reproductions; cancelled peers and timed-out watchers are not
  test failures.
- API gaps, pre-recorder history and absent receipts remain explicit unknowns.
  No history or any recorded collection gap requires a partial report.
- Preserve numeric FAIL/INCONCLUSIVE, interrupted runs, waivers and approved
  deferrals. Recommendations never silently upgrade a quality verdict.
