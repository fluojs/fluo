import { describe, expect, it, vi } from 'vitest';

import { CacheService } from './service.js';
import { MemoryStore } from './stores/memory-store.js';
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

describe('CacheService shutdown ordering', () => {
  it.each([
    { outcome: 'success', observerMode: 'none' },
    { outcome: 'error', observerMode: 'none' },
    { outcome: 'success', observerMode: 'pending' },
    { outcome: 'error', observerMode: 'throw' },
    { outcome: 'error', observerMode: 'reject' },
  ] as const)(
    'shares one teardown $outcome with reentrant, concurrent and repeated callers (observer: $observerMode)',
    async ({ outcome, observerMode }) => {
      // Given
      const reducerEntered = createDeferred<void>();
      const reducerRelease = createDeferred<void>();
      const closeEntered = createDeferred<void>();
      const closeRelease = createDeferred<void>();
      const observerRelease = createDeferred<void>();
      const failure = new Error('store close failed');
      const observerFailure = new Error('observer failed');
      const events: string[] = [];
      const close = vi.fn(async () => {
        events.push('close:start');
        closeEntered.resolve();
        await closeRelease.promise;
        events.push('close:end');
        if (outcome === 'error') {
          throw failure;
        }
      });
      const dispose = vi.fn(async () => undefined);
      const store = Object.assign(new MemoryStore(), { close, dispose });
      const onCacheOperation = vi.fn(() => {
        switch (observerMode) {
          case 'throw':
            throw observerFailure;
          case 'reject':
            return Promise.reject(observerFailure);
          case 'pending':
            return observerRelease.promise;
          case 'none':
            return;
        }
      });
      const cache = new CacheService(store, {
        ...cacheOptions,
        observer: observerMode === 'none' ? undefined : { onCacheOperation },
      });
      const closeSettlements: Promise<PromiseSettledResult<void>[]>[] = [];
      const trackClose = (request: Promise<void>) => {
        closeSettlements.push(Promise.allSettled([request]));
        return request;
      };
      let reentrantClose: Promise<void> | undefined;
      const update = cache.update('private:key', async (_value, { signal }) => {
        signal.addEventListener(
          'abort',
          () => {
            reentrantClose = trackClose(cache.onModuleDestroy());
          },
          { once: true },
        );
        reducerEntered.resolve();
        await reducerRelease.promise;
        events.push('reducer:settled');
        return { action: 'set', value: 'discarded' };
      });
      const updateSettlement = Promise.allSettled([update]);

      try {
        await awaitSignal(reducerEntered.promise, 'update reducer to enter');
        // When
        const firstClose = trackClose(cache.close());
        const concurrentLifecycleClose = trackClose(cache.onModuleDestroy());
        const firstCompletion = firstClose.then(
          () => {
            events.push('first:complete');
          },
          () => {
            events.push('first:rejected');
          },
        );
        const concurrentCompletion = concurrentLifecycleClose.then(
          () => {
            events.push('concurrent:complete');
          },
          () => {
            events.push('concurrent:rejected');
          },
        );

        // Then
        expect(reentrantClose).toBe(firstClose);
        expect(concurrentLifecycleClose).toBe(firstClose);
        expect(close).not.toHaveBeenCalled();
        reducerRelease.resolve();
        await awaitSignal(closeEntered.promise, 'store close to enter');
        const duringClose = trackClose(cache.close());
        const duringLifecycleClose = trackClose(cache.onModuleDestroy());
        expect(duringClose).toBe(firstClose);
        expect(duringLifecycleClose).toBe(firstClose);
        expect(close).toHaveBeenCalledTimes(1);
        expect(events).toEqual(['reducer:settled', 'close:start']);

        closeRelease.resolve();
        await awaitSignal(firstCompletion, 'close without awaiting the observer');
        await concurrentCompletion;
        const repeatedClose = trackClose(cache.close());
        expect(repeatedClose).toBe(firstClose);
        expect(await updateSettlement).toEqual([
          { status: 'rejected', reason: expect.objectContaining({ code: 'closed' }) },
        ]);
        const settlement = outcome === 'error' ? 'rejected' : 'complete';
        expect(events).toEqual([
          'reducer:settled',
          'close:start',
          'close:end',
          `first:${settlement}`,
          `concurrent:${settlement}`,
        ]);
        for (const [result] of await Promise.all(closeSettlements)) {
          if (outcome === 'error') {
            expect(result?.status === 'rejected' && result.reason).toBe(failure);
          } else {
            expect(result).toEqual({ status: 'fulfilled', value: undefined });
          }
        }
        expect(close.mock.contexts).toEqual([store]);
        expect(dispose).not.toHaveBeenCalled();
        if (observerMode !== 'none') {
          expect(onCacheOperation).toHaveBeenCalledExactlyOnceWith({
            operation: 'close',
            outcome,
            durationMs: expect.any(Number),
          });
        }
      } finally {
        reducerRelease.resolve();
        closeRelease.resolve();
        observerRelease.resolve();
        await updateSettlement;
        await Promise.all(closeSettlements);
      }
    },
  );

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
