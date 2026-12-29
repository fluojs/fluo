# 선택적 route path · 라우트 경로 계약

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./routing.md)

## 선택적 route path

`Get`, `Post`, `Put`, `Patch`, `Delete`, `Options`, `Head`, `All`, `Sse`, HTTP `Query`는
path 생략 또는 `undefined`를 `''`로 받습니다. `Route(method)`도 path 기본값은 같지만
method는 필수입니다. `@Controller('cats')`의 `@Get()`은 `GET /cats`, `@Controller()`
아래에서는 `GET /`입니다. `('/')`는 유효 route가 같지만 raw path가 다르며 controller
prefix를 무시하지 않습니다. 중복 검출과 잘못된 path/method 거부는 유지합니다.
무인수 factory이지 bare `@Get` decorator가 아닙니다.

`Sse()`는 GET + `text/event-stream`과 stream lifecycle을 유지합니다. `All()`은 wildcard,
HTTP `Query()`는 query-string binding이나 GraphQL Query가 아닌 RFC QUERY입니다. Root와
`@fluojs/http/portable`은 같은 기본값을 제공하지만 adapter method 지원을 확장하지 않습니다.
`HttpCode(status)`, `Header(name, value)` 같은 필수 인수는
[165개 API 전체 대조표](../../../../docs/reference/decorator-defaults.ko.md)를 참고하세요.

## 라우트 경로 계약

`@Controller()`, `@Get()`, `@Post()` 같은 HTTP 라우트 데코레이터는 다음만 허용합니다.

- `/users`, `/healthz` 같은 literal 세그먼트
- `/:id`, `/users/:userId/posts/:postId` 같은 full-segment path param

트레일링 슬래시와 중복 슬래시는 라우트 매핑 단계에서 정규화되므로 `//users///:id/`는 `/users/:id`로 해석됩니다.

라우트 데코레이터는 `*`, `?`, `/(.*)`, `user-:id`, `:id.json` 같은 wildcard, regex 유사 문법, mixed segment를 지원하지 않습니다. 와일드카드 매칭은 계속 `forRoutes(AuthMiddleware, '/users/*')` 같은 미들웨어 설정에서만 지원됩니다.

`forRoutes(AuthMiddleware, '/*')`를 등록하면 `/`, `/users`, `/users/42`에서 handler 전에
미들웨어가 실행됩니다. `normalizeRoutePattern(...)`은 `////*` 같은 중복 슬래시 형태도
canonical root wildcard인 `/*`로 유지합니다. `matchRoutePattern(...)`은 pattern과 path의
중복 및 trailing slash를 정규화합니다. `/cats/*`는 `/cats`, `/cats/42`와 매칭되지만
`/cat`, `/cats-other`와는 매칭되지 않습니다. `/users/` 같은 exact pattern은 `/users`와
매칭되며 `/users/42`와는 매칭되지 않습니다.

Catch-all route grammar는 의도적으로 도입이 유예된 상태입니다.
[HTTP catch-all route grammar 결정](../../../../docs/architecture/http-catch-all-route-grammar.ko.md)은 검토한
syntax, provisional precedence 및 params shape, OpenAPI 제한, adapter native fast-path 제약, 이 HTTP
contract를 재검토하기 전에 필요한 evidence를 기록합니다. 해당 문서의 syntax는 현재 활성 route behavior가
아닙니다.

## Custom HTTP method 계약

RFC `QUERY`에는 `@Query(path)`를 사용하고, `PURGE` 또는 WebDAV `PROPFIND` 같은 다른 HTTP extension method에는 `@Route(method, path)`를 사용합니다.

```ts
import { Controller, Query, Route } from '@fluojs/http';

@Controller('/operations')
export class OperationsController {
  @Query('/search')
  search() {
    return { method: 'QUERY' };
  }

  @Route('purge', '/cache')
  purgeCache() {
    return { method: 'PURGE' };
  }
}
```

`@Route(...)`는 비어 있지 않은 HTTP token을 받고 metadata 등록 전에 uppercase로 canonicalize하며, whitespace, separator, control character, non-ASCII token character가 들어오면 `InvalidHttpMethodError`로 거부합니다. `ALL`은 framework-owned `@All(...)` wildcard 전용이므로 `@Route(...)`에서 거부됩니다. Custom method를 포함한 method-specific route는 `@All(...)`보다 먼저 매칭되고 duplicate detection과 route versioning에 참여하며, 일반 DTO binding, validation, guard, interceptor, response pipeline을 그대로 사용합니다. Status metadata가 별도로 지정되지 않으면 성공한 `QUERY` 및 extension-method handler는 `200`을 기본값으로 사용합니다.

Adapter wire support는 명시적인 portability contract입니다. 지원되는 Node listener, Fastify와 Express wildcard fallback, Bun, Deno, Cloudflare Workers fetch dispatch는 `QUERY`와 대표 extension method를 일반 method로 바꾸지 않고 실행합니다. Custom method는 Bun native `routes` 가속 대상에서 제외되며, Fastify는 wildcard fallback이 해당 요청을 받을 수 있도록 method 이름만 등록합니다. 두 경로 모두 native fluo route handoff를 만들지 않습니다. `CONNECT`는 일반 controller-route conformance 범위 밖에 남습니다.

Custom runtime method가 자동으로 OpenAPI Path Item operation이 되는 것은 아닙니다. `@fluojs/openapi`는 계속 문서화된 standard operation method만 받으므로 custom-method descriptor를 OpenAPI input에서 제외하거나 application-owned extension으로 해당 endpoint를 문서화해야 합니다.

## Versioning

`createHandlerMapping(...)`은 `VersioningType`과 `versioning` option을 통해 URI, header, media-type, custom versioning strategy를 지원합니다. Route registration은 exact/static match를 fallback보다 앞에 두고, 동등하게 정규화된 route는 registration order를 보존합니다.
