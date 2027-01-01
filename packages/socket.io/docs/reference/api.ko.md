# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `SocketIoModule.forRoot(options)`: Socket.IO 통합의 기본 모듈입니다.
- `SocketIoModule.forRoot({ global, auth, cors, engine, ... })`: provider visibility, namespace/message guard, 명시적 CORS, Engine.IO payload bound를 구성합니다.
- `SOCKETIO_SERVER`: raw Socket.IO `Server`를 주입하기 위한 토큰입니다.
- `SOCKETIO_ROOM_SERVICE`: `SocketIoRoomService`를 주입하기 위한 토큰입니다.
- `SocketIoRoomService`: 공유 room 계약에 `joinRoom(socketId, room, namespacePath?)`, `leaveRoom(socketId, room, namespacePath?)`, `broadcastToRoom(room, event, data, namespacePath?)`의 optional trailing `namespacePath`를 더한 타입입니다. `getRooms(socketId)`는 namespace 인자 없이 context와 무관하게 registry를 조회합니다. 선택 방식과 실패 조건은 Room 관리를 참고하세요.
- `SocketIoLifecycleService`: server와 room-service token 뒤에서 동작하는 lifecycle 기반 구현입니다. 애플리케이션 코드는 일반적으로 `SOCKETIO_SERVER` 또는 `SOCKETIO_ROOM_SERVICE`를 주입하세요.
- 타입: `SocketIoModuleOptions`, `SocketIoHandshakeRequest`, `SocketIoConnectionGuardContext`, `SocketIoConnectionGuard`, `SocketIoMessageGuardContext`, `SocketIoMessageGuard`, `SocketIoGuardRejection`.

`SocketIoModuleOptions`는 `global`, `auth`, `buffer`, `cors`, `engine`, `shutdown`, `transports`를 포함합니다. `global`의 기본값은 `true`이므로 `SOCKETIO_SERVER`와 `SOCKETIO_ROOM_SERVICE`가 앱 전체에서 보입니다. module-local provider visibility가 필요하면 `false`로 설정하세요. 지원되는 Node.js `^24.11.0 || ^26.0.0` server-backed runtime adapter 또는 공식 Bun engine host가 필요하며, unsupported/noop adapter는 bootstrap 중 빠르게 실패합니다. Socket.IO는 모든 runtime에서 `@WebSocketGateway({ serverBacked })`를 거부하고 Bun은 추가로 static CORS shape를 요구합니다.
