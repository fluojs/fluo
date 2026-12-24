# Shared dispatch capacity

All leads using the same trusted state root share `.omo/dispatch-budget.sqlite`.
There are five model slots and one local Node-suite slot. These are scheduling
limits, not provider quotas, credentials, or permission to run a lane stage.
They do not coordinate other machines, unrelated OMO sessions, or an older
lead that has not adopted this protocol. Use one trusted root for all leads.

## Before dispatch

1. On intake and resume run `dispatch-budget --action status`. Reconcile
   existing reservations with the original task IDs and execution receipts.
   A missing observer, old timestamp, idle lead, `pause` or 429 is not proof
   of termination. If ownership is unclear, retain the token and report it.
   Do not delete the database or steal another lane's token.
2. After fresh plan and preparation and before launching any task, pass the
   ordered array of `guide.capacity` entries to `reserve`. For a recovery
   worker use the original `implement` or `fix-back` stage. For replacement
   reviews use the complete **pending** axis set from the writer. Reserve
   one group per issue, never an individual axis from a larger group.
   Include every registered worker, including preflight and retrospective.
3. Dispatch only `reserved` groups, all in one background wave. Check the
   actual returned task IDs and retain the token with the wave evidence.
   `deferred` groups have no dispatch authority. Re-plan those groups on
   capacity release or after `retryAfterMs`, not on every idle event.
   A fresh eligibility check is still required; never turn a reservation
   into a substitute for an approved contract, live binding or grant.
4. On the **first** provider 429, immediately use `cooldown` with the group's
   token and remaining backoff in milliseconds in `retryAfterMs` (use 60,000
   if absent). Do not wait for sibling reviewers to stop. The group keeps
   all slots until explicit release. This pauses **new** model
   reservations across lanes. Never shorten a longer cooldown, interrupt
   other workers or retry the whole wave. Follow the existing failure
   classification and retry policy once capacity returns.
5. Release the exact token after all its tasks terminate or a positively
   confirmed non-launch. For a final 429 first seen at release, `release`
   can set the cooldown in the same transaction. Release does not accept a result.

Run the commands below from the lead root with the accepted lane path. Each
operation is one short transaction. `status` includes this lane's tokens,
and only occupancy information for siblings.

```sh
cli=.agents/skills/execute-lane/scripts/lane-v4-cli.mjs
budget() { node "$cli" dispatch-budget --root . --lane "$lane" "$@"; }
budget --action status
budget --action reserve --value '[{"issue":42,"stage":"preflight"},{"issue":43,"stage":"review","axes":["contract","code","verification"]}]'
budget --action cooldown --value '{"token":"<issued-token>","retryAfterMs":60000}'
budget --action release --value '{"token":"<issued-token>"}'
```

## Original Node runs

Reserve `{"issue":42,"stage":"node"}` as a one-element array before
`verification-run start`, or **before** `recovery --action verify` when
that invocation includes `pnpm test:node`. This also covers comparison
diagnostics and non-isolated recovery commands outside the detached runner.
Respect the runner's own host slot as well. If it is busy and no new run
started, return the unused token. Otherwise hold through recorded command
close and slot release, not merely observer termination. For a recovery
verify with no detached slot, reconcile the original process and recorded
streams before release. Never change Node's test set or concurrency. Let
independent builds and reviews proceed as their own gates allow.
