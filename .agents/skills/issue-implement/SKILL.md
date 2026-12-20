---
name: issue-implement
description: Local-only implementation stage under execute-lane. Implements one preflight-bound issue or remediates review/CI blockers in the same worktree, runs focused checks, and returns a new local commit without remote mutation.
---

# Issue implement

One worker edits, runs focused checks and commits locally for one accepted
preflight contract in one assigned worktree. This is a stage, not a standalone
orchestrator: `preflight -> implement + focused checks -> selected review ->
sync-pr`. Every fix-back head goes to selected re-review before publication;
GitHub CI remains the final verification gate.

## Bind the worker

Use prepared `dispatch` with `subagent_type: "fluo-issue-implementer"` and
`run_in_background: true` in both modes. The registered worker reads
[its role reference](references/implementer.md) from the assigned worktree
subject to the managed and recovery wait rules. Missing registration or
unavailable routing is `input-preparation`, `fix_back_eligible: false`, not
a category substitution or an implementation defect.

Use the exact version 1 Input, Identity and Result in
[workflow.md](references/workflow.md), with validators in `scripts/contracts.mjs`.
Both modes bind the lane, issue, base branch, assigned `issue-<number>` branch
(retaining any existing suffix), `.worktrees/<branch>`, starting head and
`preflight_sha256`. Preserve any existing PR number/URL/head branch; the lead
observes remote PR identity and no PR is created here.

- `implement`: no blockers and `fix_back_attempt: null`.
- `fix-back`: unresolved eligible canonical blockers and a positive safe
  integer `fix_back_attempt`. Review and CI use the same mode. Only supplied
  blockers and required companions are in scope; the lane owns retry policy.

## Lead prepares the assignment

After the canonical worktree exists and before dispatch, use the **accepted**
`validation_requirements` to select any needed environment setup in it:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs environment --root . --lane <file> --issue N --prepare
```

Setup is lead-only. Preserve `lead_argv` for subsequent preparation and
pass `worker_argv` to the macOS implementer. Managed Linux workers never run
the dev CLI themselves. An
environment success is setup, not evidence for any focused check, review
requirement or CI check; run the accepted commands and retain their own
receipts. Do not infer prerequisites or PASS for legacy contracts without
requirements. CI-only entries remain remote checks.

For fresh dispatch in either mode the lead prepends `lead_argv` to
`node <absolute-workflow-preparation.mjs> implement <absolute-input.json>`
with the original Input and accepted contract. Use `--dev-env` on non-isolated
`managed-bind`, `managed-run` and recovery actions listed in the
[environment protocol](../execute-lane/references/environment.md).
Use its `implement-input`, prerequisite observation and execution profile;
see [exact preparation and admission wrappers](references/workflow.md).
It statically authenticates contract and checkout and checks prerequisites
without running install/build or tests. Fix missing input or environment
before dispatch; return any scope/contract conflict to preflight.
`implement-inspect` remains read-only and does not enroll a fresh Linux task.

## Worker executes locally

1. For fresh non-isolated Linux auto assignments, the lead starts
   [one receiver per worker](../execute-lane/references/operations-managed-execution.md#per-worker-receiver)
   with `managed-bind --serve --dev-env` and releases only after `ready`.
   For fresh managed Linux execution, require the marker and wait for the
   lead-issued binding before worktree commands. Use only the prepared
   transport; never fall back to raw shell. Follow the
   [managed request protocol](../execute-lane/references/operations.md#prospective-managed-execution-linux).
   Historical unregistered assignments and supported non-managed host profiles
   retain legacy observation.
2. Validate exact input and observed worktree, branch and starting HEAD before
   edits. Preserve the contract digest, scope and selected axes. Report drift
   rather than changing identities, acceptance or review policy.
3. Trace the governing contracts, implementation, callers and tests. For a
   behavior change capture a focused assertion-level RED, fix the root cause
   and confirm GREEN. Keep command evidence and run in-scope diagnostics and
   required doc/release companions; never weaken tests to pass.
4. Respect [shared output ordering](../execute-lane/references/operations.md#focused-checks-with-shared-outputs):
   conflicting writers and readers finish in order; unrelated work need not
   serialize. Keep evidence for failures and any ordered rerun separately.
5. Inspect scoped changes, stage only intended files and append a new local
   commit without `Co-Authored-By`. No push, issue or PR mutation, merge
   (except the explicitly authorized [local repair integration](references/worker-recovery.md#upstream-test-repair)),
   cleanup, publication, history rewrite or self-review.

For test-only fix-back or an existing tooling Vitest blocker, give the lead
the assertion location and original evidence; do not manufacture a RED,
capture a lead proof, or claim that a focused pass settles independent
admission. See [fix-back evidence exceptions](references/fix-back-evidence.md).
For an explicit resume, adoption or corrected-contract recovery, use
[worker recovery](references/worker-recovery.md), not the ordinary starting-head
path. Only an authorized committed candidate can be verified without a new commit.

## Return exact local evidence

Return the unchanged `assertIssueImplementResult` shape with bound identity
and digest, a new `head_sha` equal to `commit_sha`, `previous_head_sha` equal
to `starting_head_sha`, nonempty changed paths and all required focused
passes. Reconcile every input blocker exactly once and no remaining blockers.
Keep logs and changeset or policy-based no-release rationale outside Result.
If completion fails, report evidence, not a partial-success object.

Immediately on either mode's return the lead runs `implement-result` even on
malformed or absent output (`result:null` when absent). Retain unsuccessful raw
returns via `lane-v4-cli.mjs retro-record --kind implementer`; preserve
available task/head, failed commands and raw logs without inventing data.
Only accepted admission permits the separate successful `record` wrapper
with `agent: "fluo-issue-implementer"`, outside Result, and then review
preparation. See [workflow.md](references/workflow.md#3-validate-local-completion)
for exact evidence, incomplete-run handling and recovery. Admission does not
independently run or certify focused checks.

Stop at local completion. Applicable lead checks before review, including
the original concurrent Node suite when selected, are separate. Full
canonical `verify-local` runs after review only for explicitly requested
reproduction or diagnosis. CI/configuration, manifest and lockfile paths do
not automatically require its run, receipt or waiver. Report omitted full
local CI as not run, never PASS. `sync-pr` owns push and PR creation/updates.

User-facing reports are Korean-first; technical identifiers and raw logs
remain unchanged.
