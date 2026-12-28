# Native Three-Stage Lane Workflow

## Status and pipeline

The active top-level workflow is discovery, planning, then execution:

```text
$search-issue
$create-ledger .omo/search-issue/artifacts/<search_run_id>.json
$execute-lane .omo/ledgers/<lane_id>.json
```

| Stage | Active contract | Responsibility |
| --- | --- | --- |
| Search | .agents/skills/search-issue/SKILL.md | Evidence-backed discovery and approved issue registration |
| Create | .agents/skills/create-ledger/SKILL.md | Artifact, bulk issue, or verbal intake into one provenance-bound lane |
| Execute | .agents/skills/execute-lane/SKILL.md | Issue-driven OMO tasks and current Git/GitHub evidence |

`$create-ledger` owns intake normalization, optional recommendation, dependency
planning, authority, and atomic v2 ledger publication. Its skill is the
normative planning contract; execution does not introduce another approval or
planning workflow. Search artifacts live under .omo/search-issue/artifacts/;
new planning ledgers live under `.omo/ledgers/`.

## v6 execution

1. File one actionable issue: problem, expected change, preservation and
   verification. A sufficient existing issue needs no new preflight. Resolve
   conflicts in that same issue with authorization.
2. Assign one local implementer. Check the actual change and focused evidence.
3. Review the same issue and exact HEAD in parallel. Explanatory prose needs
   contract review; isolated tests need code and verification; mixed, unknown,
   governance and runtime changes need all three. Correct and review a new
   HEAD afresh. Full local CI is for explicitly requested diagnosis only.
4. The lead publishes to a single PR and waits for required GitHub CI. Confirm
   exact head, mergeability and authority independently. Cleanup is separate.
5. Keep failure evidence and analyze it once after completion.

Do not restore execution from `.omo/lanes/` or `.omo/lanes-v4/`. Confirm worker
closure and ownership. Preserve unpushed work and start fresh; after any
possible write, reconcile actual refs, PRs and merges first. See the
[cutover](../.agents/MIGRATION.md) and [checks](../.agents/VALIDATION.md).
