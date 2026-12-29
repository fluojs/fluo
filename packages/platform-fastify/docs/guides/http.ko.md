# HTTP 기능과 TLS

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http.md)

## 주요 패턴

`FluoFactory.create(AppModule, { adapter, ...options })`는 자동 listen 없이 앱을 생성합니다. `securityHeaders: false`가 아니면 security headers를 활성화하며 CORS와 prefix는 설정된 경우에만 추가합니다. Middleware 순서는 CORS, prefix, security headers, 호출자 middleware입니다. Node logger와 signal callback은 명시적으로 전달합니다.

Factory가 listen/시작 로그/signal 등록 실패를 정리하고 원래 오류를 보존합니다. Signal 해제는 한 번 시도하고 모든 runtime 정리를 계속하며 동시·이후 close에 해제 실패를 유지합니다. [Lifecycle 계약](../../../../docs/architecture/lifecycle-and-shutdown.ko.md)을 참고하세요.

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
