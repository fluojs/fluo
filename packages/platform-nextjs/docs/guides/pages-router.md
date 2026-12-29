# Pages Router

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./pages-router.ko.md)

Create one optional catch-all API Route. The exported config disables Next's
built-in body parser so Fluo receives the original request stream.

```typescript
// pages/api/[[...path]].ts
import {
  createNextPagesRouterHandler,
  type NextPagesRouterConfig,
} from '@fluojs/platform-nextjs/pages-router';

export default createNextPagesRouterHandler(() =>
  import('../../src/backend').then(({ nextAdapter }) => nextAdapter),
);
export const config = {
  api: {
    bodyParser: false,
  },
} satisfies NextPagesRouterConfig;
```

The Pages bridge converts the raw `IncomingMessage` into a Web request, keeps
Fluo body parsing and size limits authoritative, and streams the Web response
back through `ServerResponse`.

`GET` and `HEAD` remain bodyless. For other methods, a native request without
`Content-Length` or `Transfer-Encoding` has no Web request body, even if it
supplies `Content-Type`. `Content-Length: 0` or chunked framing with only the
final chunk instead produces an empty stream. For non-multipart parsing, an
absent body leaves Fluo's `body` and `rawBody` undefined and skips the custom
parser. Text mode reads an empty stream as `''`, a custom parser is called
once with `''`, and `rawBody: true` captures zero bytes in either mode. The
default parser still leaves `body` and `rawBody` undefined for zero bytes.

For `text/event-stream` responses with a body, the Pages bridge sends the
committed response headers before reading the first SSE frame. No initial
event or heartbeat is required to deliver the headers.

If transferring the Web response fails, including while copying status or
headers, the bridge cancels the body once through its reader or through the
unlocked body if no reader was acquired. It leaves an absent body or another
reader's lock alone. The bridge releases its reader lock and listeners, then
rejects with the original transfer error even if cancellation fails or the
client disconnects during cleanup.

Input is read on demand rather than queued ahead of the Fluo parser. An oversized
upload can receive HTTP 413 before it finishes; only after the response is sent
does the bridge discard the remaining input, without taking ownership of the
socket. Raw-body capture preserves the original bytes.

Client disconnects propagate to `context.request.signal` and cancel response
stream reads. A disconnect during lazy bootstrap ends that request without
dispatching it or cancelling the shared backend startup.
