# 서버 전송 이벤트

[전체 주제](./README.ko.md) · [관련 항목](./guides/streaming.ko.md#서버-전송-이벤트) · [English](./server-sent-events.md)

이 가이드는 HTTP 관련 문서의 SSE 계약과 서버 예제를 보완합니다.

## Managed streaming과 cleanup

Managed async iterable은 `SseResponse`와 같은 `encodeSseMessage(...)` 동작으로 변환됩니다. 일반 yield 값은 `data:` frame이 되고, `data` 필드가 있는 객체는 `event`, `id`, `retry`도 함께 제공할 수 있습니다. Dispatcher는 `RequestContext.request.signal`이 abort되거나 response stream이 닫히면 source 소비를 중단하고, write가 backpressure를 보고하면 `FrameworkResponseStream.waitForDrain()`을 기다리며, 완료 또는 source error 시 stream을 닫습니다. 같은 cancellation boundary가 진행 중인 `waitForDrain()`도 제한합니다. Request abort 또는 stream close는 settle되지 않은 drain promise보다 먼저 완료되고, 이후 dispatcher는 source iterator를 정확히 한 번 닫은 다음 request-scope disposal을 계속합니다. Stream write failure와 reject된 drain promise는 원래 error를 그대로 전파합니다. 취소 시에는 response stream을 즉시 닫고 request-scoped resource를 dispose하기 전에 source iterator의 `return()` cleanup을 기다립니다. Cleanup 실패는 이미 commit된 SSE response를 대체하지 않고 request observer와 dispatcher logger seam으로 보고됩니다. Source에서 던진 오류도 같은 committed-response error/observer 경계를 따릅니다.

Source read, frame encoding, stream write 또는 drain 실패를 포함한 모든 비정상 종료 시 dispatcher는 source가 이미 `done: true`를 보고한 경우를 제외하고 획득한 source iterator의 선택적 `return()`을 최대 한 번 호출합니다. Transport는 즉시 닫고 request observer의 finish 및 request-scoped resource의 dispose 전에 비동기 iterator cleanup을 기다립니다. Cleanup도 reject되거나 나중에 abort가 발생하더라도 operation 실패에서 던진 원래 값은 observer와 `onError`에 그대로 전달되며, 이미 commit된 SSE response는 대체되지 않습니다. Cleanup에는 여전히 source의 협조가 필요하며 dispatcher는 비협조적인 source를 강제로 settle시킬 수 없습니다.

Managed SSE는 `FrameworkResponse.stream`을 노출하는 adapter가 필요합니다. 활성 adapter가 response stream을 제공하지 않으면 dispatcher는 response를 처리된 것으로 표시하기 전에 managed async iterable을 거부하고, stream이 처리된 것으로 조용히 보고하는 대신 표준 dispatch error 경로(request error observer와 구성된 error response writer)를 통해 실패를 전달합니다. Dispatcher는 SSE header를 commit하기 전에 `[Symbol.asyncIterator]()`로 source iterator를 획득합니다. 획득이 throw하면 SSE transport, abort listener, stream close listener를 열지 않습니다. 아직 commit되지 않은 response는 같은 표준 dispatch error 경로를 따르고, 이미 commit된 response는 대체되지 않은 채 request error observer와 `onError`에 실패를 보고합니다. 획득 이후 SSE response commit이 실패하면 dispatcher는 실패를 보고하기 전에 획득한 iterator의 선택적 `return()`을 한 번 호출합니다.

## 브라우저 연결 소유권

브라우저 쪽에서는 해당 연결을 소유하는 React effect 안에서 `EventSource`를 만들고 cleanup 함수에서 항상 닫아야 합니다. 그래야 route 변경, Strict Mode remount, component unmount가 중복 stream을 남기지 않습니다.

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
      // 서버가 terminal status로 닫지 않는 한 브라우저가 자동으로 재연결합니다.
      console.warn('Order event stream disconnected; waiting for browser retry.');
    };

    return () => {
      source.close();
    };
  }, [orderId]);

  return <output>{events.join('\n')}</output>;
}
```

브라우저 `EventSource`는 호출자가 임의의 `Authorization` 헤더를 붙일 수 없습니다. SSE 엔드포인트는 same-origin cookie, `withCredentials`와 명시적인 CORS credentials 정책, 또는 guard가 검증하는 짧은 수명의 signed URL/query token으로 인증하세요. 내장 `EventSource` API가 아니라 fetch 기반 custom SSE client를 쓰는 경우가 아니라면 bearer header 브라우저 예제를 문서화하지 마세요.

## 운영 환경

운영 환경에서는 SSE 연결을 buffering 없이 오래 유지해야 합니다. 신뢰한 origin에 대해서만 CORS credentials를 허용하고, proxy buffering과 response transform을 비활성화하며(`SseResponse`는 `Cache-Control: no-cache, no-transform` 및 `X-Accel-Buffering: no`를 설정합니다), `text/event-stream`을 buffering하는 compression middleware를 피하고, load balancer 또는 platform idle timeout을 heartbeat interval보다 길게 두고, `sse.comment('heartbeat')` 같은 comment heartbeat를 보내며, 클라이언트가 재연결 후 replay가 필요할 때 `Last-Event-ID`를 처리할 수 있도록 충분한 event history를 보존하세요.

## 검증 근거

- [SSE response](../src/context/sse.ts)
- [Dispatcher](../src/dispatch/dispatcher.ts)
- [Backpressure 및 cancellation regression](../src/dispatch/dispatcher-sse-backpressure-cancellation.test.ts)
- [Manual SSE lifecycle regression](../src/dispatch/dispatcher-manual-sse-lifecycle.test.ts)
