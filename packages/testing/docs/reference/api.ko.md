# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

- **루트 패키지**: `Test.createTestingModule(...)`, `Test.createApp(...)`, 모듈 introspection 헬퍼, `ShallowMocked<T>`를 포함한 공용 app/module 테스트 타입
- **서브패스**: `@fluojs/testing/module`, `@fluojs/testing/http`, `@fluojs/testing/mock` (`ShallowMocked<T>` 포함), `@fluojs/testing/types` (`ShallowMocked<T>` 포함)
- **하니스 서브패스**: `platform-conformance`, `platform-shell-lifecycle-conformance`, `http-adapter-portability`, `web-runtime-adapter-portability`, `fetch-style-websocket-conformance`. HTTP portability harness는 adapter-owned bootstrap typing을 위해 `assertSupportsConditionalRequests()`, `assertSupportsCustomHttpRouteMethods()`, `assertSupportsSingleByteRanges()`, `assertSupportsHttpErrorRepresentations()`, `assertDoesNotCommitAbortedHttpErrorRepresentations()`, `assertSupportsPortableResponseCookies()`, `createConditionalRequestBootstrapOptions`, `createErrorRepresentationBootstrapOptions`, `NetworkHttpErrorRepresentationBootstrapOptions`, `WebHttpErrorRepresentationBootstrapOptions`를 노출합니다.
- **Decorator 도구 지원**: `@fluojs/vite`의 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`

실제 Node.js 리스너에서 `HttpAdapterPortabilityHarness.assertSupportsCustomHttpRouteMethods()`를 실행할 때는 Node.js `^24.11.0 || ^26.0.0`을 사용하세요. 이는 본문이 있는 RFC `QUERY` 요청을 검증한 범위이며 패키지 전체에 적용되는 `engines.node` 요구 사항이 아닙니다. 가상 요청과 fetch 기반 하니스에는 이 리스너가 필요하지 않습니다.
