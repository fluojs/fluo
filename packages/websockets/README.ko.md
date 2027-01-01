# @fluojs/websockets

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

공통 root와 Bun/Workers subpath를 위해 manifest는 `engines.node`를 생략합니다. Node subpath의 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며 실제 host에 맞는 subpath를 선택해야 합니다. 이 생략이 Node 전용 기능을 Workers에 제공하는 것은 아닙니다.

fluo 런타임을 위한 데코레이터 기반 WebSocket 게이트웨이 작성 패키지입니다.

> **다음 major에서 Deno subpath 제거.** 이 소스는 [#3938](https://github.com/fluojs/fluo/issues/3938)에서 계획한 `@fluojs/websockets/deno` 제거를 구현합니다. Deno의 최종 지원 라인은 `2.x`이며 패키지 자체와 root, Node.js, Bun, Workers 경로는 계속 지원합니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)에 따라 `@fluojs/websockets/node` 또는 `@fluojs/websockets/cloudflare-workers`로 이전하세요. 이전 구현은 Git history와 공개된 `2.x` tarball에 남으며 이 소스에 compatibility export로 남지 않습니다.

<a id="사용-시점"></a>

## 개요

fluo 애플리케이션에 실시간 WebSocket 기능을 추가할 때 이 패키지를 사용합니다. Node.js, Bun, Cloudflare Workers에서 연결, 메시지와 연결 해제를 처리하는 데코레이터 기반 API를 제공합니다.

## 설치

```bash
npm install @fluojs/websockets
```

`@fluojs/websockets/node` registration path는 패키지가 직접 소유한 `ws` dependency를 사용합니다. 애플리케이션 코드에서 `ws`를 직접 사용하지 않는 한 별도 설치가 필요하지 않습니다.

`@fluojs/websockets`은 `ws@^8.21.0`을 포함합니다. 업그레이드할 때 application lockfile을 갱신해 패치된 package-owned Node.js WebSocket runtime이 설치되도록 하세요. Bun, Cloudflare Workers subpath는 계속 각 runtime이 소유한 WebSocket 구현을 사용합니다.

## 빠른 시작

기존 앱에 넣는 gateway/module fragment입니다. 지원되는 Node server-backed adapter로 앱을 시작해야 listener가 열립니다. Adapter 선택, decorator 및 앱 시작은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따르세요.

Gateway decorator와 shared contract는 runtime-neutral root에서 import합니다. 기본 Node.js 기반 websocket runtime을 선택하려면 Node subpath의 `NodeWebSocketModule.forRoot()`를 사용합니다.

```typescript
import { WebSocketGateway, OnConnect, OnMessage } from '@fluojs/websockets';
import { NodeWebSocketModule } from '@fluojs/websockets/node';
import { Module } from '@fluojs/core';

@WebSocketGateway({ path: '/chat' })
class ChatGateway {
  @OnConnect()
  handleConnect(socket) {
    console.log('클라이언트 연결됨');
  }

  @OnMessage('ping')
  handlePing(payload, socket) {
    socket.send(JSON.stringify({ event: 'pong', data: payload }));
  }
}

@Module({
  imports: [NodeWebSocketModule.forRoot()],
  providers: [ChatGateway],
})
export class AppModule {}
```

## 핵심 API

`NodeWebSocketModule.forRoot` · `WebSocketRoomService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

런타임에 맞는 하위 경로를 선택하세요. 바이너리 프레임은 JSON 처리와 이벤트 전달 전에 UTF-8로 디코딩합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="경로-공유-게이트웨이"></a><a id="server-backed-node-adapter"></a>[경로 공유 게이트웨이](./docs/guides/gateways.ko.md)
- <a id="pre-upgrade-guard와-기본-제한값"></a>[pre-upgrade guard와 기본 제한값](./docs/guides/guards.ko.md)
- <a id="room"></a>[룸 관리](./docs/guides/rooms.ko.md)
- <a id="바이너리-페이로드"></a>[바이너리 페이로드](./docs/reference/payloads.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="런타임별-서브패스"></a>[런타임별 서브패스](./docs/reference/platforms.ko.md)

<a id="예제-소스"></a>

## 예제

- `packages/websockets/src/module.test.ts`
- `packages/websockets/src/public-surface.test.ts`
- `packages/websockets/src/node/node.test.ts`
- `packages/websockets/src/bun/bun.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`
