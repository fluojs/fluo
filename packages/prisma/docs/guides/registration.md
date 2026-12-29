# Async Configuration and Isolation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

Use `PrismaModule.forRootAsync(...)` when the Prisma client must be created from injected configuration or another async source. The async factory is resolved once per application container and is not shared across separate bootstraps, even when the same module definition is reused in tests or multi-app processes.

```typescript
import { PrismaClient } from '@prisma/client';
import { PrismaModule } from '@fluojs/prisma';

PrismaModule.forRootAsync({
  inject: [DatabaseConfig],
  useFactory: (config: DatabaseConfig) => ({
    client: new PrismaClient({ datasources: { db: { url: config.url } } }),
    strictTransactions: true,
  }),
});
```

Within one compiled application, downstream providers share the same resolved `PrismaService`, ALS transaction context, and lifecycle-managed client. Separate application containers receive independent factory results, so `$connect` / `$disconnect` ownership and request transaction state remain isolated.

Native transaction boundaries require host-provided `AsyncLocalStorage`. `PrismaService` checks `globalThis.AsyncLocalStorage` first, then `process.getBuiltinModule('node:async_hooks')` on Node.js. If neither path is available or the builtin lookup fails, `createPlatformStatusSnapshot().details.transactionContext` reports `unavailable`. With an interactive-transaction-capable client, `transaction()` and `requestTransaction()` reject before opening a Prisma transaction instead of using a synchronous stack fallback that would lose `current()` across async boundaries. Without a native runner, the non-strict direct-execution path remains available when neither `shouldRollback` nor `requireAfterCommit` is requested; initialization leaves readiness `ready` even though the context is `unavailable`.

## Manual Module Composition

Use `PrismaModule.forRoot(...)` / `forRootAsync(...)` to register Prisma. When you need to compose Prisma support inside a custom `defineModule(...)` registration, import the module entrypoint there as well.

```typescript
import { defineModule } from '@fluojs/runtime';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

class ManualPrismaModule {}

defineModule(ManualPrismaModule, {
  imports: [PrismaModule.forRoot({ client: prisma })],
});
```
