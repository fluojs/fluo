# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

- **Root package**: `Test.createTestingModule(...)`, `Test.createApp(...)`, module introspection helpers, and shared app/module testing types including `ShallowMocked<T>`
- **Subpaths**: `@fluojs/testing/module`, `@fluojs/testing/http`, `@fluojs/testing/mock` (including `ShallowMocked<T>`), and `@fluojs/testing/types` (including `ShallowMocked<T>`)
- **Harness subpaths**: `platform-conformance`, `platform-shell-lifecycle-conformance`, `http-adapter-portability`, `web-runtime-adapter-portability`, `fetch-style-websocket-conformance`. The HTTP portability harnesses expose `assertSupportsConditionalRequests()`, `assertSupportsCustomHttpRouteMethods()`, `assertSupportsSingleByteRanges()`, `assertSupportsHttpErrorRepresentations()`, `assertDoesNotCommitAbortedHttpErrorRepresentations()`, `assertSupportsPortableResponseCookies()`, `createConditionalRequestBootstrapOptions`, `createErrorRepresentationBootstrapOptions`, `NetworkHttpErrorRepresentationBootstrapOptions`, and `WebHttpErrorRepresentationBootstrapOptions` for adapter-owned bootstrap typing.
- **Decorator tooling**: `@fluojs/vite` with `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`

Use Node.js `^24.11.0 || ^26.0.0` for `HttpAdapterPortabilityHarness.assertSupportsCustomHttpRouteMethods()` against a real Node.js listener. This is the verified range for body-bearing RFC `QUERY` requests, not a package-wide `engines.node` requirement. Virtual requests and fetch-based harnesses do not require that listener.
