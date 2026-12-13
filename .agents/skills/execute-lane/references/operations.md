# Execution operations

Run commands from the repository root; resolve reference paths relative to this file.

## Files and intake

- `../scripts/lane-v4.mjs`: pure next-action engine.
- `../scripts/lane-v4-cli.mjs`: observation, validation, and persistence.
- `.omo/lanes/<lane-id>.json`: default execution state.

Run commands from the repository root using the full script path:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs init --from-lane-v2 .omo/ledgers/<lane-id>.json
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs plan --root . --lane <lane.json> --issue <n>
```

The v2 ledger supplies the lane id, base, confirmed issues, dependencies,
merge grant and approved `retry_policy`. Its source path and byte digest remain
provenance. External issue dependencies are rejected. Read predicted conflicts before dispatch.
Hand-initialized lanes need an explicit merge grant; importing a ledger does
not authorize expanding its issue set.

An imported `retry_policy` must contain exactly `retry_count_is_terminal`,
`max_same_failure_repeats`, `max_wall_clock_minutes` and
`stop_on_child_contract_error`. The terminal flag is boolean and the stop flag
is exactly true. Both limits must be positive integers, or both null with the
terminal flag false. Invalid policies raise `TypeError` before any lane is
created. The pure engine applies the same validation before handling any result;
a missing or nonnumeric bounded limit never becomes unlimited retries.

`init` prints the execution state path. A historical v2 plan can still be
imported from `.omo/lanes/`; when that plan occupies the target filename, its
initial execution state goes under `.omo/lanes-v4/` instead. Nothing is moved.
`init` rejects an existing lane file in either location, preserving its bytes.
Resume it with `--lane` pointing at the existing v4 state, not the v2 plan.
State writers
(`add-issue`, `record`, `record-review-preparation-blocker`, `set-fact`,
`approve-merge`, `approve-cleanup`, `clear-blocker`) serialize the entire
read/validate/update operation with a per-file exclusive lock and publish complete
JSON atomically. Readers can continue during a write. Node's built-in SQLite
holds an OS-owned write transaction on the persistent `.lock` file, with a
60 second contention timeout that fails without changing lane state. The OS
releases a killed writer's ownership, so subsequent writers recover without
deleting the lock file or stealing ownership from a live process. Concurrent
recovery contenders serialize through that same OS lock; no PID reuse or
elapsed-time guess determines ownership. Lane data remains JSON, not SQL.

### Adding an issue to a running lane

Obtain explicit membership approval naming the target lane and one already
registered issue. The lead records the reason supplied with that approval:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs add-issue \
  --root . --lane .omo/lanes/my-lane.json --issue 1234 \
  --reason "Follow-up discovered while verifying the lane"
```

Use `.omo/lanes-v4/<lane-id>.json` instead if that is the existing execution
file. The file must be v4 state within the root repository. The CLI resolves
the repository from its `github.com` Git `origin` and performs a read-only
GitHub lookup. A closed or missing issue, PR, mismatched identity, failed
observation or duplicate membership rejects the request without changing lane
state. Do not create an issue, edit the v2 source, or rerun `init`.

For legacy v4 state with no stored repository identity, the first successful
`add-issue` binds subsequent admissions to the repository in its receipt.
Every later addition must match all existing addition receipts
case-insensitively. Changing the checkout's `origin` does not rebind the lane.
A conflicting repository or malformed prior receipt rejects the addition
under the same write lock without changing the execution file.

One atomic write adds the member and its `addition` receipt (reason,
observation time, repository, issue number, URL, observed state, title/body
digest, and monotone admission sequence). Existing entries, dependencies, and
planning evidence remain intact.
The new member has no dependencies, completed stages, review evidence, or
inherited merge or cleanup grant. Run ordinary fresh preflight even if a
branch, worktree or PR already exists. Admission does not replan existing work:
it changes no stored dependencies, grants, or approved scope. In opted-in lanes,
the normal live [overlap and ancestry rules](integration.md) still apply.
An added issue externally closed or merged after any accepted preflight
continues terminal handling after an issue-body edit. An edit on an issue
with live work still requires a current preflight. Both paths require fresh,
repository-bound observation; cleanup remains a separate approval.

For an added member, the admission repository pins issue, PR, CI, and
retrospective lookups independently of `gh`'s default repository. The root
checkout's GitHub `origin` must still match that repository. For preflight,
take the current issue URL, title, and body from `plan`'s `obs.issueData`,
and use its `obs.issueSha256` for the contract binding. Do not dispatch on
`observation-failed`. For operator GitHub checks outside the CLI, use
`--repo github.com/<obs.repository>` with issue/PR/run commands and explicit
`repos/<obs.repository>/…` endpoints with `gh api --hostname github.com`.

For an added issue, obtain separate issue-specific approval before
`approve-merge`. After an observed merge, `request-cleanup-approval` means
do not delete any worktree or branch. Obtain separate explicit approval for
cleanup of that issue, then run:

```sh
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs approve-cleanup \
  --root . --lane .omo/lanes/my-lane.json --issue 1234
```

This records a grant for both the admission repository and the issue's
currently observed merged PR number; it does not delete anything. Re-plan
and act only on `cleanup` for that repository and PR together. A previously
recorded PR number alone does not authorize cleanup for an added member.
Original members retain their existing approval rules.


### Registered dispatch and admission

Use the returned `dispatch` as the native task route (`subagent_type`), with
`run_in_background: true`. `preflight` selects `fluo-issue-preflight`;
`implement` and every `fix-back` select `fluo-issue-implementer`. A `review`
decision maps each effective axis to `fluo-contract-reviewer`,
`fluo-code-reviewer`, or `fluo-verification-reviewer`. Review preparation puts
the same route on `reviewers[i].dispatch`, leaving `common` identical.
Retrospective analysis selects `fluo-retrospective`. These six agents are
registered in `.omo/omo.jsonc` and read their own role reference first.
`../scripts/dispatch-targets.mjs` supplies routing values, shared registration
reading and validation. The JSONC configuration and its own `agents` map must
be plain objects. A registered name is an own key with a plain-object definition
(including null-prototype maps); inherited keys never count. Missing, unreadable
or structurally invalid registration produces `dispatch-registration-unreadable`.
A missing or invalid agent entry produces `dispatch-target-unavailable`. Both
are typed input-preparation blocks with `fix_back_eligible: false`.

Observation stays independent of registration: `plan`, `plan-all` without
`--with-retro`, and `watch` while work remains keep working with unreadable
configuration. Their intended `dispatch` metadata is not an availability check.
Preparation, success admission and a new retrospective analysis request validate
registration. When every issue is done, `watch` can therefore exit nonzero with
the typed JSON block while preparing `RETRO-READY`; readable registration retains
the existing output and exit behavior. Existing retrospective reports remain
reusable without reading registration again.

The lead binds actual child routing to the new `record` success wrapper:
`{ok:true, agent:"fluo-issue-preflight", ...}` or
`{ok:true, agent:"fluo-issue-implementer", ...}`. Keep the preflight artifact,
implementer `Result`, and effective policy digest unchanged. Review `record`
successes include `{ok:true, head_sha, preflight_sha256, active_axes, reviews}`;
every new envelope includes the assigned `agent`, `evidence` and `observations`.
Evidence entries identify checked acceptance with repository-relative
`file:line` locations; a PASS without evidence is rejected. Observations never
affect the aggregate verdict. `set-fact --kind review` applies
the same strict new-input admission. Missing, wrong-axis, unregistered, or
category substitute identity cannot record success. Keep raw failures as
retrospective evidence under the existing retry contract. Independently bind the
actual `taskId` returned by each native background spawn to the lane, issue,
stage (and individual review axis). Follow
[native stage lifecycle capture](retrospective.md#native-stage-lifecycle-capture)
while the child is live and again after settlement or interruption. Telemetry
is best effort: result admission and retries never wait for it.

If a target is unregistered or cannot run, do not use a category worker.
Record the lead's observation as
`{ok:false,error:{kind:"input-preparation",code:"dispatch-target-unavailable",
subagent_type:"<assigned target>",fix_back_eligible:false}}` for that phase.
This parks it as `input-preparation` without an implementation retry; restore
the route and clear that phase's blocker before planning again. It is never a
reviewer product BLOCK or an implementation fix-back.

Stored canonical review facts with the old five or six envelope keys retain their original validation,
content, `accepted_at` and local-check/waiver bindings. Only stored-fact reading
allows these legacy shapes; new `record` and `set-fact` inputs require identity
and both new arrays. Legacy `previous_review` remains unchanged in every
retention hop; partial modern fields and unknown keys are rejected.
Dispatch metadata never enters accepted preflight or effective policy digests.

`obs.reviewRetention` is derived solely from canonical stored PASS plus Git:
both merge-bases against immutable origin/base, both `--no-renames -z` authored
diffs, their union intersected with the head delta, and raw non-prose blob
SHA-256/mode comparisons. The full policy/floor/digest remain unchanged;
`freshReviewAxes` and review dispatch describe only fresh work. Contract is
always fresh. Closed explanatory-role classification excludes instruction,
governance, generated and machine-read Markdown. Unreadable or uncertain
observation means no reduction. `record --phase review` and
`set-fact --kind review` use the same derived proof and reject caller claims.
Stored optional `retention` follows the exact shape in `review-head/SKILL.md`,
preserving original PASS, identities, acceptance time, comparison coverage and
every nested hop. Observation reauthenticates it against Git. Preparation
independently checks fresh dispatch and complete evidence. New-head local
checks/waivers and full remote CI are never inherited through retention.


### Workflow input preparation

`../scripts/workflow-preparation.mjs` is the runnable preparation entry, not
another orchestrator. Before the preflight child, run its `preflight` mode and
pass the authenticated source-footprint sidecar into that stage. After the
existing engine returns `review`, materialize the exact-head checkout and run
its `review` mode with fresh observations, complete authored diff and the
accepted focused-evidence inventory. The schemas and artifact references live
in `../../issue-preflight/SKILL.md` and `../../review-head/SKILL.md`; executable
validation lives in the preparation source. Reuse the accepted contract and
canonical `obs.preflightPolicy`; do not alter engine actions or ledgers.

The unchanged `review <input.json>` command selects bounded file transfer when
the actual inline output would exceed 49,999 UTF-8 bytes or 1,500 lines.
Small inputs keep the original prepared JSON and need no new argument or
decoder. For `kind:"review-transfer"`, preserve the returned transfer reference,
binding and absolute artifact root and pass the identical transfer to all
selected axes with their returned registered dispatch routes. Before dispatch,
use `review-read` to authenticate the manifest and complete unit inventory.
Each reviewer must read every ordered unit without clipping before judging.
The complete protocol, fixed per-file/total limits, manifest authentication,
reader input and reconstruction are in
`../../review-head/SKILL.md#bounded-complete-review-transfer`.
Preparation retains its actual output in the trusted root's ignored
`.omo/review-delivery/<issue>/<head>-<policy>.json`; do not synthesize or edit
this file. Neither preparation nor successful producer-side `review-read`
proves a reviewer received evidence. For transfers, pass the independent
`--review-delivery-authority` described in the protocol to both review writers
before revoking the grant. Keep the original successful sibling records and
repeat only the failed assignment on identical bytes; changed bindings cannot
reuse them. Preparation writes no lane facts or Git changes. It
rechecks accepted contract and checkout/base freshness after retaining them.
Transfer failures are non-fixable `input-preparation`, never product blockers
or partial review success. Preserve the original accepted contract, canonical
plan, source footprint and caller searches, complete authored diff,
implementation/fix-back evidence, required checks, receipt inventory, raw stdout/
stderr and packed evidence admission; transfer does not replace any of them.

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
selection/command/argv GREEN as specified below and in review-head. Node TAP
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

### Test-only executable fix-back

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
cannot admit a changed selected test file. The bounded Changeset-only Git
evidence above is unchanged and does not apply to tests or fixtures.

#### Approved persisted-identity coverage proof

The sole additional coverage-only route is an explicitly accepted criterion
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

### Implementation and review input details

New `preflight` inputs require complete `caller_searches` at the pinned base;
the preparer authenticates repository-wide fixed-argv Git results, including
tooling and governance fixtures. The read-only child returns `contract_input`
and rationale, without a digest or dispatch identity. Run
`workflow-preparation.mjs finalize-preflight <input.json>` with exactly
`{version:1,stage:"finalize-preflight",root,footprint,contract_input}`.
The raw authenticated footprint binds the same issue/issue digest/base.
`contract_input` excludes `sha256`, `dispatch` and `agent`, and declares one
`validation_requirements` entry per validation string. Success returns
`{status:"prepared",kind:"preflight-contract",contract}` without registration
or writes. The lead records this artifact with child identity outside its digest.

Before each fresh implement or fix-back dispatch, run `workflow-preparation.mjs implement
<input.json>` with exactly `{version:1,stage:"implement",root,
accepted_contract_path,contract,input}`. Use absolute repository root and
authoritative accepted-contract path, the complete accepted contract and the
unchanged issue-implement Input. It checks contract equality/binding, realpaths,
Git common directory, exact branch/starting HEAD and clean status. PR remote
observation stays with the lead. Success returns `{status:"prepared",
kind:"implement-input",dispatch,input,contract,prerequisites,execution}` using
the registered implementer for either input mode. On Linux, `execution` is
`{profile:"managed-linux",marker}` and preparation exclusively reserves
the exact assignment's managed requirement in `.omo/managed-execution/`.
Repeated preparation before binding returns the same marker; a changed Input
or an already enrolled assignment blocks rather than replacing the reservation.
Do not dispatch without the marker, or admit a prepared but unbound assignment
using legacy process observation. On other hosts `execution` is
`{profile:"legacy"}` and existing observation rules apply.
The `implement-inspect` command retains the original read-only prerequisite interface
for historical evidence and diagnostics; it is not the fresh dispatch entry.
For a fresh prospective recovery original, prepare dispatch before opening
recovery; `open` retains the reserved managed profile and returns both
required markers. Historical recovery keeps its original observation profile.

Immediately after an implement or fix-back child returns, before any success
`record` or review preparation, run `workflow-preparation.mjs implement-result
<input.json>`. Always run it, including when no Result was returned. Its exact
wrapper is `{version:1,stage:"implement-result",root,accepted_contract_path,
contract,input,result}`. Paths are absolute; contract and Input are unchanged;
`result` is the original version 1 Result or `null`. API callers use
`prepareImplementResult(wrapper)`. Do not run starting-HEAD preparation again
on a newly committed implementation.

The read-only gate authenticates accepted-file equality, issue/preflight,
worktree realpath/common repository, branch, starting ancestry and current HEAD.
It compares the nonempty committed diff and approved scope against changed_files,
rejects staged/unstaged/untracked residue, and observes running commands using
the bound managed profile or the legacy observer. The latter uses actual cwd
and system-wide parent relationships. On macOS it uses `ps` and
`lsof`; on Linux it uses `ps` and `/proc/<pid>/cwd`. Cwd roots cover the current
effective user's commands, with descendants attributed through the full process
table even when they change directories. Run the lead and child under the same
user. Paths use component boundaries; sibling worktrees are excluded. The
checker itself is excluded. Missing cwd for a still-live process, failed tools,
unreadable observations and unsupported platforms fail closed, never as an
empty process list. This is a point-in-time observation, not a process lock.

Linux only: a host administrator can install the reviewed `scripts/fluo-cwd-check`
at `/usr/local/libexec/fluo-cwd-check` (root-owned, non-writable by group/others,
as must be its parent directories). Authorize only that exact digest and no
arguments in sudoers for the lead user, with `NOSETENV`, and validate using
`visudo`. Never grant the interpreter, Node or the worker general privileges.
The installer and authorization are intentionally outside this workflow.
Enable per lead checkout with a local, untracked `.omo/fluo-cwd-check.enabled`
marker or per invocation with `FLUO_CWD_CHECK=1`; `FLUO_CWD_CHECK=0` disables
it even when the marker exists. Only denied same-user cwd reads are sent
to the helper. It returns membership, not unrelated paths. Unknown, missing
or inconsistent evidence cannot authorize completion. A vanished process
still requires a second process table. To test a provisioned host, run
`FLUO_CWD_CHECK_TEST=1 node --test --test-name-pattern='Linux protected cwd' .agents/skills/execute-lane/scripts/workflow-preparation.test.mjs`
as the ordinary lead user.

Success returns `{status:"accepted",kind:"implement-result",result}` (CLI stdout,
exit 0) with the original Result unchanged. Only then pass that Result into the
existing `{ok:true,agent:"fluo-issue-implementer",...}` success record and use a
fresh plan for review preparation. Passed focused verification remains child
self-report; admission does not independently execute or certify tests.

Ordinary unfinished work returns `{version:1,status:"incomplete",
kind:"incomplete-run",lane_id,issue_number,mode,preflight_sha256,worktree,
starting_head_sha,current_head_sha,branch,changes,result,processes,reasons}`
(CLI stderr, exit 2, no success stdout). `worktree` is the real path;
`changes` contains `staged`, `unstaged`, `untracked` path arrays. `result` is
`{present,valid,error}` with `error:null` unless validation failed. Each process
has `{pid,ppid,command,attribution}`; attribution is `{kind:"cwd",path}` or
`{kind:"descendant",ancestor_pid}`. Reasons retain every observed cause:
`missing-result` or `invalid-result`, `running-processes`, `unchanged-head`
(or `empty-diff` for a new commit with no tree change), and `dirty-worktree`.
No Result is inferred even for a clean new commit.

Retain the complete incomplete-run wrapper and raw child return in work-unit
evidence, without publishing an implementation success fact or starting review.
Monitor the listed existing commands to their actual exits, then resume the
same child/assignment with its branch, starting head, contract, dirty work and
optional PR intact. Do not rerun commands, terminate processes, auto-commit,
automatically retry, or synthesize missing evidence. Run completion admission
again when the resumed assignment returns. Binding mismatches and observation
failures instead throw/emit `kind:"input-preparation"`,
`fix_back_eligible:false` (CLI stderr, exit 1). Unobserved values remain
unavailable in that diagnostic; never guess them or turn an unavailable probe
into incomplete-run. Restore input/observation access before continuing.
Neither wrapper changes Result, exported issue-implement validators,
implementerAuthority/leadAuthority, old facts/digests, engine decisions, Git,
ledgers or remote state.

Local requirements name executable tools with absolute `path_dirs`, and safe
worktree-relative file/directory artifacts, including dependency directories and
concrete dist files. Without a PATH assignment, tools are searched in `path_dirs`
followed by inherited PATH. A leading `PATH=... cmd` or `export PATH=...; cmd`
instead uses only that command's PATH, in order; `path_dirs` never adds directories
to it. Literal single/double quotes are supported, including spaces inside quotes.
Unquoted or double-quoted `$PATH` (also `${PATH}`) expands inherited PATH exactly
at that position; single-quoted `$PATH` stays literal. Relative/empty PATH entries
resolve from the assigned worktree.

The non-export form supports one simple command only. A following unquoted
command boundary (`&&`, `||`, `;`, `|`, `&`, newline or grouping) is unsupported:
`PATH=/cmd-tools pnpm --version && node check.mjs` cannot apply that PATH to
both tools. Use `export PATH=/cmd-tools; pnpm --version && node check.mjs`
for a persistent PATH. Quoted operator arguments such as `pnpm '&&' ';'`
remain ordinary literals.

Good: `PATH=/opt/node/bin:/opt/pnpm/bin:$PATH pnpm test:node` or
`export PATH="/opt/node/bin:/opt/pnpm/bin:$PATH"; pnpm test:node`.
Good literal replacement: `PATH='/opt/node/bin:/opt/pnpm/bin:/usr/bin' pnpm test:node`.
Wrong: `PATH=/opt/node/bin pnpm test:node` with pnpm available only in inherited
PATH or declared `/opt/pnpm/bin`; preparation blocks the missing tool and names
its command. Wrong: `PATH=$(find-tools) pnpm test:node` or `PATH=$HOME/bin pnpm test`.
Command/backtick substitution, other variables/parameter operations, unquoted
tilde/glob expansion, escapes, malformed quotes, wrapped/later or multiple PATH
assignments are unsupported and produce `kind:"input-preparation"`,
`fix_back_eligible:false`, not an inherited-PATH success.
The same block applies to wrapped env resets: `env -u PATH pnpm test`,
`env --unset=PATH pnpm test` and `env -i pnpm test` (including `--unset PATH`,
`-uPATH`, `--ignore-environment` and `env -`). These cannot fall back to
declared or inherited tools. Ordinary arguments such as
`pnpm 'env -u PATH' '-i'` and `env -u OTHER pnpm 'PATH='` remain ordinary
non-PATH-modifying contexts.
Short env option groups are scanned in order: `-vi` and `-iv` also reset PATH.
`-u` consumes its attached or following name, so `-vuindirect` does not treat
the name's `i` as a flag. Unknown env options receive the same typed block;
for example, `env --chdir /tmp -i pnpm test` is rejected without interpreting
the option's operand.

This is filesystem inspection and static string parsing only: the preparer
checks executable regular files and artifact existence/kind without running the
validation command, declared tools, a shell or command substitution. The lead
must provide the declared PATH and complete required install/build work before
dispatch. All missing items name their command in the input block. CI-only
requirements are returned separately and never marked locally passed. Legacy
contracts without requirements return `prerequisites.status:"undeclared"` without
inference, rewriting or a PASS claim. Legacy footprints retain their original
digest. Fix preparation failures at the input/environment boundary, returning to
preflight for a real contract conflict.

Review takes the raw `prepared.footprint`, never the entire prepared wrapper.
Malformed footprint shapes produce `code:"invalid-source-footprint"` on the
typed error and CLI stderr. Every preparation failure has nonzero CLI exit,
`kind:"input-preparation"` and `fix_back_eligible:false`, without success stdout.
These preflight, finalization, implement and review modes perform no dispatch,
Git mutation, commit, PR operation or ledger write.

Only `status:"prepared"` supplies a dispatch payload. Pass its identical
`common` input to all returned reviewer axes in one background wave.
`kind:"input-preparation"` is an input block, not a reviewer BLOCK or an
implementation fix-back. Correct missing/stale evidence or re-open preflight
for real scope expansion. Independent issue worktrees and their review waves
remain parallel.

For browser reproduction use the existing
`node tooling/ci/react-product-acceptance.mjs capture tooling <absolute-new-output>`
entry. CI and local capture consume the same `productDomainPlan`, package-local
runner/config and prepared normal/form entries. Preserve seed/actions, evidence
paths, original suite coverage, assertions, retries and timeouts. Subscribe
through the host monitor with `persistent:true` until command close, descendant
cleanup and normal deployment restoration. Repository code declares this host
observer requirement; it does not modify workstation monitor defaults.
Observer timeout is missing observation, never a test verdict. Retain failed
and cancelled receipts and restoration results as well as successful ones.

Canonical captures and isolated diagnostics must claim a fresh evidence root
before any affected command spawns. A root with artifacts or an existing owner
marker is rejected without changing its bytes. Child directories inside the
owning canonical run are permitted; an isolated diagnosis never reuses that run.
The existing owned runners retain separate complete stdout/stderr, the combined
log, command metadata and actual close/cancellation state. Their terminal output
is a bounded reference to the retained command receipt, not the raw stream.
Do not rerun a completed command merely to recover clipped terminal output.
The prepared reviewer input includes one identical readable, authenticated index
of actual focused results and packed command/report metadata for every axis.

### Prospective managed execution (Linux)

This is the default profile for fresh Linux assignments prepared by
`implement`. Use it only from separately adopted, trusted lead code,
before any worktree command in a new assignment. The first #4624 assignment is legacy:
keep any `EACCES` from its unchanged lead gate. Reviewing candidate code does
not adopt it. If the legacy gate cannot pass, a maintainer must separately
approve the exact reviewed producer/gate source, trusted location and limited
bootstrap scope. Neither adoption nor a pre-existing commit is an assignment,
a Result, an exact-head review, or merge authority. Never enroll an old task,
reuse a Result, create an empty commit or change the starting HEAD.

All four `lane-v4-cli.mjs` commands take `--root`, `--lane`, `--issue` and
`--assignment-file` (the original implement preparation wrapper):

`--root` is the canonical state repository, not the producer executable's
location. Invoke the separately approved code directly from its clean detached
checkout in the same Git repository (or from the clean state checkout itself).
Prefer a pinned detached producer for shared state checkouts that may advance
while independent assignments are running.
The candidate cannot provide the producer. Enrollment pins the code path,
commit and source inventory; subsequent requests, wait transport and admission
must match that binding. Do not copy the lane or evidence into the code checkout.

1. Use the exact `execution.marker` from `implement` as a line in the
   registered implementer's dispatch (`managed-marker` remains available for
   the existing explicit managed recovery protocol). Tell the worker to await
   binding without running any command. This marker does not itself register
   or release a task.
2. `managed-bind --task-id <id>`: the lead authenticates live native custody,
   verifies the clean starting checkout and probes the compiled subreaper.
   Use the task's recorded session path. Its filename need not equal the child
   session ID: the session header must match the task's child ID and lineage.
   Give the worker the returned `transport_prefix`, including the trailing
   space. Binding is exclusive. Never replace an interrupted enrollment.
3. For each new native `bash` request the worker uses foreground
   `<transport_prefix>auto '<literal command>'`. Existing explicit 32-hex
   requests remain readable. The request key binds the execution, call and
   payload. Never type a token, or submit identical simultaneous requests.
   Escape each embedded single quote as `'\''`; no extra shell syntax outside
   the literal. The transport waits for evidence; it cannot launch the payload.
   The lead executes the returned `requests_argv` directly, selects the
   matching open native call and forwards its `lane_argv` with the four
   common arguments to the lane CLI. Reattach using the identical call and
   argv: an existing request is observed, not launched twice. A matching
   settled command with complete streams can reconstruct a missing receipt;
   unknown settlement is not authorization to rerun.
   Watch the bound native session for requests while the worker is live;
   waiting only for child completion cannot service the wait-only transport.
   Its sole workload is `/bin/sh -c` with those exact bytes in the bound real
   worktree. The producer retains both complete streams, actual root status
   and the separate supervisor settlement. A successful wait only confirms
   delivery. Read `managed exit=... signal=...` for the payload outcome; a
   nonzero or signalled run is not a passing test. Use a fresh request after
   a correction; retain both runs.
4. After native return, run `managed-seal`, then ordinary `implement-result`
   with the unchanged Input and Result or null. Seal closes intake; it does
   not stop anything. Reconciliation rejects unknown tools, raw shell, missing
   or duplicate requests/results and unmatched producer evidence. Missing
   ownership evidence is `input-preparation`, not an empty process list.
   A same-epoch `error`, `interrupted` or `cancelled` return can enter recovery
   only with complete native coverage and settled producer receipts. This
   preserves custody of a failed execution, never a successful Result.

Only registered workloads and their actual descendants are covered. There is
no claim about unrelated terminals or jobs delegated to external services.
Do not use this profile for a job with known external delegation or uncertain
ownership. Admission never sends a signal. Linux subreaper initialization
precedes fork; root exit, pipe close and even process-group exit do not prove
final `ECHILD`. Unsupported hosts stay on the existing legacy path for
unregistered assignments; managed enrollment cannot fall back to it.

Updating the state checkout does not migrate an already-started legacy run.
Preserve its original input, native return, worktree and evidence; use its
existing admission/recovery contract or retain the typed block. Do not prepare
dispatch again to retrofit an enrollment. Keep an active managed producer at
its pinned clean commit until the assignment is sealed and admitted; to update
the shared state checkout while such work is active, use an already pinned
detached producer instead of moving that producer's source.

### Isolated fix-back

This is a new implementation from main after an interrupted fix-back, not
readmission. Never run a proposed producer from a candidate checkout. After
independent review and adoption, the authenticated lead may use the following
operation with explicit approval for this issue:

```text
node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs isolate-fix-back --root . --lane .omo/lanes/<source>.json --issue <n> --assignment-file <original-fix-back-wrapper> --bwrap <absolute-trusted-binary> --isolation-decision <absolute-owner-json>
```

Only a standalone issue with an accepted implementation, a current review
block, no published branch or PR and a terminal registered fix-back is eligible.
Check competing PRs and external ownership before preparation and again before
publication. Stop on an ambiguous observation, known external delegation, or a
shared resource the private environment cannot exclude. The CLI locks the
source lane and checks its original typed non-success return, detached pinned
producer, intake seal and command inventory. Exactly one **issued request**
must lack both events and completion. Its complete command must unambiguously
match a declared local check; every other request requires a complete receipt.
The handoff maps all declared local checks to their exact requests. An empty
list means there was no standalone request, never a PASS. Do not infer results
from substrings of compound commands or require post-admission lead checks to
have run on an unadmitted head. No old check counts toward the new run.
All issued requests must be from an earlier Linux boot. That excludes live
local descendants on this kernel; it does not prove historical settlement or
the absence of remote jobs. Keep every source artifact, blocker and dirty file.
Never clear the source blocker to retry.

The lead records explicit authorization and ownership inspection under the
current root's `.omo/`, outside the candidate. Supply `action`
(`isolate-fix-back`), `issue`, `repository` (`owner/name`), `execution_id`
(old binding), `head` (source head), `approved: true`, nonempty `approval_ref`
and `resource_evidence`, `external_delegation: false`, `resource_conflict:
false` and `checked_at` (UTC timestamp within the past ten minutes).
Only the trusted lead can attest to this decision; JSON does not authenticate
a person or grant merge authority. The CLI separately reads open PRs and
closing references, rejects incomplete observations, and authenticates the
number, branch and head when excluding the current PR.
Before `create-pr`, `push` or `merge`, pass a new `--isolation-decision` to
`plan` in the private root using that action, the current head, the same
authorization reference and a fresh resource inspection after preparation.
Preserve the returned `obs.isolationDecision` with the plan. Never reuse the
preparation observation. No missing decision or incomplete PR inventory
authorizes a write.

The supported profile is Ubuntu noble amd64 with Node 24.21.0 and pnpm 10.4.1
in `/opt/fluo-tools`, linked from `/usr/local/bin`, and the pinned bubblewrap
0.9.0-1ubuntu0.3 binary. The handoff pins the runtime entry paths and bytes;
changes block execution. No permission changes, Docker socket, host network
or alternate execution profile. Supported Linux validation must set
`FLUO_TEST_BWRAP` to that binary and retain the positive integration diagnostic
from `lane-v4-cli.test.mjs`; an unset variable reports the integration as unrun.

The result identifies a fresh repository under `.worktrees/isolated-fix-back-<n>`
and private branch `issue-<n>-isolated`. It imports only history reachable from
verified main. The private Git store, branch, checkout and command store share
no writable directory with the source checkout; source hooks, templates,
inherited Git configuration, alternates and local clone hard links are excluded.
A second request or partially prepared directory is not a release; preserve it
for inspection. Never replace a reservation. A changed source lane stops work.

Start the lead in the returned root and resume its lane with `plan`.
Use a new registered preflight, preserving required coverage and the original
unresolved review concerns. Do not import the original contract or Result.
Prepare dependencies offline with private copies, build and typegen before
assignment. Use `isolatedCommand` from `isolated-fix-back.mjs` for local
preparation and independent validation, passing the root, issue, pinned sandbox
from `.omo/isolated-fix-back.json` and exact argv. Never expose a writable host
store. Missing tools or dependencies block.

Run ordinary `implement` preparation and `recovery --action open`, then bind
both live identities before work. Native edits must use absolute paths inside
the private issue checkout. Managed payloads use private network (loopback only),
PID, mount, IPC and UTS namespaces, empty inherited environment, disposable HOME
and temp space. Read-only mounts expose system binaries, libraries, shared tool
data and `/opt/fluo-tools`. Only private Git data and the new issue checkout are
writable host mounts. The original repository, control `.omo`, other worktrees,
credentials, host sockets and host temp directories are absent.
Run the producer outside a short-lived evaluation cell; a transport timeout
is never command completion. Use `managed-seal`, ordinary admission, recovery
return and record as usual. The recorded head must match before review.
Repeat exact checks, selected reviews and canonical CI. No merge or cleanup
approval is transferred. A private checkout or sandbox probe grants no stage.

### Implementation contract recovery

This prospective path uses the existing authenticated lead/owner filesystem
trust boundary, not a task ID or a child-supplied receipt as authority. Run
legacy recovery from the trusted state checkout. For an enrolled managed
execution, use the enrolling producer's pinned `lane-v4-cli.mjs --root <root>`
for return, readmission, verification and record, not the candidate's or a
substitute state-root copy. Include `--lane`
and `--issue` on each invocation. No custom extension, new role permission,
external service, Git mutation or direct ledger edit is needed.

1. Before the original dispatch, start the lead session at the trusted repository
   root (not its nested `.omo/` directory). Call `recovery --action open
   --assignment-file <ordinary implement preparation input>`. This runs the
   unchanged strict-start preparation against the lane's accepted contract.
   Supply its full prepared assignment and exact `marker` as a standalone
   line in the registered child's native dispatch prompt. Immediately after
   the actual native task is created, call `recovery --action bind --task-id
   <actual returned task ID>` while the child is live. Native task and
   session records, including parent/child lineage, are read from the owner
   runtime; arbitrary source paths or fabricated task records are not accepted.
   The supported runtime is the standard OMO project task store. An unavailable
   native observation is an input block, not a fallback to a supplied transcript.
   Opening validates the top-level lead session before retaining a run.

   An older `open` run can be parked by an implementation `child-contract-error`
   before any binding was captured. From a valid lead session at the repository
   root, call `recovery --action restart-unbound --assignment-file <the unchanged
   ordinary implement preparation input>` only for that state. This is not
   retrospective binding or admission. The CLI requires the digest-bound
   original assignment, no captured dispatch or subsequent artifacts, a unique
   terminal native implementer task bearing its exact original marker (including
   a historical task from the canonical nested `.omo/` project store), no
   completed Result, unchanged clean HEAD, no observed worktree processes and
   current strict-start prerequisites. Ambiguous, live, changed, or unobservable
   attempts remain blocked. It retains the original run and terminal observation
   as an abandoned attempt, then atomically clears only the implementation
   contract-error blocker and opens a fresh prospective run with a new marker.
   Dispatch and bind the new registered implementer normally; the old task
   cannot establish a Result or satisfy any gate. Do not clear pending recovery
   with `clear-blocker` or edit the ledger directly.
2. After the child settles, call `recovery --action return`. It reads the
   actual terminal native return, parses at most one completed Result (raw JSON
   or a JSON fence), and runs ordinary `implement-result` admission. An
   incomplete admission exits 2 and retains the original native return and
   wrapper. If ordinary admission succeeds, record the unchanged Result using
   the success wrapper described below; no correction is necessary.
   If a valid Result is incomplete solely because commands remain running,
   observe their normal settlement, then call the same `recovery --action
   return` again. This uses the preserved native Result, not a second task
   return, and appends a separate fresh admission observation. Until the
   fresh observation accepts, review remains blocked. Do not restart commands
   or replace the original incomplete wrapper.
   Before admission observations, the CLI persists non-success custody of the
   captured native return. If local admission or the subsequent live lane
   observation fails, the CLI records a pending return with a separate input-preparation diagnostic
   (exit 1). After restoring observation access, repeat `recovery --action
   return` to authenticate the retained bytes and perform fresh admission.
   This also applies to the follow-up return; no new child return is inferred.
   A terminal child with a required but absent managed enrollment is captured
   as non-success custody only. It cannot be bound retrospectively.
   For a lead-authorized format-only recovery from an original completed
   native task, `recovery --action recover-format` may admit a single raw
   JSON object on its own trailing line after a short, unambiguous prose
   preface. The original admission must report only `missing-result`
   (optionally with `running-processes`), a changed committed HEAD and no
   dirty checkout. The lead reobserves exactly the same terminal task and
   raw return, and runs fresh ordinary Result admission at the previously
   observed candidate after process settlement. Multiple objects, fences
   in the preface, trailing prose, changed identity/return, or incomplete
   admission remain blocked. The original return and initial admission
   are never replaced; a separate digest-bound `format-recovery.json`
   records the extracted Result and fresh admission. Record that exact
   Result normally, then satisfy all focused-review and CI gates.

   For an original settled implementation explicitly blocked on a scope
   conflict (`missing-result`, `unchanged-head`, `dirty-worktree`), the lead
   may obtain explicit user approval for the exact named companion files
   and a fresh registered, finalized preflight. Retain all original
   validation, review policy and acceptance; only append those exact
   positive-scope and predicted paths, remove conflicting exclusions,
   and append the narrow acceptance obligations. Run:
   `set-fact --kind preflight --value <finalized contract JSON>
   --recovery-scope-paths <JSON array of approved files>
   --accepted-contract-file <finalized contract on disk>
   --recovery-reason "<specific user approval and scope evidence>"`.
   This requires the original native scope-block return, matching staged
   tree/files, no unstaged or untracked files, no observed processes, and
   fresh preparation for the amended contract. It retains the prior run,
   full staged patch and contract binding, and returns a new prospective
   assignment and marker without changing the checkout. If the original
   execution was managed, this also reserves the amended Input's required
   managed profile and returns its `execution.marker`. Dispatch with both
   markers, bind recovery first and managed execution second, then use only
   the new managed transport. Perform the scope amendment and both bindings
   from the original pinned producer; the prior binding authenticates only
   the source during transition, not the new execution's settlement.
   Otherwise dispatch a new registered child
   using the same wait-first `resume-wait` protocol below;
   bind it while live. The release checks the saved binding and original
   staged snapshot. The child must preserve that staged tree's files,
   change only the approved companions, rerun focused checks, commit and
   return the amended canonical Result. Ordinary return and record gates
   still apply; record additionally checks the preserved staged work.

   For an initial admission with exactly `missing-result` and `unchanged-head`,
   no Result, no changes and no processes, the lead may explicitly call
   `recovery --action prepare` without a correction. The CLI authenticates
   the original dispatch, return and admission references and freshly observes
   the unchanged assigned checkout and prerequisites. The prepared
   `implement-input` retains the original Input and contract and includes a
   distinct native marker. It does not run or retry anything. Dispatch the
   registered implementer with an explicit wait-first instruction including
   the trusted root, lane path, issue and exact marker. For a managed resume,
   include both the recovery and managed markers. Bind the new recovery child
   first, then `managed-bind` with the unchanged Input. Only the new execution's
   wait transport may issue its first identity check; never run a raw shell
   wait. The original execution, return and command store remain separate.
   For a legacy resume its first shell
   operation must run from the trusted root, outside the issue checkout:
   `node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs resume-wait
   --root <root> --lane <lane> --issue <issue> --marker <exact quoted marker>`.
   Do not enter the assigned checkout, read its role/source files, run Git,
   edit or test until this command exits successfully with `status:"released"`.
   Read the trusted root role reference for this exception to ordinary first-read
   ordering. This is a cooperative role protocol under the existing owner
   trust boundary, not a host permission change.
   While the worker is live, bind its actual new task as above. The bounded
   wait authenticates its own native task, child, parent/root, epoch and marker
   against the persisted lane's `followup-bound` state and digest-bound
   assignment. A dispatch artifact alone cannot release it. A failed bind
   or interrupted save leaves it waiting; the same live identity may bind
   again if the captured artifact is unchanged. A saved binding releases it
   even if the lead is interrupted before delivering a notification. A stale
   or unavailable identity, observation failure or timeout is an input block,
   not permission to begin or redispatch. Continue in the same live epoch.
   The child must then perform strict starting-HEAD checks, implement,
   run focused checks, commit a nonempty scoped diff and return a new Result.
   The original incomplete admission remains immutable. After the follow-up
   return, a settled accepted Result pins the new candidate for steps 6–7.
   Any other initial incomplete reasons are ineligible for this resume;
   a follow-up missing/invalid Result or other incomplete admission cannot
   be resumed again. Only process-only readmission of a valid Result and
   authenticated pending-return observation recovery remain available.
3. For a clean, committed, settled candidate with no valid original Result,
   retain the original failure and raw return. Independently reproduce the
   defective old validation through `recovery --action failure --validation
   <exact original validation label>`. This new lead execution is not a
   retroactive receipt for the child's old execution. If the old command
   does not actually fail, do not approve a correction through this path.
4. Obtain a normal registered preflight and finalize its contract. Compare
   the full original and proposed contract; the lead independently checks
   that the changed command corrects the defect without weakening any
   assertion or losing coverage. Register it using ordinary
   `set-fact --kind preflight --value <finalized contract JSON>
   --recovery-reason "<specific defect and preserved verification coverage>"`.
   The CLI accepts only command changes with an observed failed original
   execution, unchanged validation labels, tools/artifacts, issue/base,
   scope/non-scope/predicted files, acceptance and review policy. The
   authenticated lead's semantic check is part of this official acceptance,
   not a claim that arbitrary shell programs can be proved equivalent by
   comparing their strings. The correction is recorded at the locked
   acceptance boundary. An independently assembled pair of valid contracts
   is insufficient.
5. Call `recovery --action prepare`. Dispatch the registered implementer
   with the returned `recovery-input` (effective Input, current contract,
   observed candidate and exact standalone marker). Its original starting
   head remains the cumulative diff anchor; the candidate is independently
   bound, not substituted into the ordinary strict-start validator. Bind
   the actual new native task with `recovery --action bind --task-id ...`
   while live. If the original execution was managed, preparation reserves
   the corrected Input's managed requirement and returns `execution.marker`.
   Include both markers and bind the new managed execution after recovery
   binding, before any command, under the original pinned producer.
   Use only its transport and seal it before
   `recovery --action return`. Legacy original executions retain their
   historical observation profile. Then `recovery --action return` after
   settlement. The child
   must return a new canonical Result for this contract and candidate.
   The same process-only readmission rule applies to this follow-up return;
   independent verification still requires an accepted fresh observation.
6. With the child closed, call `recovery --action verify`. The trusted lead
   runner executes every current local validation command in declaration
   order at the observed candidate. It opens separate complete stream
   files before each subprocess and records actual exit/signal, duration,
   PATH/tool observations and checkout/contract/head/tree bindings after
   close. Failure or incomplete coverage cannot admit completion; no
   automatic retry or replacement of failed evidence occurs. CI-only
   requirements remain remote checks. The returned `artifact_root` and
   `evidence` are the existing focused receipt inventory for review.
7. Call `recovery --action admit`. Only an accepted unchanged native Result
   is eligible for `record --phase <original mode> --result-json
   '{"ok":true,"agent":"fluo-issue-implementer","implementation_result":<Result>}'`.
   Recording revalidates the admission and raw Result. Then obtain a fresh
   plan. Pending recovery blocks review/readiness and cannot be released
   by `clear-blocker` or an ordinary successful record. The engine's pure
   decisions, ordinary validators and prior review retention remain unchanged.

The run directory is exclusively created at
`.omo/implementation-recovery/<generated-run-id>/` under the owner checkout;
the locked lane fact references the produced bytes. Do not supply an artifact
root, import a receipt, overwrite a run, or edit the fact by hand. Contract,
task, receipt and stream references are checked again on admission; hashes
detect substitution, not producer identity. The lead independently observes
the candidate and cumulative no-renames scope, branch/repository, pinned base,
PR, clean state and running processes before admission and around execution.
This independent focused execution does not grant implementation edits to
the lead or replace post-review canonical local CI, required reviews, remote
CI, mergeability or merge authority. Historical runs with no original
prospective binding are not enrolled retroactively and remain incomplete.

### Declared production inputs

Use the owning [release contract](../../../../docs/contracts/release-governance.md#production-input-declarations)
and `tooling/governance/package-production-inputs.json`. The CLI and existing
governance runner share `package-production-inputs.mjs`; no build executes during
plan. Read the actual issue head and comparison base, not dirty files or the
engine checkout. Declared root/tooling/sibling inputs and packed payloads precede
test/fixture/Markdown names and explicit nonshipping rules.

Package/build owners review complete reader/transitive-input scopes, including
computed paths, and refresh command/producer/config definitions when they change.
Structural validation is not code-dependency analysis. Invalid, stale, deleted
or narrowed evidence remains consumer-visible and fails governance. A new
declaration cannot exempt a diff against an undeclared old base; retain the pinned
base/engine and reconcile preflight through the normal post-merge process.
Validate with `node tooling/governance/package-production-inputs.mjs` and
`pnpm verify:platform-consistency-governance`, retaining actual receipts.

### Check the toolchain where the command will run

After static preparation and before executing a task, use its actual child PATH
and working directory. From the workspace root, for example, run
`node .agents/skills/execute-lane/scripts/toolchain-preflight.mjs --node-version 24.21.0`
(use `24.11.0` for the development-floor profile). The probe runs `node --version`
and `pnpm --version`, comparing them to the selected profile and the workspace
`packageManager` pin. Inspect the JSON for the cwd, PATH, executable paths and
expected/observed versions. Keep the job's pnpm version-selection settings.
With automatic selection enabled or unset, the probe requires a direct
`#!/usr/bin/env node` launcher and no caller `NODE_OPTIONS`: it runs offline
with Node writes and subprocesses denied. If selection cannot be observed
under those limits, stop; do not disable it just for the probe.
Repeat after changing cwd, PATH, version-selection settings or toolchain;
in particular, probe again inside the isolated after-commit fixture before install.
A nonzero exit blocks the task as `input-preparation`, `fix_back_eligible:false`.
Do not substitute a root pass, install a missing tool or change PATH to pass.
This standalone check neither runs validation commands during static preparation
nor verifies any external launcher or published runtime support range.

### Indirect focused companions

Before contract finalization, use the predicted paths and
`../scripts/focused-companions.mjs` as described in
`../../issue-preflight/SKILL.md#indirect-focused-companions`. The lead retains
the returned selection and adds its runnable commands, with the declared
runtime and prerequisites, to the existing validation requirements.

Before review, compare that selection with the actual authored change
inventory. From the issue checkout, use the same merge base and head as the
existing authored-diff reconciliation (without rename inference), for example:

```sh
git diff --name-only --no-renames -z "$merge_base" "$issue_head" |
  node .agents/skills/execute-lane/scripts/focused-companions.mjs
```

Use the selector from the trusted workflow checkout if the candidate changes
it. Deleted paths remain in the inventory; the selector does not ask whether
an owner still exists. Reconcile any changed scope or missing validation
requirements through ordinary preflight reevaluation before review. Selected
checks are focused evidence only; the canonical CI planner, original Node
suite and GitHub Verify remain unchanged.

### Focused checks with shared outputs

Before changing an execution procedure, investigate the actual commands on the
same head and real worktree. Record their cwd, physical output paths, execution
intervals and outcomes; use observed overlap or a confirmed shared-output
contract. Do not infer overlap from command names or a passing rerun.

For each focused command, trace its complete write/read footprint through
`prebuild`, `pretest`, cleanup, build closures, fixture builds and transitive
declaration/runtime consumers. Resolve symlinks and package output paths to
their physical locations, including outputs temporarily absent during cleanup.
Order only commands whose footprints conflict at the same physical output:

- Complete a build/clean/rebuild (including its actual emitting subprocesses)
  before a dependent typecheck, lint or test starts. Check that the required
  outputs exist; command launch or prebuild completion is not writer completion.
- Finish consuming commands and their subprocesses before another writer
  changes their shared output. Order competing writers to the same output too.
- Keep independent output paths, reader/reader checks, separate worktree
  artifacts and independent reviewer dispatch parallel. Distinct command
  names or worktree names alone do not establish independence.

For example, `pnpm --dir packages/prisma build` runs `prebuild` to clean
`packages/prisma/dist`, then emits JS and declarations. `tsconfig.tools.json`
maps `@fluojs/*` to `packages/*/dist/index.d.ts`, so run the tooling
declaration typecheck after that writer closes. Package typechecks also consume
transitive declarations: Terminus reads Redis status types, which extend
Persistence types. Check the actual dependency footprint before overlapping a
Drizzle/Terminus typecheck with any build that writes its inputs.
Root `pretest` builds the React and CLI dependency closures before preparing
React typegen; root `typecheck` also prepares typegen.
`tooling/ci/prepare-react-typegen.mjs` invokes the real CLI in subprocesses.
The preparation test consumes the repository CLI via fixture links and copies
its `dist` into a fresh consumer archive. Do not overlap these consumers with
writers of the CLI or its consumed dependency outputs. Account for generated
typegen outputs as well as package declarations.

`clean-dist.mjs` holds a writer lease during deletion, not through the subsequent
direct package build. `runWorkspaceBuildClosure` reserves and activates leases
for its own build order and downgrades emitted artifacts; its snapshot/consume
operations and `withWorkspaceArtifactSnapshot` protect their participating
readers. A plain `pnpm --dir ... build`, `tsc`, or CLI typegen invocation does not
thereby acquire a full closure/snapshot lease. The workspace build-closure
regressions exercise contention in isolated fixture outputs, independent
artifacts/worktrees and shared readers. Preserve that coverage and the existing
lease semantics; do not introduce a global lock, new orchestrator, changed CI
topology or additional authority.

For #4507, retain #4174's initial declaration typecheck failure, Prisma build
restoration and same-head passing typecheck, separately from #4184's initial
package typecheck failure and serial success at the same observed head.
These are historical failures and recoveries, not proof of writer overlap or
its causation. Unless supported by actual evidence, retain that attribution as
a hypothesis/inconclusive. Keep the original receipts and the current-head
comparison and verification receipts separately, with command/PATH, real cwd,
physical outputs, head, runtime, environment, concurrent work conditions,
actual start/end and duration, exit/signal and complete stdout/stderr.
An intentional overlap diagnostic is not a final passing receipt.

This ordering applies to focused work, not to reducing the original concurrent
Node suite below. Preserve its file set, assertions, timeouts, retries and
default inter-file concurrency. Shared-resource changes to focused execution
procedure are applicable to that gate; the lead runs the original suite after
focused checks for each implementation, fix-back and conflict-resolution head.
Use the existing exact-head evidence and required checks; no new schema or
permission is needed.

### CI Node concurrency before review

Preflight records applicability and cost in acceptance and validation after
inspecting `package.json`'s `test:node`, its tests, called implementation,
fixtures and shared helpers. Changes affecting long-running work, subprocesses,
watches, locks, external observations or resource contention on that path are
included; uncertainty is included. A procedure-only document with no execution
path effect can be excluded with inspected evidence, never by extension alone.

For every applicable implementation, fix-back or conflict-resolution head, the
lead completes focused checks, then runs the original `pnpm test:node` before
review preparation/dispatch. Complete declared install/build prerequisites
first. Preserve the script's entire file set and default inter-file concurrency.
Do not substitute split commands, `--test-concurrency=1` or individual passes.
Record the actual Node executable and `node --version`, pnpm version, OS/arch,
relevant environment and concurrent work/resource load conditions with the
run's output or an accompanying incident. Use the declared primary runtime,
not the machine default; a host run does not establish canonical container or
remote CI parity. Do not run while another child writes the same worktree.

Put the actual command string, including its declared PATH prefix, in existing
`required_checks` and the matching `evidence[].command` and receipt `command`.
Retain the existing receipt's `version`, `complete`, exact `head_sha`,
`tree_sha`, `contract_sha256`, `status`, `exit_code`, `signal`, monotonic
`duration_ms` and full stdout/stderr artifact references. Use review
preparation's authenticated `common` and `readable_index` unchanged for every
selected axis. No optional CI-evidence field, receipt/contract schema, duration
threshold, comparison helper or engine action is added.

The lead supplies missing or stale-head evidence before dispatch; this is
`input-preparation` with `fix_back_eligible:false`, not a product defect.
Preserve actual failed, timed-out or cancelled executions and original logs
as incident evidence; they cannot be submitted as passing receipts. An
unresolved current-head command failure remains blocking under the existing
local-failure/fix-back boundary. A split success or new review PASS cannot erase
it. After remediation, keep the earlier incident and obtain a completed
passing original-command receipt on the corrected head before review.
An observer timeout alone remains missing observation, not a command verdict.

This selected command is an acceptance-specific pre-review check, not full
canonical local CI. `pnpm verify:local` remains available only for explicitly
requested post-review reproduction/diagnosis; final remote CI and merge gates
remain unchanged.

### Timeout cause diagnosis and corrections

Record the first cause attribution as a hypothesis alongside the original
incident, head, command, actual elapsed time, exit/signal and complete logs.
An increase in test duration is an observation, not proof that the change is
the sole cause of a timeout. Review existing `duration_ms` and reporter output
without inventing a threshold or interpreting a passing status as no slowdown.

Before confirming a cause, compare a clean comparison base and the problem
head with the same original command, exact Node executable/version, completed
install/build preparation, environment and concurrent-work load conditions.
Keep both comparison commits, commands (including PATH), runtime and pnpm
versions, preparation, environment/load observations, actual durations,
exit/signal and full logs. Use separate clean checkouts and evidence roots;
do not replace the accepted verification base or reuse a stale receipt.
If conditions cannot be matched or results do not support a difference,
retain `hypothesis` or record `inconclusive`. Even a matched comparison showing
a difference does not automatically establish a sole cause: evaluate contrary
observations and competing explanations before recording a confirmed claim.

For example, a timeout in the original concurrent command followed by a passing
isolated watch test is diagnostic evidence only. Compare the original command
on base and head under matched runtime/load; if both pass, that observation
does not establish which change caused the earlier timeout. Retain isolated or
split diagnostic runs separately from original concurrent runs. Never weaken
assertions, timeouts, retries or execution scope to manufacture success.

Append corrections linked to the original incident rather than replacing it.
Retain the initial attribution, supporting and contrary runs, corrected claim
and remaining uncertainty together. In particular, do not reuse the
pre-correction #4130 cause wording in `overlap-measurements.json` as established
fact; read its accompanying correction evidence. Increased duration and proof
of a timeout's sole cause are distinct claims.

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

### Release a review grant when prior-head RED is unavailable

Only the lane lead may record this input-preparation blocker, and only when
official review evidence preparation fails because the required prior-head RED
cannot be established. In a `preflight_overlap: 1` lane, use an actual returned
`review` grant. Copy the review head and effective `policy_sha256`
(`obs.preflightPolicy.sha256`), and the positive safe-integer sequence from
`obs.facts["review-readiness"].value.sequence` on that `plan` row. The command
accepts only the following five JSON fields:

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
run, and unfinished runs leave the PR waiting. Rollup failures and completed
failed runs still require CI fix-back.

For `wait-ci` subscribe once to `gh pr checks --watch`. It can finish between
registration of the initial checks and the remaining jobs, so its exit alone
does not prove CI success. Also observe completion of the current canonical run
through a monitor around `gh run watch <run-id> --exit-status`; when it completes,
run a fresh `plan` to apply both conditions and the existing mergeability and
approval gates.
Disable the GitHub pager in monitor commands (`GH_PAGER=cat`) so an earlier
identity query cannot block the watch inside the terminal pager.
Do not poll from the coordinator or create a child merely to wait.
