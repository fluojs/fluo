# Early Hints

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./early-hints.ko.md)

`FrameworkResponse.earlyHints` is an optional, request-scoped capability for HTTP `103` informational responses. Check for property presence before use; property absence means the active adapter cannot emit Early Hints. There is no required `FrameworkResponse.writeEarlyHints()` method and unsupported adapters never silently ignore a write.

```ts
import type { RequestContext } from '@fluojs/http';

async function render(_input: undefined, context: RequestContext) {
  const earlyHints = context.response.earlyHints;

  if (earlyHints) {
    await earlyHints.write({
      link: [
        '</styles.css>; rel=preload; as=style',
        '</app.js>; rel=modulepreload',
      ],
      'x-trace-id': 'render-1',
    });
  }

  context.response.setHeader('link', '</final.css>; rel=stylesheet');
  return { ok: true };
}
```

Each `write(...)` emits one `103`, so callers may await multiple writes before the final response. Every write requires at least one non-empty `link` value and may include additional informational fields with valid HTTP names and values. Header names are case-insensitive and cannot be repeated with different casing. Status-forbidden framing fields (`content-length` and `transfer-encoding`) are rejected before the native write. Early fields do not populate `response.headers`, change status, set `committed`, or become final-response headers.

Node.js, Express, and Fastify expose this capability. Fetch-style Web, Bun, Deno, and Cloudflare Workers responses omit it because their `Response` APIs cannot represent an informational response before the final response. A write after final commitment or a native validation/write failure rejects with `EarlyHintsWriteError` (`EARLY_HINTS_WRITE_FAILED`); a disconnect before settlement rejects with `RequestAbortedError` (`REQUEST_ABORTED`).
