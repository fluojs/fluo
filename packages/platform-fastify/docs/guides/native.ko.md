# 네이티브 Raw Request 및 Response 객체 · 서버 기반 실시간 통신 (Real-Time)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./native.md)

## 네이티브 Raw Request 및 Response 객체

기본적으로 `RequestContext`의 이식 가능한 `FrameworkRequest` 및 `FrameworkResponse` field와 method를 사용하세요. `context.request`로 request 데이터를 읽고 `context.response`로 status, header, redirect, body를 작성하면 controller가 fluo HTTP adapter 간에 이식성을 유지합니다.

Fastify의 공유 `raw` field는 의도적으로 비대칭입니다. `context.request.raw`는 기반 Node.js `IncomingMessage`이고 `context.response.raw`는 Fastify의 `FastifyReply`입니다. Request raw 객체는 `FastifyRequest`가 아니며 response raw 객체는 Node.js `ServerResponse`가 아닙니다.

NestJS `@Req()` 또는 `@Res()` 코드를 마이그레이션할 때 이 `unknown` field에 안전하지 않은 cast를 의존하지 마세요. 이 adapter는 현재 typed Fastify-native request accessor를 공개하지 않습니다. 이식 가능한 framework 작업으로 충족할 수 없는 native Fastify 요구 사항이 있으면 shared controller 코드를 cast에 결합하지 말고 계약을 보존하는 typed accessor를 요청하세요.

## 서버 기반 실시간 통신 (Real-Time)
Fastify는 `@fluojs/websockets`가 기본 Node.js HTTP 서버에 직접 연결될 수 있도록 `server-backed` 기능을 제공합니다.

기반 `close()`가 settle된 뒤 최초 `getServer()`, `getRealtimeCapability()` 또는 `listen()` 호출은 다음 lifecycle에서 사용할 새 Fastify host 하나를 확보합니다. 반복 조회, startup 중 조회 및 listen 완료 뒤 조회는 모두 같은 server를 반환하므로, 새 애플리케이션의 bootstrap에서 연결한 realtime 기능은 실제 다음 listener에 설치됩니다. Getter는 `configureFastify`를 실행하지 않으며, 설정은 해당 host의 `listen()` 과정에서 내부 plugin 및 route 등록 전에 한 번 실행됩니다. Close 대기가 timeout되어도 기반 close가 아직 진행 중이면 getter는 닫는 중인 host를 유지하고, `listen()`은 기반 shutdown의 settlement를 기다립니다.

```typescript
@WebSocketGateway({ path: '/ws' })
export class MyGateway {}
```

## 스트리밍 응답
Fastify 기반 응답 스트림은 SSE 및 기타 스트리밍 writer가 사용하는 공통 fluo 스트림 계약을 지원합니다. `response.stream.waitForDrain()`은 기본 응답이 `drain`, `close`, 또는 `error`를 내보낼 때 settle되므로, 클라이언트가 연결을 끊거나 backpressure가 해소되기 전에 스트림이 닫혀도 writer가 멈춰 있지 않습니다.

React shell을 일찍 전달하려면 공식 Fastify Node listener와 HTTP가 선택한 page route를
유지하고, reverse proxy가 header와 chunk를 도착하는 대로 전달하도록 설정하세요.
그 경계에서 gzip을 적용한다면 `Z_SYNC_FLUSH`를 사용하는 점진적 압축(또는 동등한
flush의 실측 검증)을 사용하세요. 실제 socket gzip proxy fixture는 Suspense descendant를
해제하기 전에 shell byte를 수신하고 압축 해제합니다. Body 전체를 모은 뒤
`gzipSync(...)`하는 proxy는 완료될 때까지 shell을 버퍼링하므로 **early delivery를
지원하지 않는 설정**입니다. Static asset은 애플리케이션의 HTTP asset route와 각자의
MIME/encoding 정책을 유지합니다. Upstream `flushHeaders()`만으로 proxy나 compression
buffering을 무효화할 수는 없습니다. Node `writableHighWaterMark`와 `writableLength`는
로컬 writable queue를 설명할 뿐 React queue, socket buffer, RSS 전체 상한이 아닙니다.
배포하는 body 크기와 concurrency에서 직접 측정하세요.

## 네이티브 Fastify 설정
기본적으로는 이식 가능한 fluo 미들웨어를 사용하세요. 마이그레이션에서 Fastify 전용 플러그인, hook 또는 인스턴스 customisation을 유지해야 할 때는 construction-time `configureFastify` seam으로 설정합니다.

```typescript
const adapter = FastifyHttpApplicationAdapter.create({
  configureFastify: async (fastify) => {
    fastify.addHook('onRequest', async (request, reply) => {
      reply.header('x-native-request-id', request.id);
    });
    fastify.setReplySerializer((payload) => JSON.stringify(payload) ?? '');
  },
  port: 3000,
});
```

`configureFastify`는 어댑터가 생성하는 각 Fastify 인스턴스마다 한 번 실행되며, fluo가 multipart, raw-body, native-route, wildcard-route 처리를 등록하기 전에 완료됩니다. 설정이 throw 또는 reject되면 해당 `listen()` 호출은 시작되지 않습니다. 실패한 인스턴스에는 설정을 다시 적용하지 않으며, 성공적으로 `close()`한 뒤의 다음 `listen()`은 새 인스턴스를 한 번 설정합니다. 이 seam에서 `setReplySerializer(...)`를 호출할 수는 있지만, 어댑터는 Fastify에 넘기기 전에 fluo response payload를 직렬화하므로 instance serializer는 fluo response를 customisation하지 않습니다.

어댑터는 routing, CORS, logging, multipart와 raw-body 동작, response semantics, shutdown의 소유권을 계속 가집니다. Bootstrap 뒤 Fastify 인스턴스를 보관하거나 변경하지 말고, 기존 Fastify 인스턴스를 adoption하거나 이 hook을 native-route bypass로 사용하지 마세요. 이식 가능한 request 동작은 fluo `middleware`로 옮기세요.

## 네이티브 라우트 등록과 안전한 폴백
fluo 라우트 메타데이터를 Fastify 경로로 그대로 옮길 수 있는 경우, 어댑터는 모든 요청을 단일 와일드카드 라우트로 보내는 대신 명시적 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` route에 Fastify 네이티브 per-route 핸들러를 등록합니다. 의미 보존이 가능한 unversioned route에서는 Fastify가 미리 고른 descriptor와 params를 공유 fluo dispatcher에 전달하므로 duplicate route matching을 건너뛰면서도 middleware, guards, interceptors, observers, SSE, multipart, raw body, streaming, error handling 의미론은 그대로 유지됩니다.

충돌하는 정규화된 param shape, `@All(...)`, non-URI versioning, duplicate slash / trailing slash 변형은 fluo 매칭 의미론을 보존하기 위해 와일드카드 fallback을 사용합니다. app middleware가 native handoff 이후 framework request의 method 또는 path를 rewrite하면 dispatcher는 stale handoff를 무시하고 rewrite된 요청을 다시 매칭합니다.

`QUERY`, `PURGE` 같은 검증된 custom method도 native fluo route handoff를 받지 않고 wildcard fallback dispatch에 남습니다. Fastify wildcard route가 요청을 받으려면 method 이름을 미리 알아야 하므로 adapter는 descriptor의 custom method를 body-bearing Fastify method로 등록하되 route selection은 계속 fluo에 맡깁니다. `ALL`은 wire method로 등록하지 않으며 `CONNECT`는 일반 controller routing conformance 범위 밖에 유지됩니다.

매칭되지 않은 경로, 이식성에 민감한 multipart request 및 `OPTIONS` 같은 미지원 메서드는 fluo route가 명시적으로 소유하지 않는 한 와일드카드 fallback을 유지합니다. Fastify slash 정규화는 fluo routing과 일치하며 CORS는 fluo middleware가 계속 소유합니다. 설정 및 fallback 세부 내용은 [네이티브 통합 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/platform-fastify/docs/native-integration.ko.md)를 참고하세요.

동시에 호출된 `listen()`은 하나의 startup promise를 공유하고 첫 번째 호출의 dispatcher를 유지합니다. Startup 이후 반복되는 `listen()` 호출은 live listener와 dispatcher를 변경하지 않는 no-op입니다. `close()`가 진행 중일 때 호출된 `listen()`은 shutdown이 settle될 때까지 기다린 뒤 새 listener를 시작하며, 해당 listener가 준비된 후에만 resolve됩니다. 바쁜 port 때문에 startup retry 중인 상태에서 `close()`를 호출하면 retry loop를 취소하고 해당 작업이 settle될 때까지 기다린 뒤 shutdown 완료를 보고하므로, caller가 shutdown이 끝났다고 믿은 뒤 닫힌 adapter가 나중에 bind되는 일이 없습니다. Adapter instance를 close 이후 다시 listen하면 native route handler가 traffic을 처리하기 전에 dispatcher descriptor를 새로 반영하므로 request handoff metadata가 이전 application graph를 가리키지 않습니다.
