# FluoFactory 연결

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./factory.md)

Next adapter는 Fastify를 비롯한 다른 Fluo HTTP adapters와 같은 platform
contract를 따릅니다. Application code가 adapter를 만들고
`FluoFactory.create()`에 전달한 뒤 `app.listen()`을 호출합니다. Runtime이
application과 dispatcher를 만들고
`NextHttpApplicationAdapter.listen()`으로 dispatcher를 연결합니다.

Next adapter는 application을 만들지 않고 socket도 열지 않습니다.
Dispatcher 연결 후 instance `fetch(request)`로 dispatch하며 HTTP server는
계속 Next.js가 소유합니다. 정상 App route 연결은 [App Router 파사드](./app-router.ko.md)를 사용합니다.

Route facade는 첫 request에서 `src/backend.ts`를 dynamic import합니다.
Import 완료에는 top-level `FluoFactory.create()`와 `app.listen()`이
포함되므로 handler가 binding되지 않은 adapter를 볼 수 없습니다.
`next build`는 backend chunk를 compile하지만 이 bootstrap을 실행하지
않습니다.
