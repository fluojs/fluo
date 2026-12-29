# Bounded Body Parsing

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./body-parser.ko.md)

`CloudflareWorkerAdapterOptions` inherits the runtime Web factory's HTTP-owned
`bodyParser` policy. `CloudflareWorkerHttpApplicationAdapter.create(...)` and
host configuration accept `'text'`, `'default'`, or a custom callback. Omission
retains MIME-based parsing and existing limits.

```typescript
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';

const adapter = CloudflareWorkerHttpApplicationAdapter.create({
  bodyParser: 'text', maxBodySize: 1_048_576, rawBody: true,
});
```

Headers and native Request identity are preserved. The runtime clone path keeps
the original body readable. Multipart remains independent. Parsing happens
before HTTP middleware/guards, so text alone does not guarantee auth order.
See the [HTTP contract and matrix](../../../http/docs/reference/body-parser.md#bounded-body-parser-policy)
for callback delegation, errors, empty bodies, and cancellation cooperation.
[`src/body-parser.test.ts`](../../src/body-parser.test.ts) runs the actual adapter with the shared wire fixture
and observes its `waitUntil` lifecycle. This is local Web conformance, not a
claim of a deployed Cloudflare isolate test.
