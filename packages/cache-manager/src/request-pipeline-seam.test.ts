import { readFileSync } from 'node:fs';

import type { CallHandler, InterceptorContext, RequestContext } from '@fluojs/http';
import { describe, expect, it, vi } from 'vitest';

import { CacheEvict, CacheKey, CacheTTL, cacheRouteMetadataKey, getCacheTtlMetadata } from './decorators.js';
import { CacheInterceptor } from './interceptor.js';
import { CacheService } from './service.js';
import { MemoryStore } from './stores/memory-store.js';
import type { CacheObserver, NormalizedCacheModuleOptions } from './types.js';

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
        throw new Error('resolve() should not be called in cache request-pipeline seam tests.');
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

function createInterceptor(observer?: CacheObserver): {
  readonly cache: CacheService;
  readonly interceptor: CacheInterceptor;
} {
  const options = { ...cacheOptions, observer };
  const cache = new CacheService(new MemoryStore(), options);

  return {
    cache,
    interceptor: new CacheInterceptor(cache, options),
  };
}

describe('@fluojs/cache-manager request-pipeline metadata seam', () => {
  it('reads decorator and interceptor metadata helpers from @fluojs/core/request-pipeline', () => {
    // Given
    const decoratorsSource = readFileSync(new URL('./decorators.ts', import.meta.url), 'utf8');
    const interceptorSource = readFileSync(new URL('./interceptor.ts', import.meta.url), 'utf8');

    // Then
    expect(decoratorsSource).toContain("from '@fluojs/core/request-pipeline'");
    expect(decoratorsSource).toContain('ensureRequestPipelineMetadataSymbol');
    expect(decoratorsSource).not.toContain("from '@fluojs/core/internal'");
    expect(interceptorSource).toContain("from '@fluojs/core/request-pipeline'");
    expect(interceptorSource).toContain('getRequestPipelineMetadataBag');
    expect(interceptorSource).not.toContain("from '@fluojs/core/internal'");
  });

  it('initializes the standard metadata symbol so cache decorators can write route records', () => {
    // Given
    class ProductController {
      @CacheTTL(45)
      list() {}
    }

    // When
    const bag = (ProductController as unknown as Record<symbol, Record<PropertyKey, unknown> | undefined>)[
      (Symbol as typeof Symbol & { metadata?: symbol }).metadata ?? Symbol.for('fluo.symbol.metadata')
    ];
    const routeMap = bag?.[cacheRouteMetadataKey] as Map<string | symbol, Record<PropertyKey, unknown>> | undefined;

    // Then
    expect(routeMap?.get('list')).toBeDefined();
    expect(getCacheTtlMetadata(routeMap?.get('list') ?? {})).toBe(45);
  });

  it('caches GET responses using @CacheKey metadata inherited from a base controller', async () => {
    // Given
    class BaseProductController {
      @CacheKey('inherited:/products')
      list() {}
    }

    class ProductController extends BaseProductController {}

    const { cache, interceptor } = createInterceptor();
    const context = createContext(ProductController, 'list', createRequestContext('GET', '/products'));
    const next: CallHandler = {
      handle: vi.fn(async () => ({ source: 'handler' })),
    };

    // When
    await interceptor.intercept(context, next);
    await expect(interceptor.intercept(context, next)).resolves.toEqual({ source: 'handler' });

    // Then
    await expect(cache.get('inherited:/products')).resolves.toEqual({ source: 'handler' });
    await expect(cache.get('/products')).resolves.toBeUndefined();
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('evicts cache entries using @CacheEvict metadata inherited from a base controller', async () => {
    // Given
    class BaseProductController {
      @CacheEvict('/products')
      refresh() {}
    }

    class ProductController extends BaseProductController {}

    let markEviction!: () => void;
    const eviction = new Promise<void>((resolve) => {
      markEviction = resolve;
    });
    const { cache, interceptor } = createInterceptor({
      onCacheOperation(event) {
        if (event.operation === 'del' && event.outcome === 'success') {
          markEviction();
        }
      },
    });
    await cache.set('/products', { version: 'previous' }, 120);
    const requestContext = createRequestContext('POST', '/products/refresh');
    const abort = new AbortController();
    requestContext.request.signal = abort.signal;
    const context = createContext(ProductController, 'refresh', requestContext);
    const next: CallHandler = {
      handle: vi.fn(async () => ({ refreshed: true })),
    };

    // When
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await interceptor.intercept(context, next);
      await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
      // This is the controlled FrameworkResponse seam, not a native adapter writer.
      await requestContext.response.send(value);
      await Promise.race([
        eviction,
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('Timed out waiting for inherited eviction.')), 1_000);
        }),
      ]);
    } finally {
      abort.abort();
      clearTimeout(timeout);
    }

    // Then
    await expect(cache.get('/products')).resolves.toBeUndefined();
  });
});
