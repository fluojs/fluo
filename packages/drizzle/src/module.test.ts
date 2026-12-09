import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Module } from '@fluojs/core';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, vi } from 'vitest';
import type { DrizzleDatabaseFacade, DrizzleHandleProvider } from './index.js';
import {
  createDrizzlePlatformStatusSnapshot,
  DRIZZLE_DATABASE,
  DRIZZLE_DISPOSE,
  DRIZZLE_HANDLE_PROVIDER,
  DRIZZLE_OPTIONS,
  DrizzleDatabase,
  DrizzleModule,
  getDrizzleDatabaseToken,
  getDrizzleDisposeToken,
  getDrizzleHandleProviderToken,
  getDrizzleOptionsToken,
  Transaction,
} from './index.js';

function createDeferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, reject, resolve };
}

describe('@fluojs/drizzle', () => {
  it('exports raw Drizzle token providers to importing modules', async () => {
    const database = {};
    const dispose = vi.fn();

    @Inject(DRIZZLE_DATABASE, DRIZZLE_DISPOSE, DRIZZLE_OPTIONS)
    class ConsumerService {
      constructor(
        readonly rawDatabase: typeof database,
        readonly rawDispose: typeof dispose,
        readonly options: { strictTransactions: boolean },
      ) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      imports: [DrizzleModule.forRoot({ database, dispose })],
      providers: [ConsumerService],
    });

    class AppModule {}
    defineModule(AppModule, { imports: [FeatureModule] });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(ConsumerService);

      expect(consumer.rawDatabase).toBe(database);
      expect(consumer.rawDispose).toBe(dispose);
      expect(consumer.options).toEqual({ strictTransactions: false });
    } finally {
      await app.close();
    }
  });

  it('exports raw Drizzle token providers to global-module siblings', async () => {
    const database = {};
    const dispose = vi.fn();

    @Inject(DRIZZLE_DATABASE, DRIZZLE_DISPOSE, DRIZZLE_OPTIONS)
    class ConsumerService {
      constructor(
        readonly rawDatabase: typeof database,
        readonly rawDispose: typeof dispose,
        readonly options: { strictTransactions: boolean },
      ) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, { providers: [ConsumerService] });

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRoot({ database, dispose, global: true }),
        FeatureModule,
      ],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(ConsumerService);

      expect(consumer.rawDatabase).toBe(database);
      expect(consumer.rawDispose).toBe(dispose);
      expect(consumer.options).toEqual({ strictTransactions: false });
    } finally {
      await app.close();
    }
  });

  it('exposes current database handles, transaction callbacks, and optional disposal', async () => {
    const events: string[] = [];
    const transactionDatabase = {
      users: {
        async findById(id: string) {
          events.push(`tx:find:${id}`);
          return { id };
        },
        async insert(value: { email: string }) {
          events.push(`tx:insert:${value.email}`);
          return value;
        },
      },
    };
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        const result = await callback(transactionDatabase);
        events.push('transaction:end');
        return result;
      },
      users: {
        async insert(value: { email: string }) {
          events.push(`root:insert:${value.email}`);
          return value;
        },
        async findById(id: string) {
          events.push(`root:find:${id}`);
          return { id };
        },
      },
    };

    @Inject(DrizzleDatabase)
    class UserService {
      constructor(private readonly db: DrizzleDatabase<typeof database, typeof transactionDatabase>) {}

      async create(email: string) {
        return this.db.transaction(async () => {
          const current = this.db.current();

          return current.users.insert({ email });
        });
      }

      async findById(id: string) {
        const current = this.db.current();

        return current.users.findById(id);
      }
    }

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose(current) {
        events.push(`dispose:${current === database}`);
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
      providers: [UserService],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const service = await app.container.resolve(UserService);

      await expect(service.findById('user-1')).resolves.toEqual({ id: 'user-1' });
      await expect(service.create('ada@example.com')).resolves.toEqual({ email: 'ada@example.com' });

      expect(events).toEqual([
        'root:find:user-1',
        'transaction:start',
        'tx:insert:ada@example.com',
        'transaction:end',
      ]);
    } finally {
      await app.close();
    }

    expect(events).toEqual([
      'root:find:user-1',
      'transaction:start',
      'tx:insert:ada@example.com',
      'transaction:end',
      'dispose:true',
    ]);
  });

  it('rolls back open request transactions before dispose on shutdown', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionDatabase);
        } catch (error) {
          events.push('transaction:rollback');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);

    const openTransaction = drizzle.requestTransaction(
      async () => new Promise<never>(() => undefined),
    );

    await app.close();

    await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
    expect(events).toEqual([
      'transaction:start',
      'transaction:rollback',
      'transaction:end',
      'dispose',
    ]);
  });

  it('waits for delayed request transaction settlement before dispose on shutdown', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const rollbackBarrier = createDeferred();
    const rollbackPending = createDeferred();
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionDatabase);
        } catch (error) {
          events.push('transaction:rollback:pending');
          rollbackPending.resolve();
          await rollbackBarrier.promise;
          events.push('transaction:rollback:done');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);
    const requestAbortController = new AbortController();
    const openTransaction = drizzle.requestTransaction(
      async () => new Promise<never>(() => undefined),
      requestAbortController.signal,
    );
    let rollbackReleased = false;
    let shutdownPromise: Promise<void> | undefined;

    try {
      requestAbortController.abort(new Error('request aborted'));
      await rollbackPending.promise;

      shutdownPromise = app.close();
      expect(events).toContain('transaction:rollback:pending');
      expect(events).not.toContain('dispose');

      rollbackReleased = true;
      rollbackBarrier.resolve();

      await expect(openTransaction).rejects.toThrow();
      await shutdownPromise;

      expect(events).toEqual([
        'transaction:start',
        'transaction:rollback:pending',
        'transaction:rollback:done',
        'transaction:end',
        'dispose',
      ]);
    } finally {
      if (!rollbackReleased) {
        rollbackReleased = true;
        rollbackBarrier.resolve();
      }

      await Promise.allSettled([
        openTransaction,
        shutdownPromise ?? app.close(),
      ]);
    }
  });

  it('rejects new request transactions once shutdown begins', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const rollbackBarrier = createDeferred();
    const rollbackPending = createDeferred();
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionDatabase);
        } catch (error) {
          events.push('transaction:rollback:pending');
          rollbackPending.resolve();
          await rollbackBarrier.promise;
          events.push('transaction:rollback:done');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);
    const openTransaction = drizzle.requestTransaction(async () => new Promise<never>(() => undefined));
    let rollbackReleased = false;
    const shutdownPromise = app.close();

    try {
      await rollbackPending.promise;
      expect(events).toContain('transaction:rollback:pending');

      await expect(drizzle.requestTransaction(async () => 'late-request')).rejects.toThrow(
        'Drizzle request transactions are not available during shutdown.',
      );

      rollbackReleased = true;
      rollbackBarrier.resolve();

      await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdownPromise;

      expect(events).toEqual([
        'transaction:start',
        'transaction:rollback:pending',
        'transaction:rollback:done',
        'transaction:end',
        'dispose',
      ]);
    } finally {
      if (!rollbackReleased) {
        rollbackReleased = true;
        rollbackBarrier.resolve();
      }

      await Promise.allSettled([openTransaction, shutdownPromise]);
    }
  });

  it('waits for open manual transaction settlement before dispose on shutdown', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const transactionBarrier = createDeferred();
    const transactionSettling = createDeferred();
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        try {
          return await callback(transactionDatabase);
        } finally {
          events.push('transaction:settle:pending');
          transactionSettling.resolve();
          await transactionBarrier.promise;
          events.push('transaction:settle:done');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);

    const openTransaction = drizzle.transaction(async () => 'manual-result');
    let transactionReleased = false;
    let shutdownPromise: Promise<void> | undefined;

    try {
      await transactionSettling.promise;
      shutdownPromise = app.close();

      expect(events).toEqual(['transaction:start', 'transaction:settle:pending']);
      expect(events).not.toContain('dispose');

      transactionReleased = true;
      transactionBarrier.resolve();

      await expect(openTransaction).resolves.toBe('manual-result');
      await shutdownPromise;

      expect(events).toEqual([
        'transaction:start',
        'transaction:settle:pending',
        'transaction:settle:done',
        'dispose',
      ]);
    } finally {
      if (!transactionReleased) {
        transactionReleased = true;
        transactionBarrier.resolve();
      }

      await Promise.allSettled([
        openTransaction,
        shutdownPromise ?? app.close(),
      ]);
    }
  });

  it('waits for fail-open manual transaction fallback before dispose on shutdown', async () => {
    const events: string[] = [];
    const transactionBarrier = createDeferred();
    const fallbackStarted = createDeferred();
    const database = {};

    const drizzleModule = DrizzleModule.forRoot<typeof database>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database>);
    let transactionReleased = false;
    let shutdownPromise: Promise<void> | undefined;

    const openTransaction = drizzle.transaction(async () => {
      events.push('fallback:start');
      fallbackStarted.resolve();
      await transactionBarrier.promise;
      events.push('fallback:end');
      return 'fallback-result';
    });

    try {
      await fallbackStarted.promise;

      shutdownPromise = app.close();

      expect(events).toEqual(['fallback:start']);
      expect(events).not.toContain('dispose');

      transactionReleased = true;
      transactionBarrier.resolve();

      await expect(openTransaction).resolves.toBe('fallback-result');
      await shutdownPromise;

      expect(events).toEqual(['fallback:start', 'fallback:end', 'dispose']);
    } finally {
      if (!transactionReleased) {
        transactionReleased = true;
        transactionBarrier.resolve();
      }

      await Promise.allSettled([
        openTransaction,
        shutdownPromise ?? app.close(),
      ]);
    }
  });

  it('drains late request descendants after a fail-open manual transaction owner settles', async () => {
    const events: string[] = [];
    const database = {};
    const descendantStarted = createDeferred();
    const descendantBarrier = createDeferred();
    const disposeStarted = createDeferred();
    const disposeBarrier = createDeferred();
    const drizzle = new DrizzleDatabase<typeof database>(database, async () => {
      events.push('dispose:start');
      disposeStarted.resolve();
      await disposeBarrier.promise;
      events.push('dispose:end');
    });
    let lateRequestTransaction: Promise<void> | undefined;
    let shutdown: Promise<void> | undefined;

    // Given: a fail-open transaction schedules work that inherits its ALS context after the owner returns.
    const outerTransaction = drizzle.transaction(async () => {
      setImmediate(() => {
        lateRequestTransaction = drizzle.requestTransaction(async () => {
          events.push('descendant:start');
          descendantStarted.resolve();
          await descendantBarrier.promise;
          events.push('descendant:end');
        });
      });
      events.push('outer:end');
    });

    let descendantReleased = false;
    let disposeReleased = false;

    try {
      await outerTransaction;
      await descendantStarted.promise;
      const observedLateRequestTransaction = lateRequestTransaction;

      if (!observedLateRequestTransaction) {
        throw new Error('Late request transaction did not start.');
      }

      const lateRequestRejection = expect(observedLateRequestTransaction).rejects.toThrow(
        'Application shutdown interrupted an open request transaction.',
      );

      // When: shutdown starts after the descendant becomes independently active.
      shutdown = drizzle.onApplicationShutdown();

      // The shutdown abort interrupts the late request transaction while its callback is still blocked
      // on the descendant barrier; until that barrier releases, disposal must not begin.
      await lateRequestRejection;
      expect(events).toEqual(['outer:end', 'descendant:start']);

      descendantReleased = true;
      descendantBarrier.resolve();

      // Then: the drained descendant callback ends before disposal begins.
      await disposeStarted.promise;
      expect(events.indexOf('descendant:end')).toBeLessThan(events.indexOf('dispose:start'));

      // Disposal entry and completion are distinct: while the dispose barrier holds the async
      // dispose callback open, shutdown stays incomplete instead of finishing without it.
      expect(drizzle.createPlatformStatusSnapshot().details.lifecycleState).toBe('shutting-down');

      disposeReleased = true;
      disposeBarrier.resolve();

      // Awaiting shutdown has no completion deadline: an implementation that never settles is
      // caught by the test's overall timeout rather than by a raced timer assertion.
      await shutdown;
      expect(events).toEqual(['outer:end', 'descendant:start', 'descendant:end', 'dispose:start', 'dispose:end']);
      expect(drizzle.createPlatformStatusSnapshot().details.lifecycleState).toBe('stopped');
    } finally {
      if (!descendantReleased) {
        descendantReleased = true;
        descendantBarrier.resolve();
      }

      if (!disposeReleased) {
        disposeReleased = true;
        disposeBarrier.resolve();
      }

      await Promise.allSettled([
        outerTransaction,
        lateRequestTransaction ?? Promise.resolve(),
        shutdown ?? Promise.resolve(),
      ]);
    }
  });

  it('rejects new manual transactions once shutdown begins', async () => {
    const events: string[] = [];
    const disposeBarrier = createDeferred();
    const disposeStarted = createDeferred();
    const database = {
      async transaction<T>(callback: (value: Record<string, never>) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        return callback({});
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, Record<string, never>>({
      database,
      async dispose() {
        events.push('dispose:start');
        disposeStarted.resolve();
        await disposeBarrier.promise;
        events.push('dispose:end');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, Record<string, never>>);

    const shutdownPromise = app.close();
    let disposeReleased = false;

    try {
      await disposeStarted.promise;

      await expect(drizzle.transaction(async () => 'late-manual')).rejects.toThrow(
        'Drizzle transactions are not available during application shutdown.',
      );
      expect(events).toEqual(['dispose:start']);

      disposeReleased = true;
      disposeBarrier.resolve();
      await shutdownPromise;
      expect(events).toEqual(['dispose:start', 'dispose:end']);
    } finally {
      if (!disposeReleased) {
        disposeReleased = true;
        disposeBarrier.resolve();
      }

      await shutdownPromise;
    }
  });

  it('rejects nested manual transactions once shutdown begins', async () => {
    const nestedAttemptBarrier = createDeferred();
    const outerWaiting = createDeferred();
    let transactionCalls = 0;
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionDatabase);
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);

    const outerTransaction = drizzle.transaction(async () => {
      outerWaiting.resolve();
      await nestedAttemptBarrier.promise;

      await expect(drizzle.transaction(async () => 'late-nested')).rejects.toThrow(
        'Drizzle transactions are not available during application shutdown.',
      );

      return 'outer-complete';
    });
    let nestedAttemptReleased = false;
    let shutdown: Promise<void> | undefined;

    try {
      await outerWaiting.promise;
      expect(transactionCalls).toBe(1);

      shutdown = drizzle.onApplicationShutdown();

      nestedAttemptReleased = true;
      nestedAttemptBarrier.resolve();

      await expect(outerTransaction).resolves.toBe('outer-complete');
      await shutdown;
      expect(transactionCalls).toBe(1);
    } finally {
      if (!nestedAttemptReleased) {
        nestedAttemptReleased = true;
        nestedAttemptBarrier.resolve();
      }

      await Promise.allSettled([
        outerTransaction,
        shutdown ?? drizzle.onApplicationShutdown(),
      ]);
    }
  });

  it('rejects nested request transactions after shutdown begins without opening another database transaction', async () => {
    const nestedAttemptBarrier = createDeferred();
    const outerWaiting = createDeferred();
    let transactionCalls = 0;
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionDatabase);
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);

    const outerTransaction = drizzle.transaction(async () => {
      outerWaiting.resolve();
      await nestedAttemptBarrier.promise;

      await expect(drizzle.requestTransaction(async () => 'late-nested-request')).rejects.toThrow(
        'Drizzle request transactions are not available during shutdown.',
      );

      return 'outer-complete';
    });
    let nestedAttemptReleased = false;
    let shutdown: Promise<void> | undefined;

    try {
      // Given: one manual database transaction remains active at an explicit checkpoint.
      await outerWaiting.promise;
      expect(transactionCalls).toBe(1);

      // When: shutdown closes transaction admission before the nested request attempt continues.
      shutdown = drizzle.onApplicationShutdown();
      nestedAttemptReleased = true;
      nestedAttemptBarrier.resolve();

      // Then: the nested request is rejected and the outer transaction remains the only database boundary.
      await expect(outerTransaction).resolves.toBe('outer-complete');
      await shutdown;
      expect(transactionCalls).toBe(1);
    } finally {
      if (!nestedAttemptReleased) {
        nestedAttemptReleased = true;
        nestedAttemptBarrier.resolve();
      }

      await Promise.allSettled([
        outerTransaction,
        shutdown ?? drizzle.onApplicationShutdown(),
      ]);
    }
  });

  it('waits for transaction runner settlement before reporting late request aborts', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const commitBarrier = createDeferred();
    const commitPending = createDeferred();
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        const result = await callback(transactionDatabase);
        events.push('transaction:commit:pending');
        commitPending.resolve();
        await commitBarrier.promise;
        events.push('transaction:commit:done');
        return result;
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);
    const controller = new AbortController();

    const requestTransaction = drizzle.requestTransaction(
      async () => {
        events.push('request:done');
        return 'committed-result';
      },
      controller.signal,
    );
    let commitReleased = false;

    try {
      await commitPending.promise;
      expect(events).toEqual(['transaction:start', 'request:done', 'transaction:commit:pending']);

      controller.abort(new Error('client aborted during transaction settlement'));

      await Promise.resolve();
      expect(events).not.toContain('transaction:commit:done');

      commitReleased = true;
      commitBarrier.resolve();

      await expect(requestTransaction).rejects.toThrow('client aborted during transaction settlement');
      expect(events).toEqual([
        'transaction:start',
        'request:done',
        'transaction:commit:pending',
        'transaction:commit:done',
      ]);
    } finally {
      if (!commitReleased) {
        commitReleased = true;
        commitBarrier.resolve();
      }

      await Promise.allSettled([requestTransaction]);
    }
  });

  it('enforces strictTransactions for sync and async module builders', async () => {
    const database = {};

    const StrictSyncModule = DrizzleModule.forRoot({
      database,
      strictTransactions: true,
    });

    class StrictSyncAppModule {}

    defineModule(StrictSyncAppModule, {
      imports: [StrictSyncModule],
    });

    const syncApp = await FluoFactory.create(StrictSyncAppModule);
    try {
      const syncDrizzle = await syncApp.container.resolve(DrizzleDatabase<typeof database>);

      await expect(syncDrizzle.transaction(async () => 'ok')).rejects.toThrow(
        'Transaction not supported: Drizzle database does not implement transaction.',
      );
    } finally {
      await syncApp.close();
    }

    const StrictAsyncModule = DrizzleModule.forRootAsync({
      useFactory: () => ({
        database,
        strictTransactions: true,
      }),
    });

    class StrictAsyncAppModule {}

    defineModule(StrictAsyncAppModule, {
      imports: [StrictAsyncModule],
    });

    const asyncApp = await FluoFactory.create(StrictAsyncAppModule);
    try {
      const asyncDrizzle = await asyncApp.container.resolve(DrizzleDatabase<typeof database>);

      await expect(asyncDrizzle.requestTransaction(async () => 'ok')).rejects.toThrow(
        'Transaction not supported: Drizzle database does not implement transaction.',
      );
    } finally {
      await asyncApp.close();
    }
  });

  it('defaults strictTransactions to false for sync and async module entrypoints', async () => {
    const database = {};

    const SyncModule = DrizzleModule.forRoot({
      database,
    });

    class SyncAppModule {}

    defineModule(SyncAppModule, {
      imports: [SyncModule],
    });

    const syncApp = await FluoFactory.create(SyncAppModule);
    const syncDrizzle = await syncApp.container.resolve(DrizzleDatabase<typeof database>);
    const syncOptions = await syncApp.container.resolve<{ strictTransactions: boolean }>(DRIZZLE_OPTIONS);

    await expect(syncDrizzle.transaction(async () => 'sync-fallback')).resolves.toBe('sync-fallback');
    await expect(syncDrizzle.requestTransaction(async () => 'sync-request-fallback')).resolves.toBe('sync-request-fallback');
    expect(syncOptions).toEqual({ strictTransactions: false });

    await syncApp.close();

    const AsyncModule = DrizzleModule.forRootAsync({
      useFactory: () => ({
        database,
      }),
    });

    class AsyncAppModule {}

    defineModule(AsyncAppModule, {
      imports: [AsyncModule],
    });

    const asyncApp = await FluoFactory.create(AsyncAppModule);
    const asyncDrizzle = await asyncApp.container.resolve(DrizzleDatabase<typeof database>);
    const asyncOptions = await asyncApp.container.resolve<{ strictTransactions: boolean }>(DRIZZLE_OPTIONS);

    await expect(asyncDrizzle.transaction(async () => 'async-fallback')).resolves.toBe('async-fallback');
    await expect(asyncDrizzle.requestTransaction(async () => 'async-request-fallback')).resolves.toBe('async-request-fallback');
    expect(asyncOptions).toEqual({ strictTransactions: false });

    await asyncApp.close();
  });

  it('rejects missing Drizzle database handles from sync and async registration', async () => {
    const invalidDatabase = null as unknown as Record<string, never>;

    expect(() => DrizzleModule.forRoot({ database: invalidDatabase })).toThrow(
      'DrizzleModule requires a database option.',
    );

    const drizzleModule = DrizzleModule.forRootAsync({
      useFactory: () => ({ database: invalidDatabase }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [drizzleModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      'DrizzleModule requires a database option.',
    );
  });

  it('awaits async dispose hooks registered through module entrypoints', async () => {
    const events: string[] = [];
    const database = {};

    const drizzleModule = DrizzleModule.forRootAsync({
      useFactory: async () => ({
        database,
        dispose: async () => {
          events.push('dispose:start');
          await Promise.resolve();
          events.push('dispose:end');
        },
      }),
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);

    await app.close();

    expect(events).toEqual(['dispose:start', 'dispose:end']);
  });

  it('falls back for requestTransaction when transaction support is unavailable and strictTransactions is false', async () => {
    const database = {};
    const drizzle = new DrizzleDatabase<typeof database>(database, undefined, {
      strictTransactions: false,
    });
    let invoked = false;

    await expect(drizzle.requestTransaction(async () => {
      invoked = true;
      return 'fallback-request';
    })).resolves.toBe('fallback-request');
    await expect(drizzle.transaction(async () => 'fallback-transaction')).resolves.toBe('fallback-transaction');
    expect(invoked).toBe(true);
  });

  it('still honors request abort signals on requestTransaction fallback when transaction support is unavailable', async () => {
    const database = {};
    const drizzle = new DrizzleDatabase<typeof database>(database, undefined, {
      strictTransactions: false,
    });
    const controller = new AbortController();
    controller.abort(new Error('request aborted before fallback'));

    await expect(
      drizzle.requestTransaction(async () => 'never', controller.signal),
    ).rejects.toThrow('request aborted before fallback');
  });

  it('aborts unsupported requestTransaction fallback during direct execution', async () => {
    const events: string[] = [];
    const database = {};
    const drizzle = new DrizzleDatabase<typeof database>(database, undefined, {
      strictTransactions: false,
    });
    const controller = new AbortController();
    const fallbackBarrier = createDeferred();

    const requestTransaction = drizzle.requestTransaction(async () => {
      events.push('fallback:start');
      controller.abort(new Error('request aborted during fallback'));
      await fallbackBarrier.promise;
      events.push('fallback:end');
      return 'unreachable';
    }, controller.signal);

    try {
      await expect(requestTransaction).rejects.toThrow('request aborted during fallback');
      expect(events).toEqual(['fallback:start']);
    } finally {
      fallbackBarrier.resolve();
      await Promise.allSettled([requestTransaction]);
    }
  });

  it('keeps an aborted requestTransaction fallback in the shutdown drain until direct execution settles', async () => {
    const events: string[] = [];
    const database = {};
    const controller = new AbortController();
    const fallbackBarrier = createDeferred();

    const drizzleModule = DrizzleModule.forRoot<typeof database>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database>);

    // Given: fail-open direct execution that remains active after its caller is aborted.
    const openTransaction = drizzle.requestTransaction(async () => {
      events.push('request:start');
      await fallbackBarrier.promise;
      events.push('request:end');
    }, controller.signal);

    let shutdownPromise: Promise<void> | undefined;

    try {
      // When: request cancellation rejects the caller before direct execution settles.
      controller.abort(new Error('request aborted during fallback'));

      // Then: shutdown still drains the underlying callback before disposal.
      await expect(openTransaction).rejects.toThrow('request aborted during fallback');
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      shutdownPromise = app.close();
      await Promise.resolve();
      expect(events).toEqual(['request:start']);

      fallbackBarrier.resolve();
      await shutdownPromise;

      expect(events).toEqual(['request:start', 'request:end', 'dispose']);
    } finally {
      fallbackBarrier.resolve();
      await Promise.allSettled([openTransaction, shutdownPromise ?? app.close()]);
    }
  });

  it('observes a late fallback rejection after synchronous self-abort while shutdown drains', async () => {
    const events: string[] = [];
    const unhandledRejections: unknown[] = [];
    const database = {};
    const controller = new AbortController();
    const fallbackBarrier = createDeferred();
    const callbackError = new Error('late fallback rejection');
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    const drizzle = new DrizzleDatabase<typeof database>(database, () => {
      events.push('dispose');
    });
    process.on('unhandledRejection', onUnhandledRejection);

    // Given: the fail-open callback aborts its own request synchronously, then remains pending.
    const openTransaction = drizzle.requestTransaction(async () => {
      events.push('request:start');
      controller.abort(new Error('request aborted synchronously during fallback'));
      try {
        await fallbackBarrier.promise;
      } finally {
        events.push('request:callback-settled');
      }
    }, controller.signal);

    let shutdownPromise: Promise<void> | undefined;

    try {
      // When: the caller observes cancellation and shutdown starts before the callback rejects.
      await expect(openTransaction).rejects.toThrow('request aborted synchronously during fallback');
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      shutdownPromise = drizzle.onApplicationShutdown();
      await Promise.resolve();
      expect(events).toEqual(['request:start']);
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      fallbackBarrier.reject(callbackError);
      await shutdownPromise;
      await new Promise<void>((resolve) => setImmediate(resolve));

      // Then: disposal waits for callback settlement and its rejection remains observed.
      expect(events).toEqual(['request:start', 'request:callback-settled', 'dispose']);
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(0);
      expect(unhandledRejections).toEqual([]);
    } finally {
      fallbackBarrier.reject(callbackError);
      await Promise.allSettled([openTransaction, shutdownPromise ?? drizzle.onApplicationShutdown()]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      process.off('unhandledRejection', onUnhandledRejection);
    }
  });

  it('links nested fail-open request transactions to the ambient request abort signal', async () => {
    const database = {};
    const drizzle = new DrizzleDatabase<typeof database>(database);
    const controller = new AbortController();
    const nestedStarted = createDeferred();
    const nestedBarrier = createDeferred();
    let nestedTransaction: Promise<string> | undefined;

    // Given: a nested request transaction running inside a fail-open request boundary.
    const requestTransaction = drizzle.requestTransaction(async () => {
      nestedTransaction = drizzle.requestTransaction(async () => {
        nestedStarted.resolve();
        controller.abort(new Error('ambient fallback request aborted'));
        await nestedBarrier.promise;
        return 'unreachable';
      });

      return nestedTransaction;
    }, controller.signal);

    try {
      await nestedStarted.promise;
      const observedNestedTransaction = nestedTransaction;

      if (!observedNestedTransaction) {
        throw new Error('Nested request transaction did not start.');
      }

      // When: direct execution settles after the outer request signal aborts.
      nestedBarrier.resolve();

      // Then: both callers observe the ambient abort instead of the nested fallback resolving independently.
      await expect(observedNestedTransaction).rejects.toThrow('ambient fallback request aborted');
      await expect(requestTransaction).rejects.toThrow('ambient fallback request aborted');
    } finally {
      nestedBarrier.resolve();
      await Promise.allSettled([
        requestTransaction,
        nestedTransaction ?? Promise.resolve('not-started'),
      ]);
    }
  });

  it('keeps nested fail-open request work in one shutdown drain boundary', async () => {
    const events: string[] = [];
    const database = {};
    const nestedStarted = createDeferred();
    const nestedBarrier = createDeferred();
    const drizzle = new DrizzleDatabase<typeof database>(database, () => {
      events.push('dispose');
    });

    // Given: nested fail-open request work that remains pending inside its outer request boundary.
    const requestTransaction = drizzle.requestTransaction(async () =>
      drizzle.requestTransaction(async () => {
        events.push('nested:start');
        nestedStarted.resolve();
        await nestedBarrier.promise;
        events.push('nested:end');
      }),
    );
    let shutdown: Promise<void> | undefined;

    try {
      await nestedStarted.promise;
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      // When: shutdown aborts the ambient request while nested direct execution is still pending.
      shutdown = drizzle.onApplicationShutdown();
      await Promise.resolve();

      // Then: disposal waits for the single fail-open drain boundary and all nested direct work behind it.
      expect(events).toEqual(['nested:start']);
      nestedBarrier.resolve();
      await expect(requestTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdown;
      expect(events).toEqual(['nested:start', 'nested:end', 'dispose']);
    } finally {
      nestedBarrier.resolve();
      await Promise.allSettled([
        requestTransaction,
        shutdown ?? drizzle.onApplicationShutdown(),
      ]);
    }
  });

  it('runs nested request and service transactions through a single transaction boundary', async () => {
    let transactionCalls = 0;
    const transactionDatabase = {
      kind: 'transaction' as const,
    };
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionDatabase);
      },
    };

    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);

    await expect(
      drizzle.requestTransaction(async () => drizzle.transaction(async () => 'ok')),
    ).resolves.toBe('ok');
    expect(transactionCalls).toBe(1);
  });

  it('tracks nested request transactions during shutdown when an explicit transaction is already active', async () => {
    const events: string[] = [];
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionDatabase);
        } catch (error) {
          events.push('transaction:rollback');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);
    const nestedStarted = createDeferred();
    const nestedBarrier = createDeferred();

    const openTransaction = drizzle.transaction(async () =>
      drizzle.requestTransaction(async () => {
        nestedStarted.resolve();
        await nestedBarrier.promise;
      }),
    );
    let shutdownPromise: Promise<void> | undefined;

    try {
      await nestedStarted.promise;
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      shutdownPromise = app.close();
      nestedBarrier.resolve();

      await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdownPromise;
      expect(events).toEqual([
        'transaction:start',
        'transaction:rollback',
        'transaction:end',
        'dispose',
      ]);
    } finally {
      nestedBarrier.resolve();
      await Promise.allSettled([
        openTransaction,
        shutdownPromise ?? app.close(),
      ]);
    }
  });

  it('drains nested request transaction rollback before dispose during shutdown', async () => {
    const events: string[] = [];
    const rollbackBarrier = createDeferred();
    const rollbackPending = createDeferred();
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionDatabase);
        } catch (error) {
          events.push('transaction:rollback:pending');
          rollbackPending.resolve();
          await rollbackBarrier.promise;
          events.push('transaction:rollback:done');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({
      database,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database, typeof transactionDatabase>);
    const nestedStarted = createDeferred();
    const nestedBarrier = createDeferred();
    const outerTransaction = drizzle.transaction(async () =>
      drizzle.requestTransaction(async () => {
        nestedStarted.resolve();
        await nestedBarrier.promise;
      }),
    );
    let rollbackReleased = false;
    let shutdown: Promise<void> | undefined;

    try {
      await nestedStarted.promise;
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);

      shutdown = app.close();
      nestedBarrier.resolve();
      await rollbackPending.promise;

      expect(events).toContain('transaction:rollback:pending');
      expect(events).not.toContain('dispose');

      rollbackReleased = true;
      rollbackBarrier.resolve();

      await expect(outerTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdown;

      expect(events).toEqual([
        'transaction:start',
        'transaction:rollback:pending',
        'transaction:rollback:done',
        'transaction:end',
        'dispose',
      ]);
      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(0);
    } finally {
      nestedBarrier.resolve();

      if (!rollbackReleased) {
        rollbackReleased = true;
        rollbackBarrier.resolve();
      }

      await Promise.allSettled([
        outerTransaction,
        shutdown ?? app.close(),
      ]);
    }
  });

  it('removes completed nested request transactions from active status before the outer transaction settles', async () => {
    const transactionDatabase = {};
    const outerTransactionBarrier = createDeferred();
    const nestedCompleted = createDeferred();
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        return callback(transactionDatabase);
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);

    const outerTransaction = drizzle.transaction(async () => {
      await expect(drizzle.requestTransaction(async () => 'nested-complete')).resolves.toBe('nested-complete');
      nestedCompleted.resolve();
      await outerTransactionBarrier.promise;
      return 'outer-complete';
    });
    let outerReleased = false;

    try {
      await nestedCompleted.promise;

      expect(drizzle.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(0);

      outerReleased = true;
      outerTransactionBarrier.resolve();

      await expect(outerTransaction).resolves.toBe('outer-complete');
    } finally {
      if (!outerReleased) {
        outerReleased = true;
        outerTransactionBarrier.resolve();
      }

      await Promise.allSettled([outerTransaction]);
    }
  });

  it('links nested request fast paths to the ambient request abort signal', async () => {
    const transactionDatabase = {};
    let transactionCalls = 0;
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionDatabase);
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);
    const controller = new AbortController();
    const nestedBarrier = createDeferred();

    const requestTransaction = drizzle.requestTransaction(
      async () =>
        drizzle.requestTransaction(async () => {
          controller.abort(new Error('ambient request aborted'));
          await nestedBarrier.promise;
          return 'unreachable';
        }),
      controller.signal,
    );

    try {
      nestedBarrier.resolve();
      await expect(requestTransaction).rejects.toThrow('ambient request aborted');
      expect(transactionCalls).toBe(1);
    } finally {
      nestedBarrier.resolve();
      await Promise.allSettled([requestTransaction]);
    }
  });

  it('propagates a nested request abort signal to descendant request transactions', async () => {
    const transactionDatabase = {};
    let transactionCalls = 0;
    const database = {
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionDatabase);
      },
    };
    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase>(database);
    const rootController = new AbortController();
    const nestedController = new AbortController();
    const nestedContinuation = createDeferred();
    const nestedRejectionObserved = createDeferred();
    const descendantObserved = createDeferred();
    let descendantCalls = 0;
    let intermediateError: Error | undefined;
    let descendantError: Error | undefined;
    let siblingResult: string | undefined;
    let siblingHandle: unknown;

    const requestTransaction = drizzle.requestTransaction(
      async () => {
        try {
          await drizzle.requestTransaction(async () => {
            nestedController.abort(new Error('nested request aborted'));
            await nestedContinuation.promise;
            try {
              await drizzle.requestTransaction(async () => {
                descendantCalls += 1;
                return 'descendant-unreachable';
              });
            } catch (error) {
              descendantError = error as Error;
            }
            descendantObserved.resolve();
            return 'nested-unreachable';
          }, nestedController.signal);
        } catch (error) {
          intermediateError = error as Error;
        }
        nestedRejectionObserved.resolve();
        siblingResult = await drizzle.requestTransaction(async () => {
          siblingHandle = drizzle.current();
          return 'sibling-ok';
        });
        return 'root-ok';
      },
      rootController.signal,
    );

    try {
      await nestedRejectionObserved.promise;
      expect(rootController.signal.aborted).toBe(false);

      nestedContinuation.resolve();
      await descendantObserved.promise;

      await expect(requestTransaction).resolves.toBe('root-ok');

      expect(descendantCalls).toBe(0);
      expect(intermediateError?.name).toBe('AbortError');
      expect(intermediateError?.message).toBe('nested request aborted');
      expect(descendantError?.name).toBe('AbortError');
      expect(descendantError?.message).toBe(intermediateError?.message);
      expect(rootController.signal.aborted).toBe(false);
      expect(nestedController.signal.aborted).toBe(true);
      expect(transactionCalls).toBe(1);
      expect(siblingResult).toBe('sibling-ok');
      expect(siblingHandle).toBe(transactionDatabase);
    } finally {
      nestedContinuation.resolve();
      await Promise.allSettled([requestTransaction]);
    }
  });

  it('propagates a nested fail-open request abort signal to descendant request transactions', async () => {
    const database = {};
    const drizzle = new DrizzleDatabase<typeof database>(database);
    const rootController = new AbortController();
    const nestedController = new AbortController();
    const nestedContinuation = createDeferred();
    const nestedRejectionObserved = createDeferred();
    const descendantObserved = createDeferred();
    let descendantCalls = 0;
    let intermediateError: Error | undefined;
    let descendantError: Error | undefined;
    let siblingResult: string | undefined;
    let siblingHandle: unknown;

    const requestTransaction = drizzle.requestTransaction(
      async () => {
        try {
          await drizzle.requestTransaction(async () => {
            nestedController.abort(new Error('nested fail-open request aborted'));
            await nestedContinuation.promise;
            try {
              await drizzle.requestTransaction(async () => {
                descendantCalls += 1;
                return 'descendant-unreachable';
              });
            } catch (error) {
              descendantError = error as Error;
            }
            descendantObserved.resolve();
            return 'nested-unreachable';
          }, nestedController.signal);
        } catch (error) {
          intermediateError = error as Error;
        }
        nestedRejectionObserved.resolve();
        siblingResult = await drizzle.requestTransaction(async () => {
          siblingHandle = drizzle.current();
          return 'sibling-ok';
        });
        return 'root-ok';
      },
      rootController.signal,
    );

    try {
      await nestedRejectionObserved.promise;
      expect(rootController.signal.aborted).toBe(false);

      nestedContinuation.resolve();
      await descendantObserved.promise;

      await expect(requestTransaction).resolves.toBe('root-ok');

      expect(descendantCalls).toBe(0);
      expect(intermediateError?.name).toBe('AbortError');
      expect(intermediateError?.message).toBe('nested fail-open request aborted');
      expect(descendantError?.name).toBe('AbortError');
      expect(descendantError?.message).toBe(intermediateError?.message);
      expect(rootController.signal.aborted).toBe(false);
      expect(nestedController.signal.aborted).toBe(true);
      expect(siblingResult).toBe('sibling-ok');
      expect(siblingHandle).toBe(database);
    } finally {
      nestedContinuation.resolve();
      await Promise.allSettled([requestTransaction]);
    }
  });

  it('forwards transaction options for explicit and request-scoped transactions', async () => {
    const optionsCalls: Array<{ isolationLevel: string } | undefined> = [];
    const transactionDatabase = { kind: 'transaction' };
    const database = {
      async transaction<T>(
        callback: (value: typeof transactionDatabase) => Promise<T>,
        options?: { isolationLevel: string },
      ): Promise<T> {
        optionsCalls.push(options);
        return callback(transactionDatabase);
      },
    };

    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase, { isolationLevel: string }>(database);

    await expect(drizzle.transaction(async () => drizzle.current(), { isolationLevel: 'serializable' })).resolves.toBe(
      transactionDatabase,
    );

    await expect(
      drizzle.requestTransaction(async () => drizzle.current(), undefined, { isolationLevel: 'read committed' }),
    ).resolves.toBe(transactionDatabase);

    expect(optionsCalls).toEqual([
      { isolationLevel: 'serializable' },
      { isolationLevel: 'read committed' },
    ]);
  });

  it('rejects nested transaction options and still honors nested request abort signals', async () => {
    const transactionDatabase = {
      kind: 'transaction' as const,
    };
    const database = {
      async transaction<T>(
        callback: (value: typeof transactionDatabase) => Promise<T>,
        _options?: { isolationLevel: string },
      ): Promise<T> {
        return callback(transactionDatabase);
      },
    };

    const drizzle = new DrizzleDatabase<typeof database, typeof transactionDatabase, { isolationLevel: string }>(database);

    await expect(
      drizzle.transaction(
        async () => drizzle.transaction(async () => 'never', { isolationLevel: 'serializable' }),
      ),
    ).rejects.toThrow(
      'Nested Drizzle transaction options are not supported because the active transaction context is reused.',
    );

    const controller = new AbortController();
    controller.abort(new Error('nested request aborted'));

    await expect(
      drizzle.transaction(
        async () => drizzle.requestTransaction(async () => new Promise<never>(() => undefined), controller.signal),
      ),
    ).rejects.toThrow('nested request aborted');
  });

  it('binds facade lifecycle methods through module registration', async () => {
    const database = {};
    const drizzleModule = DrizzleModule.forRoot<typeof database>({ database });
    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database>);
    const shutdown = drizzle.onApplicationShutdown;
    const snapshot = drizzle.createPlatformStatusSnapshot;

    try {
      expect(snapshot().details.lifecycleState).toBe('ready');

      await expect(shutdown()).resolves.toBeUndefined();
      expect(snapshot().details.lifecycleState).toBe('stopped');
    } finally {
      await app.close();
    }
  });

  it('forwards facade query methods to the root handle outside transactions and ambient handle inside transactions', async () => {
    const events: string[] = [];
    const transactionDatabase = {
      query() {
        events.push('tx:query');
        return 'tx-result';
      },
    };
    const database = {
      query() {
        events.push('root:query');
        return 'root-result';
      },
      async transaction<T>(callback: (value: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        const result = await callback(transactionDatabase);
        events.push('transaction:end');
        return result;
      },
    };
    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({ database });
    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const facade = await app.container.resolve(DrizzleDatabase) as DrizzleDatabaseFacade<
      typeof database,
      typeof transactionDatabase
    >;
    try {
      expect(facade.query()).toBe('root-result');
      await expect(facade.transaction(async () => facade.query())).resolves.toBe('tx-result');
      expect(events).toEqual(['root:query', 'transaction:start', 'tx:query', 'transaction:end']);
    } finally {
      await app.close();
    }
  });

  it('forwards injected libSQL queries to the active transaction without falling back for root-only batch', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'fluo-drizzle-facade-'));
    const client = createClient({ url: `file:${join(directory, 'database.sqlite')}` });

    try {
      await client.execute('CREATE TABLE entries (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
      const entries = sqliteTable('entries', {
        id: integer().primaryKey(),
        name: text().notNull(),
      });
      const database = drizzle(client);
      const namedDatabase = drizzle(client);
      type Root = typeof database;
      type NativeTransaction = Parameters<Parameters<Root['transaction']>[0]>[0];
      type NativeOptions = Parameters<Root['transaction']>[1];

      @Inject(DrizzleDatabase, DRIZZLE_DATABASE, getDrizzleDatabaseToken('reporting'))
      class Consumer {
        constructor(
          readonly facade: DrizzleDatabaseFacade<Root, NativeTransaction, NativeOptions>,
          readonly raw: Root,
          readonly namedRaw: Root,
        ) {}
      }

      class AppModule {}
      defineModule(AppModule, {
        imports: [
          DrizzleModule.forRoot<Root, NativeTransaction, NativeOptions>({ database, strictTransactions: true }),
          DrizzleModule.forRoot<Root, NativeTransaction, NativeOptions>({ database: namedDatabase, name: 'reporting' }),
        ],
        providers: [Consumer],
      });

      const app = await FluoFactory.create(AppModule);
      try {
        const { facade, raw, namedRaw } = await app.container.resolve(Consumer);
        const baseline = { id: 1, name: 'committed' };
        const pending = { id: 2, name: 'rolled back' };
        const rollback = new Error('roll back the facade write');
        await raw.insert(entries).values(baseline);

        expect(raw).toBe(database);
        expect(namedRaw).toBe(namedDatabase);
        expect(facade.current()).toBe(raw);
        expect(typeof Reflect.get(facade, 'batch')).toBe('function');
        expect(await facade.select().from(entries)).toEqual([baseline]);
        expect(await raw.batch([raw.select().from(entries)])).toEqual([[baseline]]);

        await expect(facade.transaction(async () => {
          await facade.insert(entries).values(pending);

          expect(facade.current()).not.toBe(raw);
          expect(await facade.select().from(entries).orderBy(entries.id)).toEqual([baseline, pending]);
          expect(Reflect.get(facade, 'batch')).toBeUndefined();
          throw rollback;
        })).rejects.toBe(rollback);

        expect(await facade.select().from(entries)).toEqual([baseline]);
      } finally {
        await app.close();
      }
    } finally {
      client.close();
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it('reports live createPlatformStatusSnapshot lifecycle transitions through the module facade', async () => {
    const database = {};
    const disposeStarted = createDeferred();
    const disposeBarrier = createDeferred();

    const drizzleModule = DrizzleModule.forRoot<typeof database>({
      database,
      async dispose() {
        disposeStarted.resolve();
        await disposeBarrier.promise;
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase<typeof database>);
    let disposeReleased = false;
    let shutdownPromise: Promise<void> | undefined;

    try {
      expect(drizzle.createPlatformStatusSnapshot().details.lifecycleState).toBe('ready');
      expect(drizzle.createPlatformStatusSnapshot().readiness.status).toBe('ready');

      shutdownPromise = app.close();
      await disposeStarted.promise;

      const shuttingDownSnapshot = drizzle.createPlatformStatusSnapshot();
      expect(shuttingDownSnapshot.details.lifecycleState).toBe('shutting-down');
      expect(shuttingDownSnapshot.readiness.status).toBe('not-ready');
      expect(shuttingDownSnapshot.health.status).toBe('degraded');

      disposeReleased = true;
      disposeBarrier.resolve();
      await shutdownPromise;

      const stoppedSnapshot = drizzle.createPlatformStatusSnapshot();
      expect(stoppedSnapshot.details.lifecycleState).toBe('stopped');
      expect(stoppedSnapshot.health.status).toBe('unhealthy');
    } finally {
      if (!disposeReleased) {
        disposeReleased = true;
        disposeBarrier.resolve();
      }

      await (shutdownPromise ?? app.close());
    }
  });

  it('reports ownership/readiness/health semantics in platform snapshot shape', () => {
    const snapshot = createDrizzlePlatformStatusSnapshot({
      activeRequestTransactions: 2,
      lifecycleState: 'ready',
      strictTransactions: false,
      supportsTransaction: true,
    });

    expect(snapshot.ownership).toEqual({ externallyManaged: true, ownsResources: false });
    expect(snapshot.readiness).toEqual({ critical: true, status: 'ready' });
    expect(snapshot.health).toEqual({ status: 'healthy' });
    expect(snapshot.details).toMatchObject({
      activeRequestTransactions: 2,
      strictTransactions: false,
      transactionContext: 'als',
    });
  });

  it('marks strict transaction mismatch as not-ready', () => {
    const snapshot = createDrizzlePlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'ready',
      strictTransactions: true,
      supportsTransaction: false,
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.readiness.reason).toContain('strictTransactions');
    expect(snapshot.health.status).toBe('healthy');
  });

  it('marks shutdown state as not-ready and degraded health', () => {
    const snapshot = createDrizzlePlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'shutting-down',
      strictTransactions: false,
      supportsTransaction: true,
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.health.status).toBe('degraded');
  });

  it('marks stopped state as not-ready and unhealthy', () => {
    const snapshot = createDrizzlePlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'stopped',
      strictTransactions: false,
      supportsTransaction: true,
    });

    expect(snapshot.readiness).toEqual({
      critical: true,
      reason: 'Drizzle integration is stopped.',
      status: 'not-ready',
    });
    expect(snapshot.health).toEqual({
      reason: 'Drizzle integration has been disposed.',
      status: 'unhealthy',
    });
  });
});

describe('DrizzleModule.forRootAsync', () => {
  function makeFakeDatabase() {
    const events: string[] = [];
    const transactionDatabase = {};
    const database = {
      async transaction<T>(callback: (tx: typeof transactionDatabase) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        const result = await callback(transactionDatabase);
        events.push('transaction:end');
        return result;
      },
    };
    return { database, events, transactionDatabase };
  }

  it('makes forRootAsync({ global: true }) providers visible to sibling modules', async () => {
    const { database, transactionDatabase } = makeFakeDatabase();

    @Inject(DrizzleDatabase)
    class ConsumerService {
      constructor(readonly drizzle: DrizzleDatabase<typeof database, typeof transactionDatabase>) {}

      currentDatabase() {
        return this.drizzle.current();
      }
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      exports: [ConsumerService],
      providers: [ConsumerService],
    });

    const drizzleModule = DrizzleModule.forRootAsync<typeof database, typeof transactionDatabase>({
      global: true,
      useFactory: () => ({ database }),
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [drizzleModule, FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const consumer = await app.container.resolve(ConsumerService);

      expect(consumer.currentDatabase()).toBe(database);
    } finally {
      await app.close();
    }
  });

  it('factory receives injected token and resolves DrizzleDatabase', async () => {
    const { database, events, transactionDatabase } = makeFakeDatabase();

    class ConfigService {
      readonly url = 'postgres://localhost/test';
    }

    @Module({ global: true })
    @Module({ providers: [ConfigService], exports: [ConfigService] })
    class ConfigModule {}

    const factory = vi.fn().mockResolvedValue({ database });

    const drizzleModule = DrizzleModule.forRootAsync<typeof database, typeof transactionDatabase>({
      inject: [ConfigService],
      useFactory: factory,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [ConfigModule, drizzleModule],
    });

    const app = await FluoFactory.create(AppModule);
    const db = await app.container.resolve(DrizzleDatabase);

    expect(factory).toHaveBeenCalledOnce();
    expect(factory.mock.calls[0][0]).toBeInstanceOf(ConfigService);

    void db;
    void events;

    await app.close();
  });

  it('resolves DRIZZLE_HANDLE_PROVIDER as the lifecycle-aware DrizzleDatabase alias', async () => {
    const { database, transactionDatabase } = makeFakeDatabase();

    const drizzleModule = DrizzleModule.forRoot<typeof database, typeof transactionDatabase>({ database });

    class AppModule {}

    defineModule(AppModule, { imports: [drizzleModule] });

    const app = await FluoFactory.create(AppModule);
    const drizzle = await app.container.resolve(DrizzleDatabase);
    try {
      const handleProvider = await app.container.resolve<DrizzleHandleProvider<typeof database, typeof transactionDatabase>>(
        DRIZZLE_HANDLE_PROVIDER,
      );

      expect(handleProvider).toBe(drizzle);
      expect(handleProvider.createPlatformStatusSnapshot()).toEqual(drizzle.createPlatformStatusSnapshot());
    } finally {
      await app.close();
    }
  });

  it('factory returning a promise resolves the database correctly', async () => {
    const { database, transactionDatabase } = makeFakeDatabase();

    const drizzleModule = DrizzleModule.forRootAsync<typeof database, typeof transactionDatabase>({
      useFactory: () => Promise.resolve({ database }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [drizzleModule] });

    const app = await FluoFactory.create(AppModule);
    try {
      const db = await app.container.resolve(DrizzleDatabase);

      expect(db).toBeInstanceOf(DrizzleDatabase);
    } finally {
      await app.close();
    }
  });

  it('resolves async options independently for each application container', async () => {
    type AsyncIsolationTransactionDatabase = { id: string };
    type AsyncIsolationDatabase = {
      id: string;
      transaction<T>(callback: (tx: AsyncIsolationTransactionDatabase) => Promise<T>): Promise<T>;
    };

    const factoryEvents: string[] = [];
    let factoryCalls = 0;

    const drizzleModule = DrizzleModule.forRootAsync<AsyncIsolationDatabase, AsyncIsolationTransactionDatabase>({
      useFactory: () => {
        factoryCalls += 1;
        const id = `database-${factoryCalls}`;
        factoryEvents.push(`factory:${id}`);

        return {
          database: {
            id,
            async transaction<T>(callback: (tx: AsyncIsolationTransactionDatabase) => Promise<T>): Promise<T> {
              return callback({ id: `${id}:tx` });
            },
          },
          dispose: (database: { id: string }) => {
            factoryEvents.push(`dispose:${database.id}`);
          },
        };
      },
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, { imports: [drizzleModule] });
    defineModule(SecondAppModule, { imports: [drizzleModule] });

    const firstApp = await FluoFactory.create(FirstAppModule);
    const firstDatabase = await firstApp.container.resolve<{ id: string }>(DRIZZLE_DATABASE);
    const firstDrizzle = await firstApp.container.resolve(DrizzleDatabase);

    const secondApp = await FluoFactory.create(SecondAppModule);
    const secondDatabase = await secondApp.container.resolve<{ id: string }>(DRIZZLE_DATABASE);
    const secondDrizzle = await secondApp.container.resolve(DrizzleDatabase);

    expect(firstDatabase).not.toBe(secondDatabase);
    expect(firstDrizzle).not.toBe(secondDrizzle);
    expect(factoryEvents).toEqual(['factory:database-1', 'factory:database-2']);

    await firstApp.close();
    await secondApp.close();

    expect(factoryEvents).toEqual([
      'factory:database-1',
      'factory:database-2',
      'dispose:database-1',
      'dispose:database-2',
    ]);
  });

  it('propagates factory errors during module initialization', async () => {
    const drizzleModule = DrizzleModule.forRootAsync({
      useFactory: () => Promise.reject(new Error('db config fetch failed')),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [drizzleModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('db config fetch failed');
  });
});

describe('DrizzleModule named registrations', () => {
  it.each([
    ['sync', 'sync'],
    ['async', 'async'],
    ['sync', 'async'],
    ['async', 'sync'],
  ] as const)('rejects duplicate unnamed %s/%s registrations before factories and disposal', async (firstKind, secondKind) => {
    const firstDatabase = {};
    const secondDatabase = {};
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    const firstFactory = vi.fn(async () => ({ database: firstDatabase, dispose: firstDispose }));
    const secondFactory = vi.fn(async () => ({ database: secondDatabase, dispose: secondDispose }));

    const firstModule = firstKind === 'sync'
      ? DrizzleModule.forRoot({ database: firstDatabase, dispose: firstDispose })
      : DrizzleModule.forRootAsync({ useFactory: firstFactory });
    const secondModule = secondKind === 'sync'
      ? DrizzleModule.forRoot({ database: secondDatabase, dispose: secondDispose })
      : DrizzleModule.forRootAsync({ useFactory: secondFactory });

    class AppModule {}
    defineModule(AppModule, { imports: [firstModule, secondModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      'Duplicate @fluojs/drizzle registration identity "default (unnamed)".',
    );
    expect(firstFactory).not.toHaveBeenCalled();
    expect(secondFactory).not.toHaveBeenCalled();
    expect(firstDispose).not.toHaveBeenCalled();
    expect(secondDispose).not.toHaveBeenCalled();
  });

  it('keeps one unnamed client distinct from a named default client through shutdown', async () => {
    const database = {};
    const namedDatabase = {};
    const dispose = vi.fn();
    const namedDispose = vi.fn();

    @Inject(
      DrizzleDatabase,
      DRIZZLE_DATABASE,
      DRIZZLE_DISPOSE,
      DRIZZLE_OPTIONS,
      DRIZZLE_HANDLE_PROVIDER,
      getDrizzleDatabaseToken('default'),
      getDrizzleDisposeToken('default'),
      getDrizzleHandleProviderToken('default'),
    )
    class ClientConsumer {
      constructor(
        readonly drizzle: DrizzleDatabase<typeof database>,
        readonly raw: typeof database,
        readonly disposeHook: typeof dispose,
        readonly options: { strictTransactions: boolean },
        readonly handle: DrizzleDatabase<typeof database>,
        readonly namedRaw: typeof namedDatabase,
        readonly namedDisposeHook: typeof namedDispose,
        readonly namedHandle: DrizzleDatabase<typeof namedDatabase>,
      ) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      imports: [
        DrizzleModule.forRoot({ database, dispose }),
        DrizzleModule.forRoot({ database: namedDatabase, dispose: namedDispose, name: 'default' }),
      ],
      providers: [ClientConsumer],
    });

    class AppModule {}
    defineModule(AppModule, { imports: [FeatureModule] });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(ClientConsumer);

      expect(consumer.raw).toBe(database);
      expect(consumer.disposeHook).toBe(dispose);
      expect(consumer.options).toEqual({ strictTransactions: false });
      expect(consumer.handle).toBe(consumer.drizzle);
      expect(consumer.drizzle.current()).toBe(database);
      expect(consumer.namedRaw).toBe(namedDatabase);
      expect(consumer.namedDisposeHook).toBe(namedDispose);
      expect(consumer.namedHandle.current()).toBe(namedDatabase);
      expect(consumer.namedHandle).not.toBe(consumer.drizzle);
    } finally {
      await app.close();
    }

    expect(dispose).toHaveBeenCalledExactlyOnceWith(database);
    expect(namedDispose).toHaveBeenCalledExactlyOnceWith(namedDatabase);
  });

  it('exports distinct static named raw database, dispose, options, and lifecycle handle tokens', async () => {
    const primaryDatabase = {};
    const analyticsDatabase = {};
    const primaryDispose = vi.fn();
    const analyticsDispose = vi.fn();

    @Inject(
      getDrizzleDatabaseToken('primary'),
      getDrizzleDisposeToken('primary'),
      getDrizzleOptionsToken('primary'),
      getDrizzleHandleProviderToken('primary'),
      getDrizzleDatabaseToken('analytics'),
      getDrizzleDisposeToken('analytics'),
      getDrizzleOptionsToken('analytics'),
      getDrizzleHandleProviderToken('analytics'),
    )
    class NamedClientConsumer {
      constructor(
        readonly primaryRaw: typeof primaryDatabase,
        readonly primaryDisposeHook: typeof primaryDispose,
        readonly primaryOptions: { strictTransactions: boolean },
        readonly primary: DrizzleDatabase<typeof primaryDatabase>,
        readonly analyticsRaw: typeof analyticsDatabase,
        readonly analyticsDisposeHook: typeof analyticsDispose,
        readonly analyticsOptions: { strictTransactions: boolean },
        readonly analytics: DrizzleDatabase<typeof analyticsDatabase>,
      ) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      imports: [
        DrizzleModule.forRoot({
          database: primaryDatabase,
          dispose: primaryDispose,
          name: ' primary ',
          strictTransactions: true,
        }),
        DrizzleModule.forRoot({
          database: analyticsDatabase,
          dispose: analyticsDispose,
          name: 'analytics',
        }),
      ],
      providers: [NamedClientConsumer],
    });

    class AppModule {}
    defineModule(AppModule, { imports: [FeatureModule] });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(NamedClientConsumer);

      expect(consumer.primaryRaw).toBe(primaryDatabase);
      expect(consumer.primaryDisposeHook).toBe(primaryDispose);
      expect(consumer.primaryOptions).toEqual({ strictTransactions: true });
      expect(consumer.primary.current()).toBe(primaryDatabase);
      expect(consumer.analyticsRaw).toBe(analyticsDatabase);
      expect(consumer.analyticsDisposeHook).toBe(analyticsDispose);
      expect(consumer.analyticsOptions).toEqual({ strictTransactions: false });
      expect(consumer.analytics.current()).toBe(analyticsDatabase);
      expect(consumer.primary).not.toBe(consumer.analytics);
    } finally {
      await app.close();
    }

    expect(primaryDispose).toHaveBeenCalledExactlyOnceWith(primaryDatabase);
    expect(analyticsDispose).toHaveBeenCalledExactlyOnceWith(analyticsDatabase);
  });

  it('resolves async named handles through their package-owned tokens', async () => {
    const analyticsDatabase = {};
    const factory = vi.fn(async () => ({ database: analyticsDatabase }));

    @Inject(getDrizzleHandleProviderToken('analytics'))
    class AnalyticsConsumer {
      constructor(readonly analytics: DrizzleDatabase<typeof analyticsDatabase>) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRootAsync({
          name: 'analytics',
          useFactory: factory,
        }),
      ],
      providers: [AnalyticsConsumer],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(AnalyticsConsumer);

      expect(factory).toHaveBeenCalledOnce();
      expect(consumer.analytics.current()).toBe(analyticsDatabase);
    } finally {
      await app.close();
    }
  });

  it('keeps named transaction contexts isolated and supports explicit accessor selection', async () => {
    const events: string[] = [];
    const primaryTransactionDatabase = { client: 'primary-transaction' as const };
    const analyticsTransactionDatabase = { client: 'analytics-transaction' as const };
    const primaryDatabase = {
      async transaction<T>(callback: (database: typeof primaryTransactionDatabase) => Promise<T>): Promise<T> {
        events.push('primary:start');
        const result = await callback(primaryTransactionDatabase);
        events.push('primary:end');
        return result;
      },
    };
    const analyticsDatabase = {
      async transaction<T>(callback: (database: typeof analyticsTransactionDatabase) => Promise<T>): Promise<T> {
        events.push('analytics:start');
        const result = await callback(analyticsTransactionDatabase);
        events.push('analytics:end');
        return result;
      },
    };

    @Inject(getDrizzleHandleProviderToken('primary'), getDrizzleHandleProviderToken('analytics'))
    class MultiClientService {
      constructor(
        readonly primary: DrizzleDatabase<typeof primaryDatabase, typeof primaryTransactionDatabase>,
        readonly analytics: DrizzleDatabase<typeof analyticsDatabase, typeof analyticsTransactionDatabase>,
      ) {}

      @Transaction((self: MultiClientService) => self.analytics)
      async rebuildAnalytics() {
        return this.analytics.current();
      }

      async readBoth() {
        return Promise.all([
          this.primary.transaction(async () => this.primary.current()),
          this.analytics.transaction(async () => this.analytics.current()),
        ]);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRoot<typeof primaryDatabase, typeof primaryTransactionDatabase>({
          database: primaryDatabase,
          name: 'primary',
        }),
        DrizzleModule.forRoot<typeof analyticsDatabase, typeof analyticsTransactionDatabase>({
          database: analyticsDatabase,
          name: 'analytics',
        }),
      ],
      providers: [MultiClientService],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const service = await app.container.resolve(MultiClientService);

      await expect(service.rebuildAnalytics()).resolves.toBe(analyticsTransactionDatabase);
      await expect(service.readBoth()).resolves.toEqual([
        primaryTransactionDatabase,
        analyticsTransactionDatabase,
      ]);
      expect(events).toEqual([
        'analytics:start',
        'analytics:end',
        'primary:start',
        'analytics:start',
        'primary:end',
        'analytics:end',
      ]);
    } finally {
      await app.close();
    }
  });

  it('isolates named status, shutdown drains, and disposal', async () => {
    const events: string[] = [];
    const primaryTransactionDatabase = {};
    const primaryStarted = createDeferred();
    const primaryRelease = createDeferred();
    const primaryDatabase = {
      async transaction<T>(callback: (database: typeof primaryTransactionDatabase) => Promise<T>): Promise<T> {
        try {
          return await callback(primaryTransactionDatabase);
        } finally {
          events.push('primary:transaction:settled');
        }
      },
    };
    const analyticsDatabase = {};

    @Inject(getDrizzleHandleProviderToken('primary'), getDrizzleHandleProviderToken('analytics'))
    class NamedLifecycleConsumer {
      constructor(
        readonly primary: DrizzleDatabase<typeof primaryDatabase, typeof primaryTransactionDatabase>,
        readonly analytics: DrizzleDatabase<typeof analyticsDatabase>,
      ) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRoot<typeof primaryDatabase, typeof primaryTransactionDatabase>({
          database: primaryDatabase,
          dispose() {
            events.push('primary:dispose');
          },
          name: 'primary',
        }),
        DrizzleModule.forRoot({
          database: analyticsDatabase,
          dispose() {
            events.push('analytics:dispose');
          },
          name: 'analytics',
        }),
      ],
      providers: [NamedLifecycleConsumer],
    });

    const app = await FluoFactory.create(AppModule);
    const consumer = await app.container.resolve(NamedLifecycleConsumer);
    const openPrimaryRequest = consumer.primary.requestTransaction(async () => {
      primaryStarted.resolve();
      await primaryRelease.promise;
    });

    try {
      await primaryStarted.promise;
      expect(consumer.primary.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(1);
      expect(consumer.analytics.createPlatformStatusSnapshot().details.activeRequestTransactions).toBe(0);

      const shutdown = consumer.primary.onApplicationShutdown();
      expect(consumer.primary.createPlatformStatusSnapshot().details.lifecycleState).toBe('shutting-down');
      expect(consumer.analytics.createPlatformStatusSnapshot().details.lifecycleState).toBe('ready');
      expect(events).not.toContain('analytics:dispose');

      primaryRelease.resolve();
      await expect(openPrimaryRequest).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdown;

      expect(events).toEqual(['primary:transaction:settled', 'primary:dispose']);
      expect(consumer.primary.createPlatformStatusSnapshot().details.lifecycleState).toBe('stopped');
      expect(consumer.analytics.createPlatformStatusSnapshot().details.lifecycleState).toBe('ready');
    } finally {
      primaryRelease.resolve();
      await Promise.allSettled([openPrimaryRequest]);
      await consumer.analytics.onApplicationShutdown();
    }
  });

  it('rejects empty names and named global visibility', () => {
    expect(() => DrizzleModule.forRoot({ database: {}, name: '   ' })).toThrow(
      'DrizzleModule name must be a non-empty string when provided.',
    );
    expect(() => DrizzleModule.forRoot({ database: {}, global: true, name: 'analytics' })).toThrow(
      'Named Drizzle registrations are scoped and cannot be registered globally.',
    );
    expect(() => DrizzleModule.forRootAsync({
      global: true,
      name: 'analytics',
      useFactory: () => ({ database: {} }),
    })).toThrow('Named Drizzle registrations are scoped and cannot be registered globally.');

  });

  it('rejects duplicate normalized static named registrations before startup', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRoot({ database: {}, name: 'analytics' }),
        DrizzleModule.forRoot({ database: {}, name: ' analytics ' }),
      ],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      'Duplicate @fluojs/drizzle registration identity "analytics".',
    );
  });

  it('rejects duplicate async names before either factory or disposal hook runs', async () => {
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    const firstFactory = vi.fn(async () => ({ database: {}, dispose: firstDispose }));
    const secondFactory = vi.fn(async () => ({ database: {}, dispose: secondDispose }));

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        DrizzleModule.forRootAsync({ name: 'analytics', useFactory: firstFactory }),
        DrizzleModule.forRootAsync({ name: ' analytics ', useFactory: secondFactory }),
      ],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      'Duplicate @fluojs/drizzle registration identity "analytics".',
    );
    expect(firstFactory).not.toHaveBeenCalled();
    expect(secondFactory).not.toHaveBeenCalled();
    expect(firstDispose).not.toHaveBeenCalled();
    expect(secondDispose).not.toHaveBeenCalled();
  });
});
