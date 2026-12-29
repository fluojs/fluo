# Atomic Updates

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./atomic-operations.ko.md)

This section owns the additive `CacheService.update` contract. Use it to replace application-owned per-key promise queues around cache read/modify/write, not to perform database transactions, origin loading, or domain-policy enforcement. `remember()` remains the read-through loader API; its miss coalescing is not an atomic mutation.

| Field | Contract |
| --- | --- |
| Input | `cache.update<T>(key, reducer, { signal?, maxAttempts? })`. The reducer receives a detached `T` snapshot, or `undefined` for a missing/expired entry, and `{ attempt, signal }`. `attempt` is one-based; `signal` combines caller cancellation with invalidation/shutdown. |
| Decision | Return `{ action: 'set', value, ttlSeconds? }` or `{ action: 'delete' }`, synchronously or asynchronously. Deletion is explicit; do not use an undefined value or invalid TTL as a deletion request. Values must satisfy the selected store's serialization contract. |
| Default | `maxAttempts` is `16`, including the first attempt, and must be a positive safe integer. The module TTL applies only when creating a missing/expired entry: by default `300` seconds for memory, `0` for Redis/custom stores. |
| Output | `Promise<T \| undefined>` resolves with a detached snapshot of the value representation committed by the successful attempt, or `undefined` after explicit deletion commits. Memory uses its `structuredClone` snapshot; Redis returns the value decoded from the exact JSON sent to the transaction, including JSON normalization such as Date strings and omitted undefined properties. The result is independent of the reducer-owned object and later writes; it is not reconstructed by a subsequent `get`. |
| Capability | `CacheStore.atomicUpdate` is optional. Legacy stores still support their existing operations; an absent capability rejects with `CacheUpdateError` code `unsupported`, with no non-atomic `get`/`set` fallback. |
| Scope and order | Both built-in stores admit updates FIFO per key within one store instance; independent keys run concurrently. Memory's `atomicUpdate.scope === 'local-process'` covers one `MemoryStore` shared across facades, not separate store instances. Opt-in Redis uses server-side transactions across participating clients, not a global FIFO across processes. |

The reducer must be pure: ordinary competing writes can cause it to run again with a fresh snapshot. Do not perform I/O, send messages, or apply external side effects inside it. Do not nest a same-key update, or await `cache.reset()` / `cache.close()` from the reducer: the queue or lifecycle drain would wait on that same reducer and deadlock.

This standalone consumer uses public imports and a registered application context; no application key queue is needed. The arithmetic is example application logic, not a framework rate-limit or lockout policy.

```typescript
import { Inject } from '@fluojs/core';
import { defineModule, FluoFactory } from '@fluojs/runtime';
import { CacheModule, CacheService } from '@fluojs/cache-manager';

@Inject(CacheService)
class Counters {
  constructor(private readonly cache: CacheService) {}

  increment(key: string) {
    return this.cache.update<number>(key, (value) => ({
      action: 'set',
      value: (value ?? 0) + 1,
    }));
  }
}

class AppModule {}
defineModule(AppModule, {
  imports: [CacheModule.forRoot({ store: 'memory', ttl: 60 })],
  providers: [Counters],
});

const app = await FluoFactory.createApplicationContext(AppModule);
try {
  const counters = await app.get(Counters);
  const values = await Promise.all([
    counters.increment('example:counter'),
    counters.increment('example:counter'),
  ]);
  console.log(values); // [1, 2]
} finally {
  await app.close();
}
```

**TTL:** All update TTLs are seconds. Omitting `ttlSeconds` preserves a live entry's absolute expiry (including persistence), or uses the module default on creation. `0` means persistent; `{ action: 'delete' }` deletes. Negative or non-finite TTLs reject with `RangeError`. Update TTLs bypass `ttlJitter`; the existing invalid-TTL no-op for `set` / `remember` writes is unchanged. See the [atomic update detail guide](https://github.com/fluojs/fluo/blob/main/packages/cache-manager/docs/atomic-updates.md) for TTL rounding, retry and native Redis evidence.

**Failures:** Import `CacheUpdateError` and `isCacheUpdateError` from `@fluojs/cache-manager`; use the predicate before branching on `error.code`. It validates the versioned cache owner contract across compatible duplicate copies and rejects plain lookalikes. Codes are: `unsupported` (no capability), `invalidated` (deletion/reset/expiry invalidates the snapshot), `closed` (service shutdown), `cancelled` (caller abort), or `conflict` (attempt budget exhausted). An invalid attempt limit also rejects with `RangeError`. Reducer, store, and serialization failures propagate unchanged; they are not retried as conflicts or wrapped in `CacheUpdateError`.

**Cancellation and drain:** The service tracks all admitted updates, including queued work. `del`, `reset`, and `close` cancel affected late reducers. Reset and close wait for full reducer/queued-update settlement and isolated connection cleanup, not just store calls. Cancellation is cooperative: a reducer that ignores its signal and never settles can hold drain indefinitely; there is no forced termination. Updates started during reset may reject as `invalidated`; await reset before starting fresh work. An abort before commit dispatch prevents the commit. Once Redis `EXEC` has been dispatched, cancellation cannot undo a committed transaction: await its completion rather than assuming rollback. `del` still orders server-side invalidation safely.

**Redis opt-in and ownership:** Prefer the named `RedisModule` DI registration in [Redis Storage](./redis-storage.md#redis-storage), then explicitly enable the capability:

```typescript
CacheModule.forRoot({
  store: 'redis',
  keyPrefix: 'myapp:cache:',
  redis: { clientName: 'cache', atomicUpdates: true },
});
```

Direct `RedisStore` composition uses `RedisStoreOptions.atomicUpdates: true`. A compatible client must support `duplicate({ lazyConnect: false, retryStrategy: () => null, reconnectOnError: () => false })`, returning the exported structural `RedisAtomicClient` seam (`watch`, `get`, `multi`, `disconnect`); `multi()` returns `RedisAtomicTransaction` (`set`, `del`, `exec`). These optional types belong to `@fluojs/cache-manager`. The full raw ioredis client already exposed by [`@fluojs/redis`](../../../redis/docs/guides/clients.md#raw-client-access) supplies this seam; no RedisService runtime API is added. Each atomic operation owns its isolated duplicate and disconnects it in `finally`, releasing WATCH even on failure. The injected/shared client remains owned by its Redis module or application and is not closed by the cache. Operation-owned connections disable reconnection: connection loss propagates the client error instead of committing on a replacement connection without WATCH. The shared client retains its reconnection policy.

An ioredis `Redis` instance satisfies both `RedisCompatibleClient` and the optional `RedisAtomicClient` seam. The public `scan` contract describes the `scan(cursor, 'MATCH', pattern, 'COUNT', count)` call used by reset, with a string-or-number cursor tuple returned synchronously or asynchronously; custom clients with broader string/number rest parameters remain compatible. Direct registration through `redis.client` supports atomic updates when explicitly enabled and leaves the original client's lifecycle with the application.

Use Redis **6.2 or newer** for `PXAT`, standalone/single-primary transactions, and a nonempty application-specific prefix. An empty prefix rejects with `RangeError`; a client without `duplicate` rejects as `unsupported`. Redis Cluster support is not claimed: data, epoch, and marker keys would cross slots unless the entire namespace prefix used the same hash tag, and that condition alone is not a Cluster support guarantee.

Every participant in a namespace must opt in for invalidation-identity guarantees. WATCH covers the data key, namespace epoch and per-key invalidation identity. Ordinary competing writes can retry a fresh pure reducer; deletion, reset and expiry invalidate stale work instead. Deletion records a fresh generation even for absent keys; reset replaces the epoch and retains it while scanning other namespace keys.

The reserved logical keys are exactly `'\0atomic-update-epoch'` and every key starting with `'\0atomic-update-key:'`; `\0` denotes a NUL character. They are not application data. Budget for one persistent epoch key after reset and one persistent marker per distinct deleted key until reset. Do not externally edit or evict this metadata. There is no failover durability promise. SCAN-based reset is not a distributed global snapshot: updates admitted after a remote reset begins are not globally fenced.

**Custom capability implementers:** Exported `CacheAtomicUpdate`, `CacheStoreUpdateOptions`, `CacheUpdateReducer`, `CacheUpdateContext`, `CacheUpdate`, and `CacheUpdateOptions` describe the handoff. Register invalidation synchronously when `atomicUpdate.update` is called, then await optional `options.admission` before any I/O or reducer execution. Honor cancellation and the attempt bound; apply `defaultTtlSeconds` only to new entries, with an omitted direct-store default meaning persistence. A distributed capability requires a real server atomic primitive. The built-in MemoryStore also invalidates updates on direct-store `del` / `reset`, not just facade calls.

**Observation and evidence:** `update` emits no existing `CacheObservation` events; the observer taxonomy remains unchanged. See [the shared caching architecture](../../../../docs/architecture/caching.md), [update types and TTL logic](../../src/atomic-update.ts), [service admission/drain](../../src/service.ts), [memory implementation](../../src/stores/memory-store.ts), [Redis implementation](../../src/stores/redis-store.ts), and [public exports](../../src/index.ts). Evidence targets are [unit/lifecycle tests](../../src/cache-update.test.ts), [the queue-free application consumer](../../src/cache-update.consumer.test.ts), and [native Redis tests](../../test/redis-update.native.test.ts).

From an already installed repository workspace, build the package and its dependency closure to emit the modules required by the tests, then run the focused files and native suite:

```bash
pnpm --filter '@fluojs/cache-manager...' build
pnpm --dir packages/cache-manager exec vitest run -c vitest.config.ts src/cache-update.test.ts src/cache-update.consumer.test.ts
pnpm --filter @fluojs/cache-manager test:redis
```

The native suite needs Docker and `redis:7.4-alpine`; it creates an isolated container with an ephemeral local port and fails rather than skipping when the fixture is unavailable.
