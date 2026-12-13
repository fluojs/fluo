# Structured managed requests (Linux)

Use `recovery --action restart-rejected` after `return` has preserved a
`transport-rejected-before-launch` observation. Authenticate the previous
native terminal response and unchanged clean starting HEAD. Bind both
markers afresh, including `--transport structured-v2`. At most two such
restarts are available before operator diagnosis. An active retry or
exhausted issue budget blocks this shortcut. Never rewrite an old malformed
shell request as a structured rejection.

`structured-v2` is a per-binding transport. It does not replace the existing
managed Linux gate, authenticated OmO native session, pinned producer,
worktree scope, settlement supervisor, or exact implementation `Result`.
Existing bindings without this profile keep their managed `auto` transport.
Do not convert or replay an existing binding into another profile.

## Worker and lead

1. The lead dispatches the exact assignment with its managed marker and,
   for this profile, `execution.transport:"structured-v2"`. The lead calls
   `managed-bind ... --task-id <native-task-id> --transport structured-v2`
   before the worker submits or edits. The response contains `transport`
   and lead-side `requests_argv`, not a shell prefix.
2. The worker calls `mcp_fluo_managed_submit` with
   `{"command":"<literal command>"}`. It receives an opaque `handle`
   and a command digest. This call does not execute or write a payload.
   No bash wrapper, cwd, launch options, shell escaping of the transport,
   or token assembly is accepted. The producer alone supplies the assigned
   cwd and launches the literal payload through its existing supervisor.
3. The lead can run the returned `requests_argv` to discover the native
   call ID and corresponding `lane_argv` once the authenticated submit
   result is visible. The lead services it with
   `managed-run ... --call-id <native-tool-call-id>` (not the handle).
   Repeated servicing of the same call reads the same claim/receipt and
   never reruns it. Do not submit a duplicate while it is outstanding.
4. The worker calls `mcp_fluo_managed_result` with `{"handle":"<returned handle>"}`.
   `pending` means keep observing the same handle. A `settled`
   response reports the actual exit code or signal and the last 2 KiB of each
   stream; full streams and supervisor evidence remain in the producer store.
   Nonzero exits and signals are actual execution failures, not transport
   rejections. The worker must obtain the terminal response before returning.
5. The lead verifies the terminal native return and runs `managed-seal`.
   The seal requires every submit to have a matching immutable disposition,
   every terminal response to match the native delivery, and every launch to
   have authentic supervisor settlement. Missing or mismatching tool results,
   unknown producers, raw bash, and unmatched evidence fail closed.

## Rejection and re-attempt

The trusted producer records `rejected-before-launch` only when the native
submission is authenticated but the command cannot be passed as the agreed
argument (blank, NUL, invalid UTF-8 representation, or ≥ 128 KiB encoded).
It writes a separate intake and delivery record with **no** launch claim,
streams, supervisor events, or receipt. The worker stops without a completed
`Result`; it never interprets a timeout, tool error, missing claim, signal,
`exit 127`, or incomplete supervisor evidence as proof of rejection.

The lead can consider a distinct re-attempt only after sealing a terminal
attempt containing **only** fully delivered, proven pre-launch rejections:
no command launched (even a successful one), no recovery command, and no
contradictory evidence. The retirement proof contains the seal and hashes of
the preserved transcript, intake, delivery, and producer inventory.
The lane additionally requires its owner-side authorization, unchanged
assignment/contract, clean unchanged candidate and a terminal native return
with no Result, and enforces its retry budget. Neither a worker tool result
alone nor a `managed-seal` success authorizes reopening an attempt.
Re-attempt binding requires the original structured assignment enrollment and
uses a distinct recovery generation; it does not replace the original binding
or use an unchanged-head resume or adoption slot.
