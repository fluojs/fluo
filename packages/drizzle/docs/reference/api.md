# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Transactions and After-Commit Work

| API | Inputs and completion |
| --- | --- |
| `transaction(fn, nativeOptions?, boundary?): Promise<T>` | Appends `boundary` after the existing async `fn` and Drizzle options. The commit path returns the original result after hook drain; opt-in rollback follows the [return and error rules](../guides/rollback.md). |
| `requestTransaction(fn, signal?, nativeOptions?, boundary?): Promise<T>` | Preserves the existing request `AbortSignal` and native-options positions, with `boundary` last. |
| `afterCommit(callback: AfterCommitCallback): void` | Registers work in an open native scope without running it immediately. Unsupported boundaries, no native transaction, missing scope, and closed scopes reject registration. |
| `Transaction(accessor, nativeOptions?, boundary?)` | Canonical explicit-target form. Native options remain second and Fluo `boundary` is third; no-argument and options-only overloads are legacy single-target compatibility. |

Import these values and types from the root `@fluojs/drizzle` package.

```ts
import {
  AfterCommitCapabilityError,
  AfterCommitError,
  TransactionRollbackCapabilityError,
  TransactionRollbackOnlyError,
  type AfterCommitCallback,
  type TransactionBoundaryOptions,
} from '@fluojs/drizzle';
```

`AfterCommitCallback` is `() => void | Promise<void>` and `TransactionBoundaryOptions<T = unknown>` is `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`. `AfterCommitCapabilityError` rejects missing required native commit capability or hook registration on an unsupported boundary. `AfterCommitError extends AggregateError` exposes `readonly committed = true`, `results: readonly PromiseSettledResult<void>[]`, and all failures in inherited `errors`. `boundary?: TransactionBoundaryOptions<T>` is Fluo-only; do not merge it into native options. See [Choosing Rollback from a Result](../guides/rollback.md#choosing-rollback-from-a-result) for the failure conditions and `result` of `TransactionRollbackCapabilityError` and `TransactionRollbackOnlyError`.

- `DrizzleModule.forRoot(options)` / `DrizzleModule.forRootAsync(options)`
- `DrizzleDatabase`
- `DrizzleDatabaseFacade<TDatabase>`
- `Transaction`
- `DRIZZLE_DATABASE`, `DRIZZLE_DISPOSE`, `DRIZZLE_HANDLE_PROVIDER`, `DRIZZLE_OPTIONS`
- `getDrizzleDatabaseToken(name?)`, `getDrizzleDisposeToken(name?)`, `getDrizzleHandleProviderToken(name?)`, `getDrizzleOptionsToken(name?)`
- `createDrizzlePlatformStatusSnapshot(...)`
- `DrizzleDatabaseLike`
- `DrizzleModuleOptions`
- `DrizzleHandleProvider`

`DRIZZLE_HANDLE_PROVIDER` is an alias token for the lifecycle-aware `DrizzleDatabase` wrapper. Health integrations such as `@fluojs/terminus` use this token to read `createPlatformStatusSnapshot()` before falling back to raw database pings.

`DrizzleModule` exports `DRIZZLE_DATABASE`, `DRIZZLE_DISPOSE`, and `DRIZZLE_OPTIONS` for importing modules. `DRIZZLE_DATABASE` injects the configured raw Drizzle handle, so it bypasses the lifecycle-aware facade and ambient transaction-handle selection. Prefer `DrizzleDatabase` or `DrizzleDatabaseFacade` for application repositories; inject the raw token only for integrations that require the configured driver handle. `DRIZZLE_DISPOSE` exposes the configured optional cleanup hook, and `DRIZZLE_OPTIONS` exposes normalized runtime options.

Register application handles through `DrizzleModule.forRoot(...)` or `DrizzleModule.forRootAsync(...)`. Use `DrizzleDatabase<TDatabase>` when a provider only needs wrapper methods such as `current()`, `transaction(...)`, `requestTransaction(...)`, or `createPlatformStatusSnapshot()`. Use `DrizzleDatabaseFacade<TDatabase>` for repositories that directly call queries supported by both handles, such as `select().from(...)`. The facade retains the wrapper methods and forwards direct queries to the active transaction handle when one exists and to the root handle otherwise. It does not look on the root handle for a member missing from the active handle.

`Transaction` is a standard TC39 method decorator for service-layer transaction boundaries. Its canonical form is `Transaction(accessor, nativeOptions?, boundary?)`. No-argument and options-only target discovery remains legacy single-target compatibility and should be migrated before introducing another database or ORM.

### Migrating root-only calls

TypeScript now rejects root-only calls such as libSQL's `facade.batch(...)`. Move them to a provider that injects the original root handle with `DRIZZLE_DATABASE`, as shown below. For a named registration, use the matching `getDrizzleDatabaseToken(name)`. Add this provider to a module that imports the unnamed libSQL registration; `./schema` supplies the `entries` table in that database.

```ts
import { Inject } from '@fluojs/core';
import { DRIZZLE_DATABASE } from '@fluojs/drizzle';
import type { drizzle } from 'drizzle-orm/libsql';
import { entries } from './schema';

@Inject(DRIZZLE_DATABASE)
export class EntryBatchReader {
  constructor(private readonly root: ReturnType<typeof drizzle>) {}

  read() {
    return this.root.batch([this.root.select().from(entries)]);
  }
}
```

Call this provider outside the ambient transaction boundary. The raw token does not select the active transaction handle, and calling it inside that boundary does not make it participate in the boundary's commit or rollback. If the work must be atomic, rewrite the batch using queries supported by both handles and run them through the facade within the same transaction.

### `DrizzleModule`

- `DrizzleModule.forRoot(options)` / `DrizzleModule.forRootAsync(options)`
- `forRootAsync(...)` accepts DI-aware Drizzle options whose factory returns the database/dispose/transaction settings; pass `global` on the top-level async registration when the providers should be visible globally.
- `forRootAsync(...)` resolves options once per application container. Reusing the same module definition across tests or multi-app processes creates isolated database/dispose results for each container instead of sharing a memoized factory result.
- Supports `strictTransactions: true` to throw if transaction support is missing.
- Additional named registrations are non-global. Consumers import a module that exports the matching `getDrizzle*Token(name)` and inject through that token; names do not create isolated runtime containers. Each registration owns independent ALS transaction context, drain, disposal, and status; select it explicitly with `@Transaction((self) => self.analytics)`.
- `database` must be a concrete object/function handle for both sync and async registration; missing handles are rejected during module registration or async bootstrap.
