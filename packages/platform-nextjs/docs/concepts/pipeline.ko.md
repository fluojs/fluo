# Pipeline compatibility

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./pipeline.md)

두 router bridge 모두 다른 HTTP platform과 같은 Fluo dispatcher로 request를
정규화합니다. 따라서 application pipeline 전체가 그대로 동작합니다.

- request `Cookie` header와 DTO `@FromCookie` binding
- response header와 서로 독립적인 여러 `Set-Cookie` 값
- application/module middleware
- guard, interceptor, exception filter, request observer
- `RequestDto` binding, global converter, field-level `@Convert`
- request scope, body parsing, multipart handling, raw body 보존

Fluo는 Nest의 `Pipe`라는 이름의 abstraction을 제공하지 않습니다. 대응되는
input transformation contract는 `FluoFactory.create()`에 전달하는 global
`Converter` 또는 `RequestDto` field의 `@Convert`입니다.

Next middleware가 Route Handler 전후에서 request/response header를 변경할 수
있습니다. Fluo controller는 Next component용 `cookies()` helper 대신 실제
handler에 도달한 cookie header를 `@FromCookie` 또는 `RequestContext`로
읽습니다.

App Router와 Pages Router를 하나의 hybrid Next application에서 함께 사용할
수도 있습니다. Next는 두 router를 별도 server route bundles로 만들므로,
[기본 per-closure lazy recipe](../guides/app-router.ko.md)로 두 catch-all을 동시에 활성화하면
bundle마다 별도 Fluo application이 생성됩니다. 공유할 모든 소비자가
명시적으로 같은 key의 `defineNextApplication`을 사용하고 같은 JS
global(`globalThis`)에서 실행될 때만 하나의 application Promise를 공유합니다.
[Opt-in 공유 계약](../guides/application-accessor.ko.md#process-local-application-accessor)을 참조하세요.
서로 다른 process, worker, serverless instance, JS global은 계속 격리됩니다.
명시적 공유 없이 migration 중 bundle별 bootstrap을 피하려면 catch-all
하나만 사용하세요. Deterministic single-instance ownership이 필요하면
Fluo를 별도 backend로 host하세요.
