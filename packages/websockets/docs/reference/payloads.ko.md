# 바이너리 페이로드

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./payloads.md)

Gateway `@OnMessage()` handler는 지원 런타임 전반에서 하나의 정규화된 payload contract를 받습니다. Text frame은 가능한 경우 JSON으로 파싱하고, 그렇지 않으면 string으로 전달합니다. Binary frame은 런타임이 Node `Buffer`/typed array, Bun `ArrayBuffer`/view, Cloudflare Workers `ArrayBuffer`/view/`Blob` 중 어떤 형태로 노출하더라도 UTF-8로 디코딩한 뒤 동일한 JSON/event dispatch 단계를 거칩니다. `limits.maxPayloadBytes` 검사는 모든 표현에 byte length를 사용하며, 허용된 socket에서 oversized payload가 들어오면 close code `1009`로 닫습니다.

Message handler는 `(payload, socket, request, socketId)`를 받습니다. 안정적인 `socketId`는 `WebSocketRoomService`가 받는 connection identity와 같으므로, handler가 adapter별 socket 내부를 조사하지 않고 현재 connection을 room에 추가할 수 있습니다.

기본적으로 handler return value는 Node, Bun, Cloudflare Workers 전반에서 완료될 때까지 await된 뒤 무시됩니다. `socket.send(JSON.stringify({ event: 'pong', data }))`처럼 runtime socket argument를 통해 명시적으로 reply를 보낼 수 있습니다. Return 기반 reply를 opt-in하려면 `replies: { mode: 'event-envelope' }`를 설정하세요. 그러면 올바른 `{ event: string, data?: unknown }` return이 handler settle 후 serialize되어 전송됩니다. 올바르지 않은 return은 계속 무시되며, `replies`를 생략하면 기존 기본 동작이 유지됩니다.

```typescript
NodeWebSocketModule.forRoot({ replies: { mode: 'event-envelope' } });

@OnMessage('ping')
handlePing(payload, _socket, _request, socketId) {
  return { event: 'pong', data: { payload, socketId } };
}
```
