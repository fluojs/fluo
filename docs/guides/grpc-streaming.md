# gRPC streaming completion

[한국어](./grpc-streaming.ko.md)

The facade supports `serverStream()`, `clientStream()`, and `bidiStream()`. A server writer can explicitly end the stream:

```ts
import type { ServerStreamWriter } from '@fluojs/microservices';

export function finish(
  writer: ServerStreamWriter,
) {
  writer.end();
}
```

`ServerStreamWriter.write()` returns `void`; it does not expose a backpressure or drain contract. Regression coverage proves server-streaming `end()` completion, `ServerStreamWriter.error()` propagation, and server-stream outbound cancellation. Separate tests cover `AbortSignal` listener cleanup in server-, client-, and bidirectional streaming calls.
