import type { TransactionRollbackObserver } from './result-rollback.js';
import type { MaybePromise } from '@fluojs/core';
import type { AfterCommitCallback, TransactionBoundaryOptions } from './after-commit.js';

type PrismaTransactionCallback<TTransactionClient, TResult> = (client: TTransactionClient) => Promise<TResult>;

/**
 * Infers the transaction-scoped Prisma client type exposed inside `$transaction(...)` callbacks.
 *
 * @typeParam TClient Root Prisma client shape registered with Fluo.
 */
export type InferPrismaTransactionClient<TClient> = TClient extends {
  $transaction?: <T>(
    callback: PrismaTransactionCallback<infer TTransactionClient, T>,
    options?: infer _TTransactionOptions,
  ) => Promise<T>;
}
  ? TTransactionClient
  : TClient;

/**
 * Infers the optional Prisma transaction options object accepted by the registered client.
 *
 * @typeParam TClient Root Prisma client shape registered with Fluo.
 */
export type InferPrismaTransactionOptions<TClient> = TClient extends {
  $transaction?: <T>(
    callback: PrismaTransactionCallback<infer _TTransactionClient, T>,
    options?: infer TTransactionOptions,
  ) => Promise<T>;
}
  ? TTransactionOptions
  : unknown;

/**
 * Alias for the transaction-scoped Prisma client type derived from a root client.
 *
 * @typeParam TClient Root Prisma client shape registered with Fluo.
 */
export type PrismaTransactionClient<TClient> = InferPrismaTransactionClient<TClient>;

/**
 * Minimal Prisma client seam required by the Fluo runtime wrapper.
 *
 * @typeParam TTransactionClient Client shape passed into interactive transaction callbacks.
 * @typeParam TTransactionOptions Options shape forwarded to `$transaction(...)`.
 */
export interface PrismaClientLike<TTransactionClient = unknown, TTransactionOptions = unknown> {
  $connect?(): MaybePromise<void>;
  $disconnect?(): MaybePromise<void>;
  $transaction?<T>(
    callback: PrismaTransactionCallback<TTransactionClient, T>,
    options?: TTransactionOptions,
  ): Promise<T>;
}

/**
 * Configures how `PrismaModule` wires a Prisma client into the Fluo lifecycle.
 *
 * @typeParam TClient Root Prisma client shape registered in the module.
 * @typeParam TTransactionClient Transaction-scoped client resolved by `current()` inside transaction boundaries.
 * @typeParam TTransactionOptions Options forwarded to Prisma interactive transactions.
 */
export interface PrismaModuleOptions<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient = InferPrismaTransactionClient<TClient>,
  TTransactionOptions = InferPrismaTransactionOptions<TClient>,
> {
  /** Whether the default unnamed Prisma registration should be visible globally. Defaults to `false`. */
  global?: boolean;
  /** Optional registration name used to isolate Prisma tokens inside one application container. */
  name?: string;
  /** Root Prisma client shared outside ambient transaction scopes. */
  client: TClient;
  /**
   * Throws when transaction helpers are used against a client that does not implement `$transaction(...)`.
   *
   * @remarks
   * Leave this disabled when you want `transaction()` / `requestTransaction()` to fall back to direct execution.
   */
  strictTransactions?: boolean;
  /** Public native observation capability required for opt-in Result rollback; never forwarded as native options. */
  rollbackObserver?: TransactionRollbackObserver;
}

/**
 * Public transaction-aware Prisma contract exposed through dependency injection.
 *
 * @typeParam TClient Root Prisma client shape registered in the module.
 * @typeParam TTransactionClient Transaction-scoped client resolved inside transaction callbacks.
 * @typeParam TTransactionOptions Options forwarded to Prisma interactive transactions.
 */
export interface PrismaHandleProvider<
  TClient extends PrismaClientLike<TTransactionClient, TTransactionOptions>,
  TTransactionClient = InferPrismaTransactionClient<TClient>,
  TTransactionOptions = InferPrismaTransactionOptions<TClient>,
> {
  /**
   * Registers a callback on the active native transaction owner.
   *
   * @param callback Hook awaited after the outer native commit, in registration order.
   */
  afterCommit(callback: AfterCommitCallback): void;
  /** Returns the ambient transaction client when present, or the root Prisma client otherwise. */
  current(): TClient | TTransactionClient;
  /**
   * Opens an abort-aware request transaction boundary around `fn`.
   *
   * @param fn Callback executed within the request transaction scope.
   * @param signal Optional abort signal linked to the request lifecycle.
   * @param options Optional Prisma transaction options forwarded to `$transaction(...)`.
   * @param boundary Optional Fluo capability requirement and typed Result rollback predicate.
   * @returns The callback result after the request transaction finishes or the direct-execution fallback completes.
   */
  requestTransaction<T>(
    fn: () => Promise<T>,
    signal?: AbortSignal,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T>;
  /**
   * Opens an interactive transaction boundary around `fn`.
   *
   * @param fn Callback executed within the transaction scope.
   * @param options Optional Prisma transaction options forwarded to `$transaction(...)`.
   * @param boundary Optional Fluo capability requirement and typed Result rollback predicate.
   * @returns The callback result after the transaction finishes or the direct-execution fallback completes.
   */
  transaction<T>(
    fn: () => Promise<T>,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T>;
}
