# gRPC 스트리밍 완료

[English](./grpc-streaming.md)

facade는 `serverStream()`, `clientStream()`, `bidiStream()`을 지원합니다. 서버 writer는 스트림을 명시적으로 끝낼 수 있습니다.

```ts
import type { ServerStreamWriter } from '@fluojs/microservices';

export function finish(
  writer: ServerStreamWriter,
) {
  writer.end();
}
```

`ServerStreamWriter.write()`는 `void`를 반환하므로 backpressure 또는 drain 계약을 노출하지 않습니다. 회귀 테스트는 서버 스트리밍의 `end()` 완료, `ServerStreamWriter.error()` 전파, 서버 스트림 outbound 취소를 검증합니다. 별도 테스트는 서버, 클라이언트, 양방향 스트리밍 호출의 `AbortSignal` listener cleanup을 검증합니다.
