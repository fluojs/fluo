# 적합성 및 이식성 하니스

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./conformance.md)

프레임워크 지향 플랫폼 패키지를 작성할 때는 `@fluojs/testing/platform-conformance`, `@fluojs/testing/platform-shell-lifecycle-conformance`, `@fluojs/testing/http-adapter-portability`, `@fluojs/testing/web-runtime-adapter-portability` 같은 서브패스를 사용해 적합성 및 이식성 검증을 수행합니다.

**Breaking migration:** 각 `create*Harness` free-factory import를 같은 subpath의 harness class로 바꾸고 static `create(options)` 메서드를 호출하세요. Option, assertion, cleanup 계약은 그대로 유지되며 free-factory alias는 남지 않습니다.

| Subpath | Construction |
| --- | --- |
| `platform-conformance` | `PlatformConformanceHarness.create(options)` |
| `platform-shell-lifecycle-conformance` | `PlatformShellLifecycleConformanceHarness.create(options)` |
| `http-adapter-portability` | `HttpAdapterPortabilityHarness.create(options)` |
| `web-runtime-adapter-portability` | `WebRuntimeHttpAdapterPortabilityHarness.create(options)` |
| `fetch-style-websocket-conformance` | `FetchStyleWebSocketConformanceHarness.create(options)` |

`PlatformShellLifecycleConformanceHarness.create({ createShell })`는 active `start()` / `stop()` overlap 전체가 `PlatformLifecycleConflictError`로 reject되는지, callback reentry가 synchronous 시점과 임의의 await 이후에도 conflict-safe한지, 실패한 transition이 settle된 뒤 호출자가 retry할 수 있는지 검증합니다. 컴포넌트 수준 검사는 `PlatformConformanceHarness.create(...).assertAll()`에 유지하세요. PlatformShell lifecycle 계약은 의도적으로 별도 harness입니다.

이식성 하니스의 cleanup도 계약에 포함됩니다. 앱이 bootstrap된 뒤 setup, `listen()`, partial app을 노출한 run callback, assertion이 실패하면 하니스는 해당 partial app을 닫습니다. `app.close()`가 실패하면 하니스는 cleanup 실패를 보고하며, setup 또는 assertion이 이미 실패한 경우에는 원래 실패와 cleanup 실패를 모두 보존하는 aggregate error를 발생시킵니다.

`HttpAdapterPortabilityHarness`와 web-runtime portability harness 메서드는 공개 어댑터 계약 체크입니다. 직접 같은 검증을 다시 만들기보다 `assertSupportsCustomHttpRouteMethods()`, `assertPreservesMalformedCookieValues()`, `assertSupportsSseStreaming()`, `assertPreservesRawBodyForJsonAndText()`, `assertPreservesExactRawBodyBytesForByteSensitivePayloads()`, `assertExcludesRawBodyForMultipart()`, `assertDefaultsMultipartTotalLimitToMaxBodySize()`, `assertSettlesStreamDrainWaitOnClose()`, `assertReportsConfiguredHostInStartupLogs()`, `assertReportsHttpsStartupUrl(...)`, `assertRemovesShutdownSignalListenersAfterClose()`처럼 초점이 분명한 assertion을 사용하세요.

Adapter가 body-bearing `QUERY`와 대표 `PURGE` route를 real listener 또는 fetch dispatch seam으로 실행하는지 증명하려면 `assertSupportsCustomHttpRouteMethods()`를 사용하세요. 이 assertion은 `CONNECT`를 일반 routing conformance 범위 밖에 두며 custom method에 native route handoff를 요구하지 않습니다.

HTTP 어댑터가 런타임 전반에서 `rawBody`의 byte-sensitive payload byte를 그대로 보존하는지 증명해야 할 때는 `assertPreservesExactRawBodyBytesForByteSensitivePayloads()`를 사용하세요.

JSON, HTML, `HEAD`, unsupported `Accept` 406, already-committed response 동작을 증명하려면
`assertSupportsHttpErrorRepresentations()`를 사용하세요. Network harness는 shared
`NetworkHttpErrorRepresentationBootstrapOptions`를 adapt하고 fetch-style harness는
`WebHttpErrorRepresentationBootstrapOptions`를 adapt합니다. Adapter bootstrap type에 추가 required field가
있다면 `createErrorRepresentationBootstrapOptions`를 제공하세요. Typed builder는 common fixture field만 받아 cast
없이 해당 adapter의 complete bootstrap option을 반환합니다.
`assertDoesNotCommitAbortedHttpErrorRepresentations()`는 HTML provider를 시작한 뒤 adapter의 native request
surface를 통해 abort하고, cancellation 이후 provider result와 canonical JSON fallback 어느 쪽도 write되지 않음을
증명합니다.
