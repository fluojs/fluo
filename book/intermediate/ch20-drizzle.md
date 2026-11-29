<!-- packages: @fluojs/drizzle, drizzle-orm, @fluojs/core -->
<!-- project-state: FluoShop v2.2.0 -->

# Chapter 20. Drizzle ORM

<!-- fluo:docs-navigation:start -->
> **Previous edition — optional capability deep dives.** Start the current learning path with the [product and pattern three-volume series](../README.md). This chapter is reference material from the previous edition. Older project narratives, version/`project-state` labels, and previous/next chapter directions are not verified cumulative runnable snapshots or a required learning sequence. Check current API and environment requirements in the [package reference](../../docs/reference/package-surface.md) and [toolchain contract](../../docs/reference/toolchain-contract-matrix.md).
>
> [This volume's topic index](./toc.md) · [Book hub](../README.md)

<!-- fluo:docs-navigation:end -->
This chapter explains how to integrate Drizzle for relational data and SQL-centered workloads in FluoShop. Chapter 19 covered persistence based on document models. Here, we'll organize a type-safe SQL layer and transaction boundaries around fluo patterns.

## Learning Objectives
- Distinguish the advantages of using Drizzle ORM in fluo and where to apply it.
- Outline `DrizzleModule` configuration and driver resource lifecycle management.
- Build a repository flow that uses `DrizzleDatabaseFacade` for direct Drizzle query methods.
- Compare service transactions with explicit `requestTransaction(...)` boundaries.
- Decide when fail-open fallback is acceptable and when `strictTransactions` should be enabled.
- Review an approach to designing a relational schema for FluoShop order management.
- Define operational standards for checking SQL connection status with status snapshots.

## Prerequisites
- Completion of Chapter 18 and Chapter 19.
- Basic understanding of SQL-based schema design and relational data models.
- Basic experience with transaction boundaries and connection pool management.

## 20.1 Why Drizzle in fluo?

Drizzle is an ORM that combines a SQL-like authoring experience with TypeScript type inference. When used with fluo, it provides these benefits.

- **Explicit type safety**: Drizzle generates TypeScript types directly from schema definitions.
- **SQL-like performance characteristics**: Runtime overhead is small, and authored queries are translated into SQL strings.
- **Integrated transaction model**: Like `@fluojs/prisma` and `@fluojs/mongoose`, the Drizzle integration module ensures that operations automatically participate in the active transaction.
- **Driver portability with a Node-scoped fluo wrapper**: Drizzle broadly supports Node-Postgres, Bun SQL, Cloudflare D1, and more, but the current `@fluojs/drizzle` wrapper uses Node's `node:async_hooks` transaction context. Treat this chapter's package integration as Node runtime guidance until a non-Node context adapter is documented.

If FluoShop later moves this SQL layer to Bun SQL, Cloudflare D1, or another non-Node Drizzle driver, keep the raw Drizzle handle behind a normal fluo provider such as the `DATABASE` token examples in Chapters 22 and 24 instead of importing `@fluojs/drizzle`. You can keep repository tokens and schema types stable, but this package's ALS-backed `@Transaction()` decorator and request transaction helpers remain Node.js `>=24.0.0 <27` only until a non-Node context adapter exists.

## 20.2 Installation and Setup

Install Drizzle ORM and the fluo integration package. If you use PostgreSQL, you also need a driver such as `pg`.

```bash
pnpm add drizzle-orm @fluojs/drizzle pg
pnpm add -D drizzle-kit @types/pg
```

## 20.3 Configuring the DrizzleModule

`DrizzleModule` is usually configured asynchronously with `ConfigService`. This approach makes it easy to inject the connection string and pool settings from runtime configuration.

```typescript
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
          connectionString: config.getOrThrow('DATABASE_URL'),
        });

        return {
          database: drizzle(pool),
          strictTransactions: true,
          dispose: async () => {
            await pool.end(); // Graceful shutdown
          },
        };
      },
    }),
  ],
})
export class PersistenceModule {}
```

`DrizzleModule.forRootAsync(...)` resolves factory dependencies only through `inject` and `useFactory`; it does not consume NestJS `imports`, `useClass`, `useExisting`, or decorator metadata. Its generated async module has no `imports`, so a token exported only by a sibling module or by a parent module's import is not visible to the async options provider. Register factory dependencies through a global module instead. `ConfigModule.forRoot(...)` exports `ConfigService` globally by default; this example sets `global: true` explicitly because that global export makes it visible to the generated async Drizzle module. For another token, make the module that owns and exports it global before bootstrap rather than relying on the importing module's providers or imports.

`strictTransactions: true` is recommended for FluoShop's production order service because checkout needs rollback guarantees. If the registered Drizzle handle does not expose `database.transaction(...)` and `strictTransactions` is left at its default `false`, fluo fails open: `transaction(...)` and `requestTransaction(...)` run the callback directly against the root handle. That keeps local fakes and migration scaffolds usable, but it is not atomic and should not be treated as a real transaction. Fluo still binds that root handle into the fallback ALS context, so nested request helpers preserve the ambient abort signal and the owning shutdown drain without creating a real database transaction.

## 20.4 Repositories and Connection Management

In Fluo, repositories receive the `DrizzleDatabase` service through injection. For direct queries supported by both the root and transaction handles, such as `select().from(...)`, type the injected value as `DrizzleDatabaseFacade<TDatabase>`. The facade forwards those calls to the active transaction handle when one exists and to the root handle otherwise. Use `DrizzleDatabase<TDatabase>` for providers that only need wrapper methods such as `current()`, `transaction(...)`, `requestTransaction(...)`, or status snapshots.

The facade type excludes root-only methods such as libSQL's `batch(...)`. Call them outside the ambient boundary on the root handle injected with `DRIZZLE_DATABASE`, as shown in the [Drizzle README migration example](../../packages/drizzle/README.md#migrating-root-only-calls). That raw handle does not select the active transaction or participate in its commit or rollback. If you need atomicity, rewrite the work using queries both handles support and call them through the facade inside the same boundary.

```typescript
import { DrizzleDatabase, type DrizzleDatabaseFacade } from '@fluojs/drizzle';
import { Inject } from '@fluojs/core';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { products } from './schema';

type AppDatabase = ReturnType<typeof drizzle>;

@Inject(DrizzleDatabase)
export class ProductRepository {
  constructor(private readonly db: DrizzleDatabaseFacade<AppDatabase>) {}

  async findById(id: string) {
    // Primary flow: call Drizzle query methods through the facade type.
    return this.db
      .select()
      .from(products)
      .where(eq(products.id, id));
  }
}
```

## 20.5 Transaction Management

Drizzle transaction management can be handled through fluo's integration interface. Repository code does not need to manage transaction handles directly, so services can focus on the atomicity of the business operation.

Use service-level `@Transaction()` as the primary boundary:

```typescript
import { Inject } from '@fluojs/core';
import { Transaction } from '@fluojs/drizzle';
import { OrderRepository } from './order.repository';

@Inject(OrderRepository)
export class CheckoutService {
  constructor(private readonly orders: OrderRepository) {}

  @Transaction()
  async placeOrder(input: PlaceOrderInput) {
    const order = await this.orders.create(input);
    await this.orders.reserveInventory(order.id);
    return order;
  }
}
```

Without an accessor, Drizzle `@Transaction()` looks for a transaction target on the decorated host by checking `this.db`, then direct properties, then nested `.db` properties that expose `transaction(...)`. If none of those candidates match, it treats the decorated instance itself as the transaction target. That heuristic matches small services and self-contained facade hosts, but a service with multiple Drizzle clients should choose explicitly:

```typescript
class ReportingService {
  constructor(
    private readonly ordersDb: DrizzleDatabase<OrderDatabase>,
    private readonly analyticsDb: DrizzleDatabase<AnalyticsDatabase>,
  ) {}

  @Transaction((self) => self.analyticsDb)
  async rebuildAnalytics() {
    // Uses analyticsDb even though another Drizzle wrapper is also present.
  }
}
```

Keep normal business atomicity on services. For a controller or request orchestration boundary where the whole request must share one transaction, call `DrizzleDatabase.requestTransaction(...)` explicitly and pass the request `AbortSignal` when the adapter exposes one. Controller-level `@Transaction()` is only a compatibility path for a controller that owns an explicit `DrizzleDatabase` target.

### Manual Transactions
In fluo, the recommended way to handle transactions is using the `@Transaction()` decorator on service methods. For manual control, use the block pattern:

```typescript
await this.db.transaction(async () => {
  // Queries inside this block automatically use the transaction handle
  await this.db.insert(orders).values(orderData);
  await this.db.update(inventory)
    .set({ stock: newStock })
    .where(eq(inventory.productId, pid));
});
```

Use `requestTransaction(...)` explicitly for a request-wide boundary:

```typescript
import { Inject } from '@fluojs/core';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { Controller, Post, type RequestContext } from '@fluojs/http';
import { CheckoutService } from './checkout.service';

@Controller('/checkout')
@Inject(DrizzleDatabase, CheckoutService)
class CheckoutController {
  constructor(
    private readonly db: DrizzleDatabase<AppDatabase>,
    private readonly checkout: CheckoutService,
  ) {}

  @Post()
  checkoutOrder(input: CheckoutInput, context: RequestContext) {
    return this.db.requestTransaction(
      () => this.checkout.placeOrder(input),
      context.request.signal,
    );
  }
}
```

## 20.6 FluoShop Context: Relational Schema

To express expected failure as a return value, opt into `shouldRollback` in the final Fluo boundary, as in the [typed Drizzle example](../../packages/drizzle/README.md#choosing-rollback-from-a-result). Native option positions remain unchanged, and there is no global Result shape. A root failure returns the same value after native rollback and cleanup succeed. A nested failure returns its original value while marking the owner sticky rollback-only; unless the root also rejects its own result, the boundary ends with `TransactionRollbackOnlyError` carrying the first nested failure.

Unsupported boundaries reject before callbacks with `TransactionRollbackCapabilityError`, and native errors propagate. Ordinary caught nested exceptions retain existing commit/hooks, but opted-in rollback discards all hooks and native callback retries use fresh owners. The [shared-owner contract](../../docs/architecture/transactions.md#result-based-rollback) defines the distinction from post-commit errors and limits concerning external raw transactions, Redis `MULTI/EXEC`, savepoints, and durability.

Result rollback also requires a registered `rollbackObserver` backed by native evidence. A sentinel or local session state is not proof of rollback. Missing capability rejects before the callback; missing or failed confirmation rejects with a native error or `TransactionRollbackUnconfirmedError`, never a normal Result. The shared contract above specifies registration helpers and supported configurations.

To delete a cache after a price change, register `afterCommit(callback: () => void | Promise<void>): void` inside the same `DrizzleDatabase`'s active boundary. Manual calls use `transaction(fn, nativeOptions?, boundary?)`, request calls use `requestTransaction(fn, signal?, nativeOptions?, boundary?)`, and decorators use `@Transaction(accessorOrOptions?, nativeOptions?, boundary?)`. Adding `{ requireAfterCommit: true }` in the final boundary position without moving existing arguments rejects a lack of native commit observation with `AfterCommitCapabilityError` before the callback. Existing default options and fail-open behavior remain, but registration on unsupported boundaries, outside a boundary, or in a closed scope is rejected.

Nested boundaries share a queue and await its callbacks one at a time in FIFO order only after the successful final outer native commit. Rollback and failed commit do not run it, and a caught nested exception without a savepoint follows the final outer outcome. Hooks run outside the closed transaction's ALS context, so a fresh `current()` read does not use the old handle and a new transaction gets a fresh queue. Shutdown waits for running hooks but does not allow late registration.

A hook failure does not prevent the remaining hooks from running. After collecting every outcome, `AfterCommitError`, extending `AggregateError`, reports `committed: true`, FIFO `results` for all outcomes, and `errors` for all failures. Do not retry or roll back already-committed database writes; choose a separate cache recovery policy. `AfterCommitCallback`, `TransactionBoundaryOptions`, and both errors are root exports of `@fluojs/drizzle`. Raw external transactions and other wrappers are not observed, and a database hook calling Redis provides no DB+Redis atomicity, outbox, or exactly-once behavior across crashes and networks.

The [shared transaction contract](../../docs/architecture/transactions.md) and [Drizzle API](../../packages/drizzle/README.md) are authoritative. The [after-commit test](../../packages/drizzle/src/after-commit.test.ts) is a verification target; the [Prisma and Drizzle lab](../02-fluoshop/ch25-drizzle-lab.md) continues the current product comparison.

FluoShop uses Drizzle for the **Order Management** service, where transaction integrity and relational constraints are important.

Table definitions are managed in a central `schema.ts` file. Drizzle uses this definition for both migrations and type generation.

```typescript
import { pgTable, serial, text, integer, timestamp } from 'drizzle-orm/pg-core';

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull(),
  status: text('status').default('PENDING'),
  createdAt: timestamp('created_at').defaultNow(),
});
```

Using `DrizzleDatabaseFacade` lets repositories coordinate complex multi-table insert operations inside the same boundary without passing transaction handles directly.

## 20.7 Observability and Health

The injected `DrizzleDatabase` wrapper exposes a snapshot method that matches the same public status contract used by diagnostics surfaces.
During shutdown, active request transactions are aborted and drained before the configured dispose hook runs. Nested request transactions reuse the active Drizzle transaction handle; when they are opened inside a manual transaction, `activeRequestTransactions` reflects the nested request callback while it is still running and drops as soon as that callback settles.
Open manual `transaction(...)` boundaries are also tracked during shutdown, so the dispose hook waits for their underlying Drizzle transaction runner to finish committing, rolling back, or cleaning up. If `strictTransactions` is `false` and no `database.transaction(...)` runner exists, the fail-open direct-execution callback is tracked the same way and must settle before dispose runs. New manual or request-scoped transaction boundaries are rejected after shutdown starts.

```typescript
import { Inject } from '@fluojs/core';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';

type AppDatabase = ReturnType<typeof drizzle>;

@Inject(DrizzleDatabase)
export class DrizzleHealthReporter {
  constructor(private readonly drizzleDatabase: DrizzleDatabase<AppDatabase>) {}

  logSnapshot() {
    const status = this.drizzleDatabase.createPlatformStatusSnapshot();

    if (status.readiness.status === 'ready' && status.health.status === 'healthy') {
      // The database connection is healthy.
    }

    return status;
  }
}
```

## 20.8 Conclusion

Drizzle ORM provides a practical way to handle SQL with type safety in fluo. Combining Drizzle's schema-based type inference with fluo's transaction boundaries lets you build a fast and predictable data layer.

This concludes **Part 5: API Expansion**. We opened a client query layer with GraphQL and organized strategies for handling document models and relational models with Mongoose and Drizzle, respectively.

In **Part 6**, we'll focus on **Platform Portability** and cover how to run FluoShop on runtimes such as Bun, Deno, and Edge Workers.
