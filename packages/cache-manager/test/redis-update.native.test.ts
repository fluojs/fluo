import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { REDIS_CLIENT, RedisModule } from '@fluojs/redis';
import { type ApplicationContext, defineModule, FluoFactory } from '@fluojs/runtime';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDIS_NATIVE_FIXTURE_BUDGET_MS, startRedisFixture } from '../../../tooling/testing/redis-native-fixture.mjs';

import { CACHE_STORE, CacheModule, CacheService, isCacheUpdateError } from '../src/index.js';
import type { CacheStore, RedisAtomicClient, RedisAtomicTransaction, RedisCompatibleClient } from '../src/index.js';

function deferred<T = void>() {
  let resolveSignal: ((value: T) => void) | undefined;
  let rejectSignal: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveSignal = resolve;
    rejectSignal = reject;
  });
  return {
    promise,
    resolve(value: T) {
      if (!resolveSignal) throw new Error('Signal resolver was not initialized.');
      resolveSignal(value);
    },
    reject(reason: unknown) {
      if (!rejectSignal) throw new Error('Signal rejector was not initialized.');
      rejectSignal(reason);
    },
  };
}

type DuplicateObservation = {
  client: Redis;
  ended: Promise<{ status: 'ended'; client: Redis } | { status: 'failed'; reason: unknown }>;
  dispose: () => void;
};

const duplicateObservations: DuplicateObservation[] = [];

function observeDuplicates(shared: Redis, onDuplicate?: (client: RedisAtomicClient) => void) {
  const observations: DuplicateObservation[] = [];
  const duplicate = shared.duplicate.bind(shared);
  vi.spyOn(shared, 'duplicate').mockImplementation((options) => {
    const client = duplicate(options);
    const completion = deferred();
    const onEnd = () => {
      clearTimeout(timer);
      completion.resolve();
    };
    const timer = setTimeout(() => {
      client.removeListener('end', onEnd);
      completion.reject(new Error('The isolated Redis connection did not emit end within 5000ms.'));
    }, 5_000);
    client.once('end', onEnd);
    const ended = completion.promise.then(
      () => ({ status: 'ended' as const, client }),
      (reason: unknown) => ({ status: 'failed' as const, reason }),
    );
    const observation = {
      client,
      ended,
      dispose() {
        clearTimeout(timer);
        client.removeListener('end', onEnd);
        completion.reject(new Error('The isolated Redis end observation was disposed before completion.'));
      },
    };
    observations.push(observation);
    duplicateObservations.push(observation);
    onDuplicate?.(client);
    return client;
  });
  return {
    observations,
    async expectEnded(expectedCount: number) {
      expect(observations).toHaveLength(expectedCount);
      expect(new Set(observations.map(({ client }) => client)).size).toBe(expectedCount);
      await Promise.all(
        observations.map(async ({ client, ended }) => {
          expect(client).not.toBe(shared);
          const outcome = await ended;
          if (outcome.status === 'failed') throw outcome.reason;
          expect(outcome.client).toBe(client);
          expect(client.status).toBe('end');
        }),
      );
    },
  };
}

const exec = promisify(execFile);
const containerName = `fluo-cache-update-${randomUUID()}`;
let port: number;
let redisFixture: Awaited<ReturnType<typeof startRedisFixture>>;
let firstClient: Redis;
let secondClient: Redis;
let first: CacheService;
let second: CacheService;
let prefix: string;
type FixtureApp = Pick<ApplicationContext, 'get' | 'close'>;
let firstApp: FixtureApp;

async function expectSharedClientUsable(client: Redis) {
  await expect(client.ping()).resolves.toBe('PONG');
  await expect(client.set(`${prefix}after-close`, 'application-owned')).resolves.toBe('OK');
  await expect(client.get(`${prefix}after-close`)).resolves.toBe('application-owned');
}

async function createApp(keyPrefix: string) {
  class AppModule {}
  defineModule(AppModule, {
    imports: [
      RedisModule.forRoot({ host: '127.0.0.1', port }),
      CacheModule.forRoot({ store: 'redis', keyPrefix, ttl: 60, redis: { atomicUpdates: true } }),
    ],
  });
  return FluoFactory.createApplicationContext(AppModule);
}

function createAppFixture(keyPrefix: string, create: (keyPrefix: string) => Promise<FixtureApp> = createApp) {
  const apps: FixtureApp[] = [];
  const acquire = async () => {
    const app = await create(keyPrefix);
    apps.push(app);
    return app;
  };
  const closeApps = async () => {
    const outcomes = await Promise.allSettled(apps.splice(0).map(async (app) => app.close()));
    return outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : []));
  };

  return {
    async setup() {
      const acquisitions = [acquire(), acquire()] as const;
      try {
        const [firstApp, secondApp] = await Promise.all(acquisitions);
        const [firstClient, secondClient, first, second] = await Promise.all([
          firstApp.get<Redis>(REDIS_CLIENT),
          secondApp.get<Redis>(REDIS_CLIENT),
          firstApp.get(CacheService),
          secondApp.get(CacheService),
        ]);
        return { firstApp, firstClient, secondClient, first, second };
      } catch (setupError) {
        // A sibling creation may still return an app after Promise.all rejects.
        await Promise.allSettled(acquisitions);
        const closeErrors = await closeApps();
        if (closeErrors.length > 0) {
          throw new AggregateError([setupError, ...closeErrors], 'Redis app fixture setup and cleanup failed.');
        }
        throw setupError;
      }
    },
    async close() {
      const closeErrors = await closeApps();
      if (closeErrors.length > 0) {
        throw new AggregateError(closeErrors, 'Redis app fixture cleanup failed.');
      }
    },
  };
}

describe('native Redis app fixture setup', () => {
  it.each(['first', 'second'] as const)('closes only the %s app when it alone is created', async (successfulApp) => {
    const setupError = new Error('App creation failed.');
    const app = {
      close: vi.fn(async () => {}),
      async get(): Promise<never> {
        throw new Error('DI must not run after app creation fails.');
      },
    };
    const failedApp = deferred();
    const releaseApp = deferred();
    const fail = async () => {
      await failedApp.promise;
      throw setupError;
    };
    const succeed = async () => {
      await releaseApp.promise;
      return app;
    };
    const create = vi
      .fn<(prefix: string) => Promise<FixtureApp>>()
      .mockImplementationOnce(successfulApp === 'first' ? succeed : fail)
      .mockImplementationOnce(successfulApp === 'second' ? succeed : fail);
    const fixture = createAppFixture('test:', create);
    const outcome = Promise.allSettled([fixture.setup()]);

    const [earlier, later] = successfulApp === 'first' ? [releaseApp, failedApp] : [failedApp, releaseApp];
    earlier.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    later.resolve();

    const [result] = await outcome;
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') {
      expect(result.reason).toBe(setupError);
    }
    expect(app.close).toHaveBeenCalledTimes(1);
    await fixture.close();
    expect(app.close).toHaveBeenCalledTimes(1);
  });

  it('closes both acquired apps and preserves the DI lookup error', async () => {
    const lookupError = new Error('DI lookup failed.');
    const appWithFailedLookup = () => ({
      close: vi.fn(async () => {}),
      async get(): Promise<never> {
        throw lookupError;
      },
    });
    const first = appWithFailedLookup();
    const second = appWithFailedLookup();
    const create = vi
      .fn<(prefix: string) => Promise<FixtureApp>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const fixture = createAppFixture('test:', create);

    await expect(fixture.setup()).rejects.toBe(lookupError);

    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
    await fixture.close();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
  });

  it('waits for the other close and reports both setup and close failures', async () => {
    const lookupError = new Error('DI lookup failed.');
    const closeError = new Error('First app close failed.');
    const releaseClose = deferred();
    const first = {
      close: vi.fn(async () => {
        throw closeError;
      }),
      async get(): Promise<never> {
        throw lookupError;
      },
    };
    const second = {
      close: vi.fn(() => releaseClose.promise),
      get: first.get,
    };
    const create = vi
      .fn<(prefix: string) => Promise<FixtureApp>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const fixture = createAppFixture('test:', create);
    const outcome = Promise.allSettled([fixture.setup()]);

    try {
      const pending = Symbol('close pending');
      const checkpoint = new Promise<typeof pending>((resolve) => setImmediate(() => resolve(pending)));
      expect(await Promise.race([outcome, checkpoint])).toBe(pending);
      expect(second.close).toHaveBeenCalledTimes(1);
    } finally {
      releaseClose.resolve();
    }

    const [result] = await outcome;
    expect(result).toMatchObject({ status: 'rejected', reason: expect.any(AggregateError) });
    if (result.status === 'rejected' && result.reason instanceof AggregateError) {
      expect(result.reason.errors).toHaveLength(2);
      expect(result.reason.errors[0]).toBe(lookupError);
      expect(result.reason.errors[1]).toBe(closeError);
    }
    await fixture.close();
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
  });
});

beforeAll(
  async () => {
    const diagnosticDirectory = process.env.FLUO_VITEST_SHUTDOWN_DEBUG_DIR ?? '.artifacts/redis-native-fixture';
    redisFixture = await startRedisFixture({
      containerName,
      diagnosticPath: resolve(diagnosticDirectory, 'redis-native-fixture.json'),
      execFile: exec,
      spawn,
    });
    port = redisFixture.port;
  },
  REDIS_NATIVE_FIXTURE_BUDGET_MS * 2 + 5_000,
);

function registerAppFixtureHooks() {
  let appFixture: ReturnType<typeof createAppFixture> | undefined;
  beforeEach(async () => {
    prefix = `test:${randomUUID()}:`;
    appFixture = createAppFixture(prefix);
    ({ firstApp, firstClient, secondClient, first, second } = await appFixture.setup());
  });

  afterEach(async () => {
    const observations = duplicateObservations.splice(0);
    for (const { client, dispose } of observations) {
      dispose();
      client.disconnect();
    }
    await Promise.all(observations.map(({ ended }) => ended));
    vi.restoreAllMocks();
    const fixture = appFixture;
    appFixture = undefined;
    await fixture?.close();
  });
}

afterAll(async () => {
  await redisFixture?.cleanup();
}, REDIS_NATIVE_FIXTURE_BUDGET_MS + 5_000);

describe('Redis WATCH atomic updates against a native server', () => {
  registerAppFixtureHooks();

  it('returns the committed JSON snapshot when the reducer object changes after EXEC dispatch', async () => {
    // Given
    const connections = observeDuplicates(firstClient);
    let serializations = 0;
    const value = {
      createdAt: new Date('2026-03-24T12:34:56.000Z'),
      nested: { count: 1, omit: undefined },
      values: [undefined, Number.NaN, Number.POSITIVE_INFINITY, -0],
      toJSON() {
        serializations += 1;
        return {
          createdAt: this.createdAt,
          nested: this.nested,
          values: this.values,
          revision: serializations,
        };
      },
    };
    const expected = {
      createdAt: '2026-03-24T12:34:56.000Z',
      nested: { count: 1 },
      values: [null, null, null, 0],
      revision: 1,
    };

    // When
    const result = await first.update('snapshot', () => {
      const connection = connections.observations[0]?.client;
      if (!connection) throw new Error('The update did not create an isolated connection.');
      const multi = connection.multi.bind(connection);
      vi.spyOn(connection, 'multi').mockImplementation(() => {
        const transaction = multi();
        const exec = transaction.exec.bind(transaction);
        vi.spyOn(transaction, 'exec').mockImplementation(() => {
          const pending = exec();
          value.nested.count = 2;
          return pending;
        });
        return transaction;
      });
      return { action: 'set', value };
    });

    // Then
    expect(result).toStrictEqual(expected);
    expect(serializations).toBe(1);
    await expect(second.get('snapshot')).resolves.toStrictEqual(expected);
    if (!result) throw new Error('The set update did not return its committed value.');
    result.nested.count = 3;
    await expect(second.get('snapshot')).resolves.toStrictEqual(expected);
    await connections.expectEnded(1);
    await first.close();
    await expectSharedClientUsable(firstClient);
  });

  it('returns the successful serialized attempt after a native WATCH conflict', async () => {
    // Given
    await first.set('snapshot', { count: 0 });
    const entered = deferred();
    const release = deferred();
    const attempts: number[] = [];
    let serializations = 0;
    const update = first.update<{ count: number }>('snapshot', async (value, { attempt }) => {
      attempts.push(attempt);
      if (attempt === 1) {
        entered.resolve();
        await release.promise;
      }
      return {
        action: 'set',
        value: {
          count: (value?.count ?? 0) + 1,
          toJSON() {
            serializations += 1;
            return { count: this.count, attempt, revision: serializations };
          },
        },
      };
    });
    const settled = Promise.allSettled([update]);
    try {
      await entered.promise;

      // When
      await second.set('snapshot', { count: 10 });
      release.resolve();

      // Then
      await expect(update).resolves.toStrictEqual({ count: 11, attempt: 2, revision: 2 });
      await expect(second.get('snapshot')).resolves.toStrictEqual({ count: 11, attempt: 2, revision: 2 });
      expect({ attempts, serializations }).toEqual({ attempts: [1, 2], serializations: 2 });
    } finally {
      release.resolve();
      await settled;
    }
  });

  it.each(['increment', 'delete'] as const)(
    'rejects stale work after WATCH connection loss and a competing %s with reconnect-capable registration',
    async (operation) => {
      // Given: capture the real operation connection without replacing its transport or commands.
      const connections = observeDuplicates(firstClient);
      await first.set('key', 1);
      const entered = deferred();
      const release = deferred();
      let attempts = 0;
      const update = first.update<number>('key', async (value) => {
        attempts += 1;
        entered.resolve();
        await release.promise;
        return { action: 'set', value: (value ?? 0) + 1 };
      });
      const settled = update.then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      );
      const events = new AbortController();
      const signal = AbortSignal.any([events.signal, AbortSignal.timeout(5_000)]);
      try {
        await entered.promise;
        const watched = connections.observations[0]?.client;
        if (!watched) throw new Error('The update did not create an isolated connection.');
        const id = await watched.call('CLIENT', 'ID');
        if (typeof id !== 'number') throw new Error('Redis did not return a connection ID.');
        const closed = once(watched, 'close', { signal });
        // The old implementation reconnects; a safe connection instead ends terminally.
        const replacedOrEnded = Promise.race([once(watched, 'ready', { signal }), once(watched, 'end', { signal })]);

        // When: lose WATCH, let the transport settle, then commit through the other app.
        await secondClient.call('CLIENT', 'KILL', 'ID', id);
        await closed;
        await replacedOrEnded;
        if (operation === 'increment') {
          await second.update<number>('key', (value) => ({ action: 'set', value: (value ?? 0) + 10 }));
        } else {
          await second.del('key');
        }
        release.resolve();

        // Then: no stale commit or retry, and the shared client's reconnection still works.
        const outcome = await settled;
        const stored = await second.get('key');
        expect({ outcome, stored, attempts }).toMatchObject({
          outcome: { status: 'rejected', reason: expect.any(Error) },
          stored: operation === 'increment' ? 11 : undefined,
          attempts: 1,
        });
        await connections.expectEnded(1);
        const sharedId = await firstClient.call('CLIENT', 'ID');
        if (typeof sharedId !== 'number') throw new Error('Redis did not return the shared connection ID.');
        const sharedReady = once(firstClient, 'ready', { signal });
        await secondClient.call('CLIENT', 'KILL', 'ID', sharedId);
        await sharedReady;
        await expect(firstClient.ping()).resolves.toBe('PONG');
      } finally {
        release.resolve();
        await settled;
        events.abort();
      }
    },
  );

  it.each(['existing', 'missing'] as const)(
    'invalidates a suspended reducer after explicit update deletion and recreation of an %s key',
    async (initial) => {
      // Given
      if (initial === 'existing') await first.set('key', 1);
      const entered = deferred();
      const release = deferred();
      let attempts = 0;
      const update = first.update<number>('key', async (value) => {
        attempts += 1;
        entered.resolve();
        await release.promise;
        return { action: 'set', value: (value ?? 0) + 1 };
      });
      const settled = update.then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      );
      try {
        await entered.promise;

        // When
        await second.update('key', () => ({ action: 'delete' }));
        await second.set('key', 100);
        release.resolve();

        // Then
        const outcome = await settled;
        const stored = await first.get('key');
        expect({ outcome, stored, attempts }).toMatchObject({
          outcome: { status: 'rejected', reason: { code: 'invalidated' } },
          stored: 100,
          attempts: 1,
        });
      } finally {
        release.resolve();
        await settled;
      }
    },
  );

  it('retries a conflicting reducer from the other connection rather than losing an increment', async () => {
    // Given
    const entered = deferred();
    const release = deferred();
    const snapshots: Array<number | undefined> = [];
    const update = first.update<number>('counter', async (value, { attempt }) => {
      snapshots.push(value);
      if (attempt === 1) {
        entered.resolve();
        await release.promise;
      }
      return { action: 'set', value: (value ?? 0) + 1 };
    });
    const settled = Promise.allSettled([update]);
    try {
      await entered.promise;

      // When
      await second.update<number>('counter', (value) => ({ action: 'set', value: (value ?? 0) + 1 }));
      release.resolve();

      // Then
      await expect(update).resolves.toBe(2);
      expect(snapshots).toEqual([undefined, 1]);
      await expect(first.get('counter')).resolves.toBe(2);
    } finally {
      release.resolve();
      await settled;
    }
  });

  it('preserves concurrent increments across independent stores and does not hold another key', async () => {
    // Given
    const entered = deferred();
    const release = deferred();
    const slow = first.update('slow', async () => {
      entered.resolve();
      await release.promise;
      return { action: 'set', value: 1 };
    });
    const settled = Promise.allSettled([slow]);
    try {
      await entered.promise;

      // When
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          (index % 2 === 0 ? first : second).update<number>('counter', (value) => ({
            action: 'set',
            value: (value ?? 0) + 1,
          })),
        ),
      );

      // Then
      expect(results).toHaveLength(20);
      await expect(second.get('counter')).resolves.toBe(20);
      release.resolve();
      await slow;
    } finally {
      release.resolve();
      await settled;
    }
  });

  it.each(['del', 'reset', 'delete-recreate', 'missing-delete-recreate'] as const)(
    'rejects late results after remote %s without confusing invalidation with a write conflict',
    async (operation) => {
      // Given
      const connections = observeDuplicates(firstClient);
      if (operation !== 'missing-delete-recreate') await first.set('key', 1);
      const entered = deferred();
      const release = deferred();
      let attempts = 0;
      const update = first.update<number>('key', async (value) => {
        attempts += 1;
        entered.resolve();
        await release.promise;
        return { action: 'set', value: (value ?? 0) + 1 };
      });
      const settled = Promise.allSettled([update]);
      try {
        await entered.promise;

        // When
        if (operation === 'reset') await second.reset();
        else await second.del('key');
        const recreated = operation === 'delete-recreate' || operation === 'missing-delete-recreate';
        if (recreated) await second.set('key', 100);
        release.resolve();

        // Then
        await expect(update).rejects.toMatchObject({ code: 'invalidated' });
        expect(attempts).toBe(1);
        await expect(first.get('key')).resolves.toBe(recreated ? 100 : undefined);
        await connections.expectEnded(1);
        await expect(firstClient.ping()).resolves.toBe('PONG');
      } finally {
        release.resolve();
        await settled;
      }
    },
  );

  it('invalidates a watched missing key on remote reset and preserves unrelated namespaces', async () => {
    // Given
    const outsideKey = `outside:${randomUUID()}`;
    await firstClient.set(outsideKey, 'unrelated');
    const entered = deferred();
    const release = deferred();
    const update = first.update('missing', async () => {
      entered.resolve();
      await release.promise;
      return { action: 'set', value: 1 };
    });
    const settled = Promise.allSettled([update]);
    try {
      await entered.promise;

      // When
      await second.reset();
      release.resolve();

      // Then
      await expect(update).rejects.toMatchObject({ code: 'invalidated' });
      await expect(firstClient.get(outsideKey)).resolves.toBe('unrelated');
      await expect(first.get('missing')).resolves.toBeUndefined();
    } finally {
      release.resolve();
      await settled;
      await firstClient.del(outsideKey);
    }
  });

  it('preserves absolute expiry, renews in seconds, and removes expiry explicitly', async () => {
    // Given
    const connections = observeDuplicates(firstClient);
    await first.set('key', 1, 60);
    const beforeRaw = await firstClient.get(`${prefix}key`);
    const before: { expiresAt: number } = JSON.parse(beforeRaw ?? '{}');

    // When
    await expect(first.update('key', () => ({ action: 'set', value: 2 }))).resolves.toBe(2);
    await connections.expectEnded(1);
    await expect(first.get('key')).resolves.toBe(2);
    const inherited = await firstClient.pexpiretime(`${prefix}key`);
    const renewalStartedAt = Date.now();
    const renewedValue = await first.update('key', () => ({ action: 'set', value: 3, ttlSeconds: 120.125 }));
    const renewalFinishedAt = Date.now();
    expect(renewedValue).toBe(3);
    await connections.expectEnded(2);
    const renewed = await firstClient.pexpiretime(`${prefix}key`);
    await expect(first.update('key', () => ({ action: 'set', value: false, ttlSeconds: 0 }))).resolves.toBe(false);
    await connections.expectEnded(3);

    // Then
    expect(inherited).toBe(before.expiresAt);
    expect(renewed).toBeGreaterThanOrEqual(renewalStartedAt + 120_125);
    expect(renewed).toBeLessThanOrEqual(renewalFinishedAt + 120_125);
    await expect(firstClient.pttl(`${prefix}key`)).resolves.toBe(-1);
    await expect(first.get('key')).resolves.toBe(false);
    await first.close();
    await expectSharedClientUsable(firstClient);
  });

  it('reads logically expired and missing values as undefined, then uses the module TTL', async () => {
    // Given
    await firstClient.set(`${prefix}expired`, JSON.stringify({ value: 99, expiresAt: Date.now() - 1 }));
    const inputs: unknown[] = [];

    for (const key of ['expired', 'missing']) {
      // When
      const updateStartedAt = Date.now();
      await first.update(key, (value) => {
        inputs.push(value);
        return { action: 'set', value: 1 };
      });
      const updateFinishedAt = Date.now();

      // Then
      const expiresAt = await firstClient.pexpiretime(`${prefix}${key}`);
      expect(expiresAt).toBeGreaterThanOrEqual(updateStartedAt + 60_000);
      expect(expiresAt).toBeLessThanOrEqual(updateFinishedAt + 60_000);
    }

    expect(inputs).toEqual([undefined, undefined]);
  });

  it('rejects a watched native expiry without waiting on wall-clock timing', async () => {
    // Given
    await first.set('key', 1, 60);
    const entered = deferred();
    const release = deferred();
    const update = first.update<number>('key', async (value) => {
      entered.resolve();
      await release.promise;
      return { action: 'set', value: (value ?? 0) + 1, ttlSeconds: 60 };
    });
    const settled = Promise.allSettled([update]);
    try {
      await entered.promise;

      // When
      await secondClient.pexpireat(`${prefix}key`, 1);
      release.resolve();

      // Then
      await expect(update).rejects.toMatchObject({ code: 'invalidated' });
      await expect(first.get('key')).resolves.toBeUndefined();
    } finally {
      release.resolve();
      await settled;
    }
  });

  it('returns explicit deletion and cleans per-key invalidation metadata on reset', async () => {
    // Given
    await first.set('key', 1);
    await first.del('missing');
    const connections = observeDuplicates(firstClient);

    // When
    const result = await first.update('key', () => ({ action: 'delete' }));
    await connections.expectEnded(1);
    await first.reset();

    // Then
    expect(result).toBeUndefined();
    await expect(first.get('key')).resolves.toBeUndefined();
    expect(await firstClient.keys(`${prefix}*`)).toEqual([`${prefix}\0atomic-update-epoch`]);
    await expect(first.get('\0atomic-update-epoch')).rejects.toBeInstanceOf(RangeError);
    await expect(createApp('')).rejects.toThrow(RangeError);
    await first.close();
    await expectSharedClientUsable(firstClient);
  });

  it('preserves a reducer failure and releases its isolated connection while retaining the shared client', async () => {
    // Given
    await first.set('key', 1);
    const connections = observeDuplicates(firstClient);
    const failure = new Error('Reducer failed.');

    // When / Then
    await expect(
      first.update('key', () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    await connections.expectEnded(1);
    await expect(first.get('key')).resolves.toBe(1);
    await first.close();
    await expectSharedClientUsable(firstClient);
  });

  it('propagates serialization and native transaction errors and releases isolated connections', async () => {
    // Given
    const connections = observeDuplicates(firstClient);
    const invalidJson = first.update('key', () => ({ action: 'set', value: 1n }));

    // When
    const serialization = expect(invalidJson).rejects.toBeInstanceOf(TypeError);
    await serialization;
    await connections.expectEnded(1);
    await expect(first.get('key')).resolves.toBeUndefined();
    await expect(firstClient.ping()).resolves.toBe('PONG');
    await firstClient.config('SET', 'min-replicas-to-write', '1');
    const nativeError = first.update('key', () => ({ action: 'set', value: 1 }));

    // Then
    try {
      await expect(nativeError).rejects.toThrow(/NOREPLICAS|EXECABORT/);
    } finally {
      await firstClient.config('SET', 'min-replicas-to-write', '0');
    }
    await connections.expectEnded(2);
    await expect(first.get('key')).resolves.toBeUndefined();
    await first.close();
    await expectSharedClientUsable(firstClient);
  });

  it('bounds conflicts and releases the isolated connection while retaining the shared client', async () => {
    // Given
    const connections = observeDuplicates(firstClient);
    const entered = deferred();
    const release = deferred();
    const update = first.update(
      'key',
      async () => {
        entered.resolve();
        await release.promise;
        return { action: 'set', value: 1 };
      },
      { maxAttempts: 1 },
    );
    const settled = Promise.allSettled([update]);
    try {
      await entered.promise;

      // When
      await second.set('key', 10);
      release.resolve();

      // Then
      await expect(update).rejects.toMatchObject({ code: 'conflict' });
      await connections.expectEnded(1);
      await expect(first.get('key')).resolves.toBe(10);
      await first.close();
      await expectSharedClientUsable(firstClient);
    } finally {
      release.resolve();
      await settled;
    }
  });

  it.each(['caller', 'shutdown', 'caller-and-shutdown'] as const)(
    'drains the isolated connection after %s cancellation while retaining the shared client',
    async (cancellation) => {
      // Given
      const connections = observeDuplicates(firstClient);
      await first.set('key', 10);
      const controller = new AbortController();
      const running = deferred();
      const aborted = deferred();
      const finish = deferred();
      const cancelled = first.update(
        'key',
        async (_value, { signal }) => {
          signal.addEventListener('abort', () => aborted.resolve(), { once: true });
          running.resolve();
          await finish.promise;
          return { action: 'set', value: 2 };
        },
        { signal: controller.signal },
      );
      const cancellationSettled = Promise.allSettled([cancelled]);
      try {
        await running.promise;

        // When
        if (cancellation !== 'shutdown') controller.abort();
        const closed = cancellation === 'caller' ? Promise.resolve() : first.close();
        await aborted.promise;
        finish.resolve();

        // Then
        await Promise.all([
          expect(cancelled).rejects.toMatchObject({ code: cancellation === 'shutdown' ? 'closed' : 'cancelled' }),
          closed,
        ]);
        await connections.expectEnded(1);
        await expect(second.get('key')).resolves.toBe(10);
        await first.close();
        await expectSharedClientUsable(firstClient);
      } finally {
        finish.resolve();
        await cancellationSettled;
      }
    },
  );

  it('rejects an update cancelled after queuing the write but before EXEC dispatch', async () => {
    // Given
    await first.set('key', 10, 0);
    const controller = new AbortController();
    const dispatch = vi.fn((exec: RedisAtomicTransaction['exec']) => exec());
    const connections = observeDuplicates(firstClient, (client) => {
      const multi = client.multi.bind(client);
      vi.spyOn(client, 'multi').mockImplementation(() => {
        const transaction = multi();
        const exec = transaction.exec.bind(transaction);
        const set = transaction.set.bind(transaction);
        vi.spyOn(transaction, 'exec').mockImplementation(() => dispatch(exec));
        vi.spyOn(transaction, 'set').mockImplementation((...args) => {
          const queued = set(...args);
          controller.abort();
          return queued;
        });
        return transaction;
      });
    });
    const reduce = vi.fn(() => ({ action: 'set', value: 20 }) as const);

    // When
    const update = first.update('key', reduce, { signal: controller.signal });
    const settled = Promise.allSettled([update]);
    try {
      // Then
      await expect(update).rejects.toSatisfy(
        (error: unknown) => isCacheUpdateError(error) && error.code === 'cancelled',
      );
      expect(controller.signal.aborted).toBe(true);
      expect(reduce).toHaveBeenCalledTimes(1);
      expect(dispatch).not.toHaveBeenCalled();
      await expect(second.get('key')).resolves.toBe(10);
      await connections.expectEnded(1);
      await first.close();
      await expectSharedClientUsable(firstClient);
    } finally {
      await settled;
    }
  });

  it.each(['set', 'delete'] as const)(
    'resolves the committed %s when cancelled before the EXEC reply reaches the cache',
    async (action) => {
      // Given
      await first.set('key', 10, 0);
      const controller = new AbortController();
      const committed = deferred<Awaited<ReturnType<RedisAtomicTransaction['exec']>>>();
      const release = deferred();
      const holdExecReply = vi.fn(async (exec: RedisAtomicTransaction['exec']) => {
        const reply = await exec();
        committed.resolve(reply);
        await release.promise;
        return reply;
      });
      const connections = observeDuplicates(firstClient, (client) => {
        const multi = client.multi.bind(client);
        vi.spyOn(client, 'multi').mockImplementation(() => {
          const transaction = multi();
          const exec = transaction.exec.bind(transaction);
          vi.spyOn(transaction, 'exec').mockImplementation(() => holdExecReply(exec));
          return transaction;
        });
      });
      const reduce = vi.fn(() => (action === 'set' ? ({ action, value: 20 } as const) : ({ action } as const)));
      const expectCommittedValue = async () => {
        const raw = await secondClient.get(`${prefix}key`);
        if (action === 'set') {
          expect(JSON.parse(raw ?? 'null')).toMatchObject({ value: 20 });
        } else {
          expect(raw).toBeNull();
        }
      };

      // When
      const update = first.update<number>('key', reduce, { signal: controller.signal });
      let completed = false;
      const settled = Promise.allSettled([update]).then(() => {
        completed = true;
      });
      const deadline = setTimeout(
        () => committed.reject(new Error('The native EXEC did not reply within 5000ms.')),
        5_000,
      );
      try {
        const reply = await Promise.race([
          committed.promise,
          update.then(() => {
            throw new Error('The update resolved before the native EXEC replied.');
          }),
        ]);
        expect(reply).not.toBeNull();
        expect(reply?.every(([error]) => error === null)).toBe(true);
        await expectCommittedValue();
        expect(completed).toBe(false);
        controller.abort();
        release.resolve();

        // Then
        await expect(update).resolves.toBe(action === 'set' ? 20 : undefined);
        await expectCommittedValue();
        expect(reduce).toHaveBeenCalledTimes(1);
        expect(holdExecReply).toHaveBeenCalledTimes(1);
        await connections.expectEnded(1);
        await first.close();
        await expectSharedClientUsable(firstClient);
      } finally {
        clearTimeout(deadline);
        release.resolve();
        await settled;
      }
    },
  );

  it('accepts the actual ioredis atomic seam and resolves the distributed capability through DI', async () => {
    // Given / When / Then
    const compatible: RedisAtomicClient = firstClient;
    const duplicate: NonNullable<RedisCompatibleClient['duplicate']> = firstClient.duplicate.bind(firstClient);
    expect(compatible).toBe(firstClient);
    expect(duplicate).toBeTypeOf('function');
    const store = await firstApp.get<CacheStore>(CACHE_STORE);
    expect(store.atomicUpdate?.scope).toBe('distributed');
  });
});

async function createBorrowedCache(client: RedisCompatibleClient, keyPrefix: string, atomicUpdates = false) {
  class App {}
  defineModule(App, {
    imports: [
      CacheModule.forRoot({
        store: 'redis',
        keyPrefix,
        redis: { client, scanCount: 1, atomicUpdates },
      }),
    ],
  });
  return FluoFactory.createApplicationContext(App);
}

describe('ordinary Redis namespace reset and expiry against a native server', () => {
  registerAppFixtureHooks();

  it.each([false, true])(
    'reset forwards every native SCAN page and preserves literal outsiders (atomic=%s)',
    async (atomicUpdates) => {
      const namespace = `${prefix}[owned]*?:`;
      const owned = Array.from({ length: 256 }, (_, index) => `${namespace}${index}`);
      const outside = [`${prefix}owned-other:`, `${prefix}o:`, `outside:${prefix}`];
      const original = outside.map((key, index) => [key, `original-${index}`] as const);
      await secondClient.call(
        'MSET',
        ...owned.flatMap((key, index) => [key, JSON.stringify({ value: index })]),
        ...original.flat(),
      );
      const pages: Array<{ input: string; next: string; keys: string[] }> = [];
      const forwarded: RedisCompatibleClient = {
        get: firstClient.get.bind(firstClient),
        set: firstClient.set.bind(firstClient),
        del: firstClient.del.bind(firstClient),
        duplicate: firstClient.duplicate.bind(firstClient),
        async scan(cursor, match, pattern, countToken, count) {
          const result = await firstClient.scan(cursor, match, pattern, countToken, count);
          pages.push({ input: cursor, next: result[0], keys: result[1] });
          return result;
        },
      };
      const app = await createBorrowedCache(forwarded, namespace, atomicUpdates);
      try {
        const cache = await app.get(CacheService);

        await cache.reset();

        expect(await secondClient.call('MGET', ...owned)).toEqual(owned.map(() => null));
        expect(await secondClient.call('MGET', ...outside)).toEqual(original.map(([, value]) => value));
        expect(pages.length).toBeGreaterThan(1);
        expect(pages[0]?.input).toBe('0');
        expect(pages.some((page) => page.next !== '0')).toBe(true);
        expect(pages.at(-1)?.next).toBe('0');
        expect(pages.flatMap((page) => page.keys).some((key) => owned.includes(key))).toBe(true);
        for (let index = 1; index < pages.length; index += 1) {
          expect(pages[index]?.input).toBe(pages[index - 1]?.next);
        }
        const metadata = await secondClient.get(`${namespace}\0atomic-update-epoch`);
        if (atomicUpdates) expect(typeof metadata).toBe('string');
        else expect(metadata).toBeNull();
      } finally {
        await app.close();
        await expect(firstClient.ping()).resolves.toBe('PONG');
      }
    },
  );

  it('ordinary positive TTL writes expire on the server while ttl zero retains its original value', async () => {
    const namespace = `${prefix}ordinary:`;
    const app = await createBorrowedCache(firstClient, namespace);
    const subscriber = secondClient.duplicate();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await secondClient.call('CONFIG', 'SET', 'notify-keyspace-events', 'Ex');
      const expired = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 5_000);
        subscriber.on('message', (_channel: string, key: string) => {
          if (key === `${namespace}positive`) resolve(true);
        });
      });
      await subscriber.subscribe('__keyevent@0__:expired');
      const cache = await app.get(CacheService);

      await cache.set('positive', { fresh: true }, 2);
      await cache.set('persistent', { retained: true }, 0);

      await expect(cache.get('positive')).resolves.toEqual({ fresh: true });
      const ttl = await secondClient.pttl(`${namespace}positive`);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(2_000);
      await expect(secondClient.pttl(`${namespace}persistent`)).resolves.toBe(-1);
      expect(JSON.parse((await secondClient.get(`${namespace}persistent`)) ?? 'null')).toEqual({
        value: { retained: true },
      });
      expect(await expired).toBe(true);
      await expect(secondClient.get(`${namespace}positive`)).resolves.toBeNull();
      await expect(cache.get('positive')).resolves.toBeUndefined();
      await expect(cache.get('persistent')).resolves.toEqual({ retained: true });
      await expect(secondClient.pttl(`${namespace}persistent`)).resolves.toBe(-1);
    } finally {
      clearTimeout(timer);
      const ended = once(subscriber, 'end', { signal: AbortSignal.timeout(5_000) });
      await subscriber.quit();
      await ended;
      await app.close();
      await expect(firstClient.ping()).resolves.toBe('PONG');
    }
  });
});
