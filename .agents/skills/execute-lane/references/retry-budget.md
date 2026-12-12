# Bounded retry recovery

Execution state with `retry_budget: 1` uses bounded recovery. Do not add the
marker on load or rewrite an approved v2 planning ledger. Existing v4 files
without it keep their original adaptive, bounded or legacy retry behavior.
The marker does not authorize dispatch, branch changes, publication, evidence
admission, merge or cleanup.

## Recovery lifecycle

1. Record the canonical outcome of the normal stage. A transient failure or
   ordinary stage failure schedules a retry of that phase. An explicit
   child-contract error (or missing boolean `ok`), input-preparation failure,
   or operator-required outcome parks the issue with a typed blocker instead.
   A failed optional local verification still follows the existing
   current-head failure evidence and fix-back path.
2. Re-plan with fresh observations. A different canonical stage, dependency
   wait, missing authority, or failed observation is not overridden by a
   scheduled retry. `wait-retry` carries `phase`, `failure_class`, and a
   millisecond `retry_at`; after that timestamp only a still-current
   canonical action may carry `retry`. No child needs to wait for backoff.
   Backoff after the first through fourth transient failures is 5/10/20/40
   seconds; ordinary failures use 15/30/60/120 seconds.
3. Before executing a due retry, revalidate the same coordinated action and
   persist the recovery start under the existing exclusive lane lock.
   Preserve its unique operation ID. The active recovery exposes
   `wait-recovery`, `phase`, `operation_id`, and `deadline_at`; it is not
   authorization for duplicate dispatch or an elapsed-time ownership claim.
4. Close with the same phase and operation ID when the outcome is admitted.
   If the return is lost, first confirm that the recorded attempt has
   settled and that no commands or child may still touch the worktree.
   Explicitly finish the interrupted recovery with the same operation ID;
   this records its time and parks the issue without accepting evidence or
   redispatching. An expired deadline by itself proves neither settlement
   nor cancellation. Do not kill or restart running work on this signal.
5. An operator can clear the matching blocker after diagnosis. Clearing a
   retry blocker removes that phase's pending retry; only clearing
   `retry-time-exhausted` opens a fresh time budget. Facts, approvals,
   worktree identity and sibling issues remain unchanged. Re-plan before
   taking action.

An issue parks at three consecutive equivalent failures or five failures of
that phase without success, whichever comes first. The fingerprint binds the
phase and normalized failure diagnostics rather than the serialized raw
payload: object key order, run/session identifiers, heads, and timestamps do
not make a fresh failure. Original outcomes remain in the retrospective
store. The latest successful return resets the phase failure streak, not
the issue's cumulative time.

The 20-minute cumulative budget is **per issue** and charges only elapsed
time between explicit recovery start and outcome or interruption. It does
not charge the initial implementation or normal fix-back coding, backoff,
operator idle before start, review of another stage, or CI waiting. A single
attempt can overrun; the deadline tells the coordinator when the available
time ends, not that a live process stopped. The admitted outcome or explicit
interruption persists `retry-time-exhausted` at or above twenty minutes.
Independent siblings remain actionable; dependency and overlap decisions
still use their existing contracts.

## Engine integration

- Validate an optional version with `validateRetryBudgetMarker`. Call
  `applyChildResult(entry, phase, result, { retryPolicy, retryBudget, now,
  operationId })` after existing authorizations and admission. No operation
  ID is needed for a normal initial stage; an active retry requires its ID.
- Reserve with `beginRetryRecovery(entry, phase, { now, operationId })` and
  settle lost returns with `finishInterruptedRecovery(entry, phase,
  { now, operationId })`. These functions return a new issue entry; the
  caller holds the exclusive lock and saves it. Neither function dispatches
  or inspects a process. Only the trusted lead can attest to settlement.
- Use `decideNext(entry, obs, { now })` for a standalone decision. A
  coordinator can compute canonical decisions with `includeRetry: false`
  and call `withRetryDecision(entry, decision, now)` on the coordinated
  action to also cover actions introduced by coordination. Apply the retry
  projection to dispatch/output, not to the validation of a running review's
  exact-head and exact-policy readiness evidence. Do not release an occupied
  grant or accept a different wave just because the dispatch projection says
  `wait-recovery`.
- Run `clearRetryBudget(entry, phase, removedBlocker)` as part of the existing
  blocker-clear write, preserving its normal phase matching and audit.
