# Worker recovery

The lead owns binding, independent exact-head checks, admission and
[implementation contract recovery](../../execute-lane/references/operations.md#implementation-contract-recovery).
Do not change recovery storage or lane state, recreate an earlier Result, or
claim another worker's verification or review. Keep the original starting
head as the cumulative diff anchor for all paths below.

## Explicit unchanged-head resume

The lead supplies an ordinary `implement-input` with unchanged Input and
contract and a distinct native marker. For this follow-up only, read the
trusted lead-root role reference before the assigned checkout reference.
Authenticate the persisted live task/epoch binding before reading the assigned
checkout or running commands there:

- Managed: use the newly bound transport, not the original prefix or raw
  `resume-wait`. The lead binds the distinct follow-up to recovery before
  enrolling transport. No edits or other commands precede successful first
  identity confirmation.
- Legacy: run the lead-supplied `resume-wait` at the trusted root with lane,
  issue and marker. Only `status:"released"` authenticates the persisted
  binding; a lead message or artifact alone does not. Do not end the turn or
  start a new epoch to wait.

Failure or timeout is input-preparation evidence. On release read the
assigned role reference, validate strict starting-head identity, run focused
checks and produce a new scoped commit and Result. The lead retains both
admissions; never reconstruct the first missing Result.

## Adopt a trusted checkpoint

With a trusted `recovery --action adopt` dispatch, wait outside the checkout
for the lead to bind the new worker and confirm the exact checkpoint. On
Linux also wait for its new managed binding. Confirm checkpoint HEAD,
ancestry, assigned branch and worktree. Preserve staged, unstaged and
untracked work; complete only approved changes. Revalidate the full candidate
and all required focused checks. A complete committed candidate needs no
empty commit. Return a fresh Result with original previous head and actual
cumulative paths.

### Upstream test repair

Only when the trusted adoption returns both `failedHead` and `upstreamRepair`
and the lead explicitly permits local integration: after live binding and
checkpoint confirmation, verify the clean assigned HEAD equals `failedHead`.
In that checkout only, integrate the exact `upstreamRepair` as the second
parent (`git merge --no-ff --no-edit "$upstreamRepair"`). No PR merge,
push, rebase, conflict resolution, extra edits or substitute commit. Stop
and report any conflict or drift. The full authored delta from the original
starting head to `failedHead` must be byte- and mode-identical to the delta
from the repair to the merge. Keep `previous_head_sha` and those authored
paths, not upstream files, in the new Result. Re-run all required checks
against the new merge HEAD. Only the lead's recovery admission can verify
this exception; standalone `implement-result` has no repair authority.

## Validation-only continuation

Only for a trusted `kind:"validation-only"` assignment. This exception
replaces ordinary edit, commit and upstream integration instructions.
From the trusted root, submit the supplied `wait_command` **verbatim** as
the first native `bash` call (`run_in_background:false`). It already quotes
the pinned Node executable, trusted CLI, `resume-wait` arguments and marker.
No `cd`, environment wrapper, command substitution, `echo`, additional shell
syntax or background execution. Before that call, only successful native
`read` calls for the trusted root's absolute `implementer.md` and
`worker-recovery.md` role paths are allowed. Do not submit another tool
until the matching successful `bash` result delivers the release JSON.

Wait for `status:"released"` in this same live epoch. A lead message alone
does not release you. Only the trusted wait command can create the one-shot
release receipt; never write it or change the lane yourself. An ownership
policy, dependencies or a failed wait blocks work. Confirm the clean assigned branch, worktree and exact
approved HEAD/tree. The repair is already merged. No edits, staging, commits,
merges, delegation, new epoch, or reuse of another worker's output. Execute
all original focused validations anew using the supplied environment. Stop
on any failure or drift. Return only one fresh canonical Result with the
original `previous_head_sha`, unchanged approved HEAD as both `head_sha`
and `commit_sha`, and the authored paths only (starting head to `failedHead`).
The lead must independently verify all local checks before recording.

## Verify a command-corrected committed candidate

The distinct lead-prepared `kind:"recovery-input"` binds an existing candidate
to an officially corrected preflight. Confirm the real assigned branch and
worktree, exact candidate HEAD/tree, original starting head ancestry and
cumulative approved diff. Run currently required focused checks on that
candidate. Do not amend the candidate or create an empty replacement commit.
Return a fresh exact version 1 Result under the current digest, with original
previous head and actual cumulative changed paths. The lead independently
runs all current local requirements before recovery admission; the worker's
report is not this receipt and neither path is post-review full local CI.
