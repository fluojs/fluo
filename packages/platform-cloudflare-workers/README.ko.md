# @fluojs/platform-cloudflare-workers

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

엣지에 최적화된 fluo 런타임용 Cloudflare Workers HTTP 어댑터 패키지입니다.

## 목차

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [주요 패턴](#주요-패턴)
- [Lifecycle 및 public seam 참고](#lifecycle-및-public-seam-참고)
- [Conformance 커버리지](#conformance-커버리지)
- [공개 API 개요](#공개-api-개요)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
npm install @fluojs/platform-cloudflare-workers
```

이 패키지는 Cloudflare Workers에서 실행하는 것을 전제로 합니다. 배포 manifest는 npm 메타데이터가 Workers 런타임 계약과 어긋나지 않도록 의도적으로 `engines.node`를 선언하지 않으며, 저장소의 Node.js `>=24.11.0 <27` 요구사항은 메인테이너용 빌드/테스트 툴체인에만 적용됩니다.

## 사용 시점

fluo 애플리케이션을 [Cloudflare Workers](https://workers.cloudflare.com/)에 배포할 때 이 패키지를 사용합니다. 이 어댑터는 서버리스 엣지 환경에 맞게 설계되었으며, Worker isolate 제약 조건과 네이티브 Web API를 준수하는 가벼운 `fetch` 기반 어댑터를 제공합니다.

이 어댑터는 dispatcher가 binding된 뒤 각 요청 수명주기를 `executionContext.waitUntil(...)`에 연결하고, `close()` 중에도 진행 중인 디스패치, terminal close까지의 upgraded server WebSocket, SSE(`text/event-stream`) response body를 유지하여 Worker 종료 도중 활성 작업이 중간에 잘리지 않도록 보장합니다.

Concrete adapter는 `close()`가 시작되면 즉시 새 ingress 수락을 중단하고, 진행 중인 요청이 정리되도록 최대 10초 동안 drain을 기다립니다. 이 시간을 넘기면 `close()`는 무기한 대기하지 않고 timeout 오류로 reject됩니다. 해당 drain이 아직 진행 중일 때 동시에 `listen()`을 호출하면 Worker를 다시 열지 않고 `Cloudflare Workers adapter cannot listen while shutdown is still draining.` 오류로 reject됩니다. 닫힌 뒤에는 어댑터가 명시적으로 다시 `listen()`될 때까지 후속 HTTP 및 WebSocket upgrade request가 동일한 JSON `503` shutdown response를 받습니다.

어댑터 또는 lazy host의 반복 `close()` 호출은 진행 중인 drain의 최초 기한과 결과를
공유합니다. Timeout recovery 중 호출하면 새 10초 window를 시작하지 않고 기존
`Cloudflare Workers adapter shutdown timeout exceeded 10000ms.` 오류로 reject됩니다.
진행 중인 작업이 끝날 때까지 drain은 계속됩니다. 반복 호출이 활성 요청을 취소하거나
ingress를 다시 열거나 application generation을 교체하지 않습니다.

## 빠른 시작

아래는 기존 Workers 프로젝트에 넣는 entrypoint fragment입니다. 애플리케이션 소유 `./app.module`의 `AppModule`, `@fluojs/runtime` dependency, decorator build 설정과 Worker 배포 설정이 필요합니다. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 module 구성과 아래 host 소유권 계약을 유지하세요.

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

### Host가 소유하는 lazy 애플리케이션
이 isolate가 lazy bootstrap, generation 교체, retry, close/drain recovery를
소유해야 할 때만 `CloudflareWorkerApplicationHost`를 사용하세요. 이는 직접
애플리케이션 생성과 다른 capability이며 두 번째 Factory가 아닙니다.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { AppModule } from './app.module';

const worker = CloudflareWorkerApplicationHost.create(AppModule);

export default {
  fetch: worker.fetch,
};
```

### close 소유권과 lazy 재시작

Cloudflare Workers는 exported `fetch` 핸들러에 host가 호출하는 shutdown callback을 제공하지 않습니다. NestJS shutdown hook을 마이그레이션할 때는 application-owned close trigger를 선택하세요. `worker.fetch` 호출 밖에서 실행되는 out-of-band lifecycle trigger는 `await worker.close()`를 직접 호출할 수 있습니다. 같은 `worker.fetch` 호출 안에서 처리되는 management route는 `close()`를 await하지 않고 현재 response를 반환한 뒤 `executionContext.waitUntil(worker.close())` 또는 동등한 non-self-awaiting mechanism으로 close를 관찰해야 합니다. 그렇지 않으면 `close()`가 자기 자신의 active request drain을 기다리다 shutdown timeout에 도달합니다. `worker.fetch`만 export한다고 해서 close 호출이 마련되지는 않습니다.

`worker.close(signal?)`와 `worker.ready(...)`가 반환한 `generation.close(signal?)`는
해당 generation에 대해 host가 소유하는 동일한 종료 경로를 사용합니다. 같은 종료
시도에 합류한 호출은 첫 호출의 signal과 결과를 공유합니다. 종료가 시작되면 runtime shutdown hook이 아직 끝나지
않았더라도 `worker.fetch`와 미리 추출한 `generation.fetch`는 새 HTTP 및 WebSocket
upgrade 요청에 JSON `503`(`SERVICE_UNAVAILABLE`)을 반환합니다. 이미 수락한 요청은
계속 실행됩니다. fetch가 bootstrap을 기다리던 중 close가 시작되고 bootstrap이
성공하면, 종료 중인 generation이나 그 대체 generation으로 요청을 넘기지 않고
`503`을 반환합니다.

`worker.ready(...)`는 종료 중인 generation을 반환하지 않고 종료가 끝날 때까지
기다립니다. 종료가 timeout되면(timed-out close) host는 원래 drain이 끝날 때까지 기다린 뒤 같은
application의 종료를 최초 signal로 재개합니다. 종료를 완료해야 readiness나 이후
`worker.fetch(...)`가 새 generation을 시작해 bootstrap hook을 다시 실행하고 singleton
provider를 다시 생성할 수 있습니다. Env-aware host는 처음 반환된 configuration을
재사용하며 factory를 다시 호출하지 않습니다. 일반 종료나 recovery에 실패하면
재시작을 차단하고 readiness에 실패를 전달합니다. 해제된 generation의 `fetch`는 계속
`503`을 반환하며, 그 generation의 `close()`는 대체 generation에 영향을 주지 않습니다.
성공한 `worker.close()`는 의도적으로 재시작 가능합니다. Terminal behavior가 필요한
application은 해당 상태를 명시적으로 소유하고 강제해야 합니다.

Host가 실행 중인 generation을 얻기 전에 bootstrap이 실패하면, 같은 시도를
기다리던 `ready()`, `fetch(...)`, `close()` 호출은 원래 오류를 받습니다. 이후
`ready()`나 `fetch(...)`는 bootstrap을 다시 시도할 수 있으며, 후속 `close()`가
정리할 generation은 없습니다.

위에서 설명한 timeout recovery 이외의 오류로 확보한 generation의 종료가 실패하면,
host는 해당 generation을 보존합니다. 새 `fetch(...)`는 동일한 JSON `503` shutdown
response를 반환하고 `ready()`는 종료 오류로 reject됩니다. 두 호출 모두 정리를
재시도하지 않습니다. 다음 명시적 `worker.close(signal?)`가 같은 application의
close를 다시 호출하며, 겹치는 close 호출은 해당 시도의 결과를 공유합니다.
어떤 정리 작업이 남았는지는 runtime이 결정합니다. 종료가 성공한 뒤에만 다음
`ready()`나 `fetch(...)`가 새 generation을 bootstrap할 수 있습니다.

### Env-aware lazy host
첫 번째 Worker `env`로 root module 또는 bootstrap option을 선택해야 하면 같은
`CloudflareWorkerApplicationHost.create` 메서드의 `{ fromEnv }` overload를
사용하세요. 이 factory는 configuration을 반환할 때까지 module registration 전에
실행되며, 해당 host의 모든 generation이 반환된 configuration을 재사용합니다.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { createAppModule } from './app.module';

interface WorkerEnv {
  API_PREFIX: string;
  DB: D1Database;
}

const worker = CloudflareWorkerApplicationHost.create<WorkerEnv>({
  fromEnv: (env) => ({
    rootModule: createAppModule({ database: env.DB }),
    options: {
      globalPrefix: env.API_PREFIX,
    },
  }),
});

export default {
  fetch: worker.fetch,
};
```

같은 이유로 `worker.ready(env)`도 명시적 `env`를 요구합니다. Factory가 처음으로
configuration을 반환한 environment가 bootstrap configuration을 결정합니다. 이후
request environment는 `request.cloudflare.env`에 계속 연결되지만 이를 재구성하지는
않습니다. 성공한 `worker.close()`는 현재 application generation만 해제합니다. 이후
`ready(env)` 또는 `fetch(...)`는 factory를 다시 호출하지 않고 보존된
module과 option에서 새 application을 생성합니다. Bootstrap
configuration을 첫 Worker request 전에 이미 사용할 수 있으면
`CloudflareWorkerApplicationHost.create(AppModule, options)`를 사용하세요.

fixed-module host의 request-bound `env` 경로에서는 fetch-time binding으로
`ConfigModule.forRoot(...)` 또는 singleton bootstrap provider를 구성할 수 없습니다.
Request별 binding을 읽고 검증한 뒤 좁혀서 application-shaped 값으로 provider
method에 전달하세요. 첫 environment가 module registration 전에 application을
구성해야 할 때만 `{ fromEnv }` overload를 선택하세요.

Factory 자체가 throw하면 configuration을 cache하지 않으므로 이후 호출에서 다른
environment로 다시 시도할 수 있습니다. Factory가 반환한 configuration은
application 생성이나 `app.listen()`이 실패해도 host에 유지됩니다. 서로 다른 host
instance는 configuration과 generation을 공유하지 않습니다.

## 주요 패턴

### Early Hints 미지원

Workers `Response` API는 final response 이전 informational response를 request handler에서 write하는 primitive를 제공하지 않으므로 `context.response.earlyHints`가 없습니다. 사용 전에 capability 존재 여부를 확인하세요. Early Hints를 생성할 수 있는 Cloudflare deployment/cache feature는 host configuration이며 Fluo response writer로 노출되지 않습니다.

### 스트리밍 멀티파트 소비

애플리케이션 bootstrap에서 `multipart: { strategy: 'stream' }`을 설정하면 멀티파트 데이터를 점진적으로
받습니다. 멀티파트 route에서 `RequestContext.request.body`는 `AsyncIterableIterator<MultipartPart>`입니다.
field part는 `kind: 'field'`, `name`, `value`, `headers`를, file part는 `kind: 'file'`, `name`, `filename`,
`contentType`, `headers`, 그리고 `stream`의 single-consumer `ReadableStream<Uint8Array>`를 제공합니다. 다음
part를 요청하기 전에 각 file stream을 끝까지 소비하거나 cancel하세요.

Runtime route dispatch는 route를 위해 만든 iterator를 소유하며 handler가 끝난 뒤 자동으로 `return()`을 호출해
active source를 cancel하고 release합니다. Standalone `parseMultipartStream(...)` consumer는 이 책임을 직접
집니다. iterator를 끝까지 소비하거나 일찍 끝낼 때 `return()`을 호출하세요.

### 바이트 범위와 캐시 검증

Workers는 fetch dispatch를 통해 공유 `@fluojs/http` 단일 byte-range 및 `If-Range` contract를 보존합니다. Conditional-request 평가가 cache validator를 선택한 뒤 유효한 `Range: bytes=` 요청은 portable `206` identity-byte response를 만들고, `If-Range`는 선택된 validator를 재사용합니다. Malformed 또는 multi-range field는 전체 response를 유지하고 충족 불가능한 range는 body 없는 `416`을 만들며, `HEAD`는 stream을 소비하지 않고 GET metadata를 반영합니다.

### WebSocketPair 활용
어댑터는 `@fluojs/websockets/cloudflare-workers` 바인딩을 통해 실시간 통신을 위한 Cloudflare의 네이티브 `WebSocketPair`를 지원합니다. Upgrade handling은 해당 binding을 통한 opt-in이며, non-hosted runtime test에서는 `createWebSocketPair`를 주입할 수 있습니다. Binding은 `listen()`이 Worker dispatch boundary를 시작하기 전에 설정하세요. `listen()`이 한 번 실행된 뒤에는 해당 adapter instance의 binding identity가 frozen됩니다. 이미 public listen boundary를 지난 isolate 아래에서 upgrade ownership이 바뀌지 않도록, `close()` 이후에도 binding을 교체하거나 해제하려는 시도는 reject됩니다.

```typescript
import { Module } from '@fluojs/core';
import { WebSocketGateway } from '@fluojs/websockets';
import { CloudflareWorkersWebSocketModule } from '@fluojs/websockets/cloudflare-workers';

@WebSocketGateway({ path: '/ws' })
export class EdgeGateway {}

@Module({
  imports: [CloudflareWorkersWebSocketModule.forRoot()],
  providers: [EdgeGateway],
})
export class RealtimeModule {}
```

Bootstrap 전에 application module graph에 `RealtimeModule`을 import하세요. Application bootstrap 중 `CloudflareWorkersWebSocketModule`이 gateway를 발견하고 `app.listen()`이 binding을 freeze하기 전에 version-1 realtime capability를 통해 Worker adapter binding을 설치합니다. Direct binding configuration은 제거됩니다. Listen boundary 이후에는 binding을 추가하거나 교체하지 마세요.

### 엣지 네이티브 미들웨어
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

### 동작 참고

- Public concrete `CloudflareWorkerHttpApplicationAdapter.fetch(request, env, executionContext)` 계약은 Worker `executionContext`를 필수로 요구합니다. Direct caller는 모든 HTTP, SSE, WebSocket ingress가 `executionContext.waitUntil(...)`에 active work를 등록하도록 실제 세 번째 `ctx` 인수를 전달해야 합니다. Migration: direct two-argument adapter call을 `adapter.fetch(request, env, ctx)`로 바꾸세요.
- `fetch()`는 `listen()` 또는 lazy host가 dispatcher를 binding한 뒤 active work를 `executionContext.waitUntil(...)`에 등록합니다. Upgraded server WebSocket은 terminal `close` event까지 해당 lifecycle과 close drain을 유지합니다. 그 lifecycle boundary 전에는 upgrade request와 HTTP dispatch가 application handler에 도달하지 않습니다.
- Body가 있는 응답에서 `Content-Type`의 첫 세미콜론 앞 주 미디어 타입의 앞뒤 공백을 제거한 뒤, 대소문자 구분 없이 `text/event-stream`과 정확히 일치할 때만 SSE로 추적합니다. 예를 들어 `text/event-stream; charset=utf-8`은 추적하지만, 다른 타입의 매개변수에만 `text/event-stream`이 있으면 추적하지 않습니다. 비-SSE 응답은 그대로 반환하며, 소비하지 않은 body는 디스패치가 끝난 뒤 drain을 붙잡지 않습니다. SSE는 `fetch()`가 응답을 먼저 반환할 수 있으며, `waitUntil`과 `close()`는 디스패치가 끝나고 body가 종료되거나 취소될 때까지 기다립니다. Reader 획득 후 추적 응답 인계가 실패하면 원본 reader를 취소하고 잠금 해제를 시도합니다. 생산자의 취소 완료를 기다리지 않고 최초 오류를 그대로 전파하며, 디스패치는 계속 추적합니다.
- `maxBodySize` 같은 adapter option은 `CloudflareWorkerHttpApplicationAdapter.create(...)`가 검증합니다. `globalPrefix`, `cors`, `middleware`, `securityHeaders` 같은 application option은 `FluoFactory.create(...)` 또는 fixed-module host configuration에 속합니다.
- WebSocket upgrade는 HTTP dispatch와 같은 listen boundary가 소유합니다. `listen()` 전의 upgrade request는 설정된 binding에 도달하지 않으며, adapter가 한 번이라도 listen한 뒤 defined binding을 교체하거나 해제하려는 시도는 Worker upgrade ownership을 바꾸는 대신 빠르게 실패합니다. 다른 websocket binding이 필요하면 새 adapter를 생성하세요.
- 직접 사용하는 adapter의 `close()`는 종료 중과 종료 후 새 HTTP 및 WebSocket upgrade 요청을 차단하며, 명시적으로 `listen()`해야 다시 수락합니다. Lazy host는 adapter drain이 시작되기 전에 두 fetch 경로를 차단하고, drain timeout 발생 시 recovery를 포함한 application 종료가 성공한 뒤에만 generation을 해제합니다.
- Worker `fetch(...)` dispatch path는 body를 포함하는 RFC `QUERY` route와 `PURGE` 같은 uppercase extension method를 보존하며, method token과 parsed body는 동일한 fetch dispatch seam을 통해 등록된 route에 도달합니다.
- Multipart request는 `rawBody`를 보존하지 않습니다.
- Worker `env` 객체는 각 `FrameworkRequest`에 `request.cloudflare.env`로 연결되고 Worker execution context는 `request.cloudflare.executionContext`로 제공됩니다. 직접 `FluoFactory.create(...)`는 exported `fetch(...)`가 traffic을 처리하기 전에 module registration을 완료합니다. `CloudflareWorkerApplicationHost.create(AppModule, options)`는 미리 선언한 root module과 option을 유지하므로 fetch-time `env`는 request dispatch 중에만 연결됩니다. 첫 명시적 Worker environment가 module registration 전에 root module 또는 final bootstrap option을 선택해야 하면 `{ fromEnv }` overload를 사용하세요. 이 API의 `ready(env)`는 environment를 요구하고 첫 environment의 module과 option을 host instance마다 한 번 cache하며, 그 configuration에서 application generation마다 하나의 application을 생성합니다. 성공한 close 뒤에는 factory를 다시 실행하거나 이후 environment를 bootstrap configuration으로 수용하지 않고 application을 재시작합니다. 어느 경로든 의도적으로 request별인 binding에는 request-bound `request.cloudflare.env`를 사용하세요.

## Lifecycle 및 public seam 참고

Root `@fluojs/platform-cloudflare-workers` export는 application code와 first-party Worker websocket integration이 사용하는 Worker public seam을 소유합니다. `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, `CloudflareWorkerWebSocketUpgradeResult` 같은 Worker-specific public type은 consumer가 `@fluojs/http/internal` 또는 `@fluojs/runtime/internal*` subpath를 import하지 않아도 되도록 이 패키지에서 export됩니다.

위의 listen, shutdown, SSE drain, websocket binding 규칙은 public lifecycle behavior입니다. 이러한 public seam type 또는 lifecycle semantic을 바꾸는 변경은 `@fluojs/platform-cloudflare-workers` release governance 대상이며, user-impacting update는 implementation, docs, tests와 함께 Changesets로 추적해야 합니다.

<!-- fluo-contract: realtime-capability -->
```json
{
  "closeOwnership": {
    "inFetchManagement": "wait-until",
    "outOfBand": "await",
    "restart": "restartable"
  },
  "realtimeCapability": {
    "bindingInstallationVersion": 1,
    "contract": "raw-websocket-expansion",
    "kind": "fetch-style",
    "mode": "request-upgrade",
    "support": "supported",
    "version": 1
  }
}
```

## Conformance 커버리지

`packages/platform-cloudflare-workers/src/adapter.test.ts`와 `packages/platform-cloudflare-workers/src/adapter-lifecycle.test.ts`는 문서화된 Worker 계약을 검증하는 package-local regression 대상입니다. 이 파일들은 shared Web dispatch delegation, Worker `env` request attachment, `executionContext.waitUntil(...)` SSE(`text/event-stream`) body tracking, body-cancellation 및 synchronous setup-failure drain, websocket upgrade binding, upgraded server-socket close tracking, pre-listen HTTP 및 websocket lifecycle guard, listen boundary 이후 websocket binding freeze, fixed-module 및 env-aware lazy host 재사용, 명시적 env-aware readiness, 성공한 host 재시작 후 첫 environment configuration 보존, timeout recovery, shutdown gating, drain 중 `listen()` rejection, HTTP와 websocket upgrade 모두에 대한 close 중 및 close 이후 JSON `503` response, reliable fake-timer cleanup, public seam source import, structured realtime capability contract, bounded 10초 close timeout을 검증합니다.

`packages/platform-cloudflare-workers/src/application-host.test.ts`는 host와 generation의 close 소유권, readiness·bootstrap과 close의 경쟁, 이전 generation과의 격리, 원래 drain이 timeout된 뒤 runtime 종료의 완료와 실패를 검증합니다.

공유 edge portability suite인 `packages/testing/src/portability/web-runtime-adapter-portability.test.ts`는 Cloudflare Workers를 Bun과 함께 실행해 conditional request, single-byte range 및 `If-Range`, body를 포함하는 `QUERY` 및 `PURGE` fetch dispatch, malformed cookie 보존, query decoding, JSON/text raw-body capture, multipart raw-body 제외, SSE framing을 검증합니다. 패키지 테스트는 두 README locale의 structured realtime capability contract를 parse하고 machine-consumed value를 adapter capability와 비교합니다.

## 공개 API 개요

- `CloudflareWorkerHttpApplicationAdapter.create(options)`: concrete Worker HTTP adapter를 생성합니다.
- `CloudflareWorkerApplicationHost.create(AppModule, options)`: lazy fixed-module Worker host를 생성합니다.
- `CloudflareWorkerApplicationHost.create({ fromEnv })`: 첫 명시적 Worker environment에서 env-aware lazy Worker host를 생성합니다.
- `CloudflareWorkerApplicationGeneration<Env>`: `app`, concrete `adapter`, extractable `fetch`, `close(...)`를 갖는 host `ready(...)` 결과입니다.
- Option 및 type: `CloudflareWorkerAdapterOptions`, `CloudflareWorkerApplicationHostOptions`, `CloudflareWorkerHostConfiguration`, `CloudflareWorkerHostFactory<Env>`, `CloudflareWorkerExecutionContext`, `CloudflareWorkerRequestContext`, `CloudflareWorkerWebSocketBinding`, `CloudflareWorkerWebSocket`, `CloudflareWorkerWebSocketMessage`, `CloudflareWorkerWebSocketPair`, `CloudflareWorkerWebSocketPairFactory`, `CloudflareWorkerWebSocketUpgradeHost`, `CloudflareWorkerWebSocketUpgradeResult`.

## 관련 패키지

- `@fluojs/runtime`: 핵심 런타임입니다.
- `@fluojs/websockets`: 전용 서브패스 `@fluojs/websockets/cloudflare-workers`를 포함합니다.
- `@fluojs/http`: 공통 HTTP 데코레이터 계층입니다.

## 예제 소스

- `packages/platform-cloudflare-workers/src/adapter.test.ts`
- `packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts`

## Bounded Body Parsing

`CloudflareWorkerAdapterOptions`는 runtime Web factory의 HTTP 소유 `bodyParser`
정책을 상속합니다. `CloudflareWorkerHttpApplicationAdapter.create(...)`와 host
configuration은 `'text'`, `'default'`, 사용자 callback을 받으며 생략하면 기존 MIME
기반 파싱과 limit을 유지합니다.

```typescript
import { CloudflareWorkerHttpApplicationAdapter } from '@fluojs/platform-cloudflare-workers';

const adapter = CloudflareWorkerHttpApplicationAdapter.create({
  bodyParser: 'text', maxBodySize: 1_048_576, rawBody: true,
});
```

Header와 native Request identity를 보존하고 runtime clone 경로는 원본 body를 읽을
수 있게 남깁니다. Multipart는 독립적으로 유지합니다. 파싱은 HTTP middleware/guard보다
먼저이므로 text만으로 인증 순서를 보장하지 않습니다. Callback 위임, 오류, 빈 body,
cancellation 협력은 [HTTP 계약과 matrix](../http/README.ko.md#bounded-body-parser-policy)를
참고하세요. `src/body-parser.test.ts`는 공통 wire fixture로 실제 adapter를 실행하고
`waitUntil` lifecycle을 관찰합니다. 로컬 Web conformance이며 deployed Cloudflare isolate
테스트를 했다는 주장은 아닙니다.
