# remember Store Error Policy

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./store-errors.ko.md)

The default `rememberCacheErrors: 'throw'` propagates store read/write and loader failures from `remember` with their original identity. Omission or `undefined` also selects `'throw'`. A failed read never invokes the loader; a failed write rejects after one successful loader invocation.

Explicitly opt in at registration to bypass only cache-store failures:

```typescript
CacheModule.forRoot({
  store: 'memory',
  rememberCacheErrors: 'bypass',
});
```

With `'bypass'`, a thrown or rejected store `get` becomes a miss: the loader runs once and an ordinary cache write is still attempted when TTL and lifecycle rules permit. A thrown or rejected store `set` returns the already obtained loader value without rerunning the loader. A hit returns the cached value without invoking the loader. Results do not depend on whether an observer is configured.

The boundary covers only the configured store's `get`/`set` invocation. Synchronous loader throws and Promise rejections propagate unchanged. TTL preparation, jitter random callback failures or invalid samples, invalidation cleanup failures, and lifecycle failures are not bypassed. Direct `get`, `set`, `del`, `reset`, `close`, and `update` failure contracts and HTTP `CacheInterceptor` behavior stay unchanged.

Within one `CacheService` and its current reset generation, overlapping same-key normal misses and bypassed reads share one in-flight loader result or original failure. Different keys remain independent; a settled failed load releases its bookkeeping for later calls. Invalidation by `del` while reads, loaders, or writes overlap and suppression of late pre-reset/pre-close writes remain intact. A write that mutates then rejects still performs necessary same-generation stale-write cleanup; old-generation cleanup cannot delete a fresh post-reset value. Reset/close drain already-started store work but do not promise to await an origin loader that has not entered a store operation. This adds no distributed coalescing, retries, or stale-value fallback.

`CacheModuleOptions.rememberCacheErrors` accepts only `'throw' | 'bypass'`. Unsupported untyped values produce a configuration error naming the choices. `forRoot` validates synchronously during registration; synchronous and asynchronous `forRootAsync` factories apply the same normalization when their result resolves.
