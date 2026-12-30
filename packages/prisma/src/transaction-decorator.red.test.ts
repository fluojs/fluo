import type { Token } from '@fluojs/core';
import { Inject } from '@fluojs/core';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import { getPrismaServiceToken, PrismaModule, PrismaService, type PrismaServiceFacade, Transaction } from './index.js';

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

type BoundaryDrainObserver = {
  drainStarted: Promise<void>;
  restore(): void;
};

function observeActiveTransactionBoundaryDrain(prisma: object): BoundaryDrainObserver {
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

describe('@fluojs/prisma Transaction decorator contract (RED - pending Task 7 impl)', () => {
  it('exports Transaction and opens a transaction for current-less repository calls', async () => {
    // TODO: RED - will pass after Task 7 implementation
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const events: string[] = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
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
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      constructor(private readonly repo: UserRepository) {}

      @Transaction()
      async create(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);

      await expect(service.create('ada@example.com')).resolves.toEqual({
        email: 'ada@example.com',
        id: 'tx-user',
      });

      expect(events).toEqual(['connect', 'transaction:start', 'tx:create:ada@example.com', 'transaction:end']);
    } finally {
      await app.close();
    }
  });

  it('reuses an active transaction for nested @Transaction() calls', async () => {
    // TODO: RED - will pass after Task 7 implementation
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const events: string[] = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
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
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      constructor(private readonly repo: UserRepository) {}

      @Transaction()
      async outer(email: string) {
        return this.inner(email);
      }

      @Transaction()
      async inner(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);

      await expect(service.outer('grace@example.com')).resolves.toEqual({
        email: 'grace@example.com',
        id: 'tx-user',
      });

      expect(events).toEqual(['connect', 'transaction:start', 'tx:create:grace@example.com', 'transaction:end']);
    } finally {
      await app.close();
    }
  });

  it('binds current-less top-level Prisma methods to the ambient transaction client', async () => {
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const events: string[] = [];
    const transactionClient = {
      marker: 'tx',
      async $queryRaw(this: { marker: string }, query: string) {
        events.push(`query:${this.marker}:${query}`);
        return [{ marker: this.marker }];
      },
    };
    const client = {
      marker: 'root',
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
      async $queryRaw(this: { marker: string }, query: string) {
        events.push(`query:${this.marker}:${query}`);
        return [{ marker: this.marker }];
      },
    };

    @Inject(PrismaService)
    class QueryRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async load() {
        return this.prisma.$queryRaw('select 1');
      }
    }

    @Inject(QueryRepository)
    class QueryService {
      constructor(private readonly repo: QueryRepository) {}

      @Transaction()
      async load() {
        return this.repo.load();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [QueryRepository, QueryService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(QueryService);

    await expect(service.load()).resolves.toEqual([{ marker: 'tx' }]);
    expect(events).toEqual(['connect', 'transaction:start', 'query:tx:select 1', 'transaction:end']);

    await app.close();
  });

  it('rejects nested @Transaction() calls with options while a context is already active', async () => {
    // TODO: RED - will pass after Task 7 implementation
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const events: string[] = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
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
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      constructor(private readonly repo: UserRepository) {}

      @Transaction()
      async outer(email: string) {
        return this.inner(email);
      }

      @Transaction({
        isolationLevel: 'Serializable',
      })
      async inner(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(UserService);

    await expect(service.outer('linus@example.com')).rejects.toThrow();

    expect(events).toEqual(['connect', 'transaction:start']);

    await app.close();
  });

  it('forwards @Transaction() options to the outer Prisma transaction boundary', async () => {
    const optionCalls: Array<{ isolationLevel: 'Serializable' } | undefined> = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          return { email: input.data.email, id: 'tx-user' };
        },
      },
    };
    const client = {
      async $connect() {},
      async $disconnect() {},
      async $transaction<T>(
        callback: (value: typeof transactionClient) => Promise<T>,
        options?: { isolationLevel: 'Serializable' },
      ): Promise<T> {
        optionCalls.push(options);
        return callback(transactionClient);
      },
      user: {
        async create(input: { data: { email: string } }) {
          return { email: input.data.email, id: 'root-user' };
        },
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      constructor(private readonly repo: UserRepository) {}

      @Transaction({ isolationLevel: 'Serializable' })
      async create(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);

      await expect(service.create('ada@example.com')).resolves.toEqual({
        email: 'ada@example.com',
        id: 'tx-user',
      });
      expect(optionCalls).toEqual([{ isolationLevel: 'Serializable' }]);
    } finally {
      await app.close();
    }
  });

  it('ignores unbranded transaction-like persistence facades during default target resolution', async () => {
    const events: string[] = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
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
        events.push('prisma:transaction:start');
        const result = await callback(transactionClient);
        events.push('prisma:transaction:end');
        return result;
      },
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`root:create:${input.data.email}`);
          return { email: input.data.email, id: 'root-user' };
        },
      },
    };
    const unbrandedPersistenceFacade = {
      createPlatformStatusSnapshot() {
        return {};
      },
      current() {
        events.push('other:current');
        return {};
      },
      async transaction<T>(fn: () => Promise<T>): Promise<T> {
        events.push('other:transaction');
        return fn();
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      readonly otherPersistence = unbrandedPersistenceFacade;

      constructor(private readonly repo: UserRepository) {}

      @Transaction()
      async create(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(UserService);

    await expect(service.create('lin@example.com')).resolves.toEqual({
      email: 'lin@example.com',
      id: 'tx-user',
    });
    expect(events).toEqual([
      'connect',
      'prisma:transaction:start',
      'tx:create:lin@example.com',
      'prisma:transaction:end',
    ]);

    await app.close();
  });
});

describe('@fluojs/prisma Transaction decorator — named/accessor contract', () => {
  it('uses explicit accessor to select a named Prisma service', async () => {
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const usersEvents: string[] = [];
    const analyticsEvents: string[] = [];
    const analyticsResult = [{ id: 'r1' }];

    const usersTransactionClient = {
      report: {
        async findMany() {
          usersEvents.push('users-tx:findMany');
          return [];
        },
      },
    };

    const analyticsTransactionClient = {
      report: {
        async findMany() {
          analyticsEvents.push('analytics-tx:findMany');
          return analyticsResult;
        },
      },
    };

    const usersClient = {
      async $connect() {
        usersEvents.push('users:connect');
      },
      async $disconnect() {
        usersEvents.push('users:disconnect');
      },
      async $transaction<T>(callback: (value: typeof usersTransactionClient) => Promise<T>): Promise<T> {
        usersEvents.push('users:transaction:start');
        const result = await callback(usersTransactionClient);
        usersEvents.push('users:transaction:end');
        return result;
      },
    };

    const analyticsClient = {
      async $connect() {
        analyticsEvents.push('analytics:connect');
      },
      async $disconnect() {
        analyticsEvents.push('analytics:disconnect');
      },
      async $transaction<T>(callback: (value: typeof analyticsTransactionClient) => Promise<T>): Promise<T> {
        analyticsEvents.push('analytics:transaction:start');
        const result = await callback(analyticsTransactionClient);
        analyticsEvents.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
    class MultiDatabaseService {
      constructor(
        usersPrisma: PrismaService<typeof usersClient, typeof usersTransactionClient>,
        private readonly analyticsPrisma: PrismaService<typeof analyticsClient, typeof analyticsTransactionClient>,
      ) {
        void usersPrisma;
      }

      @Transaction((self: MultiDatabaseService) => self.analyticsPrisma)
      async loadAnalytics() {
        return (this.analyticsPrisma.current() as typeof analyticsTransactionClient).report.findMany();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRoot({ name: 'analytics', client: analyticsClient }),
      ],
      providers: [MultiDatabaseService],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const service = await app.container.resolve(MultiDatabaseService);
      const result = await service.loadAnalytics();

      expect(analyticsEvents).toEqual([
        'analytics:connect',
        'analytics:transaction:start',
        'analytics-tx:findMany',
        'analytics:transaction:end',
      ]);
      expect(usersEvents).toEqual(['users:connect']);
      expect(result).toEqual([{ id: 'r1' }]);
      expect(result).toBe(analyticsResult);
    } finally {
      await app.close();
    }
  });

  it('does not confuse two clients when only one is decorated', async () => {
    const prismaPackage = await import('./index.js');
    const ExportedTransaction = (prismaPackage as { Transaction?: unknown }).Transaction;

    expect(ExportedTransaction).toBeTypeOf('function');

    const usersEvents: string[] = [];
    const analyticsEvents: string[] = [];

    const analyticsTransactionClient = {
      report: {
        async findMany() {
          analyticsEvents.push('analytics-tx:report:findMany');
          return [{ id: 'r1' }];
        },
      },
    };

    const usersClient = {
      async $connect() {
        usersEvents.push('users:connect');
      },
      async $disconnect() {
        usersEvents.push('users:disconnect');
      },
      async $transaction<T>(callback: (value: unknown) => Promise<T>): Promise<T> {
        usersEvents.push('users:transaction:start');
        const result = await callback({});
        usersEvents.push('users:transaction:end');
        return result;
      },
    };

    const analyticsClient = {
      async $connect() {
        analyticsEvents.push('analytics:connect');
      },
      async $disconnect() {
        analyticsEvents.push('analytics:disconnect');
      },
      async $transaction<T>(callback: (value: typeof analyticsTransactionClient) => Promise<T>): Promise<T> {
        analyticsEvents.push('analytics:transaction:start');
        const result = await callback(analyticsTransactionClient);
        analyticsEvents.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
    class DualClientService {
      constructor(
        usersPrisma: PrismaService<typeof usersClient>,
        private readonly analyticsPrisma: PrismaService<typeof analyticsClient, typeof analyticsTransactionClient>,
      ) {
        void usersPrisma;
      }

      @Transaction((self: DualClientService) => self.analyticsPrisma)
      async decoratedAnalytics() {
        return (this.analyticsPrisma.current() as typeof analyticsTransactionClient).report.findMany();
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRoot({ name: 'analytics', client: analyticsClient }),
      ],
      providers: [DualClientService],
    });

    const app = await FluoFactory.create(AppModule);
    const service = await app.container.resolve(DualClientService);

    await service.decoratedAnalytics();

    expect(analyticsEvents).toContain('analytics:transaction:start');
    expect(usersEvents).not.toContain('users:transaction:start');

    await app.close();
  });

  it('ignores non-Prisma transaction-like host properties during default resolution', async () => {
    const events: string[] = [];
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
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
        events.push('prisma:transaction:start');
        const result = await callback(transactionClient);
        events.push('prisma:transaction:end');
        return result;
      },
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`root:create:${input.data.email}`);
          return { email: input.data.email, id: 'root-user' };
        },
      },
    };
    const misleadingPersistence = {
      async transaction<T>(callback: () => Promise<T>): Promise<T> {
        events.push('wrong:transaction:start');
        const result = await callback();
        events.push('wrong:transaction:end');
        return result;
      },
    };
    const MISLEADING_PERSISTENCE = Symbol('MISLEADING_PERSISTENCE') as Token<typeof misleadingPersistence>;

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(MISLEADING_PERSISTENCE, UserRepository)
    class UserService {
      constructor(
        private readonly misleading: typeof misleadingPersistence,
        private readonly repo: UserRepository,
      ) {}

      @Transaction()
      async create(email: string) {
        void this.misleading;

        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [{ provide: MISLEADING_PERSISTENCE, useValue: misleadingPersistence }, UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);

      await expect(service.create('ada@example.com')).resolves.toEqual({
        email: 'ada@example.com',
        id: 'tx-user',
      });

      expect(events).toEqual([
        'connect',
        'prisma:transaction:start',
        'tx:create:ada@example.com',
        'prisma:transaction:end',
      ]);
    } finally {
      await app.close();
    }
  });

  it('rejects bare @Transaction() when multiple Prisma-like hosts require an explicit accessor', async () => {
    const usersEvents: string[] = [];
    const analyticsEvents: string[] = [];

    const usersClient = {
      async $connect() {
        usersEvents.push('users:connect');
      },
      async $disconnect() {
        usersEvents.push('users:disconnect');
      },
      async $transaction<T>(callback: (value: object) => Promise<T>): Promise<T> {
        usersEvents.push('users:transaction:start');
        const result = await callback({});
        usersEvents.push('users:transaction:end');
        return result;
      },
    };

    const analyticsClient = {
      async $connect() {
        analyticsEvents.push('analytics:connect');
      },
      async $disconnect() {
        analyticsEvents.push('analytics:disconnect');
      },
      async $transaction<T>(callback: (value: object) => Promise<T>): Promise<T> {
        analyticsEvents.push('analytics:transaction:start');
        const result = await callback({});
        analyticsEvents.push('analytics:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
    class AmbiguousClientService {
      constructor(
        private readonly usersPrisma: PrismaService<typeof usersClient>,
        private readonly analyticsPrisma: PrismaService<typeof analyticsClient>,
      ) {}

      @Transaction()
      async write() {
        void this.usersPrisma;
        void this.analyticsPrisma;

        return 'unreachable';
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [
        PrismaModule.forRoot({ name: 'users', client: usersClient }),
        PrismaModule.forRoot({ name: 'analytics', client: analyticsClient }),
      ],
      providers: [AmbiguousClientService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(AmbiguousClientService);

      await expect(service.write()).rejects.toThrow(/explicit accessor/i);
      expect(usersEvents).toEqual(['users:connect']);
      expect(analyticsEvents).toEqual(['analytics:connect']);
    } finally {
      await app.close();
    }
  });

  it('rejects a null explicit accessor without falling back to another registered service', async () => {
    const usersEvents: string[] = [];
    const bodyEvents: string[] = [];

    const usersTransactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          usersEvents.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
        },
      },
    };

    const usersClient = {
      async $connect() {
        usersEvents.push('users:connect');
      },
      async $disconnect() {
        usersEvents.push('users:disconnect');
      },
      async $transaction<T>(callback: (value: typeof usersTransactionClient) => Promise<T>): Promise<T> {
        usersEvents.push('users:transaction:start');
        const result = await callback(usersTransactionClient);
        usersEvents.push('users:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'))
    class NullAccessorService {
      maybePrisma: PrismaService<typeof usersClient> | null = null;

      constructor(private readonly usersPrisma: PrismaService<typeof usersClient>) {}

      @Transaction((self: NullAccessorService) => self.maybePrisma as PrismaService<typeof usersClient>)
      async write() {
        bodyEvents.push('body:start');
        return 'unreachable';
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ name: 'users', client: usersClient })],
      providers: [NullAccessorService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(NullAccessorService);

      await expect(service.write()).rejects.toThrow('@Transaction() accessor returned no PrismaService');
      expect(bodyEvents).toEqual([]);
      expect(usersEvents).toEqual(['users:connect']);
    } finally {
      await app.close();
    }
  });

  it('rejects an undefined explicit accessor without falling back to another registered service', async () => {
    const usersEvents: string[] = [];
    const bodyEvents: string[] = [];

    const usersTransactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          usersEvents.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
        },
      },
    };

    const usersClient = {
      async $connect() {
        usersEvents.push('users:connect');
      },
      async $disconnect() {
        usersEvents.push('users:disconnect');
      },
      async $transaction<T>(callback: (value: typeof usersTransactionClient) => Promise<T>): Promise<T> {
        usersEvents.push('users:transaction:start');
        const result = await callback(usersTransactionClient);
        usersEvents.push('users:transaction:end');
        return result;
      },
    };

    @Inject(getPrismaServiceToken('users'))
    class UndefinedAccessorService {
      maybePrisma: PrismaService<typeof usersClient> | undefined;

      constructor(private readonly usersPrisma: PrismaService<typeof usersClient>) {}

      @Transaction((self: UndefinedAccessorService) => self.maybePrisma as PrismaService<typeof usersClient>)
      async write() {
        bodyEvents.push('body:start');
        return 'unreachable';
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ name: 'users', client: usersClient })],
      providers: [UndefinedAccessorService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UndefinedAccessorService);

      await expect(service.write()).rejects.toThrow('@Transaction() accessor returned no PrismaService');
      expect(bodyEvents).toEqual([]);
      expect(usersEvents).toEqual(['users:connect']);
    } finally {
      await app.close();
    }
  });

  it('rejects new service @Transaction() boundaries once shutdown starts', async () => {
    const events: string[] = [];
    let releaseDisconnect!: () => void;
    const disconnectReady = new Promise<void>((resolve) => {
      releaseDisconnect = resolve;
    });
    const transactionClient = {
      user: {
        async create(input: { data: { email: string } }) {
          events.push(`tx:create:${input.data.email}`);
          return { email: input.data.email, id: 'tx-user' };
        },
      },
    };
    const client = {
      async $connect() {
        events.push('connect');
      },
      async $disconnect() {
        events.push('disconnect:pending');
        await disconnectReady;
        events.push('disconnect:done');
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
      },
    };

    @Inject(PrismaService)
    class UserRepository {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      async create(email: string) {
        return this.prisma.user.create({ data: { email } });
      }
    }

    @Inject(UserRepository)
    class UserService {
      constructor(private readonly repo: UserRepository) {}

      @Transaction()
      async create(email: string) {
        return this.repo.create(email);
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserRepository, UserService],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const service = await app.container.resolve(UserService);
      const shutdown = app.close();

      await vi.waitFor(() => expect(events).toContain('disconnect:pending'));

      await expect(service.create('late@example.com')).rejects.toThrow(
        'Prisma transaction boundaries are not available during shutdown.',
      );

      releaseDisconnect();
      await shutdown;

      expect(events).toEqual(['connect', 'disconnect:pending', 'disconnect:done']);
    } finally {
      releaseDisconnect();
      await app.close();
    }
  });

  it('waits for an already-open service @Transaction() boundary before disconnecting on shutdown', async () => {
    const events: string[] = [];
    let releaseTransaction: () => void = () => undefined;
    const transactionBarrier = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    let markServiceStarted: () => void = () => undefined;
    const serviceStarted = new Promise<void>((resolve) => {
      markServiceStarted = resolve;
    });
    let markDisconnectObserved: () => void = () => undefined;
    const disconnectObserved = new Promise<void>((resolve) => {
      markDisconnectObserved = resolve;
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
        markDisconnectObserved();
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

    @Inject(PrismaService)
    class UserService {
      constructor(private readonly prisma: PrismaServiceFacade<typeof client, typeof transactionClient>) {}

      @Transaction()
      async holdOpen() {
        void this.prisma;
        events.push('service:start');
        markServiceStarted();
        await transactionBarrier;
        events.push('service:end');
        return 'settled';
      }
    }

    class AppModule {}

    defineModule(AppModule, {
      imports: [PrismaModule.forRoot({ client })],
      providers: [UserService],
    });

    const app = await FluoFactory.create(AppModule);

    let openTransaction: Promise<string> | undefined;
    let boundaryDrainObserver: BoundaryDrainObserver | undefined;

    try {
      const service = await app.container.resolve(UserService);
      openTransaction = service.holdOpen();

      await serviceStarted;
      const prisma = await app.container.resolve(PrismaService<typeof client, typeof transactionClient>);
      boundaryDrainObserver = observeActiveTransactionBoundaryDrain(prisma);
      const shutdown = app.close();

      const shutdownOutcome = await Promise.race([
        boundaryDrainObserver.drainStarted.then(() => 'boundary-drain-started' as const),
        disconnectObserved.then(() => 'disconnected-before-boundary-drain' as const),
      ]);

      expect(
        shutdownOutcome,
        `expected app.close() to enter the Prisma shutdown drain of the open @Transaction() boundary before $disconnect; events: ${events.join(', ')}`,
      ).toBe('boundary-drain-started');

      expect(events).toEqual(['connect', 'transaction:start', 'service:start']);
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

      releaseTransaction();

      await expect(openTransaction).resolves.toBe('settled');
      await shutdown;

      expect(events).toEqual([
        'connect',
        'transaction:start',
        'service:start',
        'service:end',
        'transaction:end',
        'disconnect',
      ]);
    } finally {
      releaseTransaction();
      await openTransaction?.catch(() => undefined);
      boundaryDrainObserver?.restore();
      await app.close();
    }
  });
});
