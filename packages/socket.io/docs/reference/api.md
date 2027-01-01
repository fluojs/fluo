# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- `SocketIoModule.forRoot(options)`: Main module for Socket.IO integration.
- `SocketIoModule.forRoot({ global, auth, cors, engine, ... })`: Configures provider visibility, namespace/message guards, explicit CORS, and Engine.IO payload bounds.
- `SOCKETIO_SERVER`: Token to inject the raw Socket.IO `Server`.
- `SOCKETIO_ROOM_SERVICE`: Token to inject the `SocketIoRoomService`.
- `SocketIoRoomService`: Shared room contract with optional trailing `namespacePath` on `joinRoom(socketId, room, namespacePath?)`, `leaveRoom(socketId, room, namespacePath?)`, and `broadcastToRoom(room, event, data, namespacePath?)`; `getRooms(socketId)` is a context-independent registry lookup with no namespace argument. See Room Management for selection and failure conditions.
- `SocketIoLifecycleService`: Lifecycle-backed implementation behind the server and room-service tokens; application code should usually inject `SOCKETIO_SERVER` or `SOCKETIO_ROOM_SERVICE` instead.
- Types: `SocketIoModuleOptions`, `SocketIoHandshakeRequest`, `SocketIoConnectionGuardContext`, `SocketIoConnectionGuard`, `SocketIoMessageGuardContext`, `SocketIoMessageGuard`, `SocketIoGuardRejection`.

`SocketIoModuleOptions` covers `global`, `auth`, `buffer`, `cors`, `engine`, `shutdown`, and `transports`. `global` defaults to `true`, which keeps `SOCKETIO_SERVER` and `SOCKETIO_ROOM_SERVICE` visible across the app; set it to `false` when you want module-local provider visibility. A supported Node.js `^24.11.0 || ^26.0.0` server-backed runtime adapter or the official Bun engine host is required; unsupported/noop adapters fail fast during bootstrap. Socket.IO rejects `@WebSocketGateway({ serverBacked })` on every runtime, and Bun additionally requires static CORS shapes.
