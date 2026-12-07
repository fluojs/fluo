---
name: review-head
description: Review one exact local or PR head with the axes selected by preflight and reconciled against the actual diff; return pass, block, or needs-human-check without remote writes.
---

# Review head

This read-only stage belongs to `execute-lane`. A PR is optional. Review
approval is not permission to merge, and reviewers never execute local CI.

## Input and preparation

Require lane/issue identity, accepted preflight, captured base/head, actual
changed paths, implementation report with focused test evidence, and optional
PR identity. The post-review full local CI receipt is not a prerequisite.
When preflight selects CI Node concurrency validation, the lead's completed
original `pnpm test:node` receipt is required before reviewer dispatch on each
implementation, fix-back and conflict-resolution head, after focused checks.
The lead checks actual diff scope and determines the effective axes using the
preflight contract helpers. An out-of-scope change returns to preflight.
Newly implicated axes are added; never trust implementer-reported scope alone.

Before dispatch, the lead materializes the reviewed commit:

```text
git worktree add --detach .worktrees/review-<issue>-<head-prefix> <head-sha>
git -C .worktrees/review-<issue>-<head-prefix> rev-parse HEAD
```

Give each reviewer the absolute checkout path, preflight contract and digest,
captured diff, exact head, and applicable evidence. Reviewers read changed
files from that checkout, never `main`. Inline head observations and captured
check results because a read-only reviewer may have no shell access.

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
`../execute-lane/references/operations.md#timeout-cause-diagnosis-and-corrections`
for matched base/head comparisons and correction history. Pass the same
authenticated `common`/`readable_index` to all axes; no reviewer rerun
substitutes for the lead's selected pre-review evidence.

Review input also requires `implementation:{mode,previous_head_sha,head_sha,
contract_sha256}`. Modes are `implement`, `fix-back`, and `resolve-conflict`.
Bind the current commit and accepted contract; the previous commit must be an
ancestor. For fix-back, take both heads from the actual implementer Result,
not the fixed verification base. A fix-back requires one of the authenticated
proof modes below: projected assertions, unchanged tooling Vitest assertions,
missing-directory test-assumption correction, Biome lint-only, or Git-only
release metadata. The explicitly accepted persisted-identity coverage-only
criterion requires the bounded coverage proof until the original correction
passes fresh independent review. Pair it with projected assertion RED/GREEN
for the actual admission defect being fixed. Later heads follow ordinary
review rules once that completion is authenticated, as described in
[operations.md](../execute-lane/references/operations.md#approved-persisted-identity-coverage-proof).
Ordinary implementation and
conflict resolution need none. Missing or inconsistent evidence stops before
dispatch as non-fixable `input-preparation`.

The lead applies the
[test-only executable fix-back rules](../execute-lane/references/operations.md#test-only-executable-fix-back)
before dispatch. A pass of the complete test/fixture projection on the actual
previous head is not RED, even if a separate diagnostic mutation fails; retain
those observations separately under `execute-lane`. The bounded, explicitly
approved coverage-only proof does not reclassify either observation as RED
and does not waive the separate admission RED/GREEN. The supported runner must
show the genuine named test-body assertion failure on the projected previous
head at the required source location, then a pass of the same selection on
the corrected head with identical command and argv. Without that pair, stop
as `input-preparation`, `fix_back_eligible:false`: no reviewer verdict, no PASS
and no remediation of the original required blocker. Preserve it as unresolved
for maintainer/scope adjudication. Neither the bounded Changeset-only path
below nor a mode change can admit it. The distinct missing-directory
test-assumption route below applies only to an explicitly approved correction
of an existing test's own stale assumption, not to projected assertion RED.
Separately approved extra coverage can
go through ordinary implementation only after the original acceptance and
review are independently satisfied without that coverage or mutation evidence
and no required blocker remains.

For executable fix-back, the lead prepares a separate clean checkout at
`previous_head_sha`, then runs:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs fix-back-red <input.json>
```

Capture input has exactly `version:1`, `stage:"fix-back-red"`, absolute `root`,
`checkout`, a new `artifact_root`, `issue`, accepted `contract`, `implementation`,
`command`, `argv`, `regression_patch:{path,sha256,bytes}`, and
`failure:{file,line,test}`. The input patch reference is relative to `root`.
Capture validates commit/tree/ancestry and projects only complete regression
test and necessary test-fixture changes actually present at the corrected
head. Product changes are forbidden. The focused runner uses
`argv:[<node executable>,"--test","--test-reporter=tap",<regression paths>]`,
optionally with `--test-name-pattern=...`; use that same command and argv in the
corrected head's passing focused receipt. Prepare tooling regression tests
with this runner; do not substitute a shell command that prints a failure.

Packages regressions may instead use this exact Vitest argv shape:

```text
[<node executable>, "node_modules/vitest/vitest.mjs", "run",
 "--project=packages", <one projected packages test file>,
 "--testNamePattern=<selection>",
 "--reporter=<absolute approved fix-back-vitest-reporter.mjs>",
 "--outputFile=.omo/fix-back-vitest.json", "--maxWorkers=1",
 "--no-file-parallelism"]
```

The executable and installed entrypoint must resolve to the preparer's actual
Node and installed Vitest. Resolve the relative entrypoint from the actual
execution checkout: the previous-head reproduction checkout before capture
spawns, and the corrected-head review checkout during GREEN authentication.
The repository root need not have its own dependency installation; separate
worktrees may link to the preparer's approved installation. A valid root
installation cannot authorize a different checkout entrypoint.
The reporter is the approved sibling of
`workflow-preparation.mjs`, not a caller-selected replacement. No extra runner
options, alternative entrypoints or shell wrappers are accepted. The command
is the argv joined by spaces, using `node` or the absolute executable for its
first token and single-quoting tokens outside `[\w./=:-]+` (embedded single
quotes use shell `'\''` escaping). Retain this exact string and argv for GREEN.

Before assigning projected assertion fix-back, the lead follows the
[historical evidence preservation procedure](../execute-lane/references/operations.md#workflow-input-preparation):
verify recoverability of the observed prior HEAD/tree, original blocker/source,
complete projection, supported runner, named selection, command/argv,
assertion location, exit/signal and full streams outside cleanup targets.
Missing evidence is non-fixable input preparation, not authorization to
start remediation. This preparatory check does not attest future GREEN.
After correction, bind the preserved complete projection to the actual
implementer Result's previous/current heads and committed test/fixture delta.
Use the existing canonical captures and admission below, preserving original
and subsequent observations separately. A new run cannot replace missing
historical evidence, and a projection PASS, diagnostic mutation, different
head, setup/hook/import/runtime failure or clipped output is not historical
assertion RED. Do not rewrite an unsupported regression in a different runner
to manufacture RED. Existing reporter, private completion and retained
corrected-checkout evidence requirements remain mandatory.

For Vitest GREEN, run `workflow-preparation.mjs fix-back-green <input.json>`.
Use the same input keys as `fix-back-red`, with `stage:"fix-back-green"`,
`checkout` set to the clean corrected-head review checkout, and
`artifact_root` set to the existing review evidence directory. Supply the
same command, argv, test-only patch and failure identity planned for RED.
Use the returned `receipt` reference in matching focused evidence.

The collector must reserve a separate pipe at runner fd 3
(`stdio:["ignore","pipe","pipe","pipe"]`). After its exclusive file write,
the approved reporter writes identical complete report bytes to that pipe.
Both captures require the pipe and `.omo/fix-back-vitest.json` to match,
including the unique collector run ID. GREEN retains separate `test_results`
and `completion` references and preserves an exact receipt copy at
`.omo/fix-back-vitest-green-receipt.json` in the corrected checkout. Admission
rechecks both channels, their run ID, the retained report and receipt, and
complete stdout/stderr references. Keep both ignored checkout files through
review preparation; use a fresh checkout or archive prior capture files
before a separate run. Capture never overwrites them. Worker stdout or a
worker-created report file cannot prove reporter completion: failure of the
exclusive write leaves the private channel empty and capture rejects it.
The reporter admits only the isolated `packages` forks pool before workers
start. Thread/custom pools are unsupported because worker threads can share
the runner's file descriptors.

The report binds the actual reporter implementation hash and complete runner
outcome, modules, suites, unhandled errors and selected tests. Exactly one
specified test must run once, with matching repository-relative file/name;
other collected tests may only be skipped by selection. The selected test
cannot be skipped/todo, retried, repeated or marked `fails`. RED requires one
genuine assertion with its first valid source frame at the supplied file/line.
Later matching frames cannot hide an earlier helper location. Module/setup,
hook, runtime and unhandled failures are rejected, including hook assertions
reported as test failures. Vitest batches final task state before replaying
events, so hook-event `result().errors` is not proof of where an error arose;
the report preserves terminal hook states and suite errors. Successful hooks
and assertion expected/actual values containing error names remain valid.
The collector instruments the verified installed runner in memory to trace
the registered test function's original error, after fixture setup and through
awaited I/O. It requires the worker to record that same error as the test
callback failure for the current run; the invocation frame need not survive
in the stack. Unsupported runner source, unknown provenance, fixture errors,
around-hook and test-finished hook assertions fail closed. The first unfiltered
source file must agree with the source-mapped first frame, so a later matching
frame cannot hide a filtered helper.
GREEN must show that same selected test actually passed with no remaining
runner errors. Malformed/incomplete reports fail closed.

The capture applies the patch to the reproduction index, executes argv, retains
complete stdout/stderr and patch bytes in the new artifact directory, and emits
`receipt.json` only for one named assertion failure at the supplied positive
file/line. GREEN, spawn/import/setup errors, signal termination, and unrelated
failures are rejected. It leaves the reproduction checkout with its test patch
for inspection; cleanup belongs to the lead. This focused lead reproduction is
review preparation only. It changes neither issue-implement's `leadAuthority`
nor reviewer permissions.

The receipt has exactly `version`, `complete`, `producer`, `issue`,
`previous_head_sha`, `head_sha`, `previous_tree_sha`, `contract_sha256`,
`command`, `argv`, `regression_patch`, `exit_code`, `signal`, `duration_ms`,
`stdout`, `stderr`, `failure`. It requires `version:1`, `complete:true`,
`producer:"lead"`, positive integer exit, null signal, finite nonnegative
duration, and hash/byte references for patch and both streams (relative to the
receipt directory). Review preparation authenticates these artifacts, the
complete patch and failure output, commit/tree/ancestry and issue/contract/head,
and matches command/argv to a passing focused receipt. All axes receive the
same `common.fix_back_red:{reference,receipt}`. A child's failed claim or
producer string alone supplies no execution evidence.

Vitest receipts add exactly `test_results:{path,sha256,bytes}` to these RED
keys. Node TAP receipt keys and accepted argv remain unchanged. Preparation
authenticates and rechecks the Vitest artifact along with the existing raw
streams/patch/head/tree/contract bindings and shares it in the same common
evidence/readable index with every active reviewer axis.

For a single test-file Biome lint-only fix-back, review preparation receives
`fix_back_biome: { previous_checkout, failure: { file, line, rule } }` instead
of the assertion RED reference and runs the same fixed native Biome command
against both clean committed trees. Every axis receives the identical
`common.fix_back_biome` producer output including rule, file, runner digest,
both heads and trees, configuration digest, exit status, streams, and the
complete previous-to-current Git patch with its digest. Inspect that correction
separately from the full authored diff for lint-only scope. A passing
exact-head `pnpm lint` receipt and all other required checks still apply.

### Unchanged existing tooling Vitest assertions

When a fix-back corrects inputs and the selected committed
`tooling/**/*.test.ts` files already exist unchanged on both heads, the lead
may compare them without a test projection:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs fix-back-existing-vitest <input.json>
```

The exact input is `{version:1,stage:"fix-back-existing-vitest",root,checkout,
previous_checkout,artifact_root,accepted_contract_path,issue,contract,
implementation,vitest_version,selections}`. Supply the accepted contract and review
`implementation` unchanged. Use absolute paths, including two separate clean
checkouts in the same repository at the actual prior and corrected commits.
Do not bring ignored build output, `.env.local`, or other local inputs into
either checkout; only the shared root `node_modules` is allowed.
`artifact_root` is a new directory inside the review artifact root, outside
both execution checkouts. `selections` holds one to four distinct
`{file,line,test}` objects, one per independent named test. Use the reporter's
full name (`suite > test`) and the CI assertion's first file/line, not a regex.
No command, argv, runner/config override, preload, test delta or fixture
projection is an input.

Set `vitest_version` to the exact version observed for the original blocker.
Only **4.1.11** and **4.1.12** have approved body instrumentation; for a
failure observed on 4.1.12, such as #4333, request 4.1.12 explicitly. Use a
dedicated lead-approved installation at the preparer's `node_modules` with
that version and the audited `@vitest/runner` body artifact. Both
execution checkouts must resolve their root `node_modules` and actual
entrypoint to that same installation; do not link either one to an active
product worktree. The manifests/lockfiles at the exact heads remain untouched
and may be the inputs under test. Their declared version ranges do not select
the runner. If the preparer's normal install resolves a different Vitest,
prepare an isolated approval-scoped installation first; never fall back to
the base's or either target's separate dependency install. The narrow mode
uses the committed `vitest.config.ts` with its default bundle loader, the
isolated `tooling` forks project, no global setup or custom exec arguments
and at most the tracked `tooling/vitest/src/symbol-metadata.setup.ts`.

Each pair uses identical generated argv and independently proves one expected
test-body assertion RED (exit 1) followed by the same selected test GREEN
(exit 0). Preparations bind the committed test and config bytes, issue and
accepted contract, both heads/trees, and runner/Node/reporter fingerprints.
The collector uses a fresh nonce and matching private fd 3 completion for
each run, retaining complete raw streams, report, completion and receipt
without overwriting. No-test, skip, setup, fixture, hook, retry, unrelated
failure or stale/dirty checkout cannot supply proof.

Both executions share the preparer's dependencies. The receipt and replay
classify this as `evidence_scope.dependencies:"shared-preparer-node-modules"`
and `evidence_scope.proves:"unchanged-selected-assertions-only"`, with both
target installed-dependency certification and graph comparison set to `false`.
Changing a manifest or lockfile under test does not change the installed
dependencies used by these executions.

Before `review`, obtain a separate passing exact-current-head focused receipt
for `pnpm install --frozen-lockfile`. The accepted preflight must declare it
as a `local` requirement, either bare or with one supported leading `PATH=...`
assignment and that exact remainder. Preserve the full approved command
unchanged in `required_checks`, `evidence`, and the receipt. In addition to
the usual head/tree/contract,
exit and complete stdout/stderr bindings, the receipt must include
`argv:["pnpm","install","--frozen-lockfile"]` and the absolute real `cwd` of
the actual, separate clean corrected-head checkout with its own `node_modules`.
Keep that checkout available through admission. Do not install in either
assertion checkout or link to the preparer's `node_modules` for the install.
Compound commands, export/env wrappers, extra flags, CI-only approval, and
receipt or stream artifacts outside the review `artifact_root` do not qualify.
A successful frozen install
only witnesses that install at the corrected head; it proves neither the
assertions against that installation nor a comparison of dependency graphs.
To claim a prior-to-current installed dependency or resolution change, retain
separate exact-head install and actual resolution evidence for **each** head.

Pass the returned `proof:{path,sha256,bytes}` as `fix_back_existing_vitest`
on `review`, with its path relative to the review `artifact_root` (include the
comparison subdirectory). Nested streams/report references are relative to
their respective receipt's directory. This key must be absent for all other
modes; it is mutually exclusive with projected RED, Biome, and Changeset-only
evidence. A null or invalid reference blocks instead of falling back.
Admission authenticates the original receipt and streams, then executes a
fresh paired replay before dispatch and rejects differing normalized reports
or raw logs. All axes receive the same
`common.fix_back_existing_vitest:{reference,receipt,frozen_install,replay}`;
`frozen_install` links to the independent focused receipt. Reviewers inspect
that evidence read-only. This proof does not replace ordinary focused
receipts, canonical review, or remote CI.

### Migration receipt correction

Use this separate bounded route only for an already approved migration receipt
EN/KO pair's historical verification correction. Keep the original BLOCKs,
native registered reviewer returns, authenticated delivery and canonical
aggregate; compare them with the actual native implementer assignment,
Result and accepted `implement-result` admission. Do not count the child's
`remediated` as an independent verdict.

The authenticated lead chooses the approved producer from its independent clean
checkout. Invoke `node <trusted-checkout>/.agents/skills/execute-lane/scripts/migration-receipt-capture.mjs <lead-input.json>`.
The input contains `checkout`, `base`, `head`, `lane_id`, `issue`,
`contract_sha256`, `accepted_contract_path`, `evidence_parent`, and
`approved_producer: {path,sha256,head}`. The approved profile is a structural
`git diff --check <base> <head>` and the accepted
`node --test tooling/ci/verification-plan.test.mjs` command. No arbitrary
commands, shell strings, image, environment or output writer can be supplied.
The producer requires the already prepared pinned image from the repository's
verification environment recipe, constructs the candidate from a local Git
bundle, and collects complete streams on the host. It returns references to
fresh receipt and observation artifacts. Synthetic fixture captures cannot be
used for admission.
The operational profile first compares the candidate's committed dependency
inventory with the independently approved producer's inventory. A separate
trusted-source-only build fetches the pinned public dependencies with empty
package-manager configuration and disabled lifecycle scripts. The candidate's
frozen install is offline, without scripts or network access; its execution
containers retain read-only source, no host mounts, no host credentials and no
network. Vite's generated cache paths are container-only tmpfs scratch. The
dependency-fetch and candidate-build raw streams remain separate preparation
evidence, not substitute host-local checks.

The lead separately retains the observed capture binding and independently
selected source records in an owner-controlled authority file (not in the
candidate). Set `FLUO_MIGRATION_RECEIPT_AUTHORITY` only in the lead's review
preparation invocation. The file contains:

- `lane_id`, `parent_session_id`, canonical `native_root` (the lead's selected
  native `senpi-task` storage), `approved_pair` (EN path followed by KO),
  `approved_delta_sha256` (complete binary, full-index, no-renames correction
  diff independently approved by the lead), and `unavailable` (original
  evidence gaps);
- `claims`: independently approved exact EN/KO statement snippets,
  `preserved:[{en,ko}]` for earlier failures and unavailable assertions,
  `delivery:{head_sha,en,ko}` identifying the original reviewed head in both
  locales, and `rerun_scope:{en,ko}` stating that subsequent verification is
  separate. Read both complete committed documents before approving the diff;
  a hash calculated from unreviewed candidate text is not approval.
- `capture`: the returned `capture_id`, `receipt`, `observation` references,
  independently observed `evidence_parent`, `identity`, `lane_id`, `issue`,
  `contract_sha256`, `producer`, `image_id`, `image_key` and `candidate_image_id`;
- `original`: absolute `prepared` transfer descriptor and `aggregate` paths,
  `reviewers` in dispatch order with absolute native `task` and `session` paths;
- `fix_back`: absolute `assignment` prepared input, `wrapper`, `admission`,
  and `native: {task,session}` paths;
- `current`: independently selected `artifact_root`, `accepted_contract` path,
  canonical `observation` reference and complete host `evidence` inventory.

Supply only `fix_back_migration_receipt: {capture_id}` on the review input.
Preparation checks the original delivery pages and native returns, original
BLOCK and actual fix-back result, exact paired delta, current checkout and
complete focused receipt inventory. All axes receive the same supplemental
evidence in `common.fix_back_migration_receipt` and readable index. It is
required that the original manifest and pages be delivered in the exact
`null, 0, 1, …, last` sequence without duplicate or replayed calls/results.
Canonical blocker inventories compare the full blocker content rather than
the harmless order of reviewer envelopes or assignment blockers.
The evidence is
supplemental Linux execution evidence, not the original Darwin environment,
a replacement for the host command inventory, test adequacy or reviewer PASS.
Do not rewrite original failures, invent missing assertion messages, describe
a historical delivery as independently captured execution, or claim deferred
browser/full release-readiness/remote CI checks passed. Preserve every original
CI-only obligation and use fresh independent review on the corrected head.

### Missing-directory test-assumption correction

When an existing tooling test itself contains a stale assumption that a
top-level repository directory still exists, the lead may use the distinct
`fix-back-test-assumption-vitest` capture. The accepted preflight must
explicitly name the one regular `tooling/**/*.test.ts` file in both `scope`
and `predicted_files`, describe the original failure and required assertion
preservation, and approve the full-file focused suite. This is not a
general-purpose test-only or runtime-error exception, nor projected RED.

Use the same exact input keys, two clean execution checkouts, approved runner
installation, fixed args, frozen-install requirements, and output confinement
as the unchanged tooling comparison above, with `stage` set to
`fix-back-test-assumption-vitest`. Supply exactly one selection
`{file,line,test,missing_directory}`; `missing_directory` is a safe single
top-level directory name. The entire Git delta from actual previous head to
corrected head must be exactly one modified authored regular selected test
file with unchanged Git mode and different committed bytes. The named
directory must be absent in both committed trees and both real checkouts.
All runner config and setup bytes remain unchanged.

The lead runs the same named existing test, using the original unprojected
test bytes at the previous head and corrected bytes at the new head. The
previous run must exit 1 with exactly one authenticated test-body `Error`
with `code: "ENOENT"`, `syscall: "scandir"`, the declared missing directory
and first source file/line. Setup, fixture, hook, unrelated errors, other
syscalls or error classes, multiple failures, skip/retry, and a passing
previous test are rejected. The corrected run must execute the same test
once and pass. The collector binds both test blobs, exact patch, both trees,
runner, raw streams and private completion, and review admission performs
a fresh replay. The receipt's evidence scope is
`changed-test-missing-directory-assumption-only`; it proves neither
projected RED nor product behavior or dependency graph equality.

Pass the returned proof as `fix_back_test_assumption_vitest` on `review`,
mutually exclusive with all other fix-back proof keys. Keep the separately
authenticated frozen-install receipt and an approved passing focused
`pnpm exec vitest run --project tooling <file> --maxWorkers=1` full-file
suite receipt (bare or supported single leading `PATH=...` prefix).
The full-file receipt records exact `argv`, canonical absolute `cwd` of a
clean current-head checkout in the same repository, and the normal
head/tree/contract/stream bindings. A name-filtered run cannot substitute.
Each axis receives identical `common.fix_back_test_assumption_vitest`
with the capture, replay, frozen install and full-file receipt.

Reviewers must determine whether the missing directory is genuinely no
longer a required owner, whether the changed test preserves the independent
expected outcome, adjacent checks and negative cases, and whether all
original blockers are resolved. A silent skip, weakened assertion,
dummy directory, unrelated missing input, or product change cannot qualify.
A successful selected test is not evidence that the assertions were
preserved; judge the complete correction diff and full-file test evidence.
All ordinary focused checks, review and exact-head remote CI remain required.

### Changeset-only fix-back

Leave all explicit fix-back proof keys absent. Review preparation
checks the complete previous-to-current Git delta: exactly one approved, newly
added regular top-level `.changeset/*.md` file, excluding `.changeset/README.md`.
The previous head's own merge-base-to-head diff must change both package-root
`README.md` and `README.ko.md` for one unambiguous public package. Its committed
manifest names the owner, and the new Changeset must declare a single valid
stable `patch` for that owner. Upstream-only README changes are not evidence.
All axes receive the same `common.fix_back_release_metadata`, identifying both
heads and trees, the issue and contract, the prior authored merge base, the
committed Changeset path/blob/byte digest, and the owner and intent. This is
Git evidence, not an execution receipt or a waiver; it never replaces an
invalid supplied proof, including `null`. Full authored diff, focused receipts,
readable index, and normal CI and release policy still apply. Inline and
bounded transfer carry identical evidence.

### Review evidence handoff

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

### Bounded complete review transfer

The existing `review <review-input.json>` invocation needs no new arguments.
Small results retain exactly `status:"prepared",kind:"review-input",common,
reviewers` and require no decoder. If its actual pretty-printed UTF-8 output
would exceed 49,999 bytes or 1,500 lines, the CLI instead returns
`{status:"prepared",kind:"review-transfer",artifact_root,transfer,reviewers}`.
Each reviewer entry retains its registered `reviewer`/`dispatch` and the
identical `transfer`. Pass that object and the absolute artifact root unchanged
to every selected axis, together with the captured exact-head identity.
API callers may use `prepareReviewTransfer(input)` for the same selection;
`prepareReviewInput(input)` keeps its original in-memory result.

`transfer` has exactly `version:1`, `manifest:{path,bytes,sha256}`,
`prepared:{bytes,sha256}`, and `binding:{issue,head_sha,tree_sha,
contract_sha256,policy_sha256,axes}`. Preserve the lead-provided transfer as the
authentication anchor; never regenerate its digests from suspect files.
Contract and effective policy identities stay distinct. The manifest is itself
authenticated by its external byte length and SHA-256. It contains `version`,
the identical `binding` and `prepared`, `limits`, `total_bytes`, and the complete
ordered `units` inventory. Each entry has `index`, UTF-8 assembly `offset`,
`content_bytes`, `lines`, and `reference:{path,bytes,sha256}`. Each referenced
compact JSON unit has exactly `{version:1,index,offset,text}`. Concatenate
decoded `text` strings in inventory order to reconstruct the complete compact
JSON serialization of the original prepared result, including every repeated
reviewer input. No summary, omitted command, or changed meaning is permitted.

Every manifest, unit, dispatch envelope and reader output is at most 49,999
actual UTF-8 bytes and 1,500 lines, including JSON escaping and wrappers.
Stored units and manifests use compact JSON with one line. A fragment contains
at most 16,000 UTF-8 content bytes and never splits a Unicode code point.
The complete prepared serialization is at most 2,097,152 bytes, with at most
132 units; manifest plus all unit file bytes must not exceed 8,388,608.
These version 1 limits are fixed, not caller overrides. Exceeding any limit
blocks the whole transfer; a partial directory is never successful input.
Files live in `artifact_root/review-transfer-<prepared-sha256>/`.

Before consuming any unit or judging the implementation, authenticate and
validate the entire manifest and every unit, then the assembled byte length,
SHA-256 and reconstructed binding/common inputs. `readReviewTransfer(root,
transfer)` performs this check and returns the original prepared object for
programmatic consumers. For bounded tool reads, supply exactly
`{version:1,stage:"review-read",artifact_root,transfer,index}` to:

```text
node .agents/skills/execute-lane/scripts/workflow-preparation.mjs review-read <reader-input.json>
```

`index:null` returns the authenticated manifest; each integer index returns its
authenticated unit. Every call validates the complete transfer before emitting
any stdout. Read every index in order without clipping, decode each JSON `text`,
and consume the complete reconstructed common/readable_index; a manifest alone
is not review evidence. All three axes consume the same bytes. Retain full
underlying diff, receipts, packed inventory and raw streams beside the transfer.

For shell-less reviewers, the project-local `mcp_fluo_review_read_page` tool
exposes that same authenticated manifest/unit reader. Start Senpi from the
trusted lead repository root with Node supporting `--permission` on PATH.
Keep review-transfer evidence under that root's ignored `.omo/` directory.
After a **successful** `review` invocation, the lead retains its unchanged
stdout (`prepared.json` below) and grants access from that same trusted root:

```sh
grant=$(shasum -a 256 prepared.json | cut -d ' ' -f 1)
mkdir -p .omo/review-read-grants
cp prepared.json ".omo/review-read-grants/$grant"
```

Give the selected reviewers `grant` alongside the original transfer and exact
head binding. Call `{grant,index:null}`, compare the manifest binding and
prepared digest with the dispatch, then call `{grant,index:0}` through the
last unit in order. Do not use a grant supplied by the implementation under
review. A response may contain multiple ordered MCP text blocks. Concatenate
their text without a separator to recover the single JSON page. Each block
is at most 4,096 UTF-8 bytes, preserving the page across large-block context
pruning without changing transfer bytes or version 1 limits.
The tool takes no paths or commands, and each call checks the grant
and authenticates the complete transfer. Keep this grant until all assigned
review writers have completed; then remove only this grant file. An absent grant,
unavailable reader or error is an input gap, not a reviewer PASS. Report the
affected head, the manifest or unit index that could not be read, and the
observed error to the lead without emitting a verdict envelope. This also
applies if the grant is revoked after the manifest or some units were read.
Conversely, successfully reading every unit only admits the evidence for
review: it does not prove an acceptance criterion, code path or test outcome. Small
inline review inputs need no grant or MCP call.

The registered reviewer's `read_page` responses for the manifest and first
unit establish availability **only for that assignment**. Producer-side
`review-read`, tool registration, and another axis's successful reads do not.
Each reviewer must receive the manifest and every unit through its own reader
before giving a verdict. Never substitute a summary of the pages.

For a transfer, the lead supplies `--review-delivery-authority <absolute-path>`
to **both** `record --phase review` and `set-fact --kind review`. Keep the file
owner-controlled under the trusted root's `.omo/`, separate from the candidate,
reviewer output and aggregate. It contains:

```json
{
  "grant": "<sha256 of the unchanged preparation stdout>",
  "parent_session_id": "<actual lead session>",
  "native_root": "<canonical absolute native senpi-task directory>",
  "reviewers": [
    {"reviewer":"contract","task":"<absolute assigned task JSON>","session":"<absolute child session JSONL>"}
  ]
}
```

Include exactly one record per **fresh** axis from the actual parallel
dispatch. Select task and child session paths independently of reviewer
claims; `host_session` is not required. The writers authenticate the native
task, its parent/child lineage, ordered responses, and matching final verdict.
Keep completed native records when one sibling has an input gap. Reassign
only that axis with the same prepared bytes and replace only its record; its
new session must read the **entire** transfer. If another lead session dispatched
the replacement, set `parent_session_id` on that reviewer's record to its
actual parent. Records without that field use the top-level `parent_session_id`.
Each final response must be the matching verdict JSON, optionally enclosed in
a single JSON fence; a verdict quoted in commentary is not a final verdict.
Changed prepared bytes, grant,
head, tree, contract, policy, or fresh axis set require a new matching handoff.
Do not report partial review success or increment a product fix-back attempt.
The original four aggregate keys and the separate semantic verdict checks
remain unchanged.

Missing, unreadable, truncated, altered, duplicated, omitted, reordered,
misbound, wrong-length or oversized files/references produce nonzero structured
stderr with `kind:"input-preparation",fix_back_eligible:false` and no success
stdout. Stop before any verdict and return this input gap to the lead; never
turn it into product BLOCK, implementation fix-back or implicit PASS.
Transfer authentication preserves the prepared snapshot; it replaces none of
the footprint/caller searches, authoritative accepted contract, canonical plan,
base/head/tree, complete authored diff, policy/axes, implementation mode,
fix-back RED, required checks, raw/packed evidence admission or final freshness
recheck described above. The producer rechecks head/base/clean status and the
accepted contract after retaining and reading the transfer. The lead still
revalidates head and preflight before accepting the review aggregate.

## Review wave

Read only the references for selected axes:

- `references/reviewers/contract.md`
- `references/reviewers/code.md`
- `references/reviewers/verification.md`

Dispatch all selected axes in one background task batch using each returned
`reviewers[i].dispatch.subagent_type`:
`fluo-contract-reviewer`, `fluo-code-reviewer`, or
`fluo-verification-reviewer`, with `run_in_background: true`. Each registered
agent first reads its matching role reference from the supplied exact-head
checkout. Missing registration or runtime unavailability is typed
`input-preparation` with `fix_back_eligible: false`, recorded through
`execute-lane`'s dispatch admission contract; never use a category substitute
or turn this into implementation fix-back. Each child stays
read-only and reports against the same head and preflight contract. Missing
PR checks before a PR exists are not missing local evidence: the verification
axis judges regression coverage and the implementer's focused test results.
Full local CI runs only for explicitly requested reproduction or diagnosis,
after the selected reviews pass. All approved changes, including
CI/configuration, manifests and lockfiles, proceed directly to publication
after focused checks, any preflight-selected original `pnpm test:node`, and
reviews; full remote CI follows publication. The selected pre-review command
does not claim completion of canonical `pnpm verify:local`.

Use `scripts/contracts.mjs` to aggregate exactly one result per selected axis.
Before aggregation or rejecting any envelope, retain each raw reviewer response
with `lane-v4-cli.mjs retro-record --kind review` (see `../retrospective-lane/SKILL.md`).
Record lead adjudications/reproductions as separate incident observations.
This preserves false, stale, missing-input and confirmed blockers instead of
overwriting them with the final PASS; it never substitutes for this review gate.
Reject missing, duplicate, malformed, unexpected, or stale evidence. Never
invent a skipped reviewer's PASS. Concrete remediation produces canonical
blockers; unavailable intent or authority produces `needs-human-check`.

Revalidate the head and preflight before accepting the aggregate. Any new
implementation or conflict-resolution head requires fresh review of every
required axis. The only exception is Git-authenticated retention below;
raw old-head envelopes never combine with new-head results.

### Explanatory-document retention

The CLI observes previous/current merge-bases against immutable origin/base,
both authored path sets, and their actual head-to-head delta with
`--no-renames -z`. The delta intersected with the union of authored paths must
be nonempty explanatory Markdown. A closed allowlist admits root/package
README pairs, `docs/guides`, `docs/getting-started`, `docs/architecture` Markdown,
and numbered Book chapters. Instructions, governance, tests/fixtures,
generated or machine-read Markdown, MDX and unknown roles are excluded.
Every non-explanatory authored path must retain identical raw blob SHA-256
and Git mode at both heads, including paths previously authored then removed.
Unavailable or uncertain Git evidence requires full review.

Only a canonical previous PASS under the identical contract and full effective
policy permits retaining active code/verification axes. Contract is always
fresh; no inactive axis gains a PASS. Preparation independently re-observes Git
and matches the canonical fresh dispatch. Every fresh reviewer still receives
the complete diff, source footprint and new-head focused receipts. Full policy,
its digest and the approved axis floor remain unchanged.

The current-head fact's optional `retention` has exactly:
`version:1`, `previous_head_sha`, `new_head_sha`, `contract_sha256`,
`policy_sha256`, `previous_merge_base_sha`, `new_merge_base_sha`,
`previous_review`, `previous_accepted_at`, `changed_files`, `compared_files`.
`previous_review` preserves the complete canonical PASS and original identities.
`changed_files` is the sorted unique authored delta. Each sorted unique
comparison is exactly `{path, axes, previous_sha256, new_sha256,
previous_mode, new_mode}`, with sorted unique retained code/verification axes.
Git observes absence as null; absent, changed or unreadable non-prose blobs/modes
cannot retain PASS. Every nested hop and original envelope head is validated.
The CLI reauthenticates complete coverage and bytes both at admission and
observation. Changed contract/policy, missing previous PASS or tampering removes
the exception. Local-checks, omission audits, generated-integration receipts
and full current-head GitHub CI retain their independent exact-head gates.

## Machine interface

Take the current `obs.preflightPolicy` from lane `plan`. Its `sha256` binds
both the fixed contract and effective axes. Do not substitute the artifact's
own `sha256` (the implementation binding) for this policy digest.

Each new reviewer returns exactly `reviewer`, `agent`, `reviewed_head_sha`,
`preflight_sha256`, `verdict_signal`, `blockers`, `evidence`, and `observations`;
`preflight_sha256` equals
the effective policy digest.
`agent` must equal the registered target for that axis. New `record` review
successes carry this complete aggregate input with `ok:true`. Stored legacy
facts with the old five keys or six keys including `agent` retain full
head/policy/verdict/blocker validation and their original bytes and acceptance
bindings, including every retention hop; new inputs cannot use that path.
Stored envelopes with modern evidence must include both new fields and meet
all new requirements. Partial shapes and unknown keys are rejected.
`evidence` contains exact `{acceptance,locations}` entries: a non-empty
criterion identifier and a non-empty array of repository-relative `file:line`
locations. PASS requires at least one entry. Every verdict includes
`observations`, an array of non-empty strings (possibly empty), which never
changes the aggregate verdict or canonical blockers.
Assemble:

```text
{ head_sha, preflight_sha256, active_axes, reviews }
```

`aggregateReviewerGate(input, policy, retention?)` validates this payload.
`buildReviewFact(input, headSha, policy, retention?)` derives the persisted verdict; the
lead must not invent aggregate fields independently of the envelopes.
Only the CLI supplies the optional final argument from stored facts and Git.
The external four-key payload stays unchanged: `active_axes` is the full
effective policy and `reviews` contains exactly the fresh required envelopes.
Caller-supplied retention is rejected. Omitting the final argument preserves
the original exact-head behavior. `validateReviewFact(value, headSha, policy)`
accepts optional stored retention, validating fresh and retained coverage
without rewriting original reviewer heads or legacy facts.
Record the input through the CLI, which re-observes the policy and head.
The inline command is shown below. For a transfer append
`--review-delivery-authority <absolute-path>`; never put the authority in
`--value` or the reviewer envelope.

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs set-fact --root . --lane <lane.json> --issue <n> --kind review --head <sha> --value '<input-json>'
```

## Output and stop

Return `pass | block | needs-human-check`, the head and preflight binding,
effective axes, individual envelopes, and canonical blockers. Record the
review fact through `execute-lane`; it decides fix-back or publication.
An absent full local CI receipt or waiver is not a gate; applicable current-head
local failures still require fix-back, and omission is never a local CI PASS.
Do not push, create/update a PR, merge, or clean up. Review checkout cleanup
belongs to the lead's lane cleanup, not reviewer authority.
