# @fluojs/socket.io

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Socket.IO v4 gateway adapter for the fluo runtime.

The manifest omits `engines.node` because the package supports Node.js and Bun. Node-backed adapters still require `^24.11.0 || ^26.0.0`; Workers remain unsupported. The omission changes installation metadata, not the runtime contracts below.

On Bun, Socket.IO and raw WebSocket gateways install their distinct protocols through the same version-1 realtime binding capability before `app.listen()`. This shares only the host installation boundary: Socket.IO namespaces, ACKs, and Engine.IO behavior remain separate from raw WebSocket framing.

<a id="when-to-use"></a>

## Overview

Use this package when you need advanced real-time features like rooms, namespaces, broadcasting, and automatic reconnection provided by [Socket.IO](https://socket.io/). This adapter integrates Socket.IO v4 into fluo's decorator-based architecture, sharing the same `@WebSocketGateway` core as raw websockets. It targets Node.js `^24.11.0 || ^26.0.0` server-backed adapters and the official Bun engine path; Deno and Workers are not supported by this Socket.IO adapter.

## Installation

```bash
npm install @fluojs/core @fluojs/socket.io @fluojs/websockets socket.io@^4.8.3
```

`@fluojs/socket.io` supports Node.js `^24.11.0 || ^26.0.0` for Node-backed adapters as its package-owned support contract. Install the `@fluojs/websockets` companion as well: Socket.IO gateway authoring reuses `@WebSocketGateway`, `@OnMessage`, and lifecycle decorators from that package.

`@fluojs/socket.io` requires Socket.IO `^4.8.3`. Consumers using an older Socket.IO v4 release must upgrade the peer and refresh their lockfile before adopting this major `@fluojs/socket.io` release. The refreshed Engine.IO chain must resolve its patched WebSocket runtime; the fluo adapter API is unchanged.

## Quick Start

This gateway/module fragment belongs in an existing app. The module alone does not open a listener. Start the application with a supported Node or Bun adapter and follow the runtime support and binding contracts below. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) explains decorators and application startup.

```typescript
import { SocketIoModule, SOCKETIO_ROOM_SERVICE, type SocketIoRoomService } from '@fluojs/socket.io';
import { WebSocketGateway, OnMessage } from '@fluojs/websockets';
import { Inject, Module } from '@fluojs/core';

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

## Core APIs

`SocketIoModule.forRoot` · `SocketIoRoomService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The module does not open a listener. Start the application with a supported Node or Bun adapter.

## Supported Platforms

| Platform | Support | Note |
| --- | --- | --- |
| Node.js (Raw/Express/Fastify) | ✅ Full | Node.js `^24.11.0 \|\| ^26.0.0`; shared application listener |
| Bun | ✅ Full | Via `@socket.io/bun-engine`; static CORS only, no `serverBacked` gateways |
| Deno | ❌ None | Not currently supported |
| Workers | ❌ None | Not currently supported |

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="room-management"></a><a id="accessing-the-raw-server"></a>[Room Management](./docs/guides/rooms.md)
- <a id="handler-return-values-and-ack-replies"></a>[Handler return values and ACK replies](./docs/guides/acknowledgements.md)
- <a id="auth-guards-safe-cors-defaults-and-bounded-payloads"></a><a id="guard-contracts"></a>[Auth guards, safe CORS defaults, and bounded payloads](./docs/guides/guards.md)
- <a id="namespace-engineio-path-and-gateway-scope"></a><a id="bun-specific-notes"></a><a id="module-registration"></a>[Namespace, Engine.IO path, and gateway scope](./docs/guides/registration.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)

<a id="example-sources"></a>

## Examples

- `packages/socket.io/src/bun-initialization.test.ts`
- `packages/socket.io/src/config.internal.test.ts`
- `packages/socket.io/src/module.test.ts`
- `packages/socket.io/src/public-surface.test.ts`
- `packages/socket.io/src/shutdown-lifecycle.test.ts`
