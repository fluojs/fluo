# @fluojs/passport

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

일반 identity·인증 결과·account-linking 정책은 `@fluojs/auth`, HTTP guard·strategy·credential·refresh integration은 `@fluojs/auth-http`, crypto와 rotation/replay는 `@fluojs/jwt`, Passport.js bridge는 `@fluojs/passport`가 소유합니다. 기존 Passport 예제와 import는 compatibility 경로이며 canonical HTTP 등록은 auth-http의 `AuthModule.forRoot(...)`입니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo의 Passport.js strategy bridge이며 auth/auth-http로 이전한 일반 인증 실행 계층을 compatibility re-export합니다. 유지되는 `AuthGuard` alias는 같은 동작으로 `requestContext.principal`을 설정합니다.

<a id="사용-시점"></a>

## 개요

- 애플리케이션에 인증 및 권한 부여(RBAC/Scopes) 기능을 추가해야 할 때.
- 하나의 애플리케이션에서 여러 인증 방식(JWT, 쿠키, API 키 등)을 혼합하여 사용할 때.
- 기존 Passport.js 전략들을 fluo의 DI 및 비동기 환경에서 재사용하고 싶을 때.
- 리프레시 토큰 로테이션이나 계정 연결 정책을 구현할 때.

## 설치

```bash
npm install @fluojs/passport
```

## 빠른 시작

기존 HTTP 앱에 넣는 compatibility 등록/controller fragment입니다. 새 HTTP 인증 등록은 [`@fluojs/auth-http`](../auth-http/README.ko.md)를 사용하세요. 아래 경로를 유지하는 앱은 `@fluojs/jwt`도 설치하고 `ProfileController`를 앱 module의 `controllers`에 등록하며 실제 signing key를 제공해야 합니다.

### 1. 모듈 등록

내장 bearer JWT preset을 사용하고 `PassportModule.forRoot(...)`로 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import { JwtModule } from '@fluojs/jwt';
import {
  BEARER_JWT_STRATEGY_NAME,
  BearerJwtStrategy,
  createBearerJwtStrategyRegistration,
  PassportModule,
} from '@fluojs/passport';

@Module({
  imports: [
    JwtModule.forRoot({
      algorithms: ['HS256'],
      audience: 'my-app',
      issuer: 'my-api',
      secret: 'your-secure-secret',
    }),
    PassportModule.forRoot(
      { defaultStrategy: BEARER_JWT_STRATEGY_NAME },
      [createBearerJwtStrategyRegistration()],
    ),
  ],
  providers: [BearerJwtStrategy],
})
export class AuthModule {}
```

`BearerJwtStrategy`는 `Authorization: Bearer <token>` credential을 위한 first-party strategy preset입니다. JWT 기반 passport 전략에는 두 가지 module wiring이 모두 필요합니다. `JwtModule.forRoot(...)`는 `DefaultJwtVerifier`를 등록하고, `providers` 항목은 `BearerJwtStrategy`를 DI를 통해 해당 verifier에 연결하며, `PassportModule.forRoot(...)`는 `@UseAuth('jwt')`가 resolve할 named strategy를 등록합니다. `DefaultJwtVerifier.verifyAccessToken(...)` 결과를 변경 없이 반환하면 `AuthGuard`가 `requestContext.principal`에 기록하는 정규화 principal 계약(`subject`, `claims`, `issuer`, `audience`, `roles`, `scopes`)이 보존됩니다.

### 2. 라우트 보호

`@UseAuth()`로 인증을, `@RequireScopes()`로 인가를 강제합니다.

```typescript
import { Controller, Get, type RequestContext } from '@fluojs/http';
import { UseAuth, RequireScopes } from '@fluojs/passport';

@Controller('/profile')
export class ProfileController {
  @Get('/')
  @UseAuth('jwt')
  @RequireScopes('profile:read')
  async getProfile(input: never, ctx: RequestContext) {
    return { user: ctx.principal };
  }
}
```

## 핵심 API

`PassportModule` · `AuthGuard` · `BearerJwtStrategy` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

Bearer 프리셋은 전략을 프로바이더로 등록해야 합니다. 검증은 `JwtModule`이 담당합니다.

## 호환되는 서비스 사본

`AuthGuard`는 `UseAuth`/guard 경로를 포함해 호환되는 동일 realm 사본 사이의 일반 class injection을 지원하며 strategy registry는 격리된 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="일반적인-패턴"></a><a id="bearer-jwt-프리셋"></a>[Bearer JWT 프리셋](./docs/guides/bearer.ko.md)
- <a id="passportjs-브릿지-bridge"></a>[Passport.js 브릿지 (Bridge)](./docs/guides/bridge.ko.md)
- <a id="쿠키-인증-프리셋"></a>[쿠키 인증 프리셋](./docs/guides/cookies.ko.md)
- <a id="리프레시-토큰-수명-주기"></a><a id="account-linking과-status"></a>[리프레시 토큰 수명 주기](./docs/guides/refresh.ko.md)
- <a id="공개-api-개요"></a><a id="데코레이터"></a><a id="모듈-및-가드-진입점"></a><a id="전략-계약-및-에러"></a><a id="metadata-및-scope-helper"></a><a id="bearer-jwt-preset"></a><a id="cookie-auth-preset"></a><a id="refresh-token-preset"></a><a id="refresh-소유권-마이그레이션"></a><a id="passportjs-bridge"></a><a id="account-linking"></a><a id="status-및-diagnostics"></a>[공개 API](./docs/reference/api.ko.md)
- [Passport.js 브릿지](./docs/passport-js-bridge.ko.md)

## 관련 패키지

- `@fluojs/jwt`: JWT 기반 전략을 위한 하위 토큰 코어 패키지입니다.
- `@fluojs/http`: 라우팅 및 가드 인프라를 제공하는 기본 패키지입니다.

<a id="예제-소스"></a>

## 예제

- `packages/passport/src/guard.test.ts`: 가드 실행 및 권한 강제 패턴 예제.
- `packages/passport/src/adapters/passport-js.ts`: Passport.js 브릿지 구현체.
- `packages/passport/src/bearer/bearer-jwt.ts`: 내장 bearer JWT strategy preset.
