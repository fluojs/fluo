# Router 및 Path Decorators

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./decorators.md)

`@Path()`와 `@Path(undefined)`는 `''`를 사용하므로 `@Router('/cats')`에서는 GET `/cats`,
`@Router()`에서는 GET `/`을 처리합니다. 명시적 `'/'`는 유효 route가 같지만 raw path가
다르며 prefix를 무시하지 않습니다. Options를 생략하면 React metadata의 `options` 속성을
만들지 않습니다. `Path(undefined, options)`는 명시적 options를 기록합니다. HTTP, React,
inspection metadata와 route 충돌/grammar 거부 계약은 유지하며, `PageLayout`,
`SuspenseFallback`, `PageMetadata`에는 계속 값이 필요합니다.

`@Router(basePath)`는 class를 React router로 표시하고 `@Controller(basePath)`와 동등한 HTTP
controller metadata를 기록합니다. 또한 diagnostics 및 향후 rendering integration을 위해
`getReactRouterMetadata(...)`로 읽을 수 있는 React router marker metadata를 저장합니다.

`@Path(path, options?)`는 method를 React page route로 표시하고 `@Get(path)`와 동등한 HTTP `GET`
route metadata를 기록합니다. 또한 `getReactPathMetadata(...)`로 읽을 수 있는 React render
metadata를 저장합니다. 이 phase에서 optional `options` 객체는 metadata일 뿐이며 HTTP matching이나
dispatch를 변경하지 않습니다.

```tsx
import { Router, Path } from '@fluojs/react';
import { FromPath, Optional, RequestDto, FromQuery } from '@fluojs/http';

class DashboardEditRequest {
  @FromPath('id')
  id = '';

  @Optional()
  @FromQuery('tab')
  tab?: string;
}

@Router('/dashboard')
class DashboardRouter {
  @Path('/:id/edit')
  @RequestDto(DashboardEditRequest)
  edit(input: DashboardEditRequest) {
    return { page: 'dashboard-edit', input };
  }
}
```

React page path는 기존 `@fluojs/http` route grammar를 그대로 사용합니다. 지원 범위는 literal
segment와 full-segment `:param` placeholder뿐입니다. wildcard, catch-all route, optional segment,
regex-like token, `user-:id` 같은 mixed literal/parameter segment, `:id.json` 같은 suffix param은
지원하지 않습니다.

[HTTP catch-all route grammar 결정](../../../../docs/architecture/http-catch-all-route-grammar.ko.md)은
wildcard 도입을 유예합니다. React는 자체 syntax를 추가하지 않습니다. Page handler는 명시적인 server
route를 유지해야 하며, 향후 catch-all은 먼저 승인된 `@fluojs/http` contract가 되어야 합니다.
