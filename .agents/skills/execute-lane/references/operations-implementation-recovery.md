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
   failure evidence or authorize a different commit.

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

### Joined replacement Result

Only for the verified upstream handoff above, if `return` reports **only**
`missing-result`, the lead may recover a short prose preface joined directly
to a multiline Result without a newline. The same completed terminal message
must contain phase-tagged `commentary` text followed by exactly one nonempty
`final_answer` text block containing the entire raw JSON Result. No braces
or JSON fences in the preface, extra objects, trailing prose, missing phase
metadata, empty/error returns or changed HEAD. Never split the text by hand,
redispatch, or open another handoff.

Run from the updated trusted root. Include `--ownership-file "$grants"` in
`common` when required. Stop on any error or incomplete validation.

```bash
cli=.agents/skills/execute-lane/scripts/lane-v4-cli.mjs
common=(--root "$PWD" --lane "$lane" --issue "$issue")
admission=$(node "$cli" recovery "${common[@]}" --action recover-format) &&
node "$cli" recovery "${common[@]}" --action verify --dev-env &&
node "$cli" record "${common[@]}" --phase implement --result-json "$(
  node -e 'process.stdout.write(JSON.stringify({ok:true,agent:"fluo-issue-implementer",
    implementation_result:JSON.parse(process.argv[1]).result}))' "$admission"
)"
```

`format-recovery.json` binds the original return and incomplete admission,
baseline, terminal session digest and fresh admission without replacing any
evidence. Both `verify` and `record` reauthenticate the proof, terminal and
exact merge. All declared local checks must pass anew before recording.

### One validation-only continuation after a replacement error

This is **not** another adoption, a retry of `return`, or permission to use
a later epoch's Result. Only the macOS upstream handoff above qualifies.
The bound replacement must have been running in epoch 0, then captured as
`return-pending` with a null Result, `error`, absent/null response and only
`adoption: expected completed replacement worker`. The same native worker
must now have a strictly later terminal epoch and timestamp with unchanged
lineage, session and prompt, and a matching notification epoch. The latest
task must be `completed` with an authenticated response, or `error` with
the `final_response` field **absent** (not null, empty text or JSON).
For an error, never consult earlier assistant text. For example, a completed
epoch 4 followed by a response-less error in epoch 5 proves only settlement
of epoch 5. No intermediate or terminal response supplies implementation
success. A change during settlement or after reservation blocks continuation.

Stop unless all project tasks have settled, all delegated work is closed,
the clean checkpoint still matches the exact two-parent merge and authored
delta, and there are no worktree processes, pending retries, blockers or
ownership changes. Project-wide inventory checks reject live, pending or
unknown task states except the single worker being bound. An unrelated
historical task with a known terminal status needs no `terminal_at`; the
bound source still requires its authenticated timestamp.

`lost` is not a terminal success or evidence that work stopped. Never
infer settlement from record age, boot history or the wall clock. Only the
independently settled isolated losses below can be excluded from liveness.

Obtain a **separate explicit operator decision** for
validation only at that exact run, head, tree and accepted contract. Prior
merge, adoption or retry authority does not count. Never synthesize approval
from an observation. Use a protected owner file under `.omo/` containing
exactly these JSON fields:

- `purpose`: `baseline-validation-only`; `approved` and `no_pending_work`:
  boolean true.
- `run`: the pending replacement run ID; `checkpoint`: the current clean
  checkpoint ID; `head` and `tree`: its full commit and tree SHAs;
  `contract`: the accepted preflight SHA-256.
- `approval_ref` and `settlement_ref`: nonempty references to that decision
  and the independent settlement evidence respectively.

**No lost tasks:** use the unchanged approval above. Omit `lost_tasks`.

**Isolated losses only:** the authenticated lead must independently check
each loss. In the same protected file add `lost_tasks`, an array with exactly
one entry per current lost task in the project's native store:

```json
{
  "task_id": "<native task ID>",
  "task_sha256": "<lowercase SHA-256 of the exact task JSON file bytes>",
  "settlement_ref": "<unique reference to the lead's finding for this task>",
  "no_delegated_work": true,
  "no_detached_work": true
}
```

Each finding must identify that task and digest, establish that its assignment
was unrelated, and document why no remaining delegated or detached work can
affect the candidate. Process observations alone cannot establish that.
These are lead findings, not new user grants or replacements for the
operator's `no_pending_work` decision. Do not edit, delete or reserialize
native records. Uncertain settlement, duplicate, missing or extra entries,
reused references and changed bytes all block the operation.

Only a disposed depth-one background in-process loss at epoch zero with
matching unrelated parent/root, the previous-process reattachment error,
no result or host session, and a consistent dead host claim qualifies.
The PID probe must report `ESRCH`; reuse or permission failure blocks.
Each sandbox must be distinct, canonical and outside the repository:
`~/.omo/wt/t<10 lowercase hex digits>/m`, matching the native spawn cwd.
Only non-applying `rcopy` patch fallback retained after `host_crashed`
with no changes applied and an unrelated missing nested worktree qualifies.
The merged directory must be absent (`ENOENT`), with no observed process
under its sandbox base. A dangling link is not absence.

The reservation freezes these findings. Preparation, binding, release,
return, independent verification and recording recheck the exact set and
current liveness. No other task receives an exception, no result is
imported and no PASS is inferred.

From the trusted root, use the same authenticated lead and canonical lane
path through recording. Issues with an ownership policy or any dependencies
are excluded, even when grants or recent observations exist. Do not remove
either to qualify. Run steps separately, re-plan after writes and stop on
any failure.

```bash
cli=.agents/skills/execute-lane/scripts/lane-v4-cli.mjs
common=(--root "$PWD" --lane "$lane" --issue "$issue")
node "$cli" recovery "${common[@]}" --action validate-only \
  --validation-approval "$operator_file" --dev-env
```

This consumes a single append-only `validation-only.json` reservation in
the source run and returns a distinct prospective assignment. Preserve the
original files, error and all receipts. If interrupted before saving `open`,
first reobserve the lane. Only while the original `return-pending` is still
current and no dispatch has occurred may the same lead repeat `validate-only`
with the identical approval. This reauthenticates the entire reservation,
preserves its ID and bytes, and restores only missing pre-dispatch files.
Changed evidence or assignment bytes, or any dispatch evidence, blocks
recovery. Never delete a reservation or create a second execution.

Dispatch exactly one **new** registered
implementer using the supplied `dispatch`, unchanged Input and contract,
the exact standalone marker, **verbatim `wait_command`**, trusted root and lane, pinned `head` and `tree`,
and the [validation-only worker protocol](../../issue-implement/references/worker-recovery.md#validation-only-continuation).
Supply the trusted role exception explicitly. Do not authorize integration.

```bash
# While the new task is live and waiting outside the checkout:
node "$cli" recovery "${common[@]}" --action bind --task-id "$new_task_id"
# Only after successful resume-wait and this same worker closing in its bound epoch:
admission=$(node "$cli" recovery "${common[@]}" --action return)
# Only after accepted admission:
node "$cli" recovery "${common[@]}" --action verify --dev-env
```

Binding alone is not release. Under the lane lock, `resume-wait` checks the
same live worker, lead, persisted dispatch, original failure and terminal
custody, task and process settlement, exact checkpoint and repair again.
It writes only the exclusive `validation-release.json` evidence in the new
run, never the lane JSON. The file alone is not proof of execution. Before
capture, `return` authenticates the registered worker's epoch-zero native
session. Its first shell call must be exactly `wait_command`, followed by
the successful matching `bash` tool result with the release JSON before
checkout work. Neither a quoted command, echoed JSON, an earlier epoch nor
a later receipt counts. `verify` and `record` repeat this check and compare
the captured call ID, session digest and receipt digest. A missing or changed
proof is not permission to retry dispatch. This assumes the native runtime
records are trustworthy; it is not isolation against a hostile host.

After every original local check passes independently, use the `record`
wrapper above with this fresh `admission`. There is no `admit`, format
exception, second continuation, candidate edit, merge, or earlier PASS reuse.
The macOS wait and no-edit rules are cooperative, not an OS sandbox.
Checkpoint and process observations cannot prove the absence of transient
edits or detached external work; operator settlement remains mandatory.
All ordinary exact-head review, CI and authority gates still apply.
