# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Modules
- `ThrottlerModule.forRoot(options)`: Provides validated throttler options and `ThrottlerGuard` to the module graph.
- `ThrottlerModuleOptions`: Public options shape accepted by `ThrottlerModule.forRoot(...)`.
- Package-level registration is supported through `ThrottlerModule.forRoot(options)`. Internal provider-composition helpers and DI tokens are not part of the public contract.

`ttl` and `limit` must be positive finite integers. `global` defaults to `true`; set `global: false` when the throttler providers should stay scoped to the importing module. `trustProxy` is the recommended explicit boundary and uses `TrustProxyPolicy` from `@fluojs/http`; `trustProxyHeaders` is broad legacy compatibility only and is not recommended for new deployments. `keyGenerator`, when provided, must be a function. Module options are validated and captured by value when the guard is wired so later mutation of the caller's options object does not change live throttling policy. If no `store` option is supplied, each `ThrottlerGuard` instance owns its own in-memory store; pass a `ThrottlerStore` implementation such as `RedisThrottlerStore` when storage must be shared or externally managed.

### Decorators
- `@Throttle({ ttl, limit })`: Sets a specific rate limit for a class or method.
- `@SkipThrottle()`: Disables throttling for a class or method.
- `ThrottlerHandlerOptions`: Public `{ ttl, limit }` policy shape accepted by `@Throttle(...)`. Both values must be positive finite integers; method-level policies override class-level policies, which override module defaults.
- Existing root-barrel metadata helpers (`throttleRouteMetadataKey`, `getThrottleMetadata`, `getSkipThrottleMetadata`, `getClassThrottleMetadata`, and `getClassSkipThrottleMetadata`) remain exported for compatibility with advanced integrations that already inspect decorator metadata directly.

### Guards
- `ThrottlerGuard`: The guard responsible for enforcing rate limits. `ThrottlerModule.forRoot()` makes it injectable; route handlers still activate it through Fluo guard metadata such as `@UseGuards(ThrottlerGuard)`.

### Stores
- `createMemoryThrottlerStore()`: Creates a simple in-memory store (default).
- `RedisThrottlerStore`: Store adapter for Redis.
- `RedisThrottlerClient`: Structural Redis command client contract accepted by `RedisThrottlerStore`.
- `ThrottlerStore`: Public contract for custom stores.
- `ThrottlerConsumeInput`: Public input shape passed to `ThrottlerStore.consume(key, input)` so custom stores can share the guard's current time and TTL window.
- `ThrottlerStoreEntry`: Public result shape returned by `ThrottlerStore.consume(...)`; `count` is the post-consume request count for the active window and `resetAt` is the epoch-millisecond reset boundary used for `Retry-After` calculation. Custom stores may return optional `retryAfterMs` when a backing store has a more authoritative clock than the application process; the guard uses it for `Retry-After` when the limit is exceeded.

### Status and diagnostics
- `createThrottlerPlatformStatusSnapshot(...)`: Creates a platform status snapshot.
- `createThrottlerPlatformDiagnosticIssues(...)`: Creates diagnostic issues for invalid throttler state.
- `ThrottlerStatusAdapterInput`: Public input shape for status and diagnostic helpers. It carries store kind, ownership mode, operation mode, backing-store readiness, dependency linkage, and readiness criticality hints collected during bootstrap.
- `ThrottlerPlatformStatusSnapshot`: Public output shape returned by `createThrottlerPlatformStatusSnapshot(...)`, containing readiness, health, ownership, and details sections compatible with runtime platform snapshots.
- `ThrottlerStoreKind`: Store categories recognized by the status adapter: `memory`, `redis`, or `custom`.
- `ThrottlerStoreOwnershipMode`: Ownership modes reported in status snapshots: `framework` for guard-owned resources or `external` for externally managed stores.
- `ThrottlerOperationMode`: Operation modes reported in status details: `local-only`, `distributed`, `local-fallback`, or `custom`.

Method-level `@Throttle(...)` overrides class-level settings, class-level settings override module defaults, and `@SkipThrottle()` bypasses throttling at either class or method level.
