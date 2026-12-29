# Streaming multipart consumption · Optional Early Hints capability

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./http-features.ko.md)

## Streaming multipart consumption

Use `parseMultipartStream(...)` from `@fluojs/runtime/web` for a standalone raw `Request` or
request-like body when large uploaded files must not be materialized as `Uint8Array` values. The
existing `parseMultipart(...)` API remains the explicit buffered mode. Select exactly one mode for
a request: buffered and streaming parsing of the same body reject with
`MultipartBodyConsumedError`.

```typescript
import {
  parseMultipartStream,
  type MultipartFilePart,
} from '@fluojs/runtime/web';

for await (const part of parseMultipartStream(request, {
  maxFieldSize: 1 * 1024 * 1024,
  maxFields: 20,
  maxFiles: 4,
  maxFileSize: 20 * 1024 * 1024,
  maxHeaderSize: 8 * 1024,
  maxTotalSize: 25 * 1024 * 1024,
})) {
  if (part.kind === 'field') {
    continue; // part.name and part.value
  }

  const file: MultipartFilePart = part;
  await store(file.stream); // finish or cancel before reading the next part
}
```

For Node.js, Express, Fastify, and Web application dispatch, opt in at application bootstrap with
`multipart.strategy: 'stream'`. The route receives the same `AsyncIterable<MultipartPart>` through
`RequestContext.request.body`; adapter dispatch creates the iterator but does not pull or buffer it
before the route consumes it.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    multipart: {
      strategy: 'stream',
      maxTotalSize: 25 * 1024 * 1024,
    },
  }),
  logger: createConsoleApplicationLogger(),
});

@Controller('/uploads')
class UploadController {
  @Post('/')
  async upload(_input: undefined, context: RequestContext) {
    for await (const part of context.request.body as AsyncIterable<MultipartPart>) {
      // Consume each file stream before advancing to the next part.
    }
  }
}
```

Streaming mode applies bounded field and header defaults. Buffered `parseMultipart(...)` preserves
its prior acceptance behavior for fields and headers unless `maxFieldSize`, `maxFields`, or
`maxHeaderSize` is explicitly configured.

`MultipartFilePart.stream` is a Web `ReadableStream<Uint8Array>` with parser-driven
backpressure: a file body is yielded before the complete request arrives, and the next request
chunk is read only when the active file stream needs it. File-stream cancellation, request abort,
parser failures, and every size/count/header limit cancel the active source and release the parser.
The parser accepts native Fetch `Request` values plus native async-iterable Node/Express/Fastify
request streams (directly or as `MultipartRequestLike` wrappers); it never exposes adapter-native
multipart objects or temporary-file APIs.

## Optional Early Hints capability

The runtime preserves the adapter-owned optional `context.response.earlyHints` capability without making it part of the required response method surface. Node.js, Express, and Fastify responses provide the writer; Web-standard response factories omit it so Bun, Deno, Workers, and custom Fetch hosts are detectable as unsupported before use. Early writes remain independent from final status, headers, body, and commit ownership. See the [`@fluojs/http` Early Hints contract](../../../http/docs/guides/early-hints.md#early-hints).

## Conditional request bootstrap

Runtime bootstrap accepts the `conditionalRequest` option from `@fluojs/http`. Its resolver returns explicit representation existence plus optional validators; it runs after middleware and guards, before interceptors and controller invocation. See the [`@fluojs/http` Conditional Requests contract](../../../http/docs/guides/conditional-requests.md#conditional-requests) for the resolver shape, RFC 9110 precedence, and `HEAD` rules.

## Access log observers

Pass `createAccessLogObserver(...)` through the bootstrap `observers` option to route portable request lifecycle records to application-owned structured logging. The observer preserves the dispatcher lifecycle for native adapters by selecting the complete fallback path; see the [`@fluojs/http` Access logging contract](../../../http/docs/guides/observability.md#access-logging) for trusted client identity and header allowlist requirements.

## Framework-Managed and Handler-Owned Responses

The normal request path is framework-managed: a handler returns a value, interceptors may transform it, and the runtime response writer commits it. This is the path where `@fluojs/serialization` can apply `SerializerInterceptor` to a returned DTO.

Advanced handlers can instead take response ownership by calling `RequestContext.response.send(...)`, `redirect(...)`, or a manual streaming helper. Once that response is committed, `SerializerInterceptor`, when present, bypasses serialization and returns the value it received from `next.handle()` unchanged. This does not freeze the chain result: other interceptors may still transform it. Independently, the dispatcher sees the committed response and skips a second success-response write, so it does not write the final interceptor-chain result. Direct response code must therefore produce the final safe payload before committing; a serializer cannot reshape it afterward.
