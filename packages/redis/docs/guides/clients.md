# Named Clients

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./clients.ko.md)

Use `RedisModule.forRoot({ name, ...options })` when one application needs more than one Redis connection. `RedisModule.forRoot(options)` without `name` provides the default `REDIS_CLIENT` and `RedisService` aliases, and named registrations are resolved with `getRedisClientToken(name)` and `getRedisServiceToken(name)`.

- Omit `name` when you want the default aliases: `REDIS_CLIENT` / `RedisService`.
- Pass `name` when you want the named helpers: `getRedisClientToken(name)` / `getRedisServiceToken(name)`.
- `default` is a valid name. `name: 'default'` and `name: ' default '` use the same named tokens, distinct from the unnamed `REDIS_CLIENT` / `RedisService` aliases.
- `name` identifies the Fluo registration only. For an ioredis Sentinel master name, pass `sentinelName`; Fluo forwards it to ioredis as its constructor `name` option without changing the registration tokens.
- Named clients follow the same bootstrap/shutdown contract as the default client; only the default registration exports the `REDIS_CLIENT` / `RedisService` aliases.
- Names are trimmed, and blank or whitespace-only names are rejected by token/component helpers.

```typescript
import { Module, Inject } from '@fluojs/core';
import type Redis from 'ioredis';
import {
  getRedisClientToken,
  getRedisServiceToken,
  RedisModule,
  RedisService,
} from '@fluojs/redis';

const ANALYTICS_REDIS = getRedisServiceToken('analytics');
const ANALYTICS_REDIS_CLIENT = getRedisClientToken('analytics');

@Inject(RedisService, ANALYTICS_REDIS, ANALYTICS_REDIS_CLIENT)
export class AnalyticsStore {
  constructor(
    private readonly defaultRedis: RedisService,
    private readonly analyticsRedis: RedisService,
    private readonly analyticsClient: Redis,
  ) {}
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    RedisModule.forRoot({ name: 'analytics', host: 'localhost', port: 6380 }),
    RedisModule.forRoot({ name: 'sentinel-cache', sentinelName: 'mymaster', sentinels: [{ host: 'localhost', port: 26379 }] }),
  ],
  providers: [AnalyticsStore],
})
export class AppModule {}
```

## Raw Client Access

If you need advanced Redis commands (pipelines or Lua scripts), inject the raw client directly.

If you already injected `RedisService`, call `redis.getRawClient()` to access the same underlying `ioredis` instance.

The raw client retains the full ioredis API, including `duplicate`, `watch`, and `multi`. [`@fluojs/cache-manager` atomic updates](../../../cache-manager/docs/guides/atomic-operations.md#atomic-updates) consume that existing seam; `RedisService` does not gain an `update` method and Redis module options do not gain `atomicUpdates`. Opt in on the cache registration with `redis: { atomicUpdates: true }`. Cache-manager owns the exported optional `RedisAtomicClient` / `RedisAtomicTransaction` structural types and its isolated `duplicate(...)` connections, disconnecting each in `finally`. It never closes the shared injected raw client. This is separate from an application-created duplicate, whose lifecycle remains application-owned. Redis topology, namespace metadata, TTL, retry, and cancellation requirements belong to the linked cache API owner. Operation-owned connections disable reconnection: connection loss propagates the client error instead of committing on a replacement connection without WATCH. The shared client retains its reconnection policy.

Redis Pub/Sub is the exception to ordinary shared-client reuse: Redis switches subscribed connections into subscribe mode, so do not use the lifecycle-managed `REDIS_CLIENT` or a `RedisService.getRawClient()` result as both publisher and subscriber. Create a dedicated subscriber connection with `client.duplicate()` (or an explicitly named `RedisModule.forRoot({ name: 'subscriber', ... })` registration) and let that connection have its own lifecycle owner.

If you use `client.duplicate()`, the duplicate is application-owned: connect it, subscribe with it, and close it from your own shutdown path. If you want fluo to own subscriber startup/shutdown timeouts, prefer a named registration and inject it with `getRedisClientToken(name)`.

```typescript
import { Inject } from '@fluojs/core';
import { REDIS_CLIENT } from '@fluojs/redis';
import type Redis from 'ioredis';

@Inject(REDIS_CLIENT)
export class AdvancedService {
  constructor(private readonly client: Redis) {}

  async executeComplex() {
    return await this.client.pipeline().set('foo', 'bar').get('foo').exec();
  }
}
```

```typescript
import { Inject, Module } from '@fluojs/core';
import { getRedisClientToken, RedisModule } from '@fluojs/redis';
import { RedisPubSubMicroserviceTransport } from '@fluojs/microservices/redis';
import type Redis from 'ioredis';

const COMMAND_REDIS = getRedisClientToken();
const SUBSCRIBER_REDIS = getRedisClientToken('subscriber');

@Inject(COMMAND_REDIS, SUBSCRIBER_REDIS)
export class PubSubTransportFactory {
  constructor(
    private readonly commandClient: Redis,
    private readonly subscriberClient: Redis,
  ) {}

  createTransport() {
    return new RedisPubSubMicroserviceTransport({
      publishClient: this.commandClient,
      subscribeClient: this.subscriberClient,
    });
  }
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    RedisModule.forRoot({ name: 'subscriber', host: 'localhost', port: 6379 }),
  ],
  providers: [PubSubTransportFactory],
})
export class RedisConnectionsModule {}
```

`@Inject(...)` only declares the constructor tokens of a class; it does not register that class. fluo resolves providers from explicit module registration, so `PubSubTransportFactory` must be listed in the `providers` array of the module that imports the Redis registrations it depends on. A decorated class that no module lists is not resolvable.
