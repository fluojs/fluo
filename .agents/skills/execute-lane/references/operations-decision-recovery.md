# Decision loop, observations and recovery

Run commands from the repository root; resolve file links relative to this reference.

## Decision loop and recovery

1. Run `plan` (or `plan-all`) using fresh observations.
2. Execute exactly the returned action. Independent ready issues may run in
   parallel worktrees; selected review axes dispatch as one background batch.
3. Validate and record outcomes through the CLI. A child `ok: true` is
   completion telemetry, not a replacement for contract/head-bound evidence.
4. Run `plan` again until every issue is observably done or has a typed
   blocker requiring a decision.

Failed children requeue under the imported retry policy. Adaptive policies
(`retry_count_is_terminal: false`) retain attempt counts, repeated failure counts
and elapsed milliseconds as telemetry, without stopping fixable work at either
limit. Bounded policies enforce `max_same_failure_repeats` for consecutive equal
failure payloads and `max_wall_clock_minutes` from the phase's first failure.
Failure identity uses `result.error`, then `result.failed_command`, then the
result itself. `stop_on_child_contract_error` parks malformed results (no boolean
`ok`) and explicit `error: {type: "child-contract-error"}` (even with `ok: true`) as
`child-contract-error`. A success resets only that phase's attempts and telemetry.
Existing v4 files with absent or null `retry_policy` retain the legacy ceiling
of 3, including retrying malformed results. Stored null remains null; no migration
is needed. Every non-null policy retains strict validation.

`record` persists a child-contract-error policy outcome and its raw stage event
without admitting phase evidence, including for `resolve-conflict` and
`verify-local`. Ordinary stage results still require their existing head and
evidence bindings, even when a prior contract-error blocker is already present.

An exhausted attempt budget is resumable; never hide failure as success. Preserve
the same issue/branch/worktree/optional PR during fix-back. Use a fresh implementation
child for remediation, carrying canonical blockers and accepted preflight.

To explicitly resume a parked phase, use:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs clear-blocker --root . --lane <lane.json> --issue <n> --phase <blocked-phase>
```

The phase must match the current blocker's phase. This clears that blocker and
resets only that phase's attempts and retry telemetry, preserving all other
issues, facts, approvals and counters. It appends an `incident` with
`action: "clear-blocker"`, a fresh `operation_id` and the removed blocker to the
existing retrospective store, retaining every clear even after identical repeated
exhaustion. Run a fresh `plan` afterward; clearing a blocker supplies no passing
evidence or additional authority.

## Release a review grant when prior-head RED is unavailable

Only the lane lead may record this input-preparation blocker, and only when
official review evidence preparation fails because the required prior-head RED
cannot be established. In a `preflight_overlap: 1` lane, use an actual returned
`review` grant. Copy the review head and effective `policy_sha256`
(`obs.preflightPolicy.sha256`), and the positive safe-integer sequence from
`obs.facts["review-readiness"].value.sequence` on that `plan` row. The command
accepts only the following five JSON fields for this reason:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs record-review-preparation-blocker --root . --lane <lane.json> --issue <n> --value '{"reason":"prior-head-red-unavailable","fix_back_eligible":false,"head_sha":"<head>","policy_sha256":"<policy>","sequence":<sequence>}'
```

The command re-observes the checkout and GitHub under the lane lock and
requires that exact grant to still be eligible for coordinated `review`. An
OPEN PR at an older head is allowed; an already published current head is not.
The blocker, the deactivated grant, and its retired sequence are saved together.
The command allocates no sequence and consumes no retry or fix-back attempt. An exact replay on the
same live binding is a no-op; a stale request or a different blocker is an
error. Do not edit the ledger or simulate a stage result to release a slot.

Retain the failed preparation evidence and any separate unresolved product
blockers. A diagnostic mutation is not official RED, and this command supplies
neither a RED waiver nor admission to review, publication, CI or merge. Once
the preparation problem is resolved, use `clear-blocker --phase review`.
Any independent stage stop recorded while review was parked still requires
clearing its own phase. Then obtain a fresh `review` via `plan`. The old grant
stays inactive, including when the head or policy changes, and an active
overlapping sibling keeps its priority.
Run [official review preparation](../../review-head/SKILL.md) again
under the fresh binding, with the required previous-head RED, same-selection
GREEN, and all selected axes. Clearing the blocker carries no evidence forward.

For an issue whose review grant was retired this way, the lead must submit
`--review-sequence <sequence>` with new review results. Retain it from the
original authenticated `review` observation used for that wave's official
preparation, alongside its issue, head and effective policy. Never take it from
a fresh `plan` after reviews return or attach it to envelopes from an earlier
wave, even if the head and policy are unchanged. Keep the review JSON unchanged.

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs record --root . --lane <lane.json> --issue <n> --phase review --review-sequence <sequence> --result-json '<stage result JSON>'
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs set-fact --root . --lane <lane.json> --issue <n> --kind review --head <head> --review-sequence <sequence> --value '<review envelope JSON>'
```

`record` records stage completion/retries, not executable review evidence; if
using both commands, record the stage result before installing the review fact.
Sequence-protected submissions must match an active grant for the observed
head and effective policy, and the fresh coordinated decision under the write
lock must still be `review`. For example, a newly merged sibling may require
base integration even if there has been no intervening `plan`.
Missing, retired or otherwise nonmatching submissions are retrospective only
and cannot change the review decision, retries or sibling priority. Independent
dispatch or child-contract stops keep their existing handling. An `ok` from
`set-fact` alone does not prove admission. If the original observation is
unavailable or its grant is no longer current, retain the old results for the
retrospective and wait for an eligible review, then prepare and review again.
Lanes without the marker and issues whose grants have never been retired by
this blocker do not need the new option.

## Release a review grant after an original Node gate failure

When an accepted **local** requirement selects the original `pnpm test:node`
(optionally with its declared PATH), a failed execution can hold an overlap
slot before review dispatch. In a `preflight_overlap: 1` lane, the native
lead on the runner host/account may park only that issue. Supply the observed
`review` grant above, `obs.preflight.sha256` (not the effective policy digest),
the exact Git tree and the [original run ID](verification-run.md). Include
`--ownership-file <grants>` when issue ownership is required.

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs record-review-preparation-blocker --root . --lane <lane.json> --issue <n> --value '{"reason":"original-node-gate-failed","fix_back_eligible":false,"head_sha":"<head>","policy_sha256":"<policy>","sequence":<sequence>,"tree_sha":"<tree>","contract_sha256":"<contract>","run_id":"<id>"}'
```

The grant must still be active and selected, with a clean, unpublished
implementation head and no competing recovery, retry or isolated authority.
The CLI rediscovers the **latest** execution for that physical checkout,
head and contract and verifies the released command close, receipt, logs
and tree. A stale ID, pending run, observer timeout, cancellation, unknown
outcome or success cannot retire a grant. Do not use the prior-head RED
reason for this failure. Re-plan to grant eligible siblings; no review,
fix-back, publication or merge authority is granted by parking.

Preserve the failure and investigate under the [original concurrency
rules](operations-focused-verification.md#ci-node-concurrency-before-review).
After separately authorized remediation, run the original suite again on
the clean current head under the same contract. `clear-blocker --phase review`
requires the lead and a newer verified PASS on the same head or a descendant,
not a changed head alone, a split run or an unrelated passing commit.
The retired sequence retains its `cause`; the clear incident includes the
failure and remediation receipt identities. Obtain a new grant, repeat
official evidence preparation and review, and submit its `--review-sequence`
as above. The runner close is not itself a passing review receipt.

## Required GitHub observations and CI watches

Required PR, issue and dependency GitHub observations fail closed.
`plan` and `plan-all` return the `observation-failed` action with
`failures: [{source, subject, code}]`, where source is `pr`, `issue` or
`dependency`, and code is `command-failed` or `invalid-response`. An added
member whose root origin no longer matches reports `repository` with code
`origin-mismatch`. `watch`
uses the same decisions and emits the matching action transition.
The explicit `gh pr view` no-pull-request outcome remains a successful absence;
authentication, network and other errors cannot become absence or changed issue
content. Failed observations authorize no stage action, including preflight,
implementation or PR creation. Restore observation access and plan again;
watch reports the transition and continues observing rather than settling it
as a policy blocker.

Dependencies release from fresh GitHub issue-closed observations, not task
completion. Use the CLI `watch` through a monitor to receive transitions and
stall notices. OPEN PR CI passes only when the rollup satisfies its success
conditions and the latest exact-PR-head run of `.github/workflows/ci.yml` is
`completed/success`. Select by workflow path and latest run id, not the display
name or check count. A successful current rerun attempt also satisfies this run
condition; earlier failed attempts remain supplementary retrospective history.
Unavailable, malformed or incomplete Actions observations, a missing canonical
run, and unfinished runs leave the PR waiting unless independent failures
already block the PR. A label change can cancel an earlier pull request run
on the same branch and SHA. Keep that run in the retrospective. Only after
the latest canonical run succeeds may its successful check replace an
older `FAILURE` or `CANCELLED` from a cancelled run. The workflow ID and
path, exact head, branch, both run attempts and job URLs must match the
Actions evidence, with one same-name replacement. Unknown origins,
other workflows, missing jobs and standalone failing statuses still block.
Never manually filter the rollup, clear a failure or approve a different head.

`watch` compares work targets as well as actions. For example, `review ->
review reason=work-target-changed` can mean a new local head or policy;
`wait-ci -> wait-ci` can mean a new remote head or canonical run attempt.
On a wake or restart, re-plan from current state, check the matching live
assignment and retained evidence, and subscribe only to outstanding work.
Do not dispatch twice because a watcher restarted. An unrelated sibling
keeps its own stall count. `previousObservedMs` measures the prior target's
observation interval; `observedMs` on a stall measures the current one.
Both use one watcher's monotonic clock, include observation latency and
reset on restart. Neither is a task duration, timeout verdict or retry grant.

For `wait-ci` subscribe once to `gh pr checks --watch`. It can finish between
registration of the initial checks and the remaining jobs, so its exit alone
does not prove CI success. Also observe completion of the current canonical run
through a monitor around `gh run watch <run-id> --exit-status`; when it completes,
run a fresh `plan` to apply both conditions and the existing mergeability and
approval gates.
Disable the GitHub pager in monitor commands (`GH_PAGER=cat`) so an earlier
identity query cannot block the watch inside the terminal pager.
Do not poll from the coordinator or create a child merely to wait.
