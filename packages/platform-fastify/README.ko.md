# @fluojs/platform-fastify

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 런타임을 위한 Fastify 기반 HTTP 어댑터 패키지입니다.

<a id="사용-시점"></a>

## 개요

fluo 애플리케이션을 위한 고성능 HTTP 어댑터가 필요한 경우 이 패키지를 사용합니다. Fastify는 낮은 오버헤드와 효율적인 요청 처리로 잘 알려져 있으며, 높은 처리량과 동시성이 요구되는 프로덕션 fluo 애플리케이션에 권장되는 선택입니다.

## 설치

```bash
npm install @fluojs/platform-fastify
```

`fastify`, `@fastify/multipart`, raw-body 지원은 이 adapter package의 runtime dependency로 포함되어 있으므로, 애플리케이션이 fluo 밖에서 Fastify API를 직접 사용하지 않는 한 별도의 `fastify` dependency를 추가할 필요가 없습니다.

## 런타임 요구 사항

`@fluojs/platform-fastify`는 Node.js HTTP adapter이며 `engines.node ^24.11.0 || ^26.0.0`을 선언합니다. 이 패키지가 HTTP 서버를 소유하는 로컬 개발, CI, 컨테이너, 프로덕션 호스트는 이 범위의 Node.js에서 실행해야 합니다. Fluo 지원 정책은 Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상을 제외합니다. 리스너 테스트는 지원 런타임에서 RFC `QUERY` 요청이 Fastify wildcard fallback과 fluo dispatch에 도달하는지 검증합니다. 비 Node 런타임에서는 이 Node 전용 adapter를 import하지 말고 `@fluojs/platform-bun` 또는 `@fluojs/platform-cloudflare-workers`를 사용하세요. `@fluojs/platform-deno`는 deprecated이며 기존 앱 이전에만 유지합니다. [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 참고하세요.

어댑터는 Fastify 기반 Node `http` 또는 `https` listener를 소유합니다. 포트, 인증서 material, hostname 같은 process-specific value는 애플리케이션 경계에 두고, 최종 option만 adapter에 명시적으로 전달하세요.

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

## 핵심 API

`FastifyHttpApplicationAdapter.create` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본 포트는 `3000`입니다. `process.env.PORT`에 의존하지 말고 포트를 직접 전달하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="early-hints"></a><a id="바이트-범위와-캐시-검증"></a><a id="httpstls-시작"></a>[HTTP 기능과 TLS](./docs/guides/http.ko.md)
- <a id="멀티파트-및-raw-body"></a><a id="multipart-스트리밍"></a>[멀티파트 및 Raw Body · Multipart 스트리밍](./docs/guides/multipart.ko.md)
- <a id="네이티브-raw-request-및-response-객체"></a><a id="서버-기반-실시간-통신-real-time"></a><a id="스트리밍-응답"></a><a id="네이티브-fastify-설정"></a><a id="네이티브-라우트-등록과-안전한-폴백"></a>[네이티브 Raw Request 및 Response 객체 · 서버 기반 실시간 통신 (Real-Time)](./docs/guides/native.ko.md)
- <a id="cors-설정"></a><a id="글로벌-접두사-global-prefix"></a><a id="로깅-logging"></a><a id="미들웨어-middleware"></a>[CORS 설정](./docs/guides/configuration.ko.md)
- <a id="트러블슈팅"></a>[트러블슈팅](./docs/guides/troubleshooting.ko.md)
- <a id="성능"></a><a id="적합성-커버리지"></a>[성능 · 적합성 커버리지](./docs/reference/performance.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- [네이티브 Fastify 통합](./docs/native-integration.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 핵심 런타임입니다.
- `@fluojs/platform-express`: 대안 Express 기반 어댑터입니다.
- `@fluojs/websockets`: 실시간 게이트웨이 지원을 제공합니다.

<a id="예제-소스"></a>

## 예제

- `packages/platform-fastify/src/adapter.test.ts`
- `integration-apps/minimal/src/main.ts`
- `integration-apps/realworld-api/src/main.ts`
