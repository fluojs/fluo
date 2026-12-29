# Web Streams SSR

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./streaming.md)

Configured application page renderer를 통해 `ReactElement` 하나를 반환하거나
`createReactServerEntry(...)`를 명시적으로 반환하면 기존 fluo HTTP dispatcher를 통해 HTML을
streaming합니다. Guard, interceptor, module middleware, route header, `@HttpCode(...)`, DTO binding,
request scope, duplicate route detection은 모두 `renderReactResponse(...)`가 HTML response를 finalize하기
전에 실행됩니다.

```tsx
import { HttpCode, RequestDto, FromPath } from '@fluojs/http';
import { Router, Path, createReactServerEntry } from '@fluojs/react';

class DashboardRequest {
  @FromPath('id')
  id = '';
}

@Router('/dashboard')
class DashboardRouter {
  @HttpCode(206)
  @Path('/:id')
  @RequestDto(DashboardRequest)
  show(input: DashboardRequest) {
    return createReactServerEntry(<main>Dashboard {input.id}</main>, {
      headers: { 'x-react-page': 'dashboard' },
      onRecoverableError(error, context) {
        // 애플리케이션 logger로 보고하세요. response status는 이미 committed 상태입니다.
        void error;
        void context;
      },
    });
  }
}
```

Renderer는 기본적으로 `react-dom/server`의 `renderToReadableStream(...)`을 사용하고, Suspense streaming을
보존하며, `Content-Type: text/html; charset=utf-8`을 기록합니다. Adapter가 제공한
`RequestContext.request.signal`을 전달하고, shell render failure는 response byte가 commit되기 전에
throw합니다. Recoverable Suspense error는 `onRecoverableError`로 보고되며 이미 committed된 status를 다시
쓰지 않습니다. Handler가 entry를 dispatcher에 반환하지 않고 직접 response를 finalize해야 할 때만
`renderReactResponse(entry, requestContext)`를 호출하세요.
Streaming host에서는 response sink가 일찍 닫히거나 `write(...)` / `waitForDrain()`이 실패하면 완료되지
않은 React reader를 정확히 한 번 cancel하고 lock을 해제합니다. Sink failure는 reader cancellation cleanup에
의해 대체되지 않고 원래 failure로 보고됩니다.
Producer read는 한 번에 하나만 활성화됩니다. Sink `write(...)`가 `false`를 반환한 뒤에는
`drain` 또는 close 전까지 다음 read를 시작하지 않습니다. 연결이 끊기면 완료되지 않은
작업을 취소하고 HTTP dispatcher가 request scope를 폐기합니다. 이는 producer 진행
규칙이지 process 전체 메모리 상한이 아닙니다. HTTP handler가 필요로 하는 `await`가
끝나고 사이에 있는 모든 host가 부분 response를 flush할 때에만, Suspense descendant가
gate된 동안 shell이 client에 도착할 수 있습니다. Buffered host는 모든 chunk를 모은
뒤 최종 연속 배열을 만들고 나서 commit합니다(수집 중 body 약 두 사본과 부가 메모리).
공개 HTML 출력 크기 제한은 없습니다. [Node/Fastify 배포 레시피](../../../platform-fastify/docs/guides/native.ko.md#스트리밍-응답)와
[socket 및 buffered 근거](../../../../docs/guides/react-performance-benchmarks.ko.md)를 참고하세요.
