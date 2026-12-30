import { Container } from '@fluojs/di';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestContext } from '../types.js';

import {
  assertRequestContext,
  createContextKey,
  createRequestContext,
  getContextValue,
  getCurrentRequestContext,
  runWithRequestContext,
  setContextValue,
} from './request-context.js';
import {
  resolveAsyncLocalStorageConstructor,
  resolveImmediateAsyncLocalStorageConstructor,
} from './request-context-node-store.js';
import { createStackRequestContextStore } from './request-context-stack-store.js';
import type { RequestContextStore } from './request-context-store.js';

afterEach(() => {
  Reflect.deleteProperty(globalThis, Symbol.for('fluo.http.shared-state'));
  vi.resetModules();
});

class MockAsyncLocalStorage implements RequestContextStore {
  readonly #store = createStackRequestContextStore();

  getStore(): RequestContext | undefined {
    return this.#store.getStore();
  }

  run<T>(context: RequestContext, callback: () => T): T {
    return this.#store.run(context, callback);
  }
}

function createMockContext(): RequestContext {
  const root = new Container();

  return {
    container: root.createRequestScope(),
    metadata: {},
    request: {
      body: undefined,
      cookies: {},
      headers: {},
      method: 'GET',
      params: {},
      path: '/health',
      query: {},
      raw: {},
      url: '/health',
    },
    requestId: 'req_123',
    response: {
      committed: false,
      headers: {},
      redirect() {},
      send() {},
      setHeader(name, value) {
        this.headers[name] = value;
      },
      setStatus(code) {
        this.statusCode = code;
      },
      statusCode: 200,
    },
  };
}

describe('request context store', () => {
  it('keeps context available across awaited async work', async () => {
    const context = createRequestContext(createMockContext());

    const result = await runWithRequestContext(context, async () => {
      await Promise.resolve();

      return assertRequestContext().requestId;
    });

    expect(result).toBe('req_123');
  });

  it('returns undefined outside request scope', () => {
    expect(getCurrentRequestContext()).toBeUndefined();
  });

  it('isolates overlapping async request context work when host async storage is available', async () => {
    const contextA = createRequestContext({
      ...createMockContext(),
      requestId: 'req_a',
    });
    const contextB = createRequestContext({
      ...createMockContext(),
      requestId: 'req_b',
    });
    const releaseA = createDeferred<void>();
    const releaseB = createDeferred<void>();

    const requestA = runWithRequestContext(contextA, async () => {
      await releaseA.promise;
      return assertRequestContext().requestId;
    });
    const requestB = runWithRequestContext(contextB, async () => {
      releaseA.resolve();
      await releaseB.promise;
      return assertRequestContext().requestId;
    });

    await Promise.resolve();
    releaseB.resolve();

    await expect(requestA).resolves.toBe('req_a');
    await expect(requestB).resolves.toBe('req_b');
  });

  it('resolves Node AsyncLocalStorage dynamically when getBuiltinModule is unavailable', async () => {
    const AsyncLocalStorage = await resolveAsyncLocalStorageConstructor(
      {
        process: {
          versions: {
            node: '20.0.0',
          },
        },
      },
      async () => ({ AsyncLocalStorage: MockAsyncLocalStorage }),
    );

    expect(AsyncLocalStorage).toBe(MockAsyncLocalStorage);
  });

  it('guards throwing getBuiltinModule probes and falls back to the dynamic Node loader', async () => {
    const AsyncLocalStorage = await resolveAsyncLocalStorageConstructor(
      {
        process: {
          getBuiltinModule() {
            throw new Error('async_hooks probe failed');
          },
          versions: {
            node: '20.0.0',
          },
        },
      },
      async () => ({ AsyncLocalStorage: MockAsyncLocalStorage }),
    );

    expect(AsyncLocalStorage).toBe(MockAsyncLocalStorage);
  });

  it('returns undefined from the immediate probe when getBuiltinModule throws', () => {
    const AsyncLocalStorage = resolveImmediateAsyncLocalStorageConstructor({
      process: {
        getBuiltinModule() {
          throw new Error('async_hooks probe failed');
        },
      },
    });

    expect(AsyncLocalStorage).toBeUndefined();
  });

  it('preserves context across awaited work on the first public helper call when getBuiltinModule is unavailable', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestIdResult = requestContext.runWithRequestContext(context, async () => {
        await Promise.resolve();

        return requestContext.assertRequestContext().requestId;
      });

      expect(requestIdResult).toBeInstanceOf(Promise);

      const requestId = await requestIdResult;

      expect(requestId).toBe('req_123');
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('limits promise-returning non-async callbacks to synchronous context when getBuiltinModule is unavailable', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestId = await requestContext.runWithRequestContext(context, () =>
        Promise.resolve().then(() => requestContext.getCurrentRequestContext()?.requestId),
      );

      expect(requestId).toBeUndefined();
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('limits async IIFEs returned by non-async callbacks to synchronous context during lazy resolution', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestId = await requestContext.runWithRequestContext(context, () =>
        (async () => {
          await Promise.resolve();

          return requestContext.getCurrentRequestContext()?.requestId;
        })(),
      );

      expect(requestId).toBeUndefined();
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('returns a synchronous value on the first public helper call when dynamic storage resolution is pending', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestId = requestContext.runWithRequestContext(
        context,
        () => requestContext.assertRequestContext().requestId,
      );

      expect(requestId).toBe('req_123');
      expect(requestId).not.toBeInstanceOf(Promise);
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('throws synchronously on the first public helper call when callback throws', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      expect(() =>
        requestContext.runWithRequestContext(context, () => {
          throw new Error('sync failure');
        }),
      ).toThrow('sync failure');
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('preserves context across awaited work on the first public helper call when getBuiltinModule throws', async () => {
    vi.resetModules();

    const getBuiltinModule = vi.spyOn(process, 'getBuiltinModule').mockImplementation(() => {
      throw new Error('async_hooks probe failed');
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestId = await requestContext.runWithRequestContext(context, async () => {
        await Promise.resolve();

        return requestContext.assertRequestContext().requestId;
      });

      expect(requestId).toBe('req_123');
    } finally {
      getBuiltinModule.mockRestore();
      vi.resetModules();
    }
  });

  it('limits promise-returning non-async callbacks to synchronous context when getBuiltinModule throws', async () => {
    vi.resetModules();

    const getBuiltinModule = vi.spyOn(process, 'getBuiltinModule').mockImplementation(() => {
      throw new Error('async_hooks probe failed');
    });

    try {
      const requestContext = await import('./request-context.js');
      const context = requestContext.createRequestContext(createMockContext());

      const requestId = await requestContext.runWithRequestContext(context, () =>
        Promise.resolve().then(() => requestContext.getCurrentRequestContext()?.requestId),
      );

      expect(requestId).toBeUndefined();
    } finally {
      getBuiltinModule.mockRestore();
      vi.resetModules();
    }
  });

  it('does not expose overlapping promise-returning callback contexts while dynamic storage resolves', async () => {
    vi.resetModules();
    const getBuiltinModuleDescriptor = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

    Object.defineProperty(process, 'getBuiltinModule', {
      configurable: true,
      value: undefined,
    });

    try {
      const requestContext = await import('./request-context.js');
      const contextA = requestContext.createRequestContext({
        ...createMockContext(),
        requestId: 'req_a',
      });
      const contextB = requestContext.createRequestContext({
        ...createMockContext(),
        requestId: 'req_b',
      });
      const releaseA = createDeferred<void>();
      const releaseB = createDeferred<void>();

      const requestA = requestContext.runWithRequestContext(contextA, () =>
        releaseA.promise.then(() => requestContext.getCurrentRequestContext()?.requestId),
      );
      const requestB = requestContext.runWithRequestContext(contextB, () => {
        releaseA.resolve();

        return releaseB.promise.then(() => requestContext.getCurrentRequestContext()?.requestId);
      });

      await Promise.resolve();
      releaseB.resolve();

      await expect(requestA).resolves.toBeUndefined();
      await expect(requestB).resolves.toBeUndefined();
    } finally {
      if (getBuiltinModuleDescriptor) {
        Object.defineProperty(process, 'getBuiltinModule', getBuiltinModuleDescriptor);
      }
      vi.resetModules();
    }
  });

  it('does not probe async hooks while importing the HTTP root barrel', async () => {
    const getBuiltinModule = vi.spyOn(process, 'getBuiltinModule').mockImplementation(() => {
      throw new Error('async_hooks should not be probed during import');
    });

    try {
      await import('../index.js');
      expect(getBuiltinModule).not.toHaveBeenCalled();
    } finally {
      getBuiltinModule.mockRestore();
    }
  });

  it('does not load Node async hooks for non-Node hosts without async storage', async () => {
    const AsyncLocalStorage = await resolveAsyncLocalStorageConstructor({}, async () => {
      throw new Error('node async_hooks should not be loaded outside Node hosts');
    });

    expect(AsyncLocalStorage).toBeUndefined();
  });

  it('does not leak another request context during overlapping async fallback work', async () => {
    const store = createStackRequestContextStore();
    const contextA = createRequestContext({
      ...createMockContext(),
      requestId: 'req_a',
    });
    const contextB = createRequestContext({
      ...createMockContext(),
      requestId: 'req_b',
    });
    const releaseA = createDeferred<void>();
    const releaseB = createDeferred<void>();

    const requestA = store.run(contextA, async () => {
      expect(store.getStore()?.requestId).toBe('req_a');

      await releaseA.promise;

      return store.getStore()?.requestId;
    });
    const requestB = store.run(contextB, async () => {
      expect(store.getStore()?.requestId).toBe('req_b');
      releaseA.resolve();

      await releaseB.promise;

      return store.getStore()?.requestId;
    });

    await Promise.resolve();
    releaseB.resolve();

    await expect(requestA).resolves.toBeUndefined();
    await expect(requestB).resolves.toBeUndefined();
    expect(store.getStore()).toBeUndefined();
  });

  it('limits fallback request context to the synchronous frame before awaited work resumes', async () => {
    const store = createStackRequestContextStore();
    const context = createRequestContext(createMockContext());

    const requestId = await store.run(context, async () => {
      expect(store.getStore()?.requestId).toBe('req_123');

      await Promise.resolve();

      return store.getStore()?.requestId;
    });

    expect(requestId).toBeUndefined();
    expect(store.getStore()).toBeUndefined();
  });

  it('exposes a request-scoped container inside ALS context', async () => {
    let created = 0;

    class RequestStore {
      readonly id = ++created;
    }

    const root = new Container().register({
      provide: RequestStore,
      scope: 'request',
      useClass: RequestStore,
    });

    const contextA = createRequestContext({
      ...createMockContext(),
      container: root.createRequestScope(),
    });
    const contextB = createRequestContext({
      ...createMockContext(),
      container: root.createRequestScope(),
    });

    const requestA = await runWithRequestContext(contextA, async () => {
      const ctx = assertRequestContext();
      const first = await ctx.container.resolve(RequestStore);
      const second = await ctx.container.resolve(RequestStore);

      expect(first).toBe(second);

      return first;
    });

    const requestB = await runWithRequestContext(contextB, async () => {
      const ctx = assertRequestContext();

      return ctx.container.resolve(RequestStore);
    });

    expect(requestA).not.toBe(requestB);
  });

  describe('typed context keys', () => {
    it('stores and retrieves typed values via ContextKey', async () => {
      const TENANT_KEY = createContextKey<string>('tenantId');
      const TRACE_KEY = createContextKey<string>('traceId');
      const context = createRequestContext(createMockContext());

      setContextValue(context, TENANT_KEY, 'acme');
      setContextValue(context, TRACE_KEY, 'trace-123');

      expect(getContextValue(context, TENANT_KEY)).toBe('acme');
      expect(getContextValue(context, TRACE_KEY)).toBe('trace-123');
    });

    it('returns undefined for unset context keys', () => {
      const KEY = createContextKey<number>('counter');
      const context = createRequestContext(createMockContext());

      expect(getContextValue(context, KEY)).toBeUndefined();
    });

    it('isolates context keys between requests via ALS', async () => {
      const LOCALE_KEY = createContextKey<string>('locale');
      const contextA = createRequestContext(createMockContext());
      const contextB = createRequestContext(createMockContext());

      setContextValue(contextA, LOCALE_KEY, 'en-US');
      setContextValue(contextB, LOCALE_KEY, 'ko-KR');

      const resultA = await runWithRequestContext(contextA, async () => {
        const ctx = assertRequestContext();
        return getContextValue(ctx, LOCALE_KEY);
      });

      const resultB = await runWithRequestContext(contextB, async () => {
        const ctx = assertRequestContext();
        return getContextValue(ctx, LOCALE_KEY);
      });

      expect(resultA).toBe('en-US');
      expect(resultB).toBe('ko-KR');
    });
  });
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
}
