# @fluojs/platform-nextjs

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

기존 Fluo decorator, module, factory, dependency injection을 바꾸지 않고
Fluo backend를 Next.js App Router Route Handlers와 Pages Router API Routes에
연결합니다.

## 설치

Node.js `^24.11.0 || ^26.0.0`에서 Next.js **16.x**(peer `>=16.0.0 <17`)를 사용하세요.
Next.js Edge Runtime은 지원하지 않습니다.
[Node.js 지원 계약](../../docs/reference/node-support.ko.md)을 참조하세요.

현재 체크아웃에서 `@fluojs/platform-nextjs@2.0.0`을 패킹하면 `workspace:^`로
선언한 peer는 `@fluojs/runtime@^3.1.3`이 됩니다. 출시 예정인 어댑터 3.x에는
Runtime 4.x가 필요합니다. 아래 명령은 관련 패키지가 **함께 발행된 후**에 실행하세요.

새 백엔드를 만들거나 어댑터 3으로 업그레이드할 때는 어댑터와 Runtime, 직접
import하는 Fluo 패키지의 버전을 함께 맞추세요. 빠른 시작에는 다음 패키지가 필요합니다.

```bash
pnpm add \
  @fluojs/core@3 \
  @fluojs/http@4 \
  @fluojs/runtime@4 \
  @fluojs/platform-nextjs@3
```

앱이 이미 두 peer 조건(Next.js 16.x와 Runtime 4.x)을 충족하며 직접 사용하는
Fluo 패키지도 해당 릴리스와 호환된다면 어댑터만 추가하세요.

```bash
pnpm add @fluojs/platform-nextjs@3
```

별도의 Babel package, loader package, decorator options 작성은 필요하지
않습니다. Next 전용 decorator loader는 adapter에 포함됩니다.

<a id="공통-설정"></a>

## 빠른 시작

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

## 핵심 API

`NextHttpApplicationAdapter.create` · `createNextAppRouterHandler` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

Next.js 16과 Node.js `^24.11.0 || ^26.0.0`을 사용하세요. Edge는 지원하지 않습니다. 아래 App Router 또는 Pages Router 가이드로 백엔드 연결을 마무리하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="app-router"></a>[App Router 연결](./docs/guides/app-router.ko.md)
- <a id="pages-router"></a>[Pages Router 연결](./docs/guides/pages-router.ko.md)
- <a id="fluofactory-연결"></a>[FluoFactory 연결](./docs/guides/factory.ko.md)
- <a id="decorator-compiler-연결"></a>[Decorator compiler 연결](./docs/guides/decorators.ko.md)
- <a id="process-local-application-accessor"></a>[프로세스 내 애플리케이션 접근](./docs/guides/application-accessor.ko.md)
- <a id="api-migration"></a>[API 마이그레이션](./docs/guides/migration.ko.md)
- <a id="개발-검증"></a>[개발 검증](./docs/guides/verification.ko.md)
- <a id="head-routing"></a>[HEAD 요청 라우팅](./docs/reference/head.ko.md)
- <a id="options"></a>[설정 옵션](./docs/reference/options.ko.md)
- <a id="runtime-contract"></a>[런타임 계약](./docs/reference/runtime.ko.md)
- <a id="public-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="bounded-body-parsing"></a>[요청 본문 크기 제한](./docs/reference/body-parser.ko.md)
- <a id="pipeline-compatibility"></a>[요청 처리 단계별 호환성](./docs/concepts/pipeline.ko.md)
- <a id="lifecycle"></a>[생명주기](./docs/concepts/lifecycle.ko.md)
