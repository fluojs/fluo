# Choosing Rollback from a Result

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rollback.ko.md)

First register native rollback confirmation. Include the module returned by this complete helper in application imports. A `forRootAsync` factory can return the same `rollbackObserver`; directly constructed wrappers/facades accept it in their existing runtime-options object too. It is not a native driver option.

```ts
import { createDrizzleRollbackObserver, DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

export function resultTransactions(databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl });
  const observed = createDrizzleRollbackObserver(pool);
  const database = drizzle(observed.client);
  type NativeTransaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
  type NativeOptions = Parameters<typeof database.transaction>[1];
  return DrizzleModule.forRoot<typeof database, NativeTransaction, NativeOptions>({
    database,
    rollbackObserver: observed.rollbackObserver,
    dispose: () => pool.end(),
  });
}
```

Use the `shouldRollback` example below with this configuration. Existing wrappers without an observer still support ordinary transactions, but Result opt-in rejects before callbacks. These capability types and errors are also package root exports.

- `createDrizzleRollbackObserver(...)`: the public native observation helper above.
- `TransactionRollbackObserver`: advanced capability contract whose `run<T>(callback): Promise<T>` opens an owner observation scope and whose `beginAttempt(transaction)` binds a native attempt.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>` returns only independently confirmed rollback success and reports failure/uncertainty by throwing. Do not implement it using sentinel identity or a no-op.
- `TransactionRollbackUnconfirmedError`: positive native rollback confirmation is absent, so a normal Result cannot be returned.

On a directly connected `Client`, a rejected `BEGIN` releases the observer's claim automatically, so the next independent observation scope reuses the same client for `BEGIN` and `COMMIT` without a manual release, `ROLLBACK`, or observer recreation. While that first `BEGIN` is still pending, an overlapped `BEGIN` from another observation scope is rejected before the underlying query and does not release the pending owner. A rejected `BEGIN` itself is never positive rollback confirmation.

`shouldRollback` is an opt-in synchronous predicate for a callback's normal return value. This complete consumer helper accepts a registered Node PostgreSQL wrapper. `persist` performs DB work through that same wrapper's `current()` or facade. `Result` is consumer-defined; Fluo introduces no global result shape.

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DrizzleDatabase, TransactionBoundaryOptions } from '@fluojs/drizzle';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  db: DrizzleDatabase<NodePgDatabase>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return db.transaction(persist, undefined, boundary);
}
```

Requests use `requestTransaction(fn, signal?, nativeOptions?, boundary?)`; canonical decorators use `@Transaction(accessor, nativeOptions?, boundary?)`. Declare the predicate in the third position, for example `@Transaction((self) => self.db, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`. No-argument and options-only calls are legacy single-target compatibility. Do not merge Fluo policy into native options; nested native options remain rejected.

If the root predicate returns `true`, the same root value is returned after native rollback and required cleanup succeed. A nested predicate returning `true` returns the original nested value while marking the shared owner sticky rollback-only. If the root also rejects its own result, its root failure value is returned; otherwise, `TransactionRollbackOnlyError` reports the first nested failure in `readonly result: unknown` after rollback. Omission preserves existing exception-based behavior.

A fallback or legacy target that cannot own rollback rejects with `TransactionRollbackCapabilityError` before the opted-in callback. Both errors are root exports of `@fluojs/drizzle`; distinguish them with `instanceof`. Native commit, rollback, and cleanup errors are not hidden by domain values. These errors differ from `AfterCommitError`, which reports hook failure after commit.

Rollback discards all owner hooks. Ordinary caught nested exceptions do not mark rollback-only, so a final commit retains writes and hooks. Native callback retries receive a fresh owner per attempt. External raw transactions and Redis `MULTI/EXEC` are unsupported; this adds no savepoint or durability guarantee. Follow the [shared-owner contract](../../../../docs/architecture/transactions.md#result-based-rollback) for the complete rules.

Result rollback also requires a registered `rollbackObserver` backed by native evidence. A sentinel or local session state is not proof of rollback. Missing capability rejects before the callback; missing or failed confirmation rejects with a native error or `TransactionRollbackUnconfirmedError`, never a normal Result. The shared contract above specifies registration helpers and supported configurations.
