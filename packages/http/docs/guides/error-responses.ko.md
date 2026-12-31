# HTTP Error Representations

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./error-responses.md)

Canonical JSON이 default error response로 유지된다. Browser request에 API client 동작을 바꾸지 않고 complete
error/not-found document를 제공하려면 runtime bootstrap에 optional application-owned HTML provider를 등록한다.

```ts
import type { HttpErrorRepresentationOptions } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const errorRepresentation = {
  html: {
    canRender({ request }) {
      return request.method === 'GET' || request.method === 'HEAD';
    },
    render({ json }) {
      return `<!doctype html><main>${json.error.status}: ${escapeHtml(json.error.message)}</main>`;
    },
  },
} satisfies HttpErrorRepresentationOptions;

const app = await FluoFactory.create(AppModule, {
  errorRepresentation,
});
```

HTTP가 representation selection 전에 outcome을 분류한다. `isHttpException(...)`은 버전이 있는 HTTP 소유자 규약과 status, details, 공통 오류 필드를 검증하므로 호환되는 same-realm 중복 패키지 사본도 status와 JSON/HTML representation을 유지한다. 일반 유사 객체와 호환되지 않는 규약 버전은 처리되지 않은 server error로 남는다. Route miss는 기존 404 outcome이 되고 middleware,
DTO binding/validation, guard, interceptor, handler의 uncommitted `HttpException`은 같은 seam을 사용한다.
Provider는 classified exception, canonical `ErrorResponse`, request, optional matched handler, request id, active
request-scope container를 받는다. `FrameworkResponse`는 받지 않으므로 status, header, `HEAD`, abort, commit
ownership은 dispatcher에 남는다.

Provider return value는 application이 책임지는 trusted HTML이다. fluo는 이를 escape하거나 sanitize하지 않는다.
예제의 `json.error.message`처럼 request-derived 또는 error-derived value를 interpolation 전에 모두 HTML escape하거나,
text-node contract가 해당 escape를 수행하는 rendering framework를 사용해야 한다.

`Accept` negotiation은 deterministic하다. `Accept`가 없거나 wildcard/tie이면 JSON을 선택하고 quality와
specificity가 `application/json`과 available `text/html` 사이를 선택하며 unsupported range는 canonical JSON
406을 만든다. `canRender(...)`로 application 또는 matched handler별 HTML availability를 제한할 수 있다.
`canRender(...)`를 기다리는 동안 요청이 취소되거나 다른 경로에서 응답을 커밋하면
검사가 끝나도 HTTP는 `render(...)`와 `send(...)`를 호출하지 않는다.
성공·오류 응답은 [Accept 헤더 파싱 규칙](./content-negotiation.ko.md)을 공유한다. 잘못된 range
(`text/html/garbage`, `*/html` 등)와 quality (`q=0x1`, `q=0.1234`, `q=1.0000`,
누락된 값, 같은 값이더라도 중복된 `q` 등)는 각각 무시하며 같은 field의 유효한 alternative는
계속 참여한다. Quality는 `0`부터 `1`까지 소수점 이하 세 자리 이하의 RFC qvalue를 사용하고
`q=0.`과 `q=1.`도 유효하다. 유효한 acceptable offer가 남지 않으면 HTTP는 `Vary: Accept`와
함께 canonical JSON `406 NOT_ACCEPTABLE`을 반환하며, 잘못된 HTML 입력만 있으면
`canRender(...)`와 `render(...)`를 호출하지 않는다.
정확히 GET `Accept: application/vnd.fluo.react-navigation+json;v=2`의 error는 HTML을 조회하지 않고
canonical JSON으로 원래 HTTP status(401/403/404 포함)를 유지한다. Successful navigation payload나
public prefetch grant가 아니다. 다른 method/version과 거절된 quality range는 기존 negotiation 및
406 동작을 유지한다.
Provider failure는 원래 canonical JSON outcome으로 한 번만 fallback하며 committed 또는 aborted request는
다시 쓰지 않는다. Response writer `send(...)` 또는 stream/write failure는 그대로 propagate하며 두 번째 canonical
JSON write를 시작하지 않는다. HTTP가 `Accept`를 추가할 때 기존 native `Vary` 값도 보존한다. Successful-route
`@Produces(...)` metadata는 error representation을 제어하지 않는다. 전체 phase/fallback 계약은
[HTTP error representation decision](../../../../docs/architecture/http-error-representations.ko.md)을 참고한다.

Progressive form에서는 정확히 `Accept: application/vnd.fluo.form+json;v=1`을 보내는 POST만
독립적인 form v1 protocol을 선택합니다. 의도적인 domain validation 거부에는
`HttpFormRejection.create({ fieldErrors, formErrors })`를 던지세요. 명시적이고 크기가 제한된
안전한 메시지를 담은 status-400 exception을 생성합니다. `HttpFormErrors`는 readonly
`fieldErrors: Readonly<Record<string, readonly string[]>>`와 `formErrors: readonly string[]`을
포함합니다.

실제 DTO validation failure에는 `HttpFormRepresentationProvider`로
`errorRepresentation.form.project`를 구성하세요.
`project(context: HttpErrorRepresentationContext)`는 동기 또는 비동기로
`HttpFormErrors | undefined` 또는 `Promise<HttpFormErrors | undefined>`를 반환합니다.
HTTP가 소유한 context에는 분류된 error, canonical JSON, request, 활성 request-scope container,
선택적 handler/request id가 있고 response writer는 없습니다. `HttpErrorRepresentationOptions`는
여전히 `html`을 필수로 요구하므로 form-only options object를 전달하지 말고 위 예제의 HTML
provider와 함께 `form`을 추가하세요.

HTTP는 협상된 validation의 원래 status를 유지합니다. 임의의 400/422를 자동으로 typed
validation으로 분류하지 않습니다. 일반 error나 누락, undefined, 잘못된 형태, 크기 초과,
예외 발생 projection은 canonical JSON을 유지합니다. 허용 목록의 비밀이 아닌 field/form
메시지만 작성하세요. 제출 값, exception body, credential, stack을 공개하면 안 됩니다.
Projection은 field key 최대 32개, field/form당 메시지 최대 8개, 메시지당 최대 256자를 허용하며
애플리케이션이 직접 작성한 메시지에 대한 책임은 애플리케이션에 있습니다. Native submission,
negotiation, 안전한 정보 공개는
[progressive forms contract](../../../../docs/contracts/react-progressive-forms.ko.md)를 참고하세요.
