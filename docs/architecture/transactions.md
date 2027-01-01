# Transaction Context Contract

<p><strong><kbd>English</kbd></strong> <a href="./transactions.ko.md"><kbd>한국어</kbd></a></p>
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->
<!-- fluo:transaction-compatible-copy: same-realm-owner-version, complete-consumed-surface, original-receiver, separate-rollback-after-commit-cleanup-result-identity -->

This document defines the current transaction-context contract across `@fluojs/persistence`, `@fluojs/prisma`, `@fluojs/drizzle`, and `@fluojs/mongoose`.

`@fluojs/persistence` owns common boundary types/errors and rollback observation declarations,
Result policy, FIFO hook settlement, abort forwarding, and active-work registration/settlement.
Existing core/ORM errors/types and runtime root request helpers directly re-export the originals.
The [persistence README](../../packages/persistence/README.md) owns public primitive APIs;
the [migration guide](../getting-started/migrate-persistence-contracts.md) explains the optional import transition.
Concrete native observers, ALS, connections/sessions, callback attempts and driver cleanup remain ORM-owned.
The Mongoose observer retains session-owning connection context, and `AfterCommitCleanupError` remains
a Mongoose-owned direct `AggregateError` subclass. Portable primitives imply neither new ORM host support,
new retry/savepoint/durability guarantees, nor diagnostics/status ownership changes.

Shared sources are `packages/persistence/src/{transaction,result-rollback,request-transaction,after-commit}.ts`,
exercised by `packages/persistence/src/*.test.ts` and `tooling/governance/after-commit-contract.test.ts`.
Verify actual native and packed imports separately through the fixtures below and duplicate-module-safety receipts.

## Compatible wrapper copies

Transaction decorators accept a wrapper or module-owned facade from a compatible same-realm package copy only when its non-enumerable package owner/version capability and complete consumed wrapper surface validate together. They call that wrapper with its original receiver and preserve explicit accessors; legacy Prisma discovery remains restricted to one unambiguous supported handle. This recognition never merges transaction state: native rollback confirmation, `shouldRollback`, `requireAfterCommit`, hook discard/drain, cleanup, and result identity remain owned by the originating wrapper.

## Canonical Decorator Target

Normal service code selects its transaction owner explicitly:

```ts
@Transaction((self) => self.prisma, prismaNativeOptions, boundary)
@Transaction((self) => self.db, drizzleNativeOptions, boundary)
@Transaction((self) => self.conn, boundary)
```

The first argument is always a target accessor. Prisma and Drizzle accept driver-native options only after that accessor; the final `boundary` is Fluo-owned policy (`requireAfterCommit` or `shouldRollback`). Mongoose has no decorator-level native-options argument, so its boundary remains second. This prevents driver options from being interpreted as Fluo policy and prevents wrong automatic selection across multiple databases or ORMs.

No-argument discovery remains a legacy compatibility behavior for existing single-target services. It is not a normal example or a safe migration destination: replace it with an accessor before adding another registration, database, or ORM.

## Supported Integrations

| Package | Ambient context carrier | Primary access API | Request boundary API | Current support scope |
| --- | --- | --- | --- | --- |
| `@fluojs/prisma` | `AsyncLocalStorage<TTransactionClient>` | Explicit `@Transaction((self) => self.prisma, nativeOptions?, boundary?)` | Explicit application-owned `PrismaService.requestTransaction(...)` | Shares the active Prisma interactive transaction client when `$transaction(...)` is available. |
| `@fluojs/drizzle` | `AsyncLocalStorage<TTransactionDatabase>` | Explicit `@Transaction((self) => self.db, nativeOptions?, boundary?)` | Explicit application-owned `DrizzleDatabase.requestTransaction(...)` | Shares the active Drizzle transaction database handle when `database.transaction(...)` is available. |
| `@fluojs/mongoose` | `AsyncLocalStorage<MongooseSessionLike>` | Explicit `@Transaction((self) => self.conn, boundary?)` | Explicit application-owned `MongooseConnection.requestTransaction(...)` | Shares the active Mongoose session when `connection.startSession()` or delegated `connection.transaction(...)` is available. |

## Service Transaction Boundary (Primary)

The canonical way to manage transactions in fluo is an explicit-target `@Transaction(...)` decorator at the Service layer. This defines a clear boundary and identifies exactly which persistence wrapper owns it.

```ts
// service (primary boundary)
@Transaction((self) => self.prisma)
async createUser(dto) { 
  // All repository calls here share the same ambient transaction
  return this.repo.create(dto); 
}

// repository (current-less)
async create(dto) { 
  // persistence clients automatically resolve the ambient transaction
  return this.prisma.user.create({ data: dto }); 
}
```

### Future ORM Adapters
Any new ORM integration package added to the fluo ecosystem must export an explicit-target `@Transaction(accessor, ...)` decorator that satisfies this Service-boundary contract.

## Context Resolution Rules

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Service -> Repository flow | Decorators on services establish the boundary; repositories consume the client without needing to pass sessions or access `current()` explicitly. | `packages/core/src/decorators/transaction.ts` (abstract), `packages/mongoose/src/connection.ts` (auto-session) |
| Root vs ambient handle | Prisma and Drizzle persistence handles resolve the active transaction handle when one exists, otherwise the root client/database. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts` |
| Named Drizzle handles | Each named Drizzle handle owns a separate ALS context. Multi-client services select a named handle explicitly with `@Transaction((self) => self.analytics)` rather than relying on decorator target discovery. | `packages/drizzle/src/named-registration.ts`, `packages/drizzle/src/transaction.ts` |
| Mongoose document save helper | `MongooseConnection.saveDocument(document, options?)` is an opt-in path for an existing document: it merges the ambient session with native save options, preserves document identity, and rejects missing or conflicting sessions. It does not change direct `doc.save()` behavior. | `packages/mongoose/src/connection.ts` |
| Mongoose session auto-binding | Supported `MongooseConnection.model(...)` facade operations (`create`, `find`, `findOne`, `aggregate`, `bulkWrite`) automatically attach the ambient transaction session. Unsupported model methods, `doc.save()`, raw `conn.current().model(...)` calls, and advanced cross-connection scenarios require explicit session passing. | `packages/mongoose/src/connection.ts` |
| Mongoose legacy target discovery | No-argument Mongoose `@Transaction()` discovers `this.conn`, the decorated instance, or one unique nested `this.*.conn` collaborator only for existing single-target compatibility. Normal code passes an accessor such as `@Transaction((self) => self.analytics.conn)`. | `packages/mongoose/src/transaction.ts` |
| Nested boundary reuse | If a transaction is already active, `@Transaction()` reuses the existing boundary instead of opening a new one. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| Nested options restriction | Prisma and Drizzle reject nested native transaction options while an ambient transaction is already active. `requireAfterCommit` in the separate `boundary` is a capability requirement on the current boundary, not a native option. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts` |
| Strict mode | Integration packages can be configured to throw when the registered client/connection does not support transactions. Without strict mode, transaction helpers fall back to direct execution. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| Drizzle legacy target discovery | No-argument or options-only Drizzle `@Transaction()` checks `this.db`, direct properties, nested `.db`, then the decorated instance only for existing single-target compatibility. Normal code passes an accessor such as `@Transaction((self) => self.ordersDb)`. | `packages/drizzle/src/transaction.ts` |

## Boundary Semantics

| Boundary | Current behavior | Source anchor |
| --- | --- | --- |
| Explicit-target `@Transaction(...)` boundary | Selects the package wrapper, wraps the method in its transaction runner, and binds the resulting client/session to ALS. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| Manual Prisma boundary | `PrismaService.transaction(...)` runs `fn` inside `$transaction(...)` and binds the transaction client into ALS. The [Prisma API](../../packages/prisma/docs/reference/api.md#public-api-overview) owns arguments and return values. | `packages/prisma/src/service.ts` |
| Manual Drizzle boundary | `DrizzleDatabase.transaction(...)` runs `fn` inside `database.transaction(...)` and binds the transaction database into ALS. The [Drizzle API](../../packages/drizzle/docs/reference/api.md#public-api-overview) owns arguments and return values. | `packages/drizzle/src/database.ts` |
| Manual Mongoose boundary | `MongooseConnection.transaction(...)` delegates to `connection.transaction(...)` or manages a manual `startTransaction()` cycle. The [Mongoose API](../../packages/mongoose/docs/reference/api.md#public-api) owns arguments and return values. | `packages/mongoose/src/connection.ts` |

Drizzle fail-open fallback applies only when the registered database handle does not expose `database.transaction(...)` and `strictTransactions` is `false`. In that mode, `transaction(...)` and `requestTransaction(...)` run the callback directly against the root handle, so the code path stays usable for local fakes or gradual migrations but has no rollback atomicity. The root handle is still bound into ALS for the fallback callback: nested boundaries reuse that non-atomic context, nested request work observes the ambient request abort signal, and nested direct callbacks remain in the owning shutdown drain before `dispose(database)`. Set `strictTransactions: true` to reject a missing `database.transaction(...)` method: readiness becomes `not-ready` and helpers throw when that method is unavailable. It does not validate whether an existing driver awaits its callback.

Mongoose connection ownership remains application-owned: `MongooseModule.forRoot(...)` and `forRootAsync(...)` require a concrete connection handle and never create, compile, or close the raw Mongoose connection unless the application supplies `dispose(connection)`. Mongoose fail-open fallback applies only when the registered connection lacks both `connection.transaction(...)` and `startSession()` while `strictTransactions` is `false`; in that mode, `transaction(...)` and `requestTransaction(...)` run the callback directly with no rollback atomicity. Open fail-open manual `transaction(...)` callbacks are still tracked during shutdown, so `dispose(connection)` waits for direct execution to settle. Set `strictTransactions: true` for production flows that require MongoDB transaction guarantees; readiness becomes `not-ready` and helpers throw when neither transaction API is available. `MongooseConnection.createPlatformStatusSnapshot()` exposes the same diagnostics as the exported `createMongoosePlatformStatusSnapshot(...)` helper for health/readiness surfaces.

### Bun 1.4 Drizzle exception-based transactions

The root `@fluojs/drizzle` wrapper has full Node.js `^24.11.0 || ^26.0.0` support and a conditional Bun 1.4 path with an asynchronous driver such as `drizzle-orm/libsql` backed by `@libsql/client`. Its runner must await the async callback through native commit or rollback. Real Bun SQLite tests observe an ALS transaction handle, committed writes, rollback to zero rows on a thrown callback, a routed module boundary, and disposal after active callbacks settle. Bun's synchronous `drizzle-orm/bun-sqlite` runner is unsupported: it can commit before an awaited callback throws, leaving a persisted row while `current()` still appears scoped. `strictTransactions: true` detects only a missing `transaction(...)` method and does not detect this case. No general runtime guard is introduced because no side-effect-free way to identify every synchronous runner before user work has been demonstrated.

This Bun evidence concerns exception-based transactions and lifecycle only. The Result rollback observer and after-commit sections below remain Node-scoped; their native observation and hook guarantees are not established for Bun by ALS selection or by this SQLite exception test. See the [Drizzle package owner](../../packages/drizzle/README.md#runtime-support) and [native Bun regression](../../tooling/native-runtime/drizzle-bun-conformance.test.mjs).

## Result-Based Rollback

This section owns the opt-in `shouldRollback` and shared transaction owner's rollback-only contract across the three wrappers. The [Prisma](../../packages/prisma/docs/guides/rollback.md#choosing-rollback-from-a-result), [Drizzle](../../packages/drizzle/docs/guides/rollback.md#choosing-rollback-from-a-result), and [Mongoose](../../packages/mongoose/docs/guides/rollback.md#choosing-rollback-from-a-result) rollback guides own public imports, exact argument positions, and typed consumer examples.

| Contract field | Behavior |
| --- | --- |
| Scope and prerequisites | Applies to native transactions directly owned by the same Fluo wrapper on supported Node.js `^24.11.0 \|\| ^26.0.0`. Requires Prisma interactive `$transaction`, Drizzle `database.transaction`, or a Mongoose delegated transaction or rollback-capable native-session path. |
| Inputs and defaults | `readonly shouldRollback?: (value: T) => boolean` in `TransactionBoundaryOptions<T = unknown>` synchronously evaluates that callback's normally returned value. Omission preserves existing exception-based behavior. Fluo introduces no global `Result` type or convention for `ok`, `success`, or `error` fields. Consumers own the result shape and failure predicate. |
| Capability preflight | Supplying `shouldRollback` on a fallback or legacy decorator target that cannot own native rollback rejects with `TransactionRollbackCapabilityError` **before** the user callback. Even with `strictTransactions: false`, the opt-in cannot silently fall through to direct execution. |
| Root return | If the root predicate returns `true`, native rollback runs and the **same root value** is returned after successful rollback and required cleanup. Objects are not copied or exposed as internal control errors. If the predicate returns `false` and the owner is not rollback-only, the existing commit and hook drain precede the return. |
| Nested return and owner | Nested boundaries on the same wrapper share the native transaction, hook queue, and rollback-only state. A nested predicate returning `true` returns that nested call's original value while marking the owner irrevocably rollback-only and retaining the **first nested failure value**. Later success values or caught exceptions cannot clear it. This is not a separate savepoint or partial rollback. |
| Final root decision | An owner marked rollback-only by a nested failure rolls back when the root finishes. If the root predicate also rejects its own result, the same **root failure value** is returned. Otherwise, including when the root predicate is omitted, `TransactionRollbackOnlyError` is thrown after rollback. Its `readonly result: unknown` is the first nested failure value; consumers narrow it before use. |
| Error distinction | Commit, rollback, and cleanup errors reported by the native runner propagate rather than being hidden by a domain result or `TransactionRollbackOnlyError`. Callback or predicate exceptions escaping to the outer native boundary follow the exception-based rollback path. `TransactionRollbackOnlyError` differs from `AfterCommitError` or Mongoose's `AfterCommitCleanupError`, which report failures after committed work. |
| Hooks and retries | Rollback discards all owner hooks. When the native runner retries the callback, each attempt gets a fresh owner and queue: discarded attempts cannot leak failure values, rollback-only state, or hooks into the next attempt. Fluo adds no retry policy, and commit-only retries do not rerun the callback. |
| Limitations and alternatives | Transactions opened externally through raw clients, other wrappers/connections, and Redis `MULTI/EXEC` are unsupported. This adds no savepoints, DB+Redis atomicity, durability, durable outbox, crash recovery, or network exactly-once guarantees. Durable delivery requires a separate application design such as an Outbox. |

**Strict native confirmation:** Result rollback requires `rollbackObserver` in Fluo module/service runtime options, not native options or `TransactionBoundaryOptions<T>`. Prisma 7.5 hides rollback rejections, so construct the client with the adapter returned by `createPrismaRollbackObserver(new PrismaPg(...))` and register the paired observer. This helper wraps the public adapter factory and confirms **both** SQL `ROLLBACK` execution and adapter cleanup for each attempt. It cannot retrofit an opaque preconstructed client. `createDrizzleRollbackObserver(poolOrClient)` provides the proxy used to construct node-postgres Drizzle and confirms SQL rollback plus pooled-client release. Other drivers are unsupported without a separately verified public observation capability. `createMongooseRollbackObserver(connection.getClient())` requires `monitorCommands: true` at connection creation and correlates complete command attempts by session, transaction number, request, and connection/service IDs. It observes abort errors hidden by MongoDB 7.2; a success event containing `writeConcernError`, a missing event, a pending request, or local `TRANSACTION_ABORTED` state is not confirmation. Missing or mismatched capability rejects before application callbacks with `TransactionRollbackCapabilityError`. Observed errors propagate; absent positive confirmation throws `TransactionRollbackUnconfirmedError`, never the original failure Result or a successful value. Cleanup alone without successful SQL rollback is insufficient. A Mongo boundary with no actual transaction command may also be unconfirmed: an absent abort event is not treated as success. Manual Mongoose callback plus abort/cleanup failures preserve original errors in `AggregateError.errors`, with the preceding failure as `cause`. Default exception-based calls continue to work without an observer. The rollback guides above own helper types and complete registration examples; the [native fixture](../../packages/prisma/fixtures/after-commit/README.md#acceptance-assertions) verifies real SQL/cleanup and Mongo command observations. No private driver methods are patched.

**Difference from existing exceptions:** unlike a nested failure selected by `shouldRollback`, an ordinary nested callback exception caught by the outer callback does not by itself mark rollback-only. If an owner without an opted-in failure eventually commits, that nested call's writes and registered hooks retain their existing behavior. Once a nested predicate has marked a failure, however, ignoring its value and returning success cannot permit commit.

Verification must compare this contract with each wrapper's implementation, package regressions, and the [native fixture](../../packages/prisma/fixtures/after-commit/README.md#run). The #3718 documentation or target list is not evidence of passing native execution; record actual commands, exit codes, and database observations in a separate verification receipt.

## After-Commit Work

This section is the normative owner of `afterCommit` ordering, failure, and lifetime across the three wrappers. The [Prisma](../../packages/prisma/docs/guides/after-commit.md), [Drizzle](../../packages/drizzle/docs/guides/after-commit.md), and [Mongoose](../../packages/mongoose/docs/guides/after-commit.md) after-commit guides own public imports, call arguments, decorator overloads, and cache invalidation examples; the website derives from this contract.

| Contract field | Behavior |
| --- | --- |
| Scope and prerequisites | Applies only to native transactions directly owned by registered Prisma, Drizzle, or Mongoose wrappers on supported Node.js `^24.11.0 \|\| ^26.0.0`. Requires Prisma interactive `$transaction`, Drizzle `database.transaction`, or Mongoose delegated `connection.transaction` or a native-session commit path. |
| Inputs and defaults | `afterCommit` registers a zero-argument synchronous/asynchronous callback and immediately returns `void`. Omitting `boundary.requireAfterCommit` or passing `false` preserves native options, `strictTransactions` defaults, and fail-open fallback. |
| Capability preflight | With `requireAfterCommit: true`, native commit observation capability is checked **before** invoking the user transaction callback; missing support rejects with `AfterCommitCapabilityError`. Even without this option, hook registration is rejected on unsupported boundaries or fallback paths without a native transaction. |
| Registration lifetime | Registration is allowed only inside an open transaction callback scope on the same wrapper. Missing scopes, closed scopes, and late registration during drain are rejected. Calling `afterCommit` neither executes the hook nor commits the transaction. |
| Completion and return | When the user callback settles, registration scope closes before native commit begins. After successful outer native commit and settlement of session cleanup, hooks are awaited one at a time in registration order (FIFO). The outer boundary waits for drain before returning the original callback result. A nested boundary returning does not imply commit or hook completion. |
| Failure | Hooks do not run on rollback, failed commit, or discarded callback attempts. After a hook fails, all remaining hooks still execute and failures are reported as `AfterCommitError`. Mongoose manual-session cleanup failure after confirmed commit uses the separate `AfterCommitCleanupError` described below. The database is already committed and Fluo does not retry or roll back the native transaction. |
| Resources and shutdown | The registration scope closes before native commit begins. After successful commit and settlement of the owned Mongoose session's `endSession()` cleanup attempt, hooks run outside the ended transaction ALS context. Manual cleanup failure after confirmed commit does not skip hooks. Shutdown waits for active hooks before `$disconnect()` or the configured `dispose(...)`. Existing shutdown restrictions on new transaction admission remain in force. |

### Nested Boundaries and Retries

Nested `transaction`, `requestTransaction`, and `@Transaction` calls on the same wrapper share the outer queue without creating a separate commit or savepoint. If a nested callback throws but the outer callback catches it and eventually commits, hooks already registered by that nested call also execute. If the final outer outcome is rollback, all are discarded. Do not assume a nested exception alone rolls back part of the shared queue.

When Mongoose's delegated `connection.transaction(...)` retries the user callback, **each callback attempt owns an isolated queue**. Discarded attempts lose their queues; only the final successful attempt drains. A native commit-only retry for the same attempt does not invoke the callback again, so it does not register hooks again. This distinction preserves native retry delegation; it does not turn hook failures into Fluo transaction retries.

Reading the current wrapper in a hook does not return the ended transaction handle/session. Prisma/Drizzle use the root handle; Mongoose uses the root connection without an active session. While lifecycle admission allows it, an explicitly opened transaction inside a hook owns an independent queue. Do not pass or reuse a native transaction handle captured by the previous callback.

### Handling Post-Commit Failure

Each package exports `AfterCommitError` as a subclass of `AggregateError`. `readonly committed = true` indicates the original DB write has already committed. `results: readonly PromiseSettledResult<void>[]` contains **every** fulfilled and rejected outcome in registration order; inherited `errors` contains all failure reasons in the same order. Synchronous throws and asynchronous rejections are both collected, and one failure never skips subsequent hooks.

If `endSession()` fails in Mongoose's manual-session path after commit is confirmed for an owning boundary that registered hooks or opted into `requireAfterCommit: true` (including a nested `requestTransaction` requirement), all hooks are attempted outside the ended ALS context before the root-exported `AfterCommitCleanupError` is thrown. It directly extends `AggregateError`, not `AfterCommitError`. `committed` is `true`, `cause` is the cleanup failure, and `results: readonly PromiseSettledResult<void>[]` contains only hook outcomes in FIFO order. `errors` starts with the cleanup failure, followed by rejected hook reasons in registration order. Cleanup failure remains reportable with no hooks when opted in, or when all registered hooks succeed; cleanup is not represented as a synthetic hook result. This is cleanup failure after a confirmed commit, not failed commit or database rollback. Legacy boundaries with no hooks and no `requireAfterCommit` requirement preserve the original cleanup error identity and no-hook request cancellation contract, including the original `AbortError`.

Callers must distinguish transaction callback/commit failures, `AfterCommitError`, and Mongoose's `AfterCommitCleanupError`. If cache invalidation or post-commit cleanup fails, use an application-defined idempotent recovery or reconciliation path instead of repeating the original DB write. Neither post-commit error is a reason for native transaction retry, rollback, or abort. Because drain is awaited, a slow hook also delays the boundary response and shutdown.

### Cache and Delivery Limitations

Registering a hook that calls `CacheService.del(...)` or performs Redis invalidation inside the DB write callback avoids deleting the cache before a transaction rolls back. The application registers the cache and connections and designs TTL, recovery, idempotency, and shutdown ordering for dependent resources. This does not eliminate the observation window between DB commit and cache deletion or concurrent stale cache refill.

Commits from external raw-client transactions, other wrappers, or other connections are not observed. Redis has no Fluo-owned commit tracking and is unsupported by this API. Future `MULTI/EXEC` support needs separate design and review; calling Redis from a DB hook does not create DB+Redis atomicity.

This is an execution contract for successful in-process owner invocations. It does not promise distributed transactions, a durable outbox, delivery after a process crash, or network exactly-once. A process may exit after commit before hooks run, and lost responses from external systems remain unresolved. For durable delivery, persist the DB write and an outbox record in the same native transaction, then design a separate idempotent dispatcher and reconciliation.

### Evidence and Verification Scope

| Target | Implementation and verification paths |
| --- | --- |
| Prisma | `packages/prisma/src/service.ts`, `packages/prisma/src/transaction.ts`, `packages/prisma/src/index.ts`, [package regression tests](../../packages/prisma/src/after-commit.test.ts) |
| Drizzle | `packages/drizzle/src/database.ts`, `packages/drizzle/src/transaction.ts`, `packages/drizzle/src/index.ts`, [package regression tests](../../packages/drizzle/src/after-commit.test.ts) |
| Mongoose | `packages/mongoose/src/connection.ts`, `packages/mongoose/src/transaction.ts`, `packages/mongoose/src/index.ts`, [package regression tests](../../packages/mongoose/src/after-commit.test.ts) |
| Real native commit fixture | [Run instructions](../../packages/prisma/fixtures/after-commit/README.md#run): built public imports of all three packages, PostgreSQL and MongoDB manual/delegated paths |
| Common runtime behavior matrix | [`tooling/governance/after-commit-contract.test.ts`](../../tooling/governance/after-commit-contract.test.ts) |

These paths are #3717 contract verification targets; the list itself is not passing execution evidence. With repository dependencies installed on a supported Node.js version, run `pnpm vitest run --project packages packages/prisma/src/after-commit.test.ts packages/drizzle/src/after-commit.test.ts packages/mongoose/src/after-commit.test.ts` and `pnpm vitest run --project tooling tooling/governance/after-commit-contract.test.ts`. Consult the native fixture instructions and the lead's verification receipt for its environment, exact command, and observed commit results. Passing wrapper doubles alone does not establish native DB verification.

## Request-Wide Compatibility

| Pattern | Behavior |
| --- | --- |
| Explicit request boundary | Application code can call `requestTransaction(...)` at a controller, route adapter, or request orchestration boundary when an entire request must be transactional. |
| Deprecated interceptor compatibility | Prisma, Drizzle, and Mongoose transaction interceptors are removed. Migrate request-wide registrations to application-owned boundaries that call the matching wrapper's explicit `requestTransaction(...)` with the request `AbortSignal`. Prefer service `@Transaction()` for business atomicity. |

When migrating NestJS controller or interceptor transaction patterns, keep normal business atomicity on explicit-target service `@Transaction(...)` methods. Request-wide Prisma, Drizzle, and Mongoose boundaries are application-owned and call `PrismaService.requestTransaction(...)`, `DrizzleDatabase.requestTransaction(...)`, or `MongooseConnection.requestTransaction(...)` with the request `AbortSignal`.

See [Migrate Prisma Registration](../getting-started/migrate-prisma-registration.md) for the removed Prisma facade and interceptor migration steps.

## Advanced / Escape Hatch

| API | Purpose |
| --- | --- |
| `current()` / `currentSession()` | Manual access to the ambient transaction handle. Only use when raw persistence client access is needed outside standard repository patterns. |
| Explicit Client Selection | `@Transaction((self) => self.analyticsPrisma)` allows targeting a specific persistence client instance for the transaction boundary. |

## Constraints

- The primary path for transaction management is the Service layer via explicit-target `@Transaction(accessor, ...)`; no-argument discovery is legacy single-target compatibility.
- `MongooseConnection.saveDocument(...)` is opt-in and requires an active ambient session; it fails closed outside a transaction, rejects a conflicting explicit `session`, and leaves native `doc.save()` unmodified.
- Supported Mongoose facade operations automatically participate in the ambient transaction session; explicit session passing is discouraged for those standard flows and still required for unsupported model methods.
- Rollback is driven by pre-commit exceptions by default. An exception escaping the `@Transaction()` callback to the outer native boundary aborts the transaction. The separate Fluo `boundary.shouldRollback` opts into evaluating normal return values under the shared-owner rules in [Result-Based Rollback](#result-based-rollback). Neither `AfterCommitError` nor Mongoose's `AfterCommitCleanupError` after a successful commit means rollback.
