# Auth guards, safe CORS defaults, and bounded payloads

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./guards.ko.md)

Use `SocketIoModule.forRoot(...)` to require explicit namespace/message auth, keep CORS in a deny-by-default posture, and cap inbound Engine.IO payload size.

```typescript
SocketIoModule.forRoot({
  auth: {
    connection({ socket }) {
      return socket.handshake.auth.token === 'demo-token'
        ? true
        : { message: 'Authentication required.' };
    },
    message({ payload }) {
      return payload === 'allowed'
        ? true
        : { message: 'Forbidden event.' };
    },
  },
  cors: {
    origin: ['https://app.example.com'],
  },
  engine: {
    maxHttpBufferSize: 65_536,
  },
});
```

When `cors` is omitted, `@fluojs/socket.io` defaults to `{ credentials: false, origin: false }` so cross-origin exposure stays opt-in. When `engine.maxHttpBufferSize` is omitted, the adapter applies a bounded 1 MiB Engine.IO payload limit. Defaults also include `buffer.maxPendingMessagesPerSocket: 128`, `buffer.overflowPolicy: 'drop-oldest'`, and `shutdown.timeoutMs: 5000`. Set `buffer.overflowPolicy` to `'drop-oldest'` to retain the newest pending events, `'drop-newest'` to preserve the already queued events, or `'close'` to disconnect a socket that exceeds the bound. The `buffer` options bound inbound events that arrive after a socket connects but before its connection handlers become ready; they do not control outbound emits or Socket.IO reconnect buffering. Configured `transports` are enforced on both Node-backed and Bun engine paths, so clients that use an unlisted transport are rejected during the Engine.IO handshake. Explicit `engine.maxHttpBufferSize`, `buffer.maxPendingMessagesPerSocket`, and `shutdown.timeoutMs` values must be positive integers; invalid explicit values fail during module registration instead of falling back to defaults.

Static `@WebSocketGateway({ path })` namespaces are owned by fluo's gateway discovery and are not treated as Socket.IO dynamic child namespaces. The adapter keeps Socket.IO's `cleanupEmptyChildNamespaces` behavior disabled for those static namespaces. If application code creates dynamic child namespaces through raw `SOCKETIO_SERVER` access, that ownership and cleanup policy stays with the application-level Socket.IO integration.

During application shutdown, Socket.IO owns cleanup for connected Socket.IO clients, but the underlying HTTP server remains owned by the platform adapter or shared HTTP server integration that supplied it. The adapter detaches that HTTP server reference before `io.close(...)`, so client cleanup still runs while Socket.IO does not close adapter-owned/shared HTTP listeners. Accepted gateway connection, message, and disconnect work drains before managed namespace and socket state is cleared, within the same `shutdown.timeoutMs` bound. If graceful Socket.IO close exceeds that bound, the adapter force-disconnects managed Socket.IO clients; if force cleanup fails or accepted gateway work does not drain, the managed server reference and registries are retained. Runtime `onModuleDestroy()` and `onApplicationShutdown()` hooks share that one bounded terminal attempt; application-owned recovery code may call `SocketIoLifecycleService.retryShutdown()` for a distinct deliberate retry. Do not add a second manual socket-disconnect path around the same managed Socket.IO instance.

## Guard contracts

`auth.connection` receives `SocketIoConnectionGuardContext` before namespace connect handlers run. `auth.message` receives `SocketIoMessageGuardContext` before message handlers run. Guards accept by returning `true`, `undefined`, or no value. They reject by returning `false` or a `SocketIoGuardRejection` with `message`, optional `data`, and optional `disconnect`. Connection rejection uses Socket.IO's namespace connection error path. Message rejection is reported only through an acknowledgement callback supplied with that event, using an ACK payload shaped as `{ error, data }`; without an ACK callback, fluo emits no implicit client error event. An explicit `disconnect: true` still disconnects the socket. `SocketIoHandshakeRequest` stays runtime-neutral at the root export: Node-backed adapters provide a structurally typed HTTP handshake request and Bun provides a Web-standard `Request`.
