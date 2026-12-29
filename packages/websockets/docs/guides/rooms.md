# Rooms

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rooms.ko.md)

`WebSocketRoomService` lets gateway or application services keep lightweight room membership state without reaching into adapter internals. Runtime lifecycle services implement `joinRoom(socketId, room)`, `leaveRoom(socketId, room)`, `broadcastToRoom(room, event, data)`, and `getRooms(socketId)`. `joinRoom(...)` adds membership only when `socketId` identifies a currently open socket registered by the selected runtime lifecycle service; unknown or already closed socket identifiers are ignored and do not create room indexes. `broadcastToRoom(...)` sends a JSON frame shaped as `{ event, data }` to currently open sockets in the room. The Node.js-backed adapter applies the configured `backpressure` policy before sending; the fetch-style runtimes (`@fluojs/websockets/bun` and `@fluojs/websockets/cloudflare-workers`) do not apply a backpressure policy to room broadcasts.

`WebSocketRoomService` is a type-only contract implemented by the runtime lifecycle service. Inject the runtime lifecycle token with `@Inject(...)` and type the constructor parameter as `WebSocketRoomService`: `NodeWebSocketGatewayLifecycleService` comes from `@fluojs/websockets/node`, and each other runtime subpath exports its matching runtime lifecycle token.

```typescript
import { Inject } from '@fluojs/core';
import { type WebSocketRoomService } from '@fluojs/websockets';
import { NodeWebSocketGatewayLifecycleService } from '@fluojs/websockets/node';

@Inject(NodeWebSocketGatewayLifecycleService)
class OrderStatusPublisher {
  constructor(private readonly rooms: WebSocketRoomService) {}

  publish(orderId: string, status: string) {
    this.rooms.broadcastToRoom(`order:${orderId}`, 'order.status', { status });
  }
}
```
