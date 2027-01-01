# @fluojs/platform-express

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 런타임을 위한 Express 기반 HTTP 어댑터 패키지입니다.

<a id="사용-시점"></a>

## 개요

fluo 애플리케이션의 기본 HTTP 엔진으로 Express를 사용하려는 경우에 이 패키지를 사용합니다. 기존 Express 운영 자산, 호스팅 관례, 서버 통합은 platform boundary 근처에 두고 controller, provider, guard, interceptor, middleware는 fluo 런타임 계약을 유지해야 할 때 유용합니다.

Express를 host로 유지해도 NestJS legacy decorator 또는 reflection metadata semantics는 보존되지 않습니다. HTTP host를 변경하기 전에 controller와 provider를 TC39 표준 데코레이터로 마이그레이션하고, class-level `@Inject(...)`로 constructor token을 선언하며, 명시적 module/provider registration을 사용하세요. `experimentalDecorators`와 `emitDecoratorMetadata`는 비활성화한 상태로 유지해야 하며, Express adapter 교체는 NestJS dependency discovery compatibility layer가 아닙니다.

Express 호환성은 native Express/Connect `(req, res, next)` middleware를 fluo의 애플리케이션 레벨 `middleware` 옵션에 직접 전달할 수 있다는 의미가 아닙니다. 이 옵션은 fluo middleware(`handle(context, next)`) 또는 route-scoped fluo middleware provider를 받습니다. Migration 전용 native handler는 adapter의 명시적 `nativeMiddleware` 옵션에 등록하거나, Fastify, raw Node.js, Bun, Deno, Workers adapter로도 이동할 수 있도록 fluo `Middleware` 계약 뒤에 감싸세요.

## 설치

```bash
npm install @fluojs/platform-express express
```

`@fluojs/platform-express`는 Node.js `^24.11.0 || ^26.0.0`이 필요합니다. 패키지 manifest는 Fluo 지원 정책에 따라 `engines.node ^24.11.0 || ^26.0.0`을 선언합니다. Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상은 제외됩니다. 리스너 테스트는 지원 런타임에서 RFC `QUERY` 요청이 Express와 fluo dispatch에 도달하는지 검증합니다. Deployment host가 Bun 또는 Cloudflare Workers라면 fetch-style adapter를 선택하세요. 기존 Deno adapter는 deprecated 이전 경로입니다. 새 앱에는 사용하지 말고 [Deno 이전 가이드](../../docs/getting-started/migrate-from-deno.ko.md)를 따르세요.

## 빠른 시작

아래는 애플리케이션이 이미 선언한 `./app.module`의 `AppModule`을 사용하는 entrypoint fragment입니다. 해당 모듈 파일, 직접 import하는 `@fluojs/runtime` dependency와 standard decorator 설정이 필요합니다. 모듈 작성과 시작 순서는 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따릅니다.

```typescript
import { ExpressHttpApplicationAdapter } from '@fluojs/platform-express';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: ExpressHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

`ExpressHttpApplicationAdapter.create()`는 기본 port로 `3000`을 사용하며 `process.env.PORT`를 읽지 않습니다. `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, `shutdownTimeoutMs` 같은 잘못된 explicit numeric option은 adapter setup 중 throw됩니다. `maxBodySize`와 `shutdownTimeoutMs`는 음수가 아닌 정수 byte/time limit이므로 `0`도 유효합니다. `maxBodySize: 0`은 빈 request body만 허용하고, `shutdownTimeoutMs: 0`은 shutdown이 timer queue로 양보되는 즉시 connection을 force-close합니다.

## 핵심 API

`ExpressHttpApplicationAdapter.create` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

어댑터가 Express 애플리케이션을 직접 생성합니다. 기본 포트는 `3000`이며 `process.env.PORT`를 읽지 않습니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="early-hints"></a><a id="스트리밍-응답-처리-sse"></a><a id="바디-파싱-및-멀티파트"></a><a id="expressconnect-middleware-경계"></a><a id="안전한-fallback을-포함한-native-route-registration"></a><a id="startup-retry와-shutdown"></a><a id="multipart-스트리밍"></a>[HTTP, 미들웨어와 종료](./docs/guides/hosting.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="어댑터-계약"></a>[어댑터 계약](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 핵심 프레임워크 런타임입니다.
- `@fluojs/platform-fastify`: 고성능을 지향하는 대안 어댑터입니다.
- `@fluojs/websockets`: Express를 위한 실시간 게이트웨이 지원을 제공합니다.

<a id="예제-소스"></a>

## 예제

- `packages/platform-express/src/adapter.test.ts`
- 이 패키지는 아직 전용 `examples/platform-express` 앱을 제공하지 않습니다. Express 앱 시작 방법은 [빠른 시작](#빠른-시작)을, Express/Connect 연동 방법은 [네이티브 미들웨어 예제](./docs/guides/hosting.ko.md#expressconnect-middleware-경계)를 참고하세요. native middleware ordering/termination/error propagation, SSE framing, native-route fallback parity, close/relisten 후 native descriptor 갱신, duplicate listen idempotency, retry exhaustion, shutdown 중 startup retry cancellation, idle keep-alive drain, forced shutdown을 포함한 실행 가능한 Express adapter coverage는 `packages/platform-express/src/adapter.test.ts`를 사용하세요. `integration-apps/minimal/src/main.ts`는 Fastify 기반이므로 Express 예제 소스로 취급하지 않아야 합니다.
