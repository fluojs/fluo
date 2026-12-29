# Handler return values and ACK replies

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./acknowledgements.ko.md)

Socket.IO gateway handlers use the shared `@fluojs/websockets` positional handler model: `(payload, socket, request, acknowledgement)`. Return values are awaited for error containment and ordering, but they are ignored; fluo does not convert a returned value into an implicit Socket.IO emit or ACK reply. When a migrated NestJS `@SubscribeMessage()` handler previously returned an ACK payload, rewrite it to call the `acknowledgement` callback explicitly or inject `SOCKETIO_SERVER` and emit through the raw server boundary.

```typescript
@OnMessage('ping')
handlePing(payload: unknown, _socket: Socket, _request: SocketIoHandshakeRequest, ack?: (response: unknown) => void) {
  ack?.({ event: 'pong', payload });
}
```
