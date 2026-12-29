# Room Management

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./rooms.ko.md)

<a id="common-patterns"></a>
The `SocketIoRoomService` provides a high-level API for managing client rooms and broadcasting.

```typescript
this.rooms.joinRoom(socket.id, 'room:123');
this.rooms.broadcastToRoom('room:123', 'event', data);
```

Room helpers follow the shared `WebSocketRoomService` contract. Namespace selection depends on the method:

| Method | Namespace selection | Missing target |
| --- | --- | --- |
| `broadcastToRoom(room, event, data, namespacePath?)` | Explicit managed namespace first; otherwise the current gateway handler namespace | Throws if neither resolves; never automatically falls back to `/` |
| `joinRoom(socketId, room, namespacePath?)` | Explicit namespace first, then handler namespace; if neither is supplied, finds the socket by ID and uses its namespace | Throws if no namespace or socket can be resolved |
| `leaveRoom(socketId, room, namespacePath?)` | Same selection as `joinRoom` | Same failure condition as `joinRoom` |
| `getRooms(socketId)` | Reads `socketRegistry` by ID independently of handler context; accepts no `namespacePath` | Returns an empty set for an unregistered ID |

Once an explicit or handler namespace is selected, `joinRoom` and `leaveRoom` target that namespace without falling back to a socket with the same ID in another namespace. `getRooms` returns a copy of the registered socket's room set without an additional connection-state check. Its `ReadonlySet<string>` return type does not freeze the set at runtime.

Outside a gateway handler, `broadcastToRoom` requires an explicit namespace path. You can also pass it to `joinRoom` and `leaveRoom` to select the intended namespace:

```typescript
this.rooms.broadcastToRoom('room:123', 'event', data, '/chat');
this.rooms.joinRoom(socketId, 'room:123', '/chat');
```

### Accessing the Raw Server
You can inject the underlying Socket.IO `Server` instance for low-level control.

```typescript
import { SOCKETIO_SERVER } from '@fluojs/socket.io';
import type { Server } from 'socket.io';

@Inject(SOCKETIO_SERVER)
class MyService {
  constructor(private readonly io: Server) {}
}
```

Keep raw server access narrow and use it for Socket.IO-specific semantics that the shared room contract intentionally does not wrap, such as multi-room native emits or volatile delivery:

```typescript
@Inject(SOCKETIO_SERVER)
class SupportBroadcasts {
  constructor(private readonly io: Server) {}

  broadcastUrgent(message: string) {
    this.io.of('/support').to(['ticket:active', 'staff:updates']).emit('announcement', { message });
  }

  sendTyping(ticketId: string, userId: string) {
    this.io.of('/support').volatile.to(`ticket:${ticketId}`).emit('typing', { userId });
  }
}
```
