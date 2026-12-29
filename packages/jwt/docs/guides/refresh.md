# Passport refresh exchange · Refresh tokens

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./refresh.ko.md)

## Passport refresh exchange

When an HTTP endpoint rotates refresh tokens, configure the complete refresh contract once in `JwtModule.forRoot({ global: true, refreshToken: ... })`, then register `RefreshTokenModule.forRoot()` from `@fluojs/passport`. The Passport strategy aliases this exact `RefreshTokenService`; do not configure a second secret or store in Passport. `RefreshTokenStrategy` is the canonical endpoint recipe and prefers `body.refreshToken` over a bearer header. See `@fluojs/passport` for migration details and its `AuthenticationRequiredError` / `AuthenticationFailedError` / `AuthenticationExpiredError` mapping.

## Refresh tokens

`RefreshTokenService` uses a dedicated HMAC refresh-token path. Configure `refreshToken.secret` separately from access-token signing keys. Set `refreshToken.algorithms` to an explicit HMAC allowlist (for example, `['HS256']`) when the access-token `algorithms` list is asymmetric-only; otherwise, existing configurations continue to derive the refresh policy from the top-level HMAC algorithms. This policy applies only to refresh-token signing and verification, so it does not widen access-token verification.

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

Rotation can use `RefreshTokenStore.rotate(...)` to atomically mark the current token as consumed and persist the replacement token in the same durable store operation, so a successful rotation never consumes the old token without a stored successor. Stores that only implement the older atomic `consume(...)` hook remain supported: after a successful consume, the service saves the replacement through `save(...)`, but only store-owned `rotate(...)` makes those two writes atomic.

When reuse is detected, stores that implement the optional `revokeByFamily(family)` capability revoke only the compromised token family. Existing stores remain source-compatible: if `revokeByFamily(...)` is absent, `RefreshTokenService` conservatively falls back to `revokeBySubject(subject)`, which also revokes the subject's independent refresh-token families. Implement `revokeByFamily(...)` in production stores when separate device or session families must remain active after another family is compromised.

For single-session logout, pass the compact token that the caller presented to `revokePresentedRefreshToken(...)`:

```typescript
await refreshTokens.revokePresentedRefreshToken(refreshToken);
```

This verifies the signature, expiry, `type`, `jti`, `family`, and `sub` claims before revoking the matching record. `revokeRefreshToken(tokenId)` remains available for callers that already hold a trusted record ID; do not pass a raw compact token to that ID-based method.
