# @fluojs/metrics

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Prometheus metrics exposure for fluo applications, including framework-aware HTTP metrics and platform telemetry.

<a id="when-to-use"></a>

## Overview

- when your app should expose a `/metrics` endpoint for Prometheus-compatible scraping
- when HTTP latency and request counts should be instrumented without hand-written middleware
- when application telemetry should stay aligned with fluo readiness and health state

## Installation

```bash
pnpm add @fluojs/metrics
```

## Requirements

`@fluojs/metrics` requires Node.js `^24.11.0 || ^26.0.0` as its package-owned support contract.

## Quick Start

This module registration fragment belongs in an existing HTTP app. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for the server entrypoint and decorator configuration. Protect `/metrics` separately at the deployment boundary as described in [endpoint protection](./docs/guides/endpoint.md).

```ts
import { MetricsModule } from '@fluojs/metrics';
import { Module } from '@fluojs/core';

@Module({
  imports: [MetricsModule.forRoot({ http: true })],
})
class AppModule {}
```

`MetricsModule.forRoot()` exposes `GET /metrics` by default. Pass `http: true` (or an `http` options object) when you want the module to install HTTP request instrumentation middleware. When HTTP instrumentation is enabled, the module records request totals, error counts, and request duration. For production deployments, make the scrape endpoint boundary explicit: either disable it with `path: false` until a platform-level proxy is in place, or attach dedicated endpoint middleware.

The scrape endpoint returns the active `prom-client` registry output with that registry's Prometheus content type. `MetricsModule.forRoot()` creates an isolated registry for each application bootstrap; reusing the same dynamic module class for another bootstrap receives fresh isolated metrics state. Configure `METRICS_REGISTRY` at bootstrap only when framework metrics and application-defined metrics intentionally share one scrape surface. The former `registry` module option is removed: migrate each independent application by supplying its own bootstrap provider.

## Core APIs

`MetricsModule.forRoot` · `MetricsService` · `METRICS_REGISTRY` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

`GET /metrics` is exposed by default. HTTP request instrumentation is opt-in.

## Public Responsibilities

| Surface | Responsibility | Boundary |
| --- | --- | --- |
| `MetricsModule.forRoot(...)` | Wires the Prometheus scrape endpoint, default metrics, optional HTTP instrumentation, platform telemetry, and registry ownership. | `provider` currently accepts only `'prometheus'`; `path: false` disables the scrape route and route-scoped endpoint middleware. |
| `MetricsService` | Application-facing facade for custom `Counter`, `Gauge`, and `Histogram` metrics on the active registry, plus `getRegistry()` for deliberate advanced registry sharing. | `MetricsService` is non-global: inject it from a module that directly imports a `MetricsModule.forRoot(...)` registration or imports a module that re-exports `MetricsService`; unrelated sibling modules do not receive it automatically. Use collector helpers for business/application metrics. Use `getRegistry()` only when an integration must hand the active `prom-client` Registry to code that cannot receive `METRICS_REGISTRY` at bootstrap. |
| `METRICS_REGISTRY` | Bootstrap provider token for a shared `prom-client` Registry. | Supply it only through `FluoFactory.create(..., { providers })`; it is the sole shared-registry input. |
| `Registry` | `prom-client`'s `Registry` constructor re-exported by `@fluojs/metrics/integration` for shared-registry setups. | It is the same Prometheus registry implementation; duplicate metric names still fail according to Prometheus semantics. |
| `METER_PROVIDER` / `PrometheusMeterProvider` / meter types | Low-level meter bridge for first-party package integrations that need a provider token or backend-neutral counter/gauge/histogram facade. | Application code usually does not need this token unless it is composing package-level integrations; the only bundled provider backend today is Prometheus. |
| `middleware` | Module-level middleware that participates in the module middleware chain after framework HTTP metrics and endpoint-scoped middleware. | It is not route-scoped; use `endpointMiddleware` when only the scrape route should be protected. |
| `endpointMiddleware` | Class-based `@fluojs/http` middleware constructors bound only to the configured scrape endpoint. | Ignored only when `path: false`; any string `path`, including `''`, remains an active endpoint path. Functions or global middleware declarations are outside this option's contract. |

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="normalize-http-path-labels"></a><a id="custom-path-label-normalization"></a><a id="configure-http-duration-histogram-buckets"></a>[Normalize HTTP path labels](./docs/guides/http.md)
- <a id="protect-or-disable-the-metrics-endpoint"></a>[Protect or disable the metrics endpoint](./docs/guides/endpoint.md)
- <a id="create-custom-metrics-once-and-reuse-them"></a><a id="share-one-registry-for-framework-and-app-metrics"></a><a id="duplicate-metric-names-still-fail-fast"></a>[Create custom metrics once and reuse them](./docs/guides/registry.md)
- <a id="runtime-platform-telemetry"></a><a id="runtime-platform-telemetry-scrape-contract"></a><a id="disable-default-process-and-node-metrics"></a>[Runtime platform telemetry](./docs/guides/telemetry.md)
- <a id="public-api"></a><a id="operational-defaults"></a><a id="compatible-duplicate-copies"></a>[Public API](./docs/reference/api.md)
- [Shared registry](./docs/shared-registry.md)

## Related Packages

- `@fluojs/http`: contributes the request lifecycle that HTTP metrics observe
- `@fluojs/runtime`: provides platform state used by runtime telemetry gauges
- `@fluojs/terminus`: commonly paired with metrics for ops visibility

<a id="example-sources"></a>

## Examples

- `integration-apps/ops-metrics-terminus/src/app.ts`
- `packages/metrics/src/metrics-module.test.ts`
