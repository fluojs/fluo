# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

### Core Classes
- `JwtModule`: The main entry point for DI registration.
- `JwtService`: The canonical application-facing token issuance and verification service.
- `DefaultJwtSigner` and `DefaultJwtVerifier`: Low-level integration providers used by framework integrations and custom provider assembly.
- `JwksClient`: Fetches and caches remote JWKS keys with bounded request timeouts.
- `RefreshTokenService`: Issues, rotates, and revokes refresh tokens when `refreshToken` options are configured. `revokePresentedRefreshToken(...)` verifies a compact refresh token before revoking its record; `revokeRefreshToken(tokenId)` is the trusted-ID alternative.

### Types
- `JwtPrincipal`: The normalized identity object (`subject`, `roles`, `scopes`, `claims`).
- `JwtVerifierOptions`: Configuration for algorithms, keys, and validation policy.
- `SignOptions` and `VerifyOptions`: Per-call signing and verification overrides.
- `JwtClaims`, `JwtSigner`, `JwtVerifier`, `JwtKeyEntry`, `JwtAlgorithm`: Public signing and verification contracts.
- `RefreshTokenOptions`, `RefreshTokenStore`, `RefreshTokenRecord`, `RefreshTokenConsumeInput`, `RefreshTokenRotateInput`, and `RefreshTokenConsumeResult`: Refresh-token storage, rotation, family-scoped revocation, and replay-detection contracts. `RefreshTokenStore.revokeByFamily(...)` is optional for compatibility with subject-revocation stores.
- `JwtPlatformStatusSnapshot` and `JwtStatusAdapterInput`: Status snapshot and adapter input types exported with the platform diagnostic helpers.

### Errors and diagnostics
- `JwtVerificationError`, `JwtInvalidTokenError`, `JwtExpiredTokenError`, `JwtConfigurationError`: Typed JWT failures.
- `createJwtPlatformStatusSnapshot(...)` and `createJwtPlatformDiagnosticIssues(...)`: Status and diagnostic helpers.
- `JWT_OPTIONS`, `HMAC_HASH`, `ASYMMETRIC_HASH`: Exported tokens/constants used by the module and verification layer. `HMAC_HASH` and `ASYMMETRIC_HASH` are readonly lookup values; do not mutate them.

### Migration
- `createJwtCoreProviders(...)` and `normalizeRefreshTokenOptions(...)` are no longer exported. Register with `JwtModule.forRoot(...)` or `JwtModule.forRootAsync(...)`; resolve `RefreshTokenService` only after configuring `refreshToken`.
- `DefaultJwtVerifier.verifyAccessTokenWithOverrides(token, policy)` is replaced by `DefaultJwtVerifier.verifyAccessToken(token, policy)`.
