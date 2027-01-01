# One issue writer

The lead runs the trusted CLI from the assigned implementation worktree root.
`<primary>/.omo/issue-ownership.sqlite` (parent of the common Git directory)
serializes **linked worktrees only**. Before claim, dispatch or release, independently
check other leads, clones, hosts and actual OMO worker/command
closure. A timeout, disconnected observer or empty local store proves nothing.
If ownership, shutdown or failure history is uncertain, stop. Never steal, expire,
delete or reset a claim. Keep the same primary root for the issue.

```sh
cli="$trusted_root/.agents/skills/execute-lane/scripts/ownership.mjs"
node "$cli" status "$repo" "$issue"
attempt=$(node -p 'crypto.randomUUID()')
node "$cli" claim "$repo" "$issue" "$attempt" --workers-closed
node "$cli" guard "$repo" "$issue" "$attempt"
```

`claim` and reservations under the claim require the registered linked
worktree at `<primary>/.worktrees/issue-<number>[-suffix]` and the matching
branch. A primary checkout, different issue or moved directory cannot host
the writer. Use the verified physical path for `isolated:false` dispatch.

For explicitly requested local CI, append `--require-local` to `claim`
after any `--remote-checked`. `status.localRequired` remains true for that
issue even after release. Only the requirement persists across attempts,
not the review or its result. See [local acceptance](guard.md#accept-reviews-before-requested-local-ci).

`repo` is `owner/repo` matching both origin URLs (absolute paths for local Git).
Keep the non-secret attempt UUID with the lead's assignment reference, not in
the issue or a credential. `status` reports `owned`, `attempts`, `pushAttempted`,
`failures`, `causes` (each `{name,failures}`) and `pending`, never the attempt UUID.
If a prior writer is still
registered, only after confirming its identity and actual shutdown, run from
**its** checkout: `node "$cli" release "$repo" "$issue" "$old_attempt" --workers-closed`.
Missing ID or checkout: stop. Release likewise after normal completion, before
authorized removal, never as cleanup authority. Use a fresh UUID for every claim.

- **Before first push:** preserve the old branch, files and evidence; claim a
  new clean worktree and new branch from the approved base. Never adopt old PASS.
- **Immediately before the first network write**, after current gates, run
  `node "$cli" push-intent "$repo" "$issue" "$attempt"` once. An error or lost
  response is not permission to resend.
- **Attempted or uncertain:** first compare live ref, PR (including closed and
  merged) and merge result. Stop on ambiguity. Append `--remote-checked` to
  `claim` only after that comparison; this preserves the boundary even for
  uncertain sends. Keep the same PR. Recheck before any further write.

An absent ref alone does **not** prove a non-send. Only with evidence that
the operation had no effect (for example, launch failed before Git started)
record `fail … push-not-sent <failure-digest>`. Confirm closure, release and
claim with a new UUID and `--remote-checked`. Use `retry` with fresh proof of
non-delivery and confirmed absence of the ref, PR and merge. Recheck and
review the same target in this attempt. Only `guard` with `retryPush: true`
and a fresh `remote.delivery: "not-sent"` permits another first push.
Record `push-intent` again before sending: this consumes the single retry.
Even a second proven non-send cannot renew that allowance.
Require an atomic absence check (`--force-with-lease=refs/heads/<branch>:`
with an **empty** expected value and the exact reviewed SHA as source).
Never overwrite an existing branch. A new uncertain result blocks again.

Record a failure with `node "$cli" fail "$repo" "$issue" "$attempt" "$cause" "$sha256"`.
Use a stable lowercase cause key, not a session, timestamp or HEAD. Retain the
diagnostic for retrospective; supply only its digest. Before retry, independently
verify materially new evidence and use `node "$cli" retry "$repo" "$issue" "$attempt" "$cause" "$new_sha256"`.
One correction applies only to this attempt. Count preflight and writer
failures together across sessions for diagnosis only. A retry must match
the pending cause and cannot reuse any failure or retry digest from either
stage. A new timestamp, path or ID alone is not evidence. Before a second
correction of the same cause [reassess the design](../../issue-implement/SKILL.md#corrections-and-handoff).
On stop confirm closure before finishing reservations and releasing the
writer. Keep the database intact, including historical approvals and
extension rows. They no longer affect admission.
Neither a claim nor a retry grants dispatch, review credit, push, merge or
deletion. Recheck the current issue and HEAD.

Run `retry` when ready to do the corrective work. After verifying that
the correction succeeded, run `node "$cli" recovered "$repo"
"$issue" "$attempt" --workers-closed` before unrelated work or CI waits.
`fail` or `release` also closes the interval. A lost session does not stop
the clock. `status.retryMs` includes any open interval and is for
retrospective reporting only. Neither `retry` nor `reserve` returns a
`deadline`. Command timeouts and the shared 429 cooldown still apply.

## Live reviews

Keep the full reservation while validating returns and [correcting inputs
or presentation](../../review-head/SKILL.md#live-correction). Confirm the
same live tasks, ownership, reservation and cooldown before steering.
Never reserve a subset or replace a reviewer. Retain errors, causes, new
evidence and replies in the existing retrospective observations. This
clarification within a live group is not a new writer attempt. `guard`,
writer `fail` and `retry` require closed groups. After closure use normal
failure recording and fresh proof, never session restoration.

## Shared capacity

Independent issues can run model groups concurrently without a shared
headcount limit. `status.agents` reports reserved workers, not an admission
limit. Keep one model group per issue and **one Node suite slot per clone**.
Run from the owning worktree using the trusted CLI.
Before a gap investigation or after releasing the writer, run from the primary
checkout with `-` in place of the attempt for `preflight` or `retro`.
Reserve each issue's complete review group with all selected axes from `inspect`:

```sh
node "$cli" reserve "$repo" "$issue" "$attempt" review contract code verification
node "$cli" reserve "$repo" "$issue" "$attempt" node
node "$cli" cooldown "$repo" "$issue" "$reservation" 60000
node "$cli" finish "$repo" "$issue" "$reservation" --workers-closed
```

The first two lines are alternatives. Use `implement` or `fix-back` for a
writer. Keep each returned `reservation` with its actual task IDs; reserve
`node` separately before any original `pnpm test:node` run, including
[one inside `pnpm verify`](guard.md#one-node-run). If the Node slot is busy,
wait for its release. During a model cooldown, wait `status.retryAfterMs`
before reserving a new model group. Recheck eligibility after either wait.
On the first provider 429 immediately use `cooldown` with the remaining
backoff in ms (default 60000). This pauses new model groups only. If first
seen at `finish`, append the backoff to that command. Never release running
siblings. Finish from the same checkout after confirmed group closure or
confirmed non-launch. Reconcile `status.reservations` for this issue after
interruption; no automatic expiry. Capacity grants no other authority.

### Gaps before a writer exists

Reserve from the primary checkout. For preflight only, `finish` requires an
explicit outcome after closure. Record a retryable failure and release its
slot in **one** call, not a separate writer `fail`:

```sh
node "$cli" reserve "$repo" "$issue" - preflight
node "$cli" finish "$repo" "$issue" "$reservation" --workers-closed --failed "$cause" "$sha256"
node "$cli" reserve "$repo" "$issue" - preflight "$cause" "$new_sha256"
node "$cli" finish "$repo" "$issue" "$new_reservation" --workers-closed --completed
```

Use the failed cause and independently verified new evidence only for a
pending retry. The new reservation starts a measured retry interval.
A pending gap blocks writer claims. After releasing a writer, investigate
new gaps even if a
writer failure is pending. The investigation cannot consume its correction:
once the gap closes, the writer still needs fresh evidence for `retry`.
A reservation never grants writer authority.

Use `--completed` only after verifying the operation completed. For a
confirmed interruption or non-retryable contract error, use `--stopped`
and stop; it closes the interval without clearing a pending failure.
If closure or outcome is unknown, keep the reservation. Append any 429
backoff after the outcome arguments. A completed investigation is not
approval of a proposed change: check the live issue again.
