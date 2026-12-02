<!-- packages: @fluojs/http, @fluojs/core, @fluojs/di, @fluojs/platform-fastify -->
# 네이티브 HTTP 요청과 응답 매핑

[English](./custom-http-adapter.md)

파싱한 라우트 경로와 원본 URL을 구분하고 원본 요청도 보존하세요. 어댑터는 쿠키를 채워야 합니다. 아래 `cookies: {}`는 쿠키 없는 요청을 나타낼 뿐 production parser가 아닙니다.

```ts
const request = { path: url.pathname, raw: req, cookies: {}, params: {}, query, headers: req.headers };
```

명시한 상태 코드와 네이티브 응답의 기본값은 다릅니다. 다음은 응답 wrapper의 메서드입니다. `redirect`는 응답을 두 번 쓰지 않고 상태와 `location` 헤더를 설정합니다.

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

이 조각만으로 어댑터가 완성되지 않습니다. 본문 크기 제한, 취소, 스트리밍 정리를 구현하고 [portability suite](../contracts/platform-conformance-authoring-checklist.ko.md)를 실행하세요.

`HttpAdapterPortabilityHarness.create`에 어댑터의 bootstrap 및 run 함수를 전달해 `harness`를 생성합니다. 오류 fixture에 `createErrorRepresentationBootstrapOptions`를 제공하고 인증서는 테스트용으로만 사용하세요.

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
