import type { TransactionRollbackObserver } from './result-rollback.js';
import type { MaybePromise } from '@fluojs/core';
import type { PersistencePlatformStatusSnapshot } from '@fluojs/runtime';
import type { AfterCommitCallback, TransactionBoundaryOptions } from './after-commit.js';
import type { DefaultTransactionDatabase, DefaultTransactionOptions } from './transaction-types.js';

type DrizzleTransactionCallback<TTransactionDatabase, TResult> = (database: TTransactionDatabase) => Promise<TResult>;

type DrizzleTransactionRunner<TTransactionDatabase, TTransactionOptions> = <T>(
  callback: DrizzleTransactionCallback<TTransactionDatabase, T>,
  options?: TTransactionOptions,
) => Promise<T>;

/**
 * Minimal Drizzle seam that exposes the optional transaction callback boundary used by the Fluo wrapper.
 *
 * @typeParam TTransactionDatabase Transaction handle shape passed into `database.transaction(...)` callbacks.
 * @typeParam TTransactionOptions Options forwarded to the underlying Drizzle transaction runner.
 */
export interface DrizzleDatabaseLike<TTransactionDatabase = unknown, TTransactionOptions = unknown> {
  transaction?: DrizzleTransactionRunner<TTransactionDatabase, TTransactionOptions>;
}

/**
 * Module options for registering a Drizzle handle and optional shutdown disposal hook.
 *
 * @typeParam TDatabase Root Drizzle database handle registered in the module.
 * @typeParam TTransactionDatabase Transaction-scoped handle inferred from the native callback by default.
 * @typeParam TTransactionOptions Native runner options inferred from the registered handle by default.
 */
export interface DrizzleModuleOptions<
  TDatabase extends object & DrizzleDatabaseLike<TTransactionDatabase, TTransactionOptions>,
  TTransactionDatabase = DefaultTransactionDatabase<TDatabase>,
  TTransactionOptions = DefaultTransactionOptions<TDatabase>,
> {
  /** Root Drizzle database handle shared outside ambient transaction scopes. */
  database: TDatabase;
  /** Optional shutdown hook used to close pools or driver resources during application shutdown. */
  dispose?: (database: TDatabase) => MaybePromise<void>;
  /** Whether Drizzle providers should be visible globally. Defaults to `false`. */
  global?: boolean;
  /**
   * Optional identity for an additional Drizzle registration.
   *
   * @remarks
   * Named registrations are non-global. Consumers must import a module that exports the matching token;
   * names do not create isolated runtime containers.
   */
  name?: string;
  /**
   * Throws when transaction helpers are used against a database that does not expose `transaction(...)`.
   *
   * @remarks
   * Leave this disabled when transaction helpers should fall back to direct execution.
   */
  strictTransactions?: boolean;
  /** Public native observation capability required for opt-in Result rollback; never forwarded as native options. */
  rollbackObserver?: TransactionRollbackObserver;
}

/**
 * Public Drizzle wrapper contract exposed through dependency injection.
 *
 * @typeParam TDatabase Root Drizzle database handle registered in the module.
 * @typeParam TTransactionDatabase Transaction-scoped handle inferred from the native callback by default.
 * @typeParam TTransactionOptions Native runner options inferred from the registered handle by default.
 */
export interface DrizzleHandleProvider<
  TDatabase extends object & DrizzleDatabaseLike<TTransactionDatabase, TTransactionOptions>,
  TTransactionDatabase = DefaultTransactionDatabase<TDatabase>,
  TTransactionOptions = DefaultTransactionOptions<TDatabase>,
> {
  /**
   * Registers work synchronously on the active native owner for execution after commit.
   *
   * @param callback Work attempted sequentially after the outer native transaction resolves.
   * @throws {AfterCommitCapabilityError} Outside an open native callback or in fail-open fallback.
   */
  afterCommit(callback: AfterCommitCallback): void;
  /** Produces the platform diagnostics snapshot for health and readiness integrations. */
  createPlatformStatusSnapshot(): PersistencePlatformStatusSnapshot;
  /** Returns the ambient transaction database when present, or the root Drizzle handle otherwise. */
  current(): TDatabase | TTransactionDatabase;
  /**
   * Opens an abort-aware request transaction boundary around `fn`.
   *
   * @param fn Callback executed within the request transaction scope.
   * @param signal Optional abort signal linked to the request lifecycle.
   * @param options Optional transaction options forwarded to `database.transaction(...)`.
   * @param boundary Optional Fluo capability requirements checked before user work.
   * @returns The callback result after the request transaction finishes or the direct-execution fallback completes.
   */
  requestTransaction<T>(
    fn: () => Promise<T>,
    signal?: AbortSignal,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T>;
  /**
   * Opens a Drizzle transaction boundary around `fn`.
   *
   * @param fn Callback executed within the transaction scope.
   * @param options Optional transaction options forwarded to `database.transaction(...)`.
   * @param boundary Optional Fluo capability requirements checked before user work.
   * @returns The callback result after the transaction finishes or the direct-execution fallback completes.
   */
  transaction<T>(
    fn: () => Promise<T>,
    options?: TTransactionOptions,
    boundary?: TransactionBoundaryOptions<T>,
  ): Promise<T>;
}
