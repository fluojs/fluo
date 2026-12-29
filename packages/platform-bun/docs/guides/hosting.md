# Manual Fetch Handling

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./hosting.ko.md)

If you prefer to manage the Bun server yourself, you can use the fetch handler directly.
The `dispatcher` should come from the already bootstrapped application via `app.getHttpDispatcher()`. `createBunFetchHandler(...)` synchronously creates the fetch bridge and preserves raw-body and multipart request parsing, while shutdown ownership, websocket upgrades, and native `routes` acceleration remain responsibilities of the surrounding `Bun.serve(...)` host or the managed adapter path.

```typescript
import { createBunFetchHandler } from '@fluojs/platform-bun';

const handler = createBunFetchHandler({
  dispatcher: app.getHttpDispatcher(),
});

Bun.serve({
  fetch: handler,
  port: 3000,
});
```

## Native WebSocket Upgrade
The adapter supports Bun's native `server.upgrade()` through the `@fluojs/websockets/bun` binding. `getRealtimeCapability()` preserves fetch-style capability version 1 and adds the optional versioned `bindingInstallation` extension; first-party WebSocket and Socket.IO modules use that protocol-neutral installer before `app.listen()`, and the adapter parses the installed value into its Bun binding contract. Import `BunWebSocketModule.forRoot(...)` into the application module before `app.listen()` so the runtime can install that binding and discover the registered gateways.

```typescript
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { BunWebSocketModule } from '@fluojs/websockets/bun';

@WebSocketGateway({ path: '/ws' })
class MyGateway {}

@Module({
  imports: [BunWebSocketModule.forRoot()],
  providers: [MyGateway],
})
export class AppModule {}
```

## Native `routes` Object Acceleration
On Bun `>=1.2.3`, the adapter opportunistically registers safe static and parameterized fluo routes through `Bun.serve({ routes })` while still routing matched requests back through the shared fluo dispatcher.

For semantically safe unversioned routes, Bun hands the pre-matched descriptor and params to the shared dispatcher so duplicate route matching is skipped while raw body, multipart, SSE, error responses, shutdown drain behavior, and websocket upgrade delegation stay on the same shared execution path. If route shape parity is unsafe, such as same-shape parameter routes with different param names, `ALL`-method handlers, normalization-sensitive paths, or non-URI versioning, the adapter falls back to fetch-only dispatch for those routes instead of changing fluo semantics.

If app middleware rewrites the framework request method or path after a Bun native handoff is attached, the dispatcher discards that stale handoff and rematches the rewritten request. Unsupported methods such as `OPTIONS` and CORS preflight behavior remain owned by the shared dispatcher/middleware path unless a fluo route explicitly owns them.

Validated custom routes such as `QUERY` and `PURGE` intentionally remain on the fetch fallback even when Bun native `routes` acceleration is available. Bun receives the original method and body through `Request`, and the shared dispatcher performs exact-method matching before `ALL`. `CONNECT` remains outside ordinary controller routing conformance.
