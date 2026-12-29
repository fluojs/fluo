# Web Streams SSR

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./streaming.ko.md)

Return one `ReactElement` through a configured application page renderer, or return
`createReactServerEntry(...)` explicitly, to stream HTML through the existing fluo HTTP dispatcher.
Guards, interceptors, module middleware, route headers, `@HttpCode(...)`, DTO binding, request scopes,
and duplicate route detection all run before `renderReactResponse(...)` finalizes the HTML response.

```tsx
import { HttpCode, RequestDto, FromPath } from '@fluojs/http';
import { Router, Path, createReactServerEntry } from '@fluojs/react';

class DashboardRequest {
  @FromPath('id')
  id = '';
}

@Router('/dashboard')
class DashboardRouter {
  @HttpCode(206)
  @Path('/:id')
  @RequestDto(DashboardRequest)
  show(input: DashboardRequest) {
    return createReactServerEntry(<main>Dashboard {input.id}</main>, {
      headers: { 'x-react-page': 'dashboard' },
      onRecoverableError(error, context) {
        // Report through your application logger; the response status is already committed.
        void error;
        void context;
      },
    });
  }
}
```

The renderer uses `react-dom/server` `renderToReadableStream(...)` by default, preserves Suspense
streaming, writes `Content-Type: text/html; charset=utf-8`, forwards `RequestContext.request.signal`
when an adapter provides one, and throws shell render failures before response bytes are committed.
Recoverable Suspense errors are reported through `onRecoverableError` and do not rewrite an already
committed status. Call `renderReactResponse(entry, requestContext)` directly only when a custom
handler needs to finalize the response itself instead of returning the entry to the dispatcher.
On streaming hosts, an early response-sink close or a failed `write(...)` / `waitForDrain()` cancels
the unfinished React reader exactly once and releases its lock. Sink failures remain the reported
failure rather than being replaced by reader-cancellation cleanup.
One producer read is active at a time. After a sink `write(...)` returns `false`, no
next read starts until `drain` or close; disconnect cancels unfinished work and
the HTTP dispatcher disposes the request scope. This is a producer scheduling
rule, not a whole-process memory bound. A shell can reach the client while a
Suspense descendant is gated only after the HTTP handler's required awaits and
only if every intervening host flushes partial responses. Buffered hosts first
collect all chunks into a final contiguous array (roughly two body copies plus
overhead during collection), then commit; no public HTML output-size cap exists.
See the [Node/Fastify deployment recipe](../../../platform-fastify/docs/guides/native.md#streaming-responses)
and [socket and buffered evidence](../../../../docs/guides/react-performance-benchmarks.md).
