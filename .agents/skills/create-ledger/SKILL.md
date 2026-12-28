---
name: create-ledger
description: Native OMO lane planning invoked with leading $create-ledger. Accepts a canonical search artifact, bulk issue numbers, or a verbal issue-collection request; optionally recommends related issues with --recommend-issues or -ri and atomically creates one source-bound planning ledger.
---

# Create ledger

Use this native OMO planner only inside Fluo. Read the
[workflow and wire contract](references/workflow.md) and use the shared JSON
contracts in `.agents/workflow-contracts`.

## Boundary

Accept exactly one of these intake forms:

```text
$create-ledger .omo/search-issue/artifacts/<search-run-id>.json
$create-ledger 4101 4102 4103
$create-ledger collect the open runtime cleanup issues into one lane
$create-ledger 4101 4102 4103 --recommend-issues
$create-ledger 4101 4102 4103 -ri
```

Artifact intake accepts only `.omo/search-issue/artifacts/<search-run-id>.json`. Bulk
numbers are unique positive issue numbers supplied by the invocation. Verbal
intake resolves the description through fresh read-only GitHub observations.
Clarification needed to identify the intended issue set is collection, not an
approval gate. Do not ask the user to reconfirm the resulting initial set.

Verify every direct or collected issue read-only in the same lowercase GitHub
`repository` (`owner/repo`) as the primary checkout’s fetch and push origin. Generate a safe
`create-ledger-issues-*` or `create-ledger-verbal-*` run ID, publish the exact
ordered set through `publishSearchArtifact({ repositoryRoot, repository, runId, issueNumbers })`
(or `publish-search-artifact.mjs --root <root> --repository <owner/repo> --run-id <id> --issues <numbers>`),
then re-read and validate the
canonical `search-artifact`. All three forms enter the same artifact
boundary before recommendation or planning. Reject empty, duplicate,
non-positive, mixed-mode, unresolved, noncanonical, or path/ID-mismatched
inputs before lane publication.

Treat `--recommend-issues` and `-ri` as equivalent recommendation opt-ins.
Remove the flag from the intake tokens before discriminating the intake mode.
Without either flag, do not search for related additions.

This skill performs read-only issue verification and lane planning. It does not
create issues, implement code, create branches or worktrees, open or merge PRs,
clean up worktrees, sync the root checkout, or publish packages.

## Interaction and receipts

The invocation or validated artifact selects the initial issue set. By default,
skip related-issue discovery and derive an empty `suggested-additions` decision.
Only when `--recommend-issues` or `-ri` is present, search for related issues
that may belong in the same lane. If that search finds recommendations, ask
exactly one question:

```text
Recommended additions: #4103, #4104.
Include all, none, or list the issue numbers to include.
```

The response must partition recommendations into included and excluded issues.
Included issues append to the initial artifact order; excluded issues become
`suggested_but_excluded` in the approved plan. If recommendation was not requested or no
recommendations were found, ask nothing. Build the final grouping,
dependencies, lane ID, merge policy, retry policy, and authority scope
deterministically without a normal lane-plan question.

Persist the existing `confirmed-issues`, `suggested-additions`, and `lane-plan`
receipt identities as plan/source-bound machine evidence. The first and third
normal receipts are derived from validated state; the second records the sole
additions response or an empty derived decision. Three receipts do not mean
three user interactions.

## Plan before binding

Default to independent work. Add a dependency only when a dependent issue's
body or acceptance criteria require another issue's outcome. Within a justified
chain, order production fixes, then tests, then docs. A shared file or package
alone never creates an edge. Derive [overlap hints](references/workflow.md#overlap-hints)
before binding; they do not establish ownership or replace live diff checks.

All plans require `preflight_overlap: 1` and complete `dependency_reasons`
(including `[]` for no edges) before receipt binding. Each
`{ issue, depends_on, reason }` covers exactly one graph edge with nonblank
evidence. Preserve `dependency_graph` number arrays; `readyLedger` copies
both fields unchanged. Reject a `version` property on the plan or ledger.

Set `cleanup_command_worktrees: true` (schema `const`). Default
`root_main_sync_ff_only` to `true`; use `false` only when explicitly asked
not to touch root `main`. Neither warrants a lane-plan question. Follow
[retry policy and fixtures](references/workflow.md#retry-policy-and-fixtures).

For a core release/publish decision only, follow the
[exceptional release authority procedure](references/workflow.md#exceptional-release-authority).
Each `release_handoffs` item occupies a dedicated single-issue lane and stops at
a maintainer decision. The lead must observe a separate response binding
the live issue digest, `release-or-publish-is-core`, and `changeset_only: false`.
A Changeset-only obligation never qualifies.

Approval IDs and binding hashes are replay/corruption controls, not identity
signatures. Production additions approval exists only when the trusted lead
observes the one native response, and release authority exists only when the
trusted lead observes its separate exceptional response.
Never use synthetic fixture approvals in production.

## Production

After collecting the trusted lead's existing approval evidence, run:

```text
node .agents/skills/create-ledger/scripts/publish.mjs \
  --input <trusted-lead-input.json> --root <repository-root>
```

The input contains `artifact_path`, `plan`, `approvals`, `recommend_issues`
and `recommended_issue_numbers`. Read the artifact from its canonical file
under that root; fixture artifact maps and synthetic GitHub results are not
production input. Prepare `preflight_overlap: 1` and complete
`dependency_reasons` in the plan before collecting and hashing receipts.
The entry consumes approval evidence; it never synthesizes approval responses.
Both this entry and the fixture adapter use the same preparation/validation in
`scripts/contracts.mjs` and atomic publisher in `scripts/publication.mjs`.

For generated intake, exclusively publish the canonical artifact before
recommendation and planning. An artifact collision preserves the existing file
and returns its stable recovery path; never overwrite it. If planning is
cancelled or lane publication later collides, retain the generated artifact so
artifact-path mode can resume.

Build a `ready` ledger with `run_id` equal to `lane_id`. Bind
`source.artifact_id` and `source.sha256` exactly to
the accepted or generated artifact. Its digest includes `repository`, so all
three approvals bind the same target. Production publication rejects a changed
origin or non-primary checkout. Validate both values with
`.agents/workflow-contracts/contracts.mjs`. Normal lanes omit
`lane_plan_approval_sha256`; release handoffs bind it to the exceptional
authority receipt. Exclusively create `.omo/ledgers/<lane-id>.json` and the three
stage receipts as one atomic unit. Set `created_by` to `create-ledger`.
Lane queues must partition every included issue exactly once. A
target/receipt collision is terminal, preserves existing
files, and rolls back newly linked receipts without deleting generated
provenance. Refuse symlinked output directories.

The ready ledger is planning evidence: it omits execution state,
lane cursors and the plan-only excluded/backlog copies. Retain full original
approved plans and their bindings. Do not store issue criteria or worker state.

On success, emit the ledger path and `$execute-lane
.omo/ledgers/<lane-id>.json` handoff. On rejection, report the named reason and
emit no handoff. The [lead](../execute-lane/SKILL.md) reads the approved
plan and observes the current issue, Git and GitHub directly. The ledger
does not authorize resuming old work or inheriting past successes.
