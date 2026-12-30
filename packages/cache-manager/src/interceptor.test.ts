import {
  type CallHandler,
  type HttpMethod,
  type InterceptorContext,
  type Principal,
  type RequestContext,
  SseResponse,
} from '@fluojs/http';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CacheEvict, CacheKey, CacheTTL } from './decorators.js';
import { CacheInterceptor } from './interceptor.js';
import { CacheModule } from './module.js';
import { CacheService } from './service.js';
import { MemoryStore } from './stores/memory-store.js';
import type { NormalizedCacheModuleOptions } from './types.js';

const cacheOptions: NormalizedCacheModuleOptions = {
  rememberCacheErrors: 'throw',
  global: false,
  keyPrefix: 'fluo:cache:',
  store: 'memory',
  ttl: 0,
  httpKeyStrategy: 'route',
  principalScopeResolver: undefined,
};

function createRequestContext(
  method: string,
  url: string,
  path = url,
  headers: Record<string, string | string[]> = {},
  principal?: Principal,
): RequestContext {
  const queryStart = url.indexOf('?');
  const query: Record<string, string | string[]> = {};

  if (queryStart !== -1) {
    const queryString = url.slice(queryStart + 1);
    for (const pair of queryString.split('&')) {
      const [key, value] = pair.split('=');
      if (key) {
        const decodedKey = decodeURIComponent(key);
        const decodedValue = value ? decodeURIComponent(value) : '';
        const existingValue = query[decodedKey];

        if (Array.isArray(existingValue)) {
          existingValue.push(decodedValue);
        } else if (existingValue !== undefined) {
          query[decodedKey] = [existingValue, decodedValue];
        } else {
          query[decodedKey] = decodedValue;
        }
      }
    }
  }

  return {
    container: {
      async dispose() {
        return undefined;
      },
      async resolve<T>(_token: unknown): Promise<T> {
        throw new Error('resolve() should not be called in cache interceptor unit tests.');
      },
    },
    metadata: {},
    principal,
    request: {
      body: undefined,
      cookies: {},
      headers,
      method,
      params: {},
      path,
      query,
      raw: {},
      url,
    },
    response: {
      committed: false,
      headers,
      redirect() {},
      send: vi.fn(async function send(this: { committed: boolean }) {
        this.committed = true;
      }),
      setHeader(name: string, value: string | string[]) {
        headers[name] = value;
      },
      setStatus(_code: number) {},
      statusCode: 200,
    },
  };
}

function createContext(
  controllerToken: Function,
  methodName: string,
  requestContext: RequestContext,
  requestMethod: HttpMethod = 'GET',
  effectivePath = requestContext.request.path,
  routeOverrides: Partial<InterceptorContext['handler']['route']> = {},
): InterceptorContext {
  return {
    handler: {
      controllerToken: controllerToken as InterceptorContext['handler']['controllerToken'],
      metadata: {
        controllerPath: '',
        effectivePath,
        effectiveVersion: undefined,
        moduleMiddleware: [],
        moduleType: undefined,
        pathParams: [],
      },
      methodName,
      route: {
        method: requestMethod,
        path: requestContext.request.path,
        ...routeOverrides,
      },
    },
    requestContext,
  };
}

function createInterceptor(overrides: Partial<NormalizedCacheModuleOptions> = {}) {
  const options: NormalizedCacheModuleOptions = {
    ...cacheOptions,
    ...overrides,
  };
  const cacheService = new CacheService(new MemoryStore(), options);
  return {
    cacheService,
    interceptor: new CacheInterceptor(cacheService, options),
  };
}

function installSseStream(requestContext: RequestContext) {
  const stream = {
    closed: false,
    close: vi.fn(() => {
      stream.closed = true;
    }),
    end: vi.fn(() => {
      stream.closed = true;
    }),
    flush: vi.fn(),
    onClose: vi.fn(() => undefined),
    write: vi.fn(() => true),
  };

  requestContext.response.stream = stream;
  return stream;
}

function createDeferredSignal(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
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

describe('CacheInterceptor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('returns cached GET values on cache hit', async () => {
    class ProductController {
      @CacheTTL(120)
      @CacheKey('GET:/products')
      list() {}
    }

    const { interceptor } = createInterceptor();
    const context = createContext(ProductController, 'list', createRequestContext('GET', '/products?sort=asc'));
    const next: CallHandler = {
      handle: vi.fn(async () => ({ source: 'handler' })),
    };

    const first = await interceptor.intercept(context, next);
    const second = await interceptor.intercept(context, next);

    expect(first).toEqual({ source: 'handler' });
    expect(second).toEqual({ source: 'handler' });
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('uses the concrete request path under the explicit route strategy when @CacheKey is absent', async () => {
    class ProductController {
      list() {}
    }

    const { interceptor } = createInterceptor({ httpKeyStrategy: 'route' });
    const firstContext = createContext(
      ProductController,
      'list',
      createRequestContext('GET', '/products?page=2', '/products'),
    );
    const secondContext = createContext(
      ProductController,
      'list',
      createRequestContext('GET', '/products?page=9', '/products'),
    );
    const next: CallHandler = {
      handle: vi.fn(async () => ({ count: 1 })),
    };

    await interceptor.intercept(firstContext, next);
    await interceptor.intercept(secondContext, next);

    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('does not perform read-through caching for non-GET handlers', async () => {
    class ProductController {
      @CacheTTL(120)
      @CacheKey('GET:/products')
      update() {}
    }

    const { interceptor } = createInterceptor();
    const context = createContext(ProductController, 'update', createRequestContext('POST', '/products'), 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ source: 'post-handler' })),
    };

    await interceptor.intercept(context, next);
    await interceptor.intercept(context, next);

    expect(next.handle).toHaveBeenCalledTimes(2);
  });

  it('evicts configured keys after successful non-GET handlers', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    await cacheService.set('GET:/products', { count: 1 }, 120);

    const context = createContext(
      ProductController,
      'refresh',
      createRequestContext('POST', '/products/refresh'),
      'POST',
    );
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    const value = await interceptor.intercept(context, next);
    await context.requestContext.response.send(value);

    await expect(cacheService.get('GET:/products')).resolves.toBeUndefined();
  });

  it('does not evict keys when non-GET handlers throw', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    const del = vi.spyOn(cacheService, 'del');
    await cacheService.set('GET:/products', { count: 1 }, 120);

    const context = createContext(
      ProductController,
      'refresh',
      createRequestContext('POST', '/products/refresh'),
      'POST',
    );
    const next: CallHandler = {
      handle: vi.fn(async () => {
        throw new Error('refresh failed');
      }),
    };

    await expect(interceptor.intercept(context, next)).rejects.toThrow('refresh failed');
    await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
    expect(del).not.toHaveBeenCalled();
  });

  it('treats ttl=0 as no-expiry caching by default', async () => {
    class ProductController {
      list() {}
    }

    const { interceptor } = createInterceptor({ ttl: 0 });
    const context = createContext(
      ProductController,
      'list',
      createRequestContext('GET', '/products?page=2', '/products'),
    );
    const next: CallHandler = {
      handle: vi.fn(async () => ({ count: 1 })),
    };

    await interceptor.intercept(context, next);
    await interceptor.intercept(context, next);

    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('falls back to handler results when cache reads or writes fail', async () => {
    class ProductController {
      list() {}
    }

    const { cacheService, interceptor } = createInterceptor({ ttl: 30 });
    vi.spyOn(cacheService, 'get').mockRejectedValueOnce(new Error('redis down'));
    vi.spyOn(cacheService, 'set').mockRejectedValueOnce(new Error('redis down'));

    const context = createContext(
      ProductController,
      'list',
      createRequestContext('GET', '/products?page=2', '/products'),
    );
    const next: CallHandler = {
      handle: vi.fn(async () => ({ count: 1 })),
    };

    await expect(interceptor.intercept(context, next)).resolves.toEqual({ count: 1 });
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('does not cache SseResponse values returned by GET handlers', async () => {
    class EventsController {
      @CacheTTL(120)
      stream() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstRequestContext = createRequestContext('GET', '/events', '/events');
    const secondRequestContext = createRequestContext('GET', '/events', '/events');
    installSseStream(firstRequestContext);
    installSseStream(secondRequestContext);
    const firstContext = createContext(EventsController, 'stream', firstRequestContext);
    const secondContext = createContext(EventsController, 'stream', secondRequestContext);
    const next: CallHandler = {
      handle: vi
        .fn<CallHandler['handle']>()
        .mockImplementationOnce(async () => new SseResponse(firstRequestContext))
        .mockImplementationOnce(async () => new SseResponse(secondRequestContext)),
    };

    const first = await interceptor.intercept(firstContext, next);
    const second = await interceptor.intercept(secondContext, next);

    expect(first).toBeInstanceOf(SseResponse);
    expect(second).toBeInstanceOf(SseResponse);
    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/events')).resolves.toBeUndefined();
  });

  it('does not cache compatible query-isolated SseResponse values', async () => {
    class EventsController {
      @CacheTTL(120)
      stream() {}
    }

    const copyA = await import(`${new URL('../../http/src/context/sse.ts', import.meta.url).href}?copy-a`);
    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstRequestContext = createRequestContext('GET', '/events', '/events');
    const secondRequestContext = createRequestContext('GET', '/events', '/events');
    installSseStream(firstRequestContext);
    installSseStream(secondRequestContext);
    const first = new copyA.SseResponse(firstRequestContext);
    const second = new copyA.SseResponse(secondRequestContext);
    firstRequestContext.response.committed = false;
    secondRequestContext.response.committed = false;
    const set = vi.spyOn(cacheService, 'set');
    const next: CallHandler = {
      handle: vi.fn<CallHandler['handle']>().mockResolvedValueOnce(first).mockResolvedValueOnce(second),
    };

    await expect(
      interceptor.intercept(createContext(EventsController, 'stream', firstRequestContext), next),
    ).resolves.toBe(first);
    await expect(
      interceptor.intercept(createContext(EventsController, 'stream', secondRequestContext), next),
    ).resolves.toBe(second);

    expect(first).not.toBeInstanceOf(SseResponse);
    expect(next.handle).toHaveBeenCalledTimes(2);
    expect(set).not.toHaveBeenCalled();
  });

  it('does not cache undefined GET handler results', async () => {
    class ProductController {
      @CacheTTL(120)
      optional() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstContext = createContext(
      ProductController,
      'optional',
      createRequestContext('GET', '/products/optional', '/products/optional'),
    );
    const secondContext = createContext(
      ProductController,
      'optional',
      createRequestContext('GET', '/products/optional', '/products/optional'),
    );
    const next: CallHandler = {
      handle: vi.fn<CallHandler['handle']>().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined),
    };

    await expect(interceptor.intercept(firstContext, next)).resolves.toBeUndefined();
    await expect(interceptor.intercept(secondContext, next)).resolves.toBeUndefined();

    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/products/optional')).resolves.toBeUndefined();
  });

  it('does not cache non-success HTTP responses returned by GET handlers', async () => {
    class ProductController {
      @CacheTTL(120)
      list() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstRequestContext = createRequestContext('GET', '/products', '/products');
    const secondRequestContext = createRequestContext('GET', '/products', '/products');
    firstRequestContext.response.statusCode = 500;
    secondRequestContext.response.statusCode = 500;
    const firstContext = createContext(ProductController, 'list', firstRequestContext);
    const secondContext = createContext(ProductController, 'list', secondRequestContext);
    const next: CallHandler = {
      handle: vi
        .fn<CallHandler['handle']>()
        .mockResolvedValueOnce({ error: 'temporary' })
        .mockResolvedValueOnce({ error: 'still-temporary' }),
    };

    await expect(interceptor.intercept(firstContext, next)).resolves.toEqual({ error: 'temporary' });
    await expect(interceptor.intercept(secondContext, next)).resolves.toEqual({ error: 'still-temporary' });

    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/products')).resolves.toBeUndefined();
  });

  it('does not cache GET handlers whose route metadata redirects later in dispatch', async () => {
    class ProductController {
      @CacheTTL(120)
      detail() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstContext = createContext(
      ProductController,
      'detail',
      createRequestContext('GET', '/products/old', '/products/old'),
      'GET',
      '/products/old',
      { redirect: { url: '/products/new', statusCode: 302 } },
    );
    const secondContext = createContext(
      ProductController,
      'detail',
      createRequestContext('GET', '/products/old', '/products/old'),
      'GET',
      '/products/old',
      { redirect: { url: '/products/new', statusCode: 302 } },
    );
    const next: CallHandler = {
      handle: vi
        .fn<CallHandler['handle']>()
        .mockResolvedValueOnce({ redirect: 'first' })
        .mockResolvedValueOnce({ redirect: 'second' }),
    };

    await expect(interceptor.intercept(firstContext, next)).resolves.toEqual({ redirect: 'first' });
    await expect(interceptor.intercept(secondContext, next)).resolves.toEqual({ redirect: 'second' });

    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/products/old')).resolves.toBeUndefined();
  });

  it('does not cache GET handlers that commit the response before returning', async () => {
    class ProductController {
      @CacheTTL(120)
      detail() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstRequestContext = createRequestContext('GET', '/products/committed', '/products/committed');
    const secondRequestContext = createRequestContext('GET', '/products/committed', '/products/committed');
    const firstContext = createContext(ProductController, 'detail', firstRequestContext);
    const secondContext = createContext(ProductController, 'detail', secondRequestContext);
    const next: CallHandler = {
      handle: vi
        .fn<CallHandler['handle']>()
        .mockImplementationOnce(async () => {
          firstRequestContext.response.committed = true;
          return { committed: 'first' };
        })
        .mockImplementationOnce(async () => {
          secondRequestContext.response.committed = true;
          return { committed: 'second' };
        }),
    };

    await expect(interceptor.intercept(firstContext, next)).resolves.toEqual({ committed: 'first' });
    await expect(interceptor.intercept(secondContext, next)).resolves.toEqual({ committed: 'second' });

    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/products/committed')).resolves.toBeUndefined();
  });

  it('does not return pre-existing cache hits for GET handlers whose route metadata redirects later in dispatch', async () => {
    class ProductController {
      @CacheTTL(120)
      detail() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    await cacheService.set('/products/old', { stale: 'redirect-cache-hit' }, 120);
    const context = createContext(
      ProductController,
      'detail',
      createRequestContext('GET', '/products/old', '/products/old'),
      'GET',
      '/products/old',
      { redirect: { url: '/products/new', statusCode: 302 } },
    );
    const next: CallHandler = {
      handle: vi.fn<CallHandler['handle']>().mockResolvedValue({ redirect: 'handler' }),
    };

    await expect(interceptor.intercept(context, next)).resolves.toEqual({ redirect: 'handler' });

    expect(next.handle).toHaveBeenCalledTimes(1);
    await expect(cacheService.get('/products/old')).resolves.toEqual({ stale: 'redirect-cache-hit' });
  });

  it('does not cache GET handlers whose route metadata applies a non-success status later in dispatch', async () => {
    class ProductController {
      @CacheTTL(120)
      missing() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    const firstContext = createContext(
      ProductController,
      'missing',
      createRequestContext('GET', '/products/missing', '/products/missing'),
      'GET',
      '/products/missing',
      { successStatus: 404 },
    );
    const secondContext = createContext(
      ProductController,
      'missing',
      createRequestContext('GET', '/products/missing', '/products/missing'),
      'GET',
      '/products/missing',
      { successStatus: 404 },
    );
    const next: CallHandler = {
      handle: vi
        .fn<CallHandler['handle']>()
        .mockResolvedValueOnce({ error: 'not-found' })
        .mockResolvedValueOnce({ error: 'still-not-found' }),
    };

    await expect(interceptor.intercept(firstContext, next)).resolves.toEqual({ error: 'not-found' });
    await expect(interceptor.intercept(secondContext, next)).resolves.toEqual({ error: 'still-not-found' });

    expect(next.handle).toHaveBeenCalledTimes(2);
    await expect(cacheService.get('/products/missing')).resolves.toBeUndefined();
  });

  it('does not return pre-existing cache hits for GET handlers with route-level non-success status metadata', async () => {
    class ProductController {
      @CacheTTL(120)
      missing() {}
    }

    const { interceptor, cacheService } = createInterceptor({ ttl: 120 });
    await cacheService.set('/products/missing', { stale: 'not-found-cache-hit' }, 120);
    const context = createContext(
      ProductController,
      'missing',
      createRequestContext('GET', '/products/missing', '/products/missing'),
      'GET',
      '/products/missing',
      { successStatus: 404 },
    );
    const next: CallHandler = {
      handle: vi.fn<CallHandler['handle']>().mockResolvedValue({ error: 'handler-not-found' }),
    };

    await expect(interceptor.intercept(context, next)).resolves.toEqual({ error: 'handler-not-found' });

    expect(next.handle).toHaveBeenCalledTimes(1);
    await expect(cacheService.get('/products/missing')).resolves.toEqual({ stale: 'not-found-cache-hit' });
  });

  it('does not fail successful non-GET handlers when cache eviction fails', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    await cacheService.set('GET:/products', { count: 1 }, 120);
    const failure = new Error('redis down');
    const del = vi.spyOn(cacheService, 'del').mockRejectedValueOnce(failure);

    const requestContext = createRequestContext('POST', '/products/refresh');
    const context = createContext(ProductController, 'refresh', requestContext, 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    const value = await interceptor.intercept(context, next);
    await requestContext.response.send(value);

    expect(value).toEqual({ refreshed: true });
    expect(del).toHaveBeenCalledExactlyOnceWith('GET:/products');
    await expect(del.mock.results[0]?.value).rejects.toBe(failure);
    await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
  });

  it('contains deferred eviction metadata failures after the response commits', async () => {
    const unhandledRejection = vi.fn();
    const metadataStarted = createDeferredSignal();
    const metadataError = new Error('evict metadata failed');
    const metadata = vi.fn(async () => {
      metadataStarted.resolve();
      throw metadataError;
    });
    process.once('unhandledRejection', unhandledRejection);

    try {
      class ProductController {
        @CacheEvict(metadata)
        refresh() {}
      }

      const { cacheService, interceptor } = createInterceptor();
      await cacheService.set('GET:/products', { count: 1 }, 120);
      const del = vi.spyOn(cacheService, 'del');
      const requestContext = createRequestContext('POST', '/products/refresh');
      const context = createContext(ProductController, 'refresh', requestContext, 'POST');
      const next: CallHandler = {
        handle: vi.fn(async () => ({ refreshed: true })),
      };

      const value = await interceptor.intercept(context, next);
      await expect(requestContext.response.send(value)).resolves.toBeUndefined();
      await awaitSignal(metadataStarted.promise, 'eviction metadata resolver to enter');
      expect(metadata).toHaveBeenCalledTimes(1);
      await expect(metadata.mock.results[0]?.value).rejects.toBe(metadataError);
      await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
      expect(del).not.toHaveBeenCalled();
      // Only the process-level unhandledRejection observation requires an event-loop turn.
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(value).toEqual({ refreshed: true });
      expect(unhandledRejection).not.toHaveBeenCalled();
    } finally {
      process.removeListener('unhandledRejection', unhandledRejection);
    }
  });

  it('evicts immediately when the handler already committed the response before returning', async () => {
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    await cacheService.set('/products', { count: 1 }, 120);

    const requestContext = createRequestContext('POST', '/products/refresh');
    requestContext.response.committed = true;
    const context = createContext(ProductController, 'refresh', requestContext, 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    await interceptor.intercept(context, next);

    await expect(cacheService.get('/products')).resolves.toBeUndefined();
  });

  it('cancels deferred eviction when response.send rejects', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    const del = vi.spyOn(cacheService, 'del');
    await cacheService.set('GET:/products', { count: 1 }, 120);

    const requestContext = createRequestContext('POST', '/products/refresh');
    requestContext.response.send = vi.fn(async () => {
      throw new Error('send failed');
    });
    const context = createContext(ProductController, 'refresh', requestContext, 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    const value = await interceptor.intercept(context, next);

    await expect(requestContext.response.send(value)).rejects.toThrow('send failed');

    await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
    expect(del).not.toHaveBeenCalled();
  });

  it('waits for a pending response.send before evicting', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const evicted = createDeferredSignal();
    const { cacheService, interceptor } = createInterceptor({
      observer: {
        onCacheOperation(event) {
          if (event.operation === 'del' && event.outcome === 'success') {
            evicted.resolve();
          }
        },
      },
    });
    await cacheService.set('GET:/products', { count: 1 }, 120);

    const requestContext = createRequestContext('POST', '/products/refresh');
    const started = createDeferredSignal();
    const released = createDeferredSignal();
    requestContext.response.send = vi.fn(async () => {
      started.resolve();
      await released.promise;
      requestContext.response.committed = true;
    });
    const context = createContext(ProductController, 'refresh', requestContext, 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    const value = await interceptor.intercept(context, next);

    // Start response.send(...) but keep it pending.
    const sendPromise = requestContext.response.send(value);
    const sendSettlement = Promise.allSettled([sendPromise]);
    try {
      await awaitSignal(started.promise, 'pending response writer to enter');
      expect(requestContext.response.committed).toBe(false);
      await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
    } finally {
      released.resolve();
      const [settled] = await sendSettlement;
      if (settled.status === 'fulfilled') {
        await awaitSignal(evicted.promise, 'cache deletion after commit');
      }
    }
    await expect(sendPromise).resolves.toBeUndefined();
    await expect(cacheService.get('GET:/products')).resolves.toBeUndefined();
  });

  it('preserves cached reads when a pending response.send rejects', async () => {
    class ProductController {
      @CacheEvict('GET:/products')
      refresh() {}
    }

    const { cacheService, interceptor } = createInterceptor();
    const del = vi.spyOn(cacheService, 'del');
    await cacheService.set('GET:/products', { count: 1 }, 120);

    const requestContext = createRequestContext('POST', '/products/refresh');
    const started = createDeferredSignal();
    const released = createDeferredSignal();
    const failure = new Error('send failed');
    requestContext.response.send = vi.fn(async () => {
      started.resolve();
      await released.promise;
      throw failure;
    });
    const context = createContext(ProductController, 'refresh', requestContext, 'POST');
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    const value = await interceptor.intercept(context, next);

    // Start response.send(...) but keep it pending.
    const sendPromise = requestContext.response.send(value);
    const sendSettlement = Promise.allSettled([sendPromise]);
    try {
      await awaitSignal(started.promise, 'failing response writer to enter');
      await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
    } finally {
      released.resolve();
      await sendSettlement;
    }
    await expect(sendPromise).rejects.toBe(failure);

    await expect(cacheService.get('GET:/products')).resolves.toEqual({ count: 1 });
    expect(del).not.toHaveBeenCalled();
  });

  describe('httpKeyStrategy', () => {
    it.each(['route', 'route+query'] as const)(
      'strategy %s escapes path separators and percent signs without changing ordinary keys',
      async (httpKeyStrategy) => {
        class ItemController {
          detail() {}
        }
        const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy });
        const paths = [
          '/items/1',
          '/items/1|principal:issuer-a:alice',
          '/items/1%7Cprincipal:issuer-a:alice',
          '/items/1%257Cprincipal:issuer-a:alice',
        ];
        const keys = [
          '/items/1',
          '/items/1%7Cprincipal:issuer-a:alice',
          '/items/1%257Cprincipal:issuer-a:alice',
          '/items/1%25257Cprincipal:issuer-a:alice',
        ];

        for (const [index, path] of paths.entries()) {
          const context = createContext(ItemController, 'detail', createRequestContext('GET', path));
          await interceptor.intercept(context, { handle: async () => ({ index }) });
        }

        for (const [index, key] of keys.entries()) {
          await expect(cacheService.get(key)).resolves.toEqual({ index });
        }
      },
    );

    it.each(['route', 'route+query'] as const)(
      'strategy %s keeps issuer and subject boundaries distinct for reserved characters',
      async (httpKeyStrategy) => {
        class ItemController {
          detail() {}
        }
        const { interceptor } = createInterceptor({ httpKeyStrategy });
        const principals: Principal[] = [
          { issuer: 'issuer:a', subject: 'alice', claims: {} },
          { issuer: 'issuer', subject: 'a:alice', claims: {} },
          { issuer: 'issuer|a', subject: 'alice%7C', claims: {} },
          { issuer: 'issuer%7Ca', subject: 'alice|', claims: {} },
        ];
        const contexts = principals.map((principal) =>
          createContext(ItemController, 'detail', createRequestContext('GET', '/items/1', '/items/1', {}, principal)),
        );
        let handlerCalls = 0;
        const next = { handle: vi.fn(async () => ({ handlerCalls: ++handlerCalls })) };

        for (const [index, context] of contexts.entries()) {
          await expect(interceptor.intercept(context, next)).resolves.toEqual({ handlerCalls: index + 1 });
        }
        for (const [index, context] of contexts.entries()) {
          await expect(interceptor.intercept(context, next)).resolves.toEqual({ handlerCalls: index + 1 });
        }

        expect(next.handle).toHaveBeenCalledTimes(principals.length);
      },
    );

    it.each(['strategy', 'literal'] as const)(
      'custom %s keys preserve separators and percent signs exactly',
      async (source) => {
        const key = '/items/%7C|principal:custom';
        class ItemController {
          @CacheKey(key)
          literal() {}
          strategy() {}
        }
        const { interceptor, cacheService } = createInterceptor({
          httpKeyStrategy: () => key,
          principalScopeResolver: () => 'ignored|scope',
        });
        const context = createContext(ItemController, source, createRequestContext('GET', '/items/1'));
        const next = { handle: vi.fn(async () => ({ source })) };

        await interceptor.intercept(context, next);
        await interceptor.intercept(context, next);

        await expect(cacheService.get(key)).resolves.toEqual({ source });
        expect(next.handle).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['route', '/users/1', '/users/2'],
      ['route+query', '/users/1?page=1', '/users/2?page=1'],
    ] satisfies Array<['route' | 'route+query', string, string]>)(
      'strategy %j uses concrete request paths for parameterized routes',
      async (strategy, expectedFirstKey, expectedSecondKey) => {
        class UserController {
          @CacheTTL(120)
          detail() {}
        }

        const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: strategy });
        const firstContext = createContext(
          UserController,
          'detail',
          createRequestContext('GET', '/users/1?page=1', '/users/1'),
          'GET',
          '/users/:id',
        );
        const secondContext = createContext(
          UserController,
          'detail',
          createRequestContext('GET', '/users/2?page=1', '/users/2'),
          'GET',
          '/users/:id',
        );
        const next: CallHandler = {
          handle: vi.fn<CallHandler['handle']>().mockResolvedValueOnce({ id: '1' }).mockResolvedValueOnce({ id: '2' }),
        };

        await interceptor.intercept(firstContext, next);
        await interceptor.intercept(secondContext, next);

        expect(next.handle).toHaveBeenCalledTimes(2);
        expect(await cacheService.get(expectedFirstKey)).toEqual({ id: '1' });
        expect(await cacheService.get(expectedSecondKey)).toEqual({ id: '2' });
        expect(await cacheService.get('/users/:id')).toBeUndefined();
        expect(await cacheService.get('/users/:id?page=1')).toBeUndefined();
      },
    );

    it('strategy "route" ignores query parameters in cache key', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route' });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1', '/products'),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=2', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ page: 1 })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(1);
      expect(await cacheService.get('/products')).toEqual({ page: 1 });
    });

    it('explicit strategy "route" isolates authenticated principals without a custom resolver', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route' });
      const alice: Principal = { subject: 'alice', issuer: 'issuer-a', claims: {} };
      const bob: Principal = { subject: 'bob', issuer: 'issuer-a', claims: {} };
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products', '/products', {}, alice),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products', '/products', {}, bob),
      );
      const next: CallHandler = {
        handle: vi
          .fn<CallHandler['handle']>()
          .mockResolvedValueOnce({ owner: 'alice' })
          .mockResolvedValueOnce({ owner: 'bob' }),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products|principal:issuer-a:alice')).toEqual({ owner: 'alice' });
      expect(await cacheService.get('/products|principal:issuer-a:bob')).toEqual({ owner: 'bob' });
    });

    it('applies principalScopeResolver to anonymous requests', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({
        httpKeyStrategy: 'route',
        principalScopeResolver: (context) => context.requestContext.metadata.tenantId as string | undefined,
      });
      const firstRequestContext = createRequestContext('GET', '/products', '/products');
      const secondRequestContext = createRequestContext('GET', '/products', '/products');
      firstRequestContext.metadata.tenantId = 'tenant-a';
      secondRequestContext.metadata.tenantId = 'tenant-b';

      const firstContext = createContext(ProductController, 'list', firstRequestContext);
      const secondContext = createContext(ProductController, 'list', secondRequestContext);
      const next: CallHandler = {
        handle: vi
          .fn<CallHandler['handle']>()
          .mockResolvedValueOnce({ tenant: 'tenant-a' })
          .mockResolvedValueOnce({ tenant: 'tenant-b' }),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products|principal:tenant-a')).toEqual({ tenant: 'tenant-a' });
      expect(await cacheService.get('/products|principal:tenant-b')).toEqual({ tenant: 'tenant-b' });
    });

    it('falls back to the base key when anonymous principalScopeResolver returns undefined', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({
        httpKeyStrategy: 'route',
        principalScopeResolver: (context) => context.requestContext.metadata.tenantId as string | undefined,
      });
      const anonymousRequestContext = createRequestContext('GET', '/products', '/products');
      const tenantScopedRequestContext = createRequestContext('GET', '/products', '/products');
      tenantScopedRequestContext.metadata.tenantId = 'tenant-a';

      const anonymousContext = createContext(ProductController, 'list', anonymousRequestContext);
      const tenantScopedContext = createContext(ProductController, 'list', tenantScopedRequestContext);
      const next: CallHandler = {
        handle: vi
          .fn<CallHandler['handle']>()
          .mockResolvedValueOnce({ scope: 'base' })
          .mockResolvedValueOnce({ scope: 'tenant-a' }),
      };

      await interceptor.intercept(anonymousContext, next);
      await interceptor.intercept(tenantScopedContext, next);
      await interceptor.intercept(anonymousContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products')).toEqual({ scope: 'base' });
      expect(await cacheService.get('/products|principal:tenant-a')).toEqual({ scope: 'tenant-a' });
    });

    it('strategy "route+query" includes sorted query in cache key', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route+query' });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1&sort=asc', '/products'),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?sort=asc&page=1', '/products'),
      );
      const thirdContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=2&sort=asc', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'response' })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);
      await interceptor.intercept(thirdContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products?page=1&sort=asc')).toEqual({ data: 'response' });
      expect(await cacheService.get('/products?page=2&sort=asc')).toEqual({ data: 'response' });
    });

    it('strategy "route+query" produces same key regardless of query param order', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor } = createInterceptor({ httpKeyStrategy: 'route+query' });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?b=2&a=1', '/products'),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?a=1&b=2', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'test' })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(1);
    });

    it('strategy "route+query" canonicalizes repeated query values', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route+query' });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?tag=b&tag=a&page=1', '/products'),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1&tag=a&tag=b', '/products'),
      );
      const thirdContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1&tag=a&tag=c', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'tags' })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);
      await interceptor.intercept(thirdContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products?page=1&tag=a&tag=b')).toEqual({ data: 'tags' });
      expect(await cacheService.get('/products?page=1&tag=a&tag=c')).toEqual({ data: 'tags' });
    });

    it.each([
      {
        part: 'parameter names',
        query: {
          '\u00e9': '1',
          '\u00e4': '1',
          a: '1',
          B: '1',
          'e\u0301': '1',
          '\uffff': '1',
          '\ud83d\ude00': '1',
          omitted: undefined,
        },
        key: '/products?B=1&a=1&e%CC%81=1&%C3%A4=1&%C3%A9=1&%F0%9F%98%80=1&%EF%BF%BF=1',
      },
      {
        part: 'repeated values',
        query: {
          tag: ['\u00e9', '\u00e4', 'a', 'B', 'e\u0301', '\uffff', '\ud83d\ude00', 'a', 'a &'],
          omitted: undefined,
        },
        key: '/products?tag=B&tag=a&tag=a&tag=a%20%26&tag=e%CC%81&tag=%C3%A4&tag=%C3%A9&tag=%F0%9F%98%80&tag=%EF%BF%BF',
      },
    ])(
      'strategy "route+query" sorts $part by decoded UTF-16 code units independently of collation',
      async ({ query, key }) => {
        class ProductController {
          list() {}
        }

        const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route+query' });
        const requestContext = createRequestContext('GET', '/products', '/products');
        requestContext.request.query = query;
        const originalQuery = structuredClone(query);
        const context = createContext(ProductController, 'list', requestContext);
        const next: CallHandler = { handle: vi.fn(async () => ({ data: 'ordered' })) };
        // Force collation ties without relying on the host's installed locales.
        const collation = vi.spyOn(String.prototype, 'localeCompare').mockReturnValue(0);

        try {
          await interceptor.intercept(context, next);

          expect(await cacheService.get(key)).toEqual({ data: 'ordered' });
          expect(requestContext.request.query).toEqual(originalQuery);
        } finally {
          collation.mockRestore();
        }
      },
    );

    it('strategy "route+query" treats no-query and empty-query differently from route-only', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route+query' });
      const noQueryContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products', '/products'),
      );
      const withQueryContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'response' })),
      };

      await interceptor.intercept(noQueryContext, next);
      await interceptor.intercept(withQueryContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('/products')).toEqual({ data: 'response' });
      expect(await cacheService.get('/products?page=1')).toEqual({ data: 'response' });
    });

    it('custom function strategy allows arbitrary key computation', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const customStrategy = (context: InterceptorContext) => {
        const path = context.handler.metadata.effectivePath;
        const tenantId = context.requestContext.request.headers['x-tenant-id'] ?? 'default';
        return `${tenantId}:${path}`;
      };

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: customStrategy });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products', '/products', { 'x-tenant-id': 'tenant-a' }),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products', '/products', { 'x-tenant-id': 'tenant-b' }),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'response' })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(2);
      expect(await cacheService.get('tenant-a:/products')).toEqual({ data: 'response' });
      expect(await cacheService.get('tenant-b:/products')).toEqual({ data: 'response' });
    });

    it('@CacheKey decorator overrides httpKeyStrategy', async () => {
      class ProductController {
        @CacheTTL(120)
        @CacheKey('custom-key')
        list() {}
      }

      const { interceptor, cacheService } = createInterceptor({ httpKeyStrategy: 'route+query' });
      const context = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ data: 'test' })),
      };

      await interceptor.intercept(context, next);
      await interceptor.intercept(context, next);

      expect(next.handle).toHaveBeenCalledTimes(1);
      expect(await cacheService.get('custom-key')).toEqual({ data: 'test' });
      expect(await cacheService.get('/products?page=1')).toBeUndefined();
    });

    it('separates materialized query values when CacheModule.forRoot omits httpKeyStrategy', async () => {
      class CacheAppModule {}

      defineModule(CacheAppModule, {
        imports: [CacheModule.forRoot()],
      });

      const app = await FluoFactory.create(CacheAppModule);

      try {
        class ProductController {
          @CacheTTL(120)
          list() {}
        }

        const interceptor = await app.container.resolve(CacheInterceptor);
        const firstContext = createContext(
          ProductController,
          'list',
          createRequestContext('GET', '/products?page=1', '/products'),
        );
        const secondContext = createContext(
          ProductController,
          'list',
          createRequestContext('GET', '/products?page=2', '/products'),
        );
        const next: CallHandler = {
          handle: vi.fn().mockResolvedValueOnce({ page: 1 }).mockResolvedValueOnce({ page: 2 }),
        };

        await expect(interceptor.intercept(firstContext, next)).resolves.toEqual({ page: 1 });
        await expect(interceptor.intercept(secondContext, next)).resolves.toEqual({ page: 2 });

        expect(next.handle).toHaveBeenCalledTimes(2);
      } finally {
        await app.close();
      }
    });

    it('explicit route strategy ignores query parameters for unauthenticated requests', async () => {
      class ProductController {
        @CacheTTL(120)
        list() {}
      }

      const { interceptor } = createInterceptor({ httpKeyStrategy: 'route' });
      const firstContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=1', '/products'),
      );
      const secondContext = createContext(
        ProductController,
        'list',
        createRequestContext('GET', '/products?page=2', '/products'),
      );
      const next: CallHandler = {
        handle: vi.fn(async () => ({ count: 1 })),
      };

      await interceptor.intercept(firstContext, next);
      await interceptor.intercept(secondContext, next);

      expect(next.handle).toHaveBeenCalledTimes(1);
    });
  });
});
