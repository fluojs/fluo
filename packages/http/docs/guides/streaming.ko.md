# 서버 전송 이벤트

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./streaming.md)

호환 same-realm `@fluojs/http` 사본의 manual `SseResponse`는 complete non-enumerable versioned owner capability를 통해서만 인식합니다. full·fast dispatch 모두 observer와 request-scoped resource를 정확히 한 번 dispose하기 전에 해당 response의 원래 lifecycle completion을 기다립니다.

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

`@Sse(path)`는 `GET` 라우트를 등록하고 `text/event-stream` produced media type metadata를 선언합니다. Handler는 수동 stream 제어를 위해 `SseResponse`를, managed streaming을 위해 `AsyncIterable<SseMessage<T> | T>`를 반환할 수 있습니다. 수동 `SseResponse`는 명시적 close, request abort 또는 raw stream close까지 dispatch, observer, request-scoped resource를 유지하고 이후 정확히 한 번 해제합니다. Managed stream은 `encodeSseMessage(...)`를 사용하며 `FrameworkResponse.stream`을 노출하는 adapter가 필요합니다. 지원하지 않는 경우 표준 dispatch error 경로로 실패합니다.

`@fluojs/serialization`의 `SerializerInterceptor`를 provider로 등록해 global 또는 route interceptor로 사용해도 관리형 SSE source를 보존합니다. `text/event-stream` produced metadata가 있는 route의 실제 `AsyncIterable` 결과는 response commit 전에도 원래 객체와 receiver를 유지한 채 dispatcher로 전달됩니다. Interceptor는 source를 DTO로 펼치거나 iterator를 획득·선소비·wrapping하지 않습니다. 이 동작은 event별 decorator shaping을 제공하지 않으므로, payload filtering이 필요하면 애플리케이션이 yield 전에 `serialize(...)` 등을 명시적으로 적용해야 합니다(예: `yield { data: serialize(dto), event: 'updated' }`). SSE metadata만 있는 일반 DTO와 비SSE route는 기존 직렬화를 유지합니다. 등록 방법과 직렬화 경계는 [직렬화 인터셉터 가이드](../../../serialization/docs/guides/dto.ko.md#http-인터셉터와-함께-사용), 실제 HTTP frame 전달 회귀는 [`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts)를 참고하세요.

Dispatcher는 SSE header commit 전에 iterator를 획득하고 `FrameworkResponseStream.waitForDrain()`으로 backpressure를 처리하며, settle되지 않은 drain 중에도 request abort 또는 stream close가 발생하면 중단합니다. 완료 또는 실패 시 transport를 닫습니다. 비정상 종료 시 이미 `done: true`를 보고한 경우를 제외하고 획득한 iterator의 선택적 `return()`을 최대 한 번 호출하며, observer의 finish 및 request-scoped resource의 dispose 전에 비동기 cleanup을 기다립니다. Cleanup에는 source의 협조가 필요합니다. Operation 실패는 원래 던진 값을 유지하고 cleanup 실패는 보고하며, 이미 commit된 response는 대체하지 않습니다. Observable 값은 계속 범위 밖이며 RxJS dependency는 필요하지 않습니다.

브라우저 `EventSource`는 호출자가 임의의 `Authorization` 헤더를 붙일 수 없습니다. SSE 엔드포인트는 same-origin cookie, `withCredentials`와 명시적인 CORS credentials 정책, 또는 guard가 검증하는 짧은 수명의 signed URL/query token으로 인증하세요. 내장 `EventSource` API가 아니라 fetch 기반 custom SSE client를 쓰는 경우가 아니라면 bearer header 브라우저 예제를 문서화하지 마세요.

브라우저 연결 소유권, iterator 실패 및 cleanup 세부 동작, 운영 환경 설정은 [SSE 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/http/docs/server-sent-events.ko.md)를 참고하세요.
