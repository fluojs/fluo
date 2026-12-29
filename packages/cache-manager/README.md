# @fluojs/cache-manager

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>
<!-- fluo:cache-http-key-strategy: default=route+query;route=query-insensitive-opt-in;full=removed -->

General-purpose cache manager for fluo with pluggable memory, Redis, and custom store adapters. Provides both decorator-driven HTTP response caching and a standalone cache API for application-level caching.

<a id="when-to-use"></a>

## Overview

- When you want to cache expensive database queries or external API responses.
- When you need to improve HTTP performance by caching GET responses.
- When you need to share cache state across multiple instances (using Redis).
- When you need a simple "remember" pattern (fetch if missing, then cache).

## Installation

```bash
npm install @fluojs/cache-manager
```

`@fluojs/cache-manager` retains Node.js `>=24.0.0 <27` support but omits `engines.node` so the shared memory/custom-store root does not impose a Node installation gate. Redis mode retains the selected client's runtime requirements. This metadata change does not certify every store on Workers or broaden the supported Node versions.

The root `@fluojs/cache-manager` import stays safe for memory-only installs. You only need a Redis client when you explicitly select the Redis-backed store path.

For Redis-backed caching with a lifecycle-managed `@fluojs/redis` client:

```bash
npm install @fluojs/cache-manager @fluojs/redis ioredis
```

You can instead pass an application-owned compatible client through `redis.client`. That path does not require `@fluojs/redis`; install whichever client package provides the required `get`, `set`, `del`, and tuple-returning `scan` operations, and close that client from the application lifecycle.

## Quick Start

This controller/module fragment extends an existing HTTP app. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for the entrypoint that starts `AppModule` and decorator configuration. The application-level example assumes a consumer-implemented `fetchUserProfile` lookup function.

### HTTP Response Caching

Register the `CacheModule` and use the `CacheInterceptor` on your controllers.

The built-in memory path is intentionally bounded by default: when you omit `ttl`, fluo applies a 300-second default TTL and keeps at most 1,000 live memory-store entries before evicting the oldest keys.

The `store` option accepts `'memory'`, `'redis'`, or a custom `CacheStore` object. Omitting `store` or setting it to `undefined` keeps the memory default. `CacheModule.forRoot(...)` validates the store synchronously during registration: unsupported strings such as `'mongo'` throw a configuration error naming the built-in choices instead of silently falling back to memory.

```typescript
import { Module } from '@fluojs/core';
import { Controller, Get, UseInterceptors } from '@fluojs/http';
import { CacheModule, CacheInterceptor, CacheTTL } from '@fluojs/cache-manager';

@Controller('/products')
class ProductController {
  @Get('/')
  @UseInterceptors(CacheInterceptor)
  @CacheTTL(60) // Cache for 60 seconds
  list() {
    return [{ id: 1, name: 'Product A' }];
  }
}

@Module({
  imports: [CacheModule.forRoot({ store: 'memory' })],
  controllers: [ProductController],
})
class AppModule {}
```

### Application-Level Caching

Inject `CacheService` to manage cache programmatically.

```typescript
import { Inject } from '@fluojs/core';
import { CacheService } from '@fluojs/cache-manager';

@Inject(CacheService)
class UserService {
  constructor(private readonly cache: CacheService) {}

  async getProfile(userId: string) {
    return this.cache.remember(`user:${userId}`, async () => {
      // This runs only if the key is missing from cache
      return fetchUserProfile(userId);
    }, 300); // 5 minutes
  }
}
```

## Core APIs

`CacheModule.forRoot` · `CacheInterceptor` · `CacheTTL` · `CacheService.remember` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

HTTP cache keys include the query by default. Use the route-only strategy only if query parameters cannot change the response.

## Compatible service copies

Cache interception recognizes a compatible manual `SseResponse` from another same-realm `@fluojs/http` copy through its complete versioned owner capability. It never caches or replays that response, and dispatcher completion remains owned by the originating HTTP copy.

`CacheService` and `CacheInterceptor` support compatible-copy class injection; cache store and option tokens remain isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="redis-storage"></a>[Redis Storage](./docs/guides/redis-storage.md)
- <a id="atomic-updates"></a>[Atomic Updates](./docs/guides/atomic-operations.md)
- <a id="ttl-jitter"></a>[TTL Jitter](./docs/guides/expiration.md)
- <a id="remember-store-error-policy"></a>[remember Store Error Policy](./docs/guides/store-errors.md)
- <a id="query-sensitive-caching"></a>[Query-Sensitive Caching](./docs/guides/http-caching.md)
- <a id="observing-cache-operations"></a>[Observing Cache Operations](./docs/guides/observability.md)
- <a id="async-configuration"></a><a id="manual-module-composition"></a>[Async Configuration](./docs/guides/registration.md)
- <a id="nestjs-cache-migration"></a>[NestJS Cache Migration](./docs/guides/nestjs-migration.md)
- <a id="public-api-overview"></a><a id="modules"></a><a id="public-types"></a><a id="services"></a><a id="decorators"></a><a id="interceptors"></a><a id="stores-and-status-helpers"></a>[Public API](./docs/reference/api.md)
- <a id="cache-ownership-and-reset-scope"></a><a id="memory-store-operational-limits"></a><a id="deferred-eviction-timing"></a>[Cache Ownership and Reset Scope · Memory Store Operational Limits](./docs/concepts/ownership.md)
- [Atomic updates: store contract](./docs/atomic-updates.md)

[NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.md)

## Related Packages

- `@fluojs/redis`: Optional lifecycle-managed Redis client integration. It is not required when `redis.client` supplies an application-owned `RedisCompatibleClient` directly.
- `@fluojs/http`: Required for HTTP interceptors and decorators.

<a id="example-sources"></a>

## Examples

- `packages/cache-manager/src/module.test.ts`: Module configuration and provider tests.
- `packages/cache-manager/src/interceptor.test.ts`: HTTP caching and eviction tests.
- `packages/cache-manager/src/service.ts`: Core `CacheService` implementation.
- `packages/cache-manager/src/status.test.ts`: Status and diagnostic helper tests.
- `packages/cache-manager/src/cache-observer.test.ts`: Cache observation contract tests.
