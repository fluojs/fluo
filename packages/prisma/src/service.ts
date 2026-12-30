import { observeRollback, type TransactionRollbackObserver } from './result-rollback.js';
import { settleAfterCommitCallbacks } from '@fluojs/persistence/internal';
import { Inject } from '@fluojs/core';
import { FrameworkService } from '@fluojs/core/internal';
import {
  type AfterCommitCallback,
  AfterCommitCapabilityError,
  AfterCommitError,
  type TransactionBoundaryOptions,
} from './after-commit.js';
import {
  type ActiveRequestTransaction,
  type ActiveRequestTransactionHandle,
  createAbortError,
  createRequestAbortContext,
  type OnApplicationShutdown,
  type OnModuleInit,
  raceWithAbort,
  trackActiveRequestTransaction,
  untrackActiveRequestTransaction,
} from './integration.js';

import { markPrismaServiceHandle } from './prisma-service-brand.js';
import {
  evaluateResult,
  ResultBoundary,
  type RollbackOwner,
  TransactionRollbackCapabilityError,
} from './result-rollback.js';
import { createPrismaPlatformStatusSnapshot } from './status.js';
import { PRISMA_CLIENT, PRISMA_OPTIONS } from './tokens.js';
import type {
  InferPrismaTransactionClient,
  InferPrismaTransactionOptions,
  PrismaClientLike,
  PrismaHandleProvider,
} from './types.js';

const NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR =
  'Nested Prisma transaction options are not supported because the active transaction context is reused.';
const REQUEST_TRANSACTION_UNAVAILABLE_ERROR = 'Prisma request transactions are not available during shutdown.';
const TRANSACTION_BOUNDARY_UNAVAILABLE_ERROR = 'Prisma transaction boundaries are not available during shutdown.';
const TRANSACTION_CONTEXT_UNAVAILABLE_ERROR =
  'Prisma transaction context requires AsyncLocalStorage support from the host runtime.';

// Wrapper-internal transaction option state is symbol-keyed so string-named Prisma client delegates
// (for example a `serviceOptions` model delegate) are never shadowed by private wrapper state.
const PRISMA_SERVICE_OPTIONS = Symbol('fluo.prisma.service-options');

interface PrismaServiceOptions {
  strictTransactions: boolean;
  rollbackObserver?: TransactionRollbackObserver;
}

type ActiveTransactionBoundary = {
  settled: Promise<void>;
};

type ActiveTransactionBoundaryHandle = {
  active: ActiveTransactionBoundary;
  settle(): void;
};

type TransactionAbortSignalSupport = 'unknown' | 'supported' | 'unsupported';

type TransactionContext<TTransactionClient> = {
  client: TTransactionClient;
  owner: RollbackOwner & { closed: boolean; hooks: AfterCommitCallback[] };
  deferredRequestTransactionHandles?: Set<ActiveRequestTransactionHandle>;
  requestAbortSignal?: AbortSignal;
};

interface TransactionContextStore<TTransactionClient> {
  readonly kind: 'als' | 'unavailable';
  getStore(): TransactionContext<TTransactionClient> | undefined;
  run<T>(context: TransactionContext<TTransactionClient> | undefined, callback: () => T): T;
}

type AsyncContextStore<TContext> = {
  getStore(): TContext | undefined;
  run<T>(context: TContext | undefined, callback: () => T): T;
};

type AsyncLocalStorageConstructor = new <TContext>() => AsyncContextStore<TContext>;

type NodeAsyncHooksModule = {
  AsyncLocalStorage?: AsyncLocalStorageConstructor;
};

type AsyncLocalStorageResolutionHost = typeof globalThis & {
  AsyncLocalStorage?: AsyncLocalStorageConstructor;
  process?: {
    getBuiltinModule?(id: 'node:async_hooks'): NodeAsyncHooksModule;
  };
};

/**
 * Creates the module-owned facade that exposes native Prisma delegates through the active transaction client.
 *
 * This implementation is intentionally internal to the module registration path; applications obtain it by injecting
 * `PrismaService` after `PrismaModule.forRoot(...)` or `PrismaModule.forRootAsync(...)`.
 *
 * @param client Root Prisma client owned by the registered module.
 * @param serviceOptions Runtime transaction options consumed by the Fluo wrapper.
 * @returns A transaction-aware facade that preserves the `PrismaService` identity and native Prisma delegate binding.
 */
export function createPrismaServiceFacade<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient = InferPrismaTransactionClient<TClient>,
  TTransactionOptions = InferPrismaTransactionOptions<TClient>,
>(
  client: TClient,
  serviceOptions: PrismaServiceOptions = { strictTransactions: false },
): PrismaServiceFacade<TClient, TTransactionClient, TTransactionOptions> {
  const target = new PrismaService<TClient, TTransactionClient, TTransactionOptions>(client, serviceOptions);

  markPrismaServiceHandle(target);

  return markPrismaServiceHandle(
    new Proxy(target, {
      get(service, prop, receiver) {
        if (prop in service) {
          return Reflect.get(service, prop, receiver);
        }

        const currentClient = service.current() as Record<PropertyKey, unknown>;
        const value = Reflect.get(currentClient, prop, currentClient);

        return typeof value === 'function' ? value.bind(currentClient) : value;
      },
    }),
  ) as PrismaServiceFacade<TClient, TTransactionClient, TTransactionOptions>;
}

class AsyncLocalStorageTransactionContextStore<
  TTransactionClient,
> implements TransactionContextStore<TTransactionClient> {
  readonly kind = 'als' as const;

  private readonly storage: AsyncContextStore<TransactionContext<TTransactionClient>>;

  constructor(AsyncLocalStorage: AsyncLocalStorageConstructor) {
    this.storage = new AsyncLocalStorage<TransactionContext<TTransactionClient>>();
  }

  getStore(): TransactionContext<TTransactionClient> | undefined {
    return this.storage.getStore();
  }

  run<T>(context: TransactionContext<TTransactionClient> | undefined, callback: () => T): T {
    return this.storage.run(context, callback);
  }
}

class UnavailableTransactionContextStore<TTransactionClient> implements TransactionContextStore<TTransactionClient> {
  readonly kind = 'unavailable' as const;

  getStore(): TransactionContext<TTransactionClient> | undefined {
    return undefined;
  }

  run<T>(_context: TransactionContext<TTransactionClient> | undefined, _callback: () => T): T {
    throw new Error(TRANSACTION_CONTEXT_UNAVAILABLE_ERROR);
  }
}

function resolveAsyncLocalStorageConstructor(
  host: AsyncLocalStorageResolutionHost = globalThis,
): AsyncLocalStorageConstructor | undefined {
  if (typeof host.AsyncLocalStorage === 'function') {
    return host.AsyncLocalStorage;
  }

  try {
    return host.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
  } catch {
    return undefined;
  }
}

function createTransactionContextStore<TTransactionClient>(): TransactionContextStore<TTransactionClient> {
  const AsyncLocalStorage = resolveAsyncLocalStorageConstructor();

  if (typeof AsyncLocalStorage === 'function') {
    return new AsyncLocalStorageTransactionContextStore<TTransactionClient>(AsyncLocalStorage);
  }

  return new UnavailableTransactionContextStore<TTransactionClient>();
}

/**
 * Prisma runtime facade that owns lifecycle hooks and transaction context access.
 *
 * @typeParam TClient Root Prisma client shape registered in the module.
 * @typeParam TTransactionClient Transaction-scoped client resolved inside `$transaction(...)` callbacks.
 * @typeParam TTransactionOptions Options forwarded to Prisma interactive transactions.
 */
@FrameworkService({ id: '@fluojs/prisma/PrismaService', version: 1 })
@Inject(PRISMA_CLIENT, PRISMA_OPTIONS)
export class PrismaService<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient = InferPrismaTransactionClient<TClient>,
  TTransactionOptions = InferPrismaTransactionOptions<TClient>,
>
  implements
    PrismaHandleProvider<TClient, TTransactionClient, TTransactionOptions>,
    OnModuleInit,
    OnApplicationShutdown
{
  private readonly transactions = createTransactionContextStore<TTransactionClient>();
  private readonly activeRequestTransactions = new Set<ActiveRequestTransaction>();
  private readonly activeTransactionBoundaries = new Set<ActiveTransactionBoundary>();
  private connectTransition?: Promise<void>;
  private shutdownTransition?: Promise<void>;
  private transactionAbortSignalSupport: TransactionAbortSignalSupport = 'unknown';
  private lifecycleState: 'created' | 'ready' | 'shutting-down' | 'stopped' = 'created';

  private readonly [PRISMA_SERVICE_OPTIONS]: PrismaServiceOptions;

  constructor(
    private readonly client: TClient,
    serviceOptions: PrismaServiceOptions = { strictTransactions: false },
  ) {
    markPrismaServiceHandle(this);
    this[PRISMA_SERVICE_OPTIONS] = serviceOptions;
    this.installCurrentClientFacade();
  }

  private installCurrentClientFacade(): void {
    for (const prop of Reflect.ownKeys(this.client as object)) {
      if (prop in this) {
        continue;
      }

      Object.defineProperty(this, prop, {
        configurable: true,
        get: () => {
          const current = this.current() as object;
          const value = Reflect.get(current, prop);

          return typeof value === 'function' ? value.bind(current) : value;
        },
      });
    }
  }

  /**
   * Returns the active Prisma handle for the current async context.
   *
   * @example
   * ```ts
   * const user = await prisma.current().user.findUnique({ where: { id } });
   * ```
   *
   * @returns The request/transaction-scoped client when a transaction is active; otherwise the root client.
   */
  current(): TClient | TTransactionClient {
    return this.activeContext()?.client ?? this.client;
  }

  /**
   * Registers work to invoke after the active outer native transaction commits.
   *
   * @param callback Synchronous or asynchronous hook, awaited in FIFO order outside the ended transaction context.
   * @throws {AfterCommitCapabilityError} When the client has no native commit boundary.
   * @throws {Error} When called outside an active transaction callback or from an ended scope.
   */
  afterCommit(callback: AfterCommitCallback): void {
    this.assertAfterCommitCapability();
    const context = this.activeContext();
    if (!context) {
      throw new Error('afterCommit registration requires an active transaction callback.');
    }
    context.owner.hooks.push(callback);
  }

  private activeContext(): TransactionContext<TTransactionClient> | undefined {
    const context = this.transactions.getStore();
    return context?.owner.closed ? undefined : context;
  }

  private assertAfterCommitCapability(): void {
    if (typeof this.client.$transaction !== 'function' || this.transactions.kind === 'unavailable') {
      throw new AfterCommitCapabilityError();
    }
  }

  private assertResultRollbackCapability(): void {
    if (
      typeof this.client.$transaction !== 'function' ||
      this.transactions.kind === 'unavailable' ||
      !this[PRISMA_SERVICE_OPTIONS].rollbackObserver
    ) {
      throw new TransactionRollbackCapabilityError();
    }
  }

  private async drainAfterCommit(owner: TransactionContext<TTransactionClient>['owner']): Promise<void> {
    const hooks = owner.hooks.splice(0);
    await this.transactions.run(undefined, async () => {
      const results = await settleAfterCommitCallbacks(hooks);
      if (results.some((result) => result.status === 'rejected')) {
        throw new AfterCommitError(results);
      }
    });
  }

  private async runWithTransactionClient<T>(
    fn: () => Promise<T>,
    run: (callback: (transactionClient: TTransactionClient) => Promise<T>, options?: TTransactionOptions) => Promise<T>,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    if (boundary?.shouldRollback) {
      this.assertResultRollbackCapability();
    }
    if (boundary?.requireAfterCommit) {
      this.assertAfterCommitCapability();
    }
    const current = this.activeContext();
    if (current) {
      if (options !== undefined) {
        throw new Error(NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR);
      }

      return evaluateResult(current.owner, await fn(), boundary?.shouldRollback);
    }

    this.assertTransactionBoundariesAvailable();

    const activeTransaction = this.trackActiveTransactionBoundary();

    try {
      if (typeof this.client.$transaction !== 'function') {
        if (this[PRISMA_SERVICE_OPTIONS].strictTransactions) {
          throw new Error('Transaction not supported: Prisma client does not implement $transaction.');
        }

        return await fn();
      }

      this.assertTransactionContextAvailable();

      const deferredRequestTransactionHandles = new Set<ActiveRequestTransactionHandle>();
      let owner: TransactionContext<TTransactionClient>['owner'] | undefined;
      let policy: ResultBoundary<T> | undefined;

      try {
        const result = await observeRollback(this[PRISMA_SERVICE_OPTIONS].rollbackObserver, () =>
          run((transactionClient) => {
            if (owner) owner.hooks.length = 0;
            const attempt: TransactionContext<TTransactionClient>['owner'] = { closed: false, hooks: [] };
            attempt.observation = this[PRISMA_SERVICE_OPTIONS].rollbackObserver?.beginAttempt(transactionClient);
            const attemptPolicy = new ResultBoundary(attempt, boundary?.shouldRollback);
            owner = attempt;
            policy = attemptPolicy;
            return this.transactions.run(
              { client: transactionClient, deferredRequestTransactionHandles, owner: attempt },
              async () => {
                try {
                  const value = attemptPolicy.evaluate(await fn());
                  attemptPolicy.assertCommittable();
                  return value;
                } finally {
                  attempt.closed = true;
                }
              },
            );
          }, options),
        );
        if (owner) await this.drainAfterCommit(owner);
        return result;
      } catch (error) {
        if (policy) return await policy.recover(error);
        throw error;
      } finally {
        if (owner) {
          owner.closed = true;
          owner.hooks.length = 0;
        }
        for (const handle of deferredRequestTransactionHandles) {
          this.untrackActiveRequestTransaction(handle);
        }
      }
    } finally {
      this.untrackActiveTransactionBoundary(activeTransaction);
    }
  }

  async onModuleInit(): Promise<void> {
    if (this.lifecycleState !== 'created') {
      return;
    }

    if (!this.connectTransition && typeof this.client.$connect === 'function') {
      // Publish the transition before native code can reenter a lifecycle hook.
      this.connectTransition = Promise.resolve().then(() => this.client.$connect?.());
    }

    const connectTransition = this.connectTransition;
    if (connectTransition) {
      try {
        await connectTransition;
      } catch (error) {
        if (this.connectTransition === connectTransition) {
          this.connectTransition = undefined;
        }
        throw error;
      }
    }

    if (this.lifecycleState === 'created') {
      this.lifecycleState = 'ready';
    }
  }

  onApplicationShutdown(): Promise<void> {
    if (this.lifecycleState === 'stopped') {
      return Promise.resolve();
    }

    if (this.shutdownTransition) {
      return this.shutdownTransition;
    }

    const shutdownTransition = this.completeApplicationShutdown();
    this.shutdownTransition = shutdownTransition;
    void shutdownTransition.then(undefined, () => {
      if (this.shutdownTransition === shutdownTransition) {
        this.shutdownTransition = undefined;
      }
    });

    return shutdownTransition;
  }

  private async completeApplicationShutdown(): Promise<void> {
    this.lifecycleState = 'shutting-down';

    for (const transaction of this.activeRequestTransactions) {
      transaction.abort(new Error('Application shutdown interrupted an open request transaction.'));
    }

    await Promise.allSettled(Array.from(this.activeRequestTransactions, (transaction) => transaction.settled));
    await Promise.allSettled(Array.from(this.activeTransactionBoundaries, (transaction) => transaction.settled));

    if (this.connectTransition) {
      await Promise.allSettled([this.connectTransition]);
    }

    if (typeof this.client.$disconnect === 'function') {
      await this.client.$disconnect();
    }

    this.lifecycleState = 'stopped';
  }

  /**
   * Creates a shared platform-status snapshot for runtime/CLI/Studio health surfaces.
   *
   * @returns Platform snapshot data reflecting lifecycle state and transaction capability diagnostics.
   */
  createPlatformStatusSnapshot() {
    return createPrismaPlatformStatusSnapshot({
      activeTransactionBoundaries: this.activeTransactionBoundaries.size,
      activeRequestTransactions: this.activeRequestTransactions.size,
      lifecycleState: this.lifecycleState,
      strictTransactions: this[PRISMA_SERVICE_OPTIONS].strictTransactions,
      supportsConnect: typeof this.client.$connect === 'function',
      supportsDisconnect: typeof this.client.$disconnect === 'function',
      supportsTransaction: typeof this.client.$transaction === 'function',
      transactionAbortSignalSupport: this.transactionAbortSignalSupport,
      transactionContext: this.transactions.kind,
    });
  }

  /**
   * Opens a Prisma interactive transaction boundary and executes the callback in that context.
   *
   * @example
   * ```ts
   * await prisma.transaction(async () => {
   *   await prisma.current().user.create({ data });
   * });
   * ```
   *
   * @param fn Callback executed inside the transaction flow where `current()` resolves from ALS to the active transaction client,
   * or reuses the already-active context / direct-execution path when no new boundary is opened.
   * @param options Optional Prisma transaction options forwarded to `$transaction`.
   * @param boundary Optional native capability requirement and explicit Result rollback predicate.
   * @returns The callback result, after commit when a new interactive transaction is opened, or from direct execution when
   * nested context reuse or non-strict `$transaction` fallback applies. An opted-in root failure returns unchanged after rollback.
   * @throws {TransactionRollbackOnlyError} When a nested policy rejected a value but the root did not return an opted-in failure.
   * @throws {TransactionRollbackCapabilityError} When an opted-in policy has no native rollback boundary.
   * @throws {Error} When nested transaction options are provided while already inside an active transaction.
   * @throws {Error} When strict transaction mode is enabled and the Prisma client does not implement `$transaction`.
   */
  async transaction<T>(
    fn: () => Promise<T>,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    return this.runWithTransactionClient(
      fn,
      (callback, transactionOptions) => this.client.$transaction!(callback, transactionOptions),
      options,
      boundary,
    );
  }

  /**
   * Opens an abort-aware request transaction boundary. When the registered client has no native `$transaction`
   * runner, cancellation rejects the caller immediately while the request stays tracked until the real callback
   * settles, so shutdown drains the actual callback work before `$disconnect()`.
   *
   * @example
   * ```ts
   * await prisma.requestTransaction(async () => next.handle(), request.signal);
   * ```
   *
   * @param fn Callback executed inside the request-scoped transaction flow where `current()` resolves from ALS to the active
   * transaction client, or reuses the already-active context / direct-execution path when no new boundary is opened.
   * @param signal Optional abort signal propagated to request transaction handling.
   * @param options Optional Prisma transaction options forwarded to `$transaction`.
   * @param boundary Optional native capability requirement and explicit Result rollback predicate.
   * @returns The callback result, after commit when a new interactive transaction is opened, or from direct execution when
   * nested context reuse or non-strict `$transaction` fallback applies. An opted-in root failure returns unchanged after rollback.
   * @throws {TransactionRollbackOnlyError} When a nested policy rejected a value but the root did not return an opted-in failure.
   * @throws {TransactionRollbackCapabilityError} When an opted-in policy has no native rollback boundary.
   * @throws {Error} When nested transaction options are provided while already inside an active transaction.
   * @throws {Error} When strict transaction mode is enabled and the Prisma client does not implement `$transaction`.
   * @throws {Error} Propagates an abort-related error when `signal` aborts before the transaction callback settles; concrete
   * error type/message depends on the runtime abort implementation.
   */
  async requestTransaction<T>(
    fn: () => Promise<T>,
    signal?: AbortSignal,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T> {
    if (boundary?.shouldRollback) {
      this.assertResultRollbackCapability();
    }
    if (boundary?.requireAfterCommit) {
      this.assertAfterCommitCapability();
    }
    const current = this.activeContext();

    if (current) {
      if (options !== undefined) {
        throw new Error(NESTED_TRANSACTION_OPTIONS_NOT_SUPPORTED_ERROR);
      }

      return this.runNestedRequestTransaction(
        current,
        async () => evaluateResult(current.owner, await fn(), boundary?.shouldRollback),
        signal,
      );
    }

    this.assertRequestTransactionsAvailable();

    const abortContext = createRequestAbortContext(signal);
    const active = this.trackActiveRequestTransaction(abortContext.controller);
    const fallbackExecution = !this.hasNativeTransactionRunner();
    let callbackDrainPending = false;
    let drainCallback: () => void = () => undefined;
    const callbackDrained = new Promise<void>((resolve) => {
      drainCallback = resolve;
    });
    const settleCallbackDrain = () => {
      callbackDrainPending = false;
      drainCallback();
    };

    // The abort race rejects callers before the fallback callback settles; tracking must follow the real callback so
    // shutdown drains the actual work instead of the cancellation promise.
    const runTrackedCallback = () => {
      try {
        const started = fn();
        callbackDrainPending = true;
        void Promise.resolve(started).then(settleCallbackDrain, settleCallbackDrain);

        return started;
      } catch (error) {
        settleCallbackDrain();
        throw error;
      }
    };

    let owner: TransactionContext<TTransactionClient>['owner'] | undefined;
    let policy: ResultBoundary<T> | undefined;

    try {
      const result = await this.runWithRequestTransactionClient<T>(
        () => raceWithAbort(runTrackedCallback, abortContext.signal),
        (callback, transactionOptions) =>
          this.runRequestTransactionWithAbortSignal(callback, abortContext.signal, transactionOptions),
        options,
        abortContext.signal,
        () => {
          if (owner) owner.hooks.length = 0;
          const attempt: TransactionContext<TTransactionClient>['owner'] = { closed: false, hooks: [] };
          owner = attempt;
          policy = new ResultBoundary(attempt, boundary?.shouldRollback);
          return { owner: attempt, policy };
        },
      );

      // Opt-in hooks observe a confirmed commit, not cancellation arriving during post-commit work.
      if (!boundary?.requireAfterCommit && !boundary?.shouldRollback && !owner?.hooks.length) {
        this.throwIfRequestAborted(abortContext.signal);
      }
      if (owner) {
        await this.drainAfterCommit(owner);
      }

      return result;
    } catch (error) {
      if (policy) return await policy.recover(error);
      throw error;
    } finally {
      if (owner) {
        owner.closed = true;
        owner.hooks.length = 0;
      }
      abortContext.cleanup();

      if (fallbackExecution && callbackDrainPending) {
        void callbackDrained.then(() => this.untrackActiveRequestTransaction(active));
      } else {
        this.untrackActiveRequestTransaction(active);
      }
    }
  }

  private async runWithRequestTransactionClient<T>(
    fn: () => Promise<T>,
    run: (callback: (transactionClient: TTransactionClient) => Promise<T>, options?: TTransactionOptions) => Promise<T>,
    options: TTransactionOptions | undefined,
    signal: AbortSignal,
    createAttempt: () => { owner: TransactionContext<TTransactionClient>['owner']; policy: ResultBoundary<T> },
  ): Promise<T> {
    if (!this.hasNativeTransactionRunner()) {
      if (this[PRISMA_SERVICE_OPTIONS].strictTransactions) {
        throw new Error('Transaction not supported: Prisma client does not implement $transaction.');
      }

      return fn();
    }

    this.assertTransactionContextAvailable();

    return observeRollback(this[PRISMA_SERVICE_OPTIONS].rollbackObserver, () =>
      run((transactionClient) => {
        const { owner, policy } = createAttempt();
        owner.observation = this[PRISMA_SERVICE_OPTIONS].rollbackObserver?.beginAttempt(transactionClient);
        return this.transactions.run({ client: transactionClient, requestAbortSignal: signal, owner }, async () => {
          try {
            const value = policy.evaluate(await fn());
            policy.assertCommittable();
            return value;
          } finally {
            owner.closed = true;
          }
        });
      }, options),
    );
  }

  private async runNestedRequestTransaction<T>(
    current: TransactionContext<TTransactionClient>,
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (current.requestAbortSignal) {
      if (signal) {
        return raceWithAbort(fn, signal);
      }

      return fn();
    }

    this.assertRequestTransactionsAvailable();

    const abortContext = createRequestAbortContext(signal);
    const active = this.trackActiveRequestTransaction(abortContext.controller);
    current.deferredRequestTransactionHandles?.add(active);

    try {
      const result = await this.transactions.run({ ...current, requestAbortSignal: abortContext.signal }, () =>
        raceWithAbort(fn, abortContext.signal),
      );

      this.throwIfRequestAborted(abortContext.signal);

      return result;
    } finally {
      abortContext.cleanup();

      if (!current.deferredRequestTransactionHandles) {
        this.untrackActiveRequestTransaction(active);
      }
    }
  }

  private hasNativeTransactionRunner(): boolean {
    return typeof this.client.$transaction === 'function';
  }

  private assertRequestTransactionsAvailable(): void {
    if (this.lifecycleState === 'shutting-down' || this.lifecycleState === 'stopped') {
      throw new Error(REQUEST_TRANSACTION_UNAVAILABLE_ERROR);
    }
  }

  private assertTransactionBoundariesAvailable(): void {
    if (this.lifecycleState === 'shutting-down' || this.lifecycleState === 'stopped') {
      throw new Error(TRANSACTION_BOUNDARY_UNAVAILABLE_ERROR);
    }
  }

  private assertTransactionContextAvailable(): void {
    if (this.transactions.kind === 'unavailable') {
      throw new Error(TRANSACTION_CONTEXT_UNAVAILABLE_ERROR);
    }
  }

  private throwIfRequestAborted(signal: AbortSignal): void {
    if (signal.aborted) {
      throw createAbortError(signal.reason);
    }
  }

  private runRequestTransactionWithAbortSignal<T>(
    callback: (transactionClient: TTransactionClient) => Promise<T>,
    signal: AbortSignal,
    options?: TTransactionOptions,
  ): Promise<T> {
    if (!this.canAttemptTransactionAbortSignalOption(options)) {
      return this.client.$transaction!<T>(callback, options);
    }

    return this.runTransactionWithAbortSignalFallback(callback, signal, options);
  }

  private canAttemptTransactionAbortSignalOption(options?: TTransactionOptions): boolean {
    if (options !== undefined && (typeof options !== 'object' || options === null)) {
      return false;
    }

    if (this.transactionAbortSignalSupport === 'unsupported') {
      return false;
    }

    return true;
  }

  private async runTransactionWithAbortSignalFallback<T>(
    callback: (transactionClient: TTransactionClient) => Promise<T>,
    signal: AbortSignal,
    options?: TTransactionOptions,
  ): Promise<T> {
    let callbackInvoked = false;
    const wrappedCallback = (transactionClient: TTransactionClient) => {
      callbackInvoked = true;
      return callback(transactionClient);
    };

    try {
      const result = await this.client.$transaction!<T>(
        wrappedCallback,
        this.withTransactionAbortSignal(options, signal),
      );
      this.transactionAbortSignalSupport = 'supported';
      return result;
    } catch (error) {
      if (callbackInvoked || !this.shouldRetryWithoutAbortSignal(error)) {
        throw error;
      }

      this.transactionAbortSignalSupport = 'unsupported';
      return this.client.$transaction!<T>(callback, options);
    }
  }

  private shouldRetryWithoutAbortSignal(error: unknown): boolean {
    if (this.transactionAbortSignalSupport === 'supported') {
      return false;
    }

    const message = this.toErrorMessage(error);

    return (
      /signal/i.test(message) &&
      /(argument|field|option|unknown|invalid|unexpected|unsupported|not support)/i.test(message)
    );
  }

  private toErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return String(error);
  }

  private withTransactionAbortSignal(
    options: TTransactionOptions | undefined,
    signal: AbortSignal,
  ): TTransactionOptions {
    if (options === undefined) {
      return { signal } as TTransactionOptions;
    }

    return {
      ...(options as Record<string, unknown>),
      signal,
    } as TTransactionOptions;
  }

  private trackActiveRequestTransaction(controller: AbortController): ActiveRequestTransactionHandle {
    return trackActiveRequestTransaction(this.activeRequestTransactions, controller);
  }

  private untrackActiveRequestTransaction(handle: ActiveRequestTransactionHandle): void {
    untrackActiveRequestTransaction(this.activeRequestTransactions, handle);
  }

  private trackActiveTransactionBoundary(): ActiveTransactionBoundaryHandle {
    let settle!: () => void;
    const active: ActiveTransactionBoundary = {
      settled: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };

    this.activeTransactionBoundaries.add(active);

    return { active, settle };
  }

  private untrackActiveTransactionBoundary(handle: ActiveTransactionBoundaryHandle): void {
    this.activeTransactionBoundaries.delete(handle.active);
    handle.settle();
  }
}

/**
 * Injection-facing Prisma facade type that combines the Fluo wrapper methods with the registered Prisma client surface.
 *
 * @remarks
 * `PrismaModule` resolves `PrismaService` to a facade that forwards unknown properties to `current()`. Use this type in
 * repositories that call generated Prisma delegates directly, and use `PrismaService<TClient>` when only wrapper methods
 * (`current()`, `transaction(...)`, `requestTransaction(...)`, and status snapshots) are needed.
 *
 * @typeParam TClient Root Prisma client shape registered in the module.
 * @typeParam TTransactionClient Transaction-scoped client resolved inside `$transaction(...)` callbacks.
 * @typeParam TTransactionOptions Options forwarded to Prisma interactive transactions.
 */
export type PrismaServiceFacade<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient = InferPrismaTransactionClient<TClient>,
  TTransactionOptions = InferPrismaTransactionOptions<TClient>,
> = PrismaService<TClient, TTransactionClient, TTransactionOptions> &
  Omit<TClient, keyof PrismaService<TClient, TTransactionClient, TTransactionOptions>>;
