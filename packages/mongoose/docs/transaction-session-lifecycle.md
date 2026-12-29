# Transaction session lifecycle

[All topics](./README.md) · [Related section](../README.md#lifecycle-and-shutdown) · [한국어](./transaction-session-lifecycle.ko.md)

## Session cleanup and shutdown

When request cancellation or shutdown aborts a boundary after its callback has started, the boundary preserves the abort result but waits for the original callback to settle before rolling back, ending the session, or disposing the connection. This prevents ALS-backed work from continuing against an already-cleaned-up session or connection.

Nested `requestTransaction(...)` calls reuse the ambient session in both manual and delegated native transactions. They are tracked in `details.activeRequestTransactions` from the start until the outer session boundary settles, even if their own promises settle first. If the outer callback throws, the owning attempt still waits for started nested request work to settle before native rollback and session cleanup. While it waits, only nested request callbacks still running can use the ambient session. The existing transaction does not admit new boundaries or `afterCommit(...)` registrations. Shutdown cancels active requests and waits for this cleanup before running `dispose(connection)`.

## Retry distinctions

Rollback discards all hooks. Ordinary caught nested exceptions do not mark rollback-only, so a final commit retains writes and hooks. Native callback retries create a fresh owner and queue per attempt without carrying earlier failure values or rollback-only state; commit-only retries do not rerun the callback. External raw transactions and Redis `MULTI/EXEC` are unsupported; this adds no savepoint or durability guarantee. Follow the [shared-owner contract](../../../docs/architecture/transactions.md#result-based-rollback) for the complete rules.

See the [rollback and cleanup error contract](./guides/rollback.md#choosing-rollback-from-a-result).
