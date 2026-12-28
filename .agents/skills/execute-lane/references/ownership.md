# One issue writer

The lead runs the trusted CLI from the assigned implementation worktree root.
`<primary>/.omo/issue-ownership.sqlite` (parent of the common Git directory)
serializes **linked worktrees only**. Before claim, dispatch or release, independently
check other leads, clones, hosts, legacy records and actual OMO worker/command
closure. A timeout, disconnected observer or empty local store proves nothing.
If ownership, shutdown or prior spending is uncertain, stop. Never steal, expire,
delete or reset a claim. Keep the same primary root for the issue.

```sh
cli="$trusted_root/.agents/skills/execute-lane/scripts/ownership.mjs"
node "$cli" status "$repo" "$issue"
attempt=$(node -p 'crypto.randomUUID()')
node "$cli" claim "$repo" "$issue" "$attempt" --workers-closed
node "$cli" guard "$repo" "$issue" "$attempt"
```

`repo` is `owner/repo` matching both origin URLs (absolute paths for local Git).
Keep the non-secret attempt UUID with the lead's assignment reference, not in
the issue or a credential. `status` reports `owned`, `attempts`, `pushAttempted`,
`failures`, `pending`, `exhausted`, never the UUID. If a prior writer is still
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
One correction applies only to this attempt. Three failures of one cause or
five total stop the issue across sessions. Neither a claim nor a retry grants
dispatch, review credit, push, merge or deletion. Recheck current issue and HEAD.
