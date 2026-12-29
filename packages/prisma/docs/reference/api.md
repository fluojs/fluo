# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### `PrismaModule`

- `PrismaModule.forRoot(options)` / `PrismaModule.forRootAsync(options)`
- `forRoot(...)` and `forRootAsync(...)` also accept `name` for named/scoped registrations, and `global?: boolean` for unnamed registrations that should export their providers globally.
- `forRootAsync(...)` accepts DI-aware Prisma options whose factory returns the client and transaction settings; pass `name` or `global` on the top-level async registration so module identity and visibility are decided before the factory runs.
- `forRootAsync(...)` resolves options once per application container, preserving client lifecycle and request transaction isolation across separate bootstraps.
- Supports `strictTransactions: true` to throw if transaction support is missing.
- When `strictTransactions` is `false`, PrismaService falls back to direct execution if the client does not expose interactive `$transaction`.
- `client` must be a concrete object/function handle for both sync and async registration; missing handles are rejected during module registration or async bootstrap.
- Names are trimmed for named registrations, and blank names are rejected before public tokens are created.

### `PrismaService<TClient>`

- `current(): TClient | PrismaTransactionClient<TClient>`
  - Returns the ambient transaction client or the root client.
- `transaction(fn, nativeOptions?, boundary?): Promise<T>`
  - Runs a function within an interactive transaction. If a transaction context is already active, the callback reuses that context; nested native transaction options are rejected because no new Prisma transaction boundary is opened. New outer transaction boundaries are rejected once shutdown starts.
- `requestTransaction(fn, signal?, nativeOptions?, boundary?): Promise<T>`
  - Specialized transaction boundary for HTTP request lifecycles. It is abort-aware, drains during shutdown before disconnect, and retries without `signal` when a Prisma client rejects that option. Like `transaction()`, nested calls reuse the active transaction context and reject nested native options to avoid silently ignoring transaction settings.

Use `PrismaService<TClient>` when a provider only needs wrapper methods such as `current()`, `transaction(...)`, `requestTransaction(...)`, or `createPlatformStatusSnapshot()`. Use `PrismaServiceFacade<TClient>` for repository injections that call generated Prisma Client delegates directly; the module-owned injected facade forwards those calls to the active transaction client when one exists and to the root client otherwise. `PrismaService.createFacade(...)` is removed; register with `PrismaModule.forRoot(...)` / `forRootAsync(...)` and inject `PrismaService` instead.

`boundary?: TransactionBoundaryOptions<T>` is a Fluo-only option **after** the existing arguments; do not merge it into Prisma native options. `fn` remains the existing async callback. The commit path returns its original `T` after registered-hook drain; the opt-in rollback path follows the return and error rules in [Choosing Rollback from a Result](../guides/rollback.md#choosing-rollback-from-a-result).

- `afterCommit(callback: AfterCommitCallback): void`
  - Registers a callback in an open native transaction scope without executing it immediately. Unsupported boundaries, no native transaction, missing scope, and closed scopes reject registration.

### `Transaction`

- `Transaction(accessor, nativeOptions?, boundary?)`: canonical explicit-target form. The accessor selects the Prisma wrapper, native options remain separate, and Fluo policy is last. An accessor returning `null` or `undefined` is rejected before the transaction runner or decorated method body starts; automatic service discovery is never used as a fallback for an empty accessor result. Existing options-only, no-argument, and accessor-plus-boundary calls remain legacy compatibility overloads.

- Supported calls are `Transaction()`, `Transaction(nativeOptions)`, `Transaction(nativeOptions, boundary)`, `Transaction(accessor)`, `Transaction(accessor, nativeOptions, boundary)`, and `Transaction(accessor, boundary)`. Without an accessor function, boundary policy belongs in the second argument. A third argument (including explicit `undefined`) is rejected by strict TypeScript and throws `TypeError` at decorator creation, before the method body can run, rather than silently discarding policy.

- Standard TC39 method decorator for service-layer transaction boundaries. Normal code supplies an accessor; automatic service/facade discovery is retained only for existing single-target services.

### After-Commit Exports

Import all of these from the root `@fluojs/prisma` package.

- `AfterCommitCallback`: `() => void | Promise<void>`.
- `TransactionBoundaryOptions<T = unknown>`: `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`.
- `createPrismaRollbackObserver(...)`: the [public native observation helper](../guides/rollback.md).
- `TransactionRollbackObserver`: advanced capability contract whose `run<T>(callback): Promise<T>` opens an owner observation scope and whose `beginAttempt(transaction)` binds a native attempt.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>` returns only independently confirmed rollback success and reports failure/uncertainty by throwing. Do not implement it using sentinel identity or a no-op.
- `TransactionRollbackUnconfirmedError`: positive native rollback confirmation is absent, so a normal Result cannot be returned.
- `TransactionRollbackCapabilityError`: raised before the callback on a boundary that cannot support opt-in rollback.
- `TransactionRollbackOnlyError`: raised when an owner marked rollback-only by a nested opt-in failure cannot return a root failure value; `readonly result: unknown` contains the first nested failure value.
- `AfterCommitCapabilityError`: failure when required native commit capability is missing or a hook is registered on an unsupported boundary.
- `AfterCommitError extends AggregateError`: exposes `readonly committed = true` and `results: readonly PromiseSettledResult<void>[]` for every FIFO outcome, with all failures in inherited `errors`.

### Request transactions

- `PrismaService.requestTransaction(...)` opens an explicit application-owned request boundary and accepts the request cancellation signal.
- `PrismaTransactionInterceptor` is removed; migrate legacy interceptor registrations to an application-owned interceptor or controller boundary that calls `requestTransaction(...)`.

### `PRISMA_CLIENT` (Token)

Injectable token for the raw `PrismaClient` instance.

### `PRISMA_OPTIONS` (Token)

Injectable token for the public runtime options consumed by `PrismaService`: `{ strictTransactions: boolean; rollbackObserver?: TransactionRollbackObserver }`.
When a `rollbackObserver` is registered, the resolved options expose that exact observer object by reference; when no observer is registered, the `rollbackObserver` key is omitted from the resolved options.
This is intentionally narrower than the package's internal normalized module-options token, which also carries registration
identity, client ownership, and visibility metadata and is not part of the public API.

### Platform status

- `createPrismaPlatformStatusSnapshot(input)`: Creates a persistence platform status snapshot that reports Prisma readiness, health, ownership, and ALS-backed transaction context.

### Named Prisma token helpers

- `getPrismaClientToken(name?)`
- `getPrismaOptionsToken(name?)`
- `getPrismaServiceToken(name?)`

These helpers return the default unnamed token when `name` is omitted and a registration-specific token when `name` is provided.
`getPrismaOptionsToken(name?)` resolves the same public option shape as `PRISMA_OPTIONS` - `{ strictTransactions: boolean; rollbackObserver?: TransactionRollbackObserver }` with a registered observer exposed by reference and the key omitted when no observer is registered.
They are the public way to target named registrations; internal implementation tokens such as the normalized module-options
token are deliberately not exported.

### Related exported types

- `PrismaAsyncModuleOptions<TClient, TTransactionClient, TTransactionOptions>`
- `PrismaModuleOptions`
- `PrismaClientLike`
- `PrismaHandleProvider`
- `PrismaServiceFacade<TClient>`
- `PrismaTransactionClient<TClient>`
- `InferPrismaTransactionClient<TClient>`
- `InferPrismaTransactionOptions<TClient>`
- `PrismaPlatformStatusSnapshotInput`
  - The input contract for `createPrismaPlatformStatusSnapshot(...)`; omit `activeTransactionBoundaries` when no outer service or manual transaction boundary is open and the snapshot reports `0`.
