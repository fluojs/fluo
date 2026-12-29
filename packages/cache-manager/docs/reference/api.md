# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Modules
- `CacheModule.forRoot(options)`: Configures the cache store (memory/redis/custom), default TTL, opt-in `ttlJitter`, key strategies, `global`, `principalScopeResolver`, the Redis namespace `keyPrefix`, and Redis options such as `redis.scanCount`.
  This is the primary package entrypoint for application modules.
- `CacheModule.forRootAsync({ inject, useFactory, global? })`: Resolves the same options through an injected factory for applications that build cache configuration from DI or asynchronous bootstrap work. `global` belongs to this registration call, and a rejected factory fails bootstrap.

### Public types
- `CacheModuleOptions`: Application-facing configuration accepted by `CacheModule.forRoot(...)`, including optional `ttlJitter`, `observer`, and `rememberCacheErrors: 'throw' | 'bypass'` (default `'throw'`).
- `CacheTtlJitterOptions` and `CacheTtlJitterMode`: Opt-in positive-TTL jitter bounds, direction, and deterministic randomness seam.
- `CacheObserver`: Opt-in observation hook with a single `onCacheOperation(observation)` method.
- `CacheObservation`: Privacy-safe discriminated union coupling each operation category to its valid outcomes and carrying `durationMs`.
- `CacheAsyncModuleOptions`: Injected-factory configuration accepted by `CacheModule.forRootAsync(...)`. `useFactory` returns `CacheModuleOptions`; registration-level `global` alone controls module visibility.
- Normalized module and TTL-jitter shapes are internal provider-assembly details. Application code configures `CacheModule` with `CacheModuleOptions` and receives `CacheService` through DI.

### Services
- `CacheService`: Main API for manual cache operations (`get`, `set`, `update`, `del`, `remember`, `reset`, `close`). Application shutdown calls the same `close()` path, which forwards teardown to custom stores exposing `close()` or `dispose()` and shares the first teardown completion across concurrent or repeated callers.
- `CacheUpdateError`: Error with the stable `CacheUpdateErrorCode` categories described in [Atomic Updates](../guides/atomic-operations.md#atomic-updates); related reducer, capability, and Redis structural types are exported from the same package root.

### Decorators

`@CacheKey`, `@CacheTTL`, and `@CacheEvict` accept method placement only. Applying them to a class, field, getter, setter, or accessor throws a synchronous error naming the decorator and the method-only requirement before any metadata is registered. Controller-level defaults are not supported; place the decorators on individual HTTP handler methods.

- `@CacheTTL(seconds)`: Sets the TTL for a specific handler.
- `@CacheKey(key)`: Sets a custom cache key or key factory for a specific handler.
- `@CacheEvict(key)`: Stores HTTP route metadata that `CacheInterceptor` consumes after a successful non-GET controller handler completes; it does not intercept arbitrary service calls.
- `cacheRouteMetadataKey`, `getCacheKeyMetadata(...)`, `getCacheTtlMetadata(...)`, and `getCacheEvictMetadata(...)`: Low-level metadata helpers exported for first-party interceptor integration, diagnostics, and advanced tooling that needs to inspect cache decorator metadata without reimplementing the metadata keys.

`getCacheEvictMetadata(...)` returns `undefined` for absent metadata and preserves `''` as a valid target. Array inputs are copied when registered and when read, including their empty string elements.

### Interceptors
- `CacheInterceptor`: Handles automatic GET response caching and consumes `@CacheEvict(...)` metadata for non-GET HTTP handlers.

### Stores and status helpers
- `MemoryStore` and `RedisStore`: Built-in store implementations.
- `CACHE_OPTIONS` and `CACHE_STORE`: DI tokens for package internals and custom composition.
- `createCacheManagerPlatformStatusSnapshot(...)` and `createCacheManagerPlatformDiagnosticIssues(...)`: Platform status and diagnostic helpers.
