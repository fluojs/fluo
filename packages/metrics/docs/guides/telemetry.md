# Runtime platform telemetry

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./telemetry.ko.md)

The module emits fluo-specific gauges that mirror the platform shell and registered component state.

- `fluo_component_ready`: `1` when a component is ready, otherwise `0`.
- `fluo_component_health`: `1` when a component is healthy, otherwise `0`.
- `fluo_metrics_registry_mode`: gauge value `1` with `mode="isolated"` when `MetricsModule.forRoot()` creates its registry, or `mode="shared"` when bootstrap supplies `METRICS_REGISTRY`. The label reports the effective registry ownership configuration selected during bootstrap; it does not infer registry sharing at scrape time.

The platform snapshot is refreshed during each registry scrape, including advanced `MetricsService.getRegistry().metrics()` scrape paths, and you can attach environment labels up front.

```ts
MetricsModule.forRoot({
  platformTelemetry: {
    env: 'production',
    instance: 'web-01',
  },
});
```

## Runtime platform telemetry scrape contract

Platform telemetry refreshes `fluo_component_ready` and `fluo_component_health` on each active registry scrape by resolving `PLATFORM_SHELL`, whether the scrape flows through the built-in `/metrics` controller or an advanced custom scraper using `MetricsService.getRegistry()`.

- If `PLATFORM_SHELL` is not registered, the scrape still succeeds and omits the platform telemetry series.
- If `PLATFORM_SHELL` becomes unavailable after the last successful scrape, stale `fluo_component_ready` and `fluo_component_health` series are removed before metrics are returned.
- If resolving `PLATFORM_SHELL` fails for any other reason, the scrape surfaces that failure instead of swallowing it.

## Disable default process and Node metrics

`defaultMetrics` defaults to `true`, so `MetricsModule.forRoot()` registers Prometheus default process and Node.js collectors once per registry unless you opt out.

```ts
MetricsModule.forRoot({
  defaultMetrics: false,
});
```
