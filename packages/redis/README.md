# @fluojs/redis

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Shared Redis connection layer for fluo. It provides a default app-scoped `ioredis` client plus optional named clients, all managed by the application lifecycle.

<a id="when-to-use"></a>

## Overview

- When you need a shared Redis connection across multiple modules (caching, queues, throttlers).
- When you want automatic connection management (connect on bootstrap, quit on shutdown).
- When you need a JSON-aware facade for common key-value operations.

## Installation

```bash
npm install @fluojs/redis ioredis
```

`ioredis` remains a required peer for the public types and default driver. Importing `@fluojs/redis` and calling `forRoot()` do not load that driver. Omitting package-wide `engines.node` does not extend runtime support; the host must support the selected driver and its network requirements.

## Quick Start

These module/service fragments belong in an existing app and require Redis running at `localhost:6379`. Register `CacheRepository` in the application module's `providers` and retain the decorator/startup configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

### Register the Module

Use `RedisModule.forRoot(options)` to register the default Redis client and `RedisService` facade.

`RedisModule.forRoot(...)` validates options and returns a module definition synchronously. Resolve secrets, hosts, and TLS options before calling it, including when migrating from NestJS `forRootAsync(...)`. During bootstrap, after duplicate registration checks, the client provider loads `ioredis` by default and creates a fresh client. Driver loading or construction errors fail bootstrap.

To choose the constructor yourself, pass `clientFactory`, for example `clientFactory: (options) => new Redis(options)` with your own `Redis` import. The provider awaits the result instead of loading the default driver. Return a fresh, unconnected `ioredis`-compatible client per invocation and honor `lazyConnect: true`. Fluo injects that exact object and owns connection and shutdown.

`RedisModule.forRoot(...)` does not adopt an externally constructed client. Do not return an existing or shared client from the factory: the module will close it on shutdown. Manage those clients separately.

```typescript
import { Module } from '@fluojs/core';
import { RedisModule } from '@fluojs/redis';

@Module({
  imports: [
    RedisModule.forRoot({
      host: 'localhost',
      port: 6379,
    }),
  ],
})
export class AppModule {}
```

### Use the Redis Service

Inject `RedisService` for high-level operations or `REDIS_CLIENT` for the raw `ioredis` instance.

`RedisService.get()` attempts JSON parsing and falls back to the raw string; missing keys return `null`. `RedisService.set()` serializes values with `JSON.stringify()`: finite positive integer TTLs use Redis `EX`, while finite positive fractional TTLs use `PX` with milliseconds rounded up. Omit the TTL or pass a non-positive or non-finite value for a persistent key.

```typescript
import { Inject } from '@fluojs/core';
import { RedisService } from '@fluojs/redis';

@Inject(RedisService)
export class CacheRepository {
  constructor(private readonly redis: RedisService) {}

  async saveUser(id: string, user: object) {
    await this.redis.set(`user:${id}`, user, 3600);
  }

  async getUser(id: string) {
    return await this.redis.get(`user:${id}`);
  }
}
```

## Core APIs

`RedisModule.forRoot` · `RedisService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

`forRoot()` validates options synchronously. Resolve credentials and TLS settings before registration.

## Compatible service copies

Default public Redis service classes support compatible-copy class injection. Named Redis clients and services remain name-isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="named-clients"></a><a id="raw-client-access"></a>[Named Clients](./docs/guides/clients.md)
- <a id="option-normalization"></a>[Option Normalization](./docs/reference/options.md)
- <a id="public-api-overview"></a><a id="core"></a><a id="types"></a>[Public API](./docs/reference/api.md)
- <a id="common-patterns"></a><a id="lifecycle-ownership"></a>[Lifecycle Ownership](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/cache-manager`: Uses this package for Redis-backed caching.
- `@fluojs/queue`: Uses this package for distributed job processing.
- `@fluojs/throttler`: Uses this package for distributed rate limiting.

<a id="example-sources"></a>

## Examples

- `packages/redis/src/module.test.ts`: Module lifecycle and DI wiring.
- `packages/redis/src/public-api.test.ts`: Root-barrel export guard for the documented Redis surface.
- `packages/redis/src/redis-service.ts`: Facade implementation and codec logic.
