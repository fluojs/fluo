# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

- `MetricsModule.forRoot(options)`
- `METRICS_REGISTRY`, the bootstrap-only token for an intentionally shared `Registry`
- `MetricsService`, including `counter(...)`, `gauge(...)`, `histogram(...)`, and `getRegistry()`
- `METER_PROVIDER`
- `PrometheusMeterProvider`
- Meter abstraction types: `MeterProvider`, `MeterCounter`, `MeterGauge`, and `MeterHistogram`
- `HttpMetricsMiddleware` and HTTP path-label option types
- Module options including `provider` (currently only `'prometheus'`), module-level `middleware`, and endpoint-scoped `endpointMiddleware`
- `Registry`, re-exported from `prom-client` by `@fluojs/metrics/integration`

### Operational defaults

- `path` defaults to `'/metrics'`, any string path including `''` exposes a scrape endpoint, and `path: false` disables the scrape endpoint entirely.
- When no bootstrap `METRICS_REGISTRY` provider is supplied, each application bootstrap owns a fresh isolated registry, `MetricsService`, meter provider, and telemetry collector set.
- Supply `METRICS_REGISTRY` only through `FluoFactory.create(..., { providers })`; an unrelated module provider with the same token does not configure metrics ownership.
- The scrape response uses the active registry's Prometheus content type and registry contents.
- `defaultMetrics` defaults to `true`, and `defaultMetrics: false` disables Prometheus default process and Node.js collectors for that registry.
- `endpointMiddleware` binds class-based route-scoped middleware only to the scrape endpoint; with HTTP instrumentation enabled, endpoint middleware failures are counted by the built-in HTTP collectors.
- HTTP metrics are installed only when `http: true` or an `http` options object is provided, and then default to template-normalized path labels.
- `http.durationHistogramBuckets` replaces the built-in HTTP request duration histogram buckets with explicit second-based boundaries.
- Built-in HTTP collectors are reused when module instances share one registry only if they are framework-owned, have the expected label schema, and use matching HTTP instrumentation configuration; platform telemetry gauges are reused only if they are framework-owned and have the expected label schema; custom application metric name collisions keep Prometheus' duplicate-name failure behavior.
- Shared Registry telemetry refresh remains installed while any owning metrics module is active and restores the original `metrics()` function after the last module closes.
- Raw path labels require `allowUnsafeRawPathLabelMode: true` and should stay limited to bounded internal routes.
- Platform telemetry is omitted only when `PLATFORM_SHELL` is genuinely missing; other resolution failures fail the scrape.
- Stale platform telemetry series are removed when `PLATFORM_SHELL` becomes unavailable after the last successful scrape or when a later module instance refreshes a reused registry with a different platform snapshot.

### Compatible duplicate copies

Compatible same-realm `@fluojs/metrics` copies recognize framework-owned HTTP collectors and default collectors already registered on the exact `Registry`. They reuse that registry-bound ownership metadata without sharing independent registries, application telemetry, or capability detection; platform capability detection remains separate from this contract. A real `Registry` from a compatible physical `prom-client` copy is accepted at the bootstrap provider boundary only after its full public Registry surface is validated before any collector or telemetry mutation; incomplete lookalikes are rejected.
