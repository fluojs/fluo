# Room 관리

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./rooms.md)

<a id="주요-패턴"></a>

```ts
this.rooms.joinRoom(socket.id, 'room:123');
this.rooms.broadcastToRoom('room:123', 'event', data);
```

Room helper는 공유 `WebSocketRoomService` 계약을 따릅니다. Namespace 선택 방식은 메서드마다 다릅니다.

| 메서드 | Namespace 선택 | 대상을 찾지 못한 경우 |
| --- | --- | --- |
| `broadcastToRoom(room, event, data, namespacePath?)` | 명시한 managed namespace를 우선하고, 없으면 현재 gateway handler namespace 사용 | 둘 다 resolve되지 않으면 예외 발생; `/`로 자동 fallback하지 않음 |
| `joinRoom(socketId, room, namespacePath?)` | 명시한 namespace, handler namespace 순으로 선택; 둘 다 제공되지 않으면 ID로 소켓을 찾아 해당 소켓의 namespace 사용 | Namespace나 소켓을 resolve하지 못하면 예외 발생 |
| `leaveRoom(socketId, room, namespacePath?)` | `joinRoom`과 같은 선택 방식 | `joinRoom`과 같은 실패 조건 |
| `getRooms(socketId)` | Handler context와 무관하게 ID로 `socketRegistry` 조회; `namespacePath` 인자 없음 | 미등록 ID에는 빈 집합 반환 |

명시 경로나 handler namespace가 선택되면 `joinRoom`과 `leaveRoom`은 해당 namespace를 대상으로 하며, 다른 namespace에 같은 ID의 소켓이 있어도 fallback하지 않습니다. `getRooms`는 연결 상태를 추가로 검사하지 않고 등록된 소켓의 room 집합을 복사해 반환합니다. 반환 타입 `ReadonlySet<string>`은 런타임에서 집합을 freeze하지 않습니다.

Gateway handler 밖에서 `broadcastToRoom`을 호출하려면 namespace path가 필요합니다. `joinRoom`과 `leaveRoom`에도 경로를 전달해 대상 namespace를 선택할 수 있습니다.

```ts
this.rooms.broadcastToRoom('room:123', 'event', data, '/chat');
this.rooms.joinRoom(socketId, 'room:123', '/chat');
```

### Raw Socket.IO 서버 접근

```ts
import { SOCKETIO_SERVER } from '@fluojs/socket.io';
import type { Server } from 'socket.io';

@Inject(SOCKETIO_SERVER)
class MyService {
  constructor(private readonly io: Server) {}
}
```

Raw server 접근은 좁게 유지하고, 공유 room 계약이 의도적으로 감싸지 않는 Socket.IO 전용 의미론에 사용하세요. 예를 들어 native multi-room emit이나 volatile delivery는 raw server 경계에 둡니다:

```ts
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
