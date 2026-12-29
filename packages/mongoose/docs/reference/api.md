# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

| Transaction API | Inputs and completion |
| --- | --- |
| `transaction(fn, boundary?): Promise<T>` | Appends Fluo `boundary` after the existing async `fn`. The commit path returns the original result after hook drain; opt-in rollback follows the [return and error rules](../guides/rollback.md). |
| `requestTransaction(fn, signal?, boundary?): Promise<T>` | Takes `boundary` after the existing request `AbortSignal`. |
| `afterCommit(callback: AfterCommitCallback): void` | Registers work in an open native scope without running it immediately. Unsupported boundaries, no native transaction, missing scope, and closed scopes reject registration. |
| `Transaction(accessor, boundary?)` | Canonical explicit-target form. Fluo `boundary` is the second argument; no-argument discovery is legacy single-target compatibility. |

The boundary APIs take Fluo-only `boundary?: TransactionBoundaryOptions<T>`; no native Mongoose options argument is added. `afterCommit` itself does not take a boundary argument.

Additional exports from the root `@fluojs/mongoose` package:

- `AfterCommitCallback`: `() => void | Promise<void>`.
- `TransactionBoundaryOptions<T = unknown>`: `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`.
- `TransactionRollbackCapabilityError`: raised before the callback on a boundary that cannot support opt-in rollback.
- `TransactionRollbackOnlyError`: raised when an owner marked rollback-only by a nested opt-in failure cannot return a root failure value; `readonly result: unknown` contains the first nested failure value.
- `AfterCommitCapabilityError`: failure when required native commit capability is missing or a hook is registered on an unsupported boundary.
- `AfterCommitError extends AggregateError`: exposes `readonly committed = true` and `results: readonly PromiseSettledResult<void>[]` for every FIFO outcome, with all failures in inherited `errors`.
- `AfterCommitCleanupError extends AggregateError`: a separate class for manual-session cleanup failure after confirmed commit when hooks are registered or `requireAfterCommit: true` is required. Exposes `readonly committed = true`, cleanup failure as `cause`, hook-only FIFO `results: readonly PromiseSettledResult<void>[]`, and cleanup-first `errors`. It does not extend `AfterCommitError`.

- `MongooseConnection.saveDocument(document, options?)` — explicitly saves an existing document with the current transaction session while preserving native save options and document identity.
- `MongooseModule.forRoot(options)` / `MongooseModule.forRootAsync(options)`
- `MongooseConnection`
- `MongooseConnection.createPlatformStatusSnapshot()` — reports health/readiness, resource ownership, active request/session drain counts, and strict transaction support diagnostics for platform observability surfaces.
- `MongooseConnection.model<TModel>(name, ...args)` — returns the original model outside an active transaction or a facade inside one. The facade resolves the active session when `create`, `find`, `findOne`, `aggregate`, or `bulkWrite` is called on a supported overload, without mutating the original model or connection.
- `Transaction`
- `MONGOOSE_CONNECTION`, `MONGOOSE_DISPOSE`, `MONGOOSE_OPTIONS`
- `createMongoosePlatformStatusSnapshot(...)`
- `connection` must be a concrete object/function handle for both sync and async registration; missing handles are rejected during module registration or async bootstrap.
- `Transaction` is a standard TC39 method decorator for service-layer session transaction boundaries. Normal code passes an accessor; discovery of `this.conn`, the decorated instance, or one unique nested `this.*.conn` collaborator remains legacy single-target compatibility.

### Related exported types

- `MongooseModuleOptions<TConnection>`
- `MongooseAsyncModuleOptions<TConnection>`
- `MongooseConnectionLike`
- `MongooseSessionLike`
- `MongooseModelFacade`
- `MongooseHandleProvider`
- `MongoosePlatformStatusSnapshotInput`
