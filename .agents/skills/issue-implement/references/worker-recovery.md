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

On macOS the trusted `resume-wait` reader also supports a `verificationOnly`
or `upstreamRepair` adoption with its **original adoption marker**, not a
follow-up marker. Use the lead's short Bash command to read the exact
`original.json` bytes as a single quoted argument. Do not retype, reformat
or edit the JSON. Require `status:"released"` at the trusted root before
entering the checkout. This authenticates only the current live binding
and checkpoint; it grants no extra work. Do not use this command for an
ordinary adoption or a managed worker.

### Verification only after Result loss

If the lead supplies `verificationOnly`, it overrides ordinary adoption's
permission to edit. Wait outside the checkout for the fresh live recovery
binding and checkpoint confirmation. On Linux wait for the new managed
receiver and use only its transport. Confirm the assigned branch, physical
worktree, exact `head_sha`, `tree_sha`, clean status and cumulative
`changed_files` from the unchanged original starting head. Do **not**
edit, stage, commit, merge or repair anything. Run every original local
requirement on that candidate and check identity again. On any failure
or drift, stop with evidence. Otherwise return only a fresh exact Result
as the final answer, with the original previous head and the existing
candidate commit. Never copy a prior worker's claims or evidence. The lead
must independently rerun all local checks before record.

### Upstream test repair

Only when the trusted adoption returns both `failedHead` and `upstreamRepair`
and the lead explicitly permits local integration (independent Node failure
or approved upstream diagnosis of a blocked local check, never a
`verificationOnly` handoff): after live binding and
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
