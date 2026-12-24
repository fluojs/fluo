---
name: execute-lane
description: Canonical Fluo lane execution with focused local checks, selective exact-head reviews, explicit local reproduction, and full GitHub CI. No DAG or session-bound execution identity.
---

# Execute lane

The lead owns the v4 decision loop, shared state, retries and remote writes.
Stage skills perform one assigned action. Git and GitHub supply current state;
the lane retains intent, accepted contracts and head-bound evidence.

## Files and intake

Work from the trusted repository root. Read [intake](references/operations-intake.md)
before initialization, resume or any locked atomic write. Start
[retrospective capture](references/retrospective.md) on entry.
Use the installed [dev-env integration](references/environment.md) directly
from an ordinary OmO session. Never nest `dev start`.

```sh
cli=.agents/skills/execute-lane/scripts/lane-v4-cli.mjs
# New approved v2 input only (omit --bounded-recovery for a historical policy):
node "$cli" init --from-lane-v2 .omo/ledgers/<lane-id>.json --bounded-recovery --dev-env
# Existing v4 state only:
node "$cli" resume --root . --lane <lane.json> --dev-env
node "$cli" plan --root . --lane <lane.json> --issue <n> --guide
```

Never reset or re-import existing state. Keep `.omo/lanes/<lane-id>.json`
or historical `.omo/lanes-v4/<lane-id>.json` in place. Preserve original
ledger bytes, retry policy and authority. If clones compete, consult
[inventory](references/lane-status.md) and [ownership](references/issue-ownership.md)
before dispatch. Missing ownership is not permission to proceed.
Follow [continuation](references/continuation.md) for checkpoints, pause,
scope reassessment and prerequisite insertion. `add-issue` requires explicit
membership approval and an open issue, and grants no merge or cleanup.
Use `obs.repository` and `obs.issueData` for added issues; never use a
different default repository. Do not create issues without explicit approval.

## Canonical order

```text
preflight -> implement + focused checks -> selected CI Node check -> review
  -> optional requested reproduction -> create-pr/push -> remote CI
  -> merge approval + mergeability -> merge -> cleanup -> done -> retrospective
```

For approved remote branch deletion, use [guarded cleanup](references/operations-intake.md#guarded-remote-cleanup) before removing the local branch.

## Stage ownership

Read the stage before acting and the applicable references in `guide`.
Paths in `guide.references` are repository-relative. Its environment plan
is a requirement list, not a PASS. For `recovery-probe`, follow the
[host diagnostic](references/environment.md#pending-recovery) instead of
`--prepare`. Conditional procedures still apply.

| Decision | Owner and required input |
| --- | --- |
| preflight | [issue-preflight](../issue-preflight/SKILL.md): fix scope, checks, evidence and review policy |
| implement, fix-back | [issue-implement](../issue-implement/SKILL.md): one assigned checkout and accepted contract |
| review | [review-head](../review-head/SKILL.md): current authored diff and selected evidence |
| Explicit full local reproduction | [verify-local](../verify-local/SKILL.md): only on request after current review PASS |
| create-pr, push | [sync-pr](../sync-pr/SKILL.md): re-plan immediately before writing |

### Registered dispatch and admission

Before every new wave, use the [shared dispatch budget](references/dispatch-budget.md)
at the trusted root. Reserve `guide.capacity` groups atomically across leads,
run all admitted groups in parallel, and defer whole groups that do not fit.
Apply the same protocol to recovery workers and the shared Node slot before
any original Node run, including recovery verification. Retain reservations
through actual completion, not an observer timeout. This scheduling step
cannot override a gate, change an axis, or authorize a retry.

Use the returned `dispatch.subagent_type` in a [minimal background wave](references/operations-stage-preparation.md#minimal-background-wave):
`run_in_background: true`, `isolated: false`, no `apply` or `merge` keys.
Dispatch independent ready issues and selected review axes in parallel waves.
Keep the actual assigned agent on each success and each review envelope.
Missing routes or input failures are `input-preparation`, `fix_back_eligible:false`;
never substitute a category worker or issue a product fix-back for them.

## Preflight and review policy

Preflight is mandatory even on resume. Reassess changed intent, invalid
base or expanded scope. The pinned base must remain an ancestor of the
issue head and origin/base. Unrelated main movement alone invalidates nothing.
Reconcile merge-base-to-head changes yourself. Minimum axes: explanatory docs
only = contract; tests/fixtures only = code and verification; runtime, API,
mixed, governance, executable instructions or uncertainty = all three.
Never shrink approved axes. Only CLI-authenticated explanatory retention
may carry prior code/verification PASS. Never carry local or remote CI.

### Workflow input preparation

Follow [stage preparation](references/operations-stage-preparation.md).
Finalize authenticated preflight separately. Once the assigned worktree
exists, before dispatch run `node "$cli" environment --root . --lane
<lane.json> --issue <n> --prepare`. Only the lead runs environment setup.
Re-plan after preparation. `implement-inspect` does not authorize dispatch.
For Linux follow [managed execution](references/operations-managed-execution.md).
Register live before any worker commands. New Linux managed bindings use managed auto.
For new non-isolated auto workers use `managed-bind --serve --dev-env` from
the actual lead, one receiver per worker. Release only on `ready` in the same epoch.
Seal before admission. Never change old transport or fall back to raw execution.
Always run `workflow-preparation.mjs implement-result` with the unchanged
assignment and Result or null. Only `accepted` can enter the success writer.
Preserve incomplete work and watch actual closure. No fabricated Result,
automatic commit, replacement of live commands or retroactive enrollment.
For corrections preserve original RED before dispatch and follow
[fix-back evidence](references/operations-fix-back-evidence.md).
Reviewers receive the exact checkout, identical prepared bytes and full
required evidence. Reassign only incomplete transfers; never admit partial waves.
For new large transfers, [prepare the bound prompt for each process reviewer](../review-head/references/review-transfer.md#new-process-reviewers-issue-a-challenge-before-dispatch)
before dispatch (`review-binding-cli.mjs prepare`), preserve the generated
block verbatim and bind the actual task ID. Missing runtime metadata is a preparation
failure: stop the affected dispatch, not a reason to search for session files
or rerun successful axes.

## Decision loop and recovery

1. Re-observe with `plan --guide` or `plan-all --guide`. Run only the selected action.
2. Preserve raw returns and incidents; record validated outcomes through the CLI.
3. Re-plan after each write. A failed required observation authorizes no action.
   Subscribe to `watch` and CI completion. Re-plan on same-stage target
   changes too. A wake is not a dispatch: reconcile live assignments and
   retained evidence first. Never poll or spawn waiting children.
4. Continue until done or a typed blocker requires a decision. Respect pauses
   and dependencies. Keep eligible siblings moving; never infer closure.

Before retries or releases read [decision recovery](references/operations-decision-recovery.md).
Reserve due retries under [retry budget](references/retry-budget.md).
Use [implementation recovery](references/operations-implementation-recovery.md)
for native return capture and verified handoffs. If a settled worker lost its
Result after committing an in-scope candidate, check eligibility for
`recovery --action adopt --verification-only` before assigning more implementation.
Keep [independent verification](references/verification-concurrency.md) on the
original issue; a busy verifier does not block unrelated issue writes.
[Independent attempts](references/independent-attempt.md)
and previous-boot isolated restarts require separate explicit approval.

## Integration coordination

Follow [integration](references/integration.md) for overlap, grants,
conflicts, generated inputs and sibling merges. Each new implementation,
fix-back or integration head repeats required focused checks and review.

## Local and remote gates

Apply [release governance](../../../docs/contracts/release-governance.md#production-input-declarations)
and Changesets before review. Follow [focused verification](references/operations-focused-verification.md)
and [host runner](references/verification-run.md) for selected `pnpm test:node`:
preserve the complete file set and default concurrency. A watcher timeout
is not a verdict. Apply [known baselines](references/known-baseline.md)
only with authenticated evidence. Applicable failures still block publication.

### Optional full-local-CI omission audit

`pnpm verify:local` is never automatic. Omission is not PASS and needs no
waiver. Use [omission audit](references/local-ci-waiver.md) only when instructed.
Before merge require current checks, selected independent review PASS,
green exact-head GitHub CI, `MERGEABLE` and merge authority. Wait on UNKNOWN.
After observed merge clean only authorized worktrees/branches. For added
issues obtain separate approval for `approve-merge` and `approve-cleanup`.
Retain reviewer sessions through completion. Never publish packages locally.

## Retrospective capture and lane completion

Run `plan-all --with-retro`. Every issue must be done and the aggregate
[retrospective](../retrospective-lane/SKILL.md) recorded before final handoff.

## Verification

```text
node --test .agents/skills/execute-lane/scripts/*.test.mjs
```
