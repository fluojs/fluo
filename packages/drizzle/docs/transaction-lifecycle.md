# Transaction lifecycle

[All topics](./README.md) · [Related section](./concepts/shutdown.md#shutdown-and-status-contracts) · [한국어](./transaction-lifecycle.ko.md)

## Inherited continuations and shutdown

During application shutdown, `DrizzleDatabase` aborts any still-active request transaction, waits for open request and manual transaction callbacks to settle or roll back, and only then runs the optional `dispose(database)` hook. This includes fail-open manual `transaction(...)` callbacks when `database.transaction(...)` is unavailable and `strictTransactions` is `false`, so direct-execution fallbacks still drain before pools or externally managed resources are closed.

Transaction continuations that start a new boundary after their inherited owner settles no longer reuse the closed transaction handle. They become independently tracked roots, and shutdown waits for those continuation roots before disposal.

Nested `requestTransaction(...)` calls opened inside an existing request boundary observe the ambient request abort signal while still reusing the active Drizzle transaction. When that nested call passes its own `AbortSignal`, the composed signal is also installed for the nested callback's ambient context: `requestTransaction(...)` calls opened later by that callback, with or without their own signal, observe the same composed cancellation. Cancelling only the nested signal therefore rejects the nested call and its descendants with the nested cancellation reason, while the outer request signal, independent sibling request work, and the reused active transaction handle stay untouched. This propagation does not add rollback atomicity to fail-open boundaries and does not interrupt user work that is already running. Nested `requestTransaction(...)` calls opened inside an existing manual transaction boundary also join shutdown settlement tracking without opening a second Drizzle transaction, and their settlement handle remains tracked until the outer manual transaction settles so shutdown drains that outer boundary before `dispose(database)` runs. The platform status activity count is intentionally shorter lived: once the nested request callback settles, `details.activeRequestTransactions` is decremented even if the outer manual transaction continues running.

## Cancellation and rollback

If the owning request is cancelled while its transaction waits for inherited child callbacks, `requestTransaction(...)` waits for those callbacks to settle. Before handing a committable result to the native runner, it checks cancellation again and takes the rollback path with an `AbortError`, even if hooks are registered or `requireAfterCommit` is set. An existing rollback-only decision or failure is not replaced by cancellation.

Cancellation after the native runner enters commit does not undo that commit. For legacy boundaries with neither registered hooks nor an owner-level `requireAfterCommit` requirement, `requestTransaction(...)` waits for the runner to settle and, if it committed successfully, rejects with the abort reason instead of returning the callback result. Native failures still propagate.
