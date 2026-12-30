import {
  Controller,
  type FrameworkRequest,
  type FrameworkResponse,
  Post,
  Redirect,
  UseInterceptors,
} from '@fluojs/http';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CacheEvict } from './decorators.js';
import { CacheInterceptor } from './interceptor.js';
import { CacheModule } from './module.js';
import { CacheService } from './service.js';
import type { CacheEvictDecoratorValue } from './types.js';

type SimpleJsonDispatchResponse = FrameworkResponse & {
  body?: unknown;
  sendSimpleJson(body: Record<string, unknown> | unknown[]): void;
};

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

function createRequest(path: string): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers: {},
    method: 'POST',
    params: {},
    path,
    query: {},
    raw: {},
    url: path,
  };
}

function createSimpleJsonResponse(): SimpleJsonDispatchResponse {
  return {
    committed: false,
    headers: {},
    redirect(status: number, location: string) {
      this.setStatus(status);
      this.setHeader('Location', location);
      this.committed = true;
    },
    send: vi.fn(function send(this: SimpleJsonDispatchResponse, body: unknown) {
      this.body = body;
      this.committed = true;
    }),
    sendSimpleJson: vi.fn(function sendSimpleJson(this: SimpleJsonDispatchResponse, body) {
      this.body = body;
      this.committed = true;
    }),
    setHeader(name: string, value: string | string[]) {
      this.headers[name] = value;
    },
    setStatus(code: number) {
      this.statusCode = code;
      this.statusSet = true;
    },
    statusCode: undefined,
    statusSet: false,
  };
}

describe('CacheInterceptor response dispatch regressions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    { name: 'literal', target: '' },
    { name: 'array', target: [''] },
    { name: 'synchronous resolver', target: () => '' },
    { name: 'asynchronous resolver', target: async () => '' },
    { name: 'synchronous array resolver', target: () => [''] },
    { name: 'asynchronous array resolver', target: async () => [''] },
  ] satisfies { name: string; target: CacheEvictDecoratorValue }[])(
    'evicts the empty $name key only after pending sendSimpleJson dispatch commits',
    async ({ target }) => {
      const evicted = createDeferredSignal();
      let deletions = 0;
      const writeStarted = createDeferredSignal();
      const commit = createDeferredSignal();
      @Controller('/products')
      @UseInterceptors(CacheInterceptor)
      class ProductController {
        @Post('/refresh')
        @CacheEvict(target)
        refresh() {
          return { refreshed: true };
        }
      }

      class AppModule {}
      defineModule(AppModule, {
        controllers: [ProductController],
        imports: [
          CacheModule.forRoot({
            store: 'memory',
            observer: {
              onCacheOperation(observation) {
                if (observation.operation === 'del' && observation.outcome === 'success') {
                  deletions += 1;
                  evicted.resolve();
                }
              },
            },
          }),
        ],
      });
      const app = await FluoFactory.create(AppModule);
      let dispatch: Promise<void> | undefined;
      let dispatchSettlement: Promise<PromiseSettledResult<void>[]> | undefined;

      try {
        const cache = await app.container.resolve(CacheService);
        await cache.set('', { version: 'previous' }, 120);
        const response = createSimpleJsonResponse();
        response.sendSimpleJson = vi.fn(async function sendSimpleJson(this: SimpleJsonDispatchResponse, body) {
          writeStarted.resolve();
          await commit.promise;
          this.body = body;
          this.committed = true;
        });

        dispatch = app.dispatch(createRequest('/products/refresh'), response);
        dispatchSettlement = Promise.allSettled([dispatch]);
        await awaitSignal(writeStarted.promise, 'sendSimpleJson writer to enter');
        expect(response.committed).toBe(false);
        await expect(cache.get('')).resolves.toEqual({ version: 'previous' });
        expect(deletions).toBe(0);
        commit.resolve();
        await dispatch;
        await awaitSignal(evicted.promise, 'successful cache deletion to complete');

        expect(response.sendSimpleJson).toHaveBeenCalledTimes(1);
        expect(response.send).not.toHaveBeenCalled();
        expect(response.committed).toBe(true);
        await expect(cache.get('')).resolves.toBeUndefined();
        expect(deletions).toBe(1);
      } finally {
        commit.resolve();
        try {
          await dispatchSettlement;
          await dispatch;
        } finally {
          await app.close();
        }
      }
    },
  );

  it('evicts after normal JSON dispatch commits through sendSimpleJson', async () => {
    // Given
    @Controller('/products')
    @UseInterceptors(CacheInterceptor)
    class ProductController {
      @Post('/refresh')
      @CacheEvict('/products')
      refresh() {
        return { refreshed: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const cache = await app.container.resolve(CacheService);
      await cache.set('/products', { version: 'previous' }, 120);
      const response = createSimpleJsonResponse();

      // When
      await app.dispatch(createRequest('/products/refresh'), response);

      // Then
      expect(response.sendSimpleJson).toHaveBeenCalledTimes(1);
      await expect(cache.get('/products')).resolves.toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('preserves cached reads when normal JSON dispatch fails through sendSimpleJson', async () => {
    // Given
    @Controller('/products')
    @UseInterceptors(CacheInterceptor)
    class ProductController {
      @Post('/refresh')
      @CacheEvict('/products')
      refresh() {
        return { refreshed: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const cache = await app.container.resolve(CacheService);
      await cache.set('/products', { version: 'previous' }, 120);
      const response = createSimpleJsonResponse();
      response.sendSimpleJson = vi.fn(async () => {
        throw new Error('simple JSON commit failed');
      });

      // When
      await app.dispatch(createRequest('/products/refresh'), response);

      // Then
      expect(response.sendSimpleJson).toHaveBeenCalledTimes(1);
      expect(response.statusCode).toBe(500);
      await expect(cache.get('/products')).resolves.toEqual({ version: 'previous' });
    } finally {
      await app.close();
    }
  });

  it('evicts through the bounded fallback after a no-send response commit is confirmed', async () => {
    // Given
    vi.useFakeTimers();
    @Controller('/products')
    @UseInterceptors(CacheInterceptor)
    class ProductController {
      @Post('/refresh')
      @Redirect('/products', 303)
      @CacheEvict('/products')
      refresh() {
        return { refreshed: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const cache = await app.container.resolve(CacheService);
      await cache.set('/products', { version: 'previous' }, 120);
      const response = createSimpleJsonResponse();
      await app.dispatch(createRequest('/products/refresh'), response);

      // When
      await vi.advanceTimersByTimeAsync(5_000);

      // Then
      await expect(cache.get('/products')).resolves.toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('keeps deferred eviction portable when setTimeout returns a Web or Deno numeric handle', async () => {
    // Given
    @Controller('/products')
    @UseInterceptors(CacheInterceptor)
    class ProductController {
      @Post('/refresh')
      @CacheEvict('/products')
      refresh() {
        return { refreshed: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const cache = await app.container.resolve(CacheService);
      await cache.set('/products', { version: 'previous' }, 120);
      const response = createSimpleJsonResponse();
      vi.stubGlobal(
        'setTimeout',
        vi.fn(() => 1),
      );

      // When
      await app.dispatch(createRequest('/products/refresh'), response);

      // Then
      expect(response.body).toEqual({ refreshed: true });
      await expect(cache.get('/products')).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      await app.close();
    }
  });

  it('unreferences deferred eviction timers when the runtime exposes a Node timer handle', async () => {
    // Given
    @Controller('/products')
    @UseInterceptors(CacheInterceptor)
    class ProductController {
      @Post('/refresh')
      @CacheEvict('/products')
      refresh() {
        return { refreshed: true };
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const unref = vi.fn();
      const response = createSimpleJsonResponse();
      vi.stubGlobal(
        'setTimeout',
        vi.fn(() => ({ unref })),
      );

      // When
      await app.dispatch(createRequest('/products/refresh'), response);

      // Then
      expect(unref).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      await app.close();
    }
  });
});
