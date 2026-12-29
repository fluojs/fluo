# 리프레시 토큰 수명 주기

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./refresh.md)

패키지는 안전한 토큰 rotation과 revocation을 위해 built-in `RefreshTokenStrategy`, `RefreshTokenModule`, `RefreshTokenService` contract를 제공합니다.

```typescript
import { Module } from '@fluojs/core';
import { Controller, Post, type RequestContext } from '@fluojs/http';
import { JwtModule } from '@fluojs/jwt';
import {
  PassportModule,
  REFRESH_TOKEN_STRATEGY_NAME,
  RefreshTokenModule,
  RefreshTokenStrategy,
  UseAuth,
} from '@fluojs/passport';

@Controller('/auth')
export class AuthController {
  @Post('/refresh')
  @UseAuth('refresh-token')
  async refresh(input: never, ctx: RequestContext) {
    return ctx.principal; // 새 토큰 쌍이 포함된 principal 반환
  }
}

@Module({
  controllers: [AuthController],
  imports: [
    JwtModule.forRoot({
      algorithms: ['HS256'],
      global: true,
      refreshToken: {
        expiresInSeconds: 604800,
        rotation: true,
        secret: 'your-refresh-token-secret',
        store: 'memory', // production에서는 application-owned atomic durable store를 사용합니다.
      },
      secret: 'your-access-token-secret',
    }),
    RefreshTokenModule.forRoot(),
    PassportModule.forRoot(
      { defaultStrategy: REFRESH_TOKEN_STRATEGY_NAME },
      [{ name: REFRESH_TOKEN_STRATEGY_NAME, token: RefreshTokenStrategy }],
    ),
  ],
})
export class AuthModule {}
```

`JwtModule.forRoot(...)`, `RefreshTokenModule.forRoot()`, `PassportModule.forRoot(...)`를 함께 import 하세요. `JwtModule`이 refresh-token crypto, expiry, rotation, store 설정을 단독으로 소유합니다. `global: true` option은 export된 `RefreshTokenService`를 sibling `RefreshTokenModule`에서 보이게 하고, 기본 등록은 별도의 service나 store를 만들지 않고 그 service를 alias합니다. 명시적인 `'memory'` store는 개발용 opt-in이며 production에서는 application-owned atomic `RefreshTokenStore`를 제공해야 합니다. `RefreshTokenStrategy`가 기본 endpoint recipe이고 `PassportModule`은 `@UseAuth('refresh-token')` 이름을 등록합니다.

`RefreshTokenStrategy`는 `body.refreshToken`을 `Authorization: Bearer <token>`보다 먼저 추출하며, 존재하지만 malformed인 body 값은 header로 fallback하지 않고 실패합니다. 누락된 credential은 `AuthenticationRequiredError`, malformed credential 및 JWT reuse/invalidity는 `AuthenticationFailedError`, 만료된 JWT refresh token은 `AuthenticationExpiredError`가 됩니다.

교환에 성공하면 `ctx.principal`은 `RefreshTokenPrincipal` shape으로 resolve됩니다. Rotation된 token 쌍은 `claims.accessToken`과 `claims.refreshToken`에 중첩되고, 검증된 `subject`는 최상위에 위치합니다. 별도로 export되는 `RefreshTokenAuthResult` 타입은 refresh endpoint가 client에 반환하는 application-facing 교환 payload를 설명합니다.

`RefreshTokenStrategy`는 `body.refreshToken`, `Authorization: Bearer ...`, `x-refresh-token`에서 token을 읽습니다. Malformed non-string token은 인증 실패로 처리됩니다. Rotation 후에는 `DefaultJwtVerifier`로 반환된 access token을 검증하고 정규화된 subject를 사용합니다. Custom `RefreshTokenServicePort`는 refresh state를 소유할 수 있지만 globally visible `JwtModule` 구성과 함께 등록되고 그 구성이 수락하는 access token을 반환해야 합니다. 이는 non-JWT 교환 경로가 아닙니다.

## Account linking과 status

Identity-link 결정을 모델링하려면 `createConservativeAccountLinkPolicy(...)`와 `resolveAccountLinking(...)`을 사용합니다. 기본 conservative policy는 모호하지 않은 단일 existing account link 또는 user-confirmed match만 연결하고, 여러 existing link는 conflict로 보고하며, 그 외에는 create/skip/reject/conflict를 결정적으로 처리합니다.

`createPassportPlatformStatusSnapshot(...)`와 `createPassportPlatformDiagnosticIssues(...)`는 등록된 strategy, default strategy 설정, preset, refresh-token store readiness에 대한 readiness/health diagnostic을 노출합니다.
