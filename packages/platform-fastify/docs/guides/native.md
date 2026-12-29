# Native Raw Request and Response Objects · Server-Backed Real-Time

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./native.ko.md)

## Native Raw Request and Response Objects

Use the portable `FrameworkRequest` and `FrameworkResponse` fields and methods on `RequestContext` by default. Read request data through `context.request`, then write status, headers, redirects, and bodies through `context.response`; this keeps controllers portable across fluo HTTP adapters.

Fastify's shared `raw` fields are intentionally asymmetric: `context.request.raw` is the underlying Node.js `IncomingMessage`, while `context.response.raw` is Fastify's `FastifyReply`. The request raw object is not a `FastifyRequest`, and the response raw object is not a Node.js `ServerResponse`.

Do not rely on unsafe casts of those `unknown` fields when migrating NestJS `@Req()` or `@Res()` code. This adapter does not currently expose a typed Fastify-native request accessor. If a portable framework operation cannot satisfy a native Fastify requirement, request a contract-preserving typed accessor rather than coupling shared controller code to a cast.

## Server-Backed Real-Time
Fastify provides a `server-backed` capability that allows `@fluojs/websockets` to attach directly to the underlying Node.js HTTP server.

After the underlying `close()` settles, the first `getServer()`, `getRealtimeCapability()`, or `listen()` call acquires one new Fastify host for the next lifecycle. Repeated lookups, lookups during startup, and lookups after listening all return the same server, so realtime integrations attached during a new application's bootstrap use the actual next listener. Getters do not run `configureFastify`; configuration runs once during that host's `listen()` process, before internal plugins and routes are registered. If the close wait times out while the underlying close is still in flight, getters keep the closing host and `listen()` waits for the underlying shutdown to settle.

```typescript
@WebSocketGateway({ path: '/ws' })
export class MyGateway {}
```

## Streaming Responses
Fastify-backed response streams support the shared fluo stream contract used by SSE and other streaming writers. `response.stream.waitForDrain()` settles when the underlying response emits `drain`, `close`, or `error`, so writers do not hang when a client disconnects or the stream closes before backpressure clears.

For early React shell delivery, keep the official Fastify Node listener and the
HTTP-selected page route, then configure any reverse proxy to forward response
headers and chunks as they arrive. If gzip is applied at that boundary, use
incremental compression with `Z_SYNC_FLUSH` (or verify an equivalent flush);
the real-socket gzip proxy fixture receives and decodes shell bytes before its
Suspense descendant is released. A proxy that collects the entire body and
then calls `gzipSync(...)` buffers the shell until completion and is **not**
an early-delivery configuration. Static assets remain under the application's
HTTP asset route and retain their own MIME/encoding policy. An upstream
`flushHeaders()` alone does not override proxy or compression buffering.
Node's `writableHighWaterMark` and `writableLength` describe a local writable
queue, not an upper bound on React queues, socket buffers, or RSS; measure
actual sizes and concurrency for your deployment.

## Native Fastify Configuration
Use portable fluo middleware by default. When a migration must retain a Fastify-native plugin, hook, or instance customization, configure it through the construction-time `configureFastify` seam:

```typescript
const adapter = FastifyHttpApplicationAdapter.create({
  configureFastify: async (fastify) => {
    fastify.addHook('onRequest', async (request, reply) => {
      reply.header('x-native-request-id', request.id);
    });
    fastify.setReplySerializer((payload) => JSON.stringify(payload) ?? '');
  },
  port: 3000,
});
```

`configureFastify` runs once for each Fastify instance that the adapter creates, before fluo registers its multipart, raw-body, native-route, and wildcard-route handling. A thrown or rejected configuration prevents that `listen()` call from starting; the failed instance is not configured again, while a later `listen()` after a successful `close()` configures the newly created instance once. Although this seam can call `setReplySerializer(...)`, the adapter serializes fluo response payloads before handing them to Fastify, so an instance serializer does not customize fluo responses.

The adapter continues to own routing, CORS, logging, multipart and raw-body behavior, response semantics, and shutdown. Do not retain or mutate the Fastify instance after bootstrap, adopt an existing Fastify instance, or use this hook as a native-route bypass. Move portable request behavior to fluo `middleware` instead.

## Native Route Registration with Safe Fallback
When fluo route metadata can be translated directly, the adapter registers Fastify-native per-route handlers for explicit `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, and `HEAD` routes instead of sending every request through a single wildcard route. For semantically safe unversioned routes, those native handlers hand a pre-matched descriptor and params to the shared fluo dispatcher so duplicate route matching is skipped without changing framework-owned guards, interceptors, observers, SSE, multipart, raw body, streaming, or error handling.

Conflicting normalized param shapes, `@All(...)`, non-URI versioning, and duplicate-slash / trailing-slash variants use wildcard fallback to preserve fluo matching semantics. If app middleware rewrites the framework request method or path after a native handoff was attached, the dispatcher ignores that stale handoff and rematches the rewritten request.

Validated custom methods such as `QUERY` and `PURGE` also stay on wildcard fallback dispatch instead of receiving native fluo route handoffs. Fastify must know a method name before its wildcard route can accept that request, so the adapter registers descriptor custom methods with Fastify as body-bearing methods while still leaving route selection to fluo. `ALL` is never registered as a wire method, and `CONNECT` remains outside ordinary controller routing conformance.

Unmatched paths, portability-sensitive multipart requests, and unsupported methods such as `OPTIONS` retain wildcard fallback unless explicitly owned by a fluo route. Fastify slash normalization stays aligned with fluo routing; CORS remains owned by fluo middleware. See the [native integration detail guide](https://github.com/fluojs/fluo/blob/main/packages/platform-fastify/docs/native-integration.md) for configuration and fallback details.

Concurrent `listen()` calls share one startup promise and preserve the dispatcher from the first call. After startup, repeated `listen()` calls are no-ops that keep the live listener and dispatcher unchanged. A `listen()` call made while `close()` is in flight waits for shutdown to settle, starts a fresh listener, and resolves only after that listener is ready. Calling `close()` while startup is retrying a busy port cancels the retry loop and waits for it to settle before reporting shutdown completion, so a closed adapter cannot bind later after the caller believes shutdown finished. If an adapter instance is listened again after close, native route handlers refresh their dispatcher descriptors before serving traffic so request handoff metadata cannot point at a previous application graph.
