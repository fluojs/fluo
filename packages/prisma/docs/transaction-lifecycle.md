# Transaction lifecycle

[All topics](./README.md) · [Related section](./concepts/shutdown.md#shutdown-and-status-contracts) · [한국어](./transaction-lifecycle.ko.md)

## Connection and shutdown drain

Concurrent initialization calls on the same `PrismaService` share the outcome of one in-flight `$connect()`, whether it succeeds or fails. Further initialization does not reconnect after successful initialization, and does not start a new `$connect()` once shutdown begins, even if shutdown is still pending or has failed.

`PrismaService.requestTransaction(...)` is available before and during normal serving, but new request-scoped transactions are rejected once application shutdown has started. New outer manual `transaction(...)` and service `@Transaction()` boundaries are also rejected after shutdown begins; boundaries that were already open are drained before `$disconnect()` so shutdown does not race an active Prisma transaction. Shutdown also waits for an in-flight `$connect()` to settle before `$disconnect()`; once shutdown starts, a late connect completion cannot restore ready state or admit new transaction work. During shutdown, open request transactions are aborted, tracked until their outer transaction boundary has settled, and drained before `$disconnect()` runs. This includes nested `requestTransaction(...)` calls opened inside an existing manual `transaction(...)` boundary: they reuse the ambient Prisma transaction client, stay visible in `details.activeRequestTransactions` until the outer boundary finishes, and do not open a second Prisma transaction. When the registered client has no native `$transaction` runner (the `strictTransactions: false` fallback), cancellation still rejects the caller immediately through the abort race, but the request remains tracked until the actual callback settles: an aborted fallback callback that is still running keeps `details.activeRequestTransactions` above zero and holds `$disconnect()` until it completes or rejects. This fallback drain waits for the real callback only; it does not add rollback atomicity, forced callback interruption, timeouts, or additional host runtime support, so callbacks decide for themselves when to stop.

## Activity tracking

`details.activeTransactionBoundaries` counts currently open outer `transaction(...)` and service `@Transaction()` boundaries that shutdown drains before `$disconnect()`. It excludes request-only `requestTransaction(...)` activity, which remains visible separately through `details.activeRequestTransactions`.

See the [guide’s result rollback contract](./guides/rollback.md#choosing-rollback-from-a-result).
