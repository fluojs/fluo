# @fluojs/terminus

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

The shared health/readiness root omits `engines.node`. Node-only memory/disk checks remain opt-in through `@fluojs/terminus/node` on Node.js `^24.11.0 || ^26.0.0`; database and Redis indicators retain their driver-specific requirements.
<!-- fluo-terminus-contract: registration=application-owned-TerminusModule.forRoot;health=aggregated-diagnostics;ready-admission=binary;ready-body=ready|starting|unavailable;default-liveness=absent;unhealthy-status=503;route-protection=path-scoped-external-boundary;indicator-readiness=opt-out;readiness-checks=additive -->

Health indicator toolkit for fluo applications. `@fluojs/terminus` layers on top of runtime health/readiness endpoints to provide dependency-aware status reporting.

The canonical contract is [Health and Readiness](../../docs/contracts/health-and-readiness.md). This README retains installation and essential package APIs and summarizes that Docs-owned contract; the sentinel above remains a checked summary. For startup, close order, and resource ownership, follow [Lifecycle & Shutdown](../../docs/architecture/lifecycle-and-shutdown.md).

Node listener helpers now belong to `@fluojs/platform-nodejs`, not `@fluojs/runtime/node`. This package boundary change does not alter Terminus registration or readiness: `TerminusModule.forRoot(...)` remains application-owned, `/health` aggregates diagnostics, and `/ready` admits traffic only when readiness succeeds.

<a id="when-to-use"></a>

## Overview

- When you need to monitor external dependencies (databases, Redis, APIs) as part of your application's health status.
- When you want a structured JSON health report that aligns with standard monitoring patterns.
- When you need your `/ready` check to leave rotation while required downstream readiness signals are unavailable.

## Installation

```bash
pnpm add @fluojs/terminus
```

Install optional peers only for the indicator provider seams you enable:

```bash
pnpm add @fluojs/redis ioredis
pnpm add @fluojs/prisma @prisma/client
pnpm add @fluojs/drizzle drizzle-orm
```

## Quick Start

Import `TerminusModule.forRoot()` to register health indicators.

```typescript
import { Module } from '@fluojs/core';
import { HttpHealthIndicator, TerminusModule } from '@fluojs/terminus';
import { MemoryHealthIndicator } from '@fluojs/terminus/node';

@Module({
  imports: [
    TerminusModule.forRoot({
      indicators: [
        HttpHealthIndicator.create({ key: 'upstream-api', url: 'https://example.com/health' }),
        MemoryHealthIndicator.create({ key: 'memory', heapUsedThresholdRatio: 0.9 }),
      ],
    }),
  ],
})
class AppModule {}
```

## Core APIs

`TerminusModule.forRoot` · `TerminusHealthService.check` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Provide indicator dependencies through imports or global providers. A missing named Redis token fails bootstrap.

## NestJS Migration Boundaries

When migrating from `@nestjs/terminus`, treat `TerminusModule.forRoot(...)` as the primary fluo API. fluo does not model controller-level `@HealthCheck()` methods that call `HealthCheckService.check([...])` as the main application contract. You can still call `TerminusHealthService.check()` directly from tests or custom application code, but production endpoint registration should keep indicators and readiness hooks in module options so the runtime `/health` and `/ready` routes include platform diagnostics consistently.

Terminus also does not create a separate process-only liveness route by default. The default route model remains `GET /health` for aggregated diagnostics and `GET /ready` for binary readiness with HTTP `200` or `503`. If your deployment requires a narrow process liveness probe, define that probe at the application or deployment layer instead of assuming Terminus will add a NestJS-style extra route. These runtime-owned routes explicitly reject a NestJS controller's `@HealthCheck()` or `@UseGuards()` metadata; protect them with path-scoped application or adapter middleware, network policy, or a deployment-owned probe boundary.

Runtime-specific indicators are split by subpath. Use `@fluojs/terminus/node` for Node.js memory and disk checks, and use `@fluojs/terminus/redis` for Redis checks. Prisma and Drizzle provider helpers resolve token-only DI seams so the root package stays import-safe when those optional peers are absent, and Node disk filesystem access stays lazy so applications opt into runtime-specific probes explicitly.

## Compatible service copies

`TerminusHealthService` supports compatible-copy class injection. Explicit indicator imports and providers remain required.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="built-in-indicators"></a><a id="di-backed-indicators"></a><a id="composing-di-backed-indicators-with-dependency-modules"></a>[Built-in Indicators](./docs/guides/indicators.md)
- <a id="endpoint-middleware"></a><a id="readiness-participation"></a>[Endpoint Middleware](./docs/guides/endpoints.md)
- <a id="public-api-overview"></a><a id="terminusmodule"></a><a id="terminushealthservice"></a><a id="healthindicator"></a><a id="direct-helpers-and-tokens"></a><a id="fluojsterminusredis"></a><a id="fluojsterminusnode"></a><a id="healthcheckerror"></a>[Public API](./docs/reference/api.md)
- <a id="execution-guardrails"></a><a id="failure-semantics"></a>[Execution Guardrails](./docs/concepts/failures.md)

## Related Packages

- `@fluojs/metrics`: Often used together for observability.
- `@fluojs/prisma` / `@fluojs/drizzle` / `@fluojs/redis`: Peer dependencies for specific indicators.

<a id="example-sources"></a>

## Examples

- `integration-apps/ops-metrics-terminus/src/app.ts`: End-to-end integration of health and metrics.
- `packages/terminus/src/health-check.test.ts`: Demonstrates aggregation and assertion flow.
