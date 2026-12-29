# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

- `@WebSocketGateway(options)`: 클래스를 WebSocket 게이트웨이로 표시합니다.
- `@OnConnect()`: 연결 핸들러를 위한 데코레이터입니다.
- `@OnMessage(event?)`: 인바운드 메시지 핸들러를 위한 데코레이터입니다.
- `@OnDisconnect()`: 연결 해제 핸들러를 위한 데코레이터입니다.
- `@fluojs/websockets/node`의 `NodeWebSocketModule`: Node WebSocket registration module입니다.
- `NodeWebSocketModule.forRoot({ upgrade, limits, backpressure, buffer, heartbeat, replies, shutdown })`: Node pre-upgrade guard, bounded runtime default, optional event-envelope reply를 구성합니다.
- `@fluojs/websockets/node`의 `NodeWebSocketGatewayLifecycleService`: 보존되는 Node.js lifecycle service DI token입니다. 직접 instantiate하지 말고 application container에서 resolve하세요.
- `WebSocketRoomService`: websocket room join, leave, broadcast, 조회를 위해 runtime lifecycle service가 구현하는 Room management contract입니다.
- Typed runtime seam: `WebSocketUpgradeContext`, `WebSocketUpgradeGuard`, `WebSocketUpgradeRejection`, `WebSocketGatewayDescriptor`, `WebSocketGatewayHandlerDescriptor`, runtime subpath의 handler/guard projection, platform package의 native host/socket/binding type.
- Metadata helper와 symbol: `defineWebSocketGatewayMetadata`, `getWebSocketGatewayMetadata`, `defineWebSocketHandlerMetadata`, `getWebSocketHandlerMetadata`, `getWebSocketHandlerMetadataEntries`, `webSocketGatewayMetadataSymbol`, `webSocketHandlerMetadataSymbol`.
