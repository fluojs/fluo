# Implementation contract recovery protocol

Run commands from the repository root; resolve file links relative to this reference.

## Implementation contract recovery

For `guide.environment.mode: "recovery-probe"` use the
[pending recovery diagnostic](environment.md#pending-recovery) from the
trusted state root, not fresh assignment setup. This never changes the
enrolled producer or the release and admission rules below.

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

   An older **unreserved** `open` run can be parked by an implementation `child-contract-error`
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

   **Reserved but never started (Linux auto only).** A first implementation
   with an unchanged empty checkpoint is not an adoption or
   an independent attempt. Keep the old detached producer and its receiver
   evidence in place. After observing the terminal task, absence of delegated
   work and stopped receiver, the same lead may run once from the updated
   trusted state root (not the old producer):

   ```sh
   node .agents/skills/execute-lane/scripts/lane-v4-cli.mjs recovery \
     --root "$PWD" --lane "$lane" --issue "$issue" --action restart-unstarted \
     --checkpoint "$checkpoint_id" --dev-env
   ```

   Choose the matching case, including the existing ownership file when required:

   - Before recovery bind: `open` with an implementation `child-contract-error`
     and just `original.json`. Append `--assignment-file "$assignment"` with
     the unchanged wrapper. This retires only that blocker, not the budget.
   - After recovery bind but before enrollment: capture the terminal `return`
     from the trusted root. Require `return-pending` with a single
     `prospective managed enrollment required` observation. In both reservation-only
     cases the requirement must exist, the exact original task must be unique,
     and no enrollment, receiver or command store may exist.
   - After enrollment: require `return-pending`, the stopped receiver and
     the unchanged original producer with only binding and supervisor.

   The terminal session must match the native final response, contain no
   Result and have no tool activity other than completed reads. A
   missing receipt, an edit, any shell submission, a changed checkpoint,
   unobservable owner or active process is not proof of non-execution.
   No retry budget, contract, approvals or previous evidence are reset.

   Use the returned assignment and both markers, not another `open` or
   `implement`. Prepare the original assignment wrapper, new clean pinned
   producer and receiver command **before dispatch**. Bind recovery from
   the trusted root as soon as the new live task ID arrives. An exit-zero
   `status:"captured",kind:"recovery-dispatch"` is the binding receipt, not
   a reason to bind again or wait for a different status. Immediately
   launch the pinned [auto receiver](operations-managed-execution.md#per-worker-receiver)
   and release that task on its matching `ready`. Do not reuse the old task
   or epoch. After completion use the new producer for `managed-seal`,
   `recovery --action return`, mandatory independent `verify --dev-env` and
   `record`. The recovery return runs `implement-result` with the fresh
   execution key; an unqualified standalone check sees the original slot
   and cannot certify the replacement. Never claim success for the old run.

   **Failed local validation with no contract change.** If the first ordinary
   implementer left a clean committed candidate and only `missing-result`,
   a captured `failure` is not a reason to edit the contract. After diagnosing
   the failure and confirming settlement, the lead may use the ordinary
   `adopt` procedure from the trusted state root with the original wrapper,
   matching checkpoint and settlement evidence. Do not pass
   `--historical-producer`. Keep the failed receipt and both streams intact.
   An altered candidate, cancellation, passed command, invalid Result or
   exhausted retry budget is not eligible. Give a new live worker the same
   contract. A diagnostic rerun is not a gate: the fresh Result and all
   original independent local checks are still required before record.
   This is a single handoff. If the replacement also fails, preserve both
   runs and stop for diagnosis; a second adoption cannot drop the original
   failure evidence or authorize a different commit. A completed worker
   explicitly reporting a failed validation with a structured null Result
   is **not** a lost worker. See the separate, approval-bound remediation
   below; an unexplained failure remains blocked.

2. After the child settles, call `recovery --action return`. It reads the
   actual terminal native return, parses at most one completed Result (raw JSON
   or a JSON fence), and runs ordinary `implement-result` admission. An
   authenticated terminal assistant message with runtime phase metadata
   takes precedence on new bindings. The lead retains its single
   `final_answer` text block in `final-answer.json` (or
   `followup-final-answer.json`), referenced by digest from the raw return
   with the task, session, prompt and epoch identity. Never extract a Result
   from commentary, another turn or a copied transcript. A phase-bearing
   return without a final block cannot use `recover-format`; ambiguous
   phases, changed bytes or a different native task block admission. Unphased
   returns keep the existing parser but new bindings also reauthenticate
   the current terminal task and epoch before reusing a return. Only dispatches
   captured by the new `bind` carry `artifactVersion: 1`. Pre-upgrade
   dispatches retain their historical behavior and **never** retroactively
   qualify for verification-only adoption. Do not add markers to old records.
   After an interrupted verification-only bind or new return capture, retry
   only with the same live binding or terminal observation respectively.
   An existing artifact must match freshly authenticated bytes exactly.
   A missing Result on a clean commit
   may qualify for [verification only](#verification-only-after-result-loss).
   An incomplete admission exits 2 and retains the original native return and
   wrapper. If ordinary admission succeeds, record the unchanged Result using
   the success wrapper described below; no correction is necessary.
   If a valid Result is incomplete solely because commands remain running,
   observe their normal settlement (for per-worktree Biome LSP, follow
   [the original PID procedure](operations-stage-preparation.md#observe-original-biome-lsp-settlement)),
   then call the same `recovery --action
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
   preface. When phases are present, parse only the authenticated
   `final_answer` text, never commentary or the concatenation.
   The original admission must report only `missing-result`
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
   first, then `managed-bind` with the unchanged Input. For a fresh non-isolated
   auto binding use [the receiver](operations-managed-execution.md#per-worker-receiver)
   and require its matching `ready` before release. Only the new execution's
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

## Verification only after Result loss

For a first prospectively bound `implement` with no PR, a terminal
`completed`, `error` or `interrupted` task, and **only** `missing-result`
on a clean, nonempty in-scope commit: confirm there is no product defect,
unsettled command, delegated work or other writer. Check the current
checkpoint, ownership and original local requirements. Do not change the
contract, manufacture a command failure or reconstruct the missing Result.
An absent answer or plain prose in the final block is loss evidence only,
never PASS. A malformed or ambiguous structured payload, a JSON value or
a fenced block is not prose. Commentary is never a source of a Result,
including during subsequent `prepare` and `failure` actions.
Use the trusted state root, not a candidate checkout:

```sh
node "$cli" recovery --root "$PWD" --lane "$lane" --issue "$issue" \
  --action adopt --verification-only --assignment-file "$original_wrapper" \
  --checkpoint "$checkpoint_id" --settlement-evidence "$settlement_and_loss_evidence" --dev-env
```

Keep the original run and its terminal records intact. On Linux the
original detached producer, stopped receiver, seal and complete command
receipts must still authenticate. Never use `--historical-producer` or
`--upstream-repair` here. Missing evidence, an unavailable process
observation, a different head or a new PR is a block.

Give one **new** registered implementer the unchanged assignment, returned
`verificationOnly` candidate and exact new marker. Follow the
[worker handoff](../../issue-implement/references/worker-recovery.md#verification-only-after-result-loss).
Bind recovery live before release. On Linux include both markers, use a
fresh managed binding and receiver, wait for matching `ready` and seal as
usual. Require a fresh `return` and `verify --dev-env` on the exact same
HEAD/tree, with every original local check in order. Only then `record`
the fresh Result as `fluo-issue-implementer`. No old PASS, second handoff,
extra commit or separate `admit`. Preserve any failures and stop for
diagnosis. Review, CI and all authority gates remain unchanged.

## Same-commit remediation after an intentional null

Only for the **first** macOS `implement` adoption, without PR, earlier
history, correction or accepted Result: a prospectively bound worker
completed with an authenticated local failure object containing
`result: null` and only `missing-result` at the same clean scoped
checkpoint. This is not Result loss. Bare `null`, prose, unrelated JSON
and malformed evidence are ineligible. The two supported returns are:

- `failed` / `local-verification-failure` (#4408): `checkpoint` and
  `preflight_sha256` must match, the candidate must be preserved and
  clean after close, and `failed_command` must include an unsignalled
  failure, terminal timing and test counts consistent with the detailed
  failures. Retain stdout, stderr, lifecycle and final identity evidence.
- `blocked` / `local-failure` (#4411): `fix_back_eligible: false`, clean
  worktree, top-level command and exit code, failure, disposition and
  evidence inventory including close, stdout and stderr. If supplied,
  checkpoint and preflight digest must also match.

Both bind `issue_number`, `head_sha` and `tree_sha` to the original
assignment and observed candidate. Match the exit code and local command
to the report below. A worker may have named only the exact payload of
a contract command with a supported leading PATH assignment; the report
and all reruns still require the full original command. Worker paths are
descriptive only, never opened as trusted inputs or used as receipts.
Stop if work is still running, a native tool call is unsettled, there is
delegation, or the issue needs a product or contract change. An upstream
change rules out a same-head retry; see the distinct integration below.
Ordinary re-adoption, `--verification-only`, `--historical-producer` and
`--upstream-repair` are not alternatives for this failure.

Retain the failed command log, diagnose the cause, correct it outside the
candidate and measure the exact same local command at the same HEAD.
Preserve a separate complete diagnostic log. Do not change the command,
coverage, environment policy or evidence to get a PASS. The lead must
inspect both logs, confirm the cause and obtain explicit approval for
one verification-only handoff of this report:

```json
{
  "task_id": "<failed native task ID>",
  "head_sha": "<clean candidate SHA>",
  "contract_sha256": "<original preflight digest>",
  "validation": "<exact local label>",
  "command": "<exact original command>",
  "diagnosis": "<cause established from the failure>",
  "remedy": "<specific action taken and why it resolves the cause>",
  "failure": { "exit_code": 1, "duration_ms": 123, "log": { "path": "<root-relative failed log>", "sha256": "<digest>", "bytes": 123 } },
  "proof": { "exit_code": 0, "duration_ms": 456, "log": { "path": "<root-relative diagnostic log>", "sha256": "<digest>", "bytes": 456 } }
}
```

Use observed numbers, never example values. The approval binds the
SHA-256 of `JSON.stringify(JSON.parse(reportText))` in original key order.
The digest detects substitution; it is not itself authorization or proof
of who produced the measurements. Keep both logs under the trusted root,
outside the issue checkout. With the current clean checkpoint, unchanged
wrapper and approved digest:

```sh
node "$cli" recovery --root "$PWD" --lane "$lane" --issue "$issue" \
  --action adopt --assignment-file "$original_wrapper" --checkpoint "$checkpoint_id" \
  --settlement-evidence "$settlement_evidence" --remediation-file "$report" \
  --approve-remediation "$approved_digest" --dev-env
```

The failed run stays in `history`. Follow the
[verification-only worker handoff](../../issue-implement/references/worker-recovery.md#verification-only-after-result-loss)
with the returned `verificationOnly`, unchanged assignment and fresh marker.
Bind a new live registered worker before releasing it. No edits, commits
or merge. Require a new Result, `return`, independent `verify --dev-env`
from the first through the last original local check, then `record`.
Neither diagnostic evidence nor a prior PASS counts. Require fresh exact-head
review on all original axes and full remote CI. On any further failure
preserve both runs and stop; no second replacement or additional authority.

### Retiring an unavailable failed worker

Never recreate a missing native file. The original macOS structured failure
above may be **retired as failed**, not admitted, when both its canonical
task and child session have disappeared. This is not a fallback on read
errors, stale identity, partial retention, plain Result loss or an executed
replacement. A rejection before verification started (next section) still
requires its own live sources and separate approval.

Inspect the locked first run's original assignment, accepted contract,
dispatch, terminal return, final answer, incomplete admission and real
command logs. New structured null captures record the paired session digest
at return; a known failure to establish pairing blocks retirement. Older
captures without this field cannot establish all historical tool effects.
Do not infer settlement from a terminal answer. The original lead must
independently confirm command close, absence of remaining work, descendants,
delegates and other writers, current ownership, clean unchanged checkpoint,
no PR and no conflicting external effects. Stop on any unresolved ownership
or settlement. Retain a separate assessment including limitations in owner
`.omo/` outside the checkout.

Obtain a **new** explicit approval for `SHA256(JSON.stringify({predecessor,
remediation,wait,settlement}))` in that order. `predecessor` is SHA-256 of
the compact original first recovery state (not a wrapper or later history);
`remediation` is the approved report digest; `wait` is the separately
approved rejected-wait session digest or `null`; `settlement` is the exact
`{path,sha256,bytes}` assessment reference. Pass that compact reference as
`--settlement-evidence` and the new digest as `--retire-source` alongside
the original remediation options or `--replace-wait`. No approval carries
over to a changed assessment or an unrelated replacement.

Retain all predecessors through record. The new marker binds this decision.
Only the new live worker may perform the authorized verification or precise
upstream integration. Require its complete Result, all independent lead
checks from the start, fresh review and full CI. No historical pass, new
attempt allowance, extra edits or authority follows from retirement.

### Rejected wait before verification started

For a macOS `verificationOnly` or `upstreamRepair` dispatch, `resume-wait`
at the trusted root can authenticate the fresh **adoption** marker and
checkpoint. Wait for the persisted `bound` identity in the same epoch.
Do not substitute an unchanged-head follow-up marker.

Keep the complete marker on its own line in the native prompt. Never ask
the worker to transcribe the contract again into a shell command. At the
trusted root, use Bash to pass the persisted compact JSON as **data**:

```bash
--marker "Fluo recovery dispatch: <id>:<original.sha256>:$(<.omo/implementation-recovery/<id>/original.json)"
```

The lead supplies the exact run ID and digest and checks this single argv
value against the complete issued marker before dispatch. Never evaluate
JSON as shell code. The reader still authenticates the complete marker,
registered worker, persisted binding and checkpoint.

An older reader could reject the adoption marker before checkout access.
Only for the first approved verification-only remediation, retain its
`return` as `incomplete`, settle the worker and inspect the full native
session. Require only trusted role reads and exactly one foreground
`resume-wait` rejected with `resume is not awaiting release`, no other
work, no Result, no candidate change. Obtain a **separate** approval for
the SHA-256 of that entire terminal session. Use the original `recovery
--action adopt` command with the unchanged assignment, checkpoint, fresh
settlement evidence and `--dev-env`, replacing **both** remediation options
with `--replace-wait <approved-session-sha256>`. Never combine modes.
Bind a distinct live worker once. All previous runs and the original
remediation approval remain mandatory through `record`. No edits, executed
checks, substitute evidence or verification credit.
Run all original checks from the beginning, independently verify and review
as above.

If the replacement itself stopped **before release** because a worker
transcribed the marker incorrectly, preserve this distinct incident too.
Only one separately approved correction of this delivery is allowed.
Require the same canonical command and a single quoted JSON argument
with the original ID, digest and assignment, an authenticated
`stale scope resume marker` rejection and no other work. Never use that
rejected data as input. After confirming settlement, pass the newly
approved full session digest as `--replace-wait`. Keep any original
retirement options unchanged. The earlier wait digest remains bound in
the original marker. Neither wait may be reused or dropped. Any subsequent
failure stops; there is no general retry for checks or failed workers.

### Approved upstream integration after a blocked local check

Only the `blocked` / `local-failure` case above may take this route, under
the same first-adoption, owner, clean checkpoint, settlement and budget rules.
Never infer an external remedy from an intermittent PASS. Inspect the original
failure, a separate diagnostic demonstrating the mechanism, and the exact
upstream diff. Establish that the change addresses the observed failure
without weakening coverage. Stop if the evidence is insufficient.

Use the same report, **replacing** `proof` (never combining the two) with:

```json
"upstream": {
  "repair": "<full upstream commit SHA>",
  "paths": ["<affected repository file modified by that commit>"],
  "diagnostic": { "path": "<root-relative independent evidence>", "sha256": "<digest>", "bytes": 123 }
}
```

List every implicated repair path, including the source template for a
generated test. Refresh `origin/<base>`. The repair must be on that branch,
advance the original base independently, and modify every listed path in its
first-parent diff. These checks do not establish causality. Describe the
mechanism, limitations and coverage in `diagnosis` and `remedy`. Obtain
explicit approval of the new report digest **for integration**, not reuse
of a same-head approval. Use the same `--remediation-file` and
`--approve-remediation` command above, never `--upstream-repair`.

Expect `failedHead` and `upstreamRepair`, **not** `verificationOnly`.
Follow the [local integration](../../issue-implement/references/worker-recovery.md#upstream-test-repair)
and fresh dispatch, verification, review and CI requirements below. Preserve
all original evidence through record. No retries or alternative handoff.

## Upstream test repair

Only for a first macOS `implement` adoption without a PR, prior history,
correction or `failedCandidate`: the authenticated worker completed, ordinary
admission accepted its Result (possibly after process settlement), then the
independent `verify` stopped at the original `pnpm test:node` with exit 1.
Never repeat `verify`, edit a receipt or substitute a diagnostic PASS.

Confirm no writer or delegated work remains. Inspect the original logs and
the actual repair diff; establish that it fixes the baseline, not the issue
code, without losing coverage. Refresh `origin/<base>` and use the **exact
repair commit**, not a later tip. Its first-parent diff must modify every
failed `.test.mjs` file reported by the Node spec summary. This is a necessary
check, not proof of semantic correctness. Its unique merge base with the
clean failed head must be the original starting head and accepted base.
Use the current clean failed-head checkpoint, not the original handoff ID.

The spec reporter counts a test deadline as `cancelled`, not `fail`.
When a nonzero original receipt has cancellations, require a complete,
consistent summary with one source location per failure **and** cancellation.
Every cancellation must have a matching timed-out test title in the run
and its explicit `test timed out after …ms` diagnostic in the final report.
For example, `fail 0`, `cancelled 1` with one such location requires the
exact upstream modification of that test file. With mixed results the
repair must cover **all** implicated test files. A signal, a stopped lead,
a child cancelled by its parent, incomplete output, an observer deadline,
or a diagnostic PASS cannot authorize this handoff. Preserve the failed
receipt and both streams. A valid match permits only the existing one-shot
repair process, never admission of that execution as a pass.

```sh
cli=.agents/skills/execute-lane/scripts/lane-v4-cli.mjs
node "$cli" recovery --root "$PWD" --lane "$lane" --issue "$issue" \
  --action adopt --assignment-file "$original_wrapper" --checkpoint "$checkpoint_id" \
  --settlement-evidence "$settlement_and_repair_evidence" \
  --upstream-repair "$full_repair_sha" --dev-env
```

Use the trusted lead checkout and normal ownership grants. A blocker,
active/pending/exhausted retry, stale checkpoint, unavailable native source,
missing stream or previous review/local-check fact prevents this handoff.
Linux managed sources are not eligible. The old run remains in `history`.
Give the returned `failedHead`, `upstreamRepair`, `adoption`, marker and
unchanged assignment to one new registered implementer. Explicitly authorize
only the [local integration](../../issue-implement/references/worker-recovery.md#upstream-test-repair)
if permitted. Include the trusted updated role exception in the assignment;
if the older assigned checkout forbids it and no superseding authorization
exists, stop before dispatch. Bind live before release. Require a fresh native Result,
`recovery --action return`, `recovery --action verify --dev-env` (all local
requirements from the start, including any after Node), then ordinary
`record --phase implement` with the new Result. Use the same root, lane and
issue throughout. No `admit` step, PASS reuse or second replacement. On
failure preserve both runs and stop. Require fresh exact-head review and
full remote CI before merge; no new authority is granted.
