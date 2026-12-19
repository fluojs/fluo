# Verification evidence checklist

- Do not omit manifest-required checks because a review axis was skipped.
- Build before typechecks; emitted workspace declarations resolve from dist.
  Honor the plan's clean-dist step so warm output cannot hide ordering defects.
- Include any additional acceptance-specific checks required by preflight,
  retaining their evidence separately from the canonical receipt.
- Exercise changed CLI/API/library/UI behavior through its real surface.
- A pre-existing-failure claim requires the same command on clean `main`.
- Capture individual command exit codes; do not pipe a verification command
  through `tail` or `grep` and treat that pipeline's status as success.
- Use event-driven tests, not fixed sleeps. A failing check is not evidence
  of a pass; retain red/green and any baseline evidence accurately.
- If two clean runs are required by the contract, they must be consecutive.
  Re-run a failing package alone to distinguish contention from regression.
- After conflict resolution, check that both sides' retained functions remain
  registered and invoked, account for merged test counts, and scan tracked
  files for conflict markers after each rebase continuation.
