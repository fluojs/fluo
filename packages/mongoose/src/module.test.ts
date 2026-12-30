import { setImmediate } from 'node:timers/promises';
import { Inject, Module } from '@fluojs/core';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import {
  createMongoosePlatformStatusSnapshot,
  MONGOOSE_CONNECTION,
  MONGOOSE_OPTIONS,
  MongooseConnection,
  MongooseModule,
} from './index.js';
import type { MongooseConnectionLike, MongooseSessionLike } from './types.js';

function createFakeSession(events: string[]): MongooseSessionLike {
  return {
    startTransaction() {
      events.push('transaction:start');
    },
    commitTransaction() {
      events.push('transaction:commit');
    },
    abortTransaction() {
      events.push('transaction:abort');
    },
    endSession() {
      events.push('session:end');
    },
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type ModelOnlyConnection = {
  model(name: string): { readonly resolved: string };
};

describe('@fluojs/mongoose', () => {
  it('exposes current connection, session, and transaction callbacks with optional disposal', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    @Inject(MongooseConnection)
    class UserService {
      constructor(private readonly conn: MongooseConnection<typeof connection>) {}

      async create(email: string) {
        return this.conn.transaction(async () => {
          const current = this.conn.current();
          const currentSession = this.conn.currentSession();

          events.push(`tx:create:${email}`);
          events.push(`session:${currentSession !== undefined}`);

          return { connection: current === connection, email };
        });
      }

      async findById(id: string) {
        events.push(`root:find:${id}`);
        return { id };
      }
    }

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose(current) {
        events.push(`dispose:${current === connection}`);
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
      providers: [UserService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(UserService);

    try {
      await expect(service.findById('user-1')).resolves.toEqual({ id: 'user-1' });
      await expect(service.create('ada@example.com')).resolves.toEqual({ connection: true, email: 'ada@example.com' });

      expect(events).toEqual([
        'root:find:user-1',
        'connection:startSession',
        'transaction:start',
        'tx:create:ada@example.com',
        'session:true',
        'transaction:commit',
        'session:end',
      ]);
    } finally {
      await app.close();
    }

    expect(events).toEqual([
      'root:find:user-1',
      'connection:startSession',
      'transaction:start',
      'tx:create:ada@example.com',
      'session:true',
      'transaction:commit',
      'session:end',
      'dispose:true',
    ]);
  });

  it('supports manual defineModule composition via MongooseModule.forRoot imports', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({ connection });

    class ManualMongooseModule {}

    defineModule(ManualMongooseModule, {
      exports: [MongooseConnection],
      imports: [mongooseModule],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [ManualMongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);
    const rawConnection = await app.container.resolve(MONGOOSE_CONNECTION);
    const moduleOptions = await app.container.resolve<{ strictTransactions: boolean }>(MONGOOSE_OPTIONS);

    try {
      expect(mongoose).toBeInstanceOf(MongooseConnection);
      expect(rawConnection).toBe(connection);
      expect(moduleOptions).toEqual({ strictTransactions: false });

      await expect(mongoose.transaction(async () => 'ok')).resolves.toBe('ok');
      expect(events).toEqual(['connection:startSession', 'transaction:start', 'transaction:commit', 'session:end']);
    } finally {
      await app.close();
    }
  });

  it('scopes ambient model facades to MongooseConnection.model without mutating the raw connection', async () => {
    const events: string[] = [];
    const firstSession = createFakeSession(events);
    const secondSession = createFakeSession(events);
    const createSessions: Array<{ source: string; session: MongooseSessionLike | undefined }> = [];
    let sessionCount = 0;

    const UserModel = {
      async create(_docs: unknown[], options?: { session?: MongooseSessionLike }) {
        createSessions.push({ source: 'create', session: options?.session });

        return [];
      },
    };

    const connection = {
      model(_name: string) {
        return UserModel;
      },
      async startSession() {
        sessionCount += 1;

        return sessionCount === 1 ? firstSession : secondSession;
      },
    };
    const originalModel = connection.model;
    const firstConnection = new MongooseConnection(connection);
    const secondConnection = new MongooseConnection(connection);

    expect(connection.model).toBe(originalModel);

    await firstConnection.transaction(async () => {
      const RawUser = firstConnection.current().model('User');
      await RawUser.create([{ name: 'Raw' }]);

      const FirstUser = firstConnection.model('User') as typeof UserModel;
      await FirstUser.create([{ name: 'Ada' }]);

      await secondConnection.transaction(async () => {
        const SecondUser = secondConnection.model('User') as typeof UserModel;
        await SecondUser.create([{ name: 'Grace' }]);
      });
    });

    expect(createSessions).toEqual([
      { source: 'create', session: undefined },
      { source: 'create', session: firstSession },
      { source: 'create', session: secondSession },
    ]);
    expect(connection.model).toBe(originalModel);
  });

  it('merges ambient sessions into projection-aware find and findOne options', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);
    const calls: Array<{
      filter: unknown;
      options: { session?: MongooseSessionLike } | undefined;
      projection: unknown;
      type: 'find' | 'findOne';
    }> = [];

    const UserModel = {
      find(filter?: unknown, projection?: unknown, options?: { session?: MongooseSessionLike }) {
        calls.push({ filter, options, projection, type: 'find' });

        return [];
      },
      findOne(filter?: unknown, projection?: unknown, options?: { session?: MongooseSessionLike }) {
        calls.push({ filter, options, projection, type: 'findOne' });

        return null;
      },
    };

    const connection = {
      model(_name: string) {
        return UserModel;
      },
      async startSession() {
        return session;
      },
    };
    const mongoose = new MongooseConnection(connection);

    await mongoose.transaction(async () => {
      const User = mongoose.model('User') as typeof UserModel;

      User.find({ status: 'active' });
      User.findOne({ _id: 'user-1' });
    });

    expect(calls).toEqual([
      {
        filter: { status: 'active' },
        options: { session },
        projection: undefined,
        type: 'find',
      },
      {
        filter: { _id: 'user-1' },
        options: { session },
        projection: undefined,
        type: 'findOne',
      },
    ]);
  });

  it('rolls back open request transactions before dispose on shutdown', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const openTransaction = mongoose.requestTransaction(async () => new Promise<never>(() => undefined));

    await app.close();

    await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'transaction:abort',
      'session:end',
      'dispose',
    ]);
  });

  it('waits for async request session cleanup before dispose on shutdown', async () => {
    const events: string[] = [];
    let resolveEndSessionStarted!: () => void;
    let resolveEndSession!: () => void;
    const endSessionStarted = new Promise<void>((resolve) => {
      resolveEndSessionStarted = resolve;
    });
    const endSessionDeferred = new Promise<void>((resolve) => {
      resolveEndSession = resolve;
    });

    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
      },
      async commitTransaction() {
        events.push('transaction:commit');
      },
      async endSession() {
        events.push('session:end:start');
        resolveEndSessionStarted();
        await endSessionDeferred;
        events.push('session:end:done');
      },
      async startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const openTransaction = mongoose.requestTransaction(async () => new Promise<never>(() => undefined));
    const openTransactionResult = expect(openTransaction).rejects.toThrow(
      'Application shutdown interrupted an open request transaction.',
    );
    const closePromise = app.close();

    await endSessionStarted;

    expect(events).toEqual(['connection:startSession', 'transaction:start', 'transaction:abort', 'session:end:start']);

    resolveEndSession();

    await closePromise;
    await openTransactionResult;

    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'transaction:abort',
      'session:end:start',
      'session:end:done',
      'dispose',
    ]);
  });

  it('waits for the original request callback before aborting its session and disposing the connection', async () => {
    const events: string[] = [];
    let releaseWork!: () => void;
    let resolveWorkStarted!: () => void;
    const workReleased = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });
    const workStarted = new Promise<void>((resolve) => {
      resolveWorkStarted = resolve;
    });
    const session = createFakeSession(events);
    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };
    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, { imports: [mongooseModule] });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);
    const controller = new AbortController();
    const requestTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work:start');
      resolveWorkStarted();
      await workReleased;
      events.push('request:work:end');
      return 'late-result';
    }, controller.signal);
    const requestTransactionResult = expect(requestTransaction).rejects.toThrow('request aborted during work');

    await workStarted;
    controller.abort(new Error('request aborted during work'));
    const closePromise = app.close();

    try {
      await vi.waitFor(() => {
        expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
          details: {
            activeRequestTransactions: 1,
            activeSessions: 1,
            lifecycleState: 'shutting-down',
          },
        });
      });
      expect(events).toEqual(['connection:startSession', 'transaction:start', 'request:work:start']);
    } finally {
      releaseWork();
      await Promise.allSettled([requestTransaction, closePromise]);
    }

    await requestTransactionResult;
    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'request:work:start',
      'request:work:end',
      'transaction:abort',
      'session:end',
      'dispose',
    ]);
  });

  it('reports lifecycle status while shutdown drains request transaction sessions', async () => {
    const events: string[] = [];
    let resolveRequestStarted!: () => void;
    let releaseRequestWork!: () => void;
    let resolveEndSessionStarted!: () => void;
    let resolveEndSession!: () => void;

    const requestStarted = new Promise<void>((resolve) => {
      resolveRequestStarted = resolve;
    });
    const requestWorkReleased = new Promise<void>((resolve) => {
      releaseRequestWork = resolve;
    });
    const endSessionStarted = new Promise<void>((resolve) => {
      resolveEndSessionStarted = resolve;
    });
    const endSessionDeferred = new Promise<void>((resolve) => {
      resolveEndSession = resolve;
    });

    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
      },
      commitTransaction() {
        events.push('transaction:commit');
      },
      async endSession() {
        events.push('session:end:start');
        resolveEndSessionStarted();
        await endSessionDeferred;
        events.push('session:end:done');
      },
      startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const openTransaction = mongoose.requestTransaction(async () => {
      events.push('request:open');
      resolveRequestStarted();
      await requestWorkReleased;
      events.push('request:done');
      return 'late-result';
    });
    const openTransactionResult = expect(openTransaction).rejects.toThrow(
      'Application shutdown interrupted an open request transaction.',
    );

    await requestStarted;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 1,
        lifecycleState: 'ready',
      },
      health: { status: 'healthy' },
      readiness: { status: 'ready' },
    });

    const closePromise = app.close();
    await vi.waitFor(() => {
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 1,
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        },
      });
    });
    expect(events).toEqual(['connection:startSession', 'transaction:start', 'request:open']);

    releaseRequestWork();
    await endSessionStarted;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 1,
        lifecycleState: 'shutting-down',
      },
      health: { status: 'degraded' },
      readiness: { status: 'not-ready' },
    });

    resolveEndSession();

    await closePromise;
    await openTransactionResult;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 0,
        lifecycleState: 'stopped',
      },
      health: { status: 'unhealthy' },
      readiness: { status: 'not-ready' },
    });
    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'request:open',
      'request:done',
      'transaction:abort',
      'session:end:start',
      'session:end:done',
      'dispose',
    ]);
  });

  it('registers concrete model-only connections without connection type assertions', async () => {
    const events: string[] = [];
    const modelReceivers: unknown[] = [];

    type ConcreteModelOnlyConnection = {
      model(name: string): { readonly resolved: string };
    };

    const connection: ConcreteModelOnlyConnection = {
      model(name) {
        modelReceivers.push(this);
        events.push(`model:${name}`);
        return { resolved: `model:${name}` };
      },
    };

    const direct = new MongooseConnection(connection, undefined, { strictTransactions: false });

    await expect(direct.transaction(async () => 'direct-fallback')).resolves.toBe('direct-fallback');
    await expect(direct.requestTransaction(async () => 'direct-request')).resolves.toBe('direct-request');
    expect(direct.current()).toBe(connection);
    expect(direct.model('User')).toEqual({ resolved: 'model:User' });
    expect(direct.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        sessionStrategy: 'none',
        supportsConnectionTransaction: false,
        supportsStartSession: false,
      },
      readiness: { status: 'ready' },
    });

    const mongooseModule = MongooseModule.forRoot({
      connection,
      dispose(disposed) {
        events.push(`dispose:${disposed === connection}`);
      },
    });

    class AppModule {}

    defineModule(AppModule, { imports: [mongooseModule] });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<ConcreteModelOnlyConnection>);

    try {
      await expect(mongoose.transaction(async () => 'module-fallback')).resolves.toBe('module-fallback');
      await expect(mongoose.requestTransaction(async () => 'module-request')).resolves.toBe('module-request');
      expect(mongoose.current()).toBe(connection);
      expect(mongoose.model('Article')).toEqual({ resolved: 'model:Article' });
    } finally {
      await app.close();
    }

    const asyncModule = MongooseModule.forRootAsync({
      useFactory: () => Promise.resolve({ connection }),
    });

    class AsyncAppModule {}

    defineModule(AsyncAppModule, { imports: [asyncModule] });

    const asyncApp = await FluoFactory.create(AsyncAppModule);
    const asyncMongoose = await asyncApp.container.resolve(MongooseConnection<ConcreteModelOnlyConnection>);

    try {
      await expect(asyncMongoose.transaction(async () => 'async-fallback')).resolves.toBe('async-fallback');
      expect(asyncMongoose.current()).toBe(connection);
    } finally {
      await asyncApp.close();
    }

    expect(events).toEqual(['model:User', 'model:Article', 'dispose:true']);
    expect(modelReceivers).toEqual([connection, connection]);
  });

  it('defaults strictTransactions to false for sync and async module entrypoints', async () => {
    const connection: ModelOnlyConnection = {
      model(name) {
        return { resolved: `model:${name}` };
      },
    };

    const SyncModule = MongooseModule.forRoot({
      connection,
    });

    class SyncAppModule {}

    defineModule(SyncAppModule, {
      imports: [SyncModule],
    });

    const syncApp = await FluoFactory.create(SyncAppModule);
    const syncMongoose = await syncApp.container.resolve(MongooseConnection<typeof connection>);
    const syncOptions = await syncApp.container.resolve<{ strictTransactions: boolean }>(MONGOOSE_OPTIONS);

    await expect(syncMongoose.transaction(async () => 'sync-fallback')).resolves.toBe('sync-fallback');
    await expect(syncMongoose.requestTransaction(async () => 'sync-request-fallback')).resolves.toBe(
      'sync-request-fallback',
    );
    expect(syncOptions).toEqual({ strictTransactions: false });
    expect(syncMongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        sessionStrategy: 'none',
        strictTransactions: false,
        supportsStartSession: false,
      },
      health: { status: 'healthy' },
      readiness: { critical: true, status: 'ready' },
    });

    await syncApp.close();

    const AsyncModule = MongooseModule.forRootAsync({
      useFactory: () => ({
        connection,
      }),
    });

    class AsyncAppModule {}

    defineModule(AsyncAppModule, {
      imports: [AsyncModule],
    });

    const asyncApp = await FluoFactory.create(AsyncAppModule);
    const asyncMongoose = await asyncApp.container.resolve(MongooseConnection<typeof connection>);
    const asyncOptions = await asyncApp.container.resolve<{ strictTransactions: boolean }>(MONGOOSE_OPTIONS);

    await expect(asyncMongoose.transaction(async () => 'async-fallback')).resolves.toBe('async-fallback');
    await expect(asyncMongoose.requestTransaction(async () => 'async-request-fallback')).resolves.toBe(
      'async-request-fallback',
    );
    expect(asyncOptions).toEqual({ strictTransactions: false });
    expect(asyncMongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        sessionStrategy: 'none',
        strictTransactions: false,
        supportsStartSession: false,
      },
      health: { status: 'healthy' },
      readiness: { critical: true, status: 'ready' },
    });

    await asyncApp.close();
  });

  it('awaits async dispose hooks registered through module entrypoints', async () => {
    const events: string[] = [];
    const connection: ModelOnlyConnection = {
      model(name) {
        return { resolved: `model:${name}` };
      },
    };
    let signalDisposeStarted!: () => void;
    let releaseDispose!: () => void;

    const disposeStarted = new Promise<void>((resolve) => {
      signalDisposeStarted = resolve;
    });
    const disposeReleased = new Promise<void>((resolve) => {
      releaseDispose = resolve;
    });

    const mongooseModule = MongooseModule.forRootAsync({
      useFactory: async () => ({
        connection,
        dispose: async () => {
          events.push('dispose:start');
          signalDisposeStarted();
          await disposeReleased;
          events.push('dispose:end');
        },
      }),
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);

    const closePromise = app.close();

    await disposeStarted;
    expect(events).toEqual(['dispose:start']);

    releaseDispose();

    await closePromise;

    expect(events).toEqual(['dispose:start', 'dispose:end']);
  });

  it('enforces strictTransactions for sync and async module builders', async () => {
    const events: string[] = [];
    const connection: ModelOnlyConnection = {
      model(name) {
        return { resolved: `model:${name}` };
      },
    };

    const StrictSyncModule = MongooseModule.forRoot<ModelOnlyConnection>({
      connection,
      strictTransactions: true,
    });

    class StrictSyncAppModule {}

    defineModule(StrictSyncAppModule, {
      imports: [StrictSyncModule],
    });

    const syncApp = await FluoFactory.create(StrictSyncAppModule);
    const syncMongoose = await syncApp.container.resolve(MongooseConnection<typeof connection>);

    await expect(
      syncMongoose.transaction(async () => {
        events.push('sync-callback-ran');
        return 'ok';
      }),
    ).rejects.toThrow('Transaction not supported: Mongoose connection does not implement startSession.');
    expect(events).toEqual([]);

    await syncApp.close();

    const StrictAsyncModule = MongooseModule.forRootAsync({
      useFactory: () => ({
        connection,
        strictTransactions: true,
      }),
    });

    class StrictAsyncAppModule {}

    defineModule(StrictAsyncAppModule, {
      imports: [StrictAsyncModule],
    });

    const asyncApp = await FluoFactory.create(StrictAsyncAppModule);
    const asyncMongoose = await asyncApp.container.resolve(MongooseConnection<typeof connection>);

    await expect(
      asyncMongoose.requestTransaction(async () => {
        events.push('async-callback-ran');
        return 'ok';
      }),
    ).rejects.toThrow('Transaction not supported: Mongoose connection does not implement startSession.');
    expect(events).toEqual([]);

    await asyncApp.close();
  });

  it('allows strictTransactions when connection.transaction owns the session boundary', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);
    const connection: MongooseConnectionLike = {
      async transaction<T>(fn: (currentSession: MongooseSessionLike) => Promise<T>) {
        events.push('connection:transaction');
        return fn(session);
      },
    };

    const mongoose = new MongooseConnection(connection, undefined, { strictTransactions: true });

    await expect(mongoose.transaction(async () => mongoose.currentSession())).resolves.toBe(session);
    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        sessionStrategy: 'explicit-session',
        strictTransactions: true,
        supportsConnectionTransaction: true,
        supportsStartSession: false,
      },
      readiness: { status: 'ready' },
    });
    expect(events).toEqual(['connection:transaction']);
  });

  it('rejects missing Mongoose connection handles from sync and async registration', async () => {
    const invalidConnection = null as unknown as MongooseConnectionLike;

    expect(() => MongooseModule.forRoot({ connection: invalidConnection })).toThrow(
      'MongooseModule requires a connection option.',
    );

    const mongooseModule = MongooseModule.forRootAsync({
      useFactory: () => ({ connection: invalidConnection }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [mongooseModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('MongooseModule requires a connection option.');
  });

  it('runs nested request and service transactions through a single session boundary', async () => {
    let sessionCalls = 0;
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        sessionCalls += 1;
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(mongoose.requestTransaction(async () => mongoose.transaction(async () => 'ok'))).resolves.toBe('ok');
    expect(sessionCalls).toBe(1);
  });

  it('tracks nested request transactions inside manual transactions through shutdown abort', async () => {
    const events: string[] = [];
    let resolveRequestStarted!: () => void;
    let releaseRequestWork!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      resolveRequestStarted = resolve;
    });
    const requestWorkReleased = new Promise<void>((resolve) => {
      releaseRequestWork = resolve;
    });
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const openTransaction = mongoose.transaction(() =>
      mongoose.requestTransaction(async () => {
        events.push('request:open');
        resolveRequestStarted();
        await requestWorkReleased;
        events.push('request:done');
        return 'late-result';
      }),
    );
    const openTransactionResult = expect(openTransaction).rejects.toThrow(
      'Application shutdown interrupted an open request transaction.',
    );

    await requestStarted;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 1,
        activeSessions: 1,
        lifecycleState: 'ready',
      },
    });

    const closePromise = app.close();
    await vi.waitFor(() => {
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 1,
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        },
      });
    });
    expect(events).not.toContain('transaction:abort');
    expect(events).not.toContain('dispose');

    releaseRequestWork();

    await openTransactionResult;
    await closePromise;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 0,
        activeSessions: 0,
        lifecycleState: 'stopped',
      },
    });
    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'request:open',
      'request:done',
      'transaction:abort',
      'session:end',
      'dispose',
    ]);
  });

  it('keeps completed nested request transactions visible until the outer manual transaction settles', async () => {
    const events: string[] = [];
    const transactionReleased = deferred<void>();
    const saveReleased = deferred<void>();
    const ownerClosed = deferred<void>();
    const nestedRequest = deferred<{ result: Promise<string> }>();
    const saveCompleted = deferred<void>();
    const session = createFakeSession(events);
    let savedSession: MongooseSessionLike | undefined;
    let sessionAfterClose: Promise<MongooseSessionLike | undefined> | undefined;
    const document = {
      async save(options?: { session?: MongooseSessionLike }) {
        savedSession = options?.session;
        return document;
      },
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    const outerTransaction = mongoose.transaction(async () => {
      let save: Promise<unknown> | undefined;
      const result = mongoose.requestTransaction(async () => {
        save = saveReleased.promise.then(() => mongoose.transaction(() => mongoose.saveDocument(document)));
        sessionAfterClose = ownerClosed.promise.then(() => mongoose.currentSession());
        return 'request-result';
      });
      nestedRequest.resolve({ result });
      await result;
      saveReleased.resolve();
      try {
        await save;
      } catch (error) {
        // Keep the missing-session regression at the native save assertion below.
        if (
          !(
            error instanceof Error && error.message === 'Mongoose document saves require an active transaction session.'
          )
        ) {
          throw error;
        }
      } finally {
        saveCompleted.resolve();
      }
      await transactionReleased.promise;
      return 'outer-result';
    });
    const outerOutcome = Promise.allSettled([outerTransaction]);

    try {
      const { result } = await nestedRequest.promise;
      await expect(result).resolves.toBe('request-result');
      await saveCompleted.promise;
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 1,
          activeSessions: 1,
        },
      });
      expect(events).toEqual(['connection:startSession', 'transaction:start']);
    } finally {
      transactionReleased.resolve();
      await outerOutcome;
      ownerClosed.resolve();
      await sessionAfterClose;
    }

    await expect(outerTransaction).resolves.toBe('outer-result');
    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 0,
        activeSessions: 0,
      },
    });
    expect(events).toEqual(['connection:startSession', 'transaction:start', 'transaction:commit', 'session:end']);
    await expect(sessionAfterClose).resolves.toBeUndefined();
    expect(savedSession).toBe(session);
  });

  it.each(['manual', 'delegated'])(
    'drains nested request work before %s abort and shutdown after an independent parent failure',
    async (mode) => {
      const events: string[] = [];
      const session = createFakeSession(events);
      let savedSession: MongooseSessionLike | undefined;
      let saveFailure: { reason: unknown } | undefined;
      const document = {
        async save(options?: { session?: MongooseSessionLike }) {
          savedSession = options?.session;
          return document;
        },
      };
      const childStarted = deferred<MongooseSessionLike | undefined>();
      const releaseChild = deferred<void>();
      const finishParentWork = deferred<void>();
      const parentFailure = new Error('non-database parent work failed');
      const requests = deferred<{
        childOutcome: Promise<PromiseSettledResult<string>[]>;
        sibling: Promise<MongooseSessionLike | undefined>;
      }>();
      const connection: MongooseConnectionLike = {
        async startSession() {
          events.push('connection:startSession');
          return session;
        },
      };
      if (mode === 'delegated') {
        connection.transaction = async (fn) => {
          events.push('connection:transaction');
          await session.startTransaction();
          try {
            const result = await fn(session);
            await session.commitTransaction();
            return result;
          } catch (error) {
            await session.abortTransaction();
            throw error;
          } finally {
            await session.endSession();
          }
        };
      }
      const mongoose = new MongooseConnection(connection, () => {
        events.push('dispose');
      });

      const outer = mongoose.transaction(async () => {
        const child = mongoose.requestTransaction(async () => {
          childStarted.resolve(mongoose.currentSession());
          await releaseChild.promise;
          await mongoose.saveDocument(document).catch((reason: unknown) => {
            saveFailure = { reason };
          });
          events.push('child:settled');
          return 'child-result';
        });
        const sibling = mongoose.requestTransaction(async () => mongoose.currentSession());
        requests.resolve({ childOutcome: Promise.allSettled([child]), sibling });
        await finishParentWork.promise;
        throw parentFailure;
      });
      const outerOutcome = Promise.allSettled([outer]);
      const startEvents = [
        mode === 'manual' ? 'connection:startSession' : 'connection:transaction',
        'transaction:start',
      ];

      try {
        const { childOutcome, sibling } = await requests.promise;
        // Fail without stranding either gate if a sibling is incorrectly serialized.
        const nextTurn = setImmediate();
        expect(await Promise.race([sibling, nextTurn])).toBe(session);
        expect(await Promise.race([childStarted.promise, nextTurn])).toBe(session);
        expect(mongoose.createPlatformStatusSnapshot().details).toMatchObject({
          activeRequestTransactions: 2,
          activeSessions: 1,
        });

        finishParentWork.resolve();
        const shutdown = Promise.allSettled([mongoose.onApplicationShutdown()]);
        // Flush the parent's rejection and any runnable native cleanup while the child is still gated.
        await setImmediate();
        expect([...events]).toEqual(startEvents);
        expect(mongoose.createPlatformStatusSnapshot().details).toMatchObject({
          activeRequestTransactions: 2,
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        });

        releaseChild.resolve();
        expect(await childOutcome).toMatchObject([
          {
            status: 'rejected',
            reason: {
              name: 'AbortError',
              message: 'Application shutdown interrupted an open request transaction.',
            },
          },
        ]);
        await expect(outer).rejects.toBe(parentFailure);
        expect(await shutdown).toEqual([{ status: 'fulfilled', value: undefined }]);
        expect(events).toEqual([...startEvents, 'child:settled', 'transaction:abort', 'session:end', 'dispose']);
        expect(mongoose.createPlatformStatusSnapshot().details).toMatchObject({
          activeRequestTransactions: 0,
          activeSessions: 0,
          lifecycleState: 'stopped',
        });
        // Shutdown masks the callback's save rejection with the public AbortError.
        // Let the missing-session regression fail at the native session assertion only.
        if (
          saveFailure &&
          !(
            saveFailure.reason instanceof Error &&
            saveFailure.reason.message === 'Mongoose document saves require an active transaction session.'
          )
        ) {
          throw saveFailure.reason;
        }
        expect(savedSession).toBe(session);
      } finally {
        finishParentWork.resolve();
        releaseChild.resolve();
        await outerOutcome;
      }
    },
  );

  it.each(['manual', 'delegated'])(
    'rejects new boundaries from a draining nested request in a %s transaction without shutdown',
    async (mode) => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const acquireSession = vi.fn(() => createFakeSession(events)).mockReturnValueOnce(session);
      const connection: MongooseConnectionLike = { startSession: async () => acquireSession() };
      if (mode === 'delegated') {
        connection.transaction = async (fn) => {
          const acquired = acquireSession();
          await acquired.startTransaction();
          try {
            const result = await fn(acquired);
            await acquired.commitTransaction();
            return result;
          } catch (error) {
            await acquired.abortTransaction();
            throw error;
          } finally {
            await acquired.endSession();
          }
        };
      }

      const mongoose = new MongooseConnection(connection);
      const childStarted = deferred<void>();
      const releaseChild = deferred<void>();
      const failParent = deferred<void>();
      const parentFailure = new Error('independent parent work failed');
      const newCallback = vi.fn(async () => undefined);
      let childOutcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      let ambient: MongooseSessionLike | undefined;

      const outer = mongoose.transaction(async () => {
        childOutcome = Promise.allSettled([
          mongoose.requestTransaction(async () => {
            childStarted.resolve();
            await releaseChild.promise;
            const attempts = await Promise.allSettled([
              mongoose.transaction(newCallback),
              mongoose.requestTransaction(newCallback),
            ]);
            ambient = mongoose.currentSession();
            return attempts;
          }),
        ]);
        await failParent.promise;
        throw parentFailure;
      });
      const outerOutcome = Promise.allSettled([outer]);

      try {
        await Promise.race([childStarted.promise, outerOutcome]);
        failParent.resolve();
        // Let the parent rejection close admission while the child is still gated.
        await setImmediate();
        expect(events).toEqual(['transaction:start']);
        expect(mongoose.createPlatformStatusSnapshot().details.lifecycleState).toBe('ready');

        releaseChild.resolve();
        await expect(outer).rejects.toBe(parentFailure);
        await expect(childOutcome).resolves.toEqual([
          {
            status: 'fulfilled',
            value: [
              { status: 'rejected', reason: expect.any(Error) },
              { status: 'rejected', reason: expect.any(Error) },
            ],
          },
        ]);
        expect(ambient).toBe(session);
        expect(acquireSession).toHaveBeenCalledTimes(1);
        expect(newCallback).not.toHaveBeenCalled();
        expect(events).toEqual(['transaction:start', 'transaction:abort', 'session:end']);
        expect(mongoose.createPlatformStatusSnapshot().details).toMatchObject({
          activeRequestTransactions: 0,
          activeSessions: 0,
        });
      } finally {
        failParent.resolve();
        releaseChild.resolve();
        await outerOutcome;
        await childOutcome;
      }
    },
  );

  it.each(['manual', 'delegated'])(
    'keeps the admitted child session after synchronous parent failure in a %s transaction',
    async (mode) => {
      const events: string[] = [];
      const session = createFakeSession(events);
      const acquireSession = vi.fn(() => createFakeSession(events)).mockReturnValueOnce(session);
      const create = vi.fn((_docs: unknown[], _options?: { session?: MongooseSessionLike }) => []);
      const connection: MongooseConnectionLike = {
        startSession: async () => acquireSession(),
        model: () => ({ create }),
      };
      if (mode === 'delegated') {
        connection.transaction = async (fn) => {
          const acquired = acquireSession();
          await acquired.startTransaction();
          try {
            const result = await fn(acquired);
            await acquired.commitTransaction();
            return result;
          } catch (error) {
            await acquired.abortTransaction();
            throw error;
          } finally {
            await acquired.endSession();
          }
        };
      }
      const mongoose = new MongooseConnection(connection);
      const parentFailure = new Error('synchronous non-database parent failure');
      const newCallback = vi.fn(async () => {});
      let savedSession: MongooseSessionLike | undefined;
      const document = {
        async save(options?: { session?: MongooseSessionLike }) {
          savedSession = options?.session;
          return document;
        },
      };
      const docs = [{ name: 'Ada' }];
      let child: Promise<PromiseSettledResult<void>[]> | undefined;

      const outer = mongoose.transaction(() => {
        const retainedCreate = mongoose.model('User').create;
        child = mongoose.requestTransaction(async () => {
          try {
            await mongoose.saveDocument(document);
          } catch (error) {
            // Let the old head fail at the native save assertion, not at the wrapper error.
            if (
              !(
                error instanceof Error &&
                error.message === 'Mongoose document saves require an active transaction session.'
              )
            ) {
              throw error;
            }
          }
          retainedCreate(docs);
          return Promise.allSettled([mongoose.transaction(newCallback), mongoose.requestTransaction(newCallback)]);
        });
        void Promise.allSettled([child]);
        throw parentFailure;
      });
      await Promise.allSettled([outer]);
      const attempts = await child;

      expect(savedSession).toBe(session);
      expect(create).toHaveBeenCalledExactlyOnceWith(docs, { session });
      const drainingError = expect.objectContaining({
        message: 'Mongoose transactions are unavailable while an owning transaction drains a nested request.',
      });
      expect(attempts).toEqual([
        { status: 'rejected', reason: drainingError },
        { status: 'rejected', reason: drainingError },
      ]);
      expect(acquireSession).toHaveBeenCalledTimes(1);
      expect(newCallback).not.toHaveBeenCalled();
      await expect(outer).rejects.toBe(parentFailure);
      expect(events).toEqual(['transaction:start', 'transaction:abort', 'session:end']);
      expect(mongoose.createPlatformStatusSnapshot().details).toMatchObject({
        activeRequestTransactions: 0,
        activeSessions: 0,
      });
    },
  );

  it('uses Mongoose connection.transaction when available without overriding explicit session flow', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
      async transaction(fn) {
        events.push('connection:transaction:start');
        try {
          return await fn(session);
        } finally {
          events.push('connection:transaction:end');
          await session.endSession();
        }
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(
      mongoose.transaction(async () => {
        events.push(`session:${mongoose.currentSession() === session}`);
        return 'ok';
      }),
    ).resolves.toBe('ok');

    expect(events).toEqual([
      'connection:transaction:start',
      'session:true',
      'connection:transaction:end',
      'session:end',
    ]);
    expect(events).not.toContain('connection:startSession');
  });

  it('aborts requestTransaction while waiting for manual session acquisition', async () => {
    const events: string[] = [];
    const controller = new AbortController();
    let resolveSession!: () => void;
    let resolveSessionEndStarted!: () => void;
    let releaseSessionEnd!: () => void;
    let resolveSessionEnded!: () => void;
    const sessionReady = new Promise<void>((resolve) => {
      resolveSession = resolve;
    });
    const sessionEnded = new Promise<void>((resolve) => {
      resolveSessionEnded = resolve;
    });
    const sessionEndStarted = new Promise<void>((resolve) => {
      resolveSessionEndStarted = resolve;
    });
    const sessionEndReleased = new Promise<void>((resolve) => {
      releaseSessionEnd = resolve;
    });
    const session = createFakeSession(events);
    session.endSession = async () => {
      events.push('session:end:start');
      resolveSessionEndStarted();
      await sessionEndReleased;
      events.push('session:end:done');
      resolveSessionEnded();
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession:start');
        await sessionReady;
        events.push('connection:startSession:end');
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push('dispose');
    });
    const requestTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work');
      return 'ok';
    }, controller.signal);

    const observed = Promise.allSettled([requestTransaction]);
    let shutdown: Promise<void> | undefined;
    try {
      controller.abort(new Error('client aborted during session acquisition'));
      await expect(requestTransaction).rejects.toThrow('client aborted during session acquisition');
      expect(events).toEqual(['connection:startSession:start']);
      shutdown = mongoose.onApplicationShutdown();
      expect(events).not.toContain('dispose');

      resolveSession();
      await sessionEndStarted;
      expect(events).toEqual(['connection:startSession:start', 'connection:startSession:end', 'session:end:start']);
      releaseSessionEnd();
      await sessionEnded;
      await shutdown;
      expect(events).toEqual([
        'connection:startSession:start',
        'connection:startSession:end',
        'session:end:start',
        'session:end:done',
        'dispose',
      ]);
    } finally {
      resolveSession();
      releaseSessionEnd();
      await Promise.allSettled([observed, shutdown ?? mongoose.onApplicationShutdown()]);
    }
  });

  it('aborts requestTransaction while waiting for delegated connection.transaction startup', async () => {
    const events: string[] = [];
    const controller = new AbortController();
    let resolveTransaction!: () => void;
    const transactionReady = new Promise<void>((resolve) => {
      resolveTransaction = resolve;
    });
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async transaction(fn) {
        events.push('connection:transaction:start');
        await transactionReady;
        try {
          return await fn(session);
        } finally {
          await session.endSession();
          events.push('connection:transaction:cleanup');
        }
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push('dispose');
    });
    const requestTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work');
      return 'ok';
    }, controller.signal);

    const observed = Promise.allSettled([requestTransaction]);
    let shutdown: Promise<void> | undefined;
    try {
      controller.abort(new Error('client aborted during delegated transaction startup'));
      await expect(requestTransaction).rejects.toThrow('client aborted during delegated transaction startup');
      expect(events).toEqual(['connection:transaction:start']);
      shutdown = mongoose.onApplicationShutdown();
      expect(events).not.toContain('dispose');
      resolveTransaction();
      await shutdown;
      expect(events).toEqual([
        'connection:transaction:start',
        'session:end',
        'connection:transaction:cleanup',
        'dispose',
      ]);
    } finally {
      resolveTransaction();
      await Promise.allSettled([observed, shutdown ?? mongoose.onApplicationShutdown()]);
    }
  });

  it('skips late delegated request callbacks and finishes delegated cleanup after startup abort', async () => {
    const events: string[] = [];
    const controller = new AbortController();
    let resolveTransaction!: () => void;
    let resolveEndSessionStarted!: () => void;
    let resolveEndSession!: () => void;
    let resolveEndSessionDone!: () => void;
    const transactionReady = new Promise<void>((resolve) => {
      resolveTransaction = resolve;
    });
    const endSessionStarted = new Promise<void>((resolve) => {
      resolveEndSessionStarted = resolve;
    });
    const endSessionDeferred = new Promise<void>((resolve) => {
      resolveEndSession = resolve;
    });
    const endSessionDone = new Promise<void>((resolve) => {
      resolveEndSessionDone = resolve;
    });
    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
      },
      commitTransaction() {
        events.push('transaction:commit');
      },
      async endSession() {
        events.push('session:end:start');
        resolveEndSessionStarted();
        await endSessionDeferred;
        events.push('session:end:done');
        resolveEndSessionDone();
      },
      startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async transaction(fn) {
        events.push('connection:transaction:start');
        await transactionReady;
        await session.startTransaction();

        try {
          const result = await fn(session);
          await session.commitTransaction();

          return result;
        } catch (error) {
          await session.abortTransaction();
          throw error;
        } finally {
          await session.endSession();
        }
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push('dispose');
    });
    const requestTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work');

      return 'ok';
    }, controller.signal);

    const observed = Promise.allSettled([requestTransaction]);
    let shutdown: Promise<void> | undefined;
    try {
      controller.abort(new Error('client aborted during delegated transaction startup'));
      await expect(requestTransaction).rejects.toThrow('client aborted during delegated transaction startup');
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 0,
          activeSessions: 1,
        },
      });
      expect(events).toEqual(['connection:transaction:start']);
      shutdown = mongoose.onApplicationShutdown();

      resolveTransaction();
      await endSessionStarted;
      expect(events).toEqual([
        'connection:transaction:start',
        'transaction:start',
        'transaction:abort',
        'session:end:start',
      ]);

      resolveEndSession();
      await endSessionDone;
      await shutdown;
      expect(events).toEqual([
        'connection:transaction:start',
        'transaction:start',
        'transaction:abort',
        'session:end:start',
        'session:end:done',
        'dispose',
      ]);
      expect(events).not.toContain('request:work');
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 0,
          activeSessions: 0,
        },
      });
    } finally {
      resolveTransaction();
      resolveEndSession();
      await Promise.allSettled([observed, shutdown ?? mongoose.onApplicationShutdown()]);
    }
  });

  it('tracks delegated startup before same-turn shutdown snapshots lifecycle work', async () => {
    const events: string[] = [];
    let releaseTransactionStartup!: () => void;
    const transactionStartupReleased = new Promise<void>((resolve) => {
      releaseTransactionStartup = resolve;
    });
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async transaction(fn) {
        events.push('connection:transaction:start');
        await transactionStartupReleased;

        try {
          return await fn(session);
        } finally {
          await session.endSession();
          events.push('connection:transaction:cleanup');
        }
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push('dispose');
    });
    const requestTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work');
      return 'late-result';
    });
    const shutdownPromise = mongoose.onApplicationShutdown();

    try {
      await expect(requestTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await Promise.resolve();

      expect(events).toEqual(['connection:transaction:start']);
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        },
      });
    } finally {
      releaseTransactionStartup();
      await Promise.allSettled([requestTransaction, shutdownPromise]);
    }

    expect(events).toEqual([
      'connection:transaction:start',
      'session:end',
      'connection:transaction:cleanup',
      'dispose',
    ]);
  });

  it('keeps manual transaction shutdown ownership through deferred session acquisition', async () => {
    const events: string[] = [];
    let releaseSessionAcquisition!: () => void;
    let resolveCallbackStarted!: () => void;
    let releaseCallback!: () => void;
    const sessionAcquisitionReleased = new Promise<void>((resolve) => {
      releaseSessionAcquisition = resolve;
    });
    const callbackStarted = new Promise<void>((resolve) => {
      resolveCallbackStarted = resolve;
    });
    const callbackReleased = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    const session = createFakeSession(events);
    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession:start');
        await sessionAcquisitionReleased;
        events.push('connection:startSession:end');
        return session;
      },
    };
    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push('dispose');
    });

    const transaction = mongoose.transaction(async () => {
      events.push('transaction:callback:start');
      resolveCallbackStarted();
      await callbackReleased;
      events.push('transaction:callback:end');
      return 'transaction-result';
    });
    const shutdown = mongoose.onApplicationShutdown();

    const observed = Promise.allSettled([transaction, shutdown]);
    try {
      releaseSessionAcquisition();
      await callbackStarted;
      expect(events).not.toContain('dispose');

      releaseCallback();
      await expect(transaction).resolves.toBe('transaction-result');
      await shutdown;
      expect(events).toEqual([
        'connection:startSession:start',
        'connection:startSession:end',
        'transaction:start',
        'transaction:callback:start',
        'transaction:callback:end',
        'transaction:commit',
        'session:end',
        'dispose',
      ]);
    } finally {
      releaseSessionAcquisition();
      releaseCallback();
      await observed;
    }
  });

  it('preserves fail-open request abort results until callback settlement releases shutdown ownership', async () => {
    const events: string[] = [];
    const controller = new AbortController();
    let resolveCallbackStarted!: () => void;
    let releaseCallback!: () => void;
    const callbackStarted = new Promise<void>((resolve) => {
      resolveCallbackStarted = resolve;
    });
    const callbackReleased = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    const connection: ModelOnlyConnection = {
      model(name) {
        return { resolved: `model:${name}` };
      },
    };
    const mongoose = new MongooseConnection<typeof connection>(connection, () => {
      events.push(
        `dispose:activeRequests=${mongoose.createPlatformStatusSnapshot().details.activeRequestTransactions}`,
      );
    });

    const request = mongoose.requestTransaction(async () => {
      events.push('request:callback:start');
      resolveCallbackStarted();
      await callbackReleased;
      events.push('request:callback:end');
      return 'request-result';
    }, controller.signal);
    await callbackStarted;

    const shutdown = mongoose.onApplicationShutdown();
    const requestResult = expect(request).rejects.toThrow(
      'Application shutdown interrupted an open request transaction.',
    );
    expect(events).toEqual(['request:callback:start']);

    releaseCallback();

    await requestResult;
    await shutdown;

    expect(events).toEqual(['request:callback:start', 'request:callback:end', 'dispose:activeRequests=0']);
  });

  it('rejects new manual and request transactions after shutdown begins', async () => {
    const events: string[] = [];
    let resolveDisposeStarted!: () => void;
    let resolveDispose!: () => void;
    const disposeStarted = new Promise<void>((resolve) => {
      resolveDisposeStarted = resolve;
    });
    const disposeReady = new Promise<void>((resolve) => {
      resolveDispose = resolve;
    });
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      async dispose() {
        events.push('dispose:start');
        resolveDisposeStarted();
        await disposeReady;
        events.push('dispose:end');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const closePromise = app.close();
    await disposeStarted;

    await expect(mongoose.transaction(async () => 'late-manual')).rejects.toThrow(
      'Mongoose transactions are unavailable during application shutdown.',
    );
    await expect(mongoose.requestTransaction(async () => 'late-request')).rejects.toThrow(
      'Mongoose transactions are unavailable during application shutdown.',
    );
    expect(events).toEqual(['dispose:start']);

    resolveDispose();
    await closePromise;
    expect(events).toEqual(['dispose:start', 'dispose:end']);
  });

  it('checks shutdown before reusing an ambient manual transaction session', async () => {
    const events: string[] = [];
    let resolveTransactionStarted!: () => void;
    let releaseTransaction!: () => void;
    const transactionStarted = new Promise<void>((resolve) => {
      resolveTransactionStarted = resolve;
    });
    const transactionReleased = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const transaction = mongoose.transaction(async () => {
      resolveTransactionStarted();
      await transactionReleased;

      await expect(mongoose.transaction(async () => 'late-reuse')).rejects.toThrow(
        'Mongoose transactions are unavailable during application shutdown.',
      );
    });

    await transactionStarted;
    const closePromise = app.close();

    await vi.waitFor(() => {
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        },
      });
    });

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeSessions: 1,
        lifecycleState: 'shutting-down',
      },
    });

    releaseTransaction();

    await transaction;
    await closePromise;

    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'transaction:commit',
      'session:end',
      'dispose',
    ]);
  });

  it('waits for connection.transaction request session cleanup before dispose on shutdown', async () => {
    const events: string[] = [];
    let releaseRequestWork!: () => void;
    let resolveRequestStarted!: () => void;
    let resolveEndSessionStarted!: () => void;
    let resolveEndSession!: () => void;
    const requestWorkReleased = new Promise<void>((resolve) => {
      releaseRequestWork = resolve;
    });
    const requestStarted = new Promise<void>((resolve) => {
      resolveRequestStarted = resolve;
    });
    const endSessionStarted = new Promise<void>((resolve) => {
      resolveEndSessionStarted = resolve;
    });
    const endSessionDeferred = new Promise<void>((resolve) => {
      resolveEndSession = resolve;
    });

    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
      },
      commitTransaction() {
        events.push('transaction:commit');
      },
      async endSession() {
        events.push('session:end:start');
        resolveEndSessionStarted();
        await endSessionDeferred;
        events.push('session:end:done');
      },
      startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async transaction(fn) {
        events.push('connection:transaction:start');
        await session.startTransaction();
        try {
          const result = await fn(session);
          await session.commitTransaction();
          return result;
        } catch (error) {
          await session.abortTransaction();
          throw error;
        } finally {
          await session.endSession();
        }
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const openTransaction = mongoose.requestTransaction(async () => {
      events.push('request:work:start');
      resolveRequestStarted();
      await requestWorkReleased;
      events.push('request:work:end');
      return 'late-result';
    });
    const openTransactionResult = expect(openTransaction).rejects.toThrow(
      'Application shutdown interrupted an open request transaction.',
    );
    await requestStarted;
    const closePromise = app.close();

    await vi.waitFor(() => {
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeRequestTransactions: 1,
          activeSessions: 1,
          lifecycleState: 'shutting-down',
        },
      });
    });
    expect(events).toEqual(['connection:transaction:start', 'transaction:start', 'request:work:start']);

    releaseRequestWork();
    await endSessionStarted;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 1,
        activeSessions: 1,
        lifecycleState: 'shutting-down',
      },
    });
    expect(events).toEqual([
      'connection:transaction:start',
      'transaction:start',
      'request:work:start',
      'request:work:end',
      'transaction:abort',
      'session:end:start',
    ]);

    resolveEndSession();

    await closePromise;
    await openTransactionResult;

    expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
      details: {
        activeRequestTransactions: 0,
        activeSessions: 0,
        lifecycleState: 'stopped',
      },
    });

    expect(events).toEqual([
      'connection:transaction:start',
      'transaction:start',
      'request:work:start',
      'request:work:end',
      'transaction:abort',
      'session:end:start',
      'session:end:done',
      'dispose',
    ]);
  });

  it('handles transaction abort on error', async () => {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(
      mongoose.transaction(async () => {
        events.push('tx:work');
        throw new Error('transaction failed');
      }),
    ).rejects.toThrow('transaction failed');

    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'tx:work',
      'transaction:abort',
      'session:end',
    ]);
  });

  it('preserves the commit failure when abort cleanup also fails', async () => {
    const events: string[] = [];
    const commitError = new Error('commit failed');
    const abortError = new Error('abort failed');
    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
        throw abortError;
      },
      commitTransaction() {
        events.push('transaction:commit');
        throw commitError;
      },
      endSession() {
        events.push('session:end');
      },
      startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(
      mongoose.transaction(async () => {
        events.push('tx:work');
        return 'ok';
      }),
    ).rejects.toBe(commitError);

    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'tx:work',
      'transaction:commit',
      'transaction:abort',
      'session:end',
    ]);
  });

  it('ends the session even when abort cleanup throws after a transaction error', async () => {
    const events: string[] = [];
    const abortError = new Error('abort failed');
    const session: MongooseSessionLike = {
      abortTransaction() {
        events.push('transaction:abort');
        throw abortError;
      },
      commitTransaction() {
        events.push('transaction:commit');
      },
      endSession() {
        events.push('session:end');
      },
      startTransaction() {
        events.push('transaction:start');
      },
    };

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(
      mongoose.transaction(async () => {
        events.push('tx:work');
        throw new Error('transaction failed');
      }),
    ).rejects.toThrow('transaction failed');

    expect(events).toEqual([
      'connection:startSession',
      'transaction:start',
      'tx:work',
      'transaction:abort',
      'session:end',
    ]);
  });

  it('handles connection without startSession gracefully', async () => {
    const events: string[] = [];

    const connection: ModelOnlyConnection = {
      model(name) {
        events.push(`model:${name}`);
        return { resolved: `model:${name}` };
      },
    };

    const mongoose = new MongooseConnection<typeof connection>(connection);

    await expect(
      mongoose.transaction(async () => {
        events.push('tx:work');
        return 'ok';
      }),
    ).resolves.toBe('ok');

    expect(events).toEqual(['tx:work']);
  });

  it('waits for fail-open manual transaction callbacks before dispose on shutdown', async () => {
    const events: string[] = [];
    let releaseTransaction!: () => void;
    const transactionReleased = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });

    const connection: ModelOnlyConnection = {
      model(name) {
        return { resolved: `model:${name}` };
      },
    };

    const mongooseModule = MongooseModule.forRoot<typeof connection>({
      connection,
      dispose() {
        events.push('dispose');
      },
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const mongoose = await app.container.resolve(MongooseConnection<typeof connection>);

    const transaction = mongoose.transaction(async () => {
      events.push('tx:start');
      await transactionReleased;
      events.push('tx:end');
      return 'ok';
    });

    const closePromise = app.close();

    await vi.waitFor(() => {
      expect(mongoose.createPlatformStatusSnapshot()).toMatchObject({
        details: {
          activeSessions: 0,
          lifecycleState: 'shutting-down',
          sessionStrategy: 'none',
        },
      });
    });
    expect(events).not.toContain('dispose');

    releaseTransaction();

    await expect(transaction).resolves.toBe('ok');
    await closePromise;

    expect(events).toEqual(['tx:start', 'tx:end', 'dispose']);
  });

  it('reports ownership/readiness/health semantics in platform snapshot shape', () => {
    const snapshot = createMongoosePlatformStatusSnapshot({
      activeRequestTransactions: 1,
      activeSessions: 0,
      hasActiveSession: false,
      lifecycleState: 'ready',
      strictTransactions: false,
      supportsConnectionTransaction: false,
      supportsStartSession: true,
    });

    expect(snapshot.ownership).toEqual({ externallyManaged: true, ownsResources: false });
    expect(snapshot.readiness).toEqual({ critical: true, status: 'ready' });
    expect(snapshot.health).toEqual({ status: 'healthy' });
    expect(snapshot.details).toMatchObject({
      activeRequestTransactions: 1,
      sessionStrategy: 'explicit-session',
      transactionContext: 'als',
    });
  });

  it('marks strict transaction mismatch as not-ready', () => {
    const snapshot = createMongoosePlatformStatusSnapshot({
      activeRequestTransactions: 0,
      activeSessions: 0,
      hasActiveSession: false,
      lifecycleState: 'ready',
      strictTransactions: true,
      supportsConnectionTransaction: false,
      supportsStartSession: false,
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.readiness.reason).toContain('strictTransactions');
    expect(snapshot.health.status).toBe('healthy');
  });

  it('marks shutdown state as not-ready and degraded health', () => {
    const snapshot = createMongoosePlatformStatusSnapshot({
      activeRequestTransactions: 0,
      activeSessions: 0,
      hasActiveSession: false,
      lifecycleState: 'shutting-down',
      strictTransactions: false,
      supportsConnectionTransaction: false,
      supportsStartSession: true,
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.health.status).toBe('degraded');
  });
});

describe('MongooseModule.forRootAsync', () => {
  function makeFakeConnection() {
    const events: string[] = [];
    const session = createFakeSession(events);

    const connection: MongooseConnectionLike = {
      async startSession() {
        events.push('connection:startSession');
        return session;
      },
    };

    return { connection, events, session };
  }

  it('makes forRootAsync({ global: true }) providers visible to sibling modules', async () => {
    const { connection } = makeFakeConnection();

    @Inject(MongooseConnection)
    class ConsumerService {
      constructor(readonly mongoose: MongooseConnection<typeof connection>) {}

      currentConnection() {
        return this.mongoose.current();
      }
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      exports: [ConsumerService],
      providers: [ConsumerService],
    });

    const mongooseModule = MongooseModule.forRootAsync<typeof connection>({
      global: true,
      useFactory: () => ({ connection }),
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [mongooseModule, FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const consumer = await app.container.resolve(ConsumerService);

    try {
      expect(consumer.currentConnection()).toBe(connection);
    } finally {
      await app.close();
    }
  });

  it('factory receives injected token and resolves MongooseConnection', async () => {
    const { connection, events } = makeFakeConnection();

    class ConfigService {
      readonly url = 'mongodb://localhost/test';
    }

    @Module({ global: true })
    @Module({ providers: [ConfigService], exports: [ConfigService] })
    class ConfigModule {}

    const factory = vi.fn().mockResolvedValue({ connection });

    const mongooseModule = MongooseModule.forRootAsync<typeof connection>({
      inject: [ConfigService],
      useFactory: factory,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [ConfigModule, mongooseModule],
    });

    const app = await FluoFactory.create(AppModule);
    const conn = await app.container.resolve(MongooseConnection);

    try {
      expect(factory).toHaveBeenCalledOnce();
      expect(factory.mock.calls[0][0]).toBeInstanceOf(ConfigService);

      void conn;
      void events;
    } finally {
      await app.close();
    }
  });

  it('factory returning a promise resolves the connection correctly', async () => {
    const { connection } = makeFakeConnection();

    const mongooseModule = MongooseModule.forRootAsync<typeof connection>({
      useFactory: () => Promise.resolve({ connection }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [mongooseModule] });

    const app = await FluoFactory.create(AppModule);
    const conn = await app.container.resolve(MongooseConnection);

    try {
      expect(conn).toBeInstanceOf(MongooseConnection);
    } finally {
      await app.close();
    }
  });

  it('resolves async options independently for each application container', async () => {
    type AsyncIsolationConnection = MongooseConnectionLike & { id: string };

    const factoryEvents: string[] = [];
    let factoryCalls = 0;

    const mongooseModule = MongooseModule.forRootAsync<AsyncIsolationConnection>({
      useFactory: () => {
        factoryCalls += 1;
        const id = `connection-${factoryCalls}`;
        factoryEvents.push(`factory:${id}`);

        return {
          connection: {
            id,
            async startSession() {
              factoryEvents.push(`startSession:${id}`);
              return createFakeSession(factoryEvents);
            },
          },
          dispose(connection: AsyncIsolationConnection) {
            factoryEvents.push(`dispose:${connection.id}`);
          },
        };
      },
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, { imports: [mongooseModule] });
    defineModule(SecondAppModule, { imports: [mongooseModule] });

    const firstApp = await FluoFactory.create(FirstAppModule);
    const firstConnection = await firstApp.container.resolve<AsyncIsolationConnection>(MONGOOSE_CONNECTION);
    const firstMongoose = await firstApp.container.resolve(MongooseConnection);

    const secondApp = await FluoFactory.create(SecondAppModule);
    const secondConnection = await secondApp.container.resolve<AsyncIsolationConnection>(MONGOOSE_CONNECTION);
    const secondMongoose = await secondApp.container.resolve(MongooseConnection);

    expect(firstConnection).not.toBe(secondConnection);
    expect(firstMongoose).not.toBe(secondMongoose);
    expect(firstConnection.id).toBe('connection-1');
    expect(secondConnection.id).toBe('connection-2');
    expect(factoryEvents).toEqual(['factory:connection-1', 'factory:connection-2']);

    await expect(firstMongoose.transaction(async () => 'first')).resolves.toBe('first');
    await expect(secondMongoose.transaction(async () => 'second')).resolves.toBe('second');
    await firstApp.close();
    await secondApp.close();

    expect(factoryEvents).toEqual([
      'factory:connection-1',
      'factory:connection-2',
      'startSession:connection-1',
      'transaction:start',
      'transaction:commit',
      'session:end',
      'startSession:connection-2',
      'transaction:start',
      'transaction:commit',
      'session:end',
      'dispose:connection-1',
      'dispose:connection-2',
    ]);
  });

  it('propagates factory errors during module initialization', async () => {
    const mongooseModule = MongooseModule.forRootAsync({
      useFactory: () => Promise.reject(new Error('mongo config fetch failed')),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [mongooseModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('mongo config fetch failed');
  });
});
