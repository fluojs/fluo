import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, expect, it, vi } from 'vitest';
import { createPrismaRollbackObserver, PrismaService, TransactionRollbackCapabilityError } from './index.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const factory = { adapterName: '@prisma/adapter-pg', async connect() {} };

it('createPrismaRollbackObserver: Node ALS binds rollback and cleanup to the active attempt', async () => {
  vi.stubGlobal('AsyncLocalStorage', undefined);
  const { adapter, rollbackObserver } = createPrismaRollbackObserver({
    ...factory,
    async connect() {
      return {
        async startTransaction() {
          return {
            options: { usePhantomQuery: false },
            async executeRaw(query: { sql: string }) {
              return query.sql;
            },
            async rollback() {},
          };
        },
      };
    },
  });
  const connection = await adapter.connect();

  const confirmed = await rollbackObserver.run(async () => {
    const transaction = await connection.startTransaction();
    const attempt = rollbackObserver.beginAttempt(transaction);
    await transaction.executeRaw({ sql: 'ROLLBACK' });
    await transaction.rollback();
    return attempt.confirmRollback();
  });

  expect(confirmed).toBe(true);
});

it('PrismaService: global ALS without process preserves current() across await but cannot enable rollback observation', async () => {
  const transaction = { id: 'transaction' };
  const client = {
    async $transaction<T>(callback: (tx: typeof transaction) => Promise<T>) {
      return callback(transaction);
    },
  };
  vi.stubGlobal('AsyncLocalStorage', AsyncLocalStorage);
  vi.stubGlobal('process', undefined);
  const prisma = new PrismaService<typeof client, typeof transaction>(client);
  const current = async () => {
    await Promise.resolve();
    return prisma.current();
  };

  const handles = await Promise.all([prisma.transaction(current), prisma.requestTransaction(current)]);

  expect(handles[0]).toBe(transaction);
  expect(handles[1]).toBe(transaction);
  expect(prisma.current()).toBe(client);
  expect(() => createPrismaRollbackObserver(factory)).toThrow(TransactionRollbackCapabilityError);
});

it.each(['missing', 'blocked'])(
  'createPrismaRollbackObserver: %s Node builtin rejects even with global ALS',
  (lookup) => {
    vi.stubGlobal('AsyncLocalStorage', AsyncLocalStorage);
    vi.spyOn(process, 'getBuiltinModule').mockImplementation(() => {
      if (lookup === 'blocked') {
        throw new Error('builtin lookup blocked');
      }
      return undefined;
    });

    expect(() => createPrismaRollbackObserver(factory)).toThrow(TransactionRollbackCapabilityError);
  },
);

it('createPrismaRollbackObserver: builtin ALS works without runtime identity metadata', async () => {
  vi.stubGlobal('process', { getBuiltinModule: process.getBuiltinModule.bind(process) });

  const { rollbackObserver } = createPrismaRollbackObserver(factory);

  await expect(rollbackObserver.run(async () => 'observed')).resolves.toBe('observed');
});
