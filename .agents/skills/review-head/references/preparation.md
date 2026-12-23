# Prepare exact-head review inputs

After canonical `plan` selects review, and before spawning any reviewer, run:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs review <review-input.json>
```

The entry returns a prepared dispatch payload on stdout or a nonzero JSON
`input-preparation` block on stderr. Large outputs additionally retain bounded
transfer files under `artifact_root`; Git and lane facts remain read-only.
It never dispatches children. Do not turn a preparation block into an implementation
fix-back or a product defect. Complete or re-observe the input first.

Supply exactly `version:1`, `stage:"review"`, absolute `root`, `checkout`,
`artifact_root`, `issue`, fresh `issue_sha256`, accepted `contract`, canonical
plan's effective `policy`, `base_ref:"origin/<base_branch>"`, freshly observed
`base_head_sha`, `head_sha`, every `changed_paths`, `diff`, `required_checks`,
`evidence`, the prepared preflight `footprint`, absolute `accepted_contract_path`
pointing to the lead's authoritative current accepted artifact, and
`observation:{path,sha256,bytes}` containing the complete canonical
`plan` output `{issue,decision,obs}` with `decision.action:"review"`. The
preparer compares the artifact and observation to the supplied contract,
head, paths and effective policy, and re-reads acceptance before returning.
Capture the complete
`git diff --binary --full-index --no-renames <current-merge-base> <head>`
as an artifact, not a clipped tool display. `diff` is `{path,sha256,bytes}`
relative to `artifact_root`. The preparer authenticates the actual checkout,
repository, clean head/tree, pinned ancestor and current origin/base, derives
all authored paths independently with `--no-renames -z`, reconciles scope and
policy, and compares the complete diff bytes. `verification_base_sha` remains
the accepted pinned base; `authored_merge_base_sha` can differ after integration.

`required_checks` is the lead's complete accepted focused-command inventory.
Each evidence item is `{command,receipt:{path,sha256,bytes}}`. The authenticated
JSON receipt contains `version:1`, `complete:true`, exact `command`, `head_sha`,
`tree_sha`, `contract_sha256`, `status:"passed"`, `exit_code:0`, `signal:null`,
monotonic `duration_ms`, and `stdout`/`stderr` artifact references with the same
`{path,sha256,bytes}` shape (empty streams have zero bytes). Keep full raw
streams, not only summaries. Missing, truncated, altered, stale or out-of-scope
inputs fail before the review wave. The preparer rechecks observations after
reading evidence.

For a preflight-selected `pnpm test:node`, include the actual execution string
with declared PATH in `required_checks`, `evidence[].command` and the receipt's
`command` exactly. Use the existing receipt fields above, including
`duration_ms` and full streams; add no optional CI-evidence field or schema.
Complete install/build first and preserve the original script file set and
default inter-file concurrency. Split files, `--test-concurrency=1` and
individual passes cannot supply this receipt. Preserve actual Node executable
and version, environment and concurrent-work load observations in retained
output or accompanying incident evidence available to every axis.

The lead completes missing or stale-head receipts before dispatch as
`input-preparation`, `fix_back_eligible:false`. Actual failures, timeouts and
cancellations keep their original logs as incident evidence; unresolved
current-head failures follow the existing local-failure/fix-back boundary.
Neither split success nor another review PASS clears them. Use
`../../execute-lane/references/operations.md#timeout-cause-diagnosis-and-corrections`
for matched base/head comparisons and correction history. Pass the same
authenticated `common`/`readable_index` to all axes; no reviewer rerun
substitutes for the lead's selected pre-review evidence.

Review input also requires `implementation:{mode,previous_head_sha,head_sha,
contract_sha256}`. Modes are `implement`, `fix-back`, and `resolve-conflict`.
Bind the current commit and accepted contract; the previous commit must be an
ancestor. For fix-back, take both heads from the actual implementer Result,
not the fixed verification base. A fix-back requires one of the authenticated
proof modes in [the skill](../SKILL.md#fix-back-evidence): projected assertions,
an explicitly approved test timeout-to-assertion comparison, unchanged tooling Vitest assertions,
missing-directory test-assumption correction, Biome lint-only, or Git-only
release metadata. The explicitly accepted persisted-identity coverage-only
criterion requires the bounded coverage proof until the original correction
passes fresh independent review. Pair it with projected assertion RED/GREEN
for the actual admission defect being fixed. Later heads follow ordinary
review rules once that completion is authenticated, as described in
[operations.md](../../execute-lane/references/operations.md#approved-persisted-identity-coverage-proof).
Ordinary implementation and
conflict resolution need none. Missing or inconsistent evidence stops before
dispatch as non-fixable `input-preparation`.


### Package inventory before dispatch

For each changed public package-root README or affected public declaration,
add one focused command to both lists: `cd packages/<directory> && npm pack --dry-run --ignore-scripts --json`.
Run the argv `["npm","pack","--dry-run","--ignore-scripts","--json"]` in the actual
package directory of a clean checkout at the reviewed commit, after building
its declared outputs. Preserve the absolute package `cwd` and exact `argv` in
the normal focused receipt. The producer and review checkouts may differ;
their common repository, HEAD and tree must agree. Keep the original JSON
inventory and stderr, including byte lengths and digests. Missing packages
are reported together. Complete only those missing receipts and reuse valid
ones; the gate neither invokes npm nor publishes anything. The index is for
navigation; it does not replace the raw evidence or the remote Verify gate.

## Review evidence handoff

`common.readable_index` is decoder-free machine metadata derived from those
authenticated receipts and raw artifacts, with exact head/tree, distinct
`contract_sha256` and `policy_sha256`, actual command outcomes/durations and
source references. Actual Node reporter summaries or a receipt's `test_results`
artifact supply test metadata; missing counts remain `null`. A receipt's
`packed_receipt` supplies the actual packed command inventory, authenticated
against each command receipt, separate raw streams, combined log and any browser
report. Retain packed artifacts beside their original producer receipt when
archiving; producer absolute paths are relocated within that artifact subtree.
An optional input `readable_index:{path,sha256,bytes}` authenticates a previously
retained index and must equal the freshly derived index. Missing, truncated,
altered or rebound index/source evidence is an input-preparation failure.
Every selected axis receives the identical returned index; no decoder, shell
execution or invented summary counts are required to inspect it.

Give each selected child the returned `reviewers[i].input` unchanged: every
axis receives the same `common` contract/policy, source footprint, authored
diff, checkout and focused evidence. Do not substitute an implementer-reported
path list, the contract digest for the policy digest, or another checkout.
