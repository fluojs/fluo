# @fluojs/websockets

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Decorator-based WebSocket gateway authoring for the fluo runtime.

The manifest omits `engines.node` for the shared root and Bun/Workers subpaths. The Node subpath retains Node.js `>=24.0.0 <27` support; choose the subpath for your actual host. The omission does not make Node-specific features available in Workers.

> **Deno subpath removed in the next major.** This source implements the removal of `@fluojs/websockets/deno` planned in [#3938](https://github.com/fluojs/fluo/issues/3938). Deno's final supported line is `2.x`; the package itself and its root, Node.js, Bun, and Workers paths remain supported. Migrate to `@fluojs/websockets/node` or `@fluojs/websockets/cloudflare-workers` using the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md). Historical implementations remain in Git history and published `2.x` tarballs, not as compatibility exports in this source.

<a id="when-to-use"></a>

## Overview

Use this package to add real-time WebSocket capabilities to your fluo application. It provides a decorator-driven API for handling connections, messages, and disconnections on Node.js, Bun, and Cloudflare Workers.

## Installation

```bash
npm install @fluojs/websockets
```

The `@fluojs/websockets/node` registration path uses the package-owned `ws` dependency. Applications do not need to install `ws` separately unless they use it directly in their own code.

`@fluojs/websockets` includes `ws@^8.21.0`. Refresh the application lockfile when upgrading so the patched package-owned Node.js WebSocket runtime is installed. The Bun and Cloudflare Workers subpaths continue to use their runtime-owned WebSocket implementations.

## Quick Start

This gateway/module fragment belongs in an existing app. Start the application with a supported Node server-backed adapter to open a listener. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for adapter selection, decorators, and application startup.

Import gateway decorators and shared contracts from the runtime-neutral root. Use `NodeWebSocketModule.forRoot()` from the Node subpath to select the default Node.js-backed websocket runtime.

```typescript
import { WebSocketGateway, OnConnect, OnMessage } from '@fluojs/websockets';
import { NodeWebSocketModule } from '@fluojs/websockets/node';
import { Module } from '@fluojs/core';

@WebSocketGateway({ path: '/chat' })
class ChatGateway {
  @OnConnect()
  handleConnect(socket) {
    console.log('Client connected');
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

## Core APIs

`NodeWebSocketModule.forRoot` · `WebSocketRoomService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Choose a runtime-specific subpath. Binary frames are decoded as UTF-8 before JSON and event dispatch.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="shared-path-gateways"></a><a id="server-backed-node-adapters"></a>[Shared Path Gateways](./docs/guides/gateways.md)
- <a id="pre-upgrade-guards-and-bounded-defaults"></a>[Pre-upgrade guards and bounded defaults](./docs/guides/guards.md)
- <a id="rooms"></a>[Rooms](./docs/guides/rooms.md)
- <a id="binary-payloads"></a>[Binary Payloads](./docs/reference/payloads.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="runtime-specific-subpaths"></a>[Runtime-Specific Subpaths](./docs/reference/platforms.md)

<a id="example-sources"></a>

## Examples

- `packages/websockets/src/module.test.ts`
- `packages/websockets/src/public-surface.test.ts`
- `packages/websockets/src/node/node.test.ts`
- `packages/websockets/src/bun/bun.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`
