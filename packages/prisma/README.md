# @fluojs/prisma

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

`@fluojs/prisma` connects a `PrismaClient` to fluo's module system with automatic connection management and ALS-backed transactions. The supported Node.js range is `^24.11.0 || ^26.0.0`. The package sets no package-wide `engines.node` constraint. This does not extend support to other runtimes or change the requirements of your Prisma client and driver.

<a id="when-to-use"></a>

## Overview

- When using Prisma as your ORM on Node.js `^24.11.0 || ^26.0.0` and you want it integrated with fluo's dependency injection and lifecycle hooks.
- When you need a reliable way to share a transaction context across multiple services and repositories without passing a `tx` object everywhere.
- When you want automatic `$connect` on startup and `$disconnect` on shutdown.

## Installation

```bash
pnpm add @fluojs/prisma
# Ensure @prisma/client is also installed
pnpm add @prisma/client
```

## Quick Start

This module registration fragment belongs in an existing app. Configure the application's Prisma schema and datasource, then generate its client before using it. It requires a real database connection and the decorator/startup configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

Register the `PrismaModule` in your root module by providing a `PrismaClient` instance.

```typescript
import { Module } from '@fluojs/core';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

@Module({
  imports: [
    PrismaModule.forRoot({ client: prisma }),
  ],
})
class AppModule {}
```

## Core APIs

`PrismaModule.forRoot` · `PrismaModule.forRootAsync` · `Transaction` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Generate the client first. For async registration, pass `name` or `global` on the registration options, not the factory result.

## Compatible service copies

`@Transaction()` recognizes a compatible Prisma service or module facade from another same-realm copy only after validating its non-enumerable owner/version capability and complete transaction surface. Explicit accessors, restricted unambiguous implicit discovery, rollback confirmation, after-commit hooks, cleanup, and result identity remain owned by that wrapper.

`PrismaService` supports compatible-copy class injection. Named clients and transactions remain isolated.

Shared boundary types, rollback observation contracts and common error constructors
are owned by [`@fluojs/persistence`](../persistence/README.md). Existing Prisma root
imports directly re-export those originals; SQL rollback observation, native options,
client inference, retry and cleanup remain Prisma-owned. See the
[optional import migration](../../docs/getting-started/migrate-persistence-contracts.md).

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="service-transaction-boundary-transaction"></a>[Service Transaction Boundary (@Transaction)](./docs/guides/transactions.md)
- <a id="request-transaction-boundaries"></a>[Request Transaction Boundaries](./docs/guides/request-transactions.md)
- <a id="named-registrations-for-multiple-clients"></a>[Named Registrations for Multiple Clients](./docs/guides/named-clients.md)
- <a id="manual-transactions-and-current"></a>[Manual Transactions and current()](./docs/guides/manual-transactions.md)
- <a id="choosing-rollback-from-a-result"></a>[Choosing Rollback from a Result](./docs/guides/rollback.md)
- <a id="cache-invalidation-after-commit"></a>[Cache Invalidation After Commit](./docs/guides/after-commit.md)
- <a id="async-configuration-and-isolation"></a><a id="manual-module-composition"></a>[Async Configuration and Isolation](./docs/guides/registration.md)
- <a id="public-api-overview"></a><a id="prismamodule"></a><a id="prismaservicetclient"></a><a id="transaction"></a><a id="after-commit-exports"></a><a id="request-transactions"></a><a id="prisma_client-token"></a><a id="prisma_options-token"></a><a id="platform-status"></a><a id="named-prisma-token-helpers"></a><a id="related-exported-types"></a>[Public API](./docs/reference/api.md)
- <a id="shutdown-and-status-contracts"></a>[Shutdown and Status Contracts](./docs/concepts/shutdown.md)
- [Transaction lifecycle](./docs/transaction-lifecycle.md)

## Related Packages

- `@fluojs/runtime`: Manages the application lifecycle hooks.
- `@fluojs/http`: Provides request lifecycle primitives that can be paired with explicit `requestTransaction(...)` boundaries.
- `@fluojs/terminus`: Provides a health indicator for Prisma.

<a id="example-sources"></a>

## Examples

- `packages/prisma/src/after-commit.test.ts`: after-commit contract verification target. Native boundaries are covered by `packages/prisma/fixtures/after-commit/` and common behavior by `tooling/governance/after-commit-contract.test.ts`; execution results require a separate verification receipt.

- `packages/prisma/src/vertical-slice.test.ts`: DTO → Service → Repository → Prisma flow.
- `packages/prisma/src/module.test.ts`: Module lifecycle, named clients, async factories, strict transaction behavior, and status snapshots.
