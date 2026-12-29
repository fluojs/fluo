# Create custom metrics once and reuse them

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./registry.ko.md)

`MetricsService.counter(...)`, `gauge(...)`, and `histogram(...)` create Prometheus collectors on the active registry. `MetricsService` is non-global: the provider or controller that injects it must belong to a module that directly imports a `MetricsModule.forRoot(...)` registration or imports a module that re-exports `MetricsService`; unrelated sibling modules do not receive it automatically. Create each custom metric once during provider construction or application startup, then reuse the returned collector when business actions occur.

```ts
import { Inject } from '@fluojs/core';
import { MetricsService } from '@fluojs/metrics';

@Inject(MetricsService)
class OrdersService {
  private readonly ordersCreated: ReturnType<MetricsService['counter']>;

  constructor(metrics: MetricsService) {
    this.ordersCreated = metrics.counter({
      name: 'orders_created_total',
      help: 'Total orders created',
    });
  }

  recordOrderCreated(): void {
    this.ordersCreated.inc();
  }
}
```

Calling `MetricsService.counter(...)` again with the same name recreates the collector and follows Prometheus' duplicate-name failure behavior. Store and reuse the collector instead of creating it inside each request or command handler.

`MetricsService.getRegistry()` returns the same active `prom-client` Registry used by the module scrape endpoint, built-in HTTP collectors, platform telemetry, and custom collectors created through the service. When you own the bootstrap, configure an explicit shared registry with the public `METRICS_REGISTRY` token. Use `getRegistry()` for advanced integrations that receive `MetricsService` through DI and need to register a third-party Prometheus collector on the already active registry.

## Share one registry for framework and app metrics

If your application chooses to import raw collectors such as `Counter` or
`Registry` directly from `prom-client`, add it to your application's dependencies:

```bash
pnpm add prom-client
```

`@fluojs/metrics` uses `prom-client` internally, but its dependency does not make
`prom-client` a supported transitive import for your application. The setup below
uses the `Registry` re-export from `@fluojs/metrics/integration`, so it does not require that
direct dependency.

```ts
import { Module } from '@fluojs/core';
import { METRICS_REGISTRY, MetricsModule } from '@fluojs/metrics';
import { Registry } from '@fluojs/metrics/integration';
import { FluoFactory } from '@fluojs/runtime';

const registry = new Registry();

@Module({
  imports: [MetricsModule.forRoot({ http: true })],
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  providers: [{ provide: METRICS_REGISTRY, useValue: registry }],
});
```

`Registry` is re-exported by `@fluojs/metrics/integration`, so this setup needs no direct `prom-client` dependency. Create application collectors through the `MetricsService` pattern above.

Shared registries reuse framework-owned `http_requests_total`, `http_errors_total`, and `http_request_duration_seconds` only when ownership, label schema, and effective instrumentation configuration match (`pathLabelMode`, exact `pathLabelNormalizer` reference, `unknownPathLabel`, ordered `durationHistogramBuckets`). Incompatible registrations fail fast. The same ownership and schema rule applies to `fluo_component_ready`, `fluo_component_health`, and `fluo_metrics_registry_mode`. Scrapes replace stale framework telemetry, use the latest active module registration, and restore the original Registry `metrics()` after the last registration closes. Application-defined duplicate names still fail fast. See the [shared registry detail guide](https://github.com/fluojs/fluo/blob/main/packages/metrics/docs/shared-registry.md) for collector compatibility and scrape ownership.

## Duplicate metric names still fail fast

Prometheus metric names must stay unique inside a registry. Shared-registry mode keeps that behavior intact instead of silently shadowing metrics. If an application predefines a built-in HTTP collector or platform telemetry gauge name, `MetricsModule.forRoot()` rejects the collision instead of reusing an app-owned collector.
