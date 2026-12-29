# Opt-in HEAD Selection

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./head-requests.md)

`FrameworkRequest.headRouting?: 'explicit-or-get'`은 공통
`createHandlerMapping(...)` matcher에 전달하는 adapter-owned 입력입니다.
생략하면 기존 method matching을 유지합니다. HEAD에만 opt-in을 적용해 유효한
명시적 HEAD route, `ALL` method wildcard, GET 순서로 하나를 선택한 뒤
pipeline을 한 번 dispatch합니다. 각 method 그룹은 기존 static/parameter 및
version 규칙을 유지합니다. Version extraction은 원래 HEAD request에서 한 번
실행하며 native request나 middleware, guard, handler가 관찰하는 method를
재작성하지 않습니다. 404를 포함한 handler 결과는 route selection을 다시
실행하지 않습니다.

이 field는 path wildcard를 추가하거나 다른 adapter의 기본값을 바꾸지 않습니다.
Custom `HandlerMapping` 구현은 자신의 matching 정책을 소유합니다. Native route
handoff는 이미 선택한 route를 사용하므로 이 공통 matcher를 호출하지 않습니다.
이 field는 route를 선택할 뿐 transport response writer가 아니며 기존 custom
writer는 계속 HEAD body emission을 소유합니다.
[Next adapter option](../../../platform-nextjs/docs/reference/head.ko.md#head-routing)은 Next 소비자에게
transport body suppression과 stream cleanup을 추가합니다.
회귀 근거는 [`head-routing.test.ts`](../../src/head-routing.test.ts)와
[Next pipeline tests](../../../platform-nextjs/src/head-routing.test.ts)에 있습니다.
