# @fluojs/platform-fastify

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 런타임을 위한 Fastify 기반 HTTP 어댑터 패키지입니다.

## 목차

- [설치](#설치)
- [런타임 요구 사항](#런타임-요구-사항)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [주요 패턴](#주요-패턴)
- [성능](#성능)
- [적합성 커버리지](#적합성-커버리지)
- [공개 API 개요](#공개-api-개요)
- [트러블슈팅](#트러블슈팅)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
npm install @fluojs/platform-fastify
```

`fastify`, `@fastify/multipart`, raw-body 지원은 이 adapter package의 runtime dependency로 포함되어 있으므로, 애플리케이션이 fluo 밖에서 Fastify API를 직접 사용하지 않는 한 별도의 `fastify` dependency를 추가할 필요가 없습니다.

## 런타임 요구 사항

`@fluojs/platform-fastify`는 Node.js HTTP adapter이며 `engines.node >=24.0.0 <27`을 선언합니다. Listener-level RFC `QUERY` 요청이 Fastify wildcard fallback과 fluo dispatch에 도달하도록 이 패키지가 HTTP 서버를 소유하는 로컬 개발, CI, 컨테이너, 프로덕션 호스트는 이 정확한 범위의 Node.js에서 실행해야 합니다. Node 24 미만과 Node 27 이상은 제외됩니다. 비 Node 런타임에서는 이 Node 전용 adapter를 import하지 말고 `@fluojs/platform-bun` 또는 `@fluojs/platform-cloudflare-workers`를 사용하세요. `@fluojs/platform-deno`는 deprecated이며 기존 앱 이전에만 유지합니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 참고하세요.

어댑터는 Fastify 기반 Node `http` 또는 `https` listener를 소유합니다. 포트, 인증서 material, hostname 같은 process-specific value는 애플리케이션 경계에 두고, 최종 option만 adapter에 명시적으로 전달하세요.

## 사용 시점

fluo 애플리케이션을 위한 고성능 HTTP 어댑터가 필요한 경우 이 패키지를 사용합니다. Fastify는 낮은 오버헤드와 효율적인 요청 처리로 잘 알려져 있으며, 높은 처리량과 동시성이 요구되는 프로덕션 fluo 애플리케이션에 권장되는 선택입니다.

## 빠른 시작

기본 CLI Node/Fastify 앱도 Factory recipe를 사용합니다. 아래 fragment는 생성된 `src/app.ts`의 `AppModule`, config/greeting/health 등록, 설치한 의존성, standard decorator tooling을 전제로 합니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { AppModule } from './app';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(),
});
await app.listen();
```

`app.listen()`은 adapter 수신과 선택된 shutdown 등록까지 기다립니다. CLI entrypoint는 기존 `PORT` parseInt/fallback 정책도 유지합니다. 환경·metadata·설정 검증 시점은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)이 소유합니다.

아래 예제는 애플리케이션이 소유한 `./app.module`을 사용하는 canonical Factory recipe입니다. Factory가 middleware 조합과 생성·시작 실패 정리를 소유하고 `logger`와 host signal callback은 선택적으로 전달합니다.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

`FastifyHttpApplicationAdapter.create()`는 기본 port로 `3000`을 사용하며 `process.env.PORT`를 읽지 않습니다. `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, `shutdownTimeoutMs` 같은 잘못된 explicit numeric option은 adapter setup 중 throw됩니다. `maxBodySize`와 `shutdownTimeoutMs`는 음수가 아닌 정수 byte/time limit이므로 `0`도 유효합니다. `maxBodySize: 0`은 빈 request body만 허용하고, `shutdownTimeoutMs: 0`은 Fastify close를 즉시 시작합니다. `0`은 대기 시간만 제한하므로 close가 아직 settle되지 않았다면 대기는 다음 timer turn에 timeout될 수 있지만, 기반 Fastify close와 cleanup은 계속 진행됩니다.

## 주요 패턴

`FluoFactory.create(AppModule, { adapter, ...options })`는 자동 listen 없이 앱을 생성합니다. `securityHeaders: false`가 아니면 security headers를 활성화하며 CORS와 prefix는 설정된 경우에만 추가합니다. Middleware 순서는 CORS, prefix, security headers, 호출자 middleware입니다. Node logger와 signal callback은 명시적으로 전달합니다.

Factory가 listen/시작 로그/signal 등록 실패를 정리하고 원래 오류를 보존합니다. Signal 해제는 한 번 시도하고 모든 runtime 정리를 계속하며 동시·이후 close에 해제 실패를 유지합니다. [Lifecycle 계약](../../docs/architecture/lifecycle-and-shutdown.ko.md)을 참고하세요.

### Early Hints

Fastify response는 `reply.raw`를 통해 optional `context.response.earlyHints` capability를 노출합니다. `103` 하나마다 `write(...)`를 await하면 독립적으로 설정된 final response보다 먼저 여러 informational response가 전송됩니다. Early field는 Fastify final header를 채우거나 Fluo facade를 committed 상태로 만들지 않습니다. Late/native failure와 client disconnect는 결정적으로 reject됩니다.

### 바이트 범위와 캐시 검증

Fastify는 공유 `@fluojs/http` 단일 byte-range 및 `If-Range` contract를 보존합니다. Conditional-request 평가가 cache validator를 선택한 뒤 유효한 `Range: bytes=` 요청은 portable `206` identity-byte response를 만들고, `If-Range`는 선택된 validator를 재사용합니다. Malformed 또는 multi-range field는 전체 response를 유지하고 충족 불가능한 range는 body 없는 `416`을 만들며, `HEAD`는 stream을 소비하지 않고 GET metadata를 반영합니다.

### HTTPS/TLS 시작
Fastify 프로세스가 TLS를 직접 소유할 때는 Node.js `https.ServerOptions`를 `FastifyHttpApplicationAdapter.create(...)`의 `https` option으로 전달하세요. Adapter는 Fastify를 HTTPS listener로 시작하며 startup log는 `https://host:port` URL을 보고합니다.

```typescript
const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    host: '0.0.0.0',
    port: 3443,
    https: {
      cert: tlsCertificate,
      key: tlsPrivateKey,
    },
  }),
});

await app.listen();
```

Adapter를 만들기 전에 certificate는 애플리케이션 configuration 또는 secret-management boundary에서 로드하세요. 이 패키지는 certificate file, `process.env`, `PORT`를 직접 읽지 않습니다. Load balancer, ingress, API gateway가 TLS를 종료한다면 `https`를 설정하지 말고 해당 infrastructure 뒤에서 Fastify adapter를 일반 HTTP로 실행하세요.

`https`, `host`, `port`는 static adapter의 옵션입니다. `FluoFactory.create(...)`로 앱을 생성하고 `app.listen()`을 호출하면 listener, 시작 로그, 선택한 host shutdown callback이 순서대로 활성화됩니다.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    host: '127.0.0.1',
    https: {
      cert: tlsCertificate,
      key: tlsPrivateKey,
    },
    port: 3443,
  }),
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(),
});
await app.listen();
```

### 멀티파트 및 Raw Body
Fastify 어댑터는 내부 Fastify 플러그인을 통해 멀티파트 form-data 및 raw body 파싱을 기본적으로 지원하며, 이는 표준 fluo 요청 인터페이스를 통해 노출됩니다. Multipart file은 runtime-neutral `FrameworkRequest.files` seam에 adapter-provided value로 붙으며, Fastify 요청에서는 body materialization 이후 fluo `UploadedFile` 객체로 채워집니다. `rawBody: true`를 활성화하면 멀티파트가 아닌 요청에서 `FrameworkRequest.rawBody`가 원본 요청 바이트를 그대로 보존하므로 webhook 서명 검증이나 기타 바이트 민감한 흐름에서 정확한 payload를 다시 사용할 수 있습니다. Static adapter factory의 `options.multipart`에 멀티파트 제한을 전달하세요. `multipart.maxTotalSize`를 생략하면 `maxBodySize`가 기본 총 payload 제한입니다.

Multipart request에서는 `Multipart/Form-Data`처럼 대소문자가 섞인 `Content-Type` media 값도 포함해 raw-body capture를 건너뜁니다. `multipart.maxTotalSize`를 생략하면 `maxBodySize`가 기본값이 되어 HTTP adapter 간 size limit이 portable하게 유지됩니다.

```typescript
const adapter = FastifyHttpApplicationAdapter.create({
  port: 3000,
  rawBody: true,
  multipart: {
    maxTotalSize: 10 * 1024 * 1024,
  },
});
```

### 네이티브 Raw Request 및 Response 객체

기본적으로 `RequestContext`의 이식 가능한 `FrameworkRequest` 및 `FrameworkResponse` field와 method를 사용하세요. `context.request`로 request 데이터를 읽고 `context.response`로 status, header, redirect, body를 작성하면 controller가 fluo HTTP adapter 간에 이식성을 유지합니다.

Fastify의 공유 `raw` field는 의도적으로 비대칭입니다. `context.request.raw`는 기반 Node.js `IncomingMessage`이고 `context.response.raw`는 Fastify의 `FastifyReply`입니다. Request raw 객체는 `FastifyRequest`가 아니며 response raw 객체는 Node.js `ServerResponse`가 아닙니다.

NestJS `@Req()` 또는 `@Res()` 코드를 마이그레이션할 때 이 `unknown` field에 안전하지 않은 cast를 의존하지 마세요. 이 adapter는 현재 typed Fastify-native request accessor를 공개하지 않습니다. 이식 가능한 framework 작업으로 충족할 수 없는 native Fastify 요구 사항이 있으면 shared controller 코드를 cast에 결합하지 말고 계약을 보존하는 typed accessor를 요청하세요.

### 서버 기반 실시간 통신 (Real-Time)
Fastify는 `@fluojs/websockets`가 기본 Node.js HTTP 서버에 직접 연결될 수 있도록 `server-backed` 기능을 제공합니다.

기반 `close()`가 settle된 뒤 최초 `getServer()`, `getRealtimeCapability()` 또는 `listen()` 호출은 다음 lifecycle에서 사용할 새 Fastify host 하나를 확보합니다. 반복 조회, startup 중 조회 및 listen 완료 뒤 조회는 모두 같은 server를 반환하므로, 새 애플리케이션의 bootstrap에서 연결한 realtime 기능은 실제 다음 listener에 설치됩니다. Getter는 `configureFastify`를 실행하지 않으며, 설정은 해당 host의 `listen()` 과정에서 내부 plugin 및 route 등록 전에 한 번 실행됩니다. Close 대기가 timeout되어도 기반 close가 아직 진행 중이면 getter는 닫는 중인 host를 유지하고, `listen()`은 기반 shutdown의 settlement를 기다립니다.

```typescript
@WebSocketGateway({ path: '/ws' })
export class MyGateway {}
```

### 스트리밍 응답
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

### CORS 설정
CORS는 부트스트랩 옵션을 통해 처리됩니다. fluo는 별도의 Fastify 플러그인에 의존하지 않고 내부 CORS 로직을 관리합니다.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
// 단순 origin 문자열 설정
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: 'https://my-frontend.com',
  logger: createConsoleApplicationLogger(),
});

// 세부 설정
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: {
    origin: ['https://a.com', 'https://b.com'],
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
  },
  logger: createConsoleApplicationLogger(),
});

// 명시적으로 비활성화
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: false,
  logger: createConsoleApplicationLogger(),
});
```

### 글로벌 접두사 (Global Prefix)
라우팅 접두사를 전역으로 설정하고, 헬스 체크와 같은 특정 경로는 제외할 수 있습니다.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  globalPrefix: '/api',
  globalPrefixExclude: ['/health'],
  logger: createConsoleApplicationLogger(),
});
```

### 로깅 (Logging)
Fastify의 native logger는 비활성화됩니다. Factory의 기본 logger는 portable logger입니다. Node console 출력이 필요하면 `logger: createConsoleApplicationLogger()`를 전달하고, host나 테스트에서 diagnostics를 캡처하려면 사용자 `ApplicationLogger`를 전달하세요.

### 미들웨어 (Middleware)
요청이 핸들러에 도달하기 전에 실행되는 런타임 레벨의 미들웨어를 등록할 수 있습니다. 이는 Fastify 전용 플러그인이 아닌 표준 `MiddlewareLike` 함수라는 점에 유의하세요.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  middleware: [myCustomMiddleware],
  logger: createConsoleApplicationLogger(),
});
```

### 네이티브 Fastify 설정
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

### 네이티브 라우트 등록과 안전한 폴백
fluo 라우트 메타데이터를 Fastify 경로로 그대로 옮길 수 있는 경우, 어댑터는 모든 요청을 단일 와일드카드 라우트로 보내는 대신 명시적 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` route에 Fastify 네이티브 per-route 핸들러를 등록합니다. 의미 보존이 가능한 unversioned route에서는 Fastify가 미리 고른 descriptor와 params를 공유 fluo dispatcher에 전달하므로 duplicate route matching을 건너뛰면서도 middleware, guards, interceptors, observers, SSE, multipart, raw body, streaming, error handling 의미론은 그대로 유지됩니다.

충돌하는 정규화된 param shape, `@All(...)`, non-URI versioning, duplicate slash / trailing slash 변형은 fluo 매칭 의미론을 보존하기 위해 와일드카드 fallback을 사용합니다. app middleware가 native handoff 이후 framework request의 method 또는 path를 rewrite하면 dispatcher는 stale handoff를 무시하고 rewrite된 요청을 다시 매칭합니다.

`QUERY`, `PURGE` 같은 검증된 custom method도 native fluo route handoff를 받지 않고 wildcard fallback dispatch에 남습니다. Fastify wildcard route가 요청을 받으려면 method 이름을 미리 알아야 하므로 adapter는 descriptor의 custom method를 body-bearing Fastify method로 등록하되 route selection은 계속 fluo에 맡깁니다. `ALL`은 wire method로 등록하지 않으며 `CONNECT`는 일반 controller routing conformance 범위 밖에 유지됩니다.

매칭되지 않은 경로, 이식성에 민감한 multipart request 및 `OPTIONS` 같은 미지원 메서드는 fluo route가 명시적으로 소유하지 않는 한 와일드카드 fallback을 유지합니다. Fastify slash 정규화는 fluo routing과 일치하며 CORS는 fluo middleware가 계속 소유합니다. 설정 및 fallback 세부 내용은 [네이티브 통합 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/platform-fastify/docs/native-integration.ko.md)를 참고하세요.

동시에 호출된 `listen()`은 하나의 startup promise를 공유하고 첫 번째 호출의 dispatcher를 유지합니다. Startup 이후 반복되는 `listen()` 호출은 live listener와 dispatcher를 변경하지 않는 no-op입니다. `close()`가 진행 중일 때 호출된 `listen()`은 shutdown이 settle될 때까지 기다린 뒤 새 listener를 시작하며, 해당 listener가 준비된 후에만 resolve됩니다. 바쁜 port 때문에 startup retry 중인 상태에서 `close()`를 호출하면 retry loop를 취소하고 해당 작업이 settle될 때까지 기다린 뒤 shutdown 완료를 보고하므로, caller가 shutdown이 끝났다고 믿은 뒤 닫힌 adapter가 나중에 bind되는 일이 없습니다. Adapter instance를 close 이후 다시 listen하면 native route handler가 traffic을 처리하기 전에 dispatcher descriptor를 새로 반영하므로 request handoff metadata가 이전 application graph를 가리키지 않습니다.

## 성능

fluo의 Fastify 어댑터는 높은 동시성 시나리오에서 raw Node.js 어댑터보다 훨씬 뛰어난 성능을 발휘합니다.

| 어댑터 | 초당 요청 수 (Req/sec) | 평균 지연 시간 (Avg Latency) |
| --- | ---: | ---: |
| Raw Node.js 어댑터 | ~31,000 | 4.0ms |
| Fastify 어댑터 | **~58,000** | **2.1ms** |

*표준 `/health` 엔드포인트에서 `wrk`를 사용하여 측정되었습니다.*

## 적합성 커버리지

`packages/platform-fastify/src/adapter.test.ts`는 문서화된 Fastify 어댑터 계약을 위한 package-local regression target입니다. 이 파일은 공유 `HttpAdapterPortabilityHarness.create(...)` 검사를 실행하여 conditional request, single-byte range 및 `If-Range`, custom `QUERY`/extension-method fallback, malformed cookie 보존, JSON/text raw-body capture, byte-exact raw-body capture, multipart raw-body 제외, multipart total-size 기본값, SSE framing, response stream drain settlement, host 및 HTTPS startup logging, shutdown signal listener cleanup을 확인합니다.

같은 파일은 Fastify 전용 native route registration과 wildcard fallback, duplicate shape route fallback, concurrent/repeated `listen()` idempotency, shutdown 중 startup retry cancellation, adapter reuse 시 native descriptor refresh, explicit `OPTIONS` route ownership, middleware/guard/interceptor/observer ordering, CORS ownership, global prefix behavior, malformed cookie preservation, response serialization parity, raw-body pre-parsing behavior, zero-valued body/shutdown limit, 기반 Fastify close를 계속 in-flight 상태로 두는 close 대기 timeout, 대소문자 구분 없는 multipart detection, multipart limit handling도 함께 다룹니다. startup, routing, adapter portability behavior를 변경할 때는 README 예제 포인터를 이 테스트 파일 및 custom adapter book chapter와 맞추어 유지하세요.

## 공개 API 개요

- `FastifyHttpApplicationAdapter.create(options)`: Fastify 어댑터를 위한 권장 팩토리입니다. `options`에는 `host`, `port`, Node.js `https` server option 같은 transport startup knob이 포함됩니다. `options.multipart`는 `maxFileSize`, `maxFiles`, `maxTotalSize` 같은 제한을 설정합니다.
- `isFastifyMultipartTooLargeError(error)`: Fastify error shape 전반에서 multipart limit error를 감지합니다.
- `FastifyHttpApplicationAdapter`: 핵심 어댑터 구현 클래스입니다.
- Option type: `FastifyAdapterOptions`.

## 트러블슈팅

- **CORS 오류**: `cors` 부트스트랩 옵션을 사용 중인지 확인하세요. Fastify의 네이티브 CORS 플러그인을 사용하지 않으므로 오직 fluo가 관리하는 CORS 로직만 적용됩니다.
- **미들웨어 문제**: `middleware` 옵션은 런타임 레벨의 `MiddlewareLike[]` 함수 배열을 받습니다. 이는 Fastify 플러그인이 아니며 다른 fluo 어댑터들과 공통으로 사용되는 표준 인터페이스를 따릅니다.
- **로깅 (Logging)**: Native Fastify logger는 비활성화됩니다. Factory에 `createConsoleApplicationLogger()` 또는 사용자 `ApplicationLogger`를 명시적으로 전달하세요.
- **글로벌 접두사 (Global Prefix)**: 내부 경로 또는 헬스 체크 엔드포인트에 접두사가 붙지 않도록 `globalPrefixExclude`를 적절히 설정하세요.
- **Malformed Cookie**: 잘못된 cookie header는 request 실패로 이어지지 않고 보존됩니다.
- **HTTPS 시작**: Fastify 프로세스가 TLS를 소유한다면 Node.js `>=24.0.0 <27`에서 adapter `https` option 아래에 certificate material을 전달하세요. Infrastructure가 TLS를 종료한다면 해당 경계 뒤에서 adapter를 일반 HTTP로 유지하세요.
- **시작 및 종료 실패**: startup과 Fastify `onClose`가 모두 실패하면, `cause`를 읽고 쓰고 다시 읽을 수 있는 경우에만 caller는 원래 startup rejection과 `cause`의 close failure를 받습니다. 그 외에는 caller가 startup rejection을 `errors[0]`, close failure를 `errors[1]`로 갖는 startup-first `AggregateError`를 받습니다.

## Multipart 스트리밍

Fastify를 bootstrap할 때 `multipart: { strategy: 'stream' }`을 설정하면 multipart part가 `RequestContext.request.body`의 `AsyncIterable`로 노출됩니다. Fastify는 iterator를 미리 읽거나 버퍼링하지 않으며, file part를 소비할 때만 바이트를 가져옵니다. 이 mode에서는 file part가 `request.files`의 `UploadedFile` 값으로 materialize되지 않습니다. 버퍼링 multipart parsing은 기본값이며 하나의 request body에서 stream 소비와 함께 사용할 수 없습니다.

Runtime route dispatch는 route를 위해 만든 iterator를 소유하며 handler가 끝난 뒤 자동으로 `return()`을 호출해 active source를 cancel하고 release합니다. Standalone `parseMultipartStream(...)` consumer는 이 책임을 직접 집니다. iterator를 끝까지 소비하거나 일찍 끝낼 때 `return()`을 호출하세요.

## 관련 패키지

- `@fluojs/runtime`: 핵심 런타임입니다.
- `@fluojs/platform-express`: 대안 Express 기반 어댑터입니다.
- `@fluojs/websockets`: 실시간 게이트웨이 지원을 제공합니다.

## 예제 소스

- `packages/platform-fastify/src/adapter.test.ts`
- `examples/minimal/src/main.ts`
- `examples/realworld-api/src/main.ts`
