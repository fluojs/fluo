import { Inject, Module } from '@fluojs/core';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import {
  createPrismaPlatformStatusSnapshot,
  getPrismaClientToken,
  getPrismaOptionsToken,
  getPrismaServiceToken,
  PRISMA_CLIENT,
  PRISMA_OPTIONS,
  PrismaModule,
  PrismaService,
  Transaction,
  type PrismaServiceFacade,
  type PrismaTransactionClient,
} from './index.js';

type Assert<T extends true> = T;
type IsEqual<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type GeneratedTransactionClient = {
  user: {
    findUnique(args: { where: { id: string } }): Promise<{ id: string } | null>;
  };
};

type GeneratedPrismaClient = {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
  $transaction<T>(
    callback: (transactionClient: GeneratedTransactionClient) => Promise<T>,
    options?: { isolationLevel?: 'Serializable' },
  ): Promise<T>;
  user: {
    findUnique(args: { where: { id: string } }): Promise<{ id: string } | null>;
  };
};

type InferredPrismaService = PrismaService<GeneratedPrismaClient>;
type InferredPrismaServiceFacade = PrismaServiceFacade<GeneratedPrismaClient>;
type InferredCurrentHandle = ReturnType<InferredPrismaService['current']>;
type InferredTransactionHandle = PrismaTransactionClient<GeneratedPrismaClient>;
type InferredFacadeFindUniqueResult = ReturnType<InferredPrismaServiceFacade['user']['findUnique']>;
type StaticPrismaModuleDefinition = ReturnType<typeof PrismaModule.forRoot<GeneratedPrismaClient>>['definition'];
type AsyncPrismaModuleDefinition = ReturnType<typeof PrismaModule.forRootAsync<GeneratedPrismaClient>>['definition'];

type _PrismaServiceCurrentInference = Assert<
  IsEqual<InferredCurrentHandle, GeneratedPrismaClient | GeneratedTransactionClient>
>;
type _PrismaTransactionClientInference = Assert<IsEqual<InferredTransactionHandle, GeneratedTransactionClient>>;
type _PrismaServiceFacadeDelegateInference = Assert<
  IsEqual<InferredFacadeFindUniqueResult, Promise<{ id: string } | null>>
>;
type _StaticPrismaModuleDefinitionCompatibility = Assert<
  StaticPrismaModuleDefinition extends Parameters<typeof Module>[0] | undefined ? true : false
>;
type _AsyncPrismaModuleDefinitionCompatibility = Assert<
  AsyncPrismaModuleDefinition extends Parameters<typeof Module>[0] | undefined ? true : false
>;

const prismaServiceCurrentInferenceChecked: _PrismaServiceCurrentInference = true;
const prismaTransactionClientInferenceChecked: _PrismaTransactionClientInference = true;
const prismaServiceFacadeDelegateInferenceChecked: _PrismaServiceFacadeDelegateInference = true;
const staticPrismaModuleDefinitionCompatibilityChecked: _StaticPrismaModuleDefinitionCompatibility = true;
const asyncPrismaModuleDefinitionCompatibilityChecked: _AsyncPrismaModuleDefinitionCompatibility = true;

void prismaServiceCurrentInferenceChecked;
void prismaTransactionClientInferenceChecked;
void prismaServiceFacadeDelegateInferenceChecked;
void staticPrismaModuleDefinitionCompatibilityChecked;
void asyncPrismaModuleDefinitionCompatibilityChecked;

type ObservableTransactionBoundary = {
  settled: PromiseLike<void>;
};

function isObservableTransactionBoundary(value: unknown): value is ObservableTransactionBoundary {
  if (typeof value !== 'object' || value === null || !('settled' in value)) {
    return false;
  }

  const { settled } = value;

  return typeof settled === 'object' && settled !== null && 'then' in settled;
}

function observeActiveTransactionBoundaryDrain(prisma: object) {
  const activeTransactionBoundaries = Reflect.get(prisma, 'activeTransactionBoundaries');

  if (!(activeTransactionBoundaries instanceof Set) || activeTransactionBoundaries.size !== 1) {
    throw new Error('Expected exactly one active transaction boundary before shutdown.');
  }

  const [activeTransactionBoundary] = activeTransactionBoundaries;

  if (!isObservableTransactionBoundary(activeTransactionBoundary)) {
    throw new Error('Expected the active transaction boundary to expose its settlement promise.');
  }

  let markDrainStarted!: () => void;
  const drainStarted = new Promise<void>((resolve) => {
    markDrainStarted = resolve;
  });
  const settled = activeTransactionBoundary.settled;

  activeTransactionBoundary.settled = new Proxy(settled, {
    get(target, property) {
      if (property === 'then') {
        return (...args: Parameters<PromiseLike<void>['then']>) => {
          markDrainStarted();
          return target.then(...args);
        };
      }

      return Reflect.get(target, property);
    },
  });

  return {
    drainStarted,
    restore() {
      activeTransactionBoundary.settled = settled;
    },
  };
}

describe('@fluojs/prisma', () => {
  it('preserves distinct static and async module definition names', () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const staticModule = PrismaModule.forRoot({ client });
    const asyncModule = PrismaModule.forRootAsync({
      useFactory: () => ({ client }),
    });

    expect(staticModule.name).toBe('PrismaRootModuleDefinition');
    expect(asyncModule.name).toBe('PrismaAsyncModuleDefinition');
  });

  it('connects, reuses transaction-scoped handles, and disconnects through lifecycle hooks', async () => {
    const events: string[] = [];
    const transactionClient = {
      kind: 'transaction',
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
        },
        async findUnique(input: { where: { id: string } }) {
          events.push(`tx:find:${input.where.id}`);
          return { id: input.where.id };
        },
      },
    };
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        events.push('transaction:start');
        const result = await callback(transactionClient);
        events.push('transaction:end');
        return result;
      },
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`root:create:${input.data.email}`);
          return { email: input.data.email, id: 'root-user' };
        },
        async findUnique(input: { where: { id: string } }) {
          events.push(`root:find:${input.where.id}`);
          return { id: input.where.id };
        },
      },
    };

    @Inject(PrismaService)
    class UserService {
      constructor(private readonly prisma: PrismaService<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.transaction(async () => {
          const current = this.prisma.current();

          return current.user.create({ data: { email } });
        });
      }

      async findById(id: string) {
        const current = this.prisma.current();

        return current.user.findUnique({ where: { id } });
      }
    }

    const prismaModule = PrismaModule.forRoot<typeof client, typeof transactionClient>({ client });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
      providers: [UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);

      expect(events).toEqual(['connect']);
      await expect(service.findById('user-1')).resolves.toEqual({ id: 'user-1' });
      await expect(service.create('ada@example.com')).resolves.toEqual({
        email: 'ada@example.com',
        id: 'tx-user',
      });

      expect(events).toEqual([
        'connect',
        'root:find:user-1',
        'transaction:start',
        'tx:create:ada@example.com',
        'transaction:end',
      ]);
    } finally {
      await app.close();
    }

    expect(events).toEqual([
      'connect',
      'root:find:user-1',
      'transaction:start',
      'tx:create:ada@example.com',
      'transaction:end',
      'disconnect',
    ]);
  });

  it('forwards same-named serviceOptions delegates through the injected facade', async () => {
    const rootDelegateCalls: Array<{ label: string; receiver: unknown }> = [];
    const transactionDelegateCalls: Array<{ label: string; receiver: unknown }> = [];
    const transactionClient = {
      serviceOptions(label: string) {
        transactionDelegateCalls.push({ label, receiver: this });
        return { scope: 'transaction' };
      },
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
      serviceOptions(label: string) {
        rootDelegateCalls.push({ label, receiver: this });
        return { scope: 'root' };
      },
      transaction: vi.fn(() => 'client-owned-transaction-property'),
    };

    @Inject(PrismaService)
    class OptionsDelegateRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      currentHandle() {
        return this.prisma.current();
      }

      readOutsideBoundary(label: string) {
        return this.prisma.serviceOptions(label);
      }

      async readInsideBoundary() {
        return this.prisma.transaction(async () => ({
          current: this.prisma.current(),
          value: await this.prisma.serviceOptions('inside'),
        }));
      }
    }

    const prismaModule = PrismaModule.forRoot<typeof client, typeof transactionClient>({ client });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
      providers: [OptionsDelegateRepository],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const repository = await app.container.resolve(OptionsDelegateRepository);

      expect(repository.currentHandle()).toBe(client);
      expect(repository.readOutsideBoundary('outside')).toEqual({ scope: 'root' });
      expect(rootDelegateCalls).toEqual([{ label: 'outside', receiver: client }]);
      expect(transactionDelegateCalls).toEqual([]);

      const inside = await repository.readInsideBoundary();
      expect(inside.current).toBe(transactionClient);
      expect(inside.value).toEqual({ scope: 'transaction' });
      expect(transactionDelegateCalls).toEqual([{ label: 'inside', receiver: transactionClient }]);
      expect(rootDelegateCalls).toEqual([{ label: 'outside', receiver: client }]);

      expect(client.transaction).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('supports manual defineModule composition via PrismaModule.forRoot imports', async () => {
    const events: string[] = [];
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
    };

    const prismaModule = PrismaModule.forRoot({ client });

    class ManualPrismaModule {}

    defineModule(ManualPrismaModule, {
      exports: [PrismaService],
      imports: [prismaModule],
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [ManualPrismaModule],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const prisma = await app.container.resolve(PrismaService<typeof client>);
      const prismaByToken = await app.container.resolve(getPrismaServiceToken());
      const rawClient = await app.container.resolve(PRISMA_CLIENT);
      const moduleOptions = await app.container.resolve(PRISMA_OPTIONS);

      expect(prisma).toBeInstanceOf(PrismaService);
      expect(prismaByToken).toBe(prisma);
      expect(rawClient).toBe(client);
      expect(moduleOptions).toEqual({ strictTransactions: false });
      expect(events).toEqual(['connect']);
    } finally {
      await app.close();
    }

    expect(events).toEqual(['connect', 'disconnect']);
  });

  it('resolves distinct named Prisma clients from the same container', async () => {
    const usersClient = {
      async $connect() {},
      async $disconnect() {},
      user: {
        async findUnique() {
          return { id: 'user-1' };
        },
      },
    };
    const analyticsClient = {
      async $connect() {},
      async $disconnect() {},
      report: {
        async findUnique() {
          return { id: 'report-1' };
        },
      },
    };

    @Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
    class MultiClientProbe {
      constructor(
        readonly users: PrismaService<typeof usersClient>,
        readonly analytics: PrismaService<typeof analyticsClient>,
      ) {}
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRoot({ name: 'analytics', client: analyticsClient }),
      ],
      providers: [MultiClientProbe],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const probe = await app.container.resolve(MultiClientProbe);

      expect(probe.users).not.toBe(probe.analytics);
      expect(await app.container.resolve(getPrismaClientToken('users'))).toBe(usersClient);
      expect(await app.container.resolve(getPrismaClientToken('analytics'))).toBe(analyticsClient);
      expect(await app.container.resolve(getPrismaOptionsToken('users'))).toEqual({ strictTransactions: false });
      expect(await app.container.resolve(getPrismaOptionsToken('analytics'))).toEqual({ strictTransactions: false });
    } finally {
      await app.close();
    }
  });

  it('normalizes Prisma registration names before creating public tokens', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ name: '  users  ', client })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      expect(await app.container.resolve(getPrismaClientToken('users'))).toBe(client);
      expect(await app.container.resolve(getPrismaOptionsToken(' users '))).toEqual({ strictTransactions: false });
    } finally {
      await app.close();
    }
  });

  it('rejects blank names and missing Prisma clients at registration', () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    expect(() => PrismaModule.forRoot({ name: '   ', client })).toThrow(
      'PrismaModule name must be a non-empty string when provided.',
    );
    expect(() => PrismaModule.forRoot({ client: null as unknown as typeof client })).toThrow(
      'PrismaModule requires a client option.',
    );
  });

  it('keeps named client lifecycle hooks isolated per registration', async () => {
    const events: string[] = [];
    const usersClient = {
      async $connect() {
        events.push('users:connect');
      },
      async $disconnect() {
        events.push('users:disconnect');
      },
    };
    const analyticsClient = {
      async $connect() {
        events.push('analytics:connect');
      },
      async $disconnect() {
        events.push('analytics:disconnect');
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRoot({ name: 'analytics', client: analyticsClient }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      expect(events).toEqual(['users:connect', 'analytics:connect']);
    } finally {
      await app.close();
    }

    expect(events.slice(0, 2)).toEqual(['users:connect', 'analytics:connect']);
    expect(events.slice(2).sort()).toEqual(['analytics:disconnect', 'users:disconnect']);
  });

  it('isolates transaction contexts between named Prisma services', async () => {
    const events: string[] = [];
    const usersTransactionClient = { kind: 'users-transaction' as const };
    const analyticsTransactionClient = { kind: 'analytics-transaction' as const };
    const usersClient = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof usersTransactionClient) => Promise<T>) {
        events.push('users:transaction:start');
        const result = await callback(usersTransactionClient);
        events.push('users:transaction:end');
        return result;
      },
    };
    const analyticsClient = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof analyticsTransactionClient) => Promise<T>) {
        events.push('analytics:transaction:start');
        const result = await callback(analyticsTransactionClient);
        events.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
    class MultiClientTransactions {
      constructor(
        readonly users: PrismaService<typeof usersClient, typeof usersTransactionClient>,
        readonly analytics: PrismaService<typeof analyticsClient, typeof analyticsTransactionClient>,
      ) {}

      async run() {
        return Promise.all([
          this.users.transaction(async () => this.users.current()),
          this.analytics.transaction(async () => this.analytics.current()),
        ]);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRootAsync({
          name: 'analytics',
          useFactory: () => ({ client: analyticsClient }),
        }),
      ],
      providers: [MultiClientTransactions],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const transactions = await app.container.resolve(MultiClientTransactions);
      const [usersCurrent, analyticsCurrent] = await transactions.run();

      expect(usersCurrent).toBe(usersTransactionClient);
      expect(analyticsCurrent).toBe(analyticsTransactionClient);
      expect(usersCurrent).not.toBe(analyticsCurrent);
      expect(events).toEqual([
        'users:transaction:start',
        'analytics:transaction:start',
        'users:transaction:end',
        'analytics:transaction:end',
      ]);
    } finally {
      await app.close();
    }
  });

  it('resolves AsyncLocalStorage through process.getBuiltinModule when globalThis does not expose it', async () => {
    const host = globalThis as typeof globalThis & { AsyncLocalStorage?: unknown };
    const originalAsyncLocalStorage = host.AsyncLocalStorage;
    const originalGetBuiltinModule = process.getBuiltinModule.bind(process);
    const getBuiltinModuleSpy = vi.spyOn(process, 'getBuiltinModule').mockImplementation(((id: string) => {
      return originalGetBuiltinModule(id as never);
    }) as typeof process.getBuiltinModule);
    const transactionClient = { kind: 'transaction' as const };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    host.AsyncLocalStorage = undefined;

    try {
      const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
      await prisma.onModuleInit();

      await expect(prisma.transaction(async () => prisma.current())).resolves.toBe(transactionClient);
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ transactionContext: 'als' });
      expect(getBuiltinModuleSpy).toHaveBeenCalledWith('node:async_hooks');
    } finally {
      if (originalAsyncLocalStorage === undefined) {
        delete host.AsyncLocalStorage;
      } else {
        host.AsyncLocalStorage = originalAsyncLocalStorage;
      }

      getBuiltinModuleSpy.mockRestore();
    }
  });

  it('rejects transaction boundaries instead of using a synchronous context fallback when ALS is unavailable', async () => {
    const host = globalThis as typeof globalThis & { AsyncLocalStorage?: unknown };
    const originalAsyncLocalStorage = host.AsyncLocalStorage;
    const originalGetBuiltinModule = process.getBuiltinModule.bind(process);
    const getBuiltinModuleSpy = vi.spyOn(process, 'getBuiltinModule').mockImplementation(((id: string) => {
      if (id === 'node:async_hooks') {
        return {};
      }

      return originalGetBuiltinModule(id as never);
    }) as typeof process.getBuiltinModule);
    let transactionCalls = 0;
    const transactionClient = { kind: 'transaction' as const };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionClient);
      },
    };

    host.AsyncLocalStorage = undefined;

    try {
      const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
      await prisma.onModuleInit();

      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ transactionContext: 'unavailable' });
      expect(prisma.createPlatformStatusSnapshot().readiness).toEqual({
        critical: true,
        reason: 'Prisma transaction context requires AsyncLocalStorage support from the host runtime.',
        status: 'not-ready',
      });
      await expect(prisma.transaction(async () => prisma.current())).rejects.toThrow(
        'Prisma transaction context requires AsyncLocalStorage support from the host runtime.',
      );
      await expect(prisma.requestTransaction(async () => prisma.current())).rejects.toThrow(
        'Prisma transaction context requires AsyncLocalStorage support from the host runtime.',
      );
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });
      expect(transactionCalls).toBe(0);
    } finally {
      if (originalAsyncLocalStorage === undefined) {
        delete host.AsyncLocalStorage;
      } else {
        host.AsyncLocalStorage = originalAsyncLocalStorage;
      }

      getBuiltinModuleSpy.mockRestore();
    }
  });

  it('executes transaction and request callbacks directly and stays ready without ALS or a native runner in non-strict mode', async () => {
    const originalAsyncLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'AsyncLocalStorage');
    const getBuiltinModuleSpy = vi.spyOn(process, 'getBuiltinModule').mockReturnValue(undefined);
    const client = {
      async $connect() {},
      async $disconnect() {},
      async read(value: string) {
        return { value };
      },
    };

    Reflect.set(globalThis, 'AsyncLocalStorage', undefined);

    try {
      const prisma = new PrismaService(client);
      await prisma.onModuleInit();

      const snapshot = prisma.createPlatformStatusSnapshot();
      const transactionResult = await prisma.transaction(async () => prisma.current().read('manual'));
      const requestResult = await prisma.requestTransaction(async () => prisma.current().read('request'));

      expect(snapshot.details).toMatchObject({
        strictTransactions: false,
        supportsTransaction: false,
        transactionContext: 'unavailable',
      });
      expect(snapshot.readiness).toEqual({ critical: true, status: 'ready' });
      expect(transactionResult).toEqual({ value: 'manual' });
      expect(requestResult).toEqual({ value: 'request' });
    } finally {
      if (originalAsyncLocalStorage) {
        Object.defineProperty(globalThis, 'AsyncLocalStorage', originalAsyncLocalStorage);
      } else {
        Reflect.deleteProperty(globalThis, 'AsyncLocalStorage');
      }

      getBuiltinModuleSpy.mockRestore();
    }
  });

  it('treats throwing AsyncLocalStorage host lookup as unavailable transaction context', async () => {
    const host = globalThis as typeof globalThis & { AsyncLocalStorage?: unknown };
    const originalAsyncLocalStorage = host.AsyncLocalStorage;
    const getBuiltinModuleSpy = vi.spyOn(process, 'getBuiltinModule').mockImplementation(((id: string) => {
      if (id === 'node:async_hooks') {
        throw new Error('builtin lookup blocked');
      }

      return undefined;
    }) as typeof process.getBuiltinModule);
    const transactionClient = { kind: 'transaction' as const };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    host.AsyncLocalStorage = undefined;

    try {
      const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
      await prisma.onModuleInit();

      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ transactionContext: 'unavailable' });
      expect(prisma.createPlatformStatusSnapshot().readiness).toEqual({
        critical: true,
        reason: 'Prisma transaction context requires AsyncLocalStorage support from the host runtime.',
        status: 'not-ready',
      });
      await expect(prisma.transaction(async () => prisma.current())).rejects.toThrow(
        'Prisma transaction context requires AsyncLocalStorage support from the host runtime.',
      );
    } finally {
      if (originalAsyncLocalStorage === undefined) {
        delete host.AsyncLocalStorage;
      } else {
        host.AsyncLocalStorage = originalAsyncLocalStorage;
      }

      getBuiltinModuleSpy.mockRestore();
    }
  });

  it('rolls back open request transactions before disconnect on shutdown', async () => {
    const events: string[] = [];
    const transactionClient = {};
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionClient);
        } catch (error) {
          events.push('transaction:rollback');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const prismaModule = PrismaModule.forRoot<typeof client, typeof transactionClient>({ client });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
    });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService<typeof client, typeof transactionClient>);

    const openTransaction = prisma.requestTransaction(async () => new Promise<never>(() => undefined));

    await app.close();

    await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
    expect(events).toEqual(['connect', 'transaction:start', 'transaction:rollback', 'transaction:end', 'disconnect']);
  });

  it('waits for delayed request transaction settlement before disconnecting on shutdown', async () => {
    const events: string[] = [];
    const transactionClient = {};
    let notifyRollbackStarted = () => {};
    const rollbackStarted = new Promise<void>((resolve) => {
      notifyRollbackStarted = resolve;
    });
    let releaseRollback = () => {};
    const rollbackBarrier = new Promise<void>((resolve) => {
      releaseRollback = resolve;
    });

    const client = {
      _clientVersion: '5.11.0',
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { signal?: AbortSignal },
      ): Promise<T> {
        events.push('transaction:start');
        events.push(options?.signal ? 'transaction:signal' : 'transaction:no-signal');

        try {
          return await callback(transactionClient);
        } catch (error) {
          events.push('transaction:rollback:pending');
          notifyRollbackStarted();
          await rollbackBarrier;
          events.push('transaction:rollback:done');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    const prismaModule = PrismaModule.forRoot<typeof client, typeof transactionClient, { signal?: AbortSignal }>({
      client,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
    });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(
      PrismaService<typeof client, typeof transactionClient, { signal?: AbortSignal }>,
    );

    const requestAbortController = new AbortController();
    const openTransaction = prisma.requestTransaction(
      async () => new Promise<never>(() => undefined),
      requestAbortController.signal,
    );

    const rejected = expect(openTransaction).rejects.toThrow('request aborted');
    requestAbortController.abort(new Error('request aborted'));
    const shutdownPromise = app.close();
    try {
      await rollbackStarted;
      expect(events).toContain('transaction:rollback:pending');
      expect(events).not.toContain('disconnect');

      releaseRollback();
      await rejected;
      await shutdownPromise;

      expect(events).toEqual([
        'connect',
        'transaction:start',
        'transaction:signal',
        'transaction:rollback:pending',
        'transaction:rollback:done',
        'transaction:end',
        'disconnect',
      ]);
    } finally {
      releaseRollback();
      await Promise.allSettled([openTransaction, shutdownPromise]);
    }
  });

  it.each([true, false])(
    'settles the runner callback before its commit branch (caller cancelled: %s)',
    async (cancel) => {
      const events: string[] = [];
      const transactionClient = {};
      let notifyCallbackEntered = () => {};
      const callbackEntered = new Promise<void>((resolve) => {
        notifyCallbackEntered = resolve;
      });
      let releaseCallback = () => {};
      const callbackBarrier = new Promise<void>((resolve) => {
        releaseCallback = resolve;
      });
      const client = {
        async $connect() {},
        async $disconnect() {},
        async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
          try {
            const value = await callback(transactionClient);
            events.push('runner:commit');
            return value;
          } catch (error) {
            events.push('runner:rejected');
            throw error;
          } finally {
            events.push('runner:settled');
          }
        },
      };
      const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
      const caller = new AbortController();
      caller.signal.addEventListener('abort', (event) => event.stopImmediatePropagation(), { once: true });
      const pending = prisma.requestTransaction(async () => {
        notifyCallbackEntered();
        await callbackBarrier;
        return 'completed';
      }, caller.signal);
      const outcome = cancel
        ? expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        : expect(pending).resolves.toBe('completed');
      let timeout: ReturnType<typeof setTimeout> | undefined;

      try {
        const deadline = new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Request callback did not settle before the deadline.')), 2_000);
        });
        await Promise.race([callbackEntered, deadline]);
        expect(events).toEqual([]);
        if (cancel) {
          caller.abort({});
        } else {
          releaseCallback();
        }
        await Promise.race([outcome, deadline]);

        expect(events).toEqual(cancel ? ['runner:rejected', 'runner:settled'] : ['runner:commit', 'runner:settled']);
      } finally {
        clearTimeout(timeout);
        releaseCallback();
        await Promise.allSettled([pending, outcome]);
      }
    },
  );

  it('runs nested request and service transactions through a single transaction boundary', async () => {
    let transactionCalls = 0;
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        transactionCalls += 1;
        return callback(transactionClient);
      },
    };

    const prismaModule = PrismaModule.forRoot<typeof client, typeof transactionClient>({ client });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
    });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService<typeof client, typeof transactionClient>);

    await expect(prisma.requestTransaction(async () => prisma.transaction(async () => 'ok'))).resolves.toBe('ok');
    expect(transactionCalls).toBe(1);

    await app.close();
  });

  it('forwards transaction options for explicit and request-scoped transactions', async () => {
    const optionsCalls: Array<{ isolationLevel: string; signal?: AbortSignal } | undefined> = [];
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      _clientVersion: '5.11.0',
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { isolationLevel: string; signal?: AbortSignal },
      ): Promise<T> {
        optionsCalls.push(options);
        return callback(transactionClient);
      },
    };
    const requestAbortController = new AbortController();

    const prisma = new PrismaService<typeof client, typeof transactionClient, { isolationLevel: string }>(client);

    await expect(prisma.transaction(async () => prisma.current(), { isolationLevel: 'serializable' })).resolves.toBe(
      transactionClient,
    );
    await expect(
      prisma.requestTransaction(async () => prisma.current(), requestAbortController.signal, {
        isolationLevel: 'read committed',
      }),
    ).resolves.toBe(transactionClient);

    expect(optionsCalls[0]).toEqual({ isolationLevel: 'serializable' });
    expect(optionsCalls[1]).toMatchObject({ isolationLevel: 'read committed' });
    expect(optionsCalls[1]?.signal).toBeDefined();
    expect(optionsCalls[1]?.signal).not.toBe(requestAbortController.signal);
  });

  it('retries without request signal when the client rejects the signal transaction option', async () => {
    const optionsCalls: Array<{ isolationLevel: string; signal?: AbortSignal } | undefined> = [];
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { isolationLevel: string; signal?: AbortSignal },
      ): Promise<T> {
        optionsCalls.push(options);

        if (options?.signal) {
          throw new Error('Unknown argument `signal`.');
        }

        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient, { isolationLevel: string }>(client);
    const requestAbortController = new AbortController();

    await expect(
      prisma.requestTransaction(async () => prisma.current(), requestAbortController.signal, {
        isolationLevel: 'repeatable read',
      }),
    ).resolves.toBe(transactionClient);

    await expect(
      prisma.requestTransaction(async () => prisma.current(), requestAbortController.signal, {
        isolationLevel: 'serializable',
      }),
    ).resolves.toBe(transactionClient);

    expect(optionsCalls).toHaveLength(3);
    expect(optionsCalls[0]).toMatchObject({ isolationLevel: 'repeatable read' });
    expect(optionsCalls[0]?.signal).toBeDefined();
    expect(optionsCalls[1]).toEqual({ isolationLevel: 'repeatable read' });
    expect(optionsCalls[2]).toEqual({ isolationLevel: 'serializable' });
  });

  it('injects request signal when the client accepts the signal transaction option', async () => {
    const optionsCalls: Array<{ signal?: AbortSignal } | undefined> = [];
    const transactionClient = {};
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { signal?: AbortSignal },
      ): Promise<T> {
        optionsCalls.push(options);
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient, { signal?: AbortSignal }>(client);
    const requestAbortController = new AbortController();

    await expect(prisma.requestTransaction(async () => prisma.current(), requestAbortController.signal)).resolves.toBe(
      transactionClient,
    );

    expect(optionsCalls[0]?.signal).toBeDefined();
  });

  it('does not retry when a callback-originated error happens after the signal transaction starts', async () => {
    const optionsCalls: Array<{ signal?: AbortSignal } | undefined> = [];
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const callbackError = new Error('callback saw unsupported signal payload');
    let callbackCalls = 0;
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { signal?: AbortSignal },
      ): Promise<T> {
        optionsCalls.push(options);
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient, { signal?: AbortSignal }>(client);
    const requestAbortController = new AbortController();

    await expect(
      prisma.requestTransaction(async () => {
        callbackCalls += 1;
        throw callbackError;
      }, requestAbortController.signal),
    ).rejects.toBe(callbackError);

    expect(callbackCalls).toBe(1);
    expect(optionsCalls).toHaveLength(1);
    expect(optionsCalls[0]?.signal).toBeDefined();
  });

  it('rejects nested transaction options to avoid silent option drops', async () => {
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient, { isolationLevel: string }>(client);

    await expect(
      prisma.transaction(async () => prisma.transaction(async () => 'never', { isolationLevel: 'serializable' })),
    ).rejects.toThrow(
      'Nested Prisma transaction options are not supported because the active transaction context is reused.',
    );
  });

  it('rejects nested request transaction options to preserve the active transaction contract', async () => {
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient, { isolationLevel: string }>(client);
    const requestAbortController = new AbortController();

    await expect(
      prisma.requestTransaction(
        async () =>
          prisma.requestTransaction(async () => 'never', requestAbortController.signal, {
            isolationLevel: 'serializable',
          }),
        requestAbortController.signal,
      ),
    ).rejects.toThrow(
      'Nested Prisma transaction options are not supported because the active transaction context is reused.',
    );
  });

  it('keeps nested request transaction cleanup tracked until the outer manual transaction settles', async () => {
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient>(client);

    await expect(
      prisma.transaction(async () => {
        await expect(prisma.requestTransaction(async () => prisma.current())).resolves.toBe(transactionClient);
        expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 1 });

        return 'outer-complete';
      }),
    ).resolves.toBe('outer-complete');

    expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });
  });

  it('drains nested request transactions inside manual transactions before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseRollback!: () => void;
    let notifyRollbackStarted!: () => void;
    const rollbackBarrier = new Promise<void>((resolve) => {
      releaseRollback = resolve;
    });
    const rollbackStarted = new Promise<void>((resolve) => {
      notifyRollbackStarted = resolve;
    });
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionClient);
        } catch (error) {
          events.push('transaction:rollback:pending');
          notifyRollbackStarted();
          await rollbackBarrier;
          events.push('transaction:rollback:done');
          throw error;
        } finally {
          events.push('transaction:end');
        }
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot<typeof client, typeof transactionClient>({ client })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const prisma = await app.container.resolve(PrismaService<typeof client, typeof transactionClient>);
      let requestTransactionStarted!: () => void;
      const requestTransactionReady = new Promise<void>((resolve) => {
        requestTransactionStarted = resolve;
      });
      const outerTransaction = prisma.transaction(async () =>
        prisma.requestTransaction(async () => {
          requestTransactionStarted();
          return new Promise<never>(() => undefined);
        }),
      );

      await requestTransactionReady;
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 1 });

      const shutdown = app.close();
      await rollbackStarted;

      expect(events).toContain('transaction:rollback:pending');
      expect(events).not.toContain('disconnect');

      releaseRollback();

      await expect(outerTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      await shutdown;

      expect(events).toEqual([
        'connect',
        'transaction:start',
        'transaction:rollback:pending',
        'transaction:rollback:done',
        'transaction:end',
        'disconnect',
      ]);
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });
    } finally {
      await app.close();
    }
  });

  it('waits for service transaction boundaries before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseTransaction!: () => void;
    const transactionBarrier = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        events.push('transaction:start');

        try {
          return await callback(transactionClient);
        } finally {
          events.push('transaction:end');
        }
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot<typeof client, typeof transactionClient>({ client })],
    });

    const app = await FluoFactory.create(AppModule);

    let openTransaction: Promise<string> | undefined;
    let shutdown: Promise<void> | undefined;
    let restoreShutdownHook: (() => void) | undefined;
    try {
      const prisma = await app.container.resolve(PrismaService<typeof client, typeof transactionClient>);
      let notifyShutdownStarted!: () => void;
      const shutdownStarted = new Promise<void>((resolve) => {
        notifyShutdownStarted = resolve;
      });
      const originalShutdown = prisma.onApplicationShutdown.bind(prisma);
      const shutdownHook = vi.spyOn(prisma, 'onApplicationShutdown').mockImplementation(() => {
        notifyShutdownStarted();
        return originalShutdown();
      });
      restoreShutdownHook = () => {
        shutdownHook.mockRestore();
      };
      let transactionStarted!: () => void;
      const transactionReady = new Promise<void>((resolve) => {
        transactionStarted = resolve;
      });
      openTransaction = prisma.transaction(async () => {
        transactionStarted();
        await transactionBarrier;
        return 'settled';
      });

      await transactionReady;
      shutdown = app.close();
      await shutdownStarted;

      expect(events).toEqual(['connect', 'transaction:start']);

      releaseTransaction();

      await expect(openTransaction).resolves.toBe('settled');
      await shutdown;

      expect(events).toEqual(['connect', 'transaction:start', 'transaction:end', 'disconnect']);
    } finally {
      releaseTransaction();
      await Promise.allSettled([openTransaction, shutdown ?? app.close()]);
      restoreShutdownHook?.();
    }
  });

  it('waits for fallback manual transaction callbacks to settle before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseCallback: () => void = () => undefined;
    const callbackBarrier = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    let markCallbackStarted: () => void = () => undefined;
    const callbackStarted = new Promise<void>((resolve) => {
      markCallbackStarted = resolve;
    });
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client, strictTransactions: false })],
    });

    const app = await FluoFactory.create(AppModule);

    let openTransaction: Promise<string> | undefined;
    let shutdown: Promise<void> | undefined;
    let drainObserver: ReturnType<typeof observeActiveTransactionBoundaryDrain> | undefined;
    try {
      const prisma = await app.container.resolve(PrismaService<typeof client>);
      openTransaction = prisma.transaction(async () => {
        events.push('manual:callback-start');
        markCallbackStarted();
        await callbackBarrier;
        events.push('manual:callback-settled');
        return 'settled';
      });

      await callbackStarted;
      drainObserver = observeActiveTransactionBoundaryDrain(prisma);
      shutdown = app.close();
      await expect(
        Promise.race([drainObserver.drainStarted.then(() => 'drain'), shutdown.then(() => 'shutdown')]),
      ).resolves.toBe('drain');
      expect(events).toEqual(['connect', 'manual:callback-start']);
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeTransactionBoundaries: 1,
        lifecycleState: 'shutting-down',
      });
      const late = vi.fn(async () => 'late');
      await expect(prisma.transaction(late)).rejects.toThrow(
        'Prisma transaction boundaries are not available during shutdown.',
      );
      await expect(prisma.requestTransaction(late)).rejects.toThrow(
        'Prisma request transactions are not available during shutdown.',
      );
      expect(late).not.toHaveBeenCalled();

      releaseCallback();

      await expect(openTransaction).resolves.toBe('settled');
      await shutdown;

      expect(events).toEqual(['connect', 'manual:callback-start', 'manual:callback-settled', 'disconnect']);
    } finally {
      releaseCallback();
      await Promise.allSettled([openTransaction, shutdown ?? app.close()]);
      drainObserver?.restore();
    }
  });

  it('waits for fallback service transaction callbacks to settle before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseCallback: () => void = () => undefined;
    const callbackBarrier = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    let markCallbackStarted: () => void = () => undefined;
    const callbackStarted = new Promise<void>((resolve) => {
      markCallbackStarted = resolve;
    });
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
    };

    @Inject(PrismaService)
    class UserService {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client>) {}

      @Transaction()
      async holdOpen() {
        void this.prisma;
        events.push('service:callback-start');
        markCallbackStarted();
        await callbackBarrier;
        events.push('service:callback-settled');
        return 'settled';
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client, strictTransactions: false })],
      providers: [UserService],
    });

    const app = await FluoFactory.create(AppModule);

    let openTransaction: Promise<string> | undefined;
    let shutdown: Promise<void> | undefined;
    let drainObserver: ReturnType<typeof observeActiveTransactionBoundaryDrain> | undefined;
    try {
      const service = await app.container.resolve(UserService);
      openTransaction = service.holdOpen();

      await callbackStarted;
      const prisma = await app.container.resolve(PrismaService<typeof client>);
      drainObserver = observeActiveTransactionBoundaryDrain(prisma);
      shutdown = app.close();
      await expect(
        Promise.race([drainObserver.drainStarted.then(() => 'drain'), shutdown.then(() => 'shutdown')]),
      ).resolves.toBe('drain');
      expect(events).toEqual(['connect', 'service:callback-start']);
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeTransactionBoundaries: 1,
        lifecycleState: 'shutting-down',
      });
      const late = vi.fn(async () => 'late');
      await expect(prisma.transaction(late)).rejects.toThrow(
        'Prisma transaction boundaries are not available during shutdown.',
      );
      await expect(prisma.requestTransaction(late)).rejects.toThrow(
        'Prisma request transactions are not available during shutdown.',
      );
      expect(late).not.toHaveBeenCalled();

      releaseCallback();

      await expect(openTransaction).resolves.toBe('settled');
      await shutdown;

      expect(events).toEqual(['connect', 'service:callback-start', 'service:callback-settled', 'disconnect']);
    } finally {
      releaseCallback();
      await Promise.allSettled([openTransaction, shutdown ?? app.close()]);
      drainObserver?.restore();
    }
  });

  it('keeps fallback request transactions tracked until the real callback settles before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseCallback: () => void = () => undefined;
    const callbackBarrier = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    let markCallbackStarted: () => void = () => undefined;
    const callbackStarted = new Promise<void>((resolve) => {
      markCallbackStarted = resolve;
    });
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot<typeof client>({ client, strictTransactions: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const prisma = await app.container.resolve(PrismaService<typeof client>);
      const openTransaction = prisma.requestTransaction(async () => {
        events.push('request:callback-start');
        markCallbackStarted();
        await callbackBarrier;
        events.push('request:callback-settled');
        return 'settled';
      });

      await callbackStarted;
      const shutdown = app.close();

      await expect(openTransaction).rejects.toThrow('Application shutdown interrupted an open request transaction.');
      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeRequestTransactions: 1,
        lifecycleState: 'shutting-down',
      });
      expect(events).toEqual(['connect', 'request:callback-start']);

      releaseCallback();

      await shutdown;

      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeRequestTransactions: 0,
        lifecycleState: 'stopped',
      });
      expect(events).toEqual(['connect', 'request:callback-start', 'request:callback-settled', 'disconnect']);
    } finally {
      releaseCallback();
      await app.close();
    }
  });

  it('keeps externally aborted fallback request transactions tracked until the callback settles before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseCallback: () => void = () => undefined;
    const callbackBarrier = new Promise<void>((resolve) => {
      releaseCallback = resolve;
    });
    let markCallbackStarted: () => void = () => undefined;
    const callbackStarted = new Promise<void>((resolve) => {
      markCallbackStarted = resolve;
    });
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
    };

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot<typeof client>({ client, strictTransactions: false })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const prisma = await app.container.resolve(PrismaService<typeof client>);
      const requestAbortController = new AbortController();
      const openTransaction = prisma.requestTransaction(async () => {
        events.push('request:callback-start');
        markCallbackStarted();
        await callbackBarrier;
        events.push('request:callback-settled');
        throw new Error('callback rejected after abort');
      }, requestAbortController.signal);

      await callbackStarted;
      const rejected = expect(openTransaction).rejects.toThrow('request aborted');
      requestAbortController.abort(new Error('request aborted'));
      await rejected;

      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeRequestTransactions: 1,
        lifecycleState: 'ready',
      });

      const shutdown = app.close();

      releaseCallback();

      await shutdown;

      expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({
        activeRequestTransactions: 0,
        lifecycleState: 'stopped',
      });
      expect(events).toEqual(['connect', 'request:callback-start', 'request:callback-settled', 'disconnect']);
    } finally {
      releaseCallback();
      await app.close();
    }
  });

  it('cleans up fallback request tracking for already-aborted signals and preserves callback error identity', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const prisma = new PrismaService<typeof client>(client, { strictTransactions: false });

    const requestAbortController = new AbortController();
    requestAbortController.abort(new Error('too late'));
    let callbackRuns = 0;

    await expect(
      prisma.requestTransaction(async () => {
        callbackRuns += 1;
        return 'never';
      }, requestAbortController.signal),
    ).rejects.toThrow('too late');
    expect(callbackRuns).toBe(0);
    expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });

    const callbackError = new Error('fallback callback failed');
    await expect(
      prisma.requestTransaction(async () => {
        throw callbackError;
      }),
    ).rejects.toBe(callbackError);
    expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });
  });

  it('rejects new request transactions while shutdown is draining or stopped', async () => {
    let releaseDisconnect!: () => void;
    const disconnectReady = new Promise<void>((resolve) => {
      releaseDisconnect = resolve;
    });
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {
        await disconnectReady;
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
    await prisma.onModuleInit();

    const shutdown = prisma.onApplicationShutdown();

    await expect(prisma.requestTransaction(async () => 'during-shutdown')).rejects.toThrow(
      'Prisma request transactions are not available during shutdown.',
    );

    releaseDisconnect();
    await shutdown;

    await expect(prisma.requestTransaction(async () => 'after-stop')).rejects.toThrow(
      'Prisma request transactions are not available during shutdown.',
    );
  });

  it('rejects new manual transactions while shutdown is draining or stopped', async () => {
    let releaseDisconnect!: () => void;
    const disconnectReady = new Promise<void>((resolve) => {
      releaseDisconnect = resolve;
    });
    const transactionClient = {
      kind: 'transaction' as const,
    };
    const client = {
      async $connect() {},
      async $disconnect() {
        await disconnectReady;
      },
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };

    const prisma = new PrismaService<typeof client, typeof transactionClient>(client);
    await prisma.onModuleInit();

    const shutdown = prisma.onApplicationShutdown();

    await expect(prisma.transaction(async () => 'during-shutdown')).rejects.toThrow(
      'Prisma transaction boundaries are not available during shutdown.',
    );

    releaseDisconnect();
    await shutdown;

    await expect(prisma.transaction(async () => 'after-stop')).rejects.toThrow(
      'Prisma transaction boundaries are not available during shutdown.',
    );
  });

  it('falls back when transaction client is unsupported and strictTransactions is false', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const prismaModule = PrismaModule.forRoot<typeof client>({
      client,
      strictTransactions: false,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
    });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService<typeof client>);

    await expect(prisma.transaction(async () => 'fallback-transaction')).resolves.toBe('fallback-transaction');
    await expect(prisma.requestTransaction(async () => 'fallback-request')).resolves.toBe('fallback-request');

    await app.close();
  });

  it('throws when transaction client is unsupported and strictTransactions is true', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const prismaModule = PrismaModule.forRoot<typeof client>({
      client,
      strictTransactions: true,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
    });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService<typeof client>);

    await expect(prisma.transaction(async () => 'never')).rejects.toThrow(
      'Transaction not supported: Prisma client does not implement $transaction.',
    );
    await expect(prisma.requestTransaction(async () => 'never')).rejects.toThrow(
      'Transaction not supported: Prisma client does not implement $transaction.',
    );

    await app.close();
  });

  it('cleans up request transaction tracking when strict transaction validation throws synchronously', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const prisma = new PrismaService<typeof client>(client, { strictTransactions: true });

    await expect(prisma.requestTransaction(async () => 'never')).rejects.toThrow(
      'Transaction not supported: Prisma client does not implement $transaction.',
    );
    expect(prisma.createPlatformStatusSnapshot().details).toMatchObject({ activeRequestTransactions: 0 });
  });

  it('reports ownership/readiness/health semantics in platform snapshot shape', () => {
    const snapshot = createPrismaPlatformStatusSnapshot({
      activeRequestTransactions: 1,
      lifecycleState: 'ready',
      strictTransactions: false,
      supportsConnect: true,
      supportsDisconnect: true,
      supportsTransaction: true,
      transactionAbortSignalSupport: 'supported',
    });

    expect(snapshot.ownership).toEqual({ externallyManaged: false, ownsResources: true });
    expect(snapshot.readiness).toEqual({ critical: true, status: 'ready' });
    expect(snapshot.health).toEqual({ status: 'healthy' });
    expect(snapshot.details).toMatchObject({
      activeTransactionBoundaries: 0,
      activeRequestTransactions: 1,
      strictTransactions: false,
      transactionContext: 'als',
    });
  });

  it('marks created and pre-connect snapshots as not-ready', () => {
    const createdSnapshot = createPrismaPlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'created',
      strictTransactions: false,
      supportsConnect: true,
      supportsDisconnect: true,
      supportsTransaction: true,
      transactionAbortSignalSupport: 'unknown',
    });
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: Record<string, never>) => Promise<T>): Promise<T> {
        return callback({});
      },
    };
    const prisma = new PrismaService<typeof client>(client);
    const preConnectSnapshot = prisma.createPlatformStatusSnapshot();

    expect(createdSnapshot.readiness).toEqual({
      critical: true,
      reason: 'Prisma integration has not connected yet.',
      status: 'not-ready',
    });
    expect(createdSnapshot.health).toEqual({ status: 'healthy' });
    expect(preConnectSnapshot.readiness.status).toBe('not-ready');
    expect(preConnectSnapshot.details).toMatchObject({ lifecycleState: 'created' });
  });

  it('marks strict transaction mismatch as not-ready', () => {
    const snapshot = createPrismaPlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'ready',
      strictTransactions: true,
      supportsConnect: true,
      supportsDisconnect: true,
      supportsTransaction: false,
      transactionAbortSignalSupport: 'unknown',
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.readiness.reason).toContain('strictTransactions');
    expect(snapshot.health.status).toBe('healthy');
  });

  it('marks shutdown state as not-ready and degraded health', () => {
    const snapshot = createPrismaPlatformStatusSnapshot({
      activeRequestTransactions: 0,
      lifecycleState: 'shutting-down',
      strictTransactions: false,
      supportsConnect: true,
      supportsDisconnect: true,
      supportsTransaction: true,
      transactionAbortSignalSupport: 'unknown',
    });

    expect(snapshot.readiness.status).toBe('not-ready');
    expect(snapshot.health.status).toBe('degraded');
  });

  it('marks stopped state as not-ready and unhealthy after disconnect', async () => {
    const events: string[] = [];
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (value: Record<string, never>) => Promise<T>): Promise<T> {
        return callback({});
      },
    };
    const prisma = new PrismaService<typeof client>(client);

    await prisma.onModuleInit();
    await prisma.onApplicationShutdown();

    const snapshot = prisma.createPlatformStatusSnapshot();
    expect(events).toEqual(['connect', 'disconnect']);
    expect(snapshot.readiness).toEqual({
      critical: true,
      reason: 'Prisma integration is stopped.',
      status: 'not-ready',
    });
    expect(snapshot.health).toEqual({
      reason: 'Prisma integration has been disconnected.',
      status: 'unhealthy',
    });
    expect(snapshot.details).toMatchObject({ lifecycleState: 'stopped' });
  });
});

describe('PrismaModule registration ownership', () => {
  it.each([
    {
      entry: 'app',
      policy: undefined,
      kinds: ['static', 'static'],
      names: [undefined, undefined],
      label: 'unnamed default',
    },
    {
      entry: 'context',
      policy: 'warn',
      kinds: ['static', 'static'],
      names: [' analytics ', 'analytics'],
      label: '"analytics"',
    },
    {
      entry: 'app',
      policy: 'ignore',
      kinds: ['static', 'async'],
      names: [' analytics ', 'analytics'],
      label: '"analytics"',
    },
    {
      entry: 'context',
      policy: undefined,
      kinds: ['async', 'static'],
      names: ['analytics', ' analytics '],
      label: '"analytics"',
    },
    {
      entry: 'context',
      policy: 'ignore',
      kinds: ['async', 'async'],
      names: [' analytics ', 'analytics'],
      label: '"analytics"',
    },
    {
      entry: 'app',
      policy: 'throw',
      kinds: ['async', 'async'],
      names: [' analytics ', 'analytics'],
      label: '"analytics"',
    },
  ] as const)(
    'rejects $kinds collisions for $label in $entry ($policy) without running Prisma resources',
    async ({ entry, policy, kinds, names, label }) => {
      const events: string[] = [];
      const client = {
        async $connect() {
          events.push('connect');
        },
        async $disconnect() {
          events.push('disconnect');
        },
      };
      const useFactory = () => {
        events.push('factory');
        return { client };
      };
      const [first, second] = kinds.map((kind, index) =>
        kind === 'static'
          ? PrismaModule.forRoot({ client, name: names[index] })
          : PrismaModule.forRootAsync({ name: names[index], useFactory }),
      );

      class FirstFeature {}
      class SecondFeature {}
      class AppModule {}
      defineModule(FirstFeature, { imports: [first] });
      defineModule(SecondFeature, { imports: [second] });
      defineModule(AppModule, {
        imports: [PrismaModule.forRootAsync({ name: 'other', useFactory }), FirstFeature, SecondFeature],
      });

      const options = policy === undefined ? {} : { duplicateProviderPolicy: policy };
      const boot =
        entry === 'app'
          ? FluoFactory.create(AppModule, options)
          : FluoFactory.createApplicationContext(AppModule, options);

      await expect(boot.then((app) => app.close())).rejects.toThrow(
        policy === 'throw'
          ? /Duplicate provider token/
          : `Duplicate Prisma registration for ${label}. Remove the duplicate registration or use a unique name.`,
      );
      expect(events).toEqual([]);
    },
  );

  it('does not disconnect static raw clients through shutdown hooks when duplicate registration rejects boot', async () => {
    const client = {
      $connect: vi.fn(async () => {}),
      $disconnect: vi.fn(async () => {}),
      onApplicationShutdown() {
        return this.$disconnect();
      },
    };
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ client, name: 'analytics' }),
        PrismaModule.forRoot({ client: { ...client }, name: 'analytics' }),
      ],
    });

    const boot = FluoFactory.create(AppModule, { duplicateProviderPolicy: 'ignore' });

    await expect(boot.then((app) => app.close())).rejects.toThrow('Duplicate Prisma registration for "analytics"');
    expect(client.$connect).not.toHaveBeenCalled();
    expect(client.$disconnect).not.toHaveBeenCalled();
  });

  it('reuses one registration reached via two features and distinguishes unnamed, named default and case variants', async () => {
    const client = { $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) };
    const namedDefault = { async $connect() {}, async $disconnect() {} };
    const namedUppercase = { async $connect() {}, async $disconnect() {} };
    const useFactory = vi.fn(() => ({ client }));
    const shared = PrismaModule.forRootAsync({ useFactory });

    class FirstFeature {}
    class SecondFeature {}
    class AppModule {}
    defineModule(FirstFeature, { imports: [shared] });
    defineModule(SecondFeature, { imports: [shared] });
    defineModule(AppModule, {
      imports: [
        FirstFeature,
        SecondFeature,
        PrismaModule.forRoot({ client: namedDefault, name: 'default' }),
        PrismaModule.forRoot({ client: namedUppercase, name: 'Default' }),
      ],
    });

    const app = await FluoFactory.createApplicationContext(AppModule, { duplicateProviderPolicy: 'throw' });

    try {
      expect(await app.container.resolve(PRISMA_CLIENT)).toBe(client);
      expect(await app.container.resolve(getPrismaClientToken('default'))).toBe(namedDefault);
      expect(await app.container.resolve(getPrismaClientToken('Default'))).toBe(namedUppercase);
      expect(useFactory).toHaveBeenCalledOnce();
      expect(client.$connect).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
    expect(client.$disconnect).toHaveBeenCalledOnce();
  });

  it('isolates a failed app from independent apps sharing the same named async registration', async () => {
    const firstClient = { $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) };
    const secondClient = { $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) };
    const useFactory = vi
      .fn(() => ({ client: firstClient }))
      .mockReturnValueOnce({ client: firstClient })
      .mockReturnValueOnce({ client: secondClient });
    const registration = PrismaModule.forRootAsync({ name: 'analytics', useFactory });
    const token = getPrismaClientToken('analytics');
    class ValidApp {}
    class InvalidApp {}
    defineModule(ValidApp, { imports: [registration] });
    defineModule(InvalidApp, {
      imports: [PrismaModule.forRoot({ client: secondClient, name: 'analytics' }), registration],
    });

    const firstApp = await FluoFactory.createApplicationContext(ValidApp);
    try {
      await expect(FluoFactory.createApplicationContext(InvalidApp).then((app) => app.close())).rejects.toThrow(
        'Duplicate Prisma registration for "analytics"',
      );
      expect(firstClient.$disconnect).not.toHaveBeenCalled();
      expect(secondClient.$connect).not.toHaveBeenCalled();
      expect(secondClient.$disconnect).not.toHaveBeenCalled();
      expect(useFactory).toHaveBeenCalledOnce();

      const secondApp = await FluoFactory.createApplicationContext(ValidApp);
      try {
        expect(await firstApp.container.resolve(token)).toBe(firstClient);
        expect(await secondApp.container.resolve(token)).toBe(secondClient);
        expect(useFactory).toHaveBeenCalledTimes(2);
        expect(firstClient.$connect).toHaveBeenCalledOnce();
        expect(secondClient.$connect).toHaveBeenCalledOnce();
        await firstApp.close();
        expect(firstClient.$disconnect).toHaveBeenCalledOnce();
        expect(secondClient.$disconnect).not.toHaveBeenCalled();
      } finally {
        await secondApp.close();
      }
    } finally {
      await firstApp.close();
    }
    expect(secondClient.$disconnect).toHaveBeenCalledOnce();
  });

  it('does not count a manual Prisma token override as a second module registration', async () => {
    const client = { async $connect() {}, async $disconnect() {} };
    const override = { strictTransactions: true };
    class AppModule {}
    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [{ provide: PRISMA_OPTIONS, useValue: override }],
    });

    const app = await FluoFactory.createApplicationContext(AppModule, { duplicateProviderPolicy: 'ignore' });

    try {
      expect(await app.container.resolve(PRISMA_OPTIONS)).toBe(override);
      expect(await app.container.resolve(PRISMA_CLIENT)).toBe(client);
    } finally {
      await app.close();
    }
  });
});

describe('PrismaModule.forRootAsync', () => {
  function makeFakeClient() {
    const events: string[] = [];
    const transactionClient = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (tx: Record<string, never>) => Promise<T>): Promise<T> {
        return callback({});
      },
    };
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect');
      },
      async $transaction<T>(callback: (tx: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
    };
    return { client, events, transactionClient };
  }

  it('factory receives injected token and resolves PrismaService', async () => {
    const { client, events, transactionClient } = makeFakeClient();

    class ConfigService {
      readonly url = 'postgres://localhost/test';
    }

    @Module({ global: true })
    @Module({ providers: [ConfigService], exports: [ConfigService] })
    class ConfigModule {}

    const factory = vi.fn().mockResolvedValue({ client });

    const prismaModule = PrismaModule.forRootAsync<typeof client, typeof transactionClient>({
      inject: [ConfigService],
      useFactory: factory,
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [ConfigModule, prismaModule],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const prisma = await app.container.resolve(PrismaService);
      const rawClient = await app.container.resolve(PRISMA_CLIENT);
      const moduleOptions = await app.container.resolve(PRISMA_OPTIONS);

      expect(factory).toHaveBeenCalledOnce();
      expect(factory.mock.calls[0][0]).toBeInstanceOf(ConfigService);
      expect(rawClient).toBe(client);
      expect(moduleOptions).toEqual({ strictTransactions: false });
      expect(events).toEqual(['connect']);

      void prisma;
    } finally {
      await app.close();
    }

    expect(events).toEqual(['connect', 'disconnect']);
  });

  it('forwards same-named serviceOptions delegates through async registrations', async () => {
    const delegateCalls: Array<{ label: string; receiver: unknown; scope: string }> = [];
    const transactionClient = {
      serviceOptions(label: string) {
        delegateCalls.push({ label, receiver: this, scope: 'transaction' });
        return { label, scope: 'transaction' };
      },
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
        return callback(transactionClient);
      },
      serviceOptions(label: string) {
        delegateCalls.push({ label, receiver: this, scope: 'root' });
        return { label, scope: 'root' };
      },
    };

    @Inject(PrismaService)
    class OptionsDelegateRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      readOutsideBoundary(label: string) {
        return this.prisma.serviceOptions(label);
      }

      readInsideBoundary(label: string) {
        return this.prisma.transaction(async () => this.prisma.serviceOptions(label));
      }
    }

    const prismaModule = PrismaModule.forRootAsync<typeof client, typeof transactionClient>({
      useFactory: () => ({ client }),
    });

    class AppModule {}

    defineModule(AppModule, {
      imports: [prismaModule],
      providers: [OptionsDelegateRepository],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const repository = await app.container.resolve(OptionsDelegateRepository);

      expect(repository.readOutsideBoundary('outside')).toEqual({ label: 'outside', scope: 'root' });
      await expect(repository.readInsideBoundary('inside')).resolves.toEqual({ label: 'inside', scope: 'transaction' });
      expect(delegateCalls).toEqual([
        { label: 'outside', receiver: client, scope: 'root' },
        { label: 'inside', receiver: transactionClient, scope: 'transaction' },
      ]);
    } finally {
      await app.close();
    }
  });

  it('resolves async options independently for each application container', async () => {
    const factoryEvents: string[] = [];
    let factoryCalls = 0;

    const prismaModule = PrismaModule.forRootAsync({
      useFactory: () => {
        factoryCalls += 1;
        const id = `client-${factoryCalls}`;
        factoryEvents.push(`factory:${id}`);

        const client = {
          async $connect() {
            factoryEvents.push(`connect:${id}`);
          },
          async $disconnect() {
            factoryEvents.push(`disconnect:${id}`);
          },
        };

        return { client };
      },
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, { imports: [prismaModule] });
    defineModule(SecondAppModule, { imports: [prismaModule] });

    const firstApp = await FluoFactory.create(FirstAppModule);
    const firstClient = await firstApp.container.resolve(PRISMA_CLIENT);

    const secondApp = await FluoFactory.create(SecondAppModule);
    const secondClient = await secondApp.container.resolve(PRISMA_CLIENT);

    expect(firstClient).not.toBe(secondClient);
    expect(factoryEvents).toEqual(['factory:client-1', 'connect:client-1', 'factory:client-2', 'connect:client-2']);

    await firstApp.close();
    await secondApp.close();

    expect(factoryEvents).toEqual([
      'factory:client-1',
      'connect:client-1',
      'factory:client-2',
      'connect:client-2',
      'disconnect:client-1',
      'disconnect:client-2',
    ]);
  });

  it('keeps nested cross-container transaction contexts isolated in one async branch', async () => {
    let factoryCalls = 0;
    const prismaModule = PrismaModule.forRootAsync({
      useFactory: () => {
        factoryCalls += 1;
        const transactionClient = { id: `transaction-${factoryCalls}` };

        const client = {
          id: `root-${factoryCalls}`,
          async $connect() {},
          async $disconnect() {},
          async $transaction<T>(callback: (value: typeof transactionClient) => Promise<T>): Promise<T> {
            return callback(transactionClient);
          },
        };

        return { client };
      },
    });

    class FirstAppModule {}
    class SecondAppModule {}

    defineModule(FirstAppModule, { imports: [prismaModule] });
    defineModule(SecondAppModule, { imports: [prismaModule] });

    const firstApp = await FluoFactory.create(FirstAppModule);

    try {
      const secondApp = await FluoFactory.create(SecondAppModule);

      try {
        const firstPrisma = await firstApp.container.resolve(PrismaService);
        const secondPrisma = await secondApp.container.resolve(PrismaService);
        const firstRootClient = firstPrisma.current();
        const secondRootClient = secondPrisma.current();

        expect(firstRootClient).not.toBe(secondRootClient);

        await firstPrisma.transaction(async () => {
          const firstTransactionClient = firstPrisma.current();

          expect(firstTransactionClient).not.toBe(firstRootClient);
          expect(secondPrisma.current()).toBe(secondRootClient);

          await secondPrisma.transaction(async () => {
            const secondTransactionClient = secondPrisma.current();

            expect(secondTransactionClient).not.toBe(secondRootClient);
            expect(secondTransactionClient).not.toBe(firstTransactionClient);
            expect(firstPrisma.current()).toBe(firstTransactionClient);
          });

          expect(firstPrisma.current()).toBe(firstTransactionClient);
          expect(secondPrisma.current()).toBe(secondRootClient);
        });

        expect(firstPrisma.current()).toBe(firstRootClient);
        expect(secondPrisma.current()).toBe(secondRootClient);
      } finally {
        await secondApp.close();
      }
    } finally {
      await firstApp.close();
    }
  });

  it('factory returning a promise resolves the client correctly', async () => {
    const { client, transactionClient } = makeFakeClient();

    const prismaModule = PrismaModule.forRootAsync<typeof client, typeof transactionClient>({
      useFactory: () => Promise.resolve({ client }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [prismaModule] });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService);

    expect(prisma).toBeInstanceOf(PrismaService);

    await app.close();
  });

  it('applies strictTransactions from async options for unsupported clients', async () => {
    const client = {
      async $connect() {},
      async $disconnect() {},
    };

    const prismaModule = PrismaModule.forRootAsync({
      useFactory: () => Promise.resolve({ client, strictTransactions: true }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [prismaModule] });

    const app = await FluoFactory.create(AppModule);
    const prisma = await app.container.resolve(PrismaService<typeof client>);

    await expect(prisma.transaction(async () => 'never')).rejects.toThrow(
      'Transaction not supported: Prisma client does not implement $transaction.',
    );

    await app.close();
  });

  it('propagates factory errors during module initialization', async () => {
    const prismaModule = PrismaModule.forRootAsync({
      useFactory: () => Promise.reject(new Error('secret fetch failed')),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [prismaModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('secret fetch failed');
  });

  it('rejects async factories that resolve without a Prisma client', async () => {
    const prismaModule = PrismaModule.forRootAsync({
      useFactory: () => ({ client: null as unknown as ReturnType<typeof makeFakeClient>['client'] }),
    });

    class AppModule {}

    defineModule(AppModule, { imports: [prismaModule] });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow('PrismaModule requires a client option.');
  });
});
