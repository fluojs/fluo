import { observeRollback, type TransactionRollbackObserver } from './result-rollback.js';
import { settleAfterCommitCallbacks } from '@fluojs/persistence/internal';
import { markDrizzleDatabaseHandle } from './database-brand.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject } from '@fluojs/core';
import { FrameworkService } from '@fluojs/core/internal';
import type { OnApplicationShutdown } from '@fluojs/core';
import { createAbortError, raceWithAbort } from '@fluojs/runtime';
import {
  createRequestAbortContext,
  trackActiveRequestTransaction,
  untrackActiveRequestTransaction,
} from '@fluojs/persistence';
import {
  type AfterCommitCallback,
  AfterCommitCapabilityError,
  AfterCommitError,
  type TransactionBoundaryOptions,
} from './after-commit.js';
import {
  evaluateResult,
  ResultBoundary,
  type RollbackOwner,
  TransactionRollbackCapabilityError,
} from './result-rollback.js';
import { createDrizzlePlatformStatusSnapshot } from './status.js';
import { DRIZZLE_DATABASE, DRIZZLE_DISPOSE, DRIZZLE_OPTIONS } from './tokens.js';
import type { DefaultTransactionDatabase, DefaultTransactionOptions } from './transaction-types.js';
import type { DrizzleDatabaseLike, DrizzleHandleProvider } from './types.js';

const TRANSACTION_NOT_SUPPORTED_ERROR = 'Transaction not supported: Drizzle database does not implement transaction.';
const NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR =
  'Nested Drizzle transaction options are not supported because the active transaction context is reused.';
const TRANSACTION_UNAVAILABLE_ERROR = 'Drizzle transactions are not available during application shutdown.';
const REQUEST_TRANSACTION_UNAVAILABLE_ERROR = 'Drizzle request transactions are not available during shutdown.';

type ActiveRequestTransaction = {
  abort(reason?: unknown): void;
  committed?: boolean;
  settled: Promise<void>;
};

type ActiveRequestTransactionHandle = {
  active: ActiveRequestTransaction;
  settle(): void;
  statusActive: boolean;
};

type ActiveTransactionScope = {
  settled: Promise<void>;
};

type ActiveTransactionScopeHandle = {
  settle(): void;
};

type DrizzleTransactionRunner<TTransactionDatabase, TTransactionOptions> = <T>(
  callback: (database: TTransactionDatabase) => Promise<T>,
  options?: TTransactionOptions,
) => Promise<T>;

type DrizzleRuntimeOptions = {
  strictTransactions: boolean;
  rollbackObserver?: TransactionRollbackObserver;
};

type TransactionBoundaryOwner = RollbackOwner & {
  closed: boolean;
  requireAfterCommit: boolean;
  // The native owner accumulates callbacks; fallback owners have no commit queue.
  afterCommitCallbacks?: AfterCommitCallback[];
  readonly callbackSettlements: Set<Promise<void>>;
  readonly requestTransactionSettlements: Set<ActiveRequestTransactionHandle>;
};

type TransactionContext<TDatabase, TTransactionDatabase> = {
  database: TDatabase | TTransactionDatabase;
  deferredRequestTransactionSettlements?: Set<ActiveRequestTransactionHandle>;
  fallbackTransactionOwner?: TransactionBoundaryOwner;
  inheritedRequestAbortSignal?: AbortSignal;
  requestAbortSignal?: AbortSignal;
  transactionBoundaryOwner: TransactionBoundaryOwner;
};

type RequestAbortSignalView = {
  cleanup(): void;
  signal: AbortSignal;
};

function createRequestAbortSignalView(parentSignal: AbortSignal, signal?: AbortSignal): RequestAbortSignalView {
  if (!signal) {
    return {
      cleanup() {},
      signal: parentSignal,
    };
  }

  const controller = new AbortController();
  const forwardParentAbort = () => controller.abort(parentSignal.reason);
  const forwardRequestAbort = () => controller.abort(signal.reason);

  if (parentSignal.aborted) {
    forwardParentAbort();
  } else {
    parentSignal.addEventListener('abort', forwardParentAbort, { once: true });
  }

  if (signal.aborted) {
    forwardRequestAbort();
  } else {
    signal.addEventListener('abort', forwardRequestAbort, { once: true });
  }

  return {
    cleanup() {
      parentSignal.removeEventListener('abort', forwardParentAbort);
      signal.removeEventListener('abort', forwardRequestAbort);
    },
    signal: controller.signal,
  };
}

/**
 * Transaction-aware Drizzle wrapper that integrates request scoping and shutdown handling with the Fluo runtime.
 *
 * @typeParam TDatabase Root Drizzle database handle registered in the module.
 * @typeParam TTransactionDatabase Transaction-scoped handle inferred from the native callback by default.
 * @typeParam TTransactionOptions Native runner options inferred from the registered handle by default.
 */
@FrameworkService({ id: '@fluojs/drizzle/DrizzleDatabase', version: 1 })
@Inject(DRIZZLE_DATABASE, DRIZZLE_DISPOSE, DRIZZLE_OPTIONS)
export class DrizzleDatabase<
  TDatabase extends object & DrizzleDatabaseLike<TTransactionDatabase, TTransactionOptions>,
  TTransactionDatabase = DefaultTransactionDatabase<TDatabase>,
  TTransactionOptions = DefaultTransactionOptions<TDatabase>,
>
  implements DrizzleHandleProvider<TDatabase, TTransactionDatabase, TTransactionOptions>, OnApplicationShutdown
{
  private readonly transactions = new AsyncLocalStorage<TransactionContext<TDatabase, TTransactionDatabase>>();
  private readonly callbackScopes = new AsyncLocalStorage<{ closed: boolean }>();
  private readonly activeRequestTransactions = new Set<ActiveRequestTransaction>();
  private readonly activeTransactionScopes = new Set<ActiveTransactionScope>();
  private activeRequestTransactionStatusCount = 0;
  private lifecycleState: 'ready' | 'shutting-down' | 'stopped' = 'ready';

  constructor(
    private readonly database: TDatabase,
    private readonly dispose?: (database: TDatabase) => Promise<void> | void,
    private readonly databaseOptions: DrizzleRuntimeOptions = { strictTransactions: false },
  ) {
    markDrizzleDatabaseHandle(this);
  }

  /**
   * Returns the active transaction handle when present, otherwise the root Drizzle database handle.
   *
   * @example
   * ```ts
   * return db.current().select().from(users);
   * ```
   *
   * @returns The transaction-scoped database inside an active boundary, or the root database outside one.
   */
  current(): TDatabase | TTransactionDatabase {
    const current = this.transactions.getStore();

    if (!current || current.transactionBoundaryOwner.closed) {
      return this.database;
    }

    return current.database;
  }

  /**
   * Registers work synchronously for FIFO execution after the outer native transaction commits.
   *
   * @param callback Work executed outside the ended transaction context.
   * @throws {AfterCommitCapabilityError} When no open native callback owns the current scope.
   * @remarks Hooks are awaited sequentially, including after another hook fails. Failures reject
   * the outer boundary with `AfterCommitError` after draining, without rolling back the commit.
   */
  afterCommit(callback: AfterCommitCallback): void {
    const owner = this.transactions.getStore()?.transactionBoundaryOwner;

    if (!owner || owner.closed || this.callbackScopes.getStore()?.closed !== false || !owner.afterCommitCallbacks) {
      throw new AfterCommitCapabilityError(
        'Drizzle afterCommit requires an open native transaction callback; outside, closed, and fail-open scopes cannot register hooks.',
      );
    }

    owner.afterCommitCallbacks.push(callback);
  }

  /** Aborts active request transactions, waits for settlement, then runs the optional dispose hook. */
  async onApplicationShutdown(): Promise<void> {
    this.lifecycleState = 'shutting-down';
    const activeRequestTransactions = Array.from(this.activeRequestTransactions);

    for (const transaction of activeRequestTransactions) {
      if (!transaction.committed) {
        transaction.abort(new Error('Application shutdown interrupted an open request transaction.'));
      }
    }

    await Promise.allSettled([
      ...activeRequestTransactions.map((transaction) => transaction.settled),
      ...Array.from(this.activeTransactionScopes, (transaction) => transaction.settled),
    ]);

    if (this.dispose) {
      await this.dispose(this.database);
    }

    this.lifecycleState = 'stopped';
  }

  /** Produces the shared persistence status snapshot for platform diagnostics surfaces. */
  createPlatformStatusSnapshot() {
    return createDrizzlePlatformStatusSnapshot({
      activeRequestTransactions: this.activeRequestTransactionStatusCount,
      lifecycleState: this.lifecycleState,
      strictTransactions: this.databaseOptions.strictTransactions,
      supportsTransaction: typeof this.database.transaction === 'function',
    });
  }

  /**
   * Opens a Drizzle transaction boundary or reuses the current one when already inside a transaction.
   *
   * @example
   * ```ts
   * await db.transaction(async () => {
   *   await db.current().insert(users).values(user);
   * });
   * ```
   *
   * @param fn Callback executed inside the transaction scope.
   * @param options Optional transaction options forwarded to `database.transaction(...)`.
   * @param boundary Optional Fluo capability requirements checked before user work.
   * @returns The callback result after commit and hooks, or after direct-execution fallback.
   * @throws {AfterCommitError} If hooks fail after a confirmed commit.
   * @throws {AfterCommitCapabilityError} If required native after-commit support is unavailable.
   */
  async transaction<T>(
    fn: () => Promise<T>,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    return this.executeTransaction(fn, options, false, undefined, boundary);
  }

  /**
   * Opens an abort-aware request transaction boundary for the current HTTP request.
   *
   * @example
   * ```ts
   * await db.requestTransaction(async () => next.handle(), request.signal);
   * ```
   *
   * @param fn Callback executed inside the request transaction scope.
   * @param signal Optional abort signal linked to the request lifecycle.
   * @param options Optional transaction options forwarded to `database.transaction(...)`.
   * @param boundary Optional Fluo capability requirements checked before user work.
   * @returns The callback result after commit and hooks, or after direct-execution fallback.
   * @throws {AfterCommitError} If hooks fail after a confirmed commit.
   * @throws {AfterCommitCapabilityError} If required native after-commit support is unavailable.
   */
  async requestTransaction<T>(
    fn: () => Promise<T>,
    signal?: AbortSignal,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    return this.executeTransaction(fn, options, true, signal, boundary);
  }

  private async executeTransaction<T>(
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    requestScoped: boolean,
    signal?: AbortSignal,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    const current = this.transactions.getStore();

    if (boundary?.shouldRollback) {
      const capable =
        current && !current.transactionBoundaryOwner.closed
          ? current.transactionBoundaryOwner.afterCommitCallbacks !== undefined
          : typeof this.database.transaction === 'function';

      if (!capable || !this.databaseOptions.rollbackObserver) {
        throw new TransactionRollbackCapabilityError();
      }
    }

    if (boundary?.requireAfterCommit) {
      const capable =
        current && !current.transactionBoundaryOwner.closed
          ? current.transactionBoundaryOwner.afterCommitCallbacks !== undefined &&
            this.callbackScopes.getStore()?.closed === false
          : typeof this.database.transaction === 'function';

      if (!capable) {
        throw new AfterCommitCapabilityError();
      }
    }

    if (current) {
      if (current.transactionBoundaryOwner.closed) {
        if (requestScoped) {
          return this.executeInheritedRequestTransaction(current, fn, options, signal, boundary);
        }

        return this.executeManualRootTransaction(fn, options, boundary);
      }

      if (!requestScoped) {
        return this.executeNestedManualTransaction(current.transactionBoundaryOwner, fn, options, boundary);
      }

      if (requestScoped) {
        this.assertRequestTransactionsAvailable();
      } else {
        this.assertTransactionsAvailable();
      }

      if (requestScoped) {
        return this.executeNestedRequestTransaction(current, fn, options, signal, boundary);
      }
    }

    if (!requestScoped) {
      return this.executeManualRootTransaction(fn, options, boundary);
    }

    return this.executeRequestRootTransaction(fn, options, signal, boundary);
  }

  private async executeManualRootTransaction<T>(
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    const deferredRequestTransactionSettlements = new Set<ActiveRequestTransactionHandle>();
    const fallbackTransactionOwner: TransactionBoundaryOwner = {
      closed: false,
      requireAfterCommit: false,
      callbackSettlements: new Set(),
      requestTransactionSettlements: new Set(),
    };
    let transactionBoundaryOwner = fallbackTransactionOwner;
    let resultBoundary: ResultBoundary<T> | undefined;
    const activeTransactionScope = this.trackAvailableTransactionScope();

    try {
      const transactionRunner = this.resolveTransactionRunner();

      if (!transactionRunner) {
        try {
          return await this.transactions.run(
            {
              database: this.database,
              fallbackTransactionOwner,
              transactionBoundaryOwner: fallbackTransactionOwner,
            },
            fn,
          );
        } finally {
          await this.closeTransactionBoundaryOwner(fallbackTransactionOwner);
        }
      }

      const result = await observeRollback(this.databaseOptions.rollbackObserver, () =>
        transactionRunner(async (transactionDatabase) => {
          transactionBoundaryOwner.afterCommitCallbacks?.splice(0);
          const owner: TransactionBoundaryOwner = {
            closed: false,
            requireAfterCommit: boundary?.requireAfterCommit ?? false,
            afterCommitCallbacks: [],
            callbackSettlements: new Set(),
            requestTransactionSettlements: new Set(),
          };
          transactionBoundaryOwner = owner;
          owner.observation = this.databaseOptions.rollbackObserver?.beginAttempt(transactionDatabase);
          const attemptBoundary = new ResultBoundary<T>(owner, boundary?.shouldRollback);
          resultBoundary = attemptBoundary;
          let value: T;
          try {
            value = attemptBoundary.evaluate(
              await this.transactions.run(
                {
                  database: transactionDatabase,
                  deferredRequestTransactionSettlements,
                  transactionBoundaryOwner: owner,
                },
                () => this.runTransactionCallback(fn),
              ),
            );
          } finally {
            await this.closeTransactionBoundaryOwner(owner);
          }
          attemptBoundary.assertCommittable();
          return value;
        }, options),
      ).catch((error: unknown) => {
        if (resultBoundary) {
          return resultBoundary.recover(error);
        }
        throw error;
      });

      if (!transactionBoundaryOwner.rollbackOnly) {
        await this.drainAfterCommit(transactionBoundaryOwner.afterCommitCallbacks ?? []);
      }
      return result;
    } finally {
      transactionBoundaryOwner.afterCommitCallbacks?.splice(0);
      await this.closeTransactionBoundaryOwner(transactionBoundaryOwner);

      for (const handle of fallbackTransactionOwner.requestTransactionSettlements) {
        this.untrackActiveRequestTransaction(handle);
      }

      for (const handle of deferredRequestTransactionSettlements) {
        this.untrackActiveRequestTransaction(handle);
      }

      activeTransactionScope.settle();
    }
  }

  private async executeRequestTransaction<T>(
    transactionRunner: DrizzleTransactionRunner<TTransactionDatabase, TTransactionOptions>,
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    signal?: AbortSignal,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    this.assertRequestTransactionsAvailable();

    const abortContext = createRequestAbortContext(signal);
    const active = this.trackActiveRequestTransaction(abortContext.controller);
    let afterCommitCallbacks: AfterCommitCallback[] = [];
    let transactionBoundaryOwner: TransactionBoundaryOwner = {
      closed: false,
      requireAfterCommit: boundary?.requireAfterCommit ?? false,
      afterCommitCallbacks,
      callbackSettlements: new Set(),
      requestTransactionSettlements: new Set(),
    };
    let resultBoundary: ResultBoundary<T> | undefined;

    try {
      const result = await observeRollback(this.databaseOptions.rollbackObserver, () =>
        transactionRunner<T>(async (transactionDatabase) => {
          afterCommitCallbacks.length = 0;
          afterCommitCallbacks = [];
          const owner: TransactionBoundaryOwner = {
            closed: false,
            requireAfterCommit: boundary?.requireAfterCommit ?? false,
            afterCommitCallbacks,
            callbackSettlements: new Set(),
            requestTransactionSettlements: new Set(),
          };
          transactionBoundaryOwner = owner;
          owner.observation = this.databaseOptions.rollbackObserver?.beginAttempt(transactionDatabase);
          const attemptBoundary = new ResultBoundary<T>(owner, boundary?.shouldRollback);
          resultBoundary = attemptBoundary;
          let value: T;
          try {
            value = attemptBoundary.evaluate(
              await this.transactions.run(
                {
                  database: transactionDatabase,
                  inheritedRequestAbortSignal: signal ?? abortContext.signal,
                  requestAbortSignal: abortContext.signal,
                  transactionBoundaryOwner: owner,
                },
                () => this.runTransactionCallback(() => raceWithAbort(fn, abortContext.signal)),
              ),
            );
          } finally {
            await this.closeTransactionBoundaryOwner(owner);
          }
          attemptBoundary.assertCommittable();
          this.throwIfRequestAborted(abortContext.signal);
          return value;
        }, options),
      ).catch((error: unknown) => {
        if (resultBoundary) {
          return resultBoundary.recover(error);
        }
        throw error;
      });

      if (transactionBoundaryOwner.rollbackOnly) {
        return result;
      }

      if (!transactionBoundaryOwner.requireAfterCommit && afterCommitCallbacks.length === 0) {
        this.throwIfRequestAborted(abortContext.signal);
      }
      active.active.committed = true;
      abortContext.cleanup();
      await this.drainAfterCommit(afterCommitCallbacks);

      return result;
    } finally {
      afterCommitCallbacks.length = 0;
      transactionBoundaryOwner.closed = true;
      abortContext.cleanup();
      this.untrackActiveRequestTransaction(active);
    }
  }

  private async executeRequestRootTransaction<T>(
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    signal?: AbortSignal,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    const transactionRunner = this.resolveTransactionRunner();

    if (!transactionRunner) {
      return this.executeRequestFallback(fn, signal);
    }

    return this.executeRequestTransaction(transactionRunner, fn, options, signal, boundary);
  }

  private async executeInheritedRequestTransaction<T>(
    current: TransactionContext<TDatabase, TTransactionDatabase>,
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    signal?: AbortSignal,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    const inheritedRequestAbortSignal = current.inheritedRequestAbortSignal ?? current.requestAbortSignal;

    if (!inheritedRequestAbortSignal) {
      return this.executeRequestRootTransaction(fn, options, signal, boundary);
    }

    const abortSignalView = createRequestAbortSignalView(inheritedRequestAbortSignal, signal);

    try {
      this.throwIfRequestAborted(abortSignalView.signal);
      return await this.executeRequestRootTransaction(fn, options, abortSignalView.signal, boundary);
    } finally {
      abortSignalView.cleanup();
    }
  }

  private async executeNestedManualTransaction<T>(
    owner: TransactionBoundaryOwner,
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    this.assertTransactionsAvailable();

    if (options !== undefined) {
      throw new Error(NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR);
    }

    if (boundary?.requireAfterCommit) {
      owner.requireAfterCommit = true;
    }

    const callback = Promise.resolve().then(() =>
      this.runTransactionCallback(async () => evaluateResult(owner, await fn(), boundary?.shouldRollback)),
    );
    const removeSettlement = () => {
      owner.callbackSettlements.delete(settlement);
    };
    const settlement = callback.then(removeSettlement, removeSettlement);
    owner.callbackSettlements.add(settlement);

    return callback;
  }

  private async executeNestedRequestTransaction<T>(
    current: TransactionContext<TDatabase, TTransactionDatabase>,
    fn: () => Promise<T>,
    options: TTransactionOptions | undefined,
    signal?: AbortSignal,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    if (options !== undefined) {
      throw new Error(NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR);
    }

    if (boundary?.requireAfterCommit) {
      current.transactionBoundaryOwner.requireAfterCommit = true;
    }

    const fallbackTransactionOwner = current.fallbackTransactionOwner;

    if (fallbackTransactionOwner?.closed) {
      if (current.requestAbortSignal) {
        const abortSignalView = createRequestAbortSignalView(current.requestAbortSignal, signal);

        try {
          return await this.executeRequestFallback(fn, abortSignalView.signal);
        } finally {
          abortSignalView.cleanup();
        }
      }

      return this.executeRequestFallback(fn, signal);
    }

    const runCallback = () => {
      const transactionBoundaryOwner = current.transactionBoundaryOwner;
      const callback = this.runTransactionCallback(async () =>
        evaluateResult(transactionBoundaryOwner, await fn(), boundary?.shouldRollback),
      );
      const removeSettlement = () => {
        transactionBoundaryOwner.callbackSettlements.delete(settlement);
      };
      const settlement = callback.then(removeSettlement, removeSettlement);
      transactionBoundaryOwner.callbackSettlements.add(settlement);

      return callback;
    };

    if (current.requestAbortSignal) {
      const abortSignalView = createRequestAbortSignalView(current.requestAbortSignal, signal);

      try {
        const result = await this.transactions.run(
          {
            database: current.database,
            deferredRequestTransactionSettlements: current.deferredRequestTransactionSettlements,
            fallbackTransactionOwner: current.fallbackTransactionOwner,
            inheritedRequestAbortSignal: current.inheritedRequestAbortSignal,
            requestAbortSignal: abortSignalView.signal,
            transactionBoundaryOwner: current.transactionBoundaryOwner,
          },
          () => raceWithAbort(runCallback, abortSignalView.signal),
        );

        this.throwIfRequestAborted(abortSignalView.signal);

        return result;
      } finally {
        abortSignalView.cleanup();
      }
    }

    this.assertRequestTransactionsAvailable();

    const abortContext = createRequestAbortContext(signal);
    const active = this.trackActiveRequestTransaction(abortContext.controller);
    let ownerDefersSettlement = false;

    if (fallbackTransactionOwner) {
      fallbackTransactionOwner.requestTransactionSettlements.add(active);
      ownerDefersSettlement = true;
    } else if (current.deferredRequestTransactionSettlements) {
      current.deferredRequestTransactionSettlements.add(active);
      ownerDefersSettlement = true;
    }

    try {
      const result = await this.transactions.run(
        {
          database: current.database,
          fallbackTransactionOwner,
          inheritedRequestAbortSignal: current.inheritedRequestAbortSignal,
          requestAbortSignal: abortContext.signal,
          transactionBoundaryOwner: current.transactionBoundaryOwner,
        },
        () => raceWithAbort(runCallback, abortContext.signal),
      );

      this.throwIfRequestAborted(abortContext.signal);

      return result;
    } finally {
      abortContext.cleanup();

      if (ownerDefersSettlement) {
        this.markRequestTransactionInactiveForStatus(active);
      } else {
        this.untrackActiveRequestTransaction(active);
      }
    }
  }

  private async executeRequestFallback<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.assertRequestTransactionsAvailable();

    const abortContext = createRequestAbortContext(signal);

    if (abortContext.signal.aborted) {
      const abortError = createAbortError(abortContext.signal.reason);
      abortContext.cleanup();
      throw abortError;
    }

    const active = this.trackActiveRequestTransaction(abortContext.controller);
    const fallbackTransactionOwner: TransactionBoundaryOwner = {
      closed: false,
      requireAfterCommit: false,
      callbackSettlements: new Set(),
      requestTransactionSettlements: new Set(),
    };

    try {
      const result = await raceWithAbort(() => {
        const callback = new Promise<T>((resolve) =>
          resolve(
            this.transactions.run(
              {
                database: this.database,
                fallbackTransactionOwner,
                inheritedRequestAbortSignal: signal ?? abortContext.signal,
                requestAbortSignal: abortContext.signal,
                transactionBoundaryOwner: fallbackTransactionOwner,
              },
              fn,
            ),
          ),
        );

        return callback.finally(async () => {
          await this.closeTransactionBoundaryOwner(fallbackTransactionOwner);

          for (const handle of fallbackTransactionOwner.requestTransactionSettlements) {
            this.untrackActiveRequestTransaction(handle);
          }

          this.untrackActiveRequestTransaction(active);
        });
      }, abortContext.signal);

      this.throwIfRequestAborted(abortContext.signal);

      return result;
    } finally {
      abortContext.cleanup();
    }
  }

  private async runTransactionCallback<T>(fn: () => Promise<T>): Promise<T> {
    const scope = { closed: false };

    try {
      return await this.callbackScopes.run(scope, fn);
    } finally {
      scope.closed = true;
    }
  }

  private async closeTransactionBoundaryOwner(owner: TransactionBoundaryOwner): Promise<void> {
    while (owner.callbackSettlements.size > 0) {
      await Promise.all(owner.callbackSettlements);
    }

    owner.closed = true;
  }

  private async drainAfterCommit(callbacks: readonly AfterCommitCallback[]): Promise<void> {
    await this.callbackScopes.exit(() =>
      this.transactions.exit(async () => {
        const results = await settleAfterCommitCallbacks(callbacks);

        if (results.some((result) => result.status === 'rejected')) {
          throw new AfterCommitError(results);
        }
      }),
    );
  }

  private assertRequestTransactionsAvailable(): void {
    if (this.lifecycleState !== 'ready') {
      throw new Error(REQUEST_TRANSACTION_UNAVAILABLE_ERROR);
    }
  }

  private assertTransactionsAvailable(): void {
    if (this.lifecycleState !== 'ready') {
      throw new Error(TRANSACTION_UNAVAILABLE_ERROR);
    }
  }

  private throwIfRequestAborted(signal: AbortSignal): void {
    if (signal.aborted) {
      throw createAbortError(signal.reason);
    }
  }

  private trackActiveRequestTransaction(controller: AbortController): ActiveRequestTransactionHandle {
    const handle = trackActiveRequestTransaction(this.activeRequestTransactions, controller);
    this.activeRequestTransactionStatusCount += 1;

    return { ...handle, statusActive: true };
  }

  private untrackActiveRequestTransaction(handle: ActiveRequestTransactionHandle): void {
    this.markRequestTransactionInactiveForStatus(handle);
    untrackActiveRequestTransaction(this.activeRequestTransactions, handle);
  }

  private markRequestTransactionInactiveForStatus(handle: ActiveRequestTransactionHandle): void {
    if (handle.statusActive) {
      this.activeRequestTransactionStatusCount -= 1;
      handle.statusActive = false;
    }
  }

  private trackActiveTransactionScope(): ActiveTransactionScopeHandle {
    let settle!: () => void;
    const active: ActiveTransactionScope = {
      settled: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };

    this.activeTransactionScopes.add(active);

    return {
      settle: () => {
        this.activeTransactionScopes.delete(active);
        settle();
      },
    };
  }

  private trackAvailableTransactionScope(): ActiveTransactionScopeHandle {
    this.assertTransactionsAvailable();

    return this.trackActiveTransactionScope();
  }

  private resolveTransactionRunner(): DrizzleTransactionRunner<TTransactionDatabase, TTransactionOptions> | undefined {
    if (typeof this.database.transaction !== 'function') {
      if (this.databaseOptions.strictTransactions) {
        throw new Error(TRANSACTION_NOT_SUPPORTED_ERROR);
      }

      return undefined;
    }

    return this.database.transaction.bind(this.database) as DrizzleTransactionRunner<
      TTransactionDatabase,
      TTransactionOptions
    >;
  }
}

/**
 * Injection-facing Drizzle facade type with Fluo wrapper methods and members shared by both database handles.
 *
 * @remarks
 * `DrizzleModule` resolves `DrizzleDatabase` to a proxy that forwards non-wrapper members to `current()`. Direct calls
 * must be supported by both the root and transaction handles. For root-only operations, inject `DRIZZLE_DATABASE`
 * and call them outside the ambient boundary; the raw handle does not participate in that boundary.
 *
 * @typeParam TDatabase Root Drizzle database handle registered in the module.
 * @typeParam TTransactionDatabase Transaction-scoped handle inferred from the native callback by default.
 * @typeParam TTransactionOptions Native runner options inferred from the registered handle by default.
 */
export type DrizzleDatabaseFacade<
  TDatabase extends object & DrizzleDatabaseLike<TTransactionDatabase, TTransactionOptions>,
  TTransactionDatabase = DefaultTransactionDatabase<TDatabase>,
  TTransactionOptions = DefaultTransactionOptions<TDatabase>,
> = DrizzleDatabase<TDatabase, TTransactionDatabase, TTransactionOptions> &
  Omit<TDatabase | TTransactionDatabase, keyof DrizzleDatabase<TDatabase, TTransactionDatabase, TTransactionOptions>>;
