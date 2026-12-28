# Workflow v6 migration

The session is disposable. The issue persists. Preserve what Git and GitHub
have actually recorded.

1. Stop old dispatchers. Confirm that workers **and commands** are no longer
   writing. Do not clear locks, overwrite checkouts or delete activity records.
2. Keep the [published planning ledger](skills/create-ledger/SKILL.md), source
   and approvals. Read them in place; never import execution state. Legacy
   `.omo/lanes/` and `.omo/lanes-v4/` files are historical evidence, not a
   way to claim a new session. Resolve outstanding ownership before cutover.
3. Read the issue as written. Fix genuine gaps there with approval; do not
   transcribe it into a separate contract. Follow [execute-lane](skills/execute-lane/SKILL.md).
4. For an interrupted issue, use the [first push boundary](skills/execute-lane/references/ownership.md).
   Preserve local work without adopting it. Reconcile any possible external
   write first. Never issue a replacement PR to repair a lost response.

## What changed

| Former responsibility | Now |
| --- | --- |
| Decision loop, checkpoints and worker transport | OMO tasks and explicit lead decisions; no worker replay or persisted execution cursor |
| Preflight contract generation and proof transfer | Issue text, direct evidence and fresh independent review on the actual commit |
| Candidate adoption and cross-head review retention | Fresh checks and review, even for prior local commits |
| Scheduling and failure recovery | Lead coordination, exclusive ownership, bounded failures and retrospective observations |
| Observed PR, CI and merge state | Git and GitHub read before each write and confirmed after it |

Keep historical schema and receipt readers for prior data and independent
verification. They do not authorize action. No fallback to the read-only
OpenCode archive. Rolling back tools never rolls back a user's work.
