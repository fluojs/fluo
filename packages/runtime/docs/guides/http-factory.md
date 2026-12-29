# Canonical HTTP Factory

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./http-factory.ko.md)

<a id="common-patterns"></a>

Use `FluoFactory.create(AppModule, { adapter })` → `app.listen()` → `app.close()` as the only HTTP creation path. `logger` registers the exact supplied object as `APPLICATION_LOGGER`; omission selects the portable console logger. Factory composes configured CORS → global prefix/exclusions → default security headers → caller middleware; module middleware follows route matching. CORS/prefix default off, security headers default on, and `securityHeaders: false` opts out.

Readiness/listen/startup-log/host-registration failures clean acquired resources through `close('bootstrap-failed')` and preserve the initiating error. Create a new app to start again. Optional `shutdownRegistration` is supplied by the host and runs only after listen. Omission or close before listen installs no signals. Node callers can supply `createNodeShutdownSignalRegistration()` from `@fluojs/platform-nodejs`.

Signal unregistration is attempted once and never skips runtime teardown on failure. Concurrent and later closes share its failure, aggregating with other teardown failures. Once runtime resources close, `state` is `closed` even if signal unregistration failed. `app.get(PublicToken<T>)` infers `Promise<T>` and checks admission around asynchronous resolution. Use `app.dispatch()` for ordinary requests; direct `container` and `dispatcher` access remains a low-level integration surface without that same gate.

See the [HTTP Factory migration](../../../../docs/getting-started/migrate-http-factory.md) and [lifecycle contract](../../../../docs/architecture/lifecycle-and-shutdown.md).
