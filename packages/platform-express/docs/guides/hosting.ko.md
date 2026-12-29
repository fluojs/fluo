# 주요 패턴 · Multipart 스트리밍

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./hosting.md)

## 주요 패턴

### Early Hints

Express response는 underlying Node `ServerResponse`를 사용하는 optional `context.response.earlyHints` capability를 노출합니다. `103` 하나마다 `write(...)`를 await하면 final response 전에 여러 write를 관찰할 수 있습니다. Early field는 Express final header, status, body, commit state와 분리됩니다. Capability가 없으면 unsupported이며 late write와 disconnect는 no-op이 아니라 결정적으로 reject됩니다.

### 스트리밍 응답 처리 (SSE)
Express 어댑터는 공유 `SseResponse` 유틸리티를 통해 Server-Sent Events(SSE)를 지원하며, Express 전용 스트림 처리를 추상화합니다.

Express 기반 응답 스트림은 공유 fluo 백프레셔 계약도 따릅니다. `response.stream.waitForDrain()`은 `drain`, `close`, `error` 중 어느 쪽이 먼저 와도 완료되므로, 백프레셔가 풀리기 전에 클라이언트가 연결을 끊어도 스트리밍 작성기가 멈추지 않습니다.

```typescript
import { Sse, SseResponse, type RequestContext } from '@fluojs/http';

@Sse('events')
async streamEvents(_input: undefined, ctx: RequestContext) {
  const events = new SseResponse(ctx);
  events.send({ data: 'hello' }, { event: 'ready' });
  return events;
}
```

### 바디 파싱 및 멀티파트
`rawBody` 보존은 opt-in(`rawBody: true`)이며 multipart request는 `rawBody`를 노출하지 않습니다. Static adapter factory의 `options.multipart`에 멀티파트 제한을 전달하세요. `multipart.maxTotalSize`를 생략하면 `maxBodySize`가 기본 총 payload 제한입니다.

```typescript
const adapter = ExpressHttpApplicationAdapter.create({
  port: 3000,
  rawBody: true,
  multipart: {
    maxTotalSize: 10 * 1024 * 1024,
  },
});
```

### Express/Connect Middleware 경계
Express adapter는 Express를 host HTTP engine으로 보존하지만 request pipeline middleware는 dispatcher가 소유합니다. Portable middleware는 fluo `Middleware` 계약으로 등록하세요.

Adapter는 Express application을 직접 생성하고 소유하므로 기존 Express application을 채택하거나 재사용하는 방식은 지원하지 않습니다. Native Express handler는 construction-time `nativeMiddleware`로 제공해야 하며, bootstrap 이후 `use(...)`로 native stack에 middleware를 추가하는 방식은 지원하지 않습니다. 이식 가능한 동작은 fluo `Middleware`로 재작성하는 방식을 우선하세요.

```typescript
import type { Middleware } from '@fluojs/http';

const compressionHeaders: Middleware = {
  async handle(context, next) {
    context.response.setHeader('vary', 'Accept-Encoding');
    await next();
  },
};

const app = await FluoFactory.create(AppModule, {
  adapter: ExpressHttpApplicationAdapter.create({ port: 3000 }),
  middleware: [compressionHeaders],
});
```

`compression()` 같은 Express/Connect function을 fluo middleware로 직접 전달하지 마세요. Migration 중 native handler를 유지해야 한다면 adapter construction이 완료되기 전에 명시적으로 등록하세요.

```typescript
import type { RequestHandler } from 'express';

const legacyRequestTag: RequestHandler = (_request, response, next) => {
  response.setHeader('x-migration-host', 'express');
  next();
};

const adapter = ExpressHttpApplicationAdapter.create({
  nativeMiddleware: [legacyRequestTag],
  port: 3000,
});
```

`nativeMiddleware`는 배열 순서대로 adapter의 Express Router와 catch-all fluo dispatch보다 먼저 mount됩니다. `next()`를 호출하면 fluo middleware, guard, interceptor, handler로 계속 진행합니다. Native response를 끝내면 fluo dispatch에 들어가지 않고 그 자리에서 종료됩니다. Throw/rejected error와 `next(error)`는 Express error chain에 남으므로, native Express error handler는 같은 배열에서 자신이 처리할 middleware 뒤에 두세요. Dispatch 전에 발생한 실패는 fluo error filter나 envelope가 변환하지 않습니다.

Native stack은 adapter 생성 시 고정됩니다. Adapter는 Node HTTP/S listener와 connection을 소유하지만 native middleware가 캡처한 timer, client, 기타 resource를 발견하거나 dispose하지 않습니다. 이 resource는 application bootstrap code가 정리해야 합니다. Route behavior, request-context mutation, cross-platform concern은 fluo middleware, guard, interceptor에 두세요.

### 안전한 fallback을 포함한 Native Route Registration
어댑터는 의미 보존이 가능한 명시적 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` route를 Express Router에 사전 등록하면서도, 실제 요청 처리는 계속 공유 fluo dispatcher를 통해 수행합니다.

의미 보존이 가능한 unversioned route에서는 Express가 미리 고른 descriptor와 params를 공유 dispatcher에 전달하므로 singleton-safe handler는 dispatcher fast path에서 완료될 수 있고 그 밖의 handler는 duplicate route matching 없이 fallback되며, guards, interceptors, observers, body parsing, raw body 캡처, SSE, 오류 응답은 기존과 같은 framework-owned 실행 경로를 유지합니다.

어댑터가 native handoff를 붙인 뒤 app middleware가 framework request의 method 또는 path를 rewrite하면 dispatcher는 그 handoff를 stale로 보고 원래 Express match를 재사용하지 않고 rewrite된 요청을 다시 매칭합니다.

문서화된 fluo semantics를 바꾸지 않기 위해 `/:id` 와 `/:slug`처럼 shape가 겹치는 파라미터 라우트, `@All(...)` 핸들러, `OPTIONS` 소유권, non-URI versioning, 그리고 duplicate slash/trailing slash 정규화에 의존하는 요청은 catch-all fallback 경로에 남겨둡니다.

### Startup Retry와 Shutdown
`listen()`은 adapter가 열린 상태인 동안에만 `retryDelayMs` 및 `retryLimit`에 따라 `EADDRINUSE`를 재시도합니다. 동시에 호출된 `listen()`은 서로 겹치는 retry loop를 시작하지 않고 첫 호출자의 in-flight startup lifecycle과 dispatcher를 공유합니다. Startup이 retry loop에서 대기 중일 때 `close()`가 호출되면, underlying Node server가 아직 listening 상태에 도달하지 않았더라도 adapter는 공유 listen attempt를 abort하고 그 작업이 settle될 때까지 기다린 뒤 `close()`를 완료합니다. `close()` 진행 중 호출된 `listen()`은 reject되며 `close()`가 resolve된 뒤 다시 시도할 수 있습니다. `close()`가 resolve된 뒤 막혀 있던 port를 해제해도 adapter가 나중에 bind되지 않으며, 다시 시작하려면 호출자가 명시적으로 `listen()`을 다시 호출해야 합니다.

같은 adapter instance를 close 후 다시 listen하면 traffic을 받기 전에 native route descriptor registry를 새 dispatcher에서 갱신합니다. 유지된 Express Router layer는 현재 descriptor만 resolve하고 그 밖의 경우 full dispatcher matching으로 fallback하므로 native handoff metadata가 이전 application graph를 가리키지 않습니다.

## Multipart 스트리밍

Express를 bootstrap할 때 `multipart: { strategy: 'stream' }`을 설정하면 multipart part가 `RequestContext.request.body`의 `AsyncIterable`로 노출됩니다. Express는 iterator를 미리 읽거나 버퍼링하지 않으며, file part를 소비할 때만 바이트를 가져옵니다. 버퍼링 multipart parsing은 기본값이며 fields와 `request.files`를 노출하고, 하나의 request body에서 stream 소비와 함께 사용할 수 없습니다.

Runtime route dispatch는 route를 위해 만든 iterator를 소유하며 handler가 끝난 뒤 자동으로 `return()`을 호출해 active source를 cancel하고 release합니다. Standalone `parseMultipartStream(...)` consumer는 이 책임을 직접 집니다. iterator를 끝까지 소비하거나 일찍 끝낼 때 `return()`을 호출하세요.
