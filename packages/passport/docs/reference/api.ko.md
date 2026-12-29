# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 데코레이터
- `@UseAuth(strategyName)`: `AuthGuard`를 부착하고 사용할 전략을 설정합니다.
- `@UseOptionalAuth(strategyName)`: `AuthGuard`를 부착하지만 전략이 자격 증명 누락을 보고하면 스코프가 없는 라우트는 계속 진행할 수 있게 합니다.
- `@RequireScopes(...scopes)`: 특정 권한(스코프) 요구 사항을 강제합니다.

### 모듈 및 가드 진입점
- `PassportModule`: passport 전략 wiring을 위한 모듈 진입점입니다.
- `AuthGuard`: 전략 체인을 실행하고 required scope를 강제하는 HTTP 가드입니다.
- `PassportModuleOptions`, `AuthStrategyRegistration`, `AuthStrategyRegistry`, `AuthGuardContract`: Strategy registry 및 guard wiring 계약입니다.

### 전략 계약 및 에러
- `AuthStrategy`: 커스텀 인증 로직 구현을 위한 계약입니다.
- `AuthRequirement`: 선택된 strategy, optional-auth mode, required scope를 담는 route-level metadata입니다.
- `AuthStrategyResult`, `AuthOptionalResult`, `AuthHandledResult`: Principal, 의도적으로 누락된 credential, 이미 처리된 response를 표현하는 strategy return variant입니다.
- `AuthStrategyResolutionError`, `AuthenticationRequiredError`, `AuthenticationFailedError`, `AuthenticationExpiredError`: Registry miss, 누락된 credential, 잘못된 credential, 만료된 credential에 대해 guard와 strategy adapter가 사용하는 공개 error입니다. `isPassportError(...)`는 호환되는 중복 사본의 버전이 있는 소유자 규약을 검증하며, guard는 code 문자열만 닮은 일반 객체를 허용하지 않고 같은 HTTP 401 분류를 유지합니다.

### Metadata 및 scope helper
- `defineAuthRequirement(...)`, `getOwnAuthRequirement(...)`, `getAuthRequirement(...)`: Custom decorator나 tooling을 `AuthGuard`와 통합할 때 auth requirement metadata를 읽고 쓰는 공개 helper입니다.
- Scope requirement는 일반적으로 `@RequireScopes(...)`로 작성합니다. 더 낮은 수준의 scope normalization helper는 internal로 남아 있으며 package root export의 일부가 아닙니다.

### Bearer JWT preset
- `BearerJwtStrategy`, `BEARER_JWT_STRATEGY_NAME`: 내장 bearer credential strategy와 안정적인 등록 이름(`'jwt'`)입니다.
- Bearer helper: `createBearerJwtStrategyRegistration`.

### Cookie auth preset
- `CookieAuthModule`: 내장 cookie-auth preset의 모듈 진입점입니다.
- `CookieAuthStrategy`, `COOKIE_AUTH_STRATEGY_NAME`, `COOKIE_AUTH_OPTIONS`, `DEFAULT_COOKIE_AUTH_OPTIONS`, `DEFAULT_COOKIE_OPTIONS`: Cookie strategy wiring token, preset 기본값, response-cookie 기본값입니다.
- `CookieAuthOptions`, `CookieManagerConfig`, `CookieOptions`, `SetCookieOptions`: Cookie strategy 및 response cookie 설정 타입입니다. `CookieManagerConfig.cookieOptions`는 `SetCookieOptions`를 받으며, token별 TTL field는 기본 cookie `Max-Age`가 됩니다.
- `CookieManager`: HttpOnly access/refresh token cookie를 설정하고 제거하면서 class token을 보존하는 유틸리티입니다. 별도 인스턴스에는 `CookieManager.create(config)`를 사용하세요.
- `normalizeCookieAuthOptions`: 저수준 cookie option 정규화 helper입니다.

### Refresh token preset
- `RefreshTokenModule`: 내장 refresh-token preset의 모듈 진입점입니다.
- `RefreshTokenStrategy`, `REFRESH_TOKEN_STRATEGY_NAME`, `REFRESH_TOKEN_SERVICE`: Refresh-token strategy 및 service alias wiring입니다.
- `RefreshTokenServicePort`, `RefreshTokenInput`, `RefreshTokenAuthResult`, `RefreshTokenPrincipal`: Custom refresh-service port, exchange payload shape, 그리고 교환 성공 후 `ctx.principal`에 resolve되는 principal shape입니다. Custom service도 globally visible `JwtModule` verifier가 필요하고 이 verifier가 수락하는 access token을 반환해야 합니다. JWT가 소유하는 concrete `RefreshTokenService`는 `@fluojs/jwt`에서 import합니다.
- Refresh helper: `createRefreshTokenStrategyRegistration`.

### Refresh 소유권 마이그레이션

모든 refresh `secret`, `expiresInSeconds`, `rotation`, `store` 값을 `JwtModule.forRoot({ global: true, refreshToken: ... })`로 옮긴 다음 `RefreshTokenModule.forRoot(JwtRefreshTokenAdapter)`를 `RefreshTokenModule.forRoot()`로 교체하세요. `JwtRefreshTokenAdapter`, `REFRESH_TOKEN_MODULE_OPTIONS`, `RefreshTokenModuleOptions` import는 제거합니다. 이전 Passport structural `RefreshTokenService` type을 사용한 consumer는 canonical 경로에서는 `@fluojs/jwt`의 `RefreshTokenService`를 사용해야 합니다. Custom `RefreshTokenServicePort`는 globally visible `JwtModule` verifier 및 그 verifier가 수락하는 JWT access token과 함께만 지원됩니다.

### Passport.js bridge
- `createPassportJsStrategyBridge(...)`: Passport.js strategy를 fluo `AuthStrategy`로 변환하고 `PassportModule.forRoot(...)`용 provider와 대응하는 strategy registration을 반환하는 compatibility helper입니다.
- `PassportJsAuthStrategy`, `PassportJsStrategyLike`, `PassportJsPrincipalMapperInput`, `PassportJsPrincipalMapper`, `PassportJsAuthStrategyOptions`, `PassportJsStrategyBridge`: Bridge strategy, mapper, 설정, provider bundle 계약입니다.

### Account linking
- `ACCOUNT_LINKING_POLICY`: Account-linking policy implementation을 등록하기 위한 DI token입니다.
- `createConservativeAccountLinkPolicy(...)`, `resolveAccountLinking(...)`: Identity-link 결정을 위한 conservative default policy와 resolver입니다.
- `AccountIdentity`, `AccountLinkCandidate`, `AccountLinkAttempt`, `AccountLinkContext`, `AccountLinkPolicy`, `AccountLinkPolicyDecision`, `AccountLinkingOptions`, `AccountLinkingResolution`: Account-linking input, policy, result 계약입니다.
- `AccountLinkConflictError`, `AccountLinkRejectedError`: 모호하거나 거부된 account-linking attempt에서 발생하는 error입니다.

### Status 및 diagnostics
- `createPassportPlatformStatusSnapshot(...)`: Strategy registry, preset readiness, ownership, telemetry label을 위한 runtime platform snapshot을 생성합니다.
- `createPassportPlatformDiagnosticIssues(...)`: Empty registry, 누락된 default strategy, cookie preset readiness, refresh-token backing store readiness 문제에 대한 diagnostic issue를 생성합니다.
- `PassportPlatformStatusSnapshot`, `PassportStatusAdapterInput`: Status helper input/output 계약입니다.

`UseOptionalAuth`는 scope가 필요 없는 route에서만 credential 누락을 우회합니다. Scoped route에는 여전히 principal이 필요합니다. `handled: true`를 포함한 `AuthHandledResult`는 strategy가 response를 commit한 뒤에만 terminal이며, `principal`을 함께 포함한 결과도 여기에 포함됩니다. Passport.js bridge의 `redirect()`는 response를 commit하고 protected handler를 건너뛰며, `pass()`와 Passport action 없이 완료된 strategy는 인증 실패입니다. Refresh-token backing store status 및 diagnostic surface는 readiness, health, details, diagnostic cause를 노출하기 전에 secret처럼 보이는 reason 문자열을 redact합니다.
