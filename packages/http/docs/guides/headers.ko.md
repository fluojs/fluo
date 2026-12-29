# CORS origin variance

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./headers.md)

`createCorsMiddleware({ allowOrigin })`는 array 및 function 정책에서 모든 요청에
`Vary: Origin`을 설정합니다. 거부되거나 누락된 `Origin`, function이 `undefined` 또는
`"*"`를 반환하는 경우도 포함합니다. 인식된 `OPTIONS` preflight를 `next` 호출 없이
bodyless `204` 응답으로 보내기 전에도 같은 규칙을 적용합니다. 거부된 origin과
preflight가 아닌 `OPTIONS`를 포함한 나머지 요청은 `next`로 계속 진행하며, variance가
접근 권한을 부여하지는 않습니다. Array에서 거부한 origin과 function 결과가 `undefined`인
경우에는 `Access-Control-Allow-Origin`을 설정하지 않습니다. Function은 origin이 없을 때의
`undefined`를 포함해 요청 origin을 전달받으며, 반환값으로 allow-origin header를 선택합니다.

Wildcard가 아닌 static string 정책도 `Vary: Origin`을 설정합니다. 명시적인 `"*"`와
`allowOrigin` 생략은 Origin variance를 추가하지 않고 wildcard allow-origin 동작을 유지합니다.
기존 `Vary` 필드와 소문자 header 이름을 보존하고, `Origin`은 대소문자를 구분하지 않고
중복을 제거하며, 기존 `Vary: *`는 wildcard로 유지합니다. Credentials와 wildcard origin의
조합은 여전히 허용하지 않습니다. 실행 가능한 회귀 근거는 [`src/middleware/cors.test.ts`](../../src/middleware/cors.test.ts)와
[`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts)의 실제 listener CORS 테스트입니다.

## 이식 가능한 헤더 helper

미들웨어, versioning, DTO binding, controller 코드가 adapter가 넘긴 `string | string[] | undefined`
header 값을 납작하게 만들지 않으면서 case-insensitive lookup을 해야 하면
`getRequestHeader(request, name)`를 사용하세요.

응답 negotiation이나 cache 로직이 case variant를 중복하지 않고 `Vary` 필드를 추가해야 하거나,
comma list를 매번 수동으로 파싱하고 싶지 않거나, 기존 `Vary: *` contract를 실수로 확장하면 안
될 때는 `appendVaryHeader(response, ...fields)`를 사용하세요.

Adapter가 제공한 응답 header를 같은 방식으로 case-insensitive lookup하려면
`getResponseHeader(response, name)`와 `hasResponseHeader(response, name)`를 사용하세요. 두 helper는
원래의 `string | string[]` shape을 보존하고 header, body, status, commit state를 쓰지 않습니다.

`attachment` 또는 `inline` Content-Disposition field value는
`buildContentDisposition(disposition, filename)`으로 만드세요. 이 helper는 escape한 printable-ASCII
`filename` fallback과 deterministic RFC 8187 UTF-8 `filename*` 값을 함께 만들고, carriage return 또는
line feed가 있는 filename은 header value를 반환하기 전에 reject합니다.

```ts
import {
  appendVaryHeader,
  buildContentDisposition,
  getRequestHeader,
  getResponseHeader,
  hasResponseHeader,
  type RequestContext,
} from '@fluojs/http';

export function readLanguage(context: RequestContext): string | undefined {
  const acceptLanguage = getRequestHeader(context.request, 'accept-language');
  return Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage;
}

export function markLanguageVariance(context: RequestContext): void {
  appendVaryHeader(context.response, 'Accept-Language', 'Origin');
  context.response.setHeader(
    'Content-Disposition',
    buildContentDisposition('attachment', 'résumé.pdf'),
  );
}

export function readResponseEtag(
  context: RequestContext,
): string | string[] | undefined {
  return getResponseHeader(context.response, 'etag');
}

export function shouldSetResponseEtag(context: RequestContext): boolean {
  return !hasResponseHeader(context.response, 'etag');
}
```
