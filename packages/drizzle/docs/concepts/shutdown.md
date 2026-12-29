# Shutdown and status contracts

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./shutdown.ko.md)

During application shutdown, `DrizzleDatabase` aborts any still-active request transaction, waits for open request and manual transaction callbacks to settle or roll back, and only then runs the optional `dispose(database)` hook. This includes fail-open manual `transaction(...)` callbacks when `database.transaction(...)` is unavailable and `strictTransactions` is `false`, so direct-execution fallbacks still drain before pools or externally managed resources are closed.
Transaction continuations that start a new boundary after their inherited owner settles no longer reuse the closed transaction handle. They become independently tracked roots, and shutdown waits for those continuation roots before disposal.
Nested `requestTransaction(...)` calls reuse the active Drizzle transaction and inherit ambient request cancellation. A nested caller's own signal composes with the ambient signal for that callback and its descendants, without cancelling the outer request or independent siblings. This does not add rollback atomicity to fail-open boundaries or interrupt running user work. Requests nested inside manual transactions join shutdown tracking until the outer transaction settles; `details.activeRequestTransactions` counts only the nested request callback's lifetime. See the [transaction lifecycle detail guide](https://github.com/fluojs/fluo/blob/main/packages/drizzle/docs/transaction-lifecycle.md) for inherited continuations and settlement details.
New `transaction(...)` and `requestTransaction(...)` calls are rejected once shutdown begins, so disposal cannot overtake a late transaction that starts after the shutdown boundary is crossed.
If the owning request is cancelled while its transaction waits for inherited child callbacks, `requestTransaction(...)` waits for those callbacks to settle. Before handing a committable result to the native runner, it checks cancellation again and takes the rollback path with an `AbortError`, even if hooks are registered or `requireAfterCommit` is set. An existing rollback-only decision or failure is not replaced by cancellation.

Cancellation after the native runner enters commit does not undo that commit. For legacy boundaries with neither registered hooks nor an owner-level `requireAfterCommit` requirement, `requestTransaction(...)` waits for the runner to settle and, if it committed successfully, rejects with the abort reason instead of returning the callback result. Native failures still propagate.

`createDrizzlePlatformStatusSnapshot(...)` and `DrizzleDatabase.createPlatformStatusSnapshot()` expose the same contract to diagnostics surfaces:

- `readiness.status` is `not-ready` while Drizzle is shutting down or stopped, and when `strictTransactions` is enabled without `database.transaction(...)` support.
- `health.status` is `degraded` while request transactions are draining during shutdown and `unhealthy` after disposal.
- `details.activeRequestTransactions`, `details.lifecycleState`, `details.strictTransactions`, and `details.supportsTransaction` describe the current request transaction and transaction-capability state.
- `details.transactionContext: 'als'` identifies the async-local transaction context used by request and service transaction boundaries.
- `ownership.externallyManaged: true` and `ownership.ownsResources: false` mean the package runs your configured dispose hook but does not claim ownership of the underlying driver resources.
