# 수동 Fetch 처리

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./hosting.md)

Bun 서버를 직접 관리하려는 경우 fetch 핸들러를 직접 사용할 수 있습니다.
`dispatcher`는 이미 bootstrap된 application의 `app.getHttpDispatcher()`에서 가져와야 합니다. `createBunFetchHandler(...)`는 동기적으로 fetch bridge를 만들고 raw-body와 multipart request parsing을 보존하지만, shutdown ownership, websocket upgrade, native `routes` acceleration은 주변 `Bun.serve(...)` host 또는 managed adapter 경로가 소유합니다.

```typescript
import { createBunFetchHandler } from '@fluojs/platform-bun';

const handler = createBunFetchHandler({
  dispatcher: app.getHttpDispatcher(),
});

Bun.serve({
  fetch: handler,
  port: 3000,
});
```

## 네이티브 WebSocket 업그레이드
어댑터는 `@fluojs/websockets/bun` 바인딩을 통해 Bun의 네이티브 `server.upgrade()`를 지원합니다. `getRealtimeCapability()`는 fetch-style capability version 1을 보존하면서 optional versioned `bindingInstallation` extension을 추가합니다. First-party WebSocket 및 Socket.IO module은 `app.listen()` 전에 이 protocol-neutral installer를 사용하고 adapter는 설치된 값을 Bun binding contract로 parse합니다. 런타임이 해당 바인딩을 설치하고 등록된 게이트웨이를 찾을 수 있도록 `app.listen()` 전에 application module에서 `BunWebSocketModule.forRoot(...)`를 import하세요.

```typescript
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { BunWebSocketModule } from '@fluojs/websockets/bun';

@WebSocketGateway({ path: '/ws' })
class MyGateway {}

@Module({
  imports: [BunWebSocketModule.forRoot()],
  providers: [MyGateway],
})
export class AppModule {}
```

## 네이티브 `routes` Object 가속
Bun `>=1.2.3`에서는 어댑터가 의미 보존이 가능한 static/param fluo route를 `Bun.serve({ routes })`에 선택적으로 등록한 뒤, 매칭된 요청도 다시 shared fluo dispatcher로 흘려보냅니다.

의미 보존이 가능한 unversioned route에서는 Bun이 미리 고른 descriptor와 params를 공유 dispatcher에 전달하므로 duplicate route matching을 건너뛰면서도 raw body, multipart, SSE, error response, shutdown drain, websocket upgrade delegation을 모두 기존 shared 실행 경로에 유지합니다. same-shape param route처럼 의미가 어긋날 수 있는 경우, `ALL` 메서드 handler, normalization-sensitive path, non-URI versioning처럼 안전하게 선등록할 수 없는 경우에는 의미를 바꾸지 않도록 해당 route를 fetch-only dispatch로 폴백합니다.

Native handoff가 붙은 뒤 app middleware가 framework request의 method 또는 path를 rewrite하면 dispatcher는 stale handoff를 버리고 rewrite된 요청을 다시 매칭합니다. `OPTIONS` 같은 미지원 메서드와 CORS preflight 동작은 fluo route가 명시적으로 소유하지 않는 한 공유 dispatcher/middleware 경로가 계속 소유합니다.

`QUERY`, `PURGE` 같은 검증된 custom route는 Bun native `routes` 가속을 사용할 수 있어도 의도적으로 fetch fallback에 남습니다. Bun은 `Request`를 통해 원래 method와 body를 전달하고 shared dispatcher가 `ALL`보다 exact method를 먼저 매칭합니다. `CONNECT`는 일반 controller routing conformance 범위 밖에 유지됩니다.
