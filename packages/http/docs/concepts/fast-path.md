# Fast-path observability

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./fast-path.ko.md)

The dispatcher exposes fast-path observability for adapters and diagnostics through `FAST_PATH_ELIGIBILITY_SYMBOL`, `FAST_PATH_STATS_SYMBOL`, `formatFastPathStats(...)`, and `getDispatcherFastPathStats(...)`. Eligibility decisions belong to the dispatcher instance rather than the shared `HandlerMapping`: dispatchers may reuse one mapping with different middleware, observer, interceptor, binder, or adapter options without overwriting one another. `describeRoutes()` exposes frozen eligibility snapshots on its cloned descriptors, and dispatcher statistics plus their route entries are frozen observability values.

When the sole application middleware is an unmodified framework-created security
headers instance, the dispatcher can apply its headers directly and use an
otherwise eligible fast route without creating a request scope for those headers.
All header defaults, overrides and ordering remain unchanged. Other middleware,
including copied or modified instances, retains the normal chain. Request-scoped
dependencies, guards, interceptors and observers still require their usual path.
