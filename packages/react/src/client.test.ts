import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type ClientNavigationEnvironment, createClientNavigationStore } from './client/store.js';
import { createClientFormStore } from './client/form-store.js';
import {
  createReactRouteSnapshot,
  Link,
  ReactClientRouterProvider,
  type ReactNavigationLoadResult,
  useNavigation,
  useParams,
  usePathname,
  useRouter,
  useRouterState,
  useSearchParams,
} from './client.js';

function createEnvironment(href = 'https://example.test/products/sku-42?preview=true') {
  let currentHref = href;
  const listeners = new Set<(eventType: 'hashchange' | 'popstate') => void>();
  const updateHref = (nextHref: string): void => {
    const previousUrl = new URL(currentHref);
    const nextUrl = new URL(nextHref);
    currentHref = nextHref;
    if (
      previousUrl.origin === nextUrl.origin &&
      previousUrl.pathname === nextUrl.pathname &&
      previousUrl.search === nextUrl.search &&
      previousUrl.hash !== nextUrl.hash
    ) {
      for (const listener of listeners) {
        listener('hashchange');
      }
    }
  };
  const assign = vi.fn(updateHref);
  const replace = vi.fn(updateHref);
  const back = vi.fn();
  const reload = vi.fn();
  const environment: ClientNavigationEnvironment = {
    assign,
    back,
    currentHref: () => currentHref,
    reload,
    replace,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    assign,
    back,
    changeFragment: updateHref,
    environment,
    navigateFromHistory(nextHref: string) {
      const previousHash = new URL(currentHref).hash;
      currentHref = nextHref;
      for (const listener of listeners) {
        listener('popstate');
      }
      if (previousHash !== new URL(nextHref).hash) {
        for (const listener of listeners) {
          listener('hashchange');
        }
      }
    },
    reload,
    replace,
  };
}

function observeNavigationContinuation(browser: ClientNavigationEnvironment) {
  let acknowledge: (() => void) | undefined;
  return {
    currentHref: () => {
      // loadAndCommit reads currentHref after the loader settles, immediately
      // before the synchronous stale-result decision and possible commit.
      acknowledge?.();
      acknowledge = undefined;
      return browser.currentHref();
    },
    async deliver(deliverResult: () => void) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          acknowledge = resolve;
          timeout = setTimeout(() => reject(new Error('Navigation continuation did not complete')), 2_000);
          deliverResult();
        });
      } finally {
        clearTimeout(timeout);
        acknowledge = undefined;
      }
    },
  };
}

async function waitForNavigation(
  store: ReturnType<typeof createClientNavigationStore>,
  matches: () => boolean,
  activate: () => void,
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      unsubscribe = store.subscribe(() => {
        if (matches()) resolve();
      });
      timeout = setTimeout(() => reject(new Error('Navigation did not complete')), 2_000);
      activate();
    });
  } finally {
    clearTimeout(timeout);
    unsubscribe();
  }
}

function approvedPrefetch(href: string, expiresAt = Date.now() + 15_000): ReactNavigationLoadResult {
  const url = new URL(href);
  const sku = url.pathname.split('/').at(-1) ?? '';
  return {
    ok: true,
    payload: {
      version: 2,
      buildId: 'test-build',
      url: `${url.pathname}${url.search}`,
      params: { sku },
      destination: { module: './navigation-product.ts', props: { sku } },
    },
    component: () => null,
    prefetchExpiresAt: expiresAt,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

function RouteStateProbe() {
  const navigation = useNavigation();
  const params = useParams();
  const pathname = usePathname();
  const router = useRouter();
  const routerState = useRouterState();
  const searchParams = useSearchParams();

  return createElement(
    'output',
    {
      'data-navigation': navigation.status,
      'data-pathname': pathname,
      'data-router': Object.keys(router).sort().join(','),
      'data-url': routerState.url,
    },
    `${params.sku ?? 'missing'}:${searchParams.get('preview') ?? 'missing'}`,
  );
}

describe('@fluojs/react/client', () => {
  it.each(['refresh', 'navigate'] as const)(
    'requires fresh approval after a form %s instead of reusing anonymous prefetch',
    async (followUp) => {
      // Given: anonymous pre-save destination pages are already approved and cached.
      const browser = createEnvironment();
      const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
      const target = followUp === 'refresh' ? '/products/sku-42?preview=true' : '/products/sku-84';
      const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
      let approve = (_result: ReactNavigationLoadResult): void => {};
      const load = vi.fn(
        () =>
          new Promise<ReactNavigationLoadResult>((resolve) => {
            approve = resolve;
          }),
      );
      const pushState = vi.fn();
      store.connect({
        ...browser.environment,
        prefetchScope: 'anonymous-v1',
        prefetch,
        load,
        pushState,
        replaceState: vi.fn(),
      });
      await store.prefetch('/products/sku-84', {});
      await store.prefetch('/products/sku-126', {});
      const committed = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().params.revision === 'saved') {
            unsubscribe();
            resolve();
          }
        });
      });

      // When: a confirmed save asks the existing router for its post-save GET.
      const approval = store.approveForm(target, followUp, new AbortController().signal, createClientFormStore());
      expect(load).toHaveBeenCalledOnce();
      expect(pushState).not.toHaveBeenCalled();
      const fresh = approvedPrefetch(new URL(target, browser.environment.currentHref()).href);
      if (!fresh.ok) throw new Error('Expected a successful navigation fixture');
      approve({ ...fresh, payload: { ...fresh.payload, params: { revision: 'saved' } } });
      await Promise.all([approval, committed]);

      // Then: only fresh HTTP data commits, and the old anonymous entry is gone.
      expect(await approval).toEqual({ status: 'complete' });
      expect(store.getSnapshot().params).toEqual({ revision: 'saved' });
      store.navigatePrefetchedLink('/products/sku-126');
      expect(load).toHaveBeenCalledTimes(2);
      expect(prefetch).toHaveBeenCalledTimes(2);
    },
    5_000,
  );

  it('consumes an approved prefetch once before requiring another HTTP approval', async () => {
    // Given: a completed public prefetch and a connected browser history.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    const owner = {};
    await store.prefetch('/products/sku-84', owner);
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-84') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: the eligible Link uses the approved entry, leaves, and revisits its URL.
    store.navigatePrefetchedLink('/products/sku-84');
    await completed;
    const elsewhere = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-126') {
          unsubscribe();
          resolve();
        }
      });
    });
    store.router.push('/products/sku-126');
    await elsewhere;
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: the first activation needs no second GET, but consumed entries are not reusable.
    expect(prefetch).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledTimes(2);
    expect(pushState).toHaveBeenCalledWith('https://example.test/products/sku-84');
    expect(store.getSnapshot().params).toEqual({ sku: 'sku-126' });
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('partitions prefetched queries while sharing a pathname with fragment variants', async () => {
    // Given: a public entry for one precise search query.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    await store.prefetch('/products/sku-84?preview=false#first', {});
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-84?preview=false#second') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: a Link clicks the same query with another fragment, then the other query.
    store.navigatePrefetchedLink('/products/sku-84?preview=false#second');
    await completed;
    store.navigatePrefetchedLink('/products/sku-84?preview=true');

    // Then: the approved page follows the click fragment; another query needs fresh HTTP.
    expect(pushState).toHaveBeenCalledWith('https://example.test/products/sku-84?preview=false#second');
    expect(load).toHaveBeenCalledOnce();
    expect(prefetch).toHaveBeenCalledOnce();
  });

  it('skips fragment-only, cross-origin, and non-HTTP prefetch opportunities', async () => {
    // Given: a hydrated provider with a working prefetch loader.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1', prefetch });
    const owner = {};

    // When: unsupported anchors and a native fragment change offer prefetch.
    await Promise.all([
      store.prefetch('#details', owner),
      store.prefetch('https://elsewhere.test/products/sku-84', owner),
      store.prefetch('mailto:user@example.test', owner),
    ]);

    // Then: none makes an anonymous request or changes the route snapshot.
    expect(prefetch).not.toHaveBeenCalled();
    expect(store.getSnapshot().url).toBe('/products/sku-42?preview=true');
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('does not prefetch before hydration or without both scope and importers', async () => {
    // Given: a provider whose application has not supplied both opt-in prerequisites.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const owner = {};

    // When: a Link offers the same destination at each incomplete lifecycle boundary.
    await store.prefetch('/products/sku-84', owner);
    const withoutScope = store.connect({ ...browser.environment, prefetch });
    await store.prefetch('/products/sku-84', owner);
    withoutScope();
    const withoutImporters = store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1' });
    await store.prefetch('/products/sku-84', owner);
    withoutImporters();

    // Then: there is no speculative GET or guessed route change.
    expect(prefetch).not.toHaveBeenCalled();
    expect(store.getSnapshot().url).toBe('/products/sku-42');
  });

  it('skips a fifth simultaneous prefetch instead of queuing it', async () => {
    // Given: four public requests remain active until their own cancellation signals.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const requests: { href: string; resolve: (result: ReactNavigationLoadResult) => void }[] = [];
    const prefetch = vi.fn(
      (href: string) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          requests.push({ href, resolve });
        }),
    );
    store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1', prefetch });
    const owners = Array.from({ length: 5 }, () => ({}));

    // When: five independent Link opportunities occur without completing any response.
    const pending = owners.map((owner, index) => store.prefetch(`/products/sku-${100 + index}`, owner));

    // Then: only four network requests start; the fifth is not retained as a queue item.
    expect(prefetch).toHaveBeenCalledTimes(4);
    requests.forEach(({ href, resolve }) => {
      resolve(approvedPrefetch(href));
    });
    await Promise.all(pending);
    expect(prefetch).toHaveBeenCalledTimes(4);
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('deduplicates simultaneous opportunities for one destination', async () => {
    // Given: a public response held pending while two owners request the same key.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let resolvePrefetch = (_result: ReactNavigationLoadResult) => {};
    const prefetch = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          resolvePrefetch = resolve;
        }),
    );
    store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1', prefetch });
    const first = {};
    const second = {};

    // When: hover and viewport both claim one destination.
    const hovering = store.prefetch('/products/sku-84#details', first);
    const visible = store.prefetch('/products/sku-84#reviews', second);
    resolvePrefetch(approvedPrefetch('https://example.test/products/sku-84'));
    await Promise.all([hovering, visible]);

    // Then: one HTTP approval serves both claims, regardless of their fragments.
    expect(prefetch).toHaveBeenCalledOnce();
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('adopts an in-flight prefetch click without letting hover cancellation abort it', async () => {
    // Given: an in-flight public request with an abort signal and a waiting Link owner.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    let signal: AbortSignal | undefined;
    const prefetch = vi.fn((_href: string, nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<ReactNavigationLoadResult>((resolve) => {
        approve = resolve;
      });
    });
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    const owner = {};
    const loading = store.prefetch('/products/sku-84', owner);
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-84') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: an eligible click adopts the pending GET before pointer exit cancels its owner.
    store.navigatePrefetchedLink('/products/sku-84');
    store.cancelPrefetch('/products/sku-84', owner);
    approve(approvedPrefetch('https://example.test/products/sku-84'));
    await Promise.all([loading, completed]);

    // Then: no second GET or abort loses the adopted page or its server-owned params.
    expect(signal?.aborted).toBe(false);
    expect(prefetch).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();
    expect(pushState).toHaveBeenCalledOnce();
    expect(store.getSnapshot().params).toEqual({ sku: 'sku-84' });
  });

  it('keeps shared prefetch alive until its last owner leaves', async () => {
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let signal: AbortSignal | undefined;
    const prefetch = vi.fn((_href: string, nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<ReactNavigationLoadResult>(() => {});
    });
    store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1', prefetch });
    const first = {};
    const second = {};
    const hovering = store.prefetch('/products/sku-84#details', first);
    const visible = store.prefetch('/products/sku-84#reviews', second);

    store.cancelPrefetch('/products/sku-84#details', first);

    expect(signal?.aborted).toBe(false);
    expect(prefetch).toHaveBeenCalledOnce();
    store.cancelPrefetch('/products/sku-84#reviews', second);
    await Promise.all([hovering, visible]);
    expect(signal?.aborted).toBe(true);
  });

  it('detaches a cancelled prefetch before its abort listener requests the same key', async () => {
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const first = {};
    const replacement = {};
    let replacementWork: Promise<void> | undefined;
    const signals: AbortSignal[] = [];
    const prefetch = vi.fn((_href: string, signal: AbortSignal) => {
      signals.push(signal);
      if (signals.length === 1) {
        signal.addEventListener(
          'abort',
          () => {
            replacementWork = store.prefetch('/products/sku-84', replacement);
          },
          { once: true },
        );
      }
      return new Promise<ReactNavigationLoadResult>(() => {});
    });
    store.connect({ ...browser.environment, prefetchScope: 'anonymous-v1', prefetch });
    const original = store.prefetch('/products/sku-84', first);

    store.cancelPrefetch('/products/sku-84', first);
    await original;

    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    store.cancelPrefetch('/products/sku-84', replacement);
    await replacementWork;
    expect(signals[1]?.aborted).toBe(true);
  });

  it('evicts the least recently used entry when the cache reaches 32 pages', async () => {
    // Given: one provider has completed 32 distinct public representations.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    const owner = {};
    for (let index = 0; index < 32; index++) {
      await store.prefetch(`/products/sku-${100 + index}`, owner);
    }

    // When: the oldest entry is touched before admitting a thirty-third page.
    await store.prefetch('/products/sku-100', owner);
    await store.prefetch('/products/sku-132', owner);
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-100') {
          unsubscribe();
          resolve();
        }
      });
    });
    store.navigatePrefetchedLink('/products/sku-100');
    await completed;
    store.navigatePrefetchedLink('/products/sku-101');

    // Then: the touched entry is reused while the actual least-recent entry reloads.
    expect(prefetch).toHaveBeenCalledTimes(33);
    expect(load).toHaveBeenCalledOnce();
    expect(pushState).toHaveBeenCalledWith('https://example.test/products/sku-100');
  });

  it('never consumes a completed prefetch at the exact freshness deadline', async () => {
    // Given: one public result expires exactly 15 seconds after admission.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    await store.prefetch('/products/sku-84', {});

    // When: the eligible Link activates at the first expired millisecond.
    vi.setSystemTime(Date.now() + 15_000);
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: a fresh credentialed navigation replaces expired anonymous data.
    expect(load).toHaveBeenCalledOnce();
    expect(prefetch).toHaveBeenCalledOnce();
  });

  it('cancels an unclaimed prefetch and ignores a response delivered after abort', async () => {
    // Given: the network can deliver a late approved result despite cancellation.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    let signal: AbortSignal | undefined;
    const prefetch = vi.fn((_href: string, nextSignal: AbortSignal) => {
      signal = nextSignal;
      return new Promise<ReactNavigationLoadResult>((resolve) => {
        approve = resolve;
      });
    });
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    const owner = {};
    const pending = store.prefetch('/products/sku-84', owner);

    // When: the owner leaves before adoption but the network still reports success.
    store.cancelPrefetch('/products/sku-84', owner);
    approve(approvedPrefetch('https://example.test/products/sku-84'));
    await pending;
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: cancellation creates no cached entry, history commit, or document fallback.
    expect(signal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledOnce();
    expect(pushState).not.toHaveBeenCalled();
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('cancels pending prefetch when browser history activates a fragment', async () => {
    // Given: a public request remains pending while the browser owns fragment history.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true',
      }),
    );
    let approve = (_result: ReactNavigationLoadResult) => {};
    let signal: AbortSignal | undefined;
    const prefetch = vi.fn((_href: string, pendingSignal: AbortSignal) => {
      signal = pendingSignal;
      return new Promise<ReactNavigationLoadResult>((resolve) => {
        approve = resolve;
      });
    });
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    const pending = store.prefetch('/products/sku-84', {});

    // When: a same-document fragment activates before the prefetch finishes.
    browser.changeFragment('https://example.test/products/sku-42?preview=true#details');
    approve(approvedPrefetch('https://example.test/products/sku-84'));
    await pending;
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: the stale anonymous response cannot be consumed after history activation.
    expect(signal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledOnce();
    expect(store.getSnapshot().hash).toBe('#details');
  });

  it('discards pending and completed prefetches when the provider disconnects', async () => {
    // Given: one completed entry and one pending entry belong to the same provider.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    let pendingSignal: AbortSignal | undefined;
    const prefetch = vi.fn((href: string, signal: AbortSignal) =>
      href.endsWith('/sku-84')
        ? Promise.resolve(approvedPrefetch(href))
        : new Promise<ReactNavigationLoadResult>((resolve) => {
            pendingSignal = signal;
            approve = resolve;
          }),
    );
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    const disconnect = store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    await store.prefetch('/products/sku-84', {});
    const pending = store.prefetch('/products/sku-126', {});

    // When: the provider unmounts before the second network result is delivered.
    disconnect();
    approve(approvedPrefetch('https://example.test/products/sku-126'));
    await pending;
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState: vi.fn(),
    });
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: old work was aborted and neither old page survives a new connection.
    expect(pendingSignal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledOnce();
    expect(pushState).not.toHaveBeenCalled();
  });

  it('invalidates completed and pending entries at an explicit mutation boundary', async () => {
    // Given: a completed public page and another pending anonymous response.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    let pendingSignal: AbortSignal | undefined;
    const prefetch = vi.fn((href: string, signal: AbortSignal) =>
      href.endsWith('/sku-84')
        ? Promise.resolve(approvedPrefetch(href))
        : new Promise<ReactNavigationLoadResult>((resolve) => {
            pendingSignal = signal;
            approve = resolve;
          }),
    );
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    await store.prefetch('/products/sku-84', {});
    const pending = store.prefetch('/products/sku-126', {});

    // When: the application explicitly invalidates after changing auth or page data.
    store.router.invalidate();
    approve(approvedPrefetch('https://example.test/products/sku-126'));
    await pending;
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: both generations were discarded, requiring credentialed approval.
    expect(pendingSignal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledOnce();
  });

  it('settles in-flight navigation to idle when invalidate cancels it', async () => {
    // Given: a committed soft page, a completed prefetch entry, and a deferred in-flight push.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const committedPage = vi.fn(() => null);
    const approvedLoad = (href: string, page: () => null) => {
      const approved = approvedPrefetch(href);
      if (!approved.ok) {
        throw new Error('approvedPrefetch always resolves ok');
      }
      return { ...approved, component: page };
    };
    const requests: { href: string; resolve: (result: ReactNavigationLoadResult) => void }[] = [];
    const load = vi.fn(
      (href: string) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          requests.push({ href, resolve });
        }),
    );
    const prefetch = vi.fn(async (href: string) => approvedPrefetch(href));
    const pushState = vi.fn();
    const replaceState = vi.fn();
    const late = observeNavigationContinuation(browser.environment);
    const disconnect = store.connect({
      ...browser.environment,
      currentHref: late.currentHref,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState,
      replaceState,
    });
    const statuses: string[] = [];
    const unsubscribe = store.subscribe(() => statuses.push(store.getSnapshot().navigation.status));
    try {
      await waitForNavigation(
        store,
        () => store.getSnapshot().navigation.status === 'complete',
        () => {
          store.router.push('/products/sku-84');
          requests[0]?.resolve(approvedLoad('https://example.test/products/sku-84', committedPage));
        },
      );
      const committedElement = store.getDestination();
      await store.prefetch('/products/sku-210', {});
      store.router.push('/products/sku-126');
      expect(store.getSnapshot().navigation).toEqual({
        destination: '/products/sku-126',
        status: 'navigating',
        type: 'push',
      });

      // When: the application invalidates while the credentialed navigation is still in flight.
      store.router.invalidate();

      // Then: navigation settles immediately to idle over the retained committed route and element.
      expect(statuses.at(-1)).toBe('idle');
      expect(store.getSnapshot().navigation).toEqual({ status: 'idle', type: null });
      expect(store.getSnapshot().pathname).toBe('/products/sku-84');
      expect(store.getSnapshot().url).toBe('/products/sku-84');
      expect(store.getSnapshot().params).toEqual({ sku: 'sku-84' });
      expect(store.getDestination()).toBe(committedElement);
      expect(pushState).toHaveBeenCalledOnce();
      expect(pushState).toHaveBeenCalledWith('https://example.test/products/sku-84');
      expect(replaceState).not.toHaveBeenCalled();
      expect(browser.assign).not.toHaveBeenCalled();
      expect(browser.replace).not.toHaveBeenCalled();
      expect(browser.reload).not.toHaveBeenCalled();

      // And: invalidation cleared the completed prefetch entry, so a fresh HTTP approval is required.
      await store.prefetch('/products/sku-210', {});
      expect(prefetch).toHaveBeenCalledTimes(2);

      // And: the late response cannot change the settled state.
      await late.deliver(() => requests[1]?.resolve(approvedLoad('https://example.test/products/sku-126', () => null)));
      expect(store.getSnapshot().navigation).toEqual({ status: 'idle', type: null });
      expect(store.getSnapshot().pathname).toBe('/products/sku-84');
      expect(store.getDestination()).toBe(committedElement);
      expect(pushState).toHaveBeenCalledOnce();
      expect(browser.assign).not.toHaveBeenCalled();
      expect(browser.replace).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      disconnect();
      for (const { href, resolve } of requests) resolve(approvedLoad(href, () => null));
    }
  });

  it('keeps the approved page head through pending work and rejects stale head updates', async () => {
    // Given: a committed page and two deferred destinations with different head data.
    const browser = createEnvironment();
    const initial = createReactRouteSnapshot({ url: '/products/sku-42', metadata: { title: 'Product 42' } });
    const store = createClientNavigationStore(initial);
    const requests: { href: string; resolve: (result: ReactNavigationLoadResult) => void }[] = [];
    const load = vi.fn(
      (href: string) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          requests.push({ href, resolve });
        }),
    );
    const pushState = vi.fn();
    const late = observeNavigationContinuation(browser.environment);
    const disconnect = store.connect({
      ...browser.environment,
      currentHref: late.currentHref,
      load,
      pushState,
      replaceState: vi.fn(),
    });

    try {
      // When: a newer request supersedes an older pending page, which responds late.
      store.router.push('/products/sku-84');
      expect(store.getSnapshot()).toMatchObject({ url: '/products/sku-42', metadata: { title: 'Product 42' } });
      store.router.push('/products/sku-126');
      const newer = approvedPrefetch('https://example.test/products/sku-126');
      await waitForNavigation(
        store,
        () => store.getSnapshot().url === '/products/sku-126',
        () => {
          requests[1]?.resolve(
            newer.ok ? { ...newer, payload: { ...newer.payload, metadata: { title: 'Product 126' } } } : newer,
          );
        },
      );
      const older = approvedPrefetch('https://example.test/products/sku-84');
      await late.deliver(() =>
        requests[0]?.resolve(
          older.ok ? { ...older, payload: { ...older.payload, metadata: { title: 'Product 84' } } } : older,
        ),
      );

      // Then: the route, params, and page head identify only the newest approved destination.
      expect(store.getSnapshot()).toMatchObject({
        url: '/products/sku-126',
        params: { sku: 'sku-126' },
        metadata: { title: 'Product 126' },
      });
      expect(pushState).toHaveBeenCalledOnce();
    } finally {
      disconnect();
      for (const { href, resolve } of requests) resolve(approvedPrefetch(href));
    }
  });

  it('discards public entries and pending responses when the provider scope changes', async () => {
    // Given: a completed anonymous page and a second anonymous response still in flight.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    let pendingSignal: AbortSignal | undefined;
    const prefetch = vi.fn((href: string, signal: AbortSignal) =>
      href.endsWith('/sku-84')
        ? Promise.resolve(approvedPrefetch(href))
        : new Promise<ReactNavigationLoadResult>((resolve) => {
            pendingSignal = signal;
            approve = resolve;
          }),
    );
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const first = store.connect({
      ...browser.environment,
      prefetchScope: 'anonymous-v1',
      prefetch,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    await store.prefetch('/products/sku-84', {});
    const pending = store.prefetch('/products/sku-126', {});

    // When: the application changes its auth/session epoch before the old response settles.
    const second = store.connect({
      ...browser.environment,
      prefetchScope: 'authenticated-v2',
      prefetch,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    approve(approvedPrefetch('https://example.test/products/sku-126'));
    await pending;
    store.navigatePrefetchedLink('/products/sku-84');

    // Then: no anonymous result can survive or commit within the authenticated scope.
    expect(pendingSignal?.aborted).toBe(true);
    expect(load).toHaveBeenCalledOnce();
    expect(browser.assign).not.toHaveBeenCalled();
    first();
    second();
  });

  it('creates an immutable route snapshot from HTTP-owned route state', () => {
    // Given: the current request URL and path params produced by the HTTP route match.
    const params = { sku: 'sku-42' };
    const originalMeta = { name: 'description', content: 'First version' };
    const metadata = { title: 'Product 42', meta: [originalMeta] };

    // When: the app creates the hydration-safe client route snapshot.
    const snapshot = createReactRouteSnapshot({
      params,
      url: '/products/sku-42?preview=true#details',
      metadata,
    });
    params.sku = 'changed';
    originalMeta.content = 'Later version';

    // Then: URL readers and params expose a defensive snapshot without mutation methods.
    expect(snapshot).toMatchObject({
      hash: '#details',
      navigation: { status: 'idle', type: null },
      params: { sku: 'sku-42' },
      metadata: { title: 'Product 42', meta: [{ name: 'description', content: 'First version' }] },
      pathname: '/products/sku-42',
      url: '/products/sku-42?preview=true#details',
    });
    expect(snapshot.searchParams.get('preview')).toBe('true');
    expect('set' in snapshot.searchParams).toBe(false);
  });

  it('renders hooks from the same explicit snapshot during server rendering', () => {
    // Given: an HTTP route snapshot shared with the client hydration entry.
    const initialSnapshot = createReactRouteSnapshot({
      params: { sku: 'sku-42' },
      url: '/products/sku-42?preview=true',
    });

    // When: a route-state consumer renders inside the provider.
    const html = renderToStaticMarkup(
      createElement(ReactClientRouterProvider, { initialSnapshot }, createElement(RouteStateProbe)),
    );

    // Then: all hooks read the request-owned snapshot without touching browser globals.
    expect(html).toContain('data-pathname="/products/sku-42"');
    expect(html).toContain('data-navigation="idle"');
    expect(html).toContain('data-url="/products/sku-42?preview=true"');
    expect(html).toContain('back,invalidate,openDocument,push,refresh,replace,retry');
    expect(html).toContain('sku-42:true');
  });

  it('lets compatible package copies share a Provider context without sharing Provider stores', async () => {
    // Given: one copy owns the outer provider while another copy supplies the hook.
    const clientA = await import('./client.js');
    vi.resetModules();
    const clientB = await import('./client.js');
    function CopyBPathname() {
      return createElement('output', null, clientB.usePathname());
    }

    // When: the copied hook reads both an outer and a nested provider.
    const html = renderToStaticMarkup(
      createElement(
        clientA.ReactClientRouterProvider,
        { initialSnapshot: clientA.createReactRouteSnapshot({ url: '/outer' }) },
        createElement(
          'section',
          null,
          createElement(CopyBPathname),
          createElement(
            clientB.ReactClientRouterProvider,
            { initialSnapshot: clientB.createReactRouteSnapshot({ url: '/inner' }) },
            createElement(CopyBPathname),
          ),
        ),
      ),
    );

    // Then: copy B sees copy A's context, while nested providers retain their own snapshots.
    expect(html).toContain('<section><output>/outer</output><output>/inner</output></section>');
  });

  it('renders Link as a real anchor for progressive enhancement', () => {
    // Given: a client router provider and a same-origin destination.
    const initialSnapshot = createReactRouteSnapshot({ url: '/products/sku-42' });

    // When: Link is rendered before any browser hydration occurs.
    const html = renderToStaticMarkup(
      createElement(
        ReactClientRouterProvider,
        { initialSnapshot },
        createElement(Link, { href: '/products/sku-84?preview=false' }, 'Open product'),
      ),
    );

    // Then: JavaScript-free navigation remains a normal anchor contract.
    expect(html).toContain('href="/products/sku-84?preview=false"');
    expect(html).toContain('>Open product</a>');
  });

  it('notifies hydrated Links when the browser environment becomes available', () => {
    // Given: viewport Links subscribe before the provider's browser effect connects.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true',
      }),
    );
    const observed: boolean[] = [];
    const initialSnapshot = store.getSnapshot();
    const unsubscribe = store.subscribe(() => observed.push(store.isConnected()));

    // When: the provider connects and later disconnects without navigating.
    const disconnect = store.connect(browser.environment);
    disconnect();
    unsubscribe();

    // Then: the observer can begin after hydration and stop on teardown without rewriting the route.
    expect(observed).toEqual([true, false]);
    expect(store.getSnapshot()).toBe(initialSnapshot);
  });

  it('reconciles a browser-only hash when the client store connects', () => {
    // Given: SSR route state without a fragment and the hydrated browser location with one.
    const browser = createEnvironment('https://example.test/products/sku-42?preview=true#details');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );

    // When: hydration connects the store to the current browser location.
    store.connect(browser.environment);

    // Then: URL-derived state reflects the browser while HTTP-matched params stay intact.
    expect(store.getSnapshot()).toMatchObject({
      hash: '#details',
      navigation: { status: 'idle', type: null },
      params: { sku: 'sku-42' },
      url: '/products/sku-42?preview=true#details',
    });
  });

  it('requests the document rather than installing a different URL during hydration', () => {
    // Given: the server rendered one matched route but the browser starts at another URL.
    const browser = createEnvironment('https://example.test/admin/songs');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42' }),
    );

    // When: hydration binds the browser environment.
    store.connect(browser.environment);

    // Then: stale server content cannot acquire the new URL or the old path params.
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/admin/songs');
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-42' },
      url: '/products/sku-42',
    });
  });

  it('completes router-owned fragment push with push lifecycle semantics', () => {
    // Given: a connected store whose browser fake emits hashchange for fragment navigation.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );
    store.connect(browser.environment);

    // When: router.push changes only the current document fragment.
    store.router.push('#details');

    // Then: the resulting hashchange completes the requested push lifecycle.
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/products/sku-42?preview=true#details');
    expect(store.getSnapshot()).toMatchObject({
      hash: '#details',
      navigation: {
        destination: '/products/sku-42?preview=true#details',
        status: 'complete',
        type: 'push',
      },
      url: '/products/sku-42?preview=true#details',
    });
  });

  it('completes router-owned fragment replace with replace lifecycle semantics', () => {
    // Given: a connected store at one fragment whose fake emits the next hashchange.
    const browser = createEnvironment('https://example.test/products/sku-42?preview=true#details');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true#details',
      }),
    );
    store.connect(browser.environment);

    // When: router.replace changes only the current document fragment.
    store.router.replace('#reviews');

    // Then: the resulting hashchange completes the requested replace lifecycle.
    expect(browser.replace).toHaveBeenCalledWith('https://example.test/products/sku-42?preview=true#reviews');
    expect(store.getSnapshot()).toMatchObject({
      hash: '#reviews',
      navigation: {
        destination: '/products/sku-42?preview=true#reviews',
        status: 'complete',
        type: 'replace',
      },
      url: '/products/sku-42?preview=true#reviews',
    });
  });

  it('delegates push and replace to full-document same-origin navigation', () => {
    // Given: a connected client store and browser navigation environment.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );
    store.connect(browser.environment);

    // When: the public router starts push and replace navigation.
    store.router.push('/products/sku-84?preview=false');
    store.router.replace('/products/sku-126?preview=true');

    // Then: browser document navigation owns HTTP matching, rendering, and history semantics.
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/products/sku-84?preview=false');
    expect(browser.replace).toHaveBeenCalledWith('https://example.test/products/sku-126?preview=true');
    expect(store.getSnapshot().navigation).toEqual({
      destination: '/products/sku-126?preview=true',
      status: 'navigating',
      type: 'replace',
    });
  });

  it('commits only an HTTP-approved destination and its server-owned params', async () => {
    // Given: a browser with a successful negotiated destination and an observable store.
    const browser = createEnvironment();
    const approved = {
      ok: true as const,
      payload: {
        version: 2 as const,
        buildId: 'test-build',
        url: '/products/sku-84?preview=false',
        params: { sku: 'sku-84' },
        destination: { module: './navigation-product.ts', props: { sku: 'sku-84' } },
      },
      component: () => createElement('p', null, 'Approved product'),
    };
    const load = vi.fn(async () => approved);
    const pushState = vi.fn();
    const replaceState = vi.fn();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );
    store.connect({ ...browser.environment, load, pushState, replaceState });
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'complete') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: the existing router pushes a destination.
    store.router.push('/products/sku-84?preview=false');
    await completed;

    // Then: approval, not the requested URL or old params, determines the committed route.
    expect(load).toHaveBeenCalledOnce();
    expect(pushState).toHaveBeenCalledWith('https://example.test/products/sku-84?preview=false');
    expect(browser.assign).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-84' },
      pathname: '/products/sku-84',
      url: '/products/sku-84?preview=false',
      navigation: { status: 'complete', type: 'push' },
    });
  });

  it('ignores a late response after a newer navigation and deduplicates pending clicks', async () => {
    // Given: two request results whose completion order differs from activation order.
    const browser = createEnvironment();
    const requests: {
      readonly href: string;
      readonly signal: AbortSignal;
      readonly resolve: (result: {
        ok: true;
        payload: {
          version: 2;
          buildId: string;
          url: string;
          params: { sku: string };
          destination: { module: string; props: { sku: string } };
        };
        component: () => null;
      }) => void;
    }[] = [];
    const load = vi.fn(
      (href: string, signal: AbortSignal) =>
        new Promise<Parameters<(typeof requests)[number]['resolve']>[0]>((resolve) => {
          requests.push({ href, signal, resolve });
        }),
    );
    const pushState = vi.fn();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
      }),
    );
    const late = observeNavigationContinuation(browser.environment);
    const disconnect = store.connect({
      ...browser.environment,
      load,
      pushState,
      replaceState: vi.fn(),
      currentHref: late.currentHref,
    });
    const approve = (sku: string) => ({
      ok: true as const,
      payload: {
        version: 2 as const,
        buildId: 'test-build',
        url: `/products/${sku}`,
        params: { sku },
        destination: { module: './navigation-product.ts', props: { sku } },
      },
      component: () => null,
    });

    try {
      // When: the first activation repeats, then another URL supersedes it.
      store.router.push('/products/sku-84');
      store.router.push('/products/sku-84');
      store.router.push('/products/sku-126');
      expect(requests).toHaveLength(2);
      await waitForNavigation(
        store,
        () => store.getSnapshot().navigation.status === 'complete',
        () => {
          requests[1]?.resolve(approve('sku-126'));
        },
      );
      await late.deliver(() => requests[0]?.resolve(approve('sku-84')));

      // Then: only the latest confirmed result updates the URL or matched params.
      expect(requests[0]?.signal.aborted).toBe(true);
      expect({
        pushes: pushState.mock.calls.length,
        snapshot: store.getSnapshot(),
      }).toMatchObject({
        pushes: 1,
        snapshot: {
          params: { sku: 'sku-126' },
          url: '/products/sku-126',
        },
      });
      expect(browser.assign).not.toHaveBeenCalled();
    } finally {
      disconnect();
      for (const { resolve } of requests) resolve(approve('sku-84'));
    }
  });

  it('cancels a pending page response on fragment activation without document fallback', async () => {
    // Given: a pending page request that settles only after its abort signal.
    const browser = createEnvironment();
    const load = vi.fn(
      (_href: string, signal: AbortSignal) =>
        new Promise<{ ok: false; reason: 'cancelled' }>((resolve) => {
          signal.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled' }), { once: true });
        }),
    );
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
      }),
    );
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });

    // When: a fragment activation supersedes the pending HTTP page.
    store.router.push('/products/sku-84');
    store.router.push('#details');
    await Promise.resolve();

    // Then: the browser handles only the fragment and cancellation causes no fallback.
    expect(browser.assign).toHaveBeenCalledOnce();
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/products/sku-42?preview=true#details');
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-42' },
      url: '/products/sku-42?preview=true#details',
    });
  });

  it('reloads server-owned data on history traversal instead of reusing a prior response', async () => {
    // Given: a browser returning a fresh HTTP approval for each history activation.
    const browser = createEnvironment();
    const load = vi.fn(async (href: string) => {
      const sku = new URL(href).pathname.split('/').at(-1) ?? '';
      return {
        ok: true as const,
        payload: {
          version: 2 as const,
          buildId: 'test-build',
          url: `/products/${sku}`,
          params: { sku },
          destination: { module: './navigation-product.ts', props: { sku } },
        },
        component: () => null,
      };
    });
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
      }),
    );
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });
    const completedAt = (url: string) =>
      new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().url === url) {
            unsubscribe();
            resolve();
          }
        });
      });

    // When: browser history activates a prior page and then a forward page.
    const back = completedAt('/products/sku-84');
    browser.navigateFromHistory('https://example.test/products/sku-84');
    await back;
    const forward = completedAt('/products/sku-126');
    browser.navigateFromHistory('https://example.test/products/sku-126');
    await forward;

    // Then: every activation receives fresh params from its own negotiated response.
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-126' },
      url: '/products/sku-126',
      navigation: { status: 'complete', type: 'back' },
    });
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('uses one approval when popstate also emits hashchange for a new search', async () => {
    // Given: history will change both query and fragment on the same pathname.
    const browser = createEnvironment('https://example.test/products/sku-42?preview=true#first');
    const load = vi.fn(async () => ({
      ok: true as const,
      payload: {
        version: 2 as const,
        buildId: 'test-build',
        url: '/products/sku-42?preview=false',
        params: { sku: 'sku-42' },
        destination: { module: './navigation-product.ts', props: { sku: 'sku-42' } },
      },
      component: () => null,
    }));
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true#first',
      }),
    );
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-42?preview=false#second') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: one history activation emits popstate followed by hashchange.
    browser.navigateFromHistory('https://example.test/products/sku-42?preview=false#second');
    await completed;

    // Then: the fragment event cannot cancel or duplicate its pending HTTP approval.
    expect(load).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-42' },
      url: '/products/sku-42?preview=false#second',
    });
  });

  it('commits a cross-path popstate approval after its activated fragment changes', async () => {
    // Given: history activates a different page while its HTTP approval is pending.
    const browser = createEnvironment('https://example.test/admin/qr');
    let approve: ((result: ReactNavigationLoadResult) => void) | undefined;
    const load = vi.fn(
      (_href: string) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approve = resolve;
        }),
    );
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/admin/qr' }));
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });

    // When: the activated page gains a fragment before its approval resolves.
    browser.navigateFromHistory('https://example.test/admin/songs');
    browser.changeFragment('https://example.test/admin/songs#details');
    approve?.({
      ok: true,
      payload: {
        version: 2,
        buildId: 'test-build',
        url: '/admin/songs',
        params: {},
        destination: { module: './navigation-admin.ts', props: {} },
      },
      component: () => null,
    });
    await Promise.resolve();

    // Then: one approval installs the new page and current fragment, not stale route state.
    expect(load).toHaveBeenCalledOnce();
    expect(store.getDestination()).not.toBeNull();
    expect(store.getSnapshot()).toMatchObject({
      pathname: '/admin/songs',
      url: '/admin/songs#details',
      hash: '#details',
      navigation: { status: 'complete', type: 'back' },
    });
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('falls back to the activated fragment when cross-path history approval is rejected', async () => {
    // Given: a history activation is awaiting HTTP approval for another page.
    const browser = createEnvironment('https://example.test/admin/qr');
    let reject: ((result: ReactNavigationLoadResult) => void) | undefined;
    const load = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          reject = resolve;
        }),
    );
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/admin/qr' }));
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });

    // When: its fragment changes before the HTTP response rejects the destination.
    browser.navigateFromHistory('https://example.test/admin/songs');
    browser.changeFragment('https://example.test/admin/songs#details');
    reject?.({ ok: false, reason: 'unavailable' });
    await Promise.resolve();

    // Then: the document fallback loads the currently activated browser URL.
    expect(load).toHaveBeenCalledOnce();
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/admin/songs#details');
  });

  it('honors activation of the prior URL while a popstate approval is pending', async () => {
    // Given: history activated a second URL, but its HTTP result has not completed.
    const browser = createEnvironment();
    const requests: {
      readonly href: string;
      readonly resolve: (result: ReactNavigationLoadResult) => void;
    }[] = [];
    const load = vi.fn(
      (href: string) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          requests.push({ href, resolve });
        }),
    );
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
      }),
    );
    const pushState = vi.fn();
    store.connect({ ...browser.environment, load, pushState, replaceState: vi.fn() });
    browser.navigateFromHistory('https://example.test/products/sku-84?preview=false');

    // When: the user explicitly reactivates the previous URL before approval.
    store.router.push('/products/sku-42?preview=true');

    // Then: the activation supersedes history; a stale pending response cannot win.
    expect(requests).toHaveLength(2);
    expect(requests[1]?.href).toBe('https://example.test/products/sku-42?preview=true');
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'complete') {
          unsubscribe();
          resolve();
        }
      });
    });
    requests[1]?.resolve({
      ok: true,
      payload: {
        version: 2,
        buildId: 'test-build',
        url: '/products/sku-42?preview=true',
        params: { sku: 'sku-42' },
        destination: { module: './navigation-product.ts', props: { sku: 'sku-42' } },
      },
      component: () => null,
    });
    await completed;
    requests[0]?.resolve({ ok: false, reason: 'unavailable' });
    await Promise.resolve();
    expect(pushState).toHaveBeenCalledOnce();
    expect(browser.assign).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({
      params: { sku: 'sku-42' },
      url: '/products/sku-42?preview=true',
      navigation: { status: 'complete', type: 'push' },
    });
  });

  it('falls back to the document without committing a rejected soft URL', async () => {
    // Given: the HTTP destination response cannot be approved.
    const browser = createEnvironment();
    const assigned = new Promise<string>((resolve) => {
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          params: { sku: 'sku-42' },
          url: '/products/sku-42?preview=true',
        }),
      );
      store.connect({
        ...browser.environment,
        assign: resolve,
        load: async () => ({ ok: false, reason: 'unavailable' }),
        pushState: vi.fn(),
        replaceState: vi.fn(),
      });
      store.router.push('/products/sku-84');
      expect(store.getSnapshot().url).toBe('/products/sku-42?preview=true');
    });

    // When: the rejected HTTP result settles.
    const href = await assigned;

    // Then: the browser handles the actual document navigation.
    expect(href).toBe('https://example.test/products/sku-84');
  });

  it('delegates back and falls back to document refresh without a soft loader', async () => {
    // Given: a connected client store.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42' }));
    store.connect(browser.environment);

    // When: callers request history traversal and an HTTP-first refresh.
    store.router.back();
    expect(store.getSnapshot().navigation).toEqual({ status: 'navigating', type: 'back' });
    const result = await store.router.refresh();

    // Then: a page without a soft destination starts an ordinary document request.
    expect(browser.back).toHaveBeenCalledOnce();
    expect(browser.reload).toHaveBeenCalledOnce();
    expect(result).toEqual({ status: 'document' });
    expect(store.getSnapshot().navigation).toEqual({ status: 'refreshing', type: 'refresh' });
  });

  it('revalidates the current URL with fresh approval while retaining its fragment and history', async () => {
    // Given: a current page and a loader whose exact completion is controlled by the request.
    const browser = createEnvironment('https://example.test/products/sku-42?preview=true#details');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true#details',
        params: { sku: 'sku-42' },
      }),
    );
    let approve = (_result: ReactNavigationLoadResult) => {};
    const load = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approve = resolve;
        }),
    );
    const pushState = vi.fn();
    const replaceState = vi.fn();
    store.connect({ ...browser.environment, load, pushState, replaceState });
    const previous = store.getSnapshot();

    // When: refresh starts and the fresh HTTP response approves the same page.
    const refreshed = store.router.refresh();
    expect(store.getSnapshot().navigation).toEqual({ status: 'refreshing', type: 'refresh' });
    expect(store.getSnapshot().params).toBe(previous.params);
    approve(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    const result = await refreshed;

    // Then: approval commits data without adding an entry, replacing the fragment, or reloading.
    expect(result).toEqual({ status: 'complete' });
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(
      'https://example.test/products/sku-42?preview=true#details',
      expect.any(AbortSignal),
    );
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-42?preview=true#details',
      navigation: { status: 'complete', type: 'refresh' },
    });
    expect(store.getDestination()?.key).not.toBeNull();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it('retains a fragment-only change and pending refresh while the loader remains held', async () => {
    // Given: current-page refresh is waiting for HTTP while the browser can change its fragment.
    const browser = createEnvironment('https://example.test/products/sku-42#one');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42#one',
        params: { sku: 'sku-42' },
      }),
    );
    let approve = (_result: ReactNavigationLoadResult) => {};
    store.connect({
      ...browser.environment,
      load: () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approve = resolve;
        }),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });

    // When: the fragment changes without activating another page.
    const refreshed = store.router.refresh();
    browser.changeFragment('https://example.test/products/sku-42#two');
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-42#two',
      navigation: { status: 'refreshing', type: 'refresh' },
      params: { sku: 'sku-42' },
    });
    approve(approvedPrefetch('https://example.test/products/sku-42'));
    expect(await refreshed).toEqual({ status: 'complete' });

    // Then: approval follows the live fragment without discarding its history position.
    expect(store.getSnapshot().url).toBe('/products/sku-42#two');
    expect(browser.environment.currentHref()).toBe('https://example.test/products/sku-42#two');
  });

  it('settles superseded refresh immediately even when a loader ignores abort', async () => {
    // Given: an uncooperative first HTTP load and a second independently approved request.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true',
        params: { sku: 'sku-42' },
      }),
    );
    const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
    const load = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approvals.push(resolve);
        }),
    );
    store.connect({ ...browser.environment, load, pushState: vi.fn(), replaceState: vi.fn() });

    // When: a second refresh replaces the first before its loader cooperates.
    const first = store.router.refresh();
    const second = store.router.refresh();
    expect(await first).toEqual({ status: 'cancelled' });
    approvals[1]?.(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    expect(await second).toEqual({ status: 'complete' });
    const destination = store.getDestination();
    approvals[0]?.({ ok: false, reason: 'server-error' });

    // Then: the earlier result cannot publish failure or overwrite the approved activation.
    expect(store.getDestination()).toBe(destination);
    expect(store.getSnapshot().navigation).toEqual({
      status: 'complete',
      type: 'refresh',
      destination: '/products/sku-42?preview=true',
    });
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it('preserves the current page on a refresh failure and retries a fresh approval', async () => {
    // Given: a policy that preserves server failures over the last approved route.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true',
        params: { sku: 'sku-42' },
      }),
    );
    const load = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'server-error' })
      .mockResolvedValueOnce(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    store.connect({
      ...browser.environment,
      load,
      failurePolicy: () => 'preserve',
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });

    // When: the first approval fails and the user retries.
    const first = await store.router.refresh();
    expect(first).toEqual({
      status: 'error',
      failure: { destination: '/products/sku-42', reason: 'server-error', type: 'refresh' },
    });
    expect(store.getSnapshot().navigation.status).toBe('error');
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'complete') {
          unsubscribe();
          resolve();
        }
      });
    });
    store.router.retry();
    await completed;

    // Then: retry requests the same approved URL, without creating history or destroying shell.
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().navigation.type).toBe('refresh');
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it.each([-1, 1] as const)(
    'restores the approved history entry before refreshing across a pending traversal (%i)',
    async (direction) => {
      // Given: three real history entries and an unapproved back/forward HTTP response.
      const entries = [
        'https://example.test/products/sku-84',
        'https://example.test/products/sku-42?preview=true#details',
        'https://example.test/products/sku-126',
      ];
      const browser = createEnvironment(entries[1]);
      let index = 1;
      let restore = () => {};
      const go = vi.fn((delta: number) => {
        restore = () => {
          index += delta;
          browser.navigateFromHistory(entries[index] ?? '');
        };
      });
      const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
      const load = vi.fn(
        () =>
          new Promise<ReactNavigationLoadResult>((resolve) => {
            approvals.push(resolve);
          }),
      );
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          params: { sku: 'sku-42' },
          url: '/products/sku-42?preview=true#details',
        }),
      );
      store.connect({
        ...browser.environment,
        go,
        historyIndex: () => index,
        failurePolicy: () => 'preserve',
        load,
        pushState: vi.fn(),
        replaceState: vi.fn(),
      });
      index += direction;
      browser.navigateFromHistory(entries[index] ?? '');
      const oldApproval = approvals[0];

      // When: refresh supersedes the unapproved traversal, restoration fires, then HTTP fails.
      const refreshed = store.router.refresh();
      expect(go).toHaveBeenCalledWith(-direction);
      expect(load).toHaveBeenCalledTimes(1);
      restore();
      expect(load).toHaveBeenCalledTimes(2);
      oldApproval?.(approvedPrefetch(entries[index + direction] ?? ''));
      approvals[1]?.({ ok: false, reason: 'server-error' });
      expect((await refreshed).status).toBe('error');

      // Then: the approved URL, page and params agree; retry targets the approved entry.
      expect(browser.environment.currentHref()).toBe(entries[1]);
      expect(store.getSnapshot()).toMatchObject({
        url: '/products/sku-42?preview=true#details',
        params: { sku: 'sku-42' },
        navigation: { status: 'error', type: 'refresh' },
      });
      const approved = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().navigation.status === 'complete') {
            unsubscribe();
            resolve();
          }
        });
      });
      store.router.retry();
      expect(load).toHaveBeenLastCalledWith(entries[1], expect.any(AbortSignal));
      approvals[2]?.(approvedPrefetch(entries[1] ?? ''));
      await approved;
      expect(index).toBe(1);
      index += direction;
      browser.navigateFromHistory(entries[index] ?? '');
      approvals[3]?.(approvedPrefetch(entries[index] ?? ''));
      await new Promise<void>((resolve) => {
        if (store.getSnapshot().navigation.status === 'complete') resolve();
        else {
          const unsubscribe = store.subscribe(() => {
            if (store.getSnapshot().navigation.status === 'complete') {
              unsubscribe();
              resolve();
            }
          });
        }
      });
      expect(store.getSnapshot().params).toEqual({ sku: direction < 0 ? 'sku-84' : 'sku-126' });
      expect(browser.reload).not.toHaveBeenCalled();
    },
  );

  it('cancels a restoration-waiting refresh before a newer push can commit', async () => {
    // Given: an unapproved history activation and a delayed browser restoration.
    const browser = createEnvironment('https://example.test/products/sku-42');
    let index = 1;
    let restore = () => {};
    const go = vi.fn((delta: number) => {
      restore = () => {
        index += delta;
        browser.navigateFromHistory('https://example.test/products/sku-42');
      };
    });
    const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
    const load = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approvals.push(resolve);
        }),
    );
    const pushState = vi.fn((href: string, nextIndex?: number) => {
      index = nextIndex ?? index + 1;
      browser.changeFragment(href);
    });
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42',
        params: { sku: 'sku-42' },
      }),
    );
    store.connect({
      ...browser.environment,
      go,
      historyIndex: () => index,
      failurePolicy: () => 'preserve',
      load,
      pushState,
      replaceState: vi.fn(),
    });
    index = 0;
    browser.navigateFromHistory('https://example.test/products/sku-84');
    const stale = approvals[0];

    // When: another navigation supersedes refresh before the pending go() is delivered.
    const refreshing = store.router.refresh();
    store.router.push('/products/sku-126');
    expect(await refreshing).toEqual({ status: 'cancelled' });
    expect(load).toHaveBeenCalledTimes(1);
    restore();
    expect(load).toHaveBeenCalledTimes(2);
    approvals[1]?.(approvedPrefetch('https://example.test/products/sku-126'));
    const committed = new Promise<void>((resolve) => {
      if (store.getSnapshot().url === '/products/sku-126') resolve();
      else {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().url === '/products/sku-126') {
            unsubscribe();
            resolve();
          }
        });
      }
    });
    await committed;
    stale?.(approvedPrefetch('https://example.test/products/sku-84'));
    await Promise.resolve();

    // Then: the obsolete traversal cannot replace the newer approved entry.
    expect(store.getSnapshot().url).toBe('/products/sku-126');
    expect(browser.environment.currentHref()).toBe('https://example.test/products/sku-126');
    expect(index).toBe(2);
    expect(go).toHaveBeenCalledOnce();
  });

  it('prefers a subscriber push over an older deferred back during restoration', async () => {
    // Given: refresh is restoring a traversed URL, and a listener reacts to back navigation.
    const approved = 'https://example.test/products/sku-42';
    const browser = createEnvironment(approved);
    let index = 1;
    const go = vi.fn();
    const load = vi.fn(async (href: string) => approvedPrefetch(href));
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42',
        params: { sku: 'sku-42' },
      }),
    );
    store.connect({
      ...browser.environment,
      go,
      historyIndex: () => index,
      failurePolicy: () => 'preserve',
      load,
      pushState: (href, nextIndex) => {
        index = nextIndex ?? index + 1;
        browser.changeFragment(href);
      },
      replaceState: vi.fn(),
    });
    index = 0;
    browser.navigateFromHistory('https://example.test/products/sku-84');
    const refreshing = store.router.refresh();
    const completed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-126') {
          unsubscribe();
          resolve();
        }
      });
    });
    let redirected = false;
    store.subscribe(() => {
      if (!redirected && store.getSnapshot().navigation.type === 'back') {
        redirected = true;
        store.router.push('/products/sku-126');
      }
    });

    // When: back publishes while restoration is pending, then the approved entry returns.
    store.router.back();
    expect(await refreshing).toEqual({ status: 'cancelled' });
    index = 1;
    browser.navigateFromHistory(approved);
    await completed;

    // Then: the newer subscriber intent commits, never the superseded back.
    expect(go).toHaveBeenCalledExactlyOnceWith(1);
    expect(browser.back).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-126',
      params: { sku: 'sku-126' },
    });
    expect(browser.environment.currentHref()).toBe('https://example.test/products/sku-126');
  });

  it('discards deferred back when another popstate interrupts restoration', async () => {
    // Given: a back is deferred while refresh restores the approved history entry.
    const approved = 'https://example.test/products/sku-42';
    const browser = createEnvironment(approved);
    let index = 1;
    const go = vi.fn();
    const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
    const load = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approvals.push(resolve);
        }),
    );
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42',
        params: { sku: 'sku-42' },
      }),
    );
    store.connect({
      ...browser.environment,
      go,
      historyIndex: () => index,
      failurePolicy: () => 'preserve',
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    index = 0;
    browser.navigateFromHistory('https://example.test/products/sku-84');
    const refreshing = store.router.refresh();
    store.router.back();
    expect(await refreshing).toEqual({ status: 'cancelled' });
    const failed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'error') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: an unexpected new history activation fails and restores the approved entry.
    index = 2;
    browser.navigateFromHistory('https://example.test/products/sku-126');
    approvals[1]?.({ ok: false, reason: 'server-error' });
    await failed;
    index = 1;
    browser.navigateFromHistory(approved);

    // Then: the obsolete back does not traverse after the intervening activation.
    expect(go).toHaveBeenCalledTimes(2);
    expect(browser.back).not.toHaveBeenCalled();
    expect(browser.environment.currentHref()).toBe(approved);
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-42',
      params: { sku: 'sku-42' },
    });
  });

  it.each(['invalidate', 'disconnect', 'navigate'] as const)(
    'cancels a held refresh promptly when %s supersedes its generation',
    async (event) => {
      // Given: the current page has a loader that never cooperates with cancellation.
      const browser = createEnvironment();
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          url: '/products/sku-42?preview=true',
          params: { sku: 'sku-42' },
        }),
      );
      let approve = (_result: ReactNavigationLoadResult) => {};
      const load = vi.fn(
        () =>
          new Promise<ReactNavigationLoadResult>((resolve) => {
            approve = resolve;
          }),
      );
      const disconnect = store.connect({
        ...browser.environment,
        load,
        pushState: vi.fn(),
        replaceState: vi.fn(),
      });
      const before = store.getSnapshot();
      const refreshing = store.router.refresh();
      const approveOldRefresh = approve;

      // When: mutation invalidation, provider teardown, or a new navigation wins.
      if (event === 'invalidate') store.router.invalidate();
      else if (event === 'disconnect') disconnect();
      else store.router.push('/products/sku-84');
      expect(await refreshing).toEqual({ status: 'cancelled' });
      approveOldRefresh(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
      await Promise.resolve();

      // Then: the stale approved page cannot replace the current activation.
      expect(store.getDestination()).toBeNull();
      expect(store.getSnapshot().params).toBe(before.params);
      expect(browser.reload).not.toHaveBeenCalled();
    },
  );

  it('cancels an asynchronous refresh failure decision without a late document fallback', async () => {
    // Given: HTTP rejects a refresh while the application policy remains undecided.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let releasePolicy = (_decision: 'document' | 'preserve') => {};
    let policyStarted = () => {};
    const started = new Promise<void>((resolve) => {
      policyStarted = resolve;
    });
    const policy = vi.fn(() => {
      policyStarted();
      return new Promise<'document' | 'preserve'>((resolve) => {
        releasePolicy = resolve;
      });
    });
    store.connect({
      ...browser.environment,
      load: async () => ({ ok: false, reason: 'server-error' }),
      failurePolicy: policy,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });

    // When: the provider is invalidated while the policy is still pending.
    const refreshing = store.router.refresh();
    await started;
    store.router.invalidate();
    expect(await refreshing).toEqual({ status: 'cancelled' });
    releasePolicy('document');
    await Promise.resolve();

    // Then: an old policy answer neither reloads nor republishes its failure.
    expect(store.getSnapshot().navigation.status).toBe('idle');
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it('cancels an old-session refresh when the provider reconnects with a new epoch', async () => {
    // Given: the first session holds a request while a new environment is installed.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    let approve = (_result: ReactNavigationLoadResult) => {};
    const oldLoad = vi.fn(
      () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approve = resolve;
        }),
    );
    const disconnect = store.connect({
      ...browser.environment,
      prefetchScope: 'session-old',
      load: oldLoad,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    const refreshing = store.router.refresh();
    const approveOld = approve;

    // When: a replacement session reconnects before old private data arrives.
    disconnect();
    store.connect({
      ...browser.environment,
      prefetchScope: 'session-new',
      load: async (href) => approvedPrefetch(href),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    expect(await refreshing).toEqual({ status: 'cancelled' });
    approveOld(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    await Promise.resolve();

    // Then: only the new session may request and commit page data.
    expect(store.getDestination()).toBeNull();
    expect(await store.router.refresh()).toEqual({ status: 'complete' });
    expect(oldLoad).toHaveBeenCalledOnce();
  });

  it('keeps a subscriber-triggered next refresh separate from the completed result', async () => {
    // Given: a subscriber starts another revalidation as soon as the first approval publishes.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
    store.connect({
      ...browser.environment,
      load: () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approvals.push(resolve);
        }),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    let next: Promise<unknown> | undefined;
    const unsubscribe = store.subscribe(() => {
      if (store.getSnapshot().navigation.status === 'complete' && next === undefined) {
        next = store.router.refresh();
      }
    });

    // When: the first request commits and the listener immediately starts another.
    const first = store.router.refresh();
    approvals[0]?.(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    expect(await first).toEqual({ status: 'complete' });
    expect(next).toBeDefined();
    expect(store.getSnapshot().navigation.status).toBe('refreshing');
    approvals[1]?.(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    expect(await next).toEqual({ status: 'complete' });
    unsubscribe();

    // Then: two independent fresh approvals settle rather than sharing one resolver.
    expect(approvals).toHaveLength(2);
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it('cancels the first refresh if a subscriber refreshes again during its pending publish', async () => {
    // Given: the store's pending subscriber triggers a newer refresh synchronously.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    const approvals: ((result: ReactNavigationLoadResult) => void)[] = [];
    store.connect({
      ...browser.environment,
      load: () =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          approvals.push(resolve);
        }),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    let second: Promise<unknown> | undefined;
    let triggered = false;
    store.subscribe(() => {
      if (store.getSnapshot().navigation.status === 'refreshing' && !triggered) {
        triggered = true;
        second = store.router.refresh();
      }
    });

    // When: the first call publishes refreshing and the listener supersedes it.
    const first = store.router.refresh();
    expect(await first).toEqual({ status: 'cancelled' });
    approvals[1]?.(approvedPrefetch('https://example.test/products/sku-42?preview=true'));
    expect(await second).toEqual({ status: 'complete' });
    approvals[0]?.({ ok: false, reason: 'server-error' });
    await Promise.resolve();

    // Then: the latest approval remains installed without a stale error or document reload.
    expect(store.getSnapshot().navigation).toEqual({
      status: 'complete',
      type: 'refresh',
      destination: '/products/sku-42?preview=true',
    });
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it.each([
    ['network', 'error'],
    ['server-error', 'error'],
    ['import-failure', 'error'],
    ['unauthorized', 'error'],
    ['forbidden', 'error'],
    ['redirect', 'document'],
    ['not-found', 'document'],
    ['dto-rejected', 'document'],
    ['invalid-payload', 'document'],
    ['unsupported-module', 'document'],
  ] as const)('applies the existing %s failure policy to current-page refresh', async (reason, status) => {
    // Given: a configured session uses auth UI; other failures retain the existing policy.
    const browser = createEnvironment();
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }), {
      epoch: 'a',
    });
    const policy = vi.fn(({ reason: cause }: { readonly reason: string }) =>
      cause === 'network' || cause === 'server-error' || cause === 'import-failure'
        ? ('preserve' as const)
        : ('document' as const),
    );
    store.connect({
      ...browser.environment,
      failurePolicy: policy,
      load: async () => ({ ok: false, reason }),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });

    // When: the page requests fresh HTTP approval.
    const result = await store.router.refresh();

    // Then: no rejected representation commits, and policy chooses one safe outcome.
    expect(result.status).toBe(status);
    if (reason === 'unauthorized' || reason === 'forbidden') {
      expect(policy).not.toHaveBeenCalled();
      expect(store.getSnapshot().params).toEqual({});
      expect(store.getSnapshot().session?.status).toBe(reason === 'unauthorized' ? 'signed-out' : 'forbidden');
    } else {
      expect(policy).toHaveBeenCalledWith({
        destination: '/products/sku-42',
        reason,
        type: 'refresh',
      });
    }
    expect(store.getDestination()).toBeNull();
    expect(store.getSnapshot().url).toBe('/products/sku-42?preview=true');
    expect(browser.reload).toHaveBeenCalledTimes(status === 'document' ? 1 : 0);
  });

  it('falls back to a document request when history has no approved destination loader', () => {
    // Given: a connected store with no opted-in browser module importer map.
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );
    store.connect(browser.environment);

    // When: browser history activates a different document URL.
    browser.navigateFromHistory('https://example.test/products/sku-84?preview=false#details');

    // Then: the browser requests the HTTP document; no guessed route state is installed.
    expect(browser.assign).toHaveBeenCalledWith('https://example.test/products/sku-84?preview=false#details');
    expect(store.getSnapshot().params).toEqual({ sku: 'sku-42' });
  });

  it('records back semantics when history traversal follows a prior push', () => {
    // Given: a connected store whose latest lifecycle state came from router.push().
    const browser = createEnvironment();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({ params: { sku: 'sku-42' }, url: '/products/sku-42?preview=true' }),
    );
    store.connect(browser.environment);
    store.router.push('#details');

    // When: browser history traverses back to the previous route.
    browser.navigateFromHistory('https://example.test/products/sku-42?preview=true');

    // Then: the completed lifecycle reports back rather than reusing push.
    expect(store.getSnapshot().navigation).toEqual({ status: 'complete', type: 'back' });
  });

  it.each(['network', 'server-error'] as const)(
    'retains the approved route on %s and retries through fresh HTTP approval',
    async (reason) => {
      // Given: a connected shell with one approved page and a failed credentialed load.
      const browser = createEnvironment();
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          params: { sku: 'sku-42' },
          url: '/products/sku-42?preview=true',
        }),
      );
      const decisions: string[] = [];
      const load = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, reason })
        .mockResolvedValueOnce(approvedPrefetch('https://example.test/products/sku-84'));
      let settled = (_value: 'preserved' | 'document') => {};
      const outcome = new Promise<'preserved' | 'document'>((resolve) => {
        settled = resolve;
      });
      store.connect({
        ...browser.environment,
        assign: (href) => {
          browser.assign(href);
          settled('document');
        },
        failurePolicy: (failure) => {
          decisions.push(`${failure.reason}:${failure.destination}:${failure.type}`);
          return 'preserve';
        },
        load,
        pushState: vi.fn(),
        replaceState: vi.fn(),
      });
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'error') {
          settled('preserved');
        }
      });

      // When: a rejected push settles, then the user retries.
      store.router.push('/products/sku-84');
      expect(await outcome).toBe('preserved');
      unsubscribe();
      expect(store.getSnapshot()).toMatchObject({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
        navigation: {
          status: 'error',
          type: 'push',
          failure: { reason, destination: '/products/sku-84', type: 'push' },
        },
      });
      expect(browser.assign).not.toHaveBeenCalled();
      const completed = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().url === '/products/sku-84') {
            unsubscribe();
            resolve();
          }
        });
      });
      store.router.retry();
      await completed;

      // Then: the same shell has a newly approved destination and one committed URL.
      expect(decisions).toEqual([`${reason}:/products/sku-84:push`]);
      expect(load).toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().params).toEqual({ sku: 'sku-84' });
      expect(browser.assign).not.toHaveBeenCalled();
    },
  );

  it.each(['invalidate', 'reconnect'] as const)(
    'settles preserved failure controls when %s clears their recovery target',
    async (action) => {
      // Given: the old approved page remains mounted after a failed soft navigation.
      const browser = createEnvironment();
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          params: { sku: 'sku-42' },
          url: '/products/sku-42?preview=true',
        }),
      );
      const load = vi.fn(
        async (): Promise<ReactNavigationLoadResult> => ({
          ok: false,
          reason: 'network',
        }),
      );
      const environment = {
        ...browser.environment,
        failurePolicy: () => 'preserve' as const,
        load,
        pushState: vi.fn(),
        replaceState: vi.fn(),
      };
      store.connect(environment);
      const failure = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().navigation.failure !== undefined) {
            unsubscribe();
            resolve();
          }
        });
      });
      store.router.push('/products/sku-84');
      await failure;
      const settled = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().navigation.status === 'idle') {
            unsubscribe();
            resolve();
          }
        });
      });

      // When: an explicit invalidation or provider policy reconnection discards that target.
      if (action === 'invalidate') {
        store.router.invalidate();
      } else {
        store.connect({ ...environment, failurePolicy: () => 'document' });
      }

      // Then: observers cannot show failed recovery controls that no longer work.
      expect(store.getSnapshot().navigation).toEqual({ status: 'idle', type: null });
      await settled;
      expect(store.getSnapshot()).toMatchObject({
        params: { sku: 'sku-42' },
        url: '/products/sku-42?preview=true',
      });
      store.router.retry();
      store.router.openDocument();
      expect(load).toHaveBeenCalledOnce();
      expect(browser.assign).not.toHaveBeenCalled();
    },
  );

  it.each(['throws', 'rejects'] as const)(
    'keeps an actionable failure when the application policy %s',
    async (behavior) => {
      // Given: a failed request and an application policy callback that cannot decide safely.
      const browser = createEnvironment();
      const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
      const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
      store.connect({
        ...browser.environment,
        failurePolicy:
          behavior === 'throws'
            ? () => {
                throw new Error('private policy context');
              }
            : async () => {
                throw new Error('private policy context');
              },
        load: async () => ({ ok: false, reason: 'network' }),
        pushState: vi.fn(),
        replaceState: vi.fn(),
      });
      const failure = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().navigation.status === 'error') {
            unsubscribe();
            resolve();
          }
        });
      });

      // When: the policy throws or rejects during a failed push.
      store.router.push('/products/sku-84');
      await failure;

      // Then: no document fallback or unhandled rejection escapes; only a safe reason is public.
      expect(store.getSnapshot().navigation.failure).toEqual({
        destination: '/products/sku-84',
        reason: 'application-error',
        type: 'push',
      });
      expect(browser.assign).not.toHaveBeenCalled();
      expect(diagnostic).toHaveBeenCalledOnce();
      diagnostic.mockRestore();
    },
  );

  it('ignores a late failed policy decision after a newer approved navigation', async () => {
    // Given: one failure policy decision held until a second HTTP navigation succeeds.
    const browser = createEnvironment();
    let decide = (_decision: 'preserve' | 'document') => {};
    const deciding = new Promise<'preserve' | 'document'>((resolve) => {
      decide = resolve;
    });
    let policyStarted = () => {};
    const started = new Promise<void>((resolve) => {
      policyStarted = resolve;
    });
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42?preview=true' }));
    store.connect({
      ...browser.environment,
      failurePolicy: () => {
        policyStarted();
        return deciding;
      },
      load: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, reason: 'network' })
        .mockResolvedValueOnce(approvedPrefetch('https://example.test/products/sku-126')),
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    const approved = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-126') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: a second push supersedes the pending failure callback.
    store.router.push('/products/sku-84');
    await started;
    store.router.push('/products/sku-126');
    await approved;
    decide('document');
    await deciding;

    // Then: stale fallback cannot replace the newly approved page.
    expect(browser.assign).not.toHaveBeenCalled();
    expect(store.getSnapshot().url).toBe('/products/sku-126');
  });

  it('never calls the failure policy for cancelled or superseded HTTP results', async () => {
    // Given: a request whose late failure only resolves after its abort event.
    const browser = createEnvironment();
    const policy = vi.fn(() => 'preserve' as const);
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        url: '/products/sku-42?preview=true',
      }),
    );
    const load = vi.fn(
      (_href: string, signal: AbortSignal) =>
        new Promise<ReactNavigationLoadResult>((resolve) => {
          signal.addEventListener('abort', () => resolve({ ok: false, reason: 'network' }), { once: true });
        }),
    );
    store.connect({
      ...browser.environment,
      failurePolicy: policy,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    const settled = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'idle') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: the application invalidates the pending request.
    store.router.push('/products/sku-84');
    store.router.invalidate();
    await settled;

    // Then: abort invalidates the late network failure without touching the approved route.
    expect(policy).not.toHaveBeenCalled();
    expect(browser.assign).not.toHaveBeenCalled();
    expect(store.getSnapshot().url).toBe('/products/sku-42?preview=true');
  });

  it.each([
    { direction: 'back', approvedIndex: 1, activatedIndex: 0, approvedSku: 'sku-84', activatedSku: 'sku-42' },
    { direction: 'forward', approvedIndex: 0, activatedIndex: 1, approvedSku: 'sku-42', activatedSku: 'sku-84' },
  ] as const)(
    'restores the approved URL before settling invalidated $direction approval',
    async ({ approvedIndex, activatedIndex, approvedSku, activatedSku }) => {
      // Given: a tagged traversal changes the browser URL before HTTP approval.
      const approvedHref = `https://example.test/products/${approvedSku}`;
      const browser = createEnvironment(approvedHref);
      let index = approvedIndex;
      let release: ((result: ReactNavigationLoadResult) => void) | undefined;
      let requestStarted = () => {};
      const started = new Promise<void>((resolve) => {
        requestStarted = resolve;
      });
      const load = vi.fn((_href: string, signal: AbortSignal) => {
        requestStarted();
        return new Promise<ReactNavigationLoadResult>((resolve) => {
          release = resolve;
          signal.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled' }), { once: true });
        });
      });
      const go = vi.fn((_delta: number) => {});
      const policy = vi.fn(() => 'preserve' as const);
      const store = createClientNavigationStore(
        createReactRouteSnapshot({
          params: { sku: approvedSku },
          url: `/products/${approvedSku}`,
        }),
      );
      const environment = {
        ...browser.environment,
        failurePolicy: policy,
        historyIndex: () => index,
        go,
        load,
        pushState: vi.fn(),
        replaceState: vi.fn(),
      };
      store.connect(environment);
      const settled = new Promise<void>((resolve) => {
        const unsubscribe = store.subscribe(() => {
          if (store.getSnapshot().navigation.status === 'idle') {
            unsubscribe();
            resolve();
          }
        });
      });
      index = activatedIndex;
      browser.navigateFromHistory(`https://example.test/products/${activatedSku}`);
      await started;

      // When: invalidation cancels approval while history is at the unapproved entry.
      store.router.invalidate();
      expect(go).toHaveBeenCalledExactlyOnceWith(approvedIndex - activatedIndex);
      expect(store.getSnapshot().navigation.status).not.toBe('idle');
      index = approvedIndex;
      browser.navigateFromHistory(approvedHref);
      await settled;
      release?.(approvedPrefetch(`https://example.test/products/${activatedSku}`));
      await Promise.resolve();

      // Then: one existing entry is restored without another load, fallback, or page change.
      expect(browser.environment.currentHref()).toBe(approvedHref);
      expect(store.getSnapshot()).toMatchObject({
        url: `/products/${approvedSku}`,
        params: { sku: approvedSku },
        navigation: { status: 'idle', type: null },
      });
      expect(load).toHaveBeenCalledOnce();
      expect(policy).not.toHaveBeenCalled();
      expect(browser.assign).not.toHaveBeenCalled();
      expect(environment.pushState).not.toHaveBeenCalled();
      expect(environment.replaceState).not.toHaveBeenCalled();
    },
  );

  it('document-navigates an untagged traversal before settling invalidation without a policy', async () => {
    // Given: default soft navigation has approved one page and a back request is pending.
    const browser = createEnvironment('https://example.test/products/sku-84');
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-84' },
        url: '/products/sku-84',
      }),
    );
    let requestStarted = () => {};
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    let release: ((result: ReactNavigationLoadResult) => void) | undefined;
    const load = vi.fn((_href: string, signal: AbortSignal) => {
      requestStarted();
      return new Promise<ReactNavigationLoadResult>((resolve) => {
        release = resolve;
        signal.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled' }), { once: true });
      });
    });
    const pushState = vi.fn();
    const replaceState = vi.fn();
    store.connect({ ...browser.environment, load, pushState, replaceState, historyIndex: () => null });
    browser.navigateFromHistory('https://example.test/products/sku-42');
    await started;

    // When: a mutation invalidates the pending cross-path traversal.
    store.router.invalidate();
    release?.(approvedPrefetch('https://example.test/products/sku-42'));
    await Promise.resolve();

    // Then: an ordinary document load owns the active URL; no stale shell publishes idle.
    expect(browser.replace).toHaveBeenCalledExactlyOnceWith('https://example.test/products/sku-42');
    expect(browser.assign).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-84',
      params: { sku: 'sku-84' },
      navigation: { status: 'navigating', type: 'back' },
    });
  });

  it('does not document-navigate an unapproved URL when reconnecting during history restoration', async () => {
    // Given: a back traversal awaits HTTP approval with a distinct approved page.
    const browser = createEnvironment('https://example.test/products/sku-84');
    let index = 1;
    let requestStarted = () => {};
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const load = vi.fn((_href: string, signal: AbortSignal) => {
      requestStarted();
      return new Promise<ReactNavigationLoadResult>((resolve) => {
        signal.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled' }), { once: true });
      });
    });
    const go = vi.fn();
    const store = createClientNavigationStore(
      createReactRouteSnapshot({
        params: { sku: 'sku-84' },
        url: '/products/sku-84',
      }),
    );
    const environment = {
      ...browser.environment,
      failurePolicy: () => 'preserve' as const,
      historyIndex: () => index,
      go,
      load,
      pushState: vi.fn(),
      replaceState: vi.fn(),
    };
    const disconnect = store.connect(environment);
    const settled = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'idle') {
          unsubscribe();
          resolve();
        }
      });
    });
    index = 0;
    browser.navigateFromHistory('https://example.test/products/sku-42');
    await started;

    // When: the provider reconnects before the browser delivers the restoring popstate.
    disconnect();
    store.connect({ ...environment, failurePolicy: () => 'document' });
    expect(go).toHaveBeenCalledExactlyOnceWith(1);
    expect(browser.assign).not.toHaveBeenCalled();
    index = 1;
    browser.navigateFromHistory('https://example.test/products/sku-84');
    await settled;

    // Then: the original page and params remain under their approved URL.
    expect(browser.environment.currentHref()).toBe('https://example.test/products/sku-84');
    expect(store.getSnapshot()).toMatchObject({
      url: '/products/sku-84',
      params: { sku: 'sku-84' },
      navigation: { status: 'idle', type: null },
    });
    expect(load).toHaveBeenCalledOnce();
    expect(browser.assign).not.toHaveBeenCalled();
  });

  it('restores a pending traversal before preserving a newer failed push', async () => {
    // Given: one approved push and a back request awaiting a late HTTP result.
    const browser = createEnvironment('https://example.test/products/sku-42');
    const store = createClientNavigationStore(createReactRouteSnapshot({ url: '/products/sku-42' }));
    let index: number | null = null;
    let rejectBack = (_result: ReactNavigationLoadResult) => {};
    const go = vi.fn((delta: number) => {
      index = (index ?? 0) + delta;
      browser.navigateFromHistory(`https://example.test/products/${index === 0 ? 'sku-42' : 'sku-84'}`);
    });
    const load = vi.fn((href: string) =>
      href.endsWith('sku-84')
        ? Promise.resolve(approvedPrefetch(href))
        : href.endsWith('sku-42')
          ? new Promise<ReactNavigationLoadResult>((resolve) => {
              rejectBack = resolve;
            })
          : Promise.resolve({ ok: false, reason: 'server-error' } as const),
    );
    store.connect({
      ...browser.environment,
      failurePolicy: ({ reason }) => (reason === 'server-error' ? 'preserve' : 'document'),
      historyIndex: () => index,
      go,
      load,
      pushState: (href, position) => {
        index = position ?? null;
        browser.changeFragment(href);
      },
      replaceState: (_href, position) => {
        index = position ?? null;
      },
    });
    const committed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().url === '/products/sku-84') {
          unsubscribe();
          resolve();
        }
      });
    });
    store.router.push('/products/sku-84');
    await committed;
    index = 0;
    browser.navigateFromHistory('https://example.test/products/sku-42');
    const failed = new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (store.getSnapshot().navigation.status === 'error') {
          unsubscribe();
          resolve();
        }
      });
    });

    // When: a newer push fails while back approval is still in flight.
    store.router.push('/products/sku-126');
    await failed;
    rejectBack({ ok: false, reason: 'network' });

    // Then: restoration happened before the policy preserved the latest approved route.
    expect(go).toHaveBeenCalledWith(1);
    expect(browser.environment.currentHref()).toBe('https://example.test/products/sku-84');
    expect(store.getSnapshot().url).toBe('/products/sku-84');
    expect(store.getSnapshot().navigation.failure).toMatchObject({
      destination: '/products/sku-126',
      reason: 'server-error',
    });
    expect(browser.assign).not.toHaveBeenCalled();
  });
});
