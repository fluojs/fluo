# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### `TerminusModule`

- `static forRoot(options: TerminusModuleOptions): ModuleType`
  - Main entry point for registering indicators and providers.
  - Options include `imports`, `indicators`, `indicatorProviders`, `readinessChecks`, `execution.indicatorTimeoutMs`, and `path`.

### `TerminusHealthService`

- `check(): Promise<HealthCheckReport>`
  - Runs the currently registered indicators and returns the aggregated report.
- `isHealthy(): Promise<boolean>`
  - Returns whether the current aggregated report is fully healthy.
- `isReady(): Promise<boolean>`
  - Returns whether every indicator participating in readiness currently reports `up`.

### `HealthIndicator`

- `readiness?: boolean`
  - Controls whether an indicator participates in `/ready`; it defaults to `true`. All bundled indicator option objects accept this setting.

### Direct helpers and tokens

- `runHealthCheck(...)`, `assertHealthCheck(...)`: Direct aggregation/testing helpers.
- `TERMINUS_HEALTH_INDICATORS`, `TERMINUS_INDICATOR_PROVIDER_TOKENS`: DI tokens for registered indicators and provider tokens. `TerminusModule.forRoot(...)` exports both tokens so downstream modules can inspect the composed indicator/provider-token set without rebuilding Terminus internals.
- Built-in indicators expose `XHealthIndicator.create()` for standalone objects. Prisma, Drizzle, and Redis also expose DI provider helpers for `indicatorProviders`; application registration still goes through `TerminusModule.forRoot(...)`.

### `@fluojs/terminus/redis`

- `RedisHealthIndicator.create()`, `createRedisHealthIndicatorProvider()`
  - Redis-specific indicator helpers are exported from the dedicated subpath so the root package stays import-safe without the optional Redis peer installed.
  - The provider resolves the default `@fluojs/redis` client token by default, or a named token when `clientName` is supplied, and reuses Redis platform status semantics for readiness diagnostics.

### `@fluojs/terminus/node`

- `MemoryHealthIndicator.create()`, `DiskHealthIndicator.create()`
  - Node-specific indicators are exported only from this dedicated subpath. Filesystem access for disk checks is lazy-loaded so importing the root package does not load Node filesystem modules at module initialization time.


### `HealthCheckError`

- Throw this error within custom indicators to signal a "down" state.
