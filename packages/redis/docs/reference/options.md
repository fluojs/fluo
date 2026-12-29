# Option Normalization

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./options.ko.md)

`RedisModuleOptions` is the caller-facing input to `RedisModule.forRoot(...)`, not the final `ioredis` constructor shape. It accepts ordinary `ioredis` options except `lazyConnect` and `name`, then adds these Fluo-only fields:

- `clientFactory` optionally replaces the default client constructor for this registration.
- `name` identifies the Fluo registration and its DI tokens. It never becomes the `ioredis` constructor `name`. Each trimmed name is an application-wide ownership identity and can be registered only once.
- `global` controls module visibility. The default registration is global unless set to `false`; named registrations are always scoped and reject `global: true`.
- `lifecycle` configures Fluo-owned `connect()` and `quit()` timeout guardrails.
- `sentinelName` supplies the ioredis Sentinel master name because the input `name` field is reserved for Fluo registration identity.

Normalization happens before client construction in this order:

1. Fluo removes `clientFactory`, `name`, `global`, `lifecycle`, and `sentinelName` from the ordinary ioredis options.
2. It trims the registration `name`, then normalizes and validates the lifecycle timeouts.
3. It rejects a blank registration name and rejects `global: true` on a named registration.
4. It maps `sentinelName`, when present, to the ioredis constructor `name` and produces `RedisClientOptions`.
5. The provider creates the client with `{ ...clientOptions, lazyConnect: true }`. This final assignment always wins, including when a caller bypasses the type restriction and casts `lazyConnect: false` into the input.

`RedisClientOptions` therefore describes the normalized constructor-facing options consumed by the provider factory: ordinary ioredis options plus an optional Sentinel `name`, but no Fluo-only fields and no caller-controlled `lazyConnect`. It is not a synonym for the `RedisModuleOptions` accepted by `forRoot(...)`.
