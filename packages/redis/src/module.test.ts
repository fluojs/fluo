import type { EventEmitter } from 'node:events';
import { Inject } from '@fluojs/core';
import { getModuleMetadata } from '@fluojs/core/internal';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockRedisInstance extends EventEmitter {
  options: Record<string, unknown>;
  status: string;
  connect(): Promise<void>;
  disconnect(): void;
  quit(): Promise<'OK'>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: unknown[]): Promise<'OK'>;
  del(key: string): Promise<number>;
}

interface Deferred<T> {
  promise: Promise<T>;
  reject(reason: unknown): void;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let rejectDeferred: ((reason: unknown) => void) | undefined;
  let resolveDeferred: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    rejectDeferred = reject;
    resolveDeferred = resolve;
  });

  return {
    promise,
    reject(reason) {
      if (rejectDeferred === undefined) {
        throw new Error('Deferred rejecter was not initialized.');
      }

      rejectDeferred(reason);
    },
    resolve(value) {
      if (resolveDeferred === undefined) {
        throw new Error('Deferred resolver was not initialized.');
      }

      resolveDeferred(value);
    },
  };
}

const mockRedisState = vi.hoisted(() => ({
  connectError: undefined as Error | undefined,
  connectDeferred: undefined as Deferred<void> | undefined,
  connectHangs: false,
  delError: undefined as Error | undefined,
  disconnectLeavesOpen: false,
  events: [] as string[],
  getError: undefined as Error | undefined,
  instances: [] as MockRedisInstance[],
  initialStatus: 'wait',
  disconnectStatus: undefined as string | undefined,
  quitError: undefined as Error | undefined,
  quitDeferred: undefined as Deferred<'OK'> | undefined,
  quitHangs: false,
  setError: undefined as Error | undefined,
  setCalls: [] as Array<{ args: unknown[]; key: string; value: string }>,
}));

vi.mock('ioredis', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    default: class MockRedis extends EventEmitter {
      readonly options: Record<string, unknown>;
      status = mockRedisState.initialStatus;
      private readonly storage = new Map<string, string>();

      constructor(options: Record<string, unknown> = {}) {
        super();
        this.options = options;
        mockRedisState.instances.push(this);
      }

      connect = vi.fn(async (): Promise<void> => {
        mockRedisState.events.push('connect');

        if (mockRedisState.connectHangs) {
          await new Promise(() => {});
          return;
        }

        if (mockRedisState.connectDeferred) {
          await mockRedisState.connectDeferred.promise;
        }

        if (mockRedisState.connectError) {
          throw mockRedisState.connectError;
        }

        this.status = 'ready';
      });

      disconnect(): void {
        mockRedisState.events.push('disconnect');
        if (mockRedisState.disconnectStatus !== undefined) {
          this.status = mockRedisState.disconnectStatus;
        } else if (!mockRedisState.disconnectLeavesOpen) {
          this.status = 'end';
        }
      }

      async quit(): Promise<'OK'> {
        mockRedisState.events.push('quit');

        if (mockRedisState.quitHangs) {
          await new Promise(() => {});
          return 'OK';
        }

        if (mockRedisState.quitDeferred) {
          const result = await mockRedisState.quitDeferred.promise;
          this.status = 'end';
          return result;
        }

        if (mockRedisState.quitError) {
          throw mockRedisState.quitError;
        }

        this.status = 'end';
        return 'OK';
      }

      async get(key: string): Promise<string | null> {
        if (mockRedisState.getError) {
          throw mockRedisState.getError;
        }

        return this.storage.get(key) ?? null;
      }

      async set(key: string, value: string, ...args: unknown[]): Promise<'OK'> {
        if (mockRedisState.setError) {
          throw mockRedisState.setError;
        }

        mockRedisState.setCalls.push({ args, key, value });
        this.storage.set(key, value);
        return 'OK';
      }

      async del(key: string): Promise<number> {
        if (mockRedisState.delError) {
          throw mockRedisState.delError;
        }

        const existed = this.storage.delete(key);
        return existed ? 1 : 0;
      }
    },
  };
});

import {
  createRedisPlatformStatusSnapshot,
  getRedisClientToken,
  getRedisComponentId,
  getRedisServiceToken,
  REDIS_CLIENT,
  RedisModule,
  RedisService,
} from './index.js';

describe('@fluojs/redis', () => {
  beforeEach(() => {
    mockRedisState.connectError = undefined;
    mockRedisState.connectDeferred = undefined;
    mockRedisState.connectHangs = false;
    mockRedisState.delError = undefined;
    mockRedisState.disconnectLeavesOpen = false;
    mockRedisState.events.length = 0;
    mockRedisState.getError = undefined;
    mockRedisState.instances.length = 0;
    mockRedisState.initialStatus = 'wait';
    mockRedisState.disconnectStatus = undefined;
    mockRedisState.quitError = undefined;
    mockRedisState.quitDeferred = undefined;
    mockRedisState.quitHangs = false;
    mockRedisState.setError = undefined;
    mockRedisState.setCalls.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails bootstrap when connect throws and disconnects wait-state client', async () => {
    mockRedisState.connectError = new Error('connect failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toBe(mockRedisState.connectError);

    expect(mockRedisState.events).toEqual(['connect', 'disconnect']);
  });

  it('fails bootstrap when a named client connect throws and disconnects that wait-state client', async () => {
    mockRedisState.connectError = new Error('named connect failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ name: 'cache', host: '127.0.0.1', port: 6380 })],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toBe(mockRedisState.connectError);

    expect(mockRedisState.events).toEqual(['connect', 'disconnect']);
    expect(mockRedisState.instances[0]?.status).toBe('end');
  });

  it('registers a global Redis client, connects on bootstrap, and quits on shutdown', async () => {
    @Inject(REDIS_CLIENT)
    class CacheService {
      constructor(readonly redis: MockRedisInstance) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [CacheService],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const cache = await app.container.resolve(CacheService);

    expect(mockRedisState.instances).toHaveLength(1);
    expect(cache.redis).toBe(mockRedisState.instances[0]);
    expect(mockRedisState.instances[0]?.options).toMatchObject({
      host: '127.0.0.1',
      lazyConnect: true,
      port: 6379,
    });
    expect(mockRedisState.events).toEqual(['connect']);

    await app.close();

    expect(mockRedisState.events).toEqual(['connect', 'quit']);
  });

  it('forces lazyConnect for default and named clients so bootstrap owns connection timing', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({ host: '127.0.0.1', lazyConnect: false, port: 6379 } as never),
        RedisModule.forRoot({ name: 'cache', host: '127.0.0.1', lazyConnect: false, port: 6380 } as never),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    expect(mockRedisState.instances).toHaveLength(2);
    expect(mockRedisState.instances[0]?.options.lazyConnect).toBe(true);
    expect(mockRedisState.instances[1]?.options.lazyConnect).toBe(true);
    expect(mockRedisState.events).toEqual(['connect', 'connect']);

    await app.close();

    expect(mockRedisState.events).toEqual(['connect', 'connect', 'quit', 'quit']);
  });

  it('fails bootstrap when lifecycle-owned connect exceeds the configured timeout', async () => {
    vi.useFakeTimers();
    mockRedisState.connectHangs = true;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { connectTimeoutMs: 25 },
          port: 6379,
        }),
      ],
    });

    const bootstrapPromise = FluoFactory.create(AppModule);
    const bootstrapAssertion = expect(bootstrapPromise).rejects.toThrow(
      'Redis client default connect timed out after 25ms.',
    );
    await vi.advanceTimersByTimeAsync(25);

    await bootstrapAssertion;
    expect(mockRedisState.events).toEqual(['connect', 'disconnect']);
    expect(mockRedisState.instances[0]?.status).toBe('end');
  });

  it('disconnects a late default connect after the lifecycle timeout expires', async () => {
    vi.useFakeTimers();
    const connectDeferred = createDeferred<void>();
    mockRedisState.connectDeferred = connectDeferred;

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const bootstrapPromise = FluoFactory.create(AppModule);
    const bootstrapAssertion = expect(bootstrapPromise).rejects.toThrow(
      'Redis client default connect timed out after 10000ms.',
    );
    await vi.advanceTimersByTimeAsync(10_000);

    await bootstrapAssertion;
    connectDeferred.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(mockRedisState.events).toEqual(['connect', 'disconnect', 'disconnect']);
    expect(mockRedisState.instances[0]?.status).toBe('end');
  });

  it('observes a late default connect rejection after the lifecycle timeout expires', async () => {
    vi.useFakeTimers();
    const connectDeferred = createDeferred<void>();
    const lateConnectError = new Error('late connect rejection');
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    mockRedisState.connectDeferred = connectDeferred;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { connectTimeoutMs: 25 },
          port: 6379,
        }),
      ],
    });

    process.on('unhandledRejection', onUnhandledRejection);

    const bootstrapPromise = FluoFactory.create(AppModule);
    void bootstrapPromise.catch(() => undefined);
    try {
      // Given: bootstrap abandons the still-pending connect once its lifecycle timeout expires.
      await vi.advanceTimersByTimeAsync(25);
      await expect(bootstrapPromise).rejects.toThrow('Redis client default connect timed out after 25ms.');
      const instance = mockRedisState.instances[0]!;
      const connectOperation = vi.mocked(instance.connect).mock.results[0]!.value;
      expect(vi.getTimerCount()).toBe(0);
      expect(instance.listenerCount('close')).toBe(0);
      expect(instance.listenerCount('end')).toBe(0);

      // When: the abandoned connect promise rejects after the timeout already failed bootstrap.
      vi.useRealTimers();
      connectDeferred.reject(lateConnectError);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });

      // Then: the timeout remains the bootstrap failure and the late rejection stays observed.
      expect(unhandledRejections).toEqual([]);
      await expect(connectOperation).rejects.toBe(lateConnectError);
      expect(instance.listenerCount('close')).toBe(0);
      expect(instance.listenerCount('end')).toBe(0);
      expect(mockRedisState.events).toEqual(['connect', 'disconnect']);
      expect(mockRedisState.instances[0]?.status).toBe('end');
    } finally {
      connectDeferred.resolve(undefined);
      await bootstrapPromise.catch(() => undefined);
      await Promise.allSettled(
        mockRedisState.instances.flatMap((instance) =>
          vi.mocked(instance.connect).mock.results.map((result) => result.value),
        ),
      );
      process.off('unhandledRejection', onUnhandledRejection);
    }
  });

  it('fails bootstrap when a named lifecycle-owned connect exceeds the configured timeout', async () => {
    vi.useFakeTimers();
    mockRedisState.connectHangs = true;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { connectTimeoutMs: 25 },
          name: 'cache',
          port: 6380,
        }),
      ],
    });

    const bootstrapPromise = FluoFactory.create(AppModule);
    const bootstrapAssertion = expect(bootstrapPromise).rejects.toThrow(
      'Redis client cache connect timed out after 25ms.',
    );
    await vi.advanceTimersByTimeAsync(25);

    await bootstrapAssertion;
    expect(mockRedisState.events).toEqual(['connect', 'disconnect']);
    expect(mockRedisState.instances[0]?.status).toBe('end');
  });

  it('preserves connect timeout sentinel 0 for intentional unbounded waits', async () => {
    vi.useFakeTimers();
    const connectDeferred = createDeferred<void>();
    mockRedisState.connectDeferred = connectDeferred;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { connectTimeoutMs: 0 },
          port: 6379,
        }),
      ],
    });

    let bootstrapSettled = false;
    const bootstrapPromise = FluoFactory.create(AppModule);
    bootstrapPromise.then(
      () => {
        bootstrapSettled = true;
      },
      () => {
        bootstrapSettled = true;
      },
    );

    await vi.advanceTimersByTimeAsync(10_000);
    expect(bootstrapSettled).toBe(false);

    connectDeferred.resolve(undefined);
    const app = await bootstrapPromise;

    expect(mockRedisState.events).toEqual(['connect']);

    await app.close();
  });

  it('uses global visibility only for unnamed default registrations', () => {
    const defaultModule = RedisModule.forRoot({ host: '127.0.0.1', port: 6379 });
    const localDefaultModule = RedisModule.forRoot({ global: false, host: '127.0.0.1', port: 6379 });
    const namedModule = RedisModule.forRoot({ name: 'cache', host: '127.0.0.1', port: 6380 });

    expect(getModuleMetadata(defaultModule)?.global).toBe(true);
    expect(getModuleMetadata(localDefaultModule)?.global).toBe(false);
    expect(getModuleMetadata(namedModule)?.global).toBe(false);
  });

  it('rejects global visibility on named registrations', () => {
    expect(() => RedisModule.forRoot({ name: 'cache', global: true, host: '127.0.0.1', port: 6380 } as never)).toThrow(
      'Named Redis registrations are scoped and cannot be registered globally.',
    );
  });

  it.each([{ global: true }, { global: false }, { global: false, name: 'cache' }] as const)(
    'does not forward module-only name, global, and lifecycle fields to ioredis for %j',
    async (registration) => {
      class AppModule {}
      defineModule(AppModule, {
        imports: [
          RedisModule.forRoot({
            ...registration,
            db: 2,
            host: '127.0.0.1',
            lifecycle: { connectTimeoutMs: 25, quitTimeoutMs: 30 },
            port: 6380,
          }),
        ],
      });

      const app = await FluoFactory.create(AppModule);

      expect(mockRedisState.instances[0]?.options).toMatchObject({
        db: 2,
        host: '127.0.0.1',
        lazyConnect: true,
        port: 6380,
      });
      expect(mockRedisState.instances[0]?.options).not.toHaveProperty('name');
      expect(mockRedisState.instances[0]?.options).not.toHaveProperty('global');
      expect(mockRedisState.instances[0]?.options).not.toHaveProperty('lifecycle');

      await app.close();
    },
  );

  it('keeps a named registration separate from the ioredis Sentinel master name', async () => {
    const CACHE_REDIS_CLIENT = getRedisClientToken('cache');
    const CACHE_REDIS_SERVICE = getRedisServiceToken('cache');

    @Inject(CACHE_REDIS_CLIENT)
    class CacheClientConsumer {
      constructor(readonly redis: MockRedisInstance) {}
    }

    @Inject(CACHE_REDIS_SERVICE)
    class CacheServiceConsumer {
      constructor(readonly redis: RedisService) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          global: false,
          host: '127.0.0.1',
          name: 'cache',
          port: 26379,
          sentinelName: 'mymaster',
          sentinels: [{ host: '127.0.0.1', port: 26379 }],
        }),
      ],
      providers: [CacheClientConsumer, CacheServiceConsumer],
    });

    const app = await FluoFactory.create(AppModule);
    const clientConsumer = await app.container.resolve(CacheClientConsumer);
    const serviceConsumer = await app.container.resolve(CacheServiceConsumer);

    expect(mockRedisState.instances[0]?.options).toMatchObject({
      host: '127.0.0.1',
      lazyConnect: true,
      name: 'mymaster',
      port: 26379,
      sentinels: [{ host: '127.0.0.1', port: 26379 }],
    });
    expect(mockRedisState.instances[0]?.options).not.toHaveProperty('sentinelName');
    expect(mockRedisState.instances[0]?.options).not.toHaveProperty('global');
    expect(clientConsumer.redis).toBe(mockRedisState.instances[0]);
    expect(serviceConsumer.redis.getRawClient()).toBe(clientConsumer.redis);

    await app.close();
  });

  it.each([
    ['connectTimeoutMs', -1],
    ['connectTimeoutMs', Number.NaN],
    ['connectTimeoutMs', Number.POSITIVE_INFINITY],
    ['quitTimeoutMs', -1],
    ['quitTimeoutMs', Number.NaN],
    ['quitTimeoutMs', Number.POSITIVE_INFINITY],
  ] as const)('rejects invalid lifecycle.%s value %s', (fieldName, value) => {
    expect(() => RedisModule.forRoot({ host: '127.0.0.1', lifecycle: { [fieldName]: value }, port: 6379 })).toThrow(
      `Redis lifecycle.${fieldName} must be a finite non-negative number.`,
    );
  });

  it('registers named Redis clients without changing the default aliases', async () => {
    const NAMED_REDIS_CLIENT = getRedisClientToken('cache');
    const NAMED_REDIS_SERVICE = getRedisServiceToken('cache');

    @Inject(REDIS_CLIENT)
    class DefaultClientConsumer {
      constructor(readonly redis: MockRedisInstance) {}
    }

    @Inject(NAMED_REDIS_CLIENT)
    class NamedClientConsumer {
      constructor(readonly redis: MockRedisInstance) {}
    }

    @Inject(RedisService, NAMED_REDIS_SERVICE)
    class RedisFacadeConsumer {
      constructor(
        readonly defaultRedis: RedisService,
        readonly namedRedis: RedisService,
      ) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      imports: [RedisModule.forRoot({ name: 'cache', db: 1, host: '127.0.0.1', port: 6379 })],
      providers: [DefaultClientConsumer, NamedClientConsumer, RedisFacadeConsumer],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ db: 0, host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const defaultConsumer = await app.container.resolve(DefaultClientConsumer);
    const namedConsumer = await app.container.resolve(NamedClientConsumer);
    const facadeConsumer = await app.container.resolve(RedisFacadeConsumer);

    expect(mockRedisState.instances).toHaveLength(2);
    expect(defaultConsumer.redis).toBe(mockRedisState.instances[0]);
    expect(namedConsumer.redis).toBe(mockRedisState.instances[1]);
    expect(facadeConsumer.defaultRedis.getRawClient()).toBe(defaultConsumer.redis);
    expect(facadeConsumer.namedRedis.getRawClient()).toBe(namedConsumer.redis);
    expect(await app.container.resolve(NAMED_REDIS_SERVICE)).toBe(facadeConsumer.namedRedis);
    expect(mockRedisState.events).toEqual(['connect', 'connect']);

    await app.close();

    expect(mockRedisState.events).toEqual(['connect', 'connect', 'quit', 'quit']);
  });

  it('uses stable registry identities for default and named Redis tokens', () => {
    const cacheClientToken = getRedisClientToken('cache');
    const cacheClientTokenAgain = getRedisClientToken('cache');
    const jobsClientToken = getRedisClientToken('jobs');
    const cacheServiceToken = getRedisServiceToken('cache');
    const cacheServiceTokenAgain = getRedisServiceToken('cache');

    expect(cacheClientToken).toBe(cacheClientTokenAgain);
    expect(cacheServiceToken).toBe(cacheServiceTokenAgain);
    expect(cacheClientToken).not.toBe(jobsClientToken);
    expect(Symbol.keyFor(REDIS_CLIENT)).toBe('fluo.redis.client');
    expect(Symbol.keyFor(cacheClientToken)).toBe('fluo.redis.client:cache');
    expect(Symbol.keyFor(cacheServiceToken as symbol)).toBe('fluo.redis.service:cache');
  });

  it.each([
    ['client token helper', () => getRedisClientToken('   ')],
    ['service token helper', () => getRedisServiceToken('\t')],
    ['component id helper', () => getRedisComponentId('\n')],
  ])('rejects blank Redis names through the %s', (_caseName, createToken) => {
    expect(createToken).toThrow('Redis client name must be a non-empty string.');
  });

  it('normalizes named Redis helper lookups by trimming names', () => {
    expect(getRedisClientToken(' cache ')).toBe(getRedisClientToken('cache'));
    expect(getRedisServiceToken(' cache ')).toBe(getRedisServiceToken('cache'));
    expect(getRedisComponentId(' cache ')).toBe('redis.cache');
  });

  it('falls back to disconnect when quit fails during shutdown', async () => {
    mockRedisState.quitError = new Error('quit failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);

    await expect(app.close()).resolves.toBeUndefined();
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
  });

  it('does not rethrow quit failures after fallback disconnect completes a close transition', async () => {
    mockRedisState.quitError = new Error('quit failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);
    const client = mockRedisState.instances[0]!;
    vi.spyOn(client, 'disconnect').mockImplementation(() => {
      mockRedisState.events.push('disconnect');
      client.status = 'close';
      queueMicrotask(() => {
        client.status = 'end';
        client.emit('end');
      });
    });

    await expect(app.close()).resolves.toBeUndefined();
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
    expect(client.status).toBe('end');
  });

  it('disconnects a monitoring client during shutdown', async () => {
    mockRedisState.initialStatus = 'monitoring';

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);

    await app.close();

    expect(mockRedisState.events).toEqual(['disconnect']);
    expect(mockRedisState.instances[0]?.status).toBe('end');
  });

  it('falls back to disconnect for each named client when quit fails after bootstrap', async () => {
    mockRedisState.quitError = new Error('quit failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({ db: 0, host: '127.0.0.1', port: 6379 }),
        RedisModule.forRoot({ name: 'cache', db: 1, host: '127.0.0.1', port: 6380 }),
      ],
    });

    const app = await FluoFactory.create(AppModule);

    await expect(app.close()).resolves.toBeUndefined();
    expect(mockRedisState.events).toEqual(['connect', 'connect', 'quit', 'disconnect', 'quit', 'disconnect']);
  });

  it('forces disconnect when lifecycle-owned quit exceeds the configured timeout', async () => {
    vi.useFakeTimers();
    mockRedisState.quitHangs = true;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { quitTimeoutMs: 25 },
          port: 6379,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);
    const closePromise = app.close();
    const closeAssertion = expect(closePromise).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(25);

    await closeAssertion;
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
  });

  it('forces disconnect when lifecycle-owned quit exceeds the default timeout', async () => {
    vi.useFakeTimers();

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);
    mockRedisState.quitHangs = true;
    const closePromise = app.close();
    const closeAssertion = expect(closePromise).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);

    await closeAssertion;
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
  });

  it('forces disconnect for a named lifecycle-owned client when quit exceeds the configured timeout', async () => {
    vi.useFakeTimers();
    mockRedisState.quitHangs = true;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          db: 1,
          host: '127.0.0.1',
          lifecycle: { quitTimeoutMs: 25 },
          name: 'cache',
          port: 6380,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);
    const closePromise = app.close();
    const closeAssertion = expect(closePromise).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(25);

    await closeAssertion;
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
  });

  it('preserves quit timeout sentinel 0 for intentional unbounded waits', async () => {
    vi.useFakeTimers();
    const quitDeferred = createDeferred<'OK'>();
    mockRedisState.quitDeferred = quitDeferred;

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        RedisModule.forRoot({
          host: '127.0.0.1',
          lifecycle: { quitTimeoutMs: 0 },
          port: 6379,
        }),
      ],
    });

    const app = await FluoFactory.create(AppModule);
    let closeSettled = false;
    const closePromise = app.close();
    closePromise.then(
      () => {
        closeSettled = true;
      },
      () => {
        closeSettled = true;
      },
    );

    await vi.advanceTimersByTimeAsync(10_000);
    expect(closeSettled).toBe(false);

    quitDeferred.resolve('OK');
    await closePromise;

    expect(mockRedisState.events).toEqual(['connect', 'quit']);
  });

  it('rethrows quit failures when disconnect does not close the client', async () => {
    vi.useFakeTimers();
    mockRedisState.disconnectLeavesOpen = true;
    mockRedisState.quitError = new Error('quit failed');

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);

    const instance = mockRedisState.instances[0]!;
    const closeListenerCount = instance.listenerCount('close');
    const endListenerCount = instance.listenerCount('end');
    const closePromise = app.close();
    void closePromise.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(closePromise).rejects.toBe(mockRedisState.quitError);
    expect(mockRedisState.events).toEqual(['connect', 'quit', 'disconnect']);
    expect(instance.listenerCount('close')).toBe(closeListenerCount);
    expect(instance.listenerCount('end')).toBe(endListenerCount);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['connect', ['connect', 'quit']],
    ['connecting', ['connect', 'quit']],
    ['ready', ['connect', 'quit']],
    ['reconnecting', ['connect', 'quit']],
    ['wait', ['connect', 'disconnect']],
    ['close', ['connect', 'disconnect']],
    ['end', ['connect']],
  ])('routes shutdown for %s Redis status through the documented lifecycle branch', async (status, expectedEvents) => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);
    const instance = mockRedisState.instances[0];

    expect(instance).toBeDefined();
    if (!instance) {
      throw new Error('Expected a Redis instance to be created.');
    }

    instance.status = status;

    await expect(app.close()).resolves.toBeUndefined();
    expect(mockRedisState.events).toEqual(expectedEvents);
  });

  it('skips shutdown work when client is already closed', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 })],
    });

    const app = await FluoFactory.create(AppModule);
    const instance = mockRedisState.instances[0];

    expect(instance).toBeDefined();
    if (!instance) {
      throw new Error('Expected a Redis instance to be created.');
    }

    instance.status = 'end';

    await expect(app.close()).resolves.toBeUndefined();
    expect(mockRedisState.events).toEqual(['connect']);
  });

  it('provides a typed RedisService facade with class-first injection', async () => {
    @Inject(RedisService)
    class CacheFacade {
      constructor(readonly redisService: RedisService) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [CacheFacade],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const cacheFacade = await app.container.resolve(CacheFacade);

    expect(cacheFacade.redisService).toBeInstanceOf(RedisService);

    await cacheFacade.redisService.set('user:1', { id: 'user-1', name: 'Ada' }, 60);

    const user = await cacheFacade.redisService.get<{ id: string; name: string }>('user:1');
    expect(user).toEqual({ id: 'user-1', name: 'Ada' });

    await cacheFacade.redisService.del('user:1');
    await expect(cacheFacade.redisService.get('user:1')).resolves.toBeNull();

    await app.close();
  });

  it.each([
    ['positive TTL', 60, ['EX', 60]],
    ['fractional positive TTL', 0.5, ['PX', 500]],
    ['fractional TTL with sub-millisecond precision', 1.2345, ['PX', 1235]],
    ['zero TTL', 0, []],
    ['negative TTL', -1, []],
    ['infinite TTL', Number.POSITIVE_INFINITY, []],
    ['negative infinite TTL', Number.NEGATIVE_INFINITY, []],
    ['NaN TTL', Number.NaN, []],
    ['omitted TTL', undefined, []],
  ])(
    'serializes values and forwards %s using the documented RedisService.set args',
    async (_caseName, ttlSeconds, expectedArgs) => {
      @Inject(RedisService)
      class CacheFacade {
        constructor(readonly redisService: RedisService) {}
      }

      class FeatureModule {}
      defineModule(FeatureModule, {
        providers: [CacheFacade],
      });

      class AppModule {}
      defineModule(AppModule, {
        imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
      });

      const app = await FluoFactory.create(AppModule);
      const cacheFacade = await app.container.resolve(CacheFacade);

      await cacheFacade.redisService.set('ttl:key', { ttl: ttlSeconds ?? null }, ttlSeconds);

      expect(mockRedisState.setCalls).toEqual([
        {
          args: expectedArgs,
          key: 'ttl:key',
          value: JSON.stringify({ ttl: ttlSeconds ?? null }),
        },
      ]);

      await app.close();
    },
  );

  it('returns raw string when stored value is not JSON', async () => {
    @Inject(RedisService)
    class CacheFacade {
      constructor(readonly redisService: RedisService) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [CacheFacade],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const cacheFacade = await app.container.resolve(CacheFacade);
    const rawClient = cacheFacade.redisService.getRawClient();

    await rawClient.set('raw:key', 'plain-string');

    await expect(cacheFacade.redisService.get<string>('raw:key')).resolves.toBe('plain-string');

    await app.close();
  });

  it.each([
    [
      'get',
      () => {
        mockRedisState.getError = new Error('get failed');
      },
      async (redisService: RedisService) => {
        await expect(redisService.get('broken:key')).rejects.toThrow('get failed');
      },
    ],
    [
      'set',
      () => {
        mockRedisState.setError = new Error('set failed');
      },
      async (redisService: RedisService) => {
        await expect(redisService.set('broken:key', { ok: false })).rejects.toThrow('set failed');
      },
    ],
    [
      'del',
      () => {
        mockRedisState.delError = new Error('del failed');
      },
      async (redisService: RedisService) => {
        await expect(redisService.del('broken:key')).rejects.toThrow('del failed');
      },
    ],
  ] as const)('propagates Redis command errors from RedisService.%s', async (_operation, arrange, act) => {
    @Inject(RedisService)
    class CacheFacade {
      constructor(readonly redisService: RedisService) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [CacheFacade],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const cacheFacade = await app.container.resolve(CacheFacade);

    arrange();
    await act(cacheFacade.redisService);

    await app.close();
  });

  it('keeps RedisService as the facade injection identity', async () => {
    @Inject(RedisService)
    class CacheFacade {
      constructor(readonly redisService: RedisService) {}
    }

    class FeatureModule {}
    defineModule(FeatureModule, {
      providers: [CacheFacade],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [RedisModule.forRoot({ host: '127.0.0.1', port: 6379 }), FeatureModule],
    });

    const app = await FluoFactory.create(AppModule);
    const cacheFacade = await app.container.resolve(CacheFacade);
    const resolvedByClass = await app.container.resolve(RedisService);

    expect(cacheFacade.redisService).toBeInstanceOf(RedisService);
    expect(cacheFacade.redisService).toBe(resolvedByClass);
    const rawClient = cacheFacade.redisService.getRawClient();

    await rawClient.set('malformed:key', '{"id": "u1"');

    await expect(cacheFacade.redisService.get('malformed:key')).resolves.toBe('{"id": "u1"');

    await app.close();
  });

  it.each([
    ['ready', { critical: true, status: 'ready' }, { status: 'healthy' }],
    [
      'wait',
      { critical: true, reason: 'Redis client is still in lazyConnect wait state.', status: 'not-ready' },
      { reason: 'Redis client is wait.', status: 'degraded' },
    ],
    [
      'connect',
      { critical: true, reason: 'Redis client is connect.', status: 'degraded' },
      { reason: 'Redis client is connect.', status: 'degraded' },
    ],
    [
      'connecting',
      { critical: true, reason: 'Redis client is connecting.', status: 'degraded' },
      { reason: 'Redis client is connecting.', status: 'degraded' },
    ],
    [
      'reconnecting',
      { critical: true, reason: 'Redis client is reconnecting.', status: 'degraded' },
      { reason: 'Redis client is reconnecting.', status: 'degraded' },
    ],
    [
      'close',
      { critical: true, reason: 'Redis client is close.', status: 'not-ready' },
      { reason: 'Redis client is close.', status: 'unhealthy' },
    ],
    [
      'end',
      { critical: true, reason: 'Redis client is end.', status: 'not-ready' },
      { reason: 'Redis client is end.', status: 'unhealthy' },
    ],
  ] as const)('reports ownership/readiness/health semantics for %s platform snapshots', (status, readiness, health) => {
    const snapshot = createRedisPlatformStatusSnapshot({ status });

    expect(snapshot.ownership).toEqual({ externallyManaged: false, ownsResources: true });
    expect(snapshot.readiness).toEqual(readiness);
    expect(snapshot.health).toEqual(health);
    expect(snapshot.details).toMatchObject({
      componentId: undefined,
      connectionState: status,
      lazyConnect: true,
    });
  });

  it('reports stable default and named component ids with Redis-owned resources', () => {
    const defaultSnapshot = createRedisPlatformStatusSnapshot({
      componentId: 'redis.default',
      status: 'ready',
    });
    const namedSnapshot = createRedisPlatformStatusSnapshot({
      componentId: 'redis.cache',
      status: 'wait',
    });

    expect(defaultSnapshot.details).toMatchObject({
      componentId: 'redis.default',
      connectionState: 'ready',
      lazyConnect: true,
    });
    expect(defaultSnapshot.ownership).toEqual({ externallyManaged: false, ownsResources: true });
    expect(namedSnapshot.details).toMatchObject({
      componentId: 'redis.cache',
      connectionState: 'wait',
      lazyConnect: true,
    });
    expect(namedSnapshot.ownership).toEqual({ externallyManaged: false, ownsResources: true });
  });
});
