# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 주요 클래스
- `JwtModule`: DI 등록을 위한 기본 진입점입니다.
- `DefaultJwtSigner`와 `DefaultJwtVerifier`: 프레임워크 integration과 별도 provider 조립을 위한 저수준 provider입니다.
- `JwtService`: 애플리케이션의 토큰 발행과 검증에 사용하는 canonical 서비스입니다.
- `JwksClient`: 제한된 요청 시간 안에서 원격 JWKS 키를 가져오고 캐싱합니다.
- `RefreshTokenService`: `refreshToken` 옵션이 구성된 경우 refresh token을 발행, 회전, 폐기합니다. `revokePresentedRefreshToken(...)`은 compact refresh token을 검증한 뒤 record를 revoke하며, `revokeRefreshToken(tokenId)`는 신뢰된 ID를 받는 대안입니다.

### 타입
- `JwtPrincipal`: 정규화된 사용자 식별 객체 (`subject`, `roles`, `scopes`, `claims`).
- `JwtVerifierOptions`: 알고리즘, 키, 검증 정책 설정을 위한 타입입니다.
- `SignOptions`, `VerifyOptions`: 호출 단위 서명 및 검증 재정의 타입입니다.
- `JwtClaims`, `JwtSigner`, `JwtVerifier`, `JwtKeyEntry`, `JwtAlgorithm`: 공개 서명 및 검증 계약입니다.
- `RefreshTokenOptions`, `RefreshTokenStore`, `RefreshTokenRecord`, `RefreshTokenConsumeInput`, `RefreshTokenRotateInput`, `RefreshTokenConsumeResult`: refresh-token 저장, rotation, family-scoped revocation, replay detection 계약입니다. `RefreshTokenStore.revokeByFamily(...)`는 subject-revocation store와의 호환성을 위해 optional입니다.
- `JwtPlatformStatusSnapshot`, `JwtStatusAdapterInput`: platform diagnostic helper와 함께 export되는 status snapshot 및 adapter input 타입입니다.

### 에러와 diagnostics
- `JwtVerificationError`, `JwtInvalidTokenError`, `JwtExpiredTokenError`, `JwtConfigurationError`: 타입이 지정된 JWT 실패입니다.
- `createJwtPlatformStatusSnapshot(...)`, `createJwtPlatformDiagnosticIssues(...)`: status 및 diagnostic helper입니다.
- `JWT_OPTIONS`, `HMAC_HASH`, `ASYMMETRIC_HASH`: 모듈과 검증 레이어에서 사용하는 export token/constant입니다. `HMAC_HASH`와 `ASYMMETRIC_HASH`는 readonly lookup 값이므로 변경하지 마세요.

### 마이그레이션
- `createJwtCoreProviders(...)`, `normalizeRefreshTokenOptions(...)`는 더 이상 export되지 않습니다. `JwtModule.forRoot(...)` 또는 `JwtModule.forRootAsync(...)`로 등록하고 `refreshToken` 구성 후에만 `RefreshTokenService`를 resolve하세요.
- `DefaultJwtVerifier.verifyAccessTokenWithOverrides(token, policy)`는 `DefaultJwtVerifier.verifyAccessToken(token, policy)`로 대체됩니다.
