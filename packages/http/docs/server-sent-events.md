# Server-sent events

[All topics](./README.md) · [Related section](./guides/streaming.md#server-sent-events) · [한국어](./server-sent-events.ko.md)

This guide supplements the HTTP guide’s SSE contract and server example.

## Managed streaming and cleanup

Managed async iterables are converted with the same `encodeSseMessage(...)` behavior as `SseResponse`: plain yielded values become `data:` frames, while yielded objects with a `data` field may also provide `event`, `id`, and `retry`. The dispatcher stops consuming the source when `RequestContext.request.signal` aborts or the response stream closes, calls `FrameworkResponseStream.waitForDrain()` when a write reports backpressure, and closes the stream on completion or source errors. The same cancellation boundary bounds an in-flight `waitForDrain()`: request abort or stream close wins over an unsettled drain promise, after which the dispatcher closes the source iterator exactly once and continues request-scope disposal. Stream write failures and rejected drain promises still propagate their original errors. On cancellation, the dispatcher closes the response stream promptly and awaits the source iterator's `return()` cleanup before disposing request-scoped resources. Cleanup failures are reported through the request observer and dispatcher logger seams without replacing the already-committed SSE response. Thrown source errors follow the same committed-response error/observer boundary.

On any abnormal exit, including source read, frame encoding, stream write, or drain failure, the dispatcher calls the acquired source iterator's optional `return()` at most once unless the source has already reported `done: true`. It closes the transport promptly and awaits asynchronous iterator cleanup before request observers finish and request-scoped resources dispose. An operation failure retains its exact original thrown value through observers and `onError`, even if cleanup also rejects or a later abort arrives; the committed SSE response is not replaced. Cleanup still requires source cooperation: the dispatcher cannot force an uncooperative source to settle.

Managed SSE requires an adapter that exposes `FrameworkResponse.stream`. When the active adapter does not provide a response stream, the dispatcher rejects the managed async iterable before marking the response handled and surfaces the failure through the standard dispatch error path (request error observers and the configured error response writer) instead of silently reporting the stream as handled. The dispatcher acquires the source iterator through `[Symbol.asyncIterator]()` before it commits SSE headers. If acquisition throws, no SSE transport, abort listener, or stream-close listener is opened: an uncommitted response receives the same standard dispatch error path, and an already committed response reports the failure to request error observers and `onError` without being replaced. If committing the SSE response fails after acquisition, the dispatcher calls the acquired iterator's optional `return()` once before reporting the failure.

## Browser connection ownership

On the browser side, create the `EventSource` inside the React effect that owns it and always close it from the cleanup function so route changes, Strict Mode remounts, and component unmounts do not leave duplicate streams open:

```tsx
import { useEffect, useState } from 'react';

export function OrderEvents({ orderId }: { orderId: string }) {
  const [events, setEvents] = useState<string[]>([]);

  useEffect(() => {
    const source = new EventSource(`/orders/events?orderId=${encodeURIComponent(orderId)}`, {
      withCredentials: true,
    });

    source.addEventListener('ready', (event) => {
      setEvents((current) => [...current, event.data]);
    });

    source.onerror = () => {
      // Browsers reconnect automatically unless the server closes with a terminal status.
      console.warn('Order event stream disconnected; waiting for browser retry.');
    };

    return () => {
      source.close();
    };
  }, [orderId]);

  return <output>{events.join('\n')}</output>;
}
```

Browser `EventSource` does not let callers attach arbitrary `Authorization` headers. Authenticate SSE endpoints with same-origin cookies, `withCredentials` plus explicit CORS credentials policy, or a short-lived signed URL/query token that your guard validates. Do not document a bearer-header browser example unless you are using a custom fetch-based SSE client instead of the built-in `EventSource` API.

## Deployment

Operationally, keep SSE connections unbuffered and long-lived: allow credentials in CORS only for trusted origins, disable proxy buffering and response transforms (`SseResponse` sets `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`), avoid compression middleware that buffers `text/event-stream`, set load balancer or platform idle timeouts above your heartbeat interval, send comment heartbeats such as `sse.comment('heartbeat')`, and persist enough event history to honor `Last-Event-ID` when clients reconnect and need replay.

## Evidence

- [SSE response](../src/context/sse.ts)
- [Dispatcher](../src/dispatch/dispatcher.ts)
- [Backpressure and cancellation regression](../src/dispatch/dispatcher-sse-backpressure-cancellation.test.ts)
- [Manual SSE lifecycle regression](../src/dispatch/dispatcher-manual-sse-lifecycle.test.ts)
