# Atomic updates

[All topics](./README.md) · [Related section](./guides/atomic-operations.md#atomic-updates) · [한국어](./atomic-updates.ko.md)

## TTL and retry details

All update TTLs are seconds. Omitting `ttlSeconds` on a live entry preserves its absolute expiry, including persistence; it does not restart a sliding window. On creation, omission uses the module default. An explicit positive TTL uses `ceil(seconds * 1000)`, at least one millisecond, capped at `Number.MAX_SAFE_INTEGER` for the absolute expiry timestamp. `0` means persistent; `{ action: 'delete' }` deletes. Negative or non-finite TTLs reject with `RangeError`. Update TTLs intentionally bypass `ttlJitter` so retry decisions remain pure and deterministic and a fixed expiry is not extended. The existing invalid-TTL no-op for `set` / `remember` writes is unchanged.

## Redis conflict and invalidation

Every participant in a namespace must opt in for invalidation-identity guarantees. WATCH covers the data key, a namespace epoch, and a per-key invalidation identity. Ordinary concurrent updates/writes can retry a fresh pure reducer; deletion, reset, and expiry invalidate stale work instead of retrying it. Both `del` and an `{ action: 'delete' }` update transactionally SETs a fresh UUID generation and DELetes the data even when that key was absent, detecting delete/recreate races. Reset replaces the namespace epoch and SCANs other namespace keys, including per-key markers, while retaining the epoch.

## Native verification

Follow the build and test commands in the [atomic updates guide](./guides/atomic-operations.md#atomic-updates). The native suite needs Docker and `redis:7.4-alpine`; it creates an isolated container with an ephemeral local port and fails rather than skipping when the fixture is unavailable.

- [Update types and TTL logic](../src/atomic-update.ts)
- [Queue-free application consumer](../src/cache-update.consumer.test.ts)
- [Redis client consumer](../src/redis-client.consumer.test.ts)
- [Native Redis tests](../test/redis-update.native.test.ts)
