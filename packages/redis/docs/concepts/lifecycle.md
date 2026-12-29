# Lifecycle Ownership

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lifecycle.ko.md)

<a id="common-patterns"></a>

Every `RedisModule.forRoot(...)` registration creates a new client that `@fluojs/redis` owns, including named clients registered through `RedisModule.forRoot({ name, ... })`. The module never adopts an existing client instance. Registration identity is application-wide: only one unnamed default registration and one registration for each trimmed name are allowed. Compatible duplicate package copies share the exported default/named token identities and the registration marker, so mixed-copy duplicates are rejected during bootstrap before creating a Redis client. Ownership remains isolated per application; private lifecycle/guard tokens and the default `RedisService` constructor token keep their existing policy.

An unnamed registration and a registration with `name: 'default'` own distinct raw clients and facades, so they can coexist in the same application. Duplicate detection uses each registration's raw-client token rather than its diagnostic label. Two unnamed registrations or two registrations with the same trimmed name still fail before client construction.

- Fluo always forces `lazyConnect: true`, even if callers cast options manually, so sockets open during application bootstrap instead of import time.
- During bootstrap, the lifecycle service only calls `connect()` while the client is still in ioredis `wait` state.
- Lifecycle-owned `connect()` and `quit()` calls are bounded by package timeouts (`10_000` ms by default) so bootstrap and shutdown do not wait forever on a stalled Redis command. Override them with `lifecycle.connectTimeoutMs` and `lifecycle.quitTimeoutMs`; pass `0` only when the host process intentionally owns an unbounded wait. All finite non-negative values are supported, including intervals above the host timer limit of `2_147_483_647` ms.
- During shutdown, ready/connecting clients attempt `quit()` first for graceful teardown, while monitoring, wait, and closed-transition states use `disconnect()` directly.
- If `quit()` fails or times out, Fluo observes closure before calling `disconnect()` and allows up to another `10_000` ms for the asynchronous transition to `end`. Successful cleanup resolves shutdown; otherwise, the original QUIT error or timeout is rethrown. This cleanup deadline still applies when `quitTimeoutMs: 0` disables the QUIT timeout and QUIT rejects.
