# @fluojs/drizzle

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Drizzle ORM integration for fluo with a transaction-aware database wrapper and an optional dispose hook. Node.js has full support; Bun 1.4 is conditional on an asynchronous transaction driver.

<a id="when-to-use"></a>

## Overview

- when an application running Node.js `^24.11.0 || ^26.0.0` needs Drizzle to participate in the same module, DI, and lifecycle model as the rest of the app
- when a Bun 1.4 application uses a verified async transaction driver such as `drizzle-orm/libsql` for exception-based transactions
- when repositories need a single `current()` seam that switches between the root handle and the active transaction handle
- when application shutdown should also run an explicit cleanup hook for the underlying driver resources

## Installation

```bash
npm install @fluojs/drizzle drizzle-orm@^0.45.2
# Install the driver for your Drizzle adapter as well, for example:
npm install pg
```

`@fluojs/drizzle` requires Drizzle ORM `>=0.45.2`. If you are using an older Drizzle ORM release, upgrade the peer and refresh your lockfile, then run your driver-specific query and migration tests against the upgraded ORM.

## Runtime Support

The full Node.js support window for the root `@fluojs/drizzle` package is `^24.11.0 || ^26.0.0`. The manifest omits `engines.node` to avoid imposing a Node installation gate on the supported Bun path. It still imports `node:async_hooks` for ambient transaction context. Upgrade Node 20 and Node 22 hosts to Node.js `^24.11.0 || ^26.0.0`; Node versions below 24.11.0, Node 25, prereleases and Node 27+ are unsupported. This metadata change does not add Workers support or change the driver limitations below.

Bun 1.4 can import the root wrapper, bootstrap `DrizzleModule`, and select a transaction-scoped `current()` handle when the driver **awaits the asynchronous transaction callback through commit or rollback**. An example is `drizzle-orm/libsql` with `@libsql/client` and a local `file:` SQLite database. Install both packages and register the async handle as usual:

```ts
import { createClient } from '@libsql/client';
import { DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/libsql';

const client = createClient({ url: 'file:app.db' });
const persistence = DrizzleModule.forRoot({
  database: drizzle(client),
  dispose: () => client.close(),
});
```

The synchronous `drizzle-orm/bun-sqlite` transaction runner is **unsupported** for this wrapper. It can commit before an async callback finishes: `current()` still selects the transaction handle, but a write can persist after a later callback exception. `strictTransactions: true` checks only that `database.transaction(...)` exists; it cannot detect a runner that does not await the callback. No generic runtime guard is added: no side-effect-free check has been demonstrated that identifies every synchronous driver before user work begins. Choose an async driver and verify rollback against its actual database. The Bun evidence here covers exception-based commit/rollback and module lifecycle, **not** the Node-scoped Result rollback observer or after-commit guarantees.

Deno, Cloudflare Workers, and other unverified non-Node hosts are outside this root-wrapper support. For those hosts, or when using a driver unsuitable for the wrapper, register the raw Drizzle handle behind application-owned fluo providers such as `{ provide, useFactory }` or `{ provide, useValue }`. The package chooser/surface docs show the raw-provider pattern.

## Quick Start

This is a PostgreSQL module registration fragment. It requires a running PostgreSQL instance, `DATABASE_URL`, `pg`, and `@fluojs/config`. Retain application entrypoint and decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

```ts
import { ConfigModule, ConfigService } from '@fluojs/config';
import { Module } from '@fluojs/core';
import { DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

@Module({
  imports: [
    ConfigModule.forRoot({
      global: true,
      processEnv: {
        DATABASE_URL: process.env.DATABASE_URL,
      },
    }),
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const pool = new Pool({
          connectionString: config.getOrThrow<string>('DATABASE_URL'),
        });

        return {
          database: drizzle(pool),
          dispose: async () => {
            await pool.end();
          },
        };
      },
    }),
  ],
})
export class AppModule {}
```

`forRootAsync(...)` accepts only `inject` and `useFactory` for its factory dependencies; it does not discover NestJS `imports`, `useClass`, `useExisting`, or decorator metadata. Its generated async module has no `imports`, so a token exported only by a sibling module or by a parent module's import is not visible to the options provider. Register factory dependencies through a global module instead. The `ConfigModule.forRoot(...)` registration above exports `ConfigService` globally by default; `global: true` is shown explicitly because that global export makes `ConfigService` visible to the generated async Drizzle module. For another token, make the module that owns and exports it global before bootstrap rather than relying on the importing application's `providers` or imports.

## Core APIs

`DrizzleModule.forRootAsync` · `Transaction` · `afterCommit` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Async registration uses `inject` and `useFactory`. It does not discover dependencies through NestJS `imports`, `useClass` or `useExisting`.

## Compatible service copies

`@Transaction()` accepts a compatible same-realm `DrizzleDatabase` or facade only through its complete versioned owner capability. It preserves native transaction lifecycle, rollback policy, after-commit hook drain/discard, cleanup, and result identity without merging transaction state between package copies.

`DrizzleDatabase` supports compatible-copy class injection. Named database registrations remain isolated.

Shared boundary types, rollback observation contracts and common error constructors
are owned by [`@fluojs/persistence`](../persistence/README.md). Existing Drizzle root
imports directly re-export those originals. SQL rollback and pooled release observation,
native options and client inference stay Drizzle-owned; status activity and shutdown
settlement retain separate lifetimes. See the
[optional import migration](../../docs/getting-started/migrate-persistence-contracts.md).

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="service-transaction-boundary-transaction"></a>[Service Transaction Boundary (@Transaction)](./docs/guides/transactions.md)
- <a id="manual-transactions-and-current"></a>[Manual Transactions and current()](./docs/guides/manual-transactions.md)
- <a id="choosing-rollback-from-a-result"></a>[Choosing Rollback from a Result](./docs/guides/rollback.md)
- <a id="cache-invalidation-after-commit"></a>[Cache Invalidation After Commit](./docs/guides/after-commit.md)
- <a id="request-wide-controller-boundaries"></a>[Request-Wide Controller Boundaries](./docs/guides/request-transactions.md)
- <a id="named-clients"></a><a id="manual-module-composition"></a>[Named clients · Manual Module Composition](./docs/guides/registration.md)
- <a id="public-api-overview"></a><a id="transactions-and-after-commit-work"></a><a id="migrating-root-only-calls"></a><a id="drizzlemodule"></a>[Public API](./docs/reference/api.md)
- <a id="shutdown-and-status-contracts"></a>[Shutdown and status contracts](./docs/concepts/shutdown.md)
- [Transaction lifecycle](./docs/transaction-lifecycle.md)

## Related Packages

- `@fluojs/runtime`: owns module startup and shutdown sequencing
- `@fluojs/http`: provides request lifecycle primitives that can be paired with explicit `requestTransaction(...)` boundaries
- `@fluojs/prisma` and `@fluojs/mongoose`: alternate ORM/ODM integrations with the same fluo runtime model

<a id="example-sources"></a>

## Examples

- `packages/drizzle/src/after-commit.test.ts`: after-commit verification target. The common behavior matrix is `tooling/governance/after-commit-contract.test.ts` and the native commit fixture is `packages/prisma/fixtures/after-commit/`; the Prisma fixture does not verify every Drizzle driver. Execution results require a separate verification receipt.

- `packages/drizzle/src/vertical-slice.test.ts`
- `packages/drizzle/src/module.test.ts`
- `packages/drizzle/src/public-api.test.ts`
