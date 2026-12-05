# HTTP 라우팅, guard와 응답

[English](./http-request.md)

`@Controller('/posts/:postId/comments')`처럼 Controller 접두사에 파라미터를 넣을 수 있습니다. 부모/자식 Controller를 중첩하는 API를 제공하지 않습니다. `QUERY` 같은 커스텀 메서드는 `@Route`로 선언합니다. `ALL`은 와일드카드이지 `CONNECT` 터널 처리나 커스텀 OpenAPI operation 선언 방법이 아닙니다.

Guard는 DTO 바인딩 전에 실행되며 context 하나를 받습니다.

```ts
import { type GuardContext } from '@fluojs/http';

export class TenantHeaderGuard {
  canActivate(context: GuardContext) {
    return typeof context.requestContext.request.headers['x-tenant'] === 'string';
  }
}
```

어댑터가 취소 signal을 할당할 수 없으면 `FrameworkRequest.isAborted()`를 사용합니다. Async context 저장소가 없는 호스트의 synchronous-only fallback은 application-owned 비동기 작업에 전파되지 않습니다. Fast path는 transient controller의 identity를 보존합니다. Managed SSE 취소로 `waitForDrain()`이 중단돼도 iterator와 request scope가 정리돼야 합니다.

## Framework-managed response와 handler-owned response

WebSocket upgrade 시 Node guard는 네이티브 요청(`request.headers.authorization`)을 받고 Bun과 Workers는 `request.headers.get('authorization')`을 사용합니다. Room broadcast용 `WebSocketRoomService`는 인터페이스이며 주입 토큰이 아닙니다. Node에서는 `@Inject(NodeWebSocketGatewayLifecycleService)`를, Bun과 Workers에서는 해당 런타임의 토큰을 사용합니다. Node의 backpressure 정책은 fetch-style runtime에 적용되지 않습니다.

이미 커밋한 응답에서 serializer는 `next.handle()`에서 받은 값을 그대로 반환합니다. 다른 interceptor는 chain 결과를 계속 변환할 수 있지만 dispatcher는 두 번째 success-response write를 건너뜁니다.
