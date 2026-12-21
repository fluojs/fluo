# @fluojs/platform-nextjs

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

기존 Fluo decorator, module, factory, dependency injection을 바꾸지 않고
Fluo backend를 Next.js App Router Route Handlers와 Pages Router API Routes에
연결합니다.

## 목차

- [설치](#설치)
- [공통 설정](#공통-설정)
- [App Router](#app-router)
- [HEAD Routing](#head-routing)
- [Pages Router](#pages-router)
- [FluoFactory 연결](#fluofactory-연결)
- [Pipeline compatibility](#pipeline-compatibility)
- [Decorator compiler 연결](#decorator-compiler-연결)
- [Lifecycle](#lifecycle)
- [Process-local application accessor](#process-local-application-accessor)
- [Options](#options)
- [Runtime contract](#runtime-contract)
- [Public API](#public-api)
- [API Migration](#api-migration)

## 설치

지원 host는 Node.js `>=24.11.0 <27`(Babel 8 compiler toolchain 하한)에서 실행하는 Next.js **16.x**
(peer `>=16.0.0 <17`)이며 `@fluojs/runtime` `>=3.0.0 <4`가 필요합니다.
Next.js Edge Runtime은 지원하지 않습니다.
[Node.js 지원 계약](../../docs/reference/node-support.ko.md)을 참조하세요.

Application이 이미 Fluo를 사용한다면 adapter 하나만 추가합니다.

```bash
pnpm add @fluojs/platform-nextjs
```

기존 Next.js application에서 Fluo backend를 새로 시작한다면 application
source가 직접 import하는 Fluo packages도 direct dependencies로 추가합니다.

```bash
pnpm add \
  @fluojs/core \
  @fluojs/http \
  @fluojs/runtime \
  @fluojs/platform-nextjs
```

별도의 Babel package, loader package, decorator options 작성은 필요하지
않습니다. Next 전용 decorator loader는 adapter에 포함됩니다.

## 공통 설정

기존 Next configuration을 보존하면서 packaged decorator transform을
활성화합니다.

```typescript
// next.config.ts
import { withFluoNextBackend } from '@fluojs/platform-nextjs/next-config';

export default withFluoNextBackend({});
```

기존 decorated Fluo module을 변경하지 않습니다.

```typescript
// src/app.module.ts
import { Module } from '@fluojs/core';
import {
  Controller,
  Get,
  HttpCode,
  Post,
  type RequestContext,
} from '@fluojs/http';

@Controller('/api')
class ApiController {
  @Get('/health')
  health() {
    return { status: 'ok' };
  }

  @Post('/echo')
  @HttpCode(201)
  echo(_input: undefined, context: RequestContext) {
    return { body: context.request.body };
  }
}

@Module({ controllers: [ApiController] })
export class AppModule {}
```

다른 모든 Fluo HTTP platform과 똑같이 adapter를 만들고 `FluoFactory`에
전달한 뒤 application을 시작합니다.

```typescript
// src/backend.ts
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';
import { FluoFactory } from '@fluojs/runtime';

import { AppModule } from './app.module';

export const nextAdapter = NextHttpApplicationAdapter.create();
export const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
});
await app.listen();
```

## App Router

Optional catch-all Route Handler 하나를 추가합니다.

```typescript
// app/api/[[...path]]/route.ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';

export const {
  GET,
  POST,
  PUT,
  PATCH,
  DELETE,
  HEAD,
  OPTIONS,
} = createNextAppRouterHandler(() =>
  import('../../../src/backend').then(({ nextAdapter }) => nextAdapter),
);
```

Next.js는 filesystem route 하나를 계속 발견합니다. 이 facade 뒤에서는
Fluo가 decorator metadata, route matching, module bootstrap, dependency
injection, request scope, body parsing, error, controller dispatch를
담당합니다. Route Handler는 Fluo backend가 요구하는 Node.js runtime을
기본으로 사용하므로 `runtime` override는 필요하지 않습니다.

## HEAD Routing

GET-only Fluo route가 Next의 자동 HEAD와 명시적인 `HEAD` export 모두에
응답해야 한다면 adapter 생성 시 opt-in합니다.

```typescript
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';

export const nextAdapter = NextHttpApplicationAdapter.create({
  headRouting: 'explicit-or-get',
});
```

생략하면 기존 method matching을 유지하므로 GET-only Fluo route는 HEAD에
암묵적으로 매칭되지 않습니다. 이 option에서는 공통 HTTP matcher가 유효한
명시적 `@Head`, 없으면 `@All`, 없으면 `@Get` route 하나를 선택합니다.
그룹 간에는 method 우선순위가 path specificity보다 앞서고, 각 그룹 안에서는
기존 static/parameter 및 version 규칙을 적용합니다. `ALL`은 method wildcard이지
path wildcard가 아니므로 Fluo catch-all path grammar는 계속 지원하지 않습니다.

선택은 module middleware, guard, controller 이전에 한 번 결정합니다.
Route miss는 404를 반환합니다. 선택한 handler가 반환한 404는 최종 결과이며
다시 dispatch하지 않습니다. 기존 short-circuit 동작에 따라 application middleware,
module middleware, guard, controller는 각각 최대 한 번 실행합니다.

정규화된 request와 native `Request`는 middleware, guard, version extractor,
conditional resolver, handler 안에서도 원래 **HEAD**를 유지합니다. 선택한
descriptor에는 GET 등 선언한 method가 그대로 남습니다. 따라서 기존
conditional-request 및 byte-range status/header 규칙을 유지합니다.
Adapter는 direct send, route miss, error, 미준비/종료 후 503을 포함한
모든 opted-in HEAD 응답을 null body로 반환하면서 status, status text,
representation header, 독립적인 cookie를 보존합니다. 선택된 응답에 없는
content length를 임의로 만들지는 않습니다.

활성 response stream을 취소한 뒤 dispatch lifecycle, iterator cleanup,
request-scope disposal 완료를 기다립니다. Stream source는 cancellation에 협력하고
iterator `return()`을 완료해야 합니다. Cleanup failure는 기존 dispatcher의
observer/logging 정책으로 처리하며 GET 재시도나 이미 commit한 metadata 교체를
하지 않습니다. Response stream에 들어오지 않은 application-owned resource는
계속 application이 소유합니다. HEAD에서 byte source 자체를 열지 않으려면
`createByteRangeResponse`에 stream factory를 전달하세요.

**Migration:** HEAD request를 GET으로 재구성하고 body를 버리는 application
wrapper를 제거하고 표준 `createNextAppRouterHandler(loadAdapter)` facade를
사용합니다. `GET`만 export하여 Next가 auto-HEAD로 호출하게 하거나 `GET`과
`HEAD`를 함께 export해도 같은 정책을 적용합니다. Pages Router도 같은 adapter
option을 사용합니다. 기존 wrapper 때문에 GET을 관찰하던 method 기반 application
분기는 원래 HEAD를 인식하도록 수정하세요. Option을 생략하는 기존 소비자는
configuration이나 동작을 변경할 필요가 없습니다.

검증 근거: [`head-routing.test.ts`](./src/head-routing.test.ts),
[`head-routing-public-types.test.ts`](./src/head-routing-public-types.test.ts),
실제 HTTP로 auto-HEAD, 직접 App Router HEAD, Pages Router HEAD를 비교하는
packaged [Next 16 production E2E](./e2e/next.test.mjs).

## Pages Router

Optional catch-all API Route 하나를 만듭니다. Export한 config는 Next built-in
body parser를 꺼서 Fluo가 원본 request stream을 받게 합니다.

```typescript
// pages/api/[[...path]].ts
import {
  createNextPagesRouterHandler,
  type NextPagesRouterConfig,
} from '@fluojs/platform-nextjs/pages-router';

export default createNextPagesRouterHandler(() =>
  import('../../src/backend').then(({ nextAdapter }) => nextAdapter),
);
export const config = {
  api: {
    bodyParser: false,
  },
} satisfies NextPagesRouterConfig;
```

Pages bridge는 raw `IncomingMessage`를 Web request로 변환하고 Fluo body
parsing과 size limit을 그대로 사용하며 Web response를 `ServerResponse`로
streaming합니다.

`GET`과 `HEAD`에는 계속 본문이 없습니다. 다른 메서드에서도 네이티브 요청에
`Content-Length`와 `Transfer-Encoding`이 모두 없으면 `Content-Type`만으로는
Web request 본문을 만들지 않습니다. 반면 `Content-Length: 0`이나 종료 chunk만
있는 chunked 프레이밍은 빈 스트림을 만듭니다. Multipart가 아닌 요청에서 본문이
없으면 Fluo의 `body`와 `rawBody`는 `undefined`이고 사용자 parser를 호출하지
않습니다. Text mode는 빈 스트림을 `''`로 읽고 사용자 parser는 `''`로 한 번
호출되며, 두 모드 모두 `rawBody: true`일 때 0바이트를 보존합니다. 기본 parser는
0바이트 입력의 `body`와 `rawBody`를 이전처럼 `undefined`로 둡니다.

본문이 있는 `text/event-stream` 응답의 경우 Pages bridge는 첫 SSE 프레임을
읽기 전에 확정된 응답 헤더를 전송합니다. 헤더를 보내기 위해 초기 이벤트나
heartbeat를 보낼 필요는 없습니다.

상태나 헤더를 복사하는 도중을 포함해 Web 응답 전달이 실패하면 bridge는
획득한 reader로 본문을 한 번 취소합니다. 아직 reader를 획득하지 않았다면
잠기지 않은 본문을 한 번 취소합니다. 본문이 없거나 다른 reader가 잠근
본문은 건드리지 않습니다. Bridge는 자신이 획득한 reader의 lock과
listener를 정리한 뒤, 취소에 실패하거나 정리 도중 client 연결이 끊겨도
원래 전달 오류로 reject합니다.

입력은 Fluo parser보다 앞서 큐에 쌓지 않고 필요할 때 읽습니다. 크기를 초과한
업로드에는 전송이 끝나기 전에도 HTTP 413을 보낼 수 있습니다. Bridge는 응답을
보낸 뒤에만 남은 입력을 버려 drain하며 socket 소유권은 가져오지 않습니다.
Raw-body capture는 원본 byte를 보존합니다.

Client 연결 종료는 `context.request.signal`로 전파되고 response stream의
읽기를 취소합니다. Lazy bootstrap 중 연결이 끊기면 그 요청을 dispatch하지 않고
종료하며 공유 backend startup은 취소하지 않습니다.

## FluoFactory 연결

Next adapter는 Fastify를 비롯한 다른 Fluo HTTP adapters와 같은 platform
contract를 따릅니다. Application code가 adapter를 만들고
`FluoFactory.create()`에 전달한 뒤 `app.listen()`을 호출합니다. Runtime이
application과 dispatcher를 만들고
`NextHttpApplicationAdapter.listen()`으로 dispatcher를 연결합니다.

Next adapter는 application을 만들지 않고 socket도 열지 않습니다.
Dispatcher 연결 후 instance `fetch(request)`로 dispatch하며 HTTP server는
계속 Next.js가 소유합니다. 정상 App route 연결은 위 lazy facade를 사용합니다.

Route facade는 첫 request에서 `src/backend.ts`를 dynamic import합니다.
Import 완료에는 top-level `FluoFactory.create()`와 `app.listen()`이
포함되므로 handler가 binding되지 않은 adapter를 볼 수 없습니다.
`next build`는 backend chunk를 compile하지만 이 bootstrap을 실행하지
않습니다.

## Pipeline compatibility

두 router bridge 모두 다른 HTTP platform과 같은 Fluo dispatcher로 request를
정규화합니다. 따라서 application pipeline 전체가 그대로 동작합니다.

- request `Cookie` header와 DTO `@FromCookie` binding
- response header와 서로 독립적인 여러 `Set-Cookie` 값
- application/module middleware
- guard, interceptor, exception filter, request observer
- `RequestDto` binding, global converter, field-level `@Convert`
- request scope, body parsing, multipart handling, raw body 보존

Fluo는 Nest의 `Pipe`라는 이름의 abstraction을 제공하지 않습니다. 대응되는
input transformation contract는 `FluoFactory.create()`에 전달하는 global
`Converter` 또는 `RequestDto` field의 `@Convert`입니다.

Next middleware가 Route Handler 전후에서 request/response header를 변경할 수
있습니다. Fluo controller는 Next component용 `cookies()` helper 대신 실제
handler에 도달한 cookie header를 `@FromCookie` 또는 `RequestContext`로
읽습니다.

App Router와 Pages Router를 하나의 hybrid Next application에서 함께 사용할
수도 있습니다. Next는 두 router를 별도 server route bundles로 만들므로,
위의 기본 per-closure lazy recipe로 두 catch-all을 동시에 활성화하면
bundle마다 별도 Fluo application이 생성됩니다. 공유할 모든 소비자가
명시적으로 같은 key의 `defineNextApplication`을 사용하고 같은 JS
global(`globalThis`)에서 실행될 때만 하나의 application Promise를 공유합니다.
[Opt-in 공유 계약](#process-local-application-accessor)을 참조하세요.
서로 다른 process, worker, serverless instance, JS global은 계속 격리됩니다.
명시적 공유 없이 migration 중 bundle별 bootstrap을 피하려면 catch-all
하나만 사용하세요. Deterministic single-instance ownership이 필요하면
Fluo를 별도 backend로 host하세요.

## Decorator compiler 연결

`withFluoNextBackend()`는 adapter에 포함된 loader를 server-side Turbopack
application `*.ts` rule에 추가하며 browser와 dependency 파일은 제외합니다.
Loader는 `@fluojs/vite`와 동일한 Babel TC39
decorators `2023-11` transform을 적용하고 JavaScript를 Turbopack에
반환합니다.
제거된 `allowDeclareFields` preset 옵션은 전달하지 않으며, declaration-only
field와 decorated field는 Babel 8에서 기존 처리를 유지합니다.
배포되는 Next adapter는 Babel 8 의존성을 선언합니다
(`@babel/core ^8.0.6`, `@babel/plugin-proposal-decorators ^8.0.2`,
`@babel/preset-typescript ^8.0.1`).

Packaged compiler integration은 Turbopack만 지원하며 webpack은 지원하지
않습니다. Decorated backend 선언은 `.ts` 파일에 두세요. Helper는 `.tsx`
rule을 추가하지 않습니다.
[Compiler tooling 표](../../docs/reference/toolchain-contract-matrix.ko.md#빌드-구성)를 참조하세요.

Vite와 Turbopack의 plugin contract가 다르므로 Vite plugin 자체를 Next.js에
넣을 수는 없습니다. 재사용하는 부분은 compiler recipe이고, adapter는
Next 전용 loader와 config object를 제공합니다.

기존 `turbopack` options, aliases, rules는 보존됩니다. Application에
`*.ts` rule이 이미 있다면 Fluo decorator rule을 뒤에 추가합니다. Helper는
새 configuration object를 반환하며 input을 변경하지 않습니다.

Backend와 client store가 함께 있는 앱에서는 두 번째 인자로 적용 범위와
출력 경로 보존을 명시할 수 있습니다. 다음 예제는 decorated 선언과 DTO를
`src/backend/` 안에 두는 앱을 위한 설정입니다.

```typescript
import {
  type FluoNextBackendOptions,
  withFluoNextBackend,
} from '@fluojs/platform-nextjs/next-config';

const backend = {
  include: 'src/backend/**',
  exclude: '**/*.test.ts',
  preserveModulePaths: true,
} satisfies FluoNextBackendOptions;

export default withFluoNextBackend({}, backend);
```

| 옵션 | 기본값 | 계약 |
| --- | --- | --- |
| `include` | 생략 | Turbopack path glob 또는 `RegExp`로 대상 경로를 제한합니다. |
| `exclude` | 생략 | Turbopack path glob 또는 `RegExp`로 대상 경로를 제외합니다. `include`와 모두 적용됩니다. |
| `preserveModulePaths` | `false` | `true`이면 `as: '*.js'`를 생략하여 원래 `.ts` 모듈 경로를 보존합니다. |

Path 조건은 Turbopack이 `turbopack.root` 기준의 project-relative 경로에
적용합니다(기본 root는 Next 프로젝트). Helper는 pattern을 직접 실행하지
않습니다. `include`/`exclude`는 기존 server/application/content 조건에
추가되며 browser와 foreign dependency를 다시 포함하지 않습니다.
기존 content 조건은 `@` 뒤에 word character가 있는 source에 반응하므로
decorator가 아닌 import나 주석도 일치할 수 있습니다. Client module의 SSR
처리는 browser가 아니므로 `include` 또는 `exclude`로 별도 경계를 선언하세요.
기존 사용자 rule의 변환 범위는 helper가 변경하지 않습니다.

옵션을 생략하면 기존의 넓은 `*.ts` 선택과 `as: '*.js'` 출력 규칙을
그대로 유지합니다. 경로 보존을 선택하면 같은 Babel JavaScript 결과를 원래
TypeScript filename으로 파싱하며, 버전별 `type: 'ecmascript'` 옵션을
강제하지 않습니다. Scope 밖의 decorated backend는 별도 compiler 구성이
없으면 동작하지 않을 수 있으므로 모든 backend 선언과 DTO 경로를 포함하세요.
Compiler 오류는 Next dev/build에 그대로 전달됩니다.

실제 Next 16.3.4 fixture에서 기존 헬퍼는 client store SSR import를
`./store.ts.js`로 해석하여 dev의 GET `/`와 production build가 실패했습니다.
Scope 제한과 경로 보존은 독립적인 opt-in이며, 재현 절차와 지원 범위 내
버전별 검증 명령은 [실제 Next fixture](./e2e/README.ko.md)에 있습니다.

## Lifecycle

Backend module은 첫 route request가 import할 때 일반 Fluo bootstrap을 한
번 수행합니다.

```typescript
const nextAdapter = NextHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
});
await app.listen();
```

Route handler는 하나의 loader promise를 cache하므로 동시에 들어온 첫
requests는 같은 backend import와 startup을 공유합니다. Application code가
일반 Fluo `Application`을 소유합니다.
`Application.close()`를 호출하면 standard shutdown lifecycle이 adapter를
닫습니다. 그 뒤의 요청은 HTTP 503 problem JSON을 받습니다.

```typescript
await app.close('manual shutdown');
```

Process startup과 shutdown은 Next.js가 소유합니다. 이 package는 process
signal handler를 등록하거나 명시적 close 후 두 번째 application을
자동으로 만들지 않습니다.

## Process-local application accessor

기존 lazy handler는 closure별 Promise를 유지합니다. RSC, auth callback,
Route Handler가 같은 JS process의 `globalThis`에서 하나의 application을
사용해야 할 때만 root export `defineNextApplication({ key, load })`를 선택하세요.
Shared Setup의 Node/Next/runtime 및 decorator compiler 전제는 그대로입니다.

| 항목 | 계약 |
| --- | --- |
| Input | Application이 소유한 고정 string `key`, 인자 없는 async `load` |
| Default | Opt-in이며 기존 lazy helper는 변경하지 않음. 정의 시 load하지 않음 |
| Output/order | 첫 accessor 호출이 key를 선점하고 load 실행 전에 Promise를 저장. 같은 key의 호출은 정확히 같은 Promise를 반환 |
| Failures | Sync throw/async rejection도 보존. 다른 loader로 재정의해도 첫 결과를 유지하며 자동 retry하지 않음 |
| Ownership | Caller가 bootstrap/listen 실패 cleanup, 소비자 drain, `app.close()` 또는 context/container dispose를 소유. Accessor는 signal handler를 등록하지 않음 |
| Reload | HMR 재평가로 살아 있는 graph를 교체하지 않음. Close 후에도 닫힌 graph의 Promise를 반환. Reset/evict API 없음; 수정한 bootstrap은 host 재시작으로 적용 |
| Isolation | 서로 다른 key, process, worker, serverless instance, 별도 JS global은 격리. 분산 singleton이나 연결 하나를 보장하지 않음 |
| Data | Key와 load에 request/actor/session 정보를 캡처하지 않음. Global에는 application resource Promise만 저장하며 요청 데이터는 메서드 인자나 요청별 scope로 전달 |
| Type/identity | 같은 key의 모든 loader는 같은 application 타입/계약을 제공해야 함. Runtime shape 검증이나 class 이름 기반 identity 추정은 없음 |

다음 파일은 위 `src/backend.ts`를 그대로 사용하므로 bundle마다 전역 Promise를
직접 작성할 필요가 없습니다. Backend 직접 import와 accessor를 섞지 말고
공유할 모든 경로를 accessor로 연결하세요.

```typescript
// src/application.ts
import { defineNextApplication } from '@fluojs/platform-nextjs';

export const getApplication = defineNextApplication({
  key: 'my-blog/application/v1',
  load: () => import('./backend'),
});
```

Route facade도 같은 graph에서 adapter를 가져옵니다.

```typescript
// app/api/[[...path]]/route.ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';
import { getApplication } from '../../../src/application';

export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } =
  createNextAppRouterHandler(() => getApplication().then(({ nextAdapter }) => nextAdapter));
```

서비스 계약은 runtime class import와 분리합니다. 아래 module을 기존
`AppModule`에서 import하세요. 소유 module에 provider와 alias를 한 번씩 등록하며
다른 module에서 주입할 token은 export해야 합니다.

```typescript
// src/posts-contract.ts
import { publicToken } from '@fluojs/core';

export interface PostsReader { title(): string }
export const POSTS = publicToken<PostsReader>('my-blog/posts/v1');
```

```typescript
// src/posts.module.ts
import { Module } from '@fluojs/core';
import { POSTS, type PostsReader } from './posts-contract';

class PostsService implements PostsReader {
  title() { return 'FluoBlog'; }
}

@Module({
  providers: [PostsService, { provide: POSTS, useExisting: PostsService }],
  exports: [POSTS],
})
export class PostsModule {}
```

RSC 또는 auth callback이 이 application 함수를 사용하면 반복
`container.resolve`와 runtime class import도 줄어듭니다.

```typescript
// src/posts.ts
import { getApplication } from './application';
import { POSTS } from './posts-contract';

export async function getPosts() {
  return (await getApplication()).app.container.resolve(POSTS); // Promise<PostsReader>
}
```

필요한 alias/exports는 공개할 token의 범위에만 추가합니다. 기존 class token
provider를 교체하거나 같은 이름의 별도 constructor를 병합하지 않습니다.
`Symbol.for(...)` + `useExisting` + `resolve<PostsReader>(...)`는 유효한
기본 수동 recipe이며 `publicToken`은 해당 symbol의 타입 추론 편의입니다.
같은 namespace의 모든 선언은 동일한 서비스 계약을 사용해야 합니다.
Accessor의 load 자체를 다시 await하는 순환 초기화는 지원하지 않습니다.

`src/application-accessor.test.ts`는 동시성, failure, module 재평가,
pending/failed/successful close를, `src/application-public-types.test.ts`는
emitted public declarations를 검증합니다. `e2e/next.test.mjs`는 실제 Next
production build의 별도 RSC/auth/route 평가, 겹치는 초기화, key/process 격리,
요청 데이터 분리와 close/failure 보존을 검증합니다.

## Options

```typescript
const nextAdapter = NextHttpApplicationAdapter.create({
  maxBodySize: 1_048_576,
  rawBody: true,
});
const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
  // Ordinary Fluo CreateApplicationOptions stay here.
});
await app.listen();
```

- `maxBodySize`: 생략하거나 요청 본문 최대 바이트 수를 음수가 아닌 안전한 정수로 지정
- `rawBody`: 생략, `undefined`, 원시 boolean만 허용. `true`이면 파싱한 요청의 바이트를 `context.request.rawBody`에 보존
- `headRouting`: 생략, `undefined`, `'explicit-or-get'`만 허용. `'explicit-or-get'`으로 라우팅과 본문 없는 HEAD 수명주기를 활성화. [HEAD Routing](#head-routing) 참조
- Fluo runtime options는 일반 `FluoFactory.create()` options에 유지

`new NextHttpApplicationAdapter(options)`와
`NextHttpApplicationAdapter.create(options)`는 `headRouting`, `rawBody`, 또는
`maxBodySize` 값이 잘못되면 root에서 export하는 `InvalidNextAdapterOptionError`를
동기적으로 던집니다. 유효한 설정의 동작은 그대로입니다. `null`이나 `'true'`와 같이
지원하지 않는 값을 전달하던 JavaScript 호출자는 옵션을 생략하거나 허용된 값으로 바꾸세요.

## Runtime contract

- App Router Route Handlers와 Pages Router API Routes
- Next.js 16.x (peer `>=16.0.0 <17`)
- Node.js `>=24.11.0 <27` hosting 전용; Edge Runtime 미지원
- `@fluojs/runtime` peer `>=3.0.0 <4`
- Turbopack 전용 `next.config.ts`의 `withFluoNextBackend()`
- request-lazy dynamic backend module import
- App Router exports: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`
- Pages Router default `NextApiHandler` export와 `bodyParser: false`
- HTTP method 지원 범위는 Next.js routing으로 제한됩니다. Adapter는 이 host
  boundary를 넘어 `QUERY`나 다른 custom method 지원을 추가하지 않습니다
- Web-standard `Request`와 `Response`
- Raw WebSocket upgrade seam 없음
- Custom server 또는 process signal ownership 없음
- 기본 per-closure recipe는 catch-all bundle마다 별도 lazy application을 사용.
  명시적으로 같은 key의 `defineNextApplication`을 사용하는 소비자는 같은 JS
  global(`globalThis`) 안에서만 공유하며,
  [opt-in 계약](#process-local-application-accessor)을 따름.
  서로 다른 process, worker, serverless instance, JS global은 계속 격리됨

Application이 raw Node.js transport ownership, WebSocket upgrades, independently hosted backend를 요구하면 Fluo Node 또는 Fastify platform adapter를 사용하세요.

## Public API

| 공개 import 소유자 | Export와 역할 |
| --- | --- |
| `@fluojs/platform-nextjs` | `NextHttpApplicationAdapter.create(options)`는 독립된 미연결 adapter를 생성합니다. `NextAdapterOptions`, `NextAdapterLoader`, `InvalidNextAdapterOptionError`도 root 소유입니다. |
| `@fluojs/platform-nextjs` | `defineNextApplication(options)`와 `NextApplicationOptions<T>`는 명시적인 key의 process-local application Promise를 소유합니다. |
| `@fluojs/platform-nextjs/app-router` | `createNextAppRouterHandler(loadAdapter)`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers`: Web Request를 받는 lazy callback과 Next가 요구하는 일곱 method export입니다. |
| `@fluojs/platform-nextjs/pages-router` | `createNextPagesRouterHandler(loadAdapter)`, `NextPagesRouterConfig`: Node stream bridge와 필수 static `bodyParser: false` 타입입니다. |
| `@fluojs/platform-nextjs/next-config` | `withFluoNextBackend(config, options?)`, `FluoNextBackendOptions`: Turbopack compiler 설정과 opt-in scope/path 보존입니다. |
| `@fluojs/platform-nextjs/decorators-loader` | Config helper가 사용하는 packaged compiler loader입니다. |

Adapter는 `HttpApplicationAdapter` class identity, public constructor와 상속,
instance `fetch(request)`, `listen(dispatcher)`, `close()`,
`getRealtimeCapability()`를 유지합니다. 생성이 dispatcher 연결이나 socket
생성을 의미하지 않으며, instance 실행 상태를 static으로 공유하지 않습니다.
Host callback과 compiler helper는 별도의 기능이므로 생성 class로 감싸지 않습니다.

## API Migration

이 변경은 공개 API를 삭제하는 major release입니다. 영구 compatibility alias는 없습니다.

| 제거한 표면 | 교체 방법 |
| --- | --- |
| Root/App/Pages의 `createNextAdapter(options)` | Root에서 `NextHttpApplicationAdapter`를 import하고 `.create(options)`를 호출합니다. 같은 options 검증과 class instance를 유지합니다. |
| App/Pages의 `NextHttpApplicationAdapter`, `NextAdapterOptions`, `NextAdapterLoader` | Root import로 이동합니다. App의 `InvalidNextAdapterOptionError`도 root에서 import합니다. |
| Root의 `createNextAppRouterHandler`, `NextAppRouteHandler`, `NextAppRouterMethodHandlers` | `/app-router`에서 import합니다. |
| Root의 `createNextPagesRouterHandler`, `NextPagesRouterConfig` | `/pages-router`에서 import합니다. |
| Adapter의 `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS` 필드 | Route module이 `createNextAppRouterHandler(loadAdapter)`의 반환값을 구조분해 export합니다. 위 App Router recipe처럼 backend를 lazy import하세요. |

Next route module의 `GET`/`POST`/`HEAD` 등 export 자체는 삭제하지 않습니다.
Adapter의 저수준 instance dispatch는 `fetch(request)`로 남지만 route에서 eager
backend import나 직접 bound handler export로 lazy bootstrap을 대체하지 마세요.
Pages를 Web Request callback으로 바꾸지 않습니다. `bodyParser: false`, demand-driven
input, `ServerResponse.write()` backpressure의 `drain` 대기, disconnect abort와
응답 완료 후 남은 upload drain을 유지하며 socket은 Next 소유입니다.

각 facade의 closure cache는 그 facade의 loader Promise만 보존합니다.
`defineNextApplication`의 keyed cache는 같은 JS global의 여러 소비자에 걸쳐 첫
Promise와 실패를 보존합니다. 한 cache를 다른 cache의 보장으로 해석하지 마세요.
두 cache 모두 실패를 자동 재시도하거나 닫힌 application을 다시 열지 않습니다.

소비자 조사는 package tests/public declarations, 실제 Next fixture, Docs의
runtime-adapters/http-platform 페이지와 Book 3권 15장의 생성·import 경로를 포함합니다.
현재 CLI generator와 `examples/`에는 이 Next API 소비자가 없습니다. 실행 가능한
예제는 [package fixture](./e2e/README.ko.md)입니다. 과거 changelog는 당시 API의
기록으로 유지합니다. 새 source와 배포 JavaScript/`.d.ts`에는 제거한 export를 남기지 않습니다.

`src/public-api.test.ts`, `src/app-router.test.ts`,
`src/head-routing-public-types.test.ts`와 실제 Next E2E가 생성, host method,
cache 구분, import 소유권을 검증합니다. 내부 `createLazyNextAdapterResolver`는
App/Pages 두 bridge가 공유하는 실제 closure cache 구현이며 공개 package export가 아닙니다.
문서 code fence의 import 소유권은 `pnpm verify:platform-consistency-governance`로 검사합니다.

## 개발 검증

저장소 root에서 실행합니다.

```bash
pnpm --filter '@fluojs/platform-nextjs...' build
pnpm --filter @fluojs/platform-nextjs typecheck
pnpm --filter @fluojs/platform-nextjs test
pnpm --filter @fluojs/platform-nextjs test:e2e
```

Unit suite에는 공통 Web portability 검사와 native Pages transport 회귀
테스트가 포함됩니다. E2E suite는 package 배포 파일로 실제 Next.js application을
dev/build/start를 거쳐 source alias 없이 두 router와 client store SSR을
HTTP로 검증합니다. [Fixture 실행 안내](./e2e/README.ko.md)를 참조하세요.

## Bounded Body Parsing

Adapter 생성 시 `NextAdapterOptions.bodyParser`를 설정합니다. HTTP 소유
`BodyParser`인 `'default'`(생략 시 기본값), `'text'`, 동기/비동기 callback을 받습니다.
애플리케이션 전체 text mode는 `NextHttpApplicationAdapter.create({ bodyParser: 'text' })`입니다.
경로별 정책은 Request 재구성 대신 선택하지 않은 경로를 기존 parser에 위임합니다.

```typescript
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';

export const nextAdapter = NextHttpApplicationAdapter.create({
  headRouting: 'explicit-or-get',
  maxBodySize: 1_048_576,
  rawBody: true,
  bodyParser(text, context) {
    if (context.path === '/api/posts/draft') return text;
    return context.parseDefault();
  },
});
```

이 adapter를 기존 `FluoFactory.create()`에 전달하고 일반 App/Pages facade를
유지하세요. Path는 Fluo route matching 이전의 원래 URL pathname이며 이 단계에는
matched params나 route metadata가 없습니다. Multipart는 기존 parser/limit을 유지하고
callback을 호출하지 않습니다. 기본값, 빈 body/부재, raw byte, 오류, abort 협력은
[HTTP 계약과 capability matrix](../http/README.ko.md#bounded-body-parser-policy)가 소유합니다.

**인증 경계:** bounded read와 사용자 callback은 Fluo middleware, guard, filter보다
먼저입니다. 잘못된 JSON의 400보다 401을 우선하려면 text를 받고 middleware/guard에서
명시적으로 인증한 다음 handler(또는 이후 application 단계)에서 JSON을 파싱하고
syntax error를 `BadRequestException`으로 변환하세요. 크기 초과 입력은 여전히 인증
전에 413입니다. Text mode는 인증하거나 pipeline 순서를 바꾸거나 잘못된 JSON을 null로
만들지 않습니다.

**Migration:** Content-Type을 `text/plain`으로 바꾸고 대체 Request를 만드는 wrapper를
제거하세요. 원래 header를 유지하고 원래 Request를 표준 facade에 전달합니다.
Adapter는 이미 clone 없이 원본 body를 소비합니다. 제거한 wrapper의 proxied
Request.clone 실패는 Next adapter 결함이 아닙니다. `rawBody: true`만으로 JSON 파싱을
우회할 수도 없습니다. Pages Router는 Fluo가 raw stream을 소유하도록 Next
`api: { bodyParser: false }` export를 유지합니다. Upstream에서 파싱한 host body로 원래
byte를 복구할 수는 없습니다.

근거: `src/body-parser.test.ts`, `src/head-routing-public-types.test.ts`의 cold 공개
declaration 테스트, `e2e/fixture/backend.ts`와 `e2e/next.test.mjs`. Production fixture는
App/Pages route에서 request/header 재작성 없이 이 공개 callback을 사용하며 default
위임, UTF-8 limit, raw byte, 빈/잘못된/비-JSON 입력, 인증 우선순위를 검증합니다.
