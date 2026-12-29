# Common Patterns

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registration.ko.md)

### Custom module registration

Use `MicroservicesModule.forRoot({ transport, global, module: { ... } })` when you want custom providers, exports, or non-global registration.

```typescript
import { Module } from '@fluojs/core';
import { MicroservicesModule, MicroserviceLifecycleService, MICROSERVICE } from '@fluojs/microservices';

const EXTRA_MICROSERVICE_EXPORT = Symbol('extra-microservice-export');

@Module({
  imports: [
    MicroservicesModule.forRoot({
      transport: customTransport,
      global: false,
      module: {
        providers: [{ provide: EXTRA_MICROSERVICE_EXPORT, useValue: 'custom-module-value' }],
        additionalExports: [EXTRA_MICROSERVICE_EXPORT],
      },
    }),
  ],
})
class FeatureModule {}
```

Behavioral contract notes:

- The module path still installs the same built-in `MICROSERVICE_OPTIONS`, `MicroserviceLifecycleService`, and `MICROSERVICE` wiring as the default `MicroservicesModule.forRoot(...)` call.
- Top-level `MicroservicesModule.forRoot({ global })` controls the built-in module visibility.
- `module.providers` appends extra providers after the built-in runtime wiring, while `module.additionalExports` extends the default exported tokens instead of replacing them.
- Set `global: false` at the top level when registration must remain local.
