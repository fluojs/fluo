# Fix-back review evidence

Run commands from the repository root; resolve file links relative to this reference.

## Implementation context and evidence routes

Supply review preparation's required `implementation` context with mode
`implement`, `fix-back`, or `resolve-conflict`, previous/current heads and the
accepted contract digest. For fix-back use the actual implementer Result's
`previous_head_sha` and `head_sha`. For an assertion-driven fix-back the lead runs
`node .agents/skills/execute-lane/scripts/workflow-preparation.mjs fix-back-red <input.json>`
in a separate clean reproduction checkout at that previous head. Supply the
post-head regression-test/necessary-fixture patch, focused command/argv and
assertion location; the command executes and writes full streams plus an
authenticated RED receipt into a new artifact directory. See review-head's
input and receipt keys. Pass its `{path,sha256,bytes}` as `fix_back_red`;
its nested artifacts resolve beside the receipt. Matching current-head GREEN
evidence must retain the same command and argv. Missing, altered, unrelated,
GREEN or setup-failure evidence stops with `input-preparation`,
`fix_back_eligible:false` before reviewers run. All axes receive identical RED
evidence in `common`. For a Changeset-only fix-back, omit `fix_back_red`:
preparation authenticates a single approved top-level regular Changeset addition
with stable `patch` intent for the public package whose root EN/KO README pair
changed in the prior head's authored diff. It emits identical
`common.fix_back_release_metadata` to all axes, never a test receipt. An
invalid supplied RED cannot select this route. The full authored diff,
focused checks, readable index, CI and release obligations still apply.
Ordinary implementation/conflict review needs neither form of evidence. This
limited lead reproduction authority belongs only to review preparation;
issue-implement's `leadAuthority` and every reviewer remain unchanged.

## Migration receipt EN/KO correction

For a migration receipt EN/KO correction, the lead may use the separate
[migration receipt evidence route](../../review-head/SKILL.md#migration-receipt-correction).
Select the producer from an independently approved clean checkout, never the
candidate. Run its `migration-receipt-capture.mjs` with a lead-owned input and
retain its returned receipt and observation references separately. The
supplemental profile uses a locally prepared pinned Linux/arm64 image, a Git
bundle of the exact candidate commit, and fresh, networkless, read-only
containers without host mounts. The host opens both stdout/stderr files.
For the operational profile, the independently approved producer's committed
dependency inventory must match the candidate. The producer fetches that
trusted lockfile's dependencies in a separate container build using the public
registry, empty user/global package-manager configuration and no lifecycle
scripts. Only then does the candidate receive its frozen offline install in a
networkless build. Candidate executions remain read-only and networkless;
the generated Vite cache directories use container-only tmpfs scratch, never
host mounts. Retain the actual dependency-fetch and candidate-build streams.
Do not mount the evidence root, private backup, credentials or Docker socket.
An unavailable pinned image or unsupported completion blocks this route.
This is a new supplemental execution, not a historical execution receipt,
host-local check, full local CI, or review verdict.

The lead selects `FLUO_MIGRATION_RECEIPT_AUTHORITY` outside the submitted review
input; it names the independently retained original native review delivery,
fix-back assignment and admission, current observation, approved exact paired
delta and supplemental capture. The review input supplies only
`fix_back_migration_receipt: { capture_id }`. Missing authority, changed bytes,
fixture evidence or an unrelated correction fails closed. Never derive the
authority file by copying the candidate's request. Native original review
delivery authenticates delivered bytes, not the original execution environment.
Keep unavailable original evidence and separately observed reruns distinct.
All original local receipts and CI-only obligations remain required.

## Biome lint-only correction

For a lint-only correction to one modified authored test file, set
`fix_back_biome: { previous_checkout, failure: { file, line, rule } }` on the
`review` input. Do not supply a test RED or an output report. Review preparation
uses the preparer's installed native Biome platform package and one
fixed lint command against the two clean exact-head checkouts. It requires the
same committed self-contained `biome.json`, one matching error before, no
error-level diagnostics after, and an ordinary passing focused receipt for the original
`pnpm lint`. It binds the runner bytes, heads/trees, rule, and streams in
`common.fix_back_biome`. Unsupported or invalid evidence is `input-preparation`,
not permission to substitute another review route. The authored diff and all
other focused and remote CI obligations remain unchanged.

## Unchanged existing tooling Vitest assertion

For an existing, unchanged `tooling/**/*.test.ts` assertion, the lead may
instead capture the bounded
[unchanged existing tooling Vitest comparison](../../review-head/SKILL.md#unchanged-existing-tooling-vitest-assertions).
Use one fixed installation of the explicit, approved Vitest version observed
for the blocker for both clean exact heads, one independent pair per selected
test, no test patch, and pass the `fix_back_existing_vitest` proof reference
to `review`. The comparison proves assertions in the shared preparer
environment, not either head's installed graph. Also supply the accepted
local `pnpm install --frozen-lockfile` focused receipt from a separate clean
current-head installation checkout. Keep any supported leading `PATH=...`
assignment in the exact approved command string. Admission authenticates it
before replay;
neither a prior CI failure nor a claimed focused pass can supply the pair.
Any graph comparison needs separate per-head installation and resolution
evidence. Keep normal focused checks and CI.

## Missing-directory test assumption

For an explicitly scoped correction of an existing tooling test's stale
missing-directory assumption, use the separate
[missing-directory test-assumption correction](../../review-head/SKILL.md#missing-directory-test-assumption-correction)
route. Before dispatch, preserve the original CI/local failure and reconcile
the specific test path, original assumption, required assertions and
full-file focused check in preflight. The lead captures the original
unprojected previous test and corrected committed test on separate clean
exact heads using `fix-back-test-assumption-vitest`. The entire
previous-to-current delta is one approved modified regular tooling test;
the previous selected body must authentically fail with `ENOENT`/`scandir`
against its declared absent top-level directory, and the same corrected
selection must actually pass. Supply `fix_back_test_assumption_vitest`
and the independent frozen install and full-file suite receipts to review.
Admission replays both runs. This proves only the test-assumption correction,
not product or projected assertion RED; reviewers independently verify that
the owner topology really changed and all existing assertions remain.
It neither clears an unrelated CI failure nor allows other runtime errors,
test-only deltas, new coverage, or a reduction of focused/remote checks.

## First assertion after a review finding

Use this **prospective** preparation only for a canonical `review-block`
on the unchanged issue branch, before dispatch or product edits, when
the original checks passed and **no regression has yet been run** for
these code defects. A reviewer found a problem; the BLOCK is not a failed
test. Preserve the original review return, plan, passing checks and incident
separately. If a failure was already observed, including an earlier attempt
whose logs are gone, use [historical preservation](#preserve-historical-red-before-dispatch)
instead. Never re-create a missing original, move a branch back, or replay a
fixed candidate to claim a pre-fix observation.

Example: #4406's SSE code review blocked despite passing original tests.
Keep those passes as passes. On that reviewed HEAD, select the new packages
Vitest regression that exercises the reported SSE behavior, not a test that
merely checks setup or times out waiting for a frame. Use the actual first
assertion line in the proposed file. For two independent findings in one
file, keep **both** tests in one patch; run each full test name separately,
bound to its own original signature. This example makes no claim of a
historical RED or resolution of that issue.

1. Lead: confirm `plan` still selects `fix-back` for `review-block`, the
   registered implementer is available, the assignment is clean, and the
   accepted scope covers every path. Keep the complete plan (including
   `obs.facts.review`) and the reviewed test-only diff in durable owner
   `.omo/` storage. As **review preparation only**, inspect the proposed
   tests and necessary fixtures in a separate disposable draft checkout at
   that SHA. No correction, runner/config changes, weakened assertions,
   product mutation, commit or issue-checkout edit. Stage only the reviewed
   files there and retain the full bytes of
   `git diff --cached --binary --full-index --no-renames`. Approve the
   precise digest, commands and assertions, not just paths. If the accepted
   scope, role, available clean setup or blocker set is unsuitable, stop;
   this route requires all blockers to be eligible unresolved product defects
   from registered code or contract reviewers. Keep each original reviewer
   and signature. Missing coverage alone is not a product defect.
2. Prepare a different **clean**, detached, owner-controlled checkout per
   selection (`git worktree add --detach .worktrees/<unique-name> <reviewed-sha>`).
   No ignored inputs except approved `node_modules`. Use physical absolute
   paths. Keep the issue checkout idle. For packages Vitest, check the
   inherited lead PATH **inside** dev-env: the workspace closure defaults
   to `npm` unless `npm_config_user_agent` or `npm_execpath` selects `pnpm`
   or `yarn`. Package scripts also need `node`, `pnpm` and the installation's
   executable `.bin/babel` and `.bin/tsc`. Append approved missing tools to
   PATH there without replacing Node. Do not prepopulate ignored `dist` or
   report files; global setup can generate them during execution.
   Run from the trusted root, with the normal lead environment:

   ```sh
   prep=.agents/skills/execute-lane/scripts/workflow-preparation.mjs
   node "$prep" fix-back-first-red <first.json>
   ```

   `first.json` has exactly `version:1`, `stage:"fix-back-first-red"`,
   `wrapper` (unchanged `implement` preparation wrapper for this fix-back,
   **not** its output), `observation` and `regression_patch` (root-relative
   `.omo/` `{path,sha256,bytes}` references to plan and approved diff), and
   `selections` in blocker order. Each item is exactly
   `{signature,checkout,command,argv,failure:{file,line,test}}`. Use the
   [canonical packages Vitest argv and quoting](../../review-head/references/projected-assertions.md)
   or `[process.execPath,"--test","--test-reporter=tap","--test-name-pattern=^lower$","regression.test.mjs"]`
   with `node --test --test-reporter=tap '--test-name-pattern=^lower$' regression.test.mjs`
   for the `lower` Node example in `workflow-preparation.test.mjs`.
   Use the actual absolute `process.execPath` for either runner. Select
   exactly one test per run. No alternate runner or shell.
3. Retain `.omo/fix-back-first-red-<issue>-<previous-sha>/` unchanged.
   `approved.json` precedes execution. Each numbered directory holds the
   exact projection, observation, streams and successful assertion proof;
   Vitest also retains its report and private completion. The aggregate
   `receipt.json` exists only after **all** selections produce named
   test-body RED. A pass, wrong frame, setup failure, dirty checkout,
   unsupported runner or incomplete execution is `input-preparation`,
   `fix_back_eligible:false`. Keep the evidence and unresolved BLOCK,
   stop and escalate; do not delete the directory to retry. Only the
   [pre-collection case below](#one-pre-collection-setup-reentry) permits
   a separate first assertion attempt. No lane write,
   retry grant, cleanup authority or prospective GREEN is implied.
4. Re-plan and run ordinary `implement` with the same wrapper. Give the
   registered `fluo-issue-implementer` the approved patch bytes, digest and
   selections as prompt context only. It applies the identical tests in
   the assigned checkout, fixes only those blockers and returns the normal
   Result. Require independent `implement-result` and all ordinary checks.
5. For each finding run normal `fix-back-red` in a **new** previous-head
   checkout and `fix-back-green` in a separate clean corrected checkout
   (both Node TAP and packages Vitest here). Use identical command, argv,
   failure and complete patch; retain each Vitest checkout and its seal.
   Use a unique RED directory inside the review artifact root, and that
   root itself for GREEN (command-specific paths are returned). Pass
   `fix_back_first_red` as the original **repository-root-relative** receipt
   reference, `fix_back_red` as an ordered **array** of review-root-relative
   replay receipt references, even for one finding, and all GREEN receipts
   in `required_checks`/`evidence`. The original BLOCK fact, full committed
   test/fixture delta and each selection must match. Keep both original
   and replay Node TAP checkouts through admission. Only this route's TAP
   replay receipt adds `capture_checkout`: the first assertion frame must
   identify the exact regular file and line in that execution's checkout,
   not a matching suffix or later caller. The current plan's BLOCK head
   determines the obligation even if a wrapper supplies another ancestor.
   When the engine requires base integration after the fix, record the
   integration normally. Keep `fix-back` and the original BLOCK head in
   the review binding; replay, GREEN and focused checks name the final
   merge head. Only an exact clean two-parent merge of the fix and tracked
   upstream qualifies. The complete test delta must match both before
   integration and against the blocked head merged with that same upstream.
   A conflict, extra edit or missing product correction stops admission.
   Delivery reopens `common.fix_back_first_red.reference`, each ordered
   `common.fix_back_red` entry's `{reference,receipt}` and its one matching
   GREEN command. Keep the GREEN streams and Vitest seals through admission.
   A matching count alone is not evidence. Do not omit an unsuccessful pair.
   Reviewers get all originals and pairs; only fresh
   independent review and the remaining gates can advance the issue.
   Outside this route, retain the historical single-reference format.

### One pre-collection setup reentry

Only the lead may approve this after inspecting the original `approved.json`
and complete `0/`, confirming the sole failed run stopped in Vitest global
setup **before any module, suite or test**, and independently checking the
repaired environment. A log message alone is not evidence. Preserve the
original detached projection and its ignored reporter output. No incomplete
streams, missing private completion, other run, assertion, or ambiguous failure.
Re-plan and confirm the identical unresolved BLOCK, accepted contract, reviewed
head and clean idle assignment. Stop if anything changed.

From the trusted root, use the same approved tool checkout and Node path as
before (including the exact absolute reporter argv). Read the digest without
running tests or writing evidence:

```sh
prep=<absolute-approved-tool-checkout>/.agents/skills/execute-lane/scripts/workflow-preparation.mjs
original=.omo/fix-back-first-red-<issue>-<previous-sha>
node --input-type=module -e 'import {pathToFileURL} from "node:url";
  const {readFailedSetup} = await import(pathToFileURL(process.argv[1]));
  process.stdout.write(readFailedSetup(process.argv[2]).sha256 + "\n")' "$prep" "$original"
```

After explicit approval, copy the original request into a **new** input,
replace only each `selections[].checkout` with a fresh clean detached checkout
as in step 2, and add `setup_reentry:{"approved_by":"lead","sha256":"<digest>"}`.

Only if the original `failure.test` was the exact space-joined Vitest runner
title instead of the nested reporter `fullName`, inspect the suite titles and
expanded case names in the original projection. The lead must explicitly
approve each corrected `selections[].failure.test` in the new input, e.g.
`range (v1.0) > check lower`. Add `reporter_names` **inside** `setup_reentry`
for exactly the corrected entries in blocker order:

```json
{"approved_by":"lead","sha256":"<digest>","reporter_names":[
  {"signature":"lower","full_name":"range (v1.0) > check lower"}
]}
```

Use distinct exact names and signatures. The title components must reconstruct
the original space-joined title and its literal escaped `^…$` pattern. Stop
on ambiguous boundaries. Never edit the original evidence, command, argv,
file, assertion line or patch. Use the approved reporter name unchanged for
both `fix-back-red` replay and `fix-back-green`; the proof compares it exactly.

Run `node "$prep" fix-back-first-red <new-input.json>` once. Exclusive
`setup-reentry/` creation consumes the attempt even if it fails. Never remove
or replace it. The original `approved.json` and `0/` stay unchanged. Only
all named assertion REDs can create the usual top-level `receipt.json`.
Continue at step 4 with that reference; keep both histories through delivery.

## Preserve historical RED before dispatch

At the first observation of a regression, and no later than before assigning
its projected assertion-driven fix-back, the lead verifies recoverability of
the historical RED inputs and observation: actual prior HEAD and tree, original
canonical blocker or failure source, complete test-only/necessary-fixture patch,
supported runner, exact named selection, command and argv, body assertion's
first source file and positive line, actual exit/signal and full stdout/stderr.
Read the referenced files and preserve their bytes in lead-owned durable
evidence storage outside disposable issue, reproduction and review worktrees
and cleanup-targeted temporary paths. Link them to the existing retrospective
incident's lane/issue/head and event/source reference; see
`../../retrospective-lane/SKILL.md#continuous-work-unit-recording`.
Recording a path whose target will be deleted is not preservation.

This pre-assignment check preserves already observed RED and establishes
whether the existing canonical capture can be performed after correction.
It does not certify a corrected HEAD or GREEN that does not exist yet.
If required evidence cannot be recovered within existing authority, withhold
the assignment and report `input-preparation`, `fix_back_eligible:false`.
Do not substitute present-day diagnostics for historical observation.
After correction, verify the preserved complete projection matches the
actual committed test/fixture delta between the implementer Result's
`previous_head_sha` and `head_sha`, then obtain canonical RED and identical
selection/command/argv GREEN as specified in [Vitest GREEN and authenticated collection](#vitest-green-and-authenticated-collection) and `review-head`. Node TAP
retains its existing command forms. Packages Vitest uses only the fixed
installed entrypoint, packages project, one projected test file/name selection,
approved reporter and output path, and bounded worker options specified in
`../../review-head/SKILL.md`. Authenticate that entrypoint relative to the
actual execution checkout before spawn, and to the corrected review checkout
when authenticating GREEN. Both must resolve to the preparer's approved
installation; the repository root does not need its own `node_modules`.
Good: separate reproduction/review worktrees link to that installation.
Wrong: trust the root's valid installation while a checkout resolves another
entrypoint. Unsupported regressions stop in preparation;
they do not require a duplicate implementation in another test runner.

## Vitest GREEN and authenticated collection

For Vitest, use `workflow-preparation.mjs fix-back-green <input.json>` on the
corrected review checkout and pass its returned receipt reference as the
matching focused evidence. Both captures retain the approved reporter's output
as `test_results:{path,sha256,bytes}`. Use a fresh corrected checkout or archive
the previous ignored capture files before a separate run; capture never
overwrites them. Both reports must authenticate
the reporter implementation and prove the selected test ran exactly once.
Only one RED body assertion at the first valid source frame is accepted.
The approved runner traces the test callback after fixture setup, including
assertions after awaited I/O. Setup/module/suite/hook/fixture/unhandled/runtime
errors, unrelated/multiple failures,
wrong file/name/line and incomplete reports fail closed. Successful hooks and
error words in assertion values do not invalidate an assertion. GREEN must
contain the same actually passing selection, with no remaining runner errors.
Substituted executable/entrypoint/reporter/behavior options, stdout lookalikes
and pass-only receipts are not execution proof. Existing binding, complete
patch, raw-stream and final-freshness checks still apply to every axis.

Reserve runner fd 3 as a separate collector pipe for both RED and GREEN
(`stdio:["ignore","pipe","pipe","pipe"]`). The reporter includes the collector's
per-run ID and writes the same bytes there only after its exclusive output-file
write succeeds. GREEN retains both channels and the exact receipt; admission
rechecks them against the independently retained capture in the corrected
checkout. Keep stdout/stderr separately. A worker's lookalike file cannot
replace the completion channel. See review-head for the exact collection
contract.

## Test-only executable fix-back

Classify the **original unresolved findings** before assigning work. If every
finding is a verification request for missing tests of already-correct behavior,
use [verification coverage](verification-coverage.md). Explain which contract
each assertion protects and what failure it would detect. If the behavior is
wrong, uncertain, or a product correction is also required, do not use that
route. A failing product assertion is not a coverage gap.

If the maintainer has separately selected a test's failure mode as the
subject of an unresolved code BLOCK, use the
[timeout-to-assertion comparison](test-sensitivity.md) only within its
approved scope. This is not assertion RED, extra coverage or a fallback
for an unsuccessful product proof. Otherwise the following rules apply.

Before assignment, follow [historical RED preservation](#preserve-historical-red-before-dispatch).
For review, apply the matching [capture and admission route](#implementation-context-and-evidence-routes),
including [the authenticated Vitest collector](#vitest-green-and-authenticated-collection)
when using projected Vitest evidence.

Classify the complete actual Git delta between the implementer Result's
`previous_head_sha` and corrected `head_sha`, not the submitter's label.
Test/fixture-only changes do not qualify for different evidence except
for the explicitly bounded routes documented here. Mixed,
runner/configuration or build-input changes, and uncertain classifications
remain subject to the existing gate.

For projected assertion evidence, in a separate, initially clean worktree at that actual `previous_head_sha`,
project only the complete regression-test and necessary fixture changes from
the corrected head. If the named test passes there, the test-only fix-back
cannot proceed: it has not shown that the blocker is reproduced on the
previous head or that the fix-back corrected it. For a regression that does
reproduce, require the supported runner's genuine failure in the named test
body at the required source location and an actual pass of that same
selection on the corrected head with identical command and argv. The pinned
verification base, a product-mutated checkout, a different runner, and setup,
hook, import or runtime failures cannot supply canonical RED.

The lead owns this preparation decision and retains both observed commits and
trees, the complete projection patch, exact runner/selection/command/argv,
outcomes and full raw logs with their provenance in existing work-unit
evidence. If replay is needed, retain the original observation and each new
execution separately, including source, HEAD, outcome and full streams.
Current diagnostic output, mutation failures, a different head, setup/hook/
import/runtime failures, a projection PASS, clipped output or missing original
evidence cannot substitute for the historical assertion RED. Before authorized
cleanup, reopen the retained files and references and verify the original and
subsequent observations remain linked and readable. Neither preservation nor
successful capture grants cleanup authority; later review/CI success does not
overwrite the original failure. The existing #4317 and #4491 admission rules
remain unchanged; #4258's unrecovered historical RED is not retroactively
certified and its original blocker is not thereby remediated.
Keep a previous-head projection pass as that observation, not a
RED receipt. If a product mutation is used to diagnose test sensitivity,
retain its checkout identity, mutation patch, outcome and logs separately as
diagnostic evidence; verify restoration and keep the corrected review checkout
clean. Mutation failure proves neither previous-head RED nor blocker
remediation and cannot substitute for review PASS.

If the previous-head projection passes and required evidence is unavailable,
stop before reviewer dispatch. Report the evidence gap as `input-preparation`,
`fix_back_eligible:false`, not a new product verdict or fix-back retry. Preserve
the original required canonical blocker's identity, evidence and unresolved
status separately. Refer it and the retained observations to the maintainer for
blocker/scope adjudication; return to preflight if approved scope must change.
Do not mark the blocker remediated or treat the work as complete, reviewed or
publishable on this evidence. Local Result admission does not satisfy this gate.

Only independently extra coverage may be separately approved and scoped as
ordinary implementation, after original acceptance and review are satisfied
without that coverage or mutation evidence and no required blocker remains.
Do not relabel the existing fix-back, waive evidence, or substitute another
proof for an invalid supplied projection. The unchanged tooling comparison
cannot admit a changed selected test file. The bounded [Changeset-only Git evidence](#implementation-context-and-evidence-routes) does not apply to tests or fixtures.

### Approved persisted-identity coverage proof

The separate persisted-identity route requires an explicitly accepted criterion
for the first observation of `observeResumeRelease`'s persisted
`followupDispatch.identity` guard. The original code BLOCK must concern missing
coverage, not defective product behavior, and the retained user decision must
authorize healthy PASS plus removal of that guard only. The lead authenticates
the original review, prior contract and unresolved blocker, replacement
contract and actual fix-back assignment; an absent proof or a worker's claim
does not authorize the route.

After the actual corrected commit and Result, the lead independently inspects
the exact committed preparation implementation before invoking it. Use
`workflow-preparation.mjs fix-back-persisted-identity-coverage <input.json>`
with exactly `version:1`, `stage:"fix-back-persisted-identity-coverage"`,
absolute `root`, separate clean current-head `checkout`, new `artifact_root`
outside that checkout, `accepted_contract_path`, `issue`, `contract`,
`implementation`, `authority` and `failure:{file,line,test}`. The `authority`
object has five normal root-relative `{path,sha256,bytes}` references in
owner `.omo/` storage: `assignment` (official prepared implement input),
`lineage` (retained original BLOCK lineage), `review` (original native return),
`decision` (explicit user selection), and `original_contract` (prior accepted
contract). Use the actual first mismatched-identity assertion line in
`workflow-preparation.test.mjs` and its full named test
`implementation recovery: clean unchanged no-Result assignment can resume`.

Capture selects the exact approved Node TAP command, records healthy PASS and
guard-only removal assertion FAIL with separate streams, commits/trees,
complete authored delta, test projection, source/test bytes and modes, runner,
mutation, and restored clean checkout. It never edits the assigned checkout
and does not change the original BLOCK or authorize cleanup. Keep this
isolated checkout and all append-only evidence available until admission.
The initial previous-head projection PASS remains diagnostic, not RED.

The review wrapper's `fix_back_coverage` is the normal artifact reference to
the captured `receipt.json` under its evidence subdirectory. It is mandatory
**in addition to** `fix_back_red` for the separate executable admission
regression (`review preparation: approved coverage-only proof is required and
authenticated`), with matching current-head passing focused named commands.
The mixed delta is not test-only. No other fix-back route may substitute
either proof, and a coverage reference without the accepted criterion is
rejected. Common/readable transfer carries both authenticated proofs to every
fresh axis. The original BLOCK stays unresolved pending independent fresh
review and the normal exact-head gates.

If that review blocks a later executable defect before the coverage
correction passes, recapture coverage on the new HEAD. Keep the original
assignment, decision, blocker and original-to-current coverage delta; its
starting commit must be an ancestor of the new fix-back's previous commit.
The separate executable RED/GREEN uses the actual later previous/current
pair and the later defect's assertion, not the initial admission selection.

Once the observed `facts.review` is a fresh canonical PASS under the same
policy on the previous commit or its ancestor, the bounded obligation is
complete. Later conflict resolutions use ordinary review; later fix-backs
still require their own remediation evidence. If a later BLOCK replaces
that PASS, retain the canonical plan observed **at the passing head after
recording review** and supply its `{path,sha256,bytes}` artifact reference
as `coverage_completion` in the review wrapper. Its lane, branch, worktree,
issue, accepted contract, policy, observed review and stored fact must agree,
and Git must establish
PASS → distinct superseding BLOCK → previous implementation head ancestry.
Neither a prepared coverage receipt nor a completed implementer Result is
a substitute. No previous review supplies a verdict for the current head.

### Capture boundaries

Preserve the first failing invocation in a fresh artifact directory. The
exclusive projection input (including the original test patch) precedes
execution. Its observation records exit, signal and both raw streams before
adjudication. Neither file is a RED receipt: only the runner-specific assertion
check can issue one. A mutation that measures guard coverage cannot stand in
for a missing historical failure. Never reconstruct the original from a later
head; report the missing evidence and retain the unadmitted observation.
