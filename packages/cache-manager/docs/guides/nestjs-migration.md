# NestJS Cache Migration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./nestjs-migration.ko.md)

`@nestjs/cache-manager` and `@fluojs/cache-manager` expose overlapping cache concepts, but their option names, units, defaults, and ownership do not all carry over. Convert each of the following, and see [NestJS → fluo Migration Map](../../../../docs/getting-started/migrate-from-nestjs.md) for the full migration contract.

| NestJS option or decorator | fluo equivalent | Conversion rule |
| --- | --- | --- |
| `ttl` when the installed underlying `cache-manager` generation uses milliseconds | `ttl` in seconds | Inspect the installed underlying `cache-manager` dependency/version. Divide by 1000 only when that generation defines TTLs in milliseconds. Omitting `ttl` applies `300` seconds on the memory path and `0` for the `redis` and custom-store paths. |
| `ttl: 0` | `ttl: 0` | Means no expiry, not "do not cache". Negative or non-finite values are invalid: `CacheService.set(...)` drops the write, and `CacheInterceptor` skips both the cache read and write for that handler. |
| `@CacheTTL(...)` | `@CacheTTL(ttlSeconds: number)` | Accepts one static number only. Move per-request lifetimes to `CacheService.set(key, value, ttlSeconds)`. |
| `@CacheTTL(...)` / `@CacheKey(...)` placement | Method-only `@CacheTTL(...)` / `@CacheKey(...)` | Both fluo decorators apply only to methods. For a controller-wide TTL, repeat `@CacheTTL(...)` on the relevant methods or configure module `ttl`. Module `ttl` is the default for that cache module; it does not add controller-level metadata support. |
| implicit query-sensitive keys | `httpKeyStrategy` | Defaults to query-aware `'route+query'`. Select `'route'` only when query parameters do not affect the response; a function strategy or `@CacheKey(...)` remains available for explicit custom keys. |
| `isGlobal: true` | `global: true` | Both NestJS `isGlobal` and fluo `global` default to `false`, so both cache modules are module-local unless you opt in or import the module everywhere it is resolved. |
| NestJS `stores` arrays / Keyv instances | No direct configuration equivalent; one `store` per `CacheModule` registration | Implement multi-tier or fallback caching inside an application-owned custom `CacheStore` that satisfies the existing contract. Do not pass a `stores` array or an unadapted Keyv instance directly. |
| NestJS store adapters such as `cache-manager-redis-store` | `store: 'redis'` or a `CacheStore` object | NestJS adapters do not satisfy the `CacheStore` contract; use the built-in Redis path or wrap the adapter so callback/options completion becomes a Promise, `ttlSeconds` maps to the legacy TTL in seconds, and `reset()` clears only the cache namespace. Never forward `reset()` blindly to a whole-database `flushDb`. |
| adapter-owned client teardown | `close()` / `dispose()` on the store | Application shutdown forwards teardown only to those optional hooks. A raw client passed through `redis.client` stays application-owned and must be closed from the application lifecycle. |
| Cache code conversion through `fluo migrate` | Manual migration using this table | `fluo migrate` does not rewrite `@nestjs/cache-manager` code. Even when the CLI reports `No manual follow-ups detected`, migrate cache imports, configuration, and decorators manually using this table. |
| Automatic caching on WebSocket subscribers / microservice handlers | Explicit standalone `CacheService` calls | Automatic `CacheInterceptor` and cache decorator behavior belongs to the HTTP pipeline: read-through caching for HTTP GET, and eviction through `@CacheEvict(...)` for non-GET. WebSocket subscribers and microservice handlers must call `CacheService` directly; those transports have no automatic cache interception. |

```typescript
CacheModule.forRoot({
  // If the installed underlying cache-manager generation uses milliseconds,
  // NestJS `ttl: 60_000` becomes 60 seconds.
  ttl: 60,
  // NestJS `isGlobal: true` becomes `global: true`.
  global: true,
  // Omit httpKeyStrategy for the query-aware route+query default.
  // Set httpKeyStrategy: 'route' only for query-insensitive responses.
  store: 'redis',
})
```
