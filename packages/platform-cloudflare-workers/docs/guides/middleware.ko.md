# 엣지 네이티브 미들웨어

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./middleware.md)

표준 fluo 미들웨어(CORS, Global Prefix 등)는 `FluoFactory.create(...)`를 통해
완전히 지원되며 Cloudflare 환경에 최적화되어 있습니다.
`CloudflareWorkerHttpApplicationAdapter.create(...)`는 adapter가 소유하는 parsing 및
websocket-pair 옵션만 받습니다. Routing 및 middleware 옵션은
`FluoFactory.create(...)`에 직접 전달하거나 host-owned lazy capability가 필요할 때
fixed-module host option으로 전달하세요.

```typescript
const worker = CloudflareWorkerApplicationHost.create(AppModule, {
  globalPrefix: 'api/v1',
  cors: { origin: '*' },
});
```

## 동작 참고

- Public concrete `CloudflareWorkerHttpApplicationAdapter.fetch(request, env, executionContext)` 계약은 Worker `executionContext`를 필수로 요구합니다. Direct caller는 모든 HTTP, SSE, WebSocket ingress가 `executionContext.waitUntil(...)`에 active work를 등록하도록 실제 세 번째 `ctx` 인수를 전달해야 합니다. Migration: direct two-argument adapter call을 `adapter.fetch(request, env, ctx)`로 바꾸세요.
- `fetch()`는 `listen()` 또는 lazy host가 dispatcher를 binding한 뒤 active work를 `executionContext.waitUntil(...)`에 등록합니다. Upgraded server WebSocket은 terminal `close` event까지 해당 lifecycle과 close drain을 유지합니다. 그 lifecycle boundary 전에는 upgrade request와 HTTP dispatch가 application handler에 도달하지 않습니다.
- Body가 있는 응답에서 `Content-Type`의 첫 세미콜론 앞 주 미디어 타입의 앞뒤 공백을 제거한 뒤, 대소문자 구분 없이 `text/event-stream`과 정확히 일치할 때만 SSE로 추적합니다. 예를 들어 `text/event-stream; charset=utf-8`은 추적하지만, 다른 타입의 매개변수에만 `text/event-stream`이 있으면 추적하지 않습니다. 비-SSE 응답은 그대로 반환하며, 소비하지 않은 body는 디스패치가 끝난 뒤 drain을 붙잡지 않습니다. SSE는 `fetch()`가 응답을 먼저 반환할 수 있으며, `waitUntil`과 `close()`는 디스패치가 끝나고 body가 종료되거나 취소될 때까지 기다립니다. Reader 획득 후 추적 응답 인계가 실패하면 원본 reader를 취소하고 잠금 해제를 시도합니다. 생산자의 취소 완료를 기다리지 않고 최초 오류를 그대로 전파하며, 디스패치는 계속 추적합니다.
- `maxBodySize` 같은 adapter option은 `CloudflareWorkerHttpApplicationAdapter.create(...)`가 검증합니다. `globalPrefix`, `cors`, `middleware`, `securityHeaders` 같은 application option은 `FluoFactory.create(...)` 또는 fixed-module host configuration에 속합니다.
- WebSocket upgrade는 HTTP dispatch와 같은 listen boundary가 소유합니다. `listen()` 전의 upgrade request는 설정된 binding에 도달하지 않으며, adapter가 한 번이라도 listen한 뒤 defined binding을 교체하거나 해제하려는 시도는 Worker upgrade ownership을 바꾸는 대신 빠르게 실패합니다. 다른 websocket binding이 필요하면 새 adapter를 생성하세요.
- 직접 사용하는 adapter의 `close()`는 종료 중과 종료 후 새 HTTP 및 WebSocket upgrade 요청을 차단하며, 명시적으로 `listen()`해야 다시 수락합니다. Lazy host는 adapter drain이 시작되기 전에 두 fetch 경로를 차단하고, drain timeout 발생 시 recovery를 포함한 application 종료가 성공한 뒤에만 generation을 해제합니다.
- Worker `fetch(...)` dispatch path는 body를 포함하는 RFC `QUERY` route와 `PURGE` 같은 uppercase extension method를 보존하며, method token과 parsed body는 동일한 fetch dispatch seam을 통해 등록된 route에 도달합니다.
- Multipart request는 `rawBody`를 보존하지 않습니다.
- Worker `env` 객체는 각 `FrameworkRequest`에 `request.cloudflare.env`로 연결되고 Worker execution context는 `request.cloudflare.executionContext`로 제공됩니다. 직접 `FluoFactory.create(...)`는 exported `fetch(...)`가 traffic을 처리하기 전에 module registration을 완료합니다. `CloudflareWorkerApplicationHost.create(AppModule, options)`는 미리 선언한 root module과 option을 유지하므로 fetch-time `env`는 request dispatch 중에만 연결됩니다. 첫 명시적 Worker environment가 module registration 전에 root module 또는 final bootstrap option을 선택해야 하면 `{ fromEnv }` overload를 사용하세요. 이 API의 `ready(env)`는 environment를 요구하고 첫 environment의 module과 option을 host instance마다 한 번 cache하며, 그 configuration에서 application generation마다 하나의 application을 생성합니다. 성공한 close 뒤에는 factory를 다시 실행하거나 이후 environment를 bootstrap configuration으로 수용하지 않고 application을 재시작합니다. 어느 경로든 의도적으로 request별인 binding에는 request-bound `request.cloudflare.env`를 사용하세요.
