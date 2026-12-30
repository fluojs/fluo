import { Inject } from '@fluojs/core';
import { getModuleMetadata } from '@fluojs/core/internal';
import {
  Controller,
  type FrameworkRequest,
  type FrameworkResponse,
  Get,
  getCurrentRequestContext,
  Post,
  UseInterceptors,
} from '@fluojs/http';
import { getRedisClientToken, REDIS_CLIENT } from '@fluojs/redis';
import { FluoFactory, defineModule } from '@fluojs/runtime';
import { describe, expect, it, vi } from 'vitest';

import { CacheEvict } from './decorators.js';
import { CacheInterceptor } from './interceptor.js';
import { CacheModule } from './module.js';
import { CacheService } from './service.js';
import { CACHE_OPTIONS } from './tokens.js';
import type { CacheStore, RedisCompatibleClient } from './types.js';

class MockRedisClient implements RedisCompatibleClient {
  readonly storage = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.storage.get(key) ?? null;
  }

  async set(key: string, value: string, ..._args: Array<string | number>): Promise<'OK'> {
    this.storage.set(key, value);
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
    const pattern = String(args[matchIndex + 1] ?? '*');
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : pattern;

    return ['0', Array.from(this.storage.keys()).filter((key) => key.startsWith(prefix))];
  }
}

function createResponse(): FrameworkResponse & { body?: unknown } {
  return {
    committed: false,
    headers: {},
    redirect(status: number, location: string) {
      this.setStatus(status);
      this.setHeader('Location', location);
      this.committed = true;
    },
    send(body: unknown) {
      this.body = body;
      this.committed = true;
    },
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

function createRequest(path: string, method = 'GET', url = path): FrameworkRequest {
  return {
    body: undefined,
    cookies: {},
    headers: {},
    method,
    params: {},
    path,
    query: {},
    raw: {},
    url,
  };
}

describe('CacheModule.forRoot', () => {
  it('defaults to non-global module registration unless global is set', () => {
    const localModule = CacheModule.forRoot({ store: 'memory' });
    const globalModule = CacheModule.forRoot({ global: true, store: 'memory' });

    expect(getModuleMetadata(localModule)?.global).toBe(false);
    expect(getModuleMetadata(globalModule)?.global).toBe(true);
  });

  it('uses a bounded TTL by default on the built-in memory store path', () => {
    const providers = getModuleMetadata(CacheModule.forRoot())?.providers ?? [];
    const optionsProvider = providers.find(
      (provider: unknown): provider is { provide: typeof CACHE_OPTIONS; useValue: { store: string; ttl: number } } =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        provider.provide === CACHE_OPTIONS,
    );

    expect(optionsProvider).toMatchObject({
      useValue: expect.objectContaining({
        store: 'memory',
        ttl: 300,
      }),
    });
  });

  it('supports module-first cache composition inside custom defineModule registrations', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    class ManualCacheModule {}
    defineModule(ManualCacheModule, {
      exports: [CacheService, CacheInterceptor],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    class AppModule {}
    defineModule(AppModule, {
      imports: [ManualCacheModule],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/manual', { ok: true }, 30);
      await expect(consumer.cache.get('/manual')).resolves.toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('supports memory store without redis module/client installed', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'memory' })],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/health', { ok: true });
      await expect(consumer.cache.get('/health')).resolves.toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('runs custom store teardown when the application closes', async () => {
    class ResourceStore implements CacheStore {
      readonly close = vi.fn(async () => undefined);
      private readonly entries = new Map<string, unknown>();

      async get<T>(key: string): Promise<T | undefined> {
        return this.entries.get(key) as T | undefined;
      }

      async set<T>(key: string, value: T): Promise<void> {
        this.entries.set(key, value);
      }

      async del(key: string): Promise<void> {
        this.entries.delete(key);
      }

      async reset(): Promise<void> {
        this.entries.clear();
      }
    }

    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    const store = new ResourceStore();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store })],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/resource', { ok: true });
    } finally {
      await app.close();
    }

    expect(store.close).toHaveBeenCalledTimes(1);
  });

  it('routes custom stores through CacheService and CacheInterceptor operations', async () => {
    type StoreOperation =
      | { key: string; ttlSeconds?: number; type: 'set' }
      | { key: string; type: 'get' | 'del' }
      | { type: 'reset' };

    class OperationStore implements CacheStore {
      readonly operations: StoreOperation[] = [];
      private readonly entries = new Map<string, unknown>();

      clearOperations(): void {
        this.operations.length = 0;
      }

      async get<T>(key: string): Promise<T | undefined> {
        this.operations.push({ key, type: 'get' });
        return this.entries.get(key) as T | undefined;
      }

      async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
        this.operations.push({ key, ttlSeconds, type: 'set' });
        this.entries.set(key, value);
      }

      async del(key: string): Promise<void> {
        this.operations.push({ key, type: 'del' });
        this.entries.delete(key);
      }

      async reset(): Promise<void> {
        this.operations.push({ type: 'reset' });
        this.entries.clear();
      }
    }

    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    const listHandler = vi.fn(() => ({ count: 1 }));

    @Controller('/custom-store')
    class ProductController {
      @Get('/')
      @UseInterceptors(CacheInterceptor)
      list() {
        return listHandler();
      }

      @Post('/refresh')
      @UseInterceptors(CacheInterceptor)
      @CacheEvict('/custom-store')
      refresh() {
        return { refreshed: true };
      }
    }

    const store = new OperationStore();

    class AppModule {}
    defineModule(AppModule, {
      controllers: [ProductController],
      imports: [CacheModule.forRoot({ store, ttl: 120 })],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule);

    try {
      const consumer = await app.container.resolve(Consumer);

      await consumer.cache.set('/manual', { ok: true }, 45);
      await expect(consumer.cache.get('/manual')).resolves.toEqual({ ok: true });
      await consumer.cache.reset();

      expect(store.operations).toEqual([
        { key: '/manual', ttlSeconds: 45, type: 'set' },
        { key: '/manual', type: 'get' },
        { type: 'reset' },
      ]);

      store.clearOperations();

      const firstGetResponse = createResponse();
      await app.dispatch(createRequest('/custom-store', 'GET'), firstGetResponse);

      const secondGetResponse = createResponse();
      await app.dispatch(createRequest('/custom-store', 'GET'), secondGetResponse);

      expect(firstGetResponse.body).toEqual({ count: 1 });
      expect(secondGetResponse.body).toEqual(firstGetResponse.body);
      expect(listHandler).toHaveBeenCalledTimes(1);

      const refreshResponse = createResponse();
      await app.dispatch(createRequest('/custom-store/refresh', 'POST'), refreshResponse);

      expect(refreshResponse.body).toEqual({ refreshed: true });
      expect(store.operations).toEqual([
        { key: '/custom-store', type: 'get' },
        { key: '/custom-store', ttlSeconds: 120, type: 'set' },
        { key: '/custom-store', type: 'get' },
        { key: '/custom-store', type: 'del' },
      ]);
    } finally {
      await app.close();
    }
  });

  it('fails fast at bootstrap when redis store is selected but redis client is unavailable', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'redis' })],
    });

    await expect(FluoFactory.create(AppModule)).rejects.toThrow(
      '@fluojs/cache-manager redis store requires a Redis client at bootstrap.',
    );
  });

  it('supports redis store when a raw redis-style client is provided', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'redis' })],
      providers: [Consumer],
    });

    const redisClient = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redisClient }],
    });
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/users', { count: 3 }, 30);
      await expect(consumer.cache.get('/users')).resolves.toEqual({ count: 3 });
    } finally {
      await app.close();
    }
  });

  it('passes keyPrefix through to the redis store namespace', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ keyPrefix: 'tenant-a:cache:', store: 'redis' })],
      providers: [Consumer],
    });

    const redisClient = new MockRedisClient();
    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: REDIS_CLIENT, useValue: redisClient }],
    });
    try {
      const consumer = await app.container.resolve(Consumer);
      redisClient.storage.set('tenant-b:cache:/users', JSON.stringify({ value: { count: 9 } }));
      await consumer.cache.set('/users', { count: 3 }, 30);
      expect(JSON.parse(redisClient.storage.get('tenant-a:cache:/users') ?? 'null')).toMatchObject({
        value: { count: 3 },
      });
      await consumer.cache.reset();
      expect(redisClient.storage.has('tenant-a:cache:/users')).toBe(false);
      expect(redisClient.storage.has('tenant-b:cache:/users')).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('uses a named redis client when redis.clientName is configured', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    const namedRedisToken = getRedisClientToken('cache');
    const redisClient = new MockRedisClient();

    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'redis', redis: { clientName: 'cache' } })],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: namedRedisToken, useValue: redisClient }],
    });
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/named', { count: 7 }, 30);
      await expect(consumer.cache.get('/named')).resolves.toEqual({ count: 7 });
      expect(JSON.parse(redisClient.storage.get('fluo:cache:/named') ?? 'null')).toMatchObject({
        value: { count: 7 },
      });
    } finally {
      await app.close();
    }
  });

  it('prefers an explicit redis client over redis.clientName', async () => {
    @Inject(CacheService)
    class Consumer {
      constructor(readonly cache: CacheService) {}
    }

    const namedRedisToken = getRedisClientToken('cache');
    const explicitClient = new MockRedisClient();
    const namedClient = new MockRedisClient();

    class AppModule {}
    defineModule(AppModule, {
      imports: [
        CacheModule.forRoot({
          store: 'redis',
          redis: {
            client: explicitClient,
            clientName: 'cache',
          },
        }),
      ],
      providers: [Consumer],
    });

    const app = await FluoFactory.create(AppModule, {
      providers: [{ provide: namedRedisToken, useValue: namedClient }],
    });
    try {
      const consumer = await app.container.resolve(Consumer);
      await consumer.cache.set('/override', { count: 11 }, 30);
      expect(JSON.parse(explicitClient.storage.get('fluo:cache:/override') ?? 'null')).toMatchObject({
        value: { count: 11 },
      });
      expect(namedClient.storage.has('fluo:cache:/override')).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('resolves CacheService via class-first public surface', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const byClass = await app.container.resolve(CacheService);
      expect(byClass).toBeInstanceOf(CacheService);
    } finally {
      await app.close();
    }
  });

  it('resolves CacheInterceptor via class-first public surface', async () => {
    class AppModule {}
    defineModule(AppModule, {
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const byClass = await app.container.resolve(CacheInterceptor);
      expect(byClass).toBeInstanceOf(CacheInterceptor);
    } finally {
      await app.close();
    }
  });

  it('caches GET responses with empty parsed query and evicts after successful POST', async () => {
    const listHandler = vi.fn(() => ({ count: Date.now() }));

    @Controller('/products')
    class ProductController {
      @Get('/')
      @UseInterceptors(CacheInterceptor)
      list() {
        return listHandler();
      }

      @Post('/refresh')
      @UseInterceptors(CacheInterceptor)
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
      const firstGetResponse = createResponse();
      await app.dispatch(createRequest('/products', 'GET', '/products?page=1'), firstGetResponse);
      const secondGetResponse = createResponse();
      await app.dispatch(createRequest('/products', 'GET', '/products?page=9'), secondGetResponse);
      expect(firstGetResponse.body).toEqual(secondGetResponse.body);
      expect(listHandler).toHaveBeenCalledTimes(1);
      const postResponse = createResponse();
      await app.dispatch(createRequest('/products/refresh', 'POST'), postResponse);
      expect(postResponse.statusCode).toBe(201);
      const thirdGetResponse = createResponse();
      await app.dispatch(createRequest('/products', 'GET', '/products?page=1'), thirdGetResponse);
      expect(listHandler).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('keeps path-param GET routes in separate cache entries across the real dispatch pipeline', async () => {
    let sequence = 0;
    const getUser = vi.fn((id: string) => ({ id, sequence: ++sequence }));

    @Controller('/users')
    class UserController {
      @Get('/:id')
      @UseInterceptors(CacheInterceptor)
      getById() {
        const id = getCurrentRequestContext()?.request.params.id;
        if (!id) {
          throw new Error('expected path param id');
        }

        return getUser(id);
      }
    }

    class AppModule {}
    defineModule(AppModule, {
      controllers: [UserController],
      imports: [CacheModule.forRoot({ store: 'memory' })],
    });

    const app = await FluoFactory.create(AppModule);
    try {
      const firstUserResponse = createResponse();
      await app.dispatch(createRequest('/users/1', 'GET'), firstUserResponse);
      const secondUserResponse = createResponse();
      await app.dispatch(createRequest('/users/2', 'GET'), secondUserResponse);
      const repeatFirstUserResponse = createResponse();
      await app.dispatch(createRequest('/users/1', 'GET'), repeatFirstUserResponse);
      const repeatSecondUserResponse = createResponse();
      await app.dispatch(createRequest('/users/2', 'GET'), repeatSecondUserResponse);
      expect(firstUserResponse.body).toEqual({ id: '1', sequence: 1 });
      expect(secondUserResponse.body).toEqual({ id: '2', sequence: 2 });
      expect(repeatFirstUserResponse.body).toEqual(firstUserResponse.body);
      expect(repeatSecondUserResponse.body).toEqual(secondUserResponse.body);
      expect(getUser).toHaveBeenCalledTimes(2);
      expect(getUser).toHaveBeenNthCalledWith(1, '1');
      expect(getUser).toHaveBeenNthCalledWith(2, '2');
    } finally {
      await app.close();
    }
  });
});
