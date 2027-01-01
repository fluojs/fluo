# @fluojs/socket.io

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 런타임용 Socket.IO v4 게이트웨이 어댑터입니다.

Node.js와 Bun을 지원하므로 manifest는 `engines.node`를 생략합니다. Node-backed adapter의 지원 범위는 `^24.11.0 || ^26.0.0`이며 Workers는 지원하지 않습니다. 설치 metadata를 바꾸는 것이며 아래의 런타임 계약은 유지됩니다.

Bun에서 Socket.IO와 raw WebSocket gateway는 `app.listen()` 전에 동일한 version-1 realtime binding capability를 통해 각자의 protocol을 설치합니다. 공유하는 것은 host 설치 경계뿐이며 Socket.IO namespace, ACK, Engine.IO 동작은 raw WebSocket framing과 별개로 유지됩니다.

<a id="사용-시점"></a>

## 개요

Socket.IO가 제공하는 room, namespace, broadcast, 자동 재연결 같은 고수준 실시간 기능이 필요할 때 사용합니다. 이 패키지는 raw websocket 대신 Socket.IO v4 서버를 fluo의 `@WebSocketGateway` 기반 모델에 연결합니다. 대상 런타임은 Node.js `^24.11.0 || ^26.0.0` server-backed adapter와 공식 Bun engine path이며, 이 Socket.IO adapter는 Deno와 Workers를 지원하지 않습니다.

## 설치

```bash
npm install @fluojs/core @fluojs/socket.io @fluojs/websockets socket.io@^4.8.3
```

`@fluojs/socket.io`는 패키지 자체의 지원 계약으로 Node-backed adapter에서 Node.js `^24.11.0 || ^26.0.0`을 지원합니다. Socket.IO gateway authoring은 `@fluojs/websockets`의 `@WebSocketGateway`, `@OnMessage`, lifecycle decorator를 재사용하므로 companion 패키지도 함께 설치하세요.

`@fluojs/socket.io`는 Socket.IO `^4.8.3`을 요구합니다. 더 오래된 Socket.IO v4 release를 사용하던 consumer는 이 major `@fluojs/socket.io` release를 적용하기 전에 peer를 업그레이드하고 lockfile을 갱신해야 합니다. 갱신된 Engine.IO chain은 패치된 WebSocket runtime을 resolve해야 합니다. fluo adapter API는 그대로입니다.

## 빠른 시작

기존 앱에 넣는 gateway/module fragment입니다. 아래 module만으로 listener를 열지 않습니다. 지원되는 Node 또는 Bun adapter로 앱을 시작하고 아래 runtime 지원·binding 계약을 따르세요. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)이 decorator와 앱 시작을 설명합니다.

```ts
import { Inject, Module } from '@fluojs/core';
import { SOCKETIO_ROOM_SERVICE, SocketIoModule, type SocketIoRoomService } from '@fluojs/socket.io';
import { OnMessage, WebSocketGateway } from '@fluojs/websockets';

@Inject(SOCKETIO_ROOM_SERVICE)
@WebSocketGateway({ path: '/chat' })
class ChatGateway {
  constructor(private readonly rooms: SocketIoRoomService) {}

  @OnMessage('ping')
  handlePing(payload: unknown) {
    this.rooms.broadcastToRoom('chat:lobby', 'pong', payload);
  }
}

@Module({
  imports: [SocketIoModule.forRoot()],
  providers: [ChatGateway],
})
export class AppModule {}
```

## 핵심 API

`SocketIoModule.forRoot` · `SocketIoRoomService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

모듈 자체는 리스너를 열지 않습니다. 지원되는 Node 또는 Bun 어댑터로 애플리케이션을 시작하세요.

## 지원 플랫폼

| 플랫폼 | 지원 여부 | 비고 |
| --- | --- | --- |
| Node.js (Raw/Express/Fastify) | ✅ 전체 지원 | Node.js `^24.11.0 \|\| ^26.0.0`; shared application listener |
| Bun | ✅ 전체 지원 | `@socket.io/bun-engine` 기반; static CORS만 지원, `serverBacked` gateway 미지원 |
| Deno | ❌ 미지원 | 현재 지원하지 않음 |
| Workers | ❌ 미지원 | 현재 지원하지 않음 |

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="room-관리"></a><a id="raw-socketio-서버-접근"></a>[Room 관리](./docs/guides/rooms.ko.md)
- <a id="handler-return-value와-ack-reply"></a>[Handler return value와 ACK reply](./docs/guides/acknowledgements.ko.md)
- <a id="auth-guard-안전한-cors-기본값-bounded-payload"></a><a id="guard-계약"></a>[auth guard, 안전한 CORS 기본값, bounded payload](./docs/guides/guards.ko.md)
- <a id="namespace-engineio-path-and-gateway-scope"></a><a id="bun-전용-참고"></a><a id="모듈-등록"></a>[네임스페이스와 Engine.IO 경로, 게이트웨이 범위](./docs/guides/registration.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)

<a id="예제-소스"></a>

## 예제

- `packages/socket.io/src/bun-initialization.test.ts`
- `packages/socket.io/src/config.internal.test.ts`
- `packages/socket.io/src/module.test.ts`
- `packages/socket.io/src/public-surface.test.ts`
- `packages/socket.io/src/shutdown-lifecycle.test.ts`
