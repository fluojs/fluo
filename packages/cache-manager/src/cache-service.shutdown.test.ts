import { describe, expect, it, vi } from 'vitest';

import { CacheService } from './service.js';
import type { CacheStore, NormalizedCacheModuleOptions } from './types.js';

const cacheOptions: NormalizedCacheModuleOptions = {
  rememberCacheErrors: 'throw',
  global: false,
  httpKeyStrategy: 'route',
  keyPrefix: 'fluo:cache:',
  principalScopeResolver: undefined,
  store: 'memory',
  ttl: 0,
};

interface Deferred<T> {
  readonly promise: Promise<T>;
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

async function awaitSignal(signal: Promise<void>, description: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([signal, new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${description}.`)), 1_000);
    })]);
  } finally {
    clearTimeout(timeout);
  }
}

describe('CacheService shutdown ordering', () => {
  it('shares teardown completion across concurrent and repeated close callers', async () => {
    // Given
    const closeEntered = createDeferred<void>();
    const closeDeferred = createDeferred<void>();
    const events: string[] = [];
    const close = vi.fn(async () => {
      events.push('close:start');
      closeEntered.resolve();
      await closeDeferred.promise;
      events.push('close:end');
    });
    const store: CacheStore = {
      close,
      async del() {},
      async get() {
        return undefined;
      },
      async reset() {},
      async set() {},
    };
    const cache = new CacheService(store, cacheOptions);

    // When
    const firstClose = cache.close();
    const concurrentLifecycleClose = cache.onModuleDestroy();
    const settlement = Promise.allSettled([firstClose, concurrentLifecycleClose]);
    const completion = Promise.all([
      firstClose.then(() => events.push('first:complete'), () => events.push('first:rejected')),
      concurrentLifecycleClose.then(() => events.push('concurrent:complete'), () => events.push('concurrent:rejected')),
    ]);
    try {
      await awaitSignal(closeEntered.promise, 'store close to enter');
      expect(close).toHaveBeenCalledTimes(1);
      expect(concurrentLifecycleClose).toBe(firstClose);
    } finally {
      closeDeferred.resolve();
      await settlement;
      await completion;
    }
    await expect(firstClose).resolves.toBeUndefined();
    await expect(concurrentLifecycleClose).resolves.toBeUndefined();
    const repeatedClose = cache.close();

    // Then
    expect(repeatedClose).toBe(firstClose);
    await expect(repeatedClose).resolves.toBeUndefined();
    expect(close).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['close:start', 'close:end', 'first:complete', 'concurrent:complete']);
  });

  it('shares teardown failure across concurrent and repeated close callers', async () => {
    // Given
    const failure = new Error('store close failed');
    const close = vi.fn(async () => {
      throw failure;
    });
    const store: CacheStore = {
      close,
      async del() {},
      async get() {
        return undefined;
      },
      async reset() {},
      async set() {},
    };
    const cache = new CacheService(store, cacheOptions);

    // When
    const firstClose = cache.close();
    const concurrentLifecycleClose = cache.onModuleDestroy();
    const concurrentResults = await Promise.allSettled([firstClose, concurrentLifecycleClose]);
    const repeatedClose = cache.close();

    // Then
    expect(concurrentLifecycleClose).toBe(firstClose);
    expect(concurrentResults).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    await expect(firstClose).rejects.toBe(failure);
    await expect(concurrentLifecycleClose).rejects.toBe(failure);
    expect(repeatedClose).toBe(firstClose);
    await expect(repeatedClose).rejects.toBe(failure);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('waits for an in-flight store get before closing the store exactly once', async () => {
    // Given
    const events: string[] = [];
    const getEntered = createDeferred<void>();
    const getDeferred = createDeferred<undefined>();
    const close = vi.fn(async () => {
      events.push('close');
    });
    const store: CacheStore = {
      close,
      async del() {},
      async get() {
        events.push('get:start');
        getEntered.resolve();
        await getDeferred.promise;
        events.push('get:end');
        return undefined;
      },
      async reset() {},
      async set() {},
    };
    const cache = new CacheService(store, cacheOptions);
    const pendingGet = cache.get('key');
    const getSettlement = Promise.allSettled([pendingGet]);
    let pendingClose: Promise<void> | undefined;
    let closeSettlement: Promise<PromiseSettledResult<void>[]> | undefined;

    try {
      await awaitSignal(getEntered.promise, 'store get to enter');
      expect(events).toEqual(['get:start']);
      pendingClose = cache.close();
      closeSettlement = Promise.allSettled([pendingClose]);
      expect(close).not.toHaveBeenCalled();
    } finally {
      getDeferred.resolve(undefined);
      await getSettlement;
      await closeSettlement;
    }
    await expect(pendingGet).resolves.toBeUndefined();
    await pendingClose;
    await cache.close();

    expect(events).toEqual(['get:start', 'get:end', 'close']);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('waits for an in-flight store set before disposing the store exactly once', async () => {
    // Given
    const events: string[] = [];
    const setEntered = createDeferred<void>();
    const setDeferred = createDeferred<void>();
    const dispose = vi.fn(async () => {
      events.push('dispose');
    });
    const store: CacheStore = {
      async del() {},
      dispose,
      async get() {
        return undefined;
      },
      async reset() {},
      async set() {
        events.push('set:start');
        setEntered.resolve();
        await setDeferred.promise;
        events.push('set:end');
      },
    };
    const cache = new CacheService(store, cacheOptions);
    const pendingSet = cache.set('key', 'value');
    const setSettlement = Promise.allSettled([pendingSet]);
    let pendingClose: Promise<void> | undefined;
    let closeSettlement: Promise<PromiseSettledResult<void>[]> | undefined;

    try {
      await awaitSignal(setEntered.promise, 'store set to enter');
      expect(events).toEqual(['set:start']);
      pendingClose = cache.close();
      closeSettlement = Promise.allSettled([pendingClose]);
      expect(dispose).not.toHaveBeenCalled();
    } finally {
      setDeferred.resolve();
      await setSettlement;
      await closeSettlement;
    }
    await pendingSet;
    await pendingClose;
    await cache.close();

    expect(events).toEqual(['set:start', 'set:end', 'dispose']);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
