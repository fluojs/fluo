# CORS 설정

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./configuration.md)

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

## 글로벌 접두사 (Global Prefix)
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

## 로깅 (Logging)
Fastify의 native logger는 비활성화됩니다. Factory의 기본 logger는 portable logger입니다. Node console 출력이 필요하면 `logger: createConsoleApplicationLogger()`를 전달하고, host나 테스트에서 diagnostics를 캡처하려면 사용자 `ApplicationLogger`를 전달하세요.

## 미들웨어 (Middleware)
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
