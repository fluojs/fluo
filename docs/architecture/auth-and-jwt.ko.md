# Auth & JWT Contract

일반 identity·인증 결과·account-linking 정책은 `@fluojs/auth`, HTTP guard·strategy·credential·refresh integration은 `@fluojs/auth-http`, crypto와 rotation/replay는 `@fluojs/jwt`, Passport.js bridge는 `@fluojs/passport`가 소유합니다. 기존 Passport 예제와 import는 compatibility 경로이며 canonical HTTP 등록은 auth-http의 `AuthModule.forRoot(...)`입니다.

<p><a href="./auth-and-jwt.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 문서는 `@fluojs/jwt`, `@fluojs/passport`, `@fluojs/http` 전반에서 현재 적용되는 JWT 서명, 검증, principal 정규화 계약을 정의합니다.

## JWT Signing Rules

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Module entrypoints | 애플리케이션 모듈은 `JwtModule.forRoot(...)` 또는 `JwtModule.forRootAsync(...)`를 통해 JWT 서비스를 등록해야 합니다. | `packages/jwt/src/module.ts` |
| Exported services | `JwtModule`은 `DefaultJwtSigner`, `DefaultJwtVerifier`, `JwtService`를 등록합니다. 동기/비동기 등록은 모두 `RefreshTokenService`를 포함한 동일한 provider surface를 export하며, `RefreshTokenService`를 resolve하려면 여전히 `refreshToken` 옵션이 구성되어 있어야 합니다. | `packages/jwt/src/module.ts` |
| Refresh ownership | 하나의 구성된 `JwtModule`이 하나의 `RefreshTokenService`, refresh crypto 설정, 구성된 store를 소유합니다. `RefreshTokenModule.forRoot()`는 Passport HTTP 교환에 이 service를 alias하며, 두 번째 service·store·refresh 설정을 만들면 안 됩니다. | `packages/jwt/src/module.ts`, `packages/passport/src/refresh/refresh-token.ts` |
| Refresh HTTP exchange | `RefreshTokenStrategy`가 기본 endpoint recipe입니다. `body.refreshToken`을 `Authorization: Bearer <token>`보다 우선하며 body 값이 malformed이면 fallback하지 않습니다. Custom `RefreshTokenServicePort`도 strategy가 subject를 설정하기 전에 globally visible `JwtModule` verifier가 필요하고 그 verifier가 수락하는 access token을 반환해야 합니다. 누락된 credential은 `AuthenticationRequiredError`, malformed/reused/invalid token은 `AuthenticationFailedError`, 만료된 token은 `AuthenticationExpiredError`로 변환합니다. | `packages/passport/src/refresh/refresh-token.ts` |
| Allowed signing algorithms | 액세스 토큰 서명은 signer가 지원하는 첫 번째 구성 알고리즘을 사용합니다. 지원 값은 `HS256`, `HS384`, `HS512`, `RS256`, `RS384`, `RS512`, `ES256`, `ES384`, `ES512`입니다. | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/types.ts` |
| Key material | HMAC 서명에는 `secret` 또는 `keys[]`의 HMAC 항목이 필요합니다. 비대칭 서명에는 `privateKey` 또는 `keys[]`의 private-key 항목이 필요합니다. 서명 재료가 없으면 구성 오류입니다. | `packages/jwt/src/signing/signer.ts` |
| Default lifetime | `DefaultJwtSigner`는 `exp`를 서명 시각에 `accessTokenTtlSeconds`를 더한 값으로 설정합니다. `accessTokenTtlSeconds`가 없으면 기본 액세스 토큰 수명은 `3600`초입니다. | `packages/jwt/src/signing/signer.ts` |
| Default claims | `DefaultJwtSigner`는 호출자가 제공하지 않은 `aud`, `iss`, `exp`를 모듈 옵션으로 채웁니다. `iat`는 현재 서명 시각으로 채웁니다. | `packages/jwt/src/signing/signer.ts` |
| Per-call overrides | `JwtService.sign(payload, options)`는 `aud`, `iss`, `sub`, `nbf`, `exp`를 호출 단위로 재정의할 수 있습니다. `expiresIn` 옵션은 기존 `payload.exp`보다 우선합니다. | `packages/jwt/src/service.ts`, `packages/jwt/src/service.test.ts` |
| Refresh-token algorithm set | 리프레시 토큰 서명은 HMAC 알고리즘으로 제한됩니다. 구성된 알고리즘 목록에 HMAC이 없으면 리프레시 토큰 서명이 실패합니다. | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts` |
| Refresh-token shape | `RefreshTokenService`는 `type: 'refresh'`, `jti`, `family`, `sub`, `iat`, `exp`를 포함한 리프레시 토큰을 발급하고, 이에 대응하는 저장소 레코드를 저장합니다. | `packages/jwt/src/refresh/refresh-token.ts` |
| Rotation prerequisite | `refreshToken.rotation`이 활성화되면 구성된 리프레시 토큰 저장소는 원자적 `rotate(...)` 또는 원자적 `consume(...)`를 구현해야 합니다. `rotate(...)`는 현재 토큰 소비와 대체 토큰 저장을 저장소 소유의 단일 작업으로 처리하므로 durable replacement 경로입니다. `consume(...)`만 있으면 service가 consume 이후 대체 토큰을 별도로 저장합니다. 원자적 지원이 없으면 구성 오류입니다. | `packages/jwt/src/refresh/refresh-token.ts` |
| Rotation failure handling | 이미 소비된 refresh token의 재사용은 optional `revokeByFamily(family)`를 호출하고 `JwtInvalidTokenError`를 발생시킵니다. 이 capability가 없는 store는 보수적인 `revokeBySubject(subject)` fallback으로 호환성을 유지하며, 이 경우 subject의 독립적인 family도 함께 revoke됩니다. 대체 토큰 서명은 현재 토큰 소비 전에 완료되고, `rotate(...)` store는 consume과 replacement 저장을 원자적으로 수행합니다. | `packages/jwt/src/refresh/refresh-token.ts`, `packages/jwt/src/refresh/refresh-token.test.ts` |

## Verification Constraints

| Constraint | Current contract | Source anchor |
| --- | --- | --- |
| Token shape | JWT 검증은 정확히 세 개의 compact-token 세그먼트를 요구합니다. 형식이 잘못된 토큰은 `JwtInvalidTokenError`로 실패합니다. | `packages/jwt/src/signing/verifier.ts` |
| Algorithm allowlist | verifier는 `alg`가 구성된 `algorithms` 허용 목록에 없는 토큰을 거부해야 합니다. | `packages/jwt/src/signing/verifier.ts` |
| Signature resolution | HMAC 검증은 `secretOrKeyProvider`, `keys[]`, 또는 `secret`를 사용합니다. 비대칭 검증은 `secretOrKeyProvider`, JWKS, `keys[]`, 또는 `publicKey`를 사용합니다. 검증 재료가 없으면 구성 오류입니다. | `packages/jwt/src/signing/verifier.ts` |
| `kid` requirements | 다중 키 HMAC 검증, 다중 키 공개키 검증, JWKS 검증은 모두 인식 가능한 `kid`를 요구합니다. 누락되었거나 알 수 없는 `kid`는 검증 실패입니다. | `packages/jwt/src/signing/verifier.ts` |
| Expiration | `requireExp`의 기본값은 활성화입니다. verifier가 명시적으로 `requireExp: false`를 설정하지 않으면 `exp`가 없는 토큰은 실패합니다. 만료된 토큰은 `JwtExpiredTokenError`를 발생시킵니다. | `packages/jwt/src/signing/verifier.ts` |
| Activation time | `nbf`가 미래인 토큰은 clock skew 보정 후 `JWT is not active yet.`로 실패합니다. | `packages/jwt/src/signing/verifier.ts` |
| Issuer and audience | `issuer` 또는 `audience`가 구성된 경우 verifier는 `iss` 또는 `aud`가 일치하지 않는 토큰을 거부해야 합니다. `DefaultJwtVerifier.verifyAccessToken(token, policy?)`는 호출 단위로 알고리즘/클레임 정책 필드(`algorithms`, `issuer`, `audience`, `clockSkewSeconds`, `maxAge`, `requireExp`)만 재정의할 수 있으며, 공유 JWKS 상태나 key-resolution 상태를 다시 만들지는 않습니다. | `packages/jwt/src/signing/verifier.ts` |
| Maximum age | `maxAge`가 구성된 경우 토큰에는 유한한 `iat` 클레임이 있어야 합니다. 미래 `iat` 또는 `maxAge + clockSkewSeconds`를 초과한 토큰은 검증 실패입니다. | `packages/jwt/src/signing/verifier.ts` |
| JWKS cache lifecycle | `JwtModule`이 관리하는 `DefaultJwtVerifier` 인스턴스는 module shutdown 중 verifier 소유 JWKS client를 dispose합니다. 수동으로 생성한 `DefaultJwtVerifier` 또는 `JwksClient` 인스턴스는 caller 소유이므로 수동 shutdown이나 identity-provider 재설정 시 `dispose()`를 호출해야 합니다. | `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/module.test.ts` |
| Refresh-token verification | 리프레시 토큰 검증은 액세스 토큰 verifier에서 파생되지만, HMAC 전용 알고리즘, `requireExp: true`, 리프레시 secret, 선택적 `verifyMaxAgeSeconds`를 강제합니다. | `packages/jwt/src/signing/verifier.ts` |
| Route enforcement | `AuthGuard`는 활성 전략을 해석하고, 해석된 principal을 `requestContext.principal`에 기록하며, 인증 실패를 `401 Unauthorized`로, 필수 scope 누락을 `403 Forbidden`으로 변환합니다. | `packages/passport/src/guard.ts` |
| Scope matching | 라우트 scope 검사는 선언된 모든 scope가 `principal.scopes`에 존재해야 통과합니다. | `packages/passport/src/guard.ts` |
| Bearer credential extraction | `BearerJwtStrategy`는 `Authorization` header를 읽어 `Bearer <token>` credential을 검증하며, header가 array-valued이면 첫 번째 entry만 읽습니다. Credential은 RFC 6750 `b64token`을 따라 ASCII 문자, 숫자, `-`, `.`, `_`, `~`, `+`, `/`가 하나 이상 있고 뒤에만 optional `=` padding이 올 수 있습니다. `?`, 내부 `=`, Unicode, whitespace, control character는 검증 전에 거부합니다. 없거나 빈 header는 `AuthenticationRequiredError`, 잘못된 scheme이거나 malformed인 header는 `AuthenticationFailedError`를 발생시킵니다. Scheme 비교는 대소문자를 구분하지 않고 ASCII space를 하나 이상 요구합니다. | `packages/passport/src/bearer/bearer-jwt.ts` |
| Bearer preset error causality | 누락되거나 malformed인 credential은 `WWW-Authenticate: Bearer`를 직렬화합니다. 만료된 bearer credential은 `AuthenticationExpiredError`, `JwtInvalidTokenError` credential은 `AuthenticationFailedError`를 발생시킵니다. 둘 다 원본 JWT verifier error를 `cause`로 보존하고 `WWW-Authenticate: Bearer error="invalid_token"`을 직렬화합니다. `JwtConfigurationError`와 verifier-provider infrastructure failure는 `401 Unauthorized`로 바꾸지 않고 변경 없이 전파하며, preset은 정규화된 `JwtPrincipal`을 변경 없이 반환합니다. | `packages/passport/src/bearer/bearer-jwt.ts` |
| Bearer preset registration | `BEARER_JWT_STRATEGY_NAME`은 안정적인 전략 이름 `'jwt'`이고, `createBearerJwtStrategyRegistration()`은 `PassportModule.forRoot(...)`용 registry entry를 반환하며, `BearerJwtStrategy`는 애플리케이션 provider로 등록됩니다. 결합된 JWT/Passport module facade는 도입되지 않습니다. | `packages/passport/src/bearer/bearer-jwt.ts` |

## Principal Model

`@fluojs/jwt`는 검증된 클레임을 아래의 `JwtPrincipal` 형태로 정규화합니다.

| Field | Type | Rule | Source anchor |
| --- | --- | --- | --- |
| `subject` | `string` | 필수입니다. `sub`가 없거나 비어 있으면 검증이 실패합니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `issuer` | `string \| undefined` | 검증 후 `iss`에서 복사됩니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `audience` | `string \| string[] \| undefined` | 검증 후 `aud`에서 복사됩니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `roles` | `string[] \| undefined` | 문자열 배열 `roles` 클레임에서만 파생됩니다. 문자열이 아닌 항목은 제거됩니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `scopes` | `string[] \| undefined` | `scopes[]` 또는 공백으로 구분된 `scope` 클레임에서 파생됩니다. 빈 항목은 정규화 과정에서 제거됩니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/passport/src/scope.ts` |
| `claims` | `Record<string, unknown>` | 검증된 전체 클레임 bag이 후속 읽기를 위해 유지됩니다. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |

Principal 처리 제약:

- 애플리케이션 코드는 `requestContext.principal`을 활성 인증 전략이 채우는 런타임 소유 신원 경계로 취급해야 합니다.
- 애플리케이션 코드는 주입된 `JwtService.sign(...)`, `JwtService.verify(...)`를 사용해야 하며, 검증은 원래 claims를 `principal.claims`에서 제공하는 정규화 `JwtPrincipal`을 반환합니다. `DefaultJwtSigner`, `DefaultJwtVerifier`는 strategy와 refresh-token assembly용 integration provider로 남습니다.
- 전략 구현은 `@fluojs/http`가 허용하는 임의의 `Principal` 형태를 반환할 수 있지만, JWT 기반 전략은 `DefaultJwtVerifier`가 생성한 정규화 `JwtPrincipal`을 반환하는 편이 맞습니다.
- Scope가 필요한 라우트는 컨트롤러에서 원시 JWT 클레임을 직접 읽기보다 `@RequireScopes(...)`로 scope를 선언해야 합니다.

## Node Crypto Runtime Boundary

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Import-time safety | 루트 `@fluojs/jwt` import surface는 `node:crypto` 값을 정적으로 import하지 않습니다. `node:crypto` primitive는 서명, 검증, JWKS key parsing, refresh-token id 생성이 실제로 실행될 때만 lazy load됩니다. | `packages/jwt/src/runtime-boundary.test.ts`, `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/signing/jwks.ts`, `packages/jwt/src/refresh/refresh-token.ts` |
| Runtime requirement | Lazy loading은 import-time 속성일 뿐입니다. 서명이나 검증을 runtime 간 이식 가능하게 만들지는 **않습니다**. 서명, 검증, JWKS key parsing, refresh-token id 생성 경로가 실행되면 해당 경로는 Node.js 호환 `node:crypto` 구현(`createHmac`, `createSign`, `createVerify`, `createPublicKey`, `timingSafeEqual`, `randomUUID`)을 필요로 합니다. | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/signing/jwks.ts`, `packages/jwt/src/refresh/refresh-token.ts` |
| Supported runtimes | Bun은 Node 호환성 레이어로 `node:crypto` 요구사항을 만족합니다. Deno와 Cloudflare Workers는 이러한 연산에 호환되는 `node:crypto` surface를 제공하지 않으므로 지원되는 JWT 서명/검증 runtime이 아닙니다. | [설정 가드레일](../../packages/jwt/docs/reference/options.ko.md), `packages/jwt/README.md` |

## `decode()` Trust Boundary

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| No verification | `JwtService.decode(token)`는 서명, `alg`, `exp`, `nbf`, `iss`, `aud` 또는 기타 클레임을 검증하지 않고 JWT payload segment를 읽습니다. | `packages/jwt/src/service.ts` |
| Unverified input | 반환된 객체는 검증되지 않은 입력(unverified input)입니다. `decode()` 출력에서 읽은 모든 클레임 값 — `sub`, `roles`, `scopes`, `iss`, `aud`, `exp` 포함 — 은 `verify()`가 성공하기 전까지 공격자가 제어한 값으로 취급해야 합니다. | `packages/jwt/src/service.ts` |
| Authorization prohibition | `decode()` 출력은 권한 결정(authorization decisions), 신원 확인(identity resolution), 또는 접근을 허가하는 모든 코드 경로에 사용해서는 안 됩니다. 정규화된 `JwtPrincipal`은 `JwtService.verify(token, policy?)`로 얻고, 호출 단위 `algorithms`, `audience`, `issuer`, `clockSkewSeconds`, `maxAge`, `requireExp`는 `policy`에 전달하세요. | `packages/jwt/src/service.ts`, `packages/jwt/src/signing/verifier.ts`, [설정 가드레일](../../packages/jwt/docs/reference/options.ko.md), `packages/jwt/README.md` |
| Permitted uses | `decode()`는 진단(diagnostics) 및 비권위적 검사(non-authoritative inspection)에만 사용됩니다. 예를 들어 로깅을 위해 토큰 메타데이터를 읽거나 `verify()` 호출 전에 검증 키를 선택할 때 사용할 수 있습니다. | `packages/jwt/src/service.ts` |
## Passport.js 전략 연결

전략, 세션, serializer의 소유권은 앱에 있습니다(application-owned). 전략 provider와 bridge를 명시적으로 등록하세요. `mapPrincipal`이 전략의 user를 검증한 뒤 `AuthGuard`가 결과를 `requestContext.principal`에 기록합니다.

```typescript
import { Module } from '@fluojs/core';
import type { Principal } from '@fluojs/http';
import { createPassportJsStrategyBridge, PassportModule } from '@fluojs/passport';
import { GoogleStrategy } from './google.strategy.js';

function mapGoogleUser(user: unknown): Principal {
  if (typeof user !== 'object' || user === null || !('id' in user)
    || typeof user.id !== 'string' || user.id.length === 0) {
    throw new TypeError('Google strategy returned a user without a string id.');
  }
  return { claims: { ...user }, subject: user.id };
}

const googleBridge = createPassportJsStrategyBridge('google', GoogleStrategy, {
  mapPrincipal: ({ user }) => mapGoogleUser(user),
});

@Module({
  imports: [
    PassportModule.forRoot(
      { defaultStrategy: 'google' },
      [googleBridge.strategy],
    ),
  ],
  providers: [GoogleStrategy, ...googleBridge.providers],
})
export class AuthModule {}
```

Scope를 요구하는 경로에서는 같은 메서드에 인증과 인가를 함께 선언합니다.

```typescript
import { Controller, Delete, type RequestContext } from '@fluojs/http';
import { RequireScopes, UseAuth } from '@fluojs/passport';

@Controller('/users')
export class UsersController {
  @Delete('/:id')
  @UseAuth('jwt')
  @RequireScopes('users:delete')
  deleteUser(_input: never, ctx: RequestContext) {
    return { deletedBy: ctx.principal?.subject };
  }
}
```
