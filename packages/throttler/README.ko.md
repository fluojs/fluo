# @fluojs/throttler

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

메모리 내(In-memory) 및 Redis 저장소 어댑터를 지원하는 fluo 애플리케이션용 데코레이터 기반 속도 제한(Rate Limiting) 패키지입니다.

<a id="사용-시점"></a>

## 개요

- 로그인, 회원가입 등 민감한 엔드포인트에 대한 브루트 포스 공격을 방지하고 싶을 때 사용합니다.
- 단일 클라이언트의 과도한 요청으로부터 API 서버를 보호하고 싶을 때 적합합니다.
- 사용자 유형별로 사용량 할당량이나 계층화된 속도 제한을 구현할 때 사용합니다.
- 컨트롤러나 메서드에 데코레이터를 사용하여 간편하게 속도 제한을 적용하고 싶을 때 사용합니다.

## 설치

`@fluojs/throttler`의 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며, 공통 in-memory guard/store 경로를 위해 `engines.node`를 생략합니다. Redis mode는 선택한 client의 runtime 요구사항을 따릅니다. Process별 상태는 Worker isolate 사이에 공유되거나 영속화되지 않으며 metadata 생략도 이 제한을 바꾸지 않습니다.

```bash
npm install @fluojs/throttler
```

## 빠른 시작

기존 HTTP 앱에 넣는 controller/module fragment입니다. [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator·entrypoint 설정을 유지하세요. 아래 module은 선언된 `AuthController`를 `controllers`에 등록합니다.

`ThrottlerModule`을 등록하고, `@UseGuards(...)`로 `ThrottlerGuard`를 연결한 뒤, 라우트별 제한이 필요한 컨트롤러나 메서드에 `Throttle` 데코레이터를 적용합니다.

```typescript
import { Module } from '@fluojs/core';
import { ThrottlerGuard, ThrottlerModule, Throttle, SkipThrottle } from '@fluojs/throttler';
import { Controller, Post, UseGuards } from '@fluojs/http';

@Controller('/auth')
@UseGuards(ThrottlerGuard)
class AuthController {
  @Post('/login')
  @Throttle({ ttl: 60, limit: 5 }) // 오버라이드: 분당 5회 요청
  login() {
    return { success: true };
  }

  @Post('/public-info')
  @SkipThrottle() // 속도 제한 제외
  getInfo() {
    return { info: '...' };
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      ttl: 60,   // 60초
      limit: 10, // 10회 요청
    }),
  ],
  controllers: [AuthController],
})
class AppModule {}
```

## 핵심 API

`ThrottlerModule.forRoot` · `ThrottlerGuard` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본 식별 기준은 소켓의 `remoteAddress`입니다. 신뢰하는 프록시에만 `trustProxy`를 설정하세요.

## 호환되는 서비스 사본

`ThrottlerGuard`는 호환 사본 class injection을 지원하며 throttler option은 격리된 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="redis-저장소-사용"></a>[Redis 저장소 사용](./docs/guides/redis.ko.md)
- <a id="커스텀-키-생성"></a>[커스텀 키 생성](./docs/guides/keys.ko.md)
- <a id="nestjs-마이그레이션-경계"></a>[NestJS 마이그레이션 경계](./docs/guides/nestjs-migration.ko.md)
- <a id="공개-api-개요"></a><a id="모듈"></a><a id="데코레이터"></a><a id="가드"></a><a id="저장소store"></a><a id="status와-diagnostics"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/http`: HTTP 컨텍스트 및 예외 처리를 위해 필요합니다.
- `@fluojs/redis`: `RedisThrottlerStore`를 위한 공식 Redis client 통합입니다. `ioredis`와 호환되는 구조적 client도 지원합니다.

<a id="예제-소스"></a>

## 예제

- `packages/throttler/src/module.test.ts`: 모듈 설정, 데코레이터 오버라이드, `Test.createApp(...)` 기반 HTTP guard 통합 테스트.
- `packages/throttler/src/guard.ts`: 요청 제한 및 헤더 관리 코어 로직.
- `packages/throttler/src/redis-store.test.ts`: Redis store 계약과 server-time 동작.
- `packages/throttler/src/status.test.ts`: status 및 diagnostic helper 동작.
