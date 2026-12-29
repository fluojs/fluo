# API Migration

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./migration.md)

이 변경은 공개 API를 삭제하는 major release입니다. 영구 compatibility alias는 없습니다.

| 제거한 표면 | 교체 방법 |
| --- | --- |
| Root/App/Pages의 `createNextAdapter(options)` | Root에서 `NextHttpApplicationAdapter`를 import하고 `.create(options)`를 호출합니다. 같은 options 검증과 class instance를 유지합니다. |
| App/Pages의 `NextHttpApplicationAdapter`, `NextAdapterOptions`, `NextAdapterLoader` | Root import로 이동합니다. App의 `InvalidNextAdapterOptionError`도 root에서 import합니다. |
| Root의 `createNextAppRouterHandler`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers` | `/app-router`에서 import합니다. |
| Root의 `createNextPagesRouterHandler`, `NextPagesRouterConfig` | `/pages-router`에서 import합니다. |
| Adapter의 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS` 필드 | Route module이 `createNextAppRouterHandler(loadAdapter)`의 반환값을 구조분해 export합니다. [App Router 예제](./app-router.ko.md)처럼 backend를 lazy import하세요. |

Next route module의 `GET`/`POST`/`HEAD` 등 export 자체는 삭제하지 않습니다.
Adapter의 저수준 instance dispatch는 `fetch(request)`로 남지만 route에서 eager
backend import나 직접 bound handler export로 lazy bootstrap을 대체하지 마세요.
Pages를 Web Request callback으로 바꾸지 않습니다. `bodyParser: false`, demand-driven
input, `ServerResponse.write()` backpressure의 `drain` 대기, disconnect abort와
응답 완료 후 남은 upload drain을 유지하며 socket은 Next 소유입니다.

각 facade의 closure cache는 그 facade의 loader Promise만 보존합니다.
`defineNextApplication`의 keyed cache는 같은 JS global의 여러 소비자에 걸쳐 첫
Promise와 실패를 보존합니다. 한 cache를 다른 cache의 보장으로 해석하지 마세요.
두 cache 모두 실패를 자동 재시도하거나 닫힌 application을 다시 열지 않습니다.

소비자 조사는 package tests/public declarations, 실제 Next fixture, Docs의
runtime-adapters/http-platform 페이지를 포함합니다.
현재 CLI generator와 `integration-apps/`에는 이 Next API 소비자가 없습니다. 실행 가능한
예제는 [package fixture](../../e2e/README.ko.md)입니다. 과거 changelog는 당시 API의
기록으로 유지합니다. 새 source와 배포 JavaScript/`.d.ts`에는 제거한 export를 남기지 않습니다.

[`src/public-api.test.ts`](../../src/public-api.test.ts), [`src/app-router.test.ts`](../../src/app-router.test.ts),
[`src/head-routing-public-types.test.ts`](../../src/head-routing-public-types.test.ts)와 실제 Next E2E가 생성, host method,
cache 구분, import 소유권을 검증합니다. 내부 `createLazyNextAdapterResolver`는
App/Pages 두 bridge가 공유하는 실제 closure cache 구현이며 공개 package export가 아닙니다.
문서 code fence의 import 소유권은 `pnpm verify:platform-consistency-governance`로 검사합니다.
