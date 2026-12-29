# Canonical HTTP Factory

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http-factory.md)

<a id="주요-패턴"></a>

`FluoFactory.create(AppModule, { adapter })` → `app.listen()` → `app.close()`가 유일한 HTTP 생성 경로입니다. `logger`는 전달한 객체 자체를 `APPLICATION_LOGGER`로 등록하며 생략하면 portable console logger를 사용합니다. Factory가 설정된 CORS → global prefix/exclusion → 기본 security headers → 호출자 middleware를 조합하고, module middleware는 route matching 뒤에 실행됩니다. CORS/prefix는 기본 off, security headers는 기본 on이며 `securityHeaders: false`로 끕니다.

Readiness/listen/시작 로그/host 등록 실패는 `close('bootstrap-failed')`로 확보 자원을 정리하고 최초 오류를 보존합니다. 다시 시작하려면 새 앱을 만드세요. `shutdownRegistration`은 host가 전달하는 선택적 callback이며 listen 뒤에만 실행됩니다. 생략하거나 listen 전에 close하면 signal을 설치하지 않습니다. Node에서는 `@fluojs/platform-nodejs`의 `createNodeShutdownSignalRegistration()`을 전달하세요.

Signal 해제는 한 번 시도하고 실패해도 runtime teardown을 계속합니다. 동시·이후 close는 해제 실패를 공유하며 다른 teardown 실패와 aggregate합니다. Runtime 자원 정리가 끝나면 signal 해제 실패가 있어도 `state`는 `closed`입니다. `app.get(PublicToken<T>)`는 `Promise<T>`를 추론하고 shutdown 시작 전후 admission을 확인합니다. 일반 요청은 `app.dispatch()`를 사용하세요. `container`와 `dispatcher`의 직접 접근은 동일한 gate를 제공하지 않는 저수준 integration surface입니다.

[HTTP Factory migration](../../../../docs/getting-started/migrate-http-factory.ko.md)과 [lifecycle 계약](../../../../docs/architecture/lifecycle-and-shutdown.ko.md)을 참고하세요.
