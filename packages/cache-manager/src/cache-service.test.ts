import { afterEach, describe, expect, it, vi } from 'vitest';

import { MemoryStore } from './stores/memory-store.js';
import { RedisStore } from './stores/redis-store.js';
import { CacheService } from './service.js';
import type { CacheStore, NormalizedCacheModuleOptions } from './types.js';

const baseOptions: NormalizedCacheModuleOptions = {
  rememberCacheErrors: 'throw',
  global: false,
  keyPrefix: 'fluo:cache:',
  store: 'memory',
  ttl: 0,
  httpKeyStrategy: 'route',
  principalScopeResolver: undefined,
};

class MockRedisClient {
  readonly storage = new Map<string, string>();
  private readonly expiry = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    const expiresAt = this.expiry.get(key);

    if (expiresAt !== undefined && Date.now() >= expiresAt) {
      this.storage.delete(key);
      this.expiry.delete(key);
      return null;
    }

    return this.storage.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: Array<string | number>): Promise<'OK'> {
    this.storage.set(key, value);

    const exIndex = args.indexOf('EX');

    if (exIndex >= 0) {
      const ttlSeconds = Number(args[exIndex + 1]);

      if (Number.isFinite(ttlSeconds) && ttlSeconds > 0) {
        this.expiry.set(key, Date.now() + ttlSeconds * 1000);
      }
    } else {
      this.expiry.delete(key);
    }

    return 'OK';
  }

  async del(key: string, ...keys: string[]): Promise<number> {
    const allKeys = [key, ...keys];
    let deleted = 0;

    for (const current of allKeys) {
      if (this.storage.delete(current)) {
        deleted += 1;
      }
    }

    return deleted;
  }

  async scan(cursor: string, ...args: Array<string | number>): Promise<[string, string[]]> {
    if (cursor !== '0') {
      return ['0', []];
    }

    const matchIndex = args.indexOf('MATCH');
    const rawPattern = matchIndex >= 0 ? args[matchIndex + 1] : '*';
    const pattern = typeof rawPattern === 'string' ? rawPattern : '*';
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;

    return ['0', Array.from(this.storage.keys()).filter((key) => key.startsWith(prefix))];
  }
}

class PaginatedRedisClient extends MockRedisClient {
  readonly scanCursors: string[] = [];
  private scanSnapshot: string[] = [];

  override async scan(cursor: string, ...args: Array<string | number>): Promise<[string, string[]]> {
    this.scanCursors.push(cursor);

    const matchIndex = args.indexOf('MATCH');
    const rawPattern = matchIndex >= 0 ? args[matchIndex + 1] : '*';
    const pattern = typeof rawPattern === 'string' ? rawPattern : '*';
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;

    if (cursor === '0') {
      this.scanSnapshot = Array.from(this.storage.keys())
        .filter((key) => key.startsWith(prefix))
        .sort((a, b) => a.localeCompare(b));

      return ['1', this.scanSnapshot.slice(0, 2)];
    }

    const page = this.scanSnapshot.slice(2);
    this.scanSnapshot = [];
    return ['0', page];
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveDeferred: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolveDeferred = resolve;
  });

  return {
    promise,
    resolve(value: T) {
      if (!resolveDeferred) {
        throw new Error('Deferred resolver was not initialized.');
      }

      resolveDeferred(value);
    },
  };
}

async function awaitSignal(signal: Promise<unknown>, description: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      signal,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${description}.`)), 1_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function createCacheService(store: CacheStore, options: Partial<NormalizedCacheModuleOptions> = {}) {
  const mergedOptions: NormalizedCacheModuleOptions = {
    ...baseOptions,
    ...options,
  };

  return new CacheService(store, mergedOptions);
}

describe('CacheService — general cache contract (outside HTTP interceptor)', () => {
  describe.each(['throw', 'bypass'] as const)('rememberCacheErrors: %s', (rememberCacheErrors) => {
    it.each(['get', 'set'] as const)(
      'remember preserves the policy for synchronous and rejected %s failures',
      async (operation) => {
        for (const synchronous of [true, false]) {
          for (const observed of [true, false]) {
            const failure = new Error('private store error');
            const store = new MemoryStore();
            const fail = () => {
              if (synchronous) throw failure;
              return Promise.reject(failure);
            };
            vi.spyOn(store, operation).mockImplementation(fail);
            const onCacheOperation = vi.fn();
            const cache = createCacheService(store, {
              rememberCacheErrors,
              observer: observed ? { onCacheOperation } : undefined,
            });
            const value = { private: 'loaded' };
            const loader = vi.fn(async () => value);

            const result = cache.remember('private:key', loader);

            if (rememberCacheErrors === 'bypass') {
              await expect(result).resolves.toBe(value);
              expect(loader).toHaveBeenCalledTimes(1);
              if (operation === 'get') {
                // The read failure still allows the normal write.
                vi.mocked(store.get).mockRestore();
                await expect(store.get('private:key')).resolves.toEqual(value);
              }
            } else {
              await expect(result).rejects.toBe(failure);
              expect(loader).toHaveBeenCalledTimes(operation === 'get' ? 0 : 1);
            }
            expect(onCacheOperation).toHaveBeenCalledTimes(observed ? 1 : 0);
            if (observed) {
              expect(onCacheOperation).toHaveBeenCalledWith({
                operation: 'remember',
                outcome: 'error',
                durationMs: expect.any(Number),
              });
            }
          }
        }
      },
    );

    it('remember returns hits without invoking the loader', async () => {
      const store = new MemoryStore();
      await store.set('key', 'cached');
      const loader = vi.fn(async () => 'unused');
      const cache = createCacheService(store, { rememberCacheErrors });

      await expect(cache.remember('key', loader)).resolves.toBe('cached');
      expect(loader).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'remember preserves loader failure identity without retries (synchronous=%s)',
      async (synchronous) => {
        const failure = new Error('origin failure');
        const store = new MemoryStore();
        const set = vi.spyOn(store, 'set');
        const loader = vi.fn(() => {
          if (synchronous) throw failure;
          return Promise.reject(failure);
        });
        const cache = createCacheService(store, { rememberCacheErrors });

        const results = await Promise.allSettled([cache.remember('key', loader), cache.remember('key', loader)]);

        for (const result of results) {
          expect(result.status).toBe('rejected');
          if (result.status === 'rejected') {
            expect(result.reason).toBe(failure);
          }
        }
        expect(loader).toHaveBeenCalledTimes(1);
        expect(set).not.toHaveBeenCalled();
        await expect(cache.remember('key', async () => 'recovered')).resolves.toBe('recovered');
      },
    );
  });

  it('remember bypass does not contain TTL preparation failures or change direct operation failures', async () => {
    const failure = new Error('random failed');
    const store = new MemoryStore();
    const set = vi.spyOn(store, 'set');
    const cache = createCacheService(store, {
      rememberCacheErrors: 'bypass',
      ttl: 60,
      ttlJitter: {
        ratio: 0.1,
        mode: 'symmetric',
        random: () => {
          throw failure;
        },
      },
    });

    await expect(cache.remember('key', async () => 'loaded')).rejects.toBe(failure);
    expect(set).not.toHaveBeenCalled();
    await expect(cache.set('key', 'value')).rejects.toBe(failure);
    for (const method of ['get', 'del', 'reset'] as const) {
      vi.spyOn(store, method).mockRejectedValueOnce(failure);
      await expect(cache[method]('key')).rejects.toBe(failure);
    }
  });

  it.each([true, false])(
    'remember bypass shares original loader errors after failed reads (synchronous=%s)',
    async (synchronous) => {
      const failure = new Error('origin failure');
      const store = new MemoryStore();
      vi.spyOn(store, 'get').mockRejectedValue(new Error('store read failed'));
      const set = vi.spyOn(store, 'set');
      const loader = vi.fn(() => {
        if (synchronous) throw failure;
        return Promise.reject(failure);
      });
      const cache = createCacheService(store, { rememberCacheErrors: 'bypass' });

      const results = await Promise.allSettled([cache.remember('key', loader), cache.remember('key', loader)]);

      for (const result of results) {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') {
          expect(result.reason).toBe(failure);
        }
      }
      expect(loader).toHaveBeenCalledTimes(1);
      expect(set).not.toHaveBeenCalled();
      await expect(cache.remember('key', async () => 'recovered')).resolves.toBe('recovered');
    },
  );

  it('remember bypass rejects invalid jitter samples before reaching the store', async () => {
    const store = new MemoryStore();
    const set = vi.spyOn(store, 'set');
    const cache = createCacheService(store, {
      rememberCacheErrors: 'bypass',
      ttl: 60,
      ttlJitter: { ratio: 0.1, mode: 'symmetric', random: () => Number.NaN },
    });
    const loader = vi.fn(async () => 'loaded');

    await expect(cache.remember('key', loader)).rejects.toThrow('ttlJitter.random must return a finite number');

    expect(loader).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
  });

  it('remember bypass keeps direct store and lifecycle errors unchanged', async () => {
    const failure = new Error('store failure');
    const fail = async () => {
      throw failure;
    };
    const store: CacheStore = { get: fail, set: fail, del: fail, reset: fail, close: fail };
    const cache = createCacheService(store, { rememberCacheErrors: 'bypass' });

    await expect(cache.get('key')).rejects.toBe(failure);
    await expect(cache.set('key', 'value')).rejects.toBe(failure);
    await expect(cache.del('key')).rejects.toBe(failure);
    await expect(cache.reset()).rejects.toBe(failure);
    const firstClose = cache.close();
    expect(cache.close()).toBe(firstClose);
    await expect(firstClose).rejects.toBe(failure);
    await expect(cache.close()).rejects.toBe(failure);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe.each([
    { name: 'MemoryStore', createStore: () => new MemoryStore() },
    {
      name: 'RedisStore',
      createStore: () => {
        const client = new MockRedisClient();
        return new RedisStore(client, { keyPrefix: 'test:' });
      },
    },
  ])('$name', ({ createStore }) => {
    it('get returns undefined for missing keys', async () => {
      const cache = createCacheService(createStore());

      await expect(cache.get('missing:key')).resolves.toBeUndefined();
    });

    it('set and get round-trip values', async () => {
      const cache = createCacheService(createStore());

      await cache.set('user:1', { id: 'u1', name: 'Alice' });
      await expect(cache.get('user:1')).resolves.toEqual({ id: 'u1', name: 'Alice' });
    });

    it('del removes a single entry', async () => {
      const cache = createCacheService(createStore());

      await cache.set('user:1', { id: 'u1' });
      await cache.set('user:2', { id: 'u2' });

      await cache.del('user:1');

      await expect(cache.get('user:1')).resolves.toBeUndefined();
      await expect(cache.get('user:2')).resolves.toEqual({ id: 'u2' });
    });

    it('reset clears all entries', async () => {
      const cache = createCacheService(createStore());

      await cache.set('a:1', 1);
      await cache.set('a:2', 2);
      await cache.set('b:1', 3);

      await cache.reset();

      await expect(cache.get('a:1')).resolves.toBeUndefined();
      await expect(cache.get('a:2')).resolves.toBeUndefined();
      await expect(cache.get('b:1')).resolves.toBeUndefined();
    });

    it('remember returns cached value on hit', async () => {
      const cache = createCacheService(createStore());
      const loader = vi.fn(async () => ({ computed: true }));

      await cache.set('key', { cached: true });

      const result = await cache.remember('key', loader);

      expect(result).toEqual({ cached: true });
      expect(loader).not.toHaveBeenCalled();
    });

    it('remember loads and caches on miss', async () => {
      const cache = createCacheService(createStore());
      const loader = vi.fn(async () => ({ computed: true }));

      const result = await cache.remember('key', loader);

      expect(result).toEqual({ computed: true });
      expect(loader).toHaveBeenCalledTimes(1);
      await expect(cache.get('key')).resolves.toEqual({ computed: true });
    });

    it('shares concurrent same-key remember misses and serves a later hit from the store', async () => {
      const entered = createDeferred<void>();
      const allowSecondRead = createDeferred<void>();
      const readsFinished = createDeferred<void>();
      const release = createDeferred<{ computed: boolean }>();
      const value = { computed: true };
      const store = createStore();
      const read = store.get.bind(store);
      const readResults: unknown[] = [];
      let readsStarted = 0;
      vi.spyOn(store, 'get').mockImplementation(async <T>(key: string) => {
        readsStarted += 1;
        if (readsStarted === 2) {
          await allowSecondRead.promise;
        }
        const result = await read<T>(key);
        readResults.push(result);
        if (readResults.length === 2) {
          readsFinished.resolve();
        }
        return result;
      });
      const cache = createCacheService(store);
      const loader = vi.fn(() => {
        entered.resolve();
        return release.promise;
      });

      const first = cache.remember('key', loader);
      const second = cache.remember('key', loader);

      const settlement = Promise.allSettled([first, second]);
      try {
        await awaitSignal(entered.promise, 'same-key loader to enter');
        allowSecondRead.resolve();
        await awaitSignal(readsFinished.promise, 'both store reads while the loader is pending');
        expect(readResults).toEqual([undefined, undefined]);

        release.resolve(value);
        await awaitSignal(settlement, 'both concurrent remember calls to settle');
        expect(await settlement).toEqual([
          { status: 'fulfilled', value },
          { status: 'fulfilled', value },
        ]);
        expect(loader).toHaveBeenCalledTimes(1);

        const laterLoader = vi.fn(async () => ({ computed: false }));
        const later = cache.remember('key', laterLoader);
        await awaitSignal(later, 'the later remember hit to settle');
        await expect(later).resolves.toEqual(value);
        expect(laterLoader).not.toHaveBeenCalled();
        expect(readResults).toEqual([undefined, undefined, value]);
      } finally {
        allowSecondRead.resolve();
        release.resolve(value);
        try {
          await awaitSignal(settlement, 'concurrent remember cleanup');
        } finally {
          await awaitSignal(cache.close(), 'cache close');
        }
      }
    });

    it('remember uses provided TTL', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

      const store = createStore();
      const cache = createCacheService(store, { ttl: 0 });
      const loader = vi.fn(async () => ({ value: 'loaded' }));

      await cache.remember('key', loader, 60);

      vi.advanceTimersByTime(59_000);
      await expect(cache.get('key')).resolves.toEqual({ value: 'loaded' });

      vi.advanceTimersByTime(1_001);
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('does not repopulate a key when del runs while remember is still loading', async () => {
      const entered = createDeferred<void>();
      const release = createDeferred<{ computed: boolean }>();
      const cache = createCacheService(createStore());
      const loader = vi.fn(() => {
        entered.resolve();
        return release.promise;
      });

      const pending = cache.remember('key', loader);
      const settlement = Promise.allSettled([pending]);
      let deleteSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
      try {
        await awaitSignal(entered.promise, 'loader to enter before del');
        const deletion = cache.del('key');
        deleteSettlement = Promise.allSettled([deletion]);
        await awaitSignal(deletion, 'del without awaiting the origin loader');
      } finally {
        release.resolve({ computed: true });
        await settlement;
        await deleteSettlement;
      }

      await expect(pending).resolves.toEqual({ computed: true });
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('clears invalidation bookkeeping after churn across many deleted in-flight keys', async () => {
      const cache = createCacheService(createStore());

      const pendingLoads = Array.from({ length: 50 }, (_, index) => {
        const key = `key:${index}`;
        const entered = createDeferred<void>();
        const release = createDeferred<{ computed: string }>();

        const pending = cache.remember(key, () => {
          entered.resolve();
          return release.promise;
        });

        return { key, pending, entered, release };
      });

      const settlement = Promise.allSettled(pendingLoads.map(({ pending }) => pending));
      let deletes: Promise<PromiseSettledResult<void>[]> | undefined;
      try {
        await awaitSignal(Promise.all(pendingLoads.map(({ entered }) => entered.promise)), 'all 50 loaders to enter');
        const operations = pendingLoads.map(({ key }) => cache.del(key));
        deletes = Promise.allSettled(operations);
        await awaitSignal(Promise.all(operations), 'all 50 deletions to finish');
      } finally {
        for (const { key, release } of pendingLoads) {
          release.resolve({ computed: key });
        }
        await settlement;
        await deletes;
      }

      await Promise.all(pendingLoads.map(({ pending }) => pending));

      const invalidatedInflight = Reflect.get(cache as object, 'invalidatedInflight');
      expect(invalidatedInflight).toBeInstanceOf(Set);
      expect((invalidatedInflight as Set<string>).size).toBe(0);
    });

    it('reset clears in-flight and pending load bookkeeping without repopulating stale values', async () => {
      const entered = createDeferred<void>();
      const release = createDeferred<{ computed: boolean }>();
      const cache = createCacheService(createStore());
      const loader = vi.fn(() => {
        entered.resolve();
        return release.promise;
      });

      const pending = cache.remember('key', loader);
      const settlement = Promise.allSettled([pending]);
      let resetSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
      try {
        await awaitSignal(entered.promise, 'loader to enter before reset');
        expect(loader).toHaveBeenCalledTimes(1);
        const reset = cache.reset();
        resetSettlement = Promise.allSettled([reset]);
        await awaitSignal(reset, 'reset without awaiting the origin loader');

        const inflight = Reflect.get(cache as object, 'inflight');
        const pendingLoads = Reflect.get(cache as object, 'pendingLoads');
        expect(inflight).toBeInstanceOf(Map);
        expect(pendingLoads).toBeInstanceOf(Map);
        expect((inflight as Map<string, Promise<unknown>>).size).toBe(0);
        expect((pendingLoads as Map<string, number>).size).toBe(0);
      } finally {
        release.resolve({ computed: true });
        await settlement;
        await resetSettlement;
      }

      await expect(pending).resolves.toEqual({ computed: true });
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('does not let a pre-reset loader delete replacement loader bookkeeping for the same key', async () => {
      const oldEntered = createDeferred<void>();
      const newEntered = createDeferred<void>();
      const oldRelease = createDeferred<{ source: 'old' }>();
      const newRelease = createDeferred<{ source: 'new' }>();
      const cache = createCacheService(createStore());
      const oldLoader = vi.fn(() => {
        oldEntered.resolve();
        return oldRelease.promise;
      });
      const newLoader = vi.fn(() => {
        newEntered.resolve();
        return newRelease.promise;
      });

      const oldPending = cache.remember('key', oldLoader);
      const oldSettlement = Promise.allSettled([oldPending]);
      let newPending: Promise<{ source: 'new' }> | undefined;
      let newSettlement: Promise<PromiseSettledResult<{ source: 'new' }>[]> | undefined;
      let resetSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
      let deleteSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
      try {
        await awaitSignal(oldEntered.promise, 'pre-reset loader to enter');
        expect(oldLoader).toHaveBeenCalledTimes(1);
        const reset = cache.reset();
        resetSettlement = Promise.allSettled([reset]);
        await awaitSignal(reset, 'reset before starting replacement loader');
        newPending = cache.remember('key', newLoader);
        newSettlement = Promise.allSettled([newPending]);
        await awaitSignal(newEntered.promise, 'replacement loader to enter');
        expect(newLoader).toHaveBeenCalledTimes(1);
        oldRelease.resolve({ source: 'old' });
        await expect(oldPending).resolves.toEqual({ source: 'old' });
        const deletion = cache.del('key');
        deleteSettlement = Promise.allSettled([deletion]);
        await awaitSignal(deletion, 'del while replacement loader is pending');
      } finally {
        oldRelease.resolve({ source: 'old' });
        newRelease.resolve({ source: 'new' });
        await Promise.all([oldSettlement, newSettlement, resetSettlement, deleteSettlement]);
      }

      await expect(newPending).resolves.toEqual({ source: 'new' });
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('set uses module default TTL when not specified', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

      const store = createStore();
      const cache = createCacheService(store, { ttl: 30 });

      await cache.set('key', { value: 'default-ttl' });

      vi.advanceTimersByTime(29_000);
      await expect(cache.get('key')).resolves.toEqual({ value: 'default-ttl' });

      vi.advanceTimersByTime(1_001);
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('set with explicit TTL overrides module default', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

      const store = createStore();
      const cache = createCacheService(store, { ttl: 60 });

      await cache.set('key', { value: 'override' }, 10);

      vi.advanceTimersByTime(9_000);
      await expect(cache.get('key')).resolves.toEqual({ value: 'override' });

      vi.advanceTimersByTime(1_001);
      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('set with TTL=0 means no expiry', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-24T00:00:00.000Z'));

      const store = createStore();
      const cache = createCacheService(store, { ttl: 60 });

      await cache.set('key', { value: 'no-expiry' }, 0);

      vi.advanceTimersByTime(60_000);
      await expect(cache.get('key')).resolves.toEqual({ value: 'no-expiry' });
    });

    it('set with negative TTL is a no-op', async () => {
      const cache = createCacheService(createStore(), { ttl: 60 });

      await cache.set('key', { value: 'should-not-store' }, -1);

      await expect(cache.get('key')).resolves.toBeUndefined();
    });

    it('set with non-finite TTL is a no-op', async () => {
      const cache = createCacheService(createStore(), { ttl: 60 });

      await cache.set('key', { value: 'nan' }, Number.NaN);
      await cache.set('key2', { value: 'infinity' }, Number.POSITIVE_INFINITY);

      await expect(cache.get('key')).resolves.toBeUndefined();
      await expect(cache.get('key2')).resolves.toBeUndefined();
    });

    it('handles complex nested objects', async () => {
      const cache = createCacheService(createStore());

      const complexObject = {
        users: [
          { id: 1, name: 'Alice', roles: ['admin', 'user'] },
          { id: 2, name: 'Bob', roles: ['user'] },
        ],
        metadata: {
          total: 2,
          page: 1,
          filters: { active: true },
        },
        tags: ['cache', 'test'],
      };

      await cache.set('complex', complexObject);
      await expect(cache.get('complex')).resolves.toEqual(complexObject);
    });

    it('does not leak cached object mutations back into subsequent reads', async () => {
      const cache = createCacheService(createStore());
      const complexObject = {
        metadata: { total: 2 },
        users: [{ id: 1, name: 'Alice' }],
      };

      await cache.set('complex', complexObject);
      complexObject.metadata.total = 99;

      const firstRead = await cache.get<typeof complexObject>('complex');
      expect(firstRead).toEqual({
        metadata: { total: 2 },
        users: [{ id: 1, name: 'Alice' }],
      });

      if (!firstRead) {
        throw new Error('Expected cached value to be defined.');
      }

      firstRead.users[0]!.name = 'Bob';

      await expect(cache.get('complex')).resolves.toEqual({
        metadata: { total: 2 },
        users: [{ id: 1, name: 'Alice' }],
      });
    });

    it('handles multiple independent key namespaces', async () => {
      const cache = createCacheService(createStore());

      await cache.set('user:1', { id: 1 });
      await cache.set('order:1', { id: 1 });
      await cache.set('product:1', { id: 1 });

      await cache.del('user:1');

      await expect(cache.get('user:1')).resolves.toBeUndefined();
      await expect(cache.get('order:1')).resolves.toEqual({ id: 1 });
      await expect(cache.get('product:1')).resolves.toEqual({ id: 1 });
    });
  });

  it('resets all prefixed Redis keys returned across SCAN pages', async () => {
    const client = new PaginatedRedisClient();
    const store = new RedisStore(client, { keyPrefix: 'test:', scanCount: 2 });
    const cache = createCacheService(store, { store: 'redis', keyPrefix: 'test:' });

    await cache.set('a', 1);
    await cache.set('b', 2);
    await cache.set('c', 3);
    client.storage.set('other:a', JSON.stringify({ value: 'keep' }));

    await cache.reset();

    expect(client.scanCursors).toEqual(['0', '1']);
    await expect(cache.get('a')).resolves.toBeUndefined();
    await expect(cache.get('b')).resolves.toBeUndefined();
    await expect(cache.get('c')).resolves.toBeUndefined();
    expect(client.storage.get('other:a')).toBe(JSON.stringify({ value: 'keep' }));
  });

  it('closes a resource-owning store once through the cache service lifecycle hook', async () => {
    class ResourceStore extends MemoryStore {
      close = vi.fn(async () => undefined);
    }

    const store = new ResourceStore();
    const cache = createCacheService(store);

    await cache.onModuleDestroy();
    await cache.close();

    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it('accepts dispose as a store teardown alias when close is absent', async () => {
    class DisposableStore extends MemoryStore {
      dispose = vi.fn(async () => undefined);
    }

    const store = new DisposableStore();
    const cache = createCacheService(store);

    await cache.close();

    expect(store.dispose).toHaveBeenCalledTimes(1);
  });

  it('does not write a remember value after close starts while the loader is in flight', async () => {
    const loaderEntered = createDeferred<void>();
    const loaderDeferred = createDeferred<{ computed: boolean }>();
    const store: CacheStore = {
      close: vi.fn(async () => undefined),
      del: vi.fn(async () => undefined),
      get: vi.fn(async () => undefined),
      reset: vi.fn(async () => undefined),
      set: vi.fn(async () => undefined),
    };
    const cache = createCacheService(store);
    const pending = cache.remember('key', () => {
      loaderEntered.resolve();
      return loaderDeferred.promise;
    });
    const settlement = Promise.allSettled([pending]);
    let closeSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await awaitSignal(loaderEntered.promise, 'loader to enter before close');
      expect(store.get).toHaveBeenCalledTimes(1);
      const close = cache.close();
      closeSettlement = Promise.allSettled([close]);
      await awaitSignal(close, 'close without awaiting the origin loader');
    } finally {
      loaderDeferred.resolve({ computed: true });
      await settlement;
      await closeSettlement;
    }

    await expect(pending).resolves.toEqual({ computed: true });
    expect(store.close).toHaveBeenCalledTimes(1);
    expect(store.set).not.toHaveBeenCalled();
    expect(store.del).not.toHaveBeenCalled();
    await expect(cache.get('key')).resolves.toBeUndefined();
    await cache.set('key', { ignored: true });
    await cache.del('key');
    await cache.reset();
    expect(store.get).toHaveBeenCalledTimes(1);
    expect(store.set).not.toHaveBeenCalled();
    expect(store.del).not.toHaveBeenCalled();
    expect(store.reset).not.toHaveBeenCalled();
  });

  it('serializes reset between already-started and later store operations', async () => {
    const events: string[] = [];
    const getEntered = createDeferred<void>();
    const getDeferred = createDeferred<void>();
    const store: CacheStore = {
      async del() {
        events.push('del');
      },
      async get<T>() {
        events.push('get:start');
        getEntered.resolve();
        await getDeferred.promise;
        events.push('get:end');
        return 'before-reset' as T;
      },
      async reset() {
        events.push('reset');
      },
      async set() {
        events.push('set');
      },
    };
    const cache = createCacheService(store);
    const pendingGet = cache.get('key');
    const getSettlement = Promise.allSettled([pendingGet]);
    let pendingReset: Promise<void> | undefined;
    let pendingSet: Promise<void> | undefined;
    let writeSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await awaitSignal(getEntered.promise, 'store read to enter before reset');
      expect(events).toEqual(['get:start']);
      pendingReset = cache.reset();
      pendingSet = cache.set('key', 'after-reset');
      writeSettlement = Promise.allSettled([pendingReset, pendingSet]);
      expect(events).toEqual(['get:start']);
    } finally {
      getDeferred.resolve();
      await getSettlement;
      await writeSettlement;
    }

    await expect(pendingGet).resolves.toBe('before-reset');
    await pendingReset;
    await pendingSet;
    expect(events).toEqual(['get:start', 'get:end', 'reset', 'set']);
  });

  it('does not let a reset-interrupted remember register stale inflight work for later callers', async () => {
    const events: string[] = [];
    const getEntered = createDeferred<void>();
    const getDeferred = createDeferred<void>();
    const oldLoaderEntered = createDeferred<void>();
    const oldLoaderDeferred = createDeferred<{ source: 'old' }>();
    const store: CacheStore = {
      async del() {
        events.push('del');
      },
      async get<T>() {
        events.push('get:start');
        getEntered.resolve();
        await getDeferred.promise;
        events.push('get:end');
        return undefined as T | undefined;
      },
      async reset() {
        events.push('reset');
      },
      async set() {
        events.push('set');
      },
    };
    const cache = createCacheService(store);
    const oldLoader = vi.fn(() => {
      oldLoaderEntered.resolve();
      return oldLoaderDeferred.promise;
    });
    const newLoader = vi.fn(async () => ({ source: 'new' as const }));

    const oldPending = cache.remember('key', oldLoader);
    const oldSettlement = Promise.allSettled([oldPending]);
    let resetSettlement: Promise<PromiseSettledResult<void>[]> | undefined;
    let newSettlement: Promise<PromiseSettledResult<{ source: 'new' }>[]> | undefined;
    try {
      await awaitSignal(getEntered.promise, 'remember store read to enter');
      expect(events).toEqual(['get:start']);
      const pendingReset = cache.reset();
      resetSettlement = Promise.allSettled([pendingReset]);
      getDeferred.resolve();
      await awaitSignal(pendingReset, 'reset to drain store read but not the origin loader');
      await awaitSignal(oldLoaderEntered.promise, 'old origin loader to enter');
      const newPending = cache.remember('key', newLoader);
      newSettlement = Promise.allSettled([newPending]);
      await awaitSignal(newPending, 'replacement origin loader to settle');
      await expect(newPending).resolves.toEqual({ source: 'new' });
      expect(newLoader).toHaveBeenCalledTimes(1);
      expect(oldLoader).toHaveBeenCalledTimes(1);
    } finally {
      getDeferred.resolve();
      oldLoaderDeferred.resolve({ source: 'old' });
      await Promise.all([oldSettlement, resetSettlement, newSettlement]);
    }
    await expect(oldPending).resolves.toEqual({ source: 'old' });
    expect(events).toEqual(['get:start', 'get:end', 'reset', 'get:start', 'get:end', 'set']);
  });
});
