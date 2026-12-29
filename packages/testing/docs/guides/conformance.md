# Conformance and portability harnesses

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./conformance.ko.md)

Use subpaths like `@fluojs/testing/platform-conformance`, `@fluojs/testing/platform-shell-lifecycle-conformance`, `@fluojs/testing/http-adapter-portability`, and `@fluojs/testing/web-runtime-adapter-portability` when authoring framework-facing platform packages.

**Breaking migration:** replace each `create*Harness` free-factory import with its harness class from the same subpath and call its static `create(options)` method. Options, assertions, and cleanup contracts stay unchanged; no free-factory aliases remain.

| Subpath | Construction |
| --- | --- |
| `platform-conformance` | `PlatformConformanceHarness.create(options)` |
| `platform-shell-lifecycle-conformance` | `PlatformShellLifecycleConformanceHarness.create(options)` |
| `http-adapter-portability` | `HttpAdapterPortabilityHarness.create(options)` |
| `web-runtime-adapter-portability` | `WebRuntimeHttpAdapterPortabilityHarness.create(options)` |
| `fetch-style-websocket-conformance` | `FetchStyleWebSocketConformanceHarness.create(options)` |

Use `PlatformShellLifecycleConformanceHarness.create({ createShell })` to verify every active `start()` / `stop()` overlap rejects with `PlatformLifecycleConflictError`, callback reentry remains conflict-safe before and after arbitrary awaits, and callers can retry after a failed transition settles. Keep component-level checks in `PlatformConformanceHarness.create(...).assertAll()`; the PlatformShell lifecycle contract is intentionally a separate harness.

Portability harness cleanup is part of the contract: if setup, `listen()`, a run callback that surfaces a partial app, or an assertion fails after an app has been bootstrapped, the harness closes that partial app. If `app.close()` fails, the harness reports that cleanup failure, and when setup or an assertion already failed it raises an aggregate error that preserves both the original failure and the cleanup failure.

`HttpAdapterPortabilityHarness` and web-runtime portability harness methods are the public adapter contract checks. Prefer focused assertions such as `assertSupportsCustomHttpRouteMethods()`, `assertPreservesMalformedCookieValues()`, `assertSupportsSseStreaming()`, `assertPreservesRawBodyForJsonAndText()`, `assertPreservesExactRawBodyBytesForByteSensitivePayloads()`, `assertExcludesRawBodyForMultipart()`, `assertDefaultsMultipartTotalLimitToMaxBodySize()`, `assertSettlesStreamDrainWaitOnClose()`, `assertReportsConfiguredHostInStartupLogs()`, `assertReportsHttpsStartupUrl(...)`, and `assertRemovesShutdownSignalListenersAfterClose()` instead of hand-rolled equivalents.

Use `assertSupportsCustomHttpRouteMethods()` to prove that the adapter executes body-bearing `QUERY` and representative `PURGE` routes through its real listener or fetch dispatch seam. The assertion keeps `CONNECT` outside ordinary routing conformance and does not require custom methods to use a native route handoff.

Use `assertPreservesExactRawBodyBytesForByteSensitivePayloads()` when an HTTP adapter must prove `rawBody` keeps byte-sensitive payload bytes intact across runtimes.

Use `assertSupportsHttpErrorRepresentations()` to prove JSON, HTML, `HEAD`, unsupported `Accept`
406, and already-committed response behavior. Network harnesses adapt the shared
`NetworkHttpErrorRepresentationBootstrapOptions`; fetch-style harnesses adapt
`WebHttpErrorRepresentationBootstrapOptions`. Supply `createErrorRepresentationBootstrapOptions`
when an adapter's bootstrap type contains additional required fields—the typed builder receives only
the common fixture fields and returns that adapter's complete bootstrap options without casts.
Use `assertDoesNotCommitAbortedHttpErrorRepresentations()` to start an HTML provider, abort through
the adapter's native request surface, and prove that neither the provider result nor canonical JSON
fallback is written after cancellation.
