# Server-sent events

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./streaming.ko.md)

Manual `SseResponse` values from a compatible same-realm `@fluojs/http` copy are recognized only through their complete non-enumerable versioned owner capability. Full and fast dispatch both wait for that response's original lifecycle completion before observers and request-scoped resources dispose, exactly once.

```ts
import { Controller, Sse, type SseMessage } from '@fluojs/http';

@Controller('/orders')
export class OrdersEventsController {
  @Sse('/events')
  async *stream(): AsyncIterable<SseMessage<{ status: string }> | { heartbeat: true }> {
    yield { data: { status: 'connected' }, event: 'ready', id: 'orders-ready' };

    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      yield { heartbeat: true };
    }
  }
}
```

`@Sse(path)` registers a `GET` route and declares `text/event-stream` produced media type metadata. Handlers may either return `SseResponse` for manual stream control or return `AsyncIterable<SseMessage<T> | T>` for managed streaming. A manual `SseResponse` keeps dispatch, observers, and request-scoped resources active until explicit close, request abort, or raw stream close; those lifecycle stages then release exactly once. Managed streams use `encodeSseMessage(...)` and require an adapter exposing `FrameworkResponse.stream`; missing support fails through the standard dispatch error path.

Registering `SerializerInterceptor` from `@fluojs/serialization` as a provider and using it globally or on a route preserves managed SSE sources. An actual `AsyncIterable` result on a route with `text/event-stream` produced metadata reaches the dispatcher with its original object and receiver even before response commit. The interceptor does not flatten the source into a DTO, acquire an iterator, consume it ahead of dispatch, or wrap it. This does not provide decorator shaping for individual events: applications that need payload filtering must explicitly apply `serialize(...)` or equivalent before yielding, for example `yield { data: serialize(dto), event: 'updated' }`. Ordinary DTO results with SSE metadata and non-SSE routes retain existing serialization. See the [serialization interceptor guide](../../../serialization/docs/guides/dto.md#http-response-shaping-with-an-interceptor) for registration and serialization boundaries, and [`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts) for the real HTTP frame delivery regression.

The dispatcher acquires the iterator before committing SSE headers, honors backpressure through `FrameworkResponseStream.waitForDrain()`, and stops on request abort or stream close even during an unsettled drain. Completion or failure closes the transport. On abnormal exit, the acquired iterator's optional `return()` runs at most once unless it already reported `done: true`; asynchronous cleanup must settle before observers finish and request-scoped resources dispose. Cleanup requires source cooperation. Operation failures retain their original thrown values, cleanup failures are reported, and committed responses are never replaced. Observable values remain out of scope and no RxJS dependency is required.

Browser `EventSource` does not let callers attach arbitrary `Authorization` headers. Authenticate SSE endpoints with same-origin cookies, `withCredentials` plus explicit CORS credentials policy, or a short-lived signed URL/query token that your guard validates. Do not document a bearer-header browser example unless you are using a custom fetch-based SSE client instead of the built-in `EventSource` API.

For browser connection ownership, detailed iterator failure and cleanup behavior, and deployment guidance, see the [SSE detail guide](https://github.com/fluojs/fluo/blob/main/packages/http/docs/server-sent-events.md).
