<!-- packages: @fluojs/http, @fluojs/core, @fluojs/di, @fluojs/platform-fastify -->
# Mapping a native HTTP exchange

[한국어](./custom-http-adapter.ko.md)

Keep the parsed route path distinct from the original URL and retain the native request. An adapter must populate cookies; `cookies: {}` below illustrates a request with no cookies, not a production parser.

```ts
const request = { path: url.pathname, raw: req, cookies: {}, params: {}, query, headers: req.headers };
```

An explicit status differs from the native response's default. The following methods belong on the response wrapper; `redirect` sets the status and `location` header without writing a second response.

```ts
const response = {
  statusSet: false,
  setStatus(code) {
    this.statusSet = true;
    res.statusCode = code;
  },
  redirect(status, location) {
    this.setStatus(status);
    res.setHeader('location', location);
  },
};
```

These fragments are not a complete adapter: enforce body limits, preserve cancellation and streaming cleanup, and run the [portability suite](../contracts/platform-conformance-authoring-checklist.md).

Construct `harness` with `HttpAdapterPortabilityHarness.create` and the adapter's bootstrap and run functions. Provide `createErrorRepresentationBootstrapOptions` for error fixtures. Use a test-only certificate pair:

```ts
describe('MyCustomAdapter Portability', () => {
  it('custom methods', () => harness.assertSupportsCustomHttpRouteMethods());
  it('byte ranges', () => harness.assertSupportsSingleByteRanges());
  it('error representations', () => harness.assertSupportsHttpErrorRepresentations());
  it('aborted errors', () => harness.assertDoesNotCommitAbortedHttpErrorRepresentations());
  it('malformed cookies', () => harness.assertPreservesMalformedCookieValues());
  it('response cookies', () => harness.assertSupportsPortableResponseCookies());
  it('raw JSON and text', () => harness.assertPreservesRawBodyForJsonAndText());
  it('exact bytes', () => harness.assertPreservesExactRawBodyBytesForByteSensitivePayloads());
  it('multipart raw body', () => harness.assertExcludesRawBodyForMultipart());
  it('multipart limit', () => harness.assertDefaultsMultipartTotalLimitToMaxBodySize());
  it('SSE', () => harness.assertSupportsSseStreaming());
  it('close during drain', () => harness.assertSettlesStreamDrainWaitOnClose());
  it('startup host', () => harness.assertReportsConfiguredHostInStartupLogs());
  it('TLS URL', () => harness.assertReportsHttpsStartupUrl({ cert: TEST_TLS_CERTIFICATE, key: TEST_TLS_PRIVATE_KEY }));
  it('signal cleanup', () => harness.assertRemovesShutdownSignalListenersAfterClose());
});
```
