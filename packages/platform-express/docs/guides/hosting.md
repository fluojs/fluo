# Common Patterns · Multipart streaming

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./hosting.ko.md)

## Common Patterns

### Early Hints

Express responses expose the optional `context.response.earlyHints` capability backed by the underlying Node `ServerResponse`. Await one `write(...)` per `103`; multiple writes are observable before the final response. Early fields stay separate from Express final headers, status, body, and commit state. Missing capability means unsupported, while late writes and disconnects reject deterministically instead of becoming no-ops.

### Handling Streaming Responses (SSE)
The Express adapter supports Server-Sent Events (SSE) via the shared `SseResponse` utility, abstracting away the Express-specific stream handling.

Express-backed response streams also honor the shared fluo backpressure contract: `response.stream.waitForDrain()` settles on `drain`, `close`, or `error`, so streaming writers do not hang when clients disconnect before backpressure clears.

```typescript
import { Sse, SseResponse, type RequestContext } from '@fluojs/http';

@Sse('events')
async streamEvents(_input: undefined, ctx: RequestContext) {
  const events = new SseResponse(ctx);
  events.send({ data: 'hello' }, { event: 'ready' });
  return events;
}
```

### Body Parsing and Multipart
`rawBody` preservation is opt-in (`rawBody: true`), and multipart requests do not expose `rawBody`. Put multipart limits in the static creation options object. When `multipart.maxTotalSize` is not set, `maxBodySize` becomes the default total multipart payload cap so body-size limits stay portable across HTTP adapters.

```typescript
const adapter = ExpressHttpApplicationAdapter.create({
  port: 3000,
  rawBody: true,
  multipart: {
    maxTotalSize: 10 * 1024 * 1024,
  },
});
```

### Express/Connect Middleware Boundary
The Express adapter preserves Express as the host HTTP engine, but request pipeline middleware remains dispatcher-owned. Register portable middleware through the fluo `Middleware` contract:

The adapter constructs and owns its Express application. Adopting or reusing an existing Express application is unsupported. Native Express handlers must be supplied through construction-time `nativeMiddleware`; after bootstrap, calling `use(...)` to append to the native stack is not a supported surface. Prefer rewriting portable behavior as fluo `Middleware`.

```typescript
import type { Middleware } from '@fluojs/http';

const compressionHeaders: Middleware = {
  async handle(context, next) {
    context.response.setHeader('vary', 'Accept-Encoding');
    await next();
  },
};

const app = await FluoFactory.create(AppModule, {
  adapter: ExpressHttpApplicationAdapter.create({ port: 3000 }),
  middleware: [compressionHeaders],
});
```

Do not pass an Express/Connect function such as `compression()` directly as fluo middleware. If a migration must retain a native handler, register it explicitly before adapter construction completes:

```typescript
import type { RequestHandler } from 'express';

const legacyRequestTag: RequestHandler = (_request, response, next) => {
  response.setHeader('x-migration-host', 'express');
  next();
};

const adapter = ExpressHttpApplicationAdapter.create({
  nativeMiddleware: [legacyRequestTag],
  port: 3000,
});
```

`nativeMiddleware` is mounted in array order before the adapter's Express Router and catch-all fluo dispatch. Calling `next()` continues into fluo middleware, guards, interceptors, and handlers. Ending the native response stops there without entering fluo dispatch. Thrown/rejected errors and `next(error)` remain in the Express error chain, so place any native Express error handler after the middleware it handles in the same array; fluo error filters and envelopes do not translate failures that occur before dispatch.

The native stack is fixed when the adapter is created. The adapter owns its Node HTTP/S listener and connections, but it does not discover or dispose timers, clients, or other resources captured by native middleware; application bootstrap code must release those resources. Keep route behavior, request-context mutation, and cross-platform concerns in fluo middleware, guards, or interceptors.

### Native Route Registration with Safe Fallback
The adapter pre-registers semantically safe Express Router handlers for explicit `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, and `HEAD` routes and still dispatches those requests through the shared fluo dispatcher.

For semantically safe unversioned routes, Express hands the pre-matched descriptor and params to the shared dispatcher so eligible singleton-safe handlers can complete on the dispatcher fast path and other handlers can fall back without duplicate route matching, while guards, interceptors, observers, body parsing, raw body capture, SSE, and error responses stay on the same framework-owned execution path.

If app middleware rewrites the framework request method or path after the adapter attaches a native handoff, the dispatcher treats that handoff as stale and rematches the rewritten request instead of reusing the original Express match.

To avoid changing documented fluo semantics, overlapping same-shape param routes such as `/:id` and `/:slug`, `@All(...)` handlers, `OPTIONS` ownership, non-URI versioning, and requests that rely on fluo's duplicate-slash/trailing-slash normalization stay on the catch-all fallback path.

### Startup Retry and Shutdown
`listen()` retries `EADDRINUSE` according to `retryDelayMs` and `retryLimit` only while the adapter remains open. Concurrent `listen()` calls share the first caller's in-flight startup lifecycle and dispatcher instead of starting overlapping retry loops. If `close()` is called while startup is waiting in that retry loop, the adapter aborts the shared listen attempt and waits for it to settle before `close()` resolves, even when the underlying Node server has not reached the listening state yet. A `listen()` call made while `close()` is in progress rejects and can be retried after `close()` resolves. Releasing the blocked port after `close()` resolves cannot make the adapter bind later; callers must invoke `listen()` again explicitly to start it.

If the same adapter instance is listened again after close, its native route descriptor registry refreshes from the new dispatcher before traffic is served. Retained Express Router layers resolve only current descriptors and otherwise fall back to full dispatcher matching, so native handoff metadata never points at a previous application graph.

## Multipart streaming

Set `multipart: { strategy: 'stream' }` when bootstrapping Express to expose multipart parts through `RequestContext.request.body` as an `AsyncIterable`. Express creates the iterator without pre-reading or buffering it; consuming a file part pulls its bytes on demand. Buffered multipart parsing remains the default, exposes fields and `request.files`, and cannot be combined with stream consumption for the same request body.

Runtime route dispatch owns an iterator created for a route and automatically calls `return()` after the handler finishes, cancelling and releasing an active source. Standalone `parseMultipartStream(...)` consumers own that responsibility: consume the iterator to completion or call `return()` when ending early.
