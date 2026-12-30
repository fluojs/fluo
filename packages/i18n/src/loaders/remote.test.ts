import { describe, expect, it, vi } from 'vitest';

import { I18nError } from '../errors.js';
import type { I18nErrorCode, I18nMessageTree } from '../types.js';
import type { I18nLoader, I18nLoaderLoadOptions } from './remote.js';
import { CachedRemoteI18nLoader, RemoteI18nLoader } from './remote.js';

function createDeferredCatalog() {
  let resolveCatalog: ((catalog: I18nMessageTree) => void) | undefined;
  const promise = new Promise<I18nMessageTree>((resolve) => {
    resolveCatalog = resolve;
  });

  if (resolveCatalog === undefined) {
    throw new TypeError('Promise executor did not initialize its resolver synchronously.');
  }

  return { promise, resolve: resolveCatalog };
}

async function expectI18nRejection(action: () => Promise<unknown>, code: I18nErrorCode): Promise<void> {
  try {
    await action();
  } catch (error) {
    expect(error).toBeInstanceOf(I18nError);
    expect((error as I18nError).code).toBe(code);
    return;
  }

  throw new Error(`Expected action to fail with ${code}.`);
}

function expectI18nThrow(action: () => unknown, code: I18nErrorCode): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(I18nError);
    expect((error as I18nError).code).toBe(code);
    return;
  }

  throw new Error(`Expected action to fail with ${code}.`);
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

describe('@fluojs/i18n/loaders/remote', () => {
  it('loads and freezes remote object catalogs from locale and namespace requests', async () => {
    const providerCatalog = { save: 'Save', nested: { cancel: 'Cancel' } };
    const loader = RemoteI18nLoader.create({
      provider: ({ locale, namespace, signal }) => {
        expect(locale).toBe('en');
        expect(namespace).toBe('common/actions');
        expect(signal.aborted).toBe(false);
        return providerCatalog;
      },
    });

    const catalog = await loader.load('en', 'common/actions');

    providerCatalog.nested.cancel = 'Changed';
    expect(catalog).toEqual({ save: 'Save', nested: { cancel: 'Cancel' } });
    expect(Object.isFrozen(catalog)).toBe(true);
    expect(Object.isFrozen(catalog.nested)).toBe(true);
  });

  it('preserves own __proto__ message keys from remote provider catalogs', async () => {
    // Given: a provider result with an own message key that collides with Object.prototype.
    const providerCatalog: I18nMessageTree = {};
    Object.defineProperty(providerCatalog, '__proto__', { enumerable: true, value: 'Prototype-safe' });
    const loader = RemoteI18nLoader.create({ provider: () => providerCatalog });

    // When: the remote loader snapshots that catalog.
    const catalog = await loader.load('en', 'common');

    // Then: the valid own key remains a frozen catalog entry.
    expect(Object.hasOwn(catalog, '__proto__')).toBe(true);
    expect(catalog.__proto__).toBe('Prototype-safe');
    expect(Object.isFrozen(catalog)).toBe(true);
  });

  it('rejects cyclic remote provider catalogs with the stable invalid catalog code', async () => {
    // Given: a provider result whose nested catalog tree refers to itself.
    const providerCatalog: Record<string, string | I18nMessageTree> = {};
    providerCatalog.self = providerCatalog;
    const loader = RemoteI18nLoader.create({ provider: () => providerCatalog });

    // When/Then: loader validation reports the documented error instead of overflowing recursion.
    await expectI18nRejection(() => loader.load('en', 'common'), 'I18N_INVALID_CATALOG');
  });

  it('loads remote JSON string catalogs into immutable message trees', async () => {
    const loader = new RemoteI18nLoader({
      provider: () => JSON.stringify({ title: 'Welcome' }),
    });

    const catalog = await loader.load('en', 'common');

    expect(catalog).toEqual({ title: 'Welcome' });
    expect(Object.isFrozen(catalog)).toBe(true);
  });

  it('does not cache catalogs and delegates caching policy to the provider', async () => {
    let providerCalls = 0;
    const loader = new RemoteI18nLoader({
      provider: () => {
        providerCalls += 1;
        return { title: `Welcome ${providerCalls}` };
      },
    });

    await expect(loader.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    await expect(loader.load('en', 'common')).resolves.toEqual({ title: 'Welcome 2' });
    expect(providerCalls).toBe(2);
  });

  it('caches remote catalogs only through the explicit cache wrapper', async () => {
    let providerCalls = 0;
    let now = 1_000;
    const loader = new RemoteI18nLoader({
      provider: () => {
        providerCalls += 1;
        return { title: `Welcome ${providerCalls}` };
      },
    });
    const cached = CachedRemoteI18nLoader.create({ loader, now: () => now, ttlMs: 100, version: 'v1' });

    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    now = 1_101;
    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 2' });
    expect(providerCalls).toBe(2);
  });

  it('starts a cache entry TTL after its catalog load succeeds', async () => {
    let now = 1_000;
    let providerCalls = 0;
    const loader: I18nLoader = {
      load: async () => {
        providerCalls += 1;
        now = 1_050;
        return { title: `Welcome ${providerCalls}` };
      },
    };
    const cached = CachedRemoteI18nLoader.create({ loader, now: () => now, ttlMs: 100 });

    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    now = 1_149;
    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    now = 1_150;
    await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'Welcome 2' });

    expect(providerCalls).toBe(2);
  });

  it('separates default cache entries by caller-owned catalog version', async () => {
    let providerCalls = 0;
    const loader = new RemoteI18nLoader({
      provider: () => {
        providerCalls += 1;
        return { title: `Welcome ${providerCalls}` };
      },
    });
    const stableCatalog = CachedRemoteI18nLoader.create({ loader, ttlMs: 1_000, version: 'stable' });
    const canaryCatalog = CachedRemoteI18nLoader.create({ loader, ttlMs: 1_000, version: 'canary' });

    await expect(stableCatalog.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    await expect(stableCatalog.load('en', 'common')).resolves.toEqual({ title: 'Welcome 1' });
    await expect(canaryCatalog.load('en', 'common')).resolves.toEqual({ title: 'Welcome 2' });
    await expect(canaryCatalog.load('en', 'common')).resolves.toEqual({ title: 'Welcome 2' });
    expect(providerCalls).toBe(2);
  });

  it('shares a custom cache key and lets either request invalidate it', async () => {
    let providerCalls = 0;
    const loader = new RemoteI18nLoader({
      provider: ({ locale, namespace }) => {
        providerCalls += 1;
        return { title: `${locale}/${namespace}/${providerCalls}` };
      },
    });
    const cached = new CachedRemoteI18nLoader({
      getCacheKey: ({ version }) => `shared:${version}`,
      loader,
      ttlMs: 1_000,
      version: 'catalog-2026-05-11',
    });

    await expect(cached.load('ko', 'common')).resolves.toEqual({ title: 'ko/common/1' });
    await expect(cached.load('en', 'admin')).resolves.toEqual({ title: 'ko/common/1' });
    cached.invalidate('ko', 'common');
    await expect(cached.load('en', 'admin')).resolves.toEqual({ title: 'en/admin/2' });
    await expect(cached.load('ko', 'common')).resolves.toEqual({ title: 'en/admin/2' });
    cached.invalidate('en', 'admin');
    await expect(cached.load('ko', 'common')).resolves.toEqual({ title: 'ko/common/3' });
    cached.clear();
    await expect(cached.load('ko', 'common')).resolves.toEqual({ title: 'ko/common/4' });
    expect(providerCalls).toBe(4);
  });

  describe.each(['invalidate', 'clear'] as const)('%s cache invalidation', (operation) => {
    it.each(['fresh first', 'stale first'] as const)(
      'never caches the invalidated load (%s)',
      async (completionOrder) => {
        const stale = createDeferredCatalog();
        const fresh = createDeferredCatalog();
        const provider = vi
          .fn(async (): Promise<I18nMessageTree> => ({ title: 'unexpected extra load' }))
          .mockImplementationOnce(() => stale.promise)
          .mockImplementationOnce(() => fresh.promise);
        const loader = RemoteI18nLoader.create({ provider });
        const cached = CachedRemoteI18nLoader.create({ loader, ttlMs: 100, now: () => 0 });

        const staleLoad = cached.load('en', 'common');
        cached[operation]('en', 'common');

        if (completionOrder === 'stale first') {
          stale.resolve({ title: 'old' });
          await expect(staleLoad).resolves.toEqual({ title: 'old' });
        }

        const freshLoad = cached.load('en', 'common');
        fresh.resolve({ title: 'new' });
        await expect(freshLoad).resolves.toEqual({ title: 'new' });

        if (completionOrder === 'fresh first') {
          stale.resolve({ title: 'old' });
          await expect(staleLoad).resolves.toEqual({ title: 'old' });
        }

        await expect(cached.load('en', 'common')).resolves.toEqual({ title: 'new' });
        expect(provider).toHaveBeenCalledTimes(2);
      },
    );
  });

  it('keeps an in-flight load cacheable when a different key is invalidated', async () => {
    const pending = createDeferredCatalog();
    const provider = vi.fn(() => pending.promise);
    const loader = RemoteI18nLoader.create({ provider });
    const cached = CachedRemoteI18nLoader.create({ loader, ttlMs: 100, now: () => 0 });

    const unaffectedLoad = cached.load('en', 'admin');
    cached.invalidate('en', 'common');
    pending.resolve({ title: 'Admin' });

    await expect(unaffectedLoad).resolves.toEqual({ title: 'Admin' });
    await expect(cached.load('en', 'admin')).resolves.toEqual({ title: 'Admin' });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('fails with a stable code for missing remote catalogs', async () => {
    const undefinedLoader = new RemoteI18nLoader({ provider: () => undefined });
    const nullLoader = new RemoteI18nLoader({ provider: () => null });

    await expectI18nRejection(() => undefinedLoader.load('en', 'missing'), 'I18N_MISSING_CATALOG');
    await expectI18nRejection(() => nullLoader.load('en', 'missing'), 'I18N_MISSING_CATALOG');
  });

  it('fails with a stable code for malformed JSON and invalid message tree shapes', async () => {
    const malformedLoader = new RemoteI18nLoader({ provider: () => '{' });
    const arrayLoader = new RemoteI18nLoader({ provider: () => ['not', 'a', 'tree'] });
    const invalidEntryLoader = new RemoteI18nLoader({ provider: () => ({ enabled: true }) });
    const emptyKeyLoader = new RemoteI18nLoader({ provider: () => ({ '': 'blank' }) });

    await expectI18nRejection(() => malformedLoader.load('en', 'common'), 'I18N_INVALID_CATALOG');
    await expectI18nRejection(() => arrayLoader.load('en', 'common'), 'I18N_INVALID_CATALOG');
    await expectI18nRejection(() => invalidEntryLoader.load('en', 'common'), 'I18N_INVALID_CATALOG');
    await expectI18nRejection(() => emptyKeyLoader.load('en', 'common'), 'I18N_INVALID_CATALOG');
  });

  it('wraps provider failures with a stable loader failure code', async () => {
    const loader = new RemoteI18nLoader({
      provider: () => {
        throw new Error('network unavailable');
      },
    });

    await expectI18nRejection(() => loader.load('en', 'common'), 'I18N_LOADER_FAILED');
  });

  it('preserves provider-thrown i18n errors without remapping', async () => {
    const providerError = new I18nError('backend reported a missing catalog', 'I18N_MISSING_CATALOG');
    const loader = new RemoteI18nLoader({
      provider: () => {
        throw providerError;
      },
    });

    await expect(loader.load('en', 'common')).rejects.toBe(providerError);
  });

  it('aborts provider work and rejects with a stable timeout code', async () => {
    vi.useFakeTimers();
    let observedSignal: AbortSignal | undefined;
    const loader = new RemoteI18nLoader({
      provider: async ({ signal }) => {
        observedSignal = signal;
        await waitForAbort(signal);
        return { title: 'timed out' };
      },
      timeoutMs: 100,
    });

    try {
      const load = loader.load('en', 'common');
      const rejection = expectI18nRejection(() => load, 'I18N_LOADER_TIMEOUT');
      await vi.advanceTimersByTimeAsync(100);

      await rejection;
      if (observedSignal === undefined) {
        throw new Error('Expected the provider to receive the loader signal.');
      }
      expect(observedSignal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects already-aborted caller signals before provider invocation', async () => {
    const controller = new AbortController();
    let providerCalls = 0;
    const loader = new RemoteI18nLoader({
      provider: () => {
        providerCalls += 1;
        return { title: 'unused' };
      },
    });

    controller.abort();

    await expectI18nRejection(() => loader.load('en', 'common', { signal: controller.signal }), 'I18N_LOADER_ABORTED');
    expect(providerCalls).toBe(0);
  });

  it('propagates caller cancellation to the remote provider', async () => {
    const controller = new AbortController();
    const loader = new RemoteI18nLoader({
      provider: ({ signal }) => waitForAbort(signal).then(() => ({ title: 'cancelled' })),
    });

    const load = loader.load('en', 'common', { signal: controller.signal });
    controller.abort();

    await expectI18nRejection(() => load, 'I18N_LOADER_ABORTED');
  });

  it('rejects invalid constructor, locale, and namespace options before provider calls', async () => {
    let providerCalls = 0;
    const loader = new RemoteI18nLoader({
      provider: (): I18nMessageTree => {
        providerCalls += 1;
        return { title: 'unused' };
      },
    });

    expectI18nThrow(
      () => new RemoteI18nLoader({ provider: undefined } as unknown as { readonly provider: () => unknown }),
      'I18N_INVALID_LOADER_OPTIONS',
    );
    expectI18nThrow(() => new RemoteI18nLoader({ provider: () => ({}), timeoutMs: 0 }), 'I18N_INVALID_LOADER_OPTIONS');
    expectI18nThrow(
      () => new RemoteI18nLoader({ provider: () => ({}), timeoutMs: 2_147_483_648 }),
      'I18N_INVALID_LOADER_OPTIONS',
    );
    await expectI18nRejection(() => loader.load('../en', 'common'), 'I18N_INVALID_LOADER_OPTIONS');
    await expectI18nRejection(() => loader.load('en', '.'), 'I18N_INVALID_LOADER_OPTIONS');
    await expectI18nRejection(() => loader.load('en', 'common.json'), 'I18N_INVALID_LOADER_OPTIONS');
    await expectI18nRejection(() => loader.load('en', 'admin//common'), 'I18N_INVALID_LOADER_OPTIONS');
    await expectI18nRejection(() => loader.load('en', '../secrets'), 'I18N_INVALID_LOADER_OPTIONS');
    expect(providerCalls).toBe(0);
  });

  it('is available from the remote loader subpath', async () => {
    const remote = await import('./remote.js');
    const loaderLoadOptions: I18nLoaderLoadOptions = {};
    const loader: I18nLoader = new RemoteI18nLoader({ provider: () => ({ title: 'typed' }) });

    expect(remote.RemoteI18nLoader).toBe(RemoteI18nLoader);
    expect(remote.CachedRemoteI18nLoader).toBe(CachedRemoteI18nLoader);
    expect(Object.keys(remote).sort()).toEqual(['CachedRemoteI18nLoader', 'RemoteI18nLoader']);
    await expect(loader.load('en', 'common', loaderLoadOptions)).resolves.toEqual({ title: 'typed' });
  });
});
