# Async Configuration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

Use `CacheModule.forRootAsync(...)` when the final store, TTL, `keyPrefix`, or key strategy must come from DI or asynchronous bootstrap work. List the dependency tokens in `inject`, return ordinary `CacheModuleOptions` from `useFactory`, and the module normalizes that result with the same defaults as `CacheModule.forRoot(...)`.

The factory result's `rememberCacheErrors` follows the same rules: omission/`undefined` selects `'throw'`, `'bypass'` selects the [remember store error policy](./store-errors.md#remember-store-error-policy), and invalid values fail bootstrap when the result resolves.

```typescript
import { Module } from '@fluojs/core';
import { CacheModule } from '@fluojs/cache-manager';

import { CacheSettingsService } from './cache-settings.service';

@Module({
  imports: [
    CacheModule.forRootAsync({
      inject: [CacheSettingsService],
      useFactory: async (settings: CacheSettingsService) => ({
        store: 'redis',
        ttl: await settings.resolveTtlSeconds(),
        keyPrefix: settings.keyPrefix,
        redis: { clientName: 'cache' },
      }),
    }),
  ],
})
class AppModule {}
```

Injected tokens must be visible to the container that instantiates the cache module. Provide them as bootstrap runtime providers or export them from a globally visible imported module before the cache options provider resolves. A provider local only to the importing parent module, or an ordinary sibling/parent export, is not visible to the async cache module. The factory runs once per registration when cache providers are first resolved, and a rejected factory fails bootstrap instead of registering a partially configured cache.

Module visibility stays on the registration call: pass `global: true` to `CacheModule.forRootAsync({ global: true, ... })`. `useFactory` may return a prepared `CacheModuleOptions` value, including its `global` property; any returned `global` is ignored because module metadata is fixed before the factory runs.

```typescript
CacheModule.forRootAsync({
  global: true,
  inject: [CacheSettingsService],
  useFactory: (settings: CacheSettingsService) => ({ store: settings.store }),
})
```

The async path supports the same store selection as `forRoot(...)`: `'memory'`, `'redis'` with a DI-resolved or directly supplied client, and any custom `CacheStore` instance.

The same store validation runs when the factory result resolves, whether `useFactory` returns options directly or through a Promise. Invalid store configuration rejects option resolution/bootstrap before a cache service backed by that store is usable. The `forRootAsync(...)` registration call does not run the factory, so it cannot synchronously reject a store value that the factory has not yet returned.

## Manual Module Composition

Use `CacheModule.forRoot(...)` for normal application setup, including custom `defineModule(...)` composition.

```typescript
import { defineModule } from '@fluojs/runtime';
import { CacheInterceptor, CacheModule, CacheService } from '@fluojs/cache-manager';

class ManualCacheModule {}

defineModule(ManualCacheModule, {
  exports: [CacheService, CacheInterceptor],
  imports: [CacheModule.forRoot({ store: 'memory', ttl: 60 })],
});
```
