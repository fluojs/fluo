# Independent clean attempts

This recovery mode selects a new branch in the existing lane. It does not
resume a previous assignment and never clears or rewrites its blocker.

## Preserving a terminal recovery without a phase blocker

Do not manufacture a failed `record` to obtain an explicit blocker. For
an original, unpublished implementation with a dirty, unchanged starting
HEAD and a matching saved checkpoint, `attempt-source` also recognizes:

- `incomplete`: the digest-bound original dispatch, terminal null return
  and incomplete wrapper agree. The only reasons are missing Result,
  unchanged HEAD and dirty worktree, with no processes at observation.
  A missing native task file can use that archived terminal record only
  for preservation. A differing current task blocks selection.
- `bound`: the same native task, child, parent and prompt are now terminal
  at a later epoch. This is evidence of lost continuity, **not** a valid
  return. A missing, running or same-epoch task is not eligible.

Keep the returned `source.recovery` intact in both source-bound records.
For a saved completed task, the only allowed metadata transition is from
`resident` at completion to `rpc_detached` with both matching host claim
and PID removed and a nondecreasing update time. All other fields must
still match. Hash the original captured task, never the detached copy.
The task record alone does not establish settlement. Independently verify
the original worker, descendants, pending requests and other writers are
settled, external ownership is resolved and the exact new attempt is
authorized. Otherwise stop before reservation. Keep the original checkout,
checkpoint, native records, referenced recovery artifacts and pinned
producer intact through publication. Never adopt their edits or Result as
the new implementation. All ordinary gates below still apply.

### Failed auto call on the first independent branch

A pending return with a phase blocker cannot use either archive path;
reservation and publication both stop for reconciliation.
A clean first independent attempt with `return-pending` and no blocker may supply an
archive source only for an authenticated terminal null return with one
unmatched foreground Bash error, otherwise paired reads, and an empty
command inventory at the original detached producer. Keep the original
native session, producer, task and diagnostic intact. The original seal
and admission remain failures. Do **not** replay the command, relabel it
as a structured rejection or infer that an unmanaged command had no effect.

Before reserving another branch, independently inspect the complete
transcript, actual command and its effects (including external resources).
Unknown or nonempty effects block this path. In addition to ordinary fresh
settlement, bind `settlement.reviewed_session_sha256` to the exact
`source.recovery.session_sha256`, `unmanaged_effects: "none"` and
`command_review_ref` to the preserved assessment. Obtain new source-specific
authorization. These checks do not release or repair an old binding.

### Unserved follow-up on a clean first attempt

`followup-bound` is not itself proof of failure or settlement. An
unchanged-head follow-up is eligible for a **new independent branch only**
if its original commands are sealed, successful and fully settled with
no Result or edits, and the original and follow-up transcripts, tasks,
producers and worktree still authenticate. The follow-up must have ended
exactly one epoch later with only reads and a single wait for the standard
identity probe. Its command store must have no launch or receipt.
Never service or rebind that old request. Neither a timeout nor the
terminal worker message proves the wait process exited.

Review both transcripts and the original command inventory. In addition
to all earlier approval and settlement fields, require the original
`reviewed_session_sha256`, `command_review_ref` and `unmanaged_effects`
checks above and bind `settlement.reviewed_followup_sha256` to
`source.recovery.followup.session_sha256`. Record independent confirmation
of actual waiter and descendant settlement in `settlement.waiter_settlement_ref`.
If any effects, work ownership or settlement remain unknown, do not proceed.
No existing result or validation is admitted or reused.

### Preserving edits after an unserved tail

For a dirty first independent `return-pending` with a coverage mismatch,
the original detached producer must have a verified contiguous prefix of
settled commands and **no** execution artifacts for the remaining automatic
waits. The original terminal task must have no completed Result. All saved
paths must be in scope and the original checkout must match the checkpoint.
This does not make the failed seal valid. Never service late calls, copy
edits, rebind the worker, or transfer a check to a new attempt.

Review both the changes and the entire session. In addition to the command
review and fresh settlement above, require `checkpoint_review_ref` and
`waiter_settlement_ref` in settlement and `settled_wait_tokens` matching
`source.recovery.unserved` in order. Independently confirm every waiter
and descendant ended; native tool responses alone do not prove that.
Preserve the old worktree and all evidence. A new authorization is required
for a clean attempt with its own implementation, validation and review.

## Lead integration

Use `lane-v4-cli.mjs` with the original `--root`, `--lane` and `--issue`.
Inputs must be owner-controlled files below the root `.omo/`. Do not run
`init`, clear the source blocker or replace an isolated fix-back clone.

1. `attempt-source --repository owner/name` returns the precise source for
   `settlement` and `approval` below. After independent inspection, use
   `independent-attempt --repository owner/name --attempt-input <file>`
   with `{approval,settlement}`. This is an explicit new assignment; the
   older checkout stays intact. Check again before each additional attempt.
2. `attempt-preflight --footprint-file <file>` takes the authenticated
   `prepared.footprint` object. Include the returned marker as a standalone
   line in the registered preflight prompt. Require the complete answer as
   JSON with `contract_input`. While that task is live call
   `bind-attempt-preflight --footprint-file <file> --task-id <id>`.
   A registered `in-process` preflight without `host_session` must have
   exactly one native JSONL in `children/<task>/sessions/<task>/`, with
   matching timestamp, child ID, root, lineage and notification epoch.
   Bind while live; never import a completed response after a missed bind.
   Process-backed workers still require their recorded session path.
   `set-fact --kind preflight` verifies its actual final return. Never
   substitute a contract from another attempt.
3. The first implementation requires prospective `recovery --action open`,
   binding, managed execution, `return` and `record`. Run future fix-backs
   through the same managed gate. Refresh `--attempt-approval <file>` with
   the approval object before every plan for publication or merge. After
   branch selection refresh host ownership for the new branch. Merge and
   cleanup require separate approvals. Cleanup targets the selected branch
   only. Authorizing work on it never authorizes deleting an archived copy.

Use `scripts/independent-attempt.mjs` from trusted lead code:

1. Under the lane write lock, call
   `inspectIndependentAttemptSource(root, lane, issue, repository)` to obtain
   the exact source identity. Authenticate settlement and ownership for that
   source, obtain explicit clean-attempt authorization, and call
   `beginIndependentAttempt(root, lane, issue, {repository, observation,
   settlement, approval})`. Save only the returned issue entry in the same
   lane. No other lane entry is changed.
2. Read `entry.independent_attempts.selected`. Bind registered preflight
   preparation, the actual native return, and the finalized contract to its
   `id`. Call `requireIndependentPreflight(entry, contract, evidence)` before
   recording the fresh preflight. Persist the returned evidence as
   `entry.facts.preflight.independent_attempt`.
3. Only dispatch ordinary `implement` from the saved attempt base and
   attempt-specific preflight. Call `requireIndependentDispatch(entry, input)`,
   then use the managed execution path, not legacy process observation. Bind
   the native task before work; a prospective reservation alone does not
   authorize commands or a second dispatch. After normal managed admission call
   `requireIndependentAdmission(entry, input, admission)` before recording the
   Result. Store the returned object at
   `entry.facts["independent-admission"].value`. Subsequent fix-backs
   and exact-head reviews still follow the normal gates. Preserve the admitted
   implementation commit in the eventual publication head's ancestry.
4. Immediately before publication, call `guardIndependentAttempt(root,
   lane, issue, {observation, approval, head, publication})` in addition to
   the normal exact-head and policy gates. It rechecks the archived work,
   selected checkout, resource custody, remote advertisements and PR
   inventory. Do not publish from an earlier guard result. Require the
   remote write itself to compare the observed expected remote ref (empty for
   the first push), not merely to check that the push is a fast-forward.

The observation callback is synchronous and must perform a fresh,
authoritative read for `{issue, repository, branches}`. Return
`{repository, issue, issueState: "OPEN", failures: [], base,
remoteBranches: {[branch]: sha}, prs: [{number, branch, headSha}]}`.
`base` is the advertised `refs/heads/main` tip. The branch map must cover the
whole `issue-N` branch family, including `isolated/issue-N-*`, plus the
explicit branches; it contains only refs confirmed present. `prs` must
include all states, fork heads, and PRs
linked to the issue regardless of their head name. Do not translate partial
pagination, authentication errors or failed lookups into an empty inventory.

The lead authenticates the following evidence before supplying it. These
records are bindings, not self-authenticating user or worker claims.

- `settlement: {source, state: "settled", evidence_ref, checked_at}` proves
  that prior assignments, descendants and pending work cannot write the
  preserved checkout. `source` is the identity from source inspection.
- `approval: {source, purpose: "independent-attempt", approved: true,
  external_delegation: false, resource_conflict: false, approval_ref,
  resource_evidence, checked_at}` binds explicit authorization and separately
  confirmed external ownership to that same identity. Reobserve and pass
  this evidence at publication; reuse the original approval reference, not
  the earlier observation. Unknown ownership is not `false`.
- `evidence: {attempt_id, contract_sha256, task_id}` is the verified
  registered preflight receipt, not a worker envelope. It binds the selected
  attempt, finalized contract and actual native task.
- `admission: {attempt_id, profile: "managed-linux", status: "accepted",
  marker, head_sha, task_id}` is built by the lead from the independent
  managed return/admission path. `input` is the original managed assignment.
- `publication`, if present, is the lead's previously authenticated
  publication identity `{branch, remote_head, pr}`; `pr` is an observed PR
  number or `null`. It must match the fresh advertisements and the selected
  issue branch exactly. Omit it for the first publication.

Timestamps are UTC ISO strings and must be within ten minutes of their
corresponding guard. The constructor checks `origin/main` against the fresh
remote advertisement and creates `issue-N-attempt-K` at that exact tip.
Later guards allow forward upstream movement while the attempt base stays
an ancestor. Missing archived directories, ref or checkout changes, or a
new competing publication are blockers, not invitations to repair history.

The new checkout shares Git object storage, but copies no source edits,
index, receipts, or authority. This is not an OS sandbox. Use the managed
producer and keep the preserved worktrees out of worker write scope. Source
comparison covers branch, checkout identity, index entries and nonignored work;
ignored files remain in place but are not verification evidence. If reservation
creates a worktree and a subsequent check or atomic lane save fails, leave the
unrecorded checkout for inspection; a new reservation fails closed on it.
