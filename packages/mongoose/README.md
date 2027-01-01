# @fluojs/mongoose

<!-- fluo-mongoose-removal: registration=for-root-or-for-root-async; providers=removed; request-transaction-interceptor=removed -->

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->

Mongoose integration for fluo with session-aware transaction handling and lifecycle-friendly connection management.

<a id="when-to-use"></a>

## Overview

- when Mongoose should plug into the same DI and application lifecycle as the rest of the app
- when MongoDB sessions and transactions need one shared wrapper instead of ad hoc session plumbing in every service
- when request-scoped transactions need explicit `requestTransaction(...)` boundaries
- when an application already creates and configures its concrete Mongoose connection and wants fluo to observe, not replace, that ownership

The root `@fluojs/mongoose` wrapper uses Node.js `node:async_hooks` for ambient transaction context and requires Node.js `^24.11.0 || ^26.0.0` as its package-owned support contract. Upgrade Node 20 and Node 22 hosts to Node.js `^24.11.0 || ^26.0.0`; Node versions below 24.11.0, Node 25, prereleases and Node 27+ are unsupported. For non-Node runtimes, register raw Mongoose-compatible handles behind application-owned providers instead of importing the root wrapper until a runtime-specific transaction-context adapter is documented.

## Installation

```bash
pnpm add @fluojs/mongoose
pnpm add mongoose
```

## Quick Start

This module registration fragment belongs in an existing app and requires MongoDB running at `mongodb://localhost:27017/test`. Transactions additionally require MongoDB transaction prerequisites, such as a replica set. Retain application startup and decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

```ts
import { Module } from '@fluojs/core';
import { MongooseModule } from '@fluojs/mongoose';
import mongoose from 'mongoose';

const connection = mongoose.createConnection('mongodb://localhost:27017/test');

@Module({
  imports: [
    MongooseModule.forRoot({
      connection,
      dispose: async (conn) => conn.close(),
    }),
  ],
})
class AppModule {}
```

`MongooseModule.forRootAsync(...)` accepts injected dependencies and a `useFactory` that may return options synchronously or asynchronously. Use the exported `MongooseAsyncModuleOptions<TConnection>` type when sharing async registration helpers across modules. Pass `global` on the top-level async registration when the providers should be visible globally. The resolved options are reused within one application container, so connection setup and disposal hooks stay consistent across that container's providers. Reusing the same async module definition across tests or multi-app processes resolves fresh options per application container instead of sharing a memoized connection.

Registration accepts the concrete connection shape the application already owns. A model-only connection without `startSession()` or `connection.transaction(...)` registers through `forRoot(...)`, `forRootAsync(...)`, or direct `MongooseConnection` construction without a connection type assertion, and `current()` plus `dispose(connection)` keep that concrete type. Transaction capability is optional: when neither API is present, the fail-open behavior documented under [Manual Transactions and currentSession()](./docs/guides/manual-transactions.md#manual-transactions-and-currentsession) applies.

## Core APIs

`MongooseModule` · `MongooseConnection` · `Transaction` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Supply your own raw Mongoose connection. The package does not create it.

## Lifecycle and Shutdown

`MongooseModule` registers `MongooseConnection` with the fluo application lifecycle. The package does not create or own the raw Mongoose connection for you; pass a concrete Mongoose connection object/function as `connection`, keep connection-string, pool, plugin, and model compilation ownership in the application, and provide a `dispose` hook when the application should close that external connection during shutdown.

Shutdown preserves transaction cleanup order and rejects new manual or request-scoped transaction boundaries once shutdown begins:

1. Open request-scoped transactions are aborted with `Application shutdown interrupted an open request transaction.`
2. Active ambient sessions, original request callbacks, and fail-open direct-execution transaction callbacks are tracked until their work settles.
3. Their Mongoose sessions finish `abortTransaction()` and `endSession()` cleanup only after started callbacks settle.
4. The configured `dispose(connection)` hook runs only after active request transactions and ambient session scopes have settled.

When request cancellation or shutdown aborts a boundary after its callback has started, the boundary preserves the abort result but waits for the original callback to settle before rolling back, ending the session, or disposing the connection. This prevents ALS-backed work from continuing against an already-cleaned-up session or connection.

`MongooseConnection.createPlatformStatusSnapshot()` and the exported low-level `createMongoosePlatformStatusSnapshot(...)` helper report `ready` while serving traffic, `shutting-down` while request transactions are draining, and `stopped` after the dispose hook completes. The status details include `sessionStrategy`, `transactionContext: 'als'`, active request/session counts, resource ownership, and strict/session support diagnostics. Manual `transaction()` calls and service `@Transaction()` methods expose the same ambient session to `conn.model(...)`; supported facade methods (`create`, `find`, `findOne`, `aggregate`, and `bulkWrite`) automatically attach that session. Automatic session injection is scoped to the `MongooseConnection.model(...)` wrapper method and does not replace or mutate the raw `connection.model(...)` cache/compile path returned by `conn.current()`. Use `conn.currentSession()` for unsupported model methods, `doc.save()`, or external utilities that need explicit session plumbing. If the wrapped Mongoose connection exposes `connection.transaction(...)`, fluo delegates the transaction boundary to that API so Mongoose's own ambient-session scope is preserved while still exposing the same session through `currentSession()`. Request-scoped transactions observe the request `AbortSignal` while acquiring sessions and while starting delegated `connection.transaction(...)` work, so request cancellation can interrupt those startup phases before user callbacks run.
Nested `requestTransaction(...)` calls reuse the ambient session in manual and delegated native transactions; `details.activeRequestTransactions` tracks them until the outer session boundary settles. On outer failure, started nested work settles before native rollback and session cleanup; only still-running nested callbacks may use the session, and new boundaries or `afterCommit(...)` registrations are rejected. Shutdown drains this cleanup before `dispose(connection)`. See the [transaction session lifecycle detail guide](https://github.com/fluojs/fluo/blob/main/packages/mongoose/docs/transaction-session-lifecycle.md) for cleanup ordering and retry distinctions.

## Compatible service copies

`@Transaction()` accepts a compatible same-realm `MongooseConnection` only after complete versioned owner capability validation. It keeps native rollback confirmation, after-commit hook lifecycle, cleanup, and result identity local to the original connection wrapper.

`MongooseConnection` supports compatible-copy class injection. Named connections remain isolated.

Shared boundary types, rollback observation contracts and common error constructors
are owned by [`@fluojs/persistence`](../persistence/README.md), with existing Mongoose
root imports directly re-exported. Session-owning connection correlation, manual and
delegated native execution, callback/commit retries and model/session options stay
Mongoose-owned. `AfterCommitCleanupError` remains a direct `AggregateError` subclass
owned here. See the [optional import migration](../../docs/getting-started/migrate-persistence-contracts.md).

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="service-transaction-boundary-transaction"></a><a id="saving-an-existing-document"></a>[Service Transaction Boundary (@Transaction)](./docs/guides/transactions.md)
- <a id="request-transactions"></a>[Request Transactions](./docs/guides/request-transactions.md)
- <a id="manual-transactions-and-currentsession"></a>[Manual Transactions and currentSession()](./docs/guides/manual-transactions.md)
- <a id="choosing-rollback-from-a-result"></a>[Choosing Rollback from a Result](./docs/guides/rollback.md)
- <a id="cache-invalidation-after-commit"></a>[Cache Invalidation After Commit](./docs/guides/after-commit.md)
- <a id="public-api"></a><a id="related-exported-types"></a>[Public API](./docs/reference/api.md)
- [Transaction session lifecycle](./docs/transaction-session-lifecycle.md)

## Related Packages

- `@fluojs/runtime`: manages startup and shutdown hooks
- `@fluojs/http`: provides request lifecycle primitives that can be paired with explicit `requestTransaction(...)` boundaries
- `@fluojs/prisma` and `@fluojs/drizzle`: alternate database integrations with different transaction models

<a id="example-sources"></a>

## Examples

- `packages/mongoose/src/after-commit.test.ts`: verification target for attempt-local hook queues and drain after session cleanup. The common behavior matrix is `tooling/governance/after-commit-contract.test.ts`. Follow the [shared fixture Run instructions](../prisma/fixtures/after-commit/README.md#run) for native MongoDB manual/delegated paths; actual results require a separate verification receipt.

- `packages/mongoose/src/vertical-slice.test.ts`
- `packages/mongoose/src/module.test.ts`
- `packages/mongoose/src/public-api.test.ts`
