import type { CallHandler, Interceptor, InterceptorContext, RequestContext } from '@fluojs/http';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CacheEvict, CacheKey } from './decorators.js';
import { CacheInterceptor } from './interceptor.js';
import { CacheService } from './service.js';
import { MemoryStore } from './stores/memory-store.js';
import type { CacheEvictDecoratorValue, NormalizedCacheModuleOptions } from './types.js';

const cacheOptions: NormalizedCacheModuleOptions = {
  rememberCacheErrors: 'throw',
  global: false,
  httpKeyStrategy: 'route',
  keyPrefix: 'fluo:cache:',
  principalScopeResolver: undefined,
  store: 'memory',
  ttl: 0,
};

function createRequestContext(method: string, path: string): RequestContext {
  const headers: Record<string, string | string[]> = {};

  return {
    container: {
      async dispose() {},
      async resolve<T>(): Promise<T> {
        throw new Error('resolve() should not be called in cache interceptor regression tests.');
      },
    },
    metadata: {},
    request: {
      body: undefined,
      cookies: {},
      headers,
      method,
      params: {},
      path,
      query: {},
      raw: {},
      url: path,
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
      setStatus() {},
      statusCode: 200,
    },
  };
}

function createContext(
  controllerToken: InterceptorContext['handler']['controllerToken'],
  methodName: string,
  requestContext: RequestContext,
): InterceptorContext {
  return {
    handler: {
      controllerToken,
      metadata: {
        controllerPath: '',
        effectivePath: requestContext.request.path,
        effectiveVersion: undefined,
        moduleMiddleware: [],
        moduleType: undefined,
        pathParams: [],
      },
      methodName,
      route: {
        method: requestContext.request.method === 'GET' ? 'GET' : 'POST',
        path: requestContext.request.path,
      },
    },
    requestContext,
  };
}

function createInterceptor(): { readonly cache: CacheService; readonly interceptor: CacheInterceptor } {
  const cache = new CacheService(new MemoryStore(), cacheOptions);
  return {
    cache,
    interceptor: new CacheInterceptor(cache, cacheOptions),
  };
}

describe('CacheInterceptor contract regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses an empty literal @CacheKey instead of the configured fallback strategy', async () => {
    // Given
    class ProductController {
      @CacheKey('')
      list() {}
    }

    const { cache, interceptor } = createInterceptor();
    const context = createContext(ProductController, 'list', createRequestContext('GET', '/products'));
    const next: CallHandler = {
      handle: vi.fn(async () => ({ source: 'handler' })),
    };

    // When
    await interceptor.intercept(context, next);

    // Then
    await expect(cache.get('')).resolves.toEqual({ source: 'handler' });
    await expect(cache.get('/products')).resolves.toBeUndefined();
  });

  it.each([
    { name: 'literal', target: '', expected: [''] },
    { name: 'array', target: [''], expected: [''] },
    { name: 'synchronous resolver', target: () => '', expected: [''] },
    { name: 'asynchronous resolver', target: async () => '', expected: [''] },
    { name: 'mixed duplicate array', target: ['', '/products', '', '/products'], expected: ['', '/products'] },
    { name: 'synchronous array resolver', target: () => ['', '/products', ''], expected: ['', '/products'] },
    { name: 'asynchronous array resolver', target: async () => ['', '/products', ''], expected: ['', '/products'] },
    { name: 'empty array', target: [], expected: [] },
    { name: 'empty synchronous array resolver', target: () => [], expected: [] },
    { name: 'empty asynchronous array resolver', target: async () => [], expected: [] },
  ] satisfies { name: string; target: CacheEvictDecoratorValue; expected: string[] }[])(
    'evicts exactly the $name targets when the handler already committed the response',
    async ({ target, expected }) => {
      class ProductController {
        @CacheEvict(target)
        refresh() {}
      }

      const { cache, interceptor } = createInterceptor();
      const keys = ['', '/products', '/unrelated'];
      for (const key of keys) {
        await cache.set(key, { version: 'previous' });
      }
      const del = vi.spyOn(cache, 'del');
      const requestContext = createRequestContext('POST', '/products/refresh');
      const context = createContext(ProductController, 'refresh', requestContext);
      const next: CallHandler = {
        handle: async () => {
          requestContext.response.committed = true;
          return { refreshed: true };
        },
      };

      await interceptor.intercept(context, next);

      expect(del.mock.calls.map(([key]) => key)).toEqual(expected);
      for (const key of keys) {
        await expect(cache.get(key)).resolves.toEqual(expected.includes(key) ? undefined : { version: 'previous' });
      }
    },
  );

  it.each(['handler failure', 'writer rejection', 'unconfirmed commit', 'pre-commit abort'] as const)(
    'preserves the empty eviction key after %s',
    async (failure) => {
      class ProductController {
        @CacheEvict('')
        refresh() {}
      }

      const { cache, interceptor } = createInterceptor();
      await cache.set('', { version: 'previous' });
      const del = vi.spyOn(cache, 'del');
      const requestContext = createRequestContext('POST', '/products/refresh');
      const abort = new AbortController();
      requestContext.request.signal = abort.signal;
      const context = createContext(ProductController, 'refresh', requestContext);
      const next: CallHandler = {
        handle: async () => {
          if (failure === 'handler failure') {
            throw new Error('handler failed');
          }
          return { refreshed: true };
        },
      };
      if (failure === 'writer rejection') {
        requestContext.response.send = async () => {
          throw new Error('writer rejected');
        };
      } else if (failure === 'unconfirmed commit') {
        requestContext.response.send = async () => {};
      }

      if (failure === 'handler failure') {
        await expect(interceptor.intercept(context, next)).rejects.toThrow('handler failed');
      } else {
        const value = await interceptor.intercept(context, next);
        await expect(cache.get('')).resolves.toEqual({ version: 'previous' });
        expect(del).not.toHaveBeenCalled();
        if (failure === 'pre-commit abort') {
          abort.abort();
        }
        if (failure === 'writer rejection') {
          await expect(requestContext.response.send(value)).rejects.toThrow('writer rejected');
        } else {
          await requestContext.response.send(value);
        }
      }

      expect(del).not.toHaveBeenCalled();
      await expect(cache.get('')).resolves.toEqual({ version: 'previous' });
    },
  );

  it('preserves cached reads when a resolved sender does not confirm response commit', async () => {
    // Given
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cache, interceptor } = createInterceptor();
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    requestContext.response.send = vi.fn(async () => {});
    const context = createContext(ProductController, 'refresh', requestContext);
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    // When
    const value = await interceptor.intercept(context, next);
    await requestContext.response.send(value);

    // Then
    await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
  });

  it('preserves cached reads when an outer interceptor delays and then fails response commit', async () => {
    // Given
    vi.useFakeTimers();
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cache, interceptor } = createInterceptor();
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    requestContext.response.send = vi.fn(async () => {
      throw new Error('late response commit failed');
    });
    const context = createContext(ProductController, 'refresh', requestContext);
    const handler: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };
    const cacheLayer: CallHandler = {
      handle: () => interceptor.intercept(context, handler),
    };
    const outerInterceptor: Interceptor = {
      async intercept(outerContext: InterceptorContext, next: CallHandler) {
        const value = await next.handle();
        await vi.advanceTimersByTimeAsync(5_000);
        await outerContext.requestContext.response.send(value);
        return value;
      },
    };

    // When
    const dispatch = outerInterceptor.intercept(context, cacheLayer);

    // Then
    await expect(dispatch).rejects.toThrow('late response commit failed');
    await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
  });

  it('cancels deferred eviction when request shutdown aborts before response commit', async () => {
    // Given
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cache, interceptor } = createInterceptor();
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    const shutdown = new AbortController();
    requestContext.request.signal = shutdown.signal;
    const context = createContext(ProductController, 'refresh', requestContext);
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };
    const value = await interceptor.intercept(context, next);

    // When
    shutdown.abort(new Error('application shutdown'));
    await requestContext.response.send(value);

    // Then
    await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
  });

  it('cancels deferred eviction when an adapter abort probe changes during response commit', async () => {
    // Given
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cache, interceptor } = createInterceptor();
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    let aborted = false;
    requestContext.request.isAborted = () => aborted;
    let resolveSend: () => void = () => {};
    requestContext.response.send = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = () => {
            requestContext.response.committed = true;
            resolve();
          };
        }),
    );
    const context = createContext(ProductController, 'refresh', requestContext);
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };
    const value = await interceptor.intercept(context, next);
    const send = requestContext.response.send(value);

    // When
    aborted = true;
    resolveSend();
    await send;

    // Then
    await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
  });

  it.each([
    {
      name: 'AbortSignal',
      reportAbort(requestContext: RequestContext) {
        const abortController = new AbortController();
        abortController.abort();
        requestContext.request.signal = abortController.signal;
      },
    },
    {
      name: 'adapter abort probe',
      reportAbort(requestContext: RequestContext) {
        requestContext.request.isAborted = () => true;
      },
    },
  ])('preserves cached reads when a pre-committed response reports abort through $name', async ({ reportAbort }) => {
    // Given
    class ProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    const { cache, interceptor } = createInterceptor();
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    const context = createContext(ProductController, 'refresh', requestContext);
    const next: CallHandler = {
      handle: vi.fn(async () => {
        requestContext.response.committed = true;
        reportAbort(requestContext);
        return { refreshed: true };
      }),
    };

    // When
    await interceptor.intercept(context, next);

    // Then
    await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
  });
});
