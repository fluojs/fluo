# Lifecycle scopes with @Scope

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./lifecycle.ko.md)

The `@Scope` decorator controls the lifetime of a provider instance. fluo supports three distinct levels:

- `singleton` (default): A single instance is shared across the entire application.
- `request`: A new instance is created for every incoming HTTP request.
- `transient`: A new instance is created every time it is injected into a consumer.

```ts
import { Scope } from '@fluojs/core';

@Scope('request')
class TransactionContext {}

@Scope('transient')
class Logger {}
```

## Provider lifecycle hook contracts

`@fluojs/core` owns the public provider lifecycle types `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`, and their four-interface `LifecycleHooks` union. Import these types from the core root in new code. This fragment declares a provider shutdown hook.

```ts
import type { OnModuleDestroy } from '@fluojs/core';

class CacheService implements OnModuleDestroy {
  readonly values = new Map<string, string>();

  onModuleDestroy(): void {
    this.values.clear();
  }
}
```

Hooks return `MaybePromise<void>` (`void` or `Promise<void>`), and `onApplicationShutdown(signal?: string)` accepts an optional string signal. Register the provider in a runtime module for its hooks to run. `@fluojs/runtime` executes bootstrap and shutdown and directly re-exports all five types, preserving existing runtime type imports. Core only declares these contracts; it adds no runtime dependency and does not execute hooks. NestJS `beforeApplicationShutdown` is unsupported. See [Lifecycle & Shutdown Guarantees](../../../../docs/architecture/lifecycle-and-shutdown.md) for ordering and failure behavior.
