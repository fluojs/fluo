# Passport refresh 교환 · 리프레시 토큰

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./refresh.md)

## Passport refresh 교환

HTTP endpoint에서 refresh token을 rotate할 때는 전체 refresh 계약을 `JwtModule.forRoot({ global: true, refreshToken: ... })` 한 곳에 구성하고, `@fluojs/passport`의 `RefreshTokenModule.forRoot()`를 등록하세요. Passport strategy는 정확히 그 `RefreshTokenService`를 alias하므로 Passport에 두 번째 secret이나 store를 구성하지 않습니다. `RefreshTokenStrategy`가 canonical endpoint recipe이고 bearer header보다 `body.refreshToken`을 우선합니다. migration 세부 사항과 `AuthenticationRequiredError` / `AuthenticationFailedError` / `AuthenticationExpiredError` 변환은 `@fluojs/passport` 문서를 참조하세요.

## 리프레시 토큰

`RefreshTokenService`는 전용 HMAC refresh-token 경로를 사용합니다. `refreshToken.secret`은 access-token 서명 키와 별도로 설정하세요. access-token `algorithms`가 비대칭 알고리즘만 허용할 때는 `refreshToken.algorithms`에 `['HS256']` 같은 명시적인 HMAC allowlist를 설정하세요. 그렇지 않으면 기존 구성과의 호환성을 위해 top-level HMAC algorithms에서 refresh policy를 파생합니다. 이 policy는 refresh-token 서명과 검증에만 적용되므로 access-token 검증 범위를 넓히지 않습니다.

```typescript
const options = {
  algorithms: ['RS256'],
  privateKey: '...private PEM...',
  publicKey: '...public PEM...',
  refreshToken: {
    algorithms: ['HS256'],
    secret: 'refresh-secret',
    expiresInSeconds: 300,
    rotation: false,
    store,
  },
};
```

Rotation은 `RefreshTokenStore.rotate(...)`를 사용해 현재 토큰을 소비 처리하고 대체 토큰을 같은 durable store 작업 안에서 저장할 수 있습니다. 따라서 성공한 rotation은 저장된 후속 토큰 없이 기존 토큰만 소비하지 않습니다. 기존 atomic `consume(...)` hook만 구현한 store도 계속 지원합니다. Consume이 성공하면 service가 `save(...)`로 대체 토큰을 저장하지만, 두 쓰기를 원자적으로 만드는 경로는 store 소유의 `rotate(...)`뿐입니다.

재사용을 감지하면 optional `revokeByFamily(family)` capability를 구현한 store는 침해된 token family만 revoke합니다. 기존 store는 source-compatible 상태를 유지합니다. `revokeByFamily(...)`가 없으면 `RefreshTokenService`는 보수적으로 `revokeBySubject(subject)`로 fallback하며, 이 경우 해당 subject의 독립적인 refresh-token family도 함께 revoke됩니다. 다른 family가 침해된 뒤에도 별도 device 또는 session family를 유지해야 하는 production store는 `revokeByFamily(...)`를 구현하세요.

단일 세션 로그아웃에서는 caller가 제시한 compact token을 `revokePresentedRefreshToken(...)`에 전달하세요.

```typescript
await refreshTokens.revokePresentedRefreshToken(refreshToken);
```

이 method는 일치하는 record를 revoke하기 전에 signature, expiry, `type`, `jti`, `family`, `sub` claim을 검증합니다. `revokeRefreshToken(tokenId)`는 신뢰할 수 있는 record ID를 이미 가진 caller를 위한 API로 유지됩니다. raw compact token을 이 ID 기반 method에 전달하지 마세요.
