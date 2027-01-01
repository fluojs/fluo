# Choosing Rollback from a Result

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rollback.ko.md)

Result rollback and `afterCommit` are supported only on Node.js `^24.11.0 || ^26.0.0`. `createPrismaRollbackObserver` targets Prisma 7 interactive transactions with `@prisma/adapter-pg`. It checks whether `process.getBuiltinModule('node:async_hooks')` provides `AsyncLocalStorage`, not the runtime name or version. If the lookup fails or returns no ALS constructor, it throws `TransactionRollbackCapabilityError` rather than falling back to global ALS.

First register native rollback confirmation. Include the module returned by this complete helper in application imports. A `forRootAsync` factory can return the same `rollbackObserver`; directly constructed wrappers/facades accept it in their existing runtime-options object too. It is not a native driver option.

```ts
import { createPrismaRollbackObserver, PrismaModule } from '@fluojs/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export function resultTransactions(databaseUrl: string) {
  const observed = createPrismaRollbackObserver(new PrismaPg({ connectionString: databaseUrl }));
  return PrismaModule.forRoot({
    client: new PrismaClient({ adapter: observed.adapter }),
    rollbackObserver: observed.rollbackObserver,
  });
}
```

Use the `shouldRollback` example below with this configuration. Existing wrappers without an observer still support ordinary transactions, but Result opt-in rejects before callbacks.


`shouldRollback` is an opt-in synchronous predicate for a callback's normal return value. The following complete consumer helper accepts a registered `PrismaService<PrismaClient>`. `persist` is an application callback that performs DB work through that same wrapper's `current()` or facade; `Result` is also application-owned. Fluo neither recognizes this shape automatically nor provides a global `Result`.

```ts
import type { PrismaClient } from '@prisma/client';
import type { PrismaService, TransactionBoundaryOptions } from '@fluojs/prisma';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  prisma: PrismaService<PrismaClient>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return prisma.transaction(persist, undefined, boundary);
}
```

Request boundaries use `requestTransaction(fn, signal?, nativeOptions?, boundary?)`. The canonical decorator form is `@Transaction(accessor, nativeOptions?, boundary?)`, for example `@Transaction((self) => self.prisma, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`. The accessor selects the wrapper, native options remain second, and Fluo policy remains last. Options-only and no-argument decorator calls are legacy single-target compatibility forms; migrate them before adding another client or ORM.

Returning `{ ok: false, error: 'CONFLICT' }` at the root returns the **same object** after native rollback and required cleanup succeed. Without the option, the value alone does not trigger rollback. A nested predicate selecting failure returns the nested call's original value but marks the shared owner sticky rollback-only. If the root predicate also rejects its own result, that root value is returned; otherwise, `TransactionRollbackOnlyError` is thrown after rollback with the first nested failure in `readonly result: unknown`.

`TransactionRollbackCapabilityError` occurs before the callback on a fallback or legacy target that cannot own rollback. Both errors are root exports of `@fluojs/prisma`; distinguish them with `instanceof`. Native commit, rollback, and cleanup errors propagate rather than becoming domain results. Do not confuse them with `AfterCommitError`, which follows an already-completed commit.

Rollback discards all hooks. An ordinary caught nested exception does not mark rollback-only, so a final commit retains existing writes and hooks. Native callback retries receive fresh owners. External raw transactions and Redis `MULTI/EXEC` are unsupported; this adds no savepoint or durability guarantee. Follow the [shared-owner contract](../../../../docs/architecture/transactions.md#result-based-rollback) for complete nesting, retry, and failure rules.

Result rollback also requires a registered `rollbackObserver` backed by native evidence. A sentinel or local session state is not proof of rollback. Missing capability rejects before the callback; missing or failed confirmation rejects with a native error or `TransactionRollbackUnconfirmedError`, never a normal Result. The shared contract above specifies registration helpers and supported configurations.
