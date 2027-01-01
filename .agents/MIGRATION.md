# Start with the issue

1. Confirm that all previous workers and commands have stopped. Keep existing
   files, branches, worktrees and evidence intact. Do not import a previous
   execution, convert a ledger or copy approvals into a new plan.
2. [Create a ledger](skills/create-ledger/SKILL.md) from the current search
   result, issue numbers or a verbal selection. The source digest binds the
   repository as well as the selection. The ledger binds grants, not progress.
   Use a fresh ID. Do not reuse a prior format.
3. [Check the issue](skills/issue-preflight/SKILL.md) against the code. Resolve
   any gap in that same issue. Use the published title and body directly.
4. [Assign one writer](skills/execute-lane/SKILL.md) and verify the resulting
   HEAD. Require new checks and independent reviews for every attempt.

An interruption does not revoke a failure or confirm a remote write. Check
[ownership and the first push boundary](skills/execute-lane/references/ownership.md)
before starting again. Reconcile any possible external effect against Git
and GitHub. Keep the existing ownership database, including historical
approvals. Pending failures still need fresh evidence regardless of count.
Never guess at a missing result or backfill a review input digest.
