# @fluojs/platform-cloudflare-workers

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

엣지에 최적화된 fluo 런타임용 Cloudflare Workers HTTP 어댑터 패키지입니다.

<a id="사용-시점"></a>

## 개요

fluo 애플리케이션을 [Cloudflare Workers](https://workers.cloudflare.com/)에 배포할 때 이 패키지를 사용합니다. 이 어댑터는 서버리스 엣지 환경에 맞게 설계되었으며, Worker isolate 제약 조건과 네이티브 Web API를 준수하는 가벼운 `fetch` 기반 어댑터를 제공합니다.

이 어댑터는 dispatcher가 binding된 뒤 각 요청 수명주기를 `executionContext.waitUntil(...)`에 연결하고, `close()` 중에도 진행 중인 디스패치, terminal close까지의 upgraded server WebSocket, SSE(`text/event-stream`) response body를 유지하여 Worker 종료 도중 활성 작업이 중간에 잘리지 않도록 보장합니다.

Concrete adapter는 `close()`가 시작되면 즉시 새 ingress 수락을 중단하고, 진행 중인 요청이 정리되도록 최대 10초 동안 drain을 기다립니다. 이 시간을 넘기면 `close()`는 무기한 대기하지 않고 timeout 오류로 reject됩니다. 해당 drain이 아직 진행 중일 때 동시에 `listen()`을 호출하면 Worker를 다시 열지 않고 `Cloudflare Workers adapter cannot listen while shutdown is still draining.` 오류로 reject됩니다. 닫힌 뒤에는 어댑터가 명시적으로 다시 `listen()`될 때까지 후속 HTTP 및 WebSocket upgrade request가 동일한 JSON `503` shutdown response를 받습니다.

어댑터 또는 lazy host의 반복 `close()` 호출은 진행 중인 drain의 최초 기한과 결과를
공유합니다. Timeout recovery 중 호출하면 새 10초 window를 시작하지 않고 기존
`Cloudflare Workers adapter shutdown timeout exceeded 10000ms.` 오류로 reject됩니다.
진행 중인 작업이 끝날 때까지 drain은 계속됩니다. 반복 호출이 활성 요청을 취소하거나
ingress를 다시 열거나 application generation을 교체하지 않습니다.

## 설치

```bash
npm install @fluojs/platform-cloudflare-workers
```

이 패키지는 Cloudflare Workers에서 실행하는 것을 전제로 합니다. 배포 manifest는 npm 메타데이터가 Workers 런타임 계약과 어긋나지 않도록 의도적으로 `engines.node`를 선언하지 않으며, 저장소의 Node.js `^24.11.0 || ^26.0.0` 요구사항은 메인테이너용 빌드/테스트 툴체인에만 적용됩니다.

## 빠른 시작

아래는 기존 Workers 프로젝트에 넣는 entrypoint fragment입니다. 애플리케이션 소유 `./app.module`의 `AppModule`, `@fluojs/runtime` dependency, decorator build 설정과 Worker 배포 설정이 필요합니다. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 module 구성과 [호스트 소유권 계약](./docs/guides/lazy-host.ko.md)을 유지하세요.

### 직접 애플리케이션 생성
먼저 concrete adapter를 생성한 뒤 `FluoFactory.create`가 애플리케이션 생성을
소유하게 하세요. `app.listen()`은 socket을 열지 않고 dispatcher를 binding합니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const adapter = CloudflareWorkerHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, { adapter });

await app.listen();

export default {
  fetch: (req, env, ctx) => adapter.fetch(req, env, ctx),
};
```

## 핵심 API

`CloudflareWorkerHttpApplicationAdapter.create` · `CloudflareWorkerApplicationHost.create` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

`app.listen()`은 소켓을 열지 않고 디스패처를 연결합니다. 네트워크 수신은 Workers가 담당합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="host가-소유하는-lazy-애플리케이션"></a><a id="close-소유권과-lazy-재시작"></a>[Host가 소유하는 lazy 애플리케이션](./docs/guides/lazy-host.ko.md)
- <a id="env-aware-lazy-host"></a>[환경 바인딩을 사용하는 지연 초기화](./docs/guides/environment.ko.md)
- <a id="주요-패턴"></a><a id="early-hints-미지원"></a><a id="스트리밍-멀티파트-소비"></a><a id="바이트-범위와-캐시-검증"></a>[HTTP 기능과 바이트 범위](./docs/guides/http.ko.md)
- <a id="websocketpair-활용"></a>[WebSocketPair 활용](./docs/guides/websockets.ko.md)
- <a id="엣지-네이티브-미들웨어"></a><a id="동작-참고"></a>[엣지 네이티브 미들웨어](./docs/guides/middleware.ko.md)
- <a id="공개-api-개요"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="bounded-body-parsing"></a>[요청 본문 크기 제한](./docs/reference/body-parser.ko.md)
- <a id="lifecycle-및-public-seam-참고"></a><a id="conformance-커버리지"></a>[Lifecycle 및 public seam 참고 · Conformance 커버리지](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 핵심 런타임입니다.
- `@fluojs/websockets`: 전용 서브패스 `@fluojs/websockets/cloudflare-workers`를 포함합니다.
- `@fluojs/http`: 공통 HTTP 데코레이터 계층입니다.

<a id="예제-소스"></a>

## 예제

- `packages/platform-cloudflare-workers/src/adapter.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`
