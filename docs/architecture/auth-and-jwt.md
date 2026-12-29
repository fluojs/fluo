# Auth & JWT Contract

Neutral identity/results/account-linking belong to `@fluojs/auth`; HTTP guards/strategies/credentials/refresh integration to `@fluojs/auth-http`; crypto and rotation/replay to `@fluojs/jwt`; Passport.js binding to `@fluojs/passport`. Existing Passport examples/imports are compatibility paths; canonical HTTP registration uses auth-http `AuthModule.forRoot(...)`.

<p><strong><kbd>English</kbd></strong> <a href="./auth-and-jwt.ko.md"><kbd>한국어</kbd></a></p>

This document defines the current JWT signing, verification, and principal-normalization contract across `@fluojs/jwt`, `@fluojs/passport`, and `@fluojs/http`.

## JWT Signing Rules

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Module entrypoints | Application modules MUST register JWT services through `JwtModule.forRoot(...)` or `JwtModule.forRootAsync(...)`. | `packages/jwt/src/module.ts` |
| Exported services | `JwtModule` registers `DefaultJwtSigner`, `DefaultJwtVerifier`, and `JwtService`. Sync and async registration export the same provider surface, including `RefreshTokenService`; resolving `RefreshTokenService` still requires `refreshToken` options to be configured. | `packages/jwt/src/module.ts` |
| Refresh ownership | One configured `JwtModule` owns one `RefreshTokenService`, its refresh crypto settings, and its configured store. `RefreshTokenModule.forRoot()` aliases that service for the Passport HTTP exchange; it must not create a second service, store, or refresh configuration. | `packages/jwt/src/module.ts`, `packages/passport/src/refresh/refresh-token.ts` |
| Refresh HTTP exchange | `RefreshTokenStrategy` is the default endpoint recipe. It prefers `body.refreshToken` over `Authorization: Bearer <token>` and does not fall back when the body value is malformed. A custom `RefreshTokenServicePort` still requires a globally visible `JwtModule` verifier and must return an access token that verifier accepts before the strategy establishes its subject. Missing credentials map to `AuthenticationRequiredError`, malformed/reused/invalid tokens to `AuthenticationFailedError`, and expired tokens to `AuthenticationExpiredError`. | `packages/passport/src/refresh/refresh-token.ts` |
| Allowed signing algorithms | Access-token signing uses the first configured algorithm that is supported by the signer. Supported values are `HS256`, `HS384`, `HS512`, `RS256`, `RS384`, `RS512`, `ES256`, `ES384`, `ES512`. | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/types.ts` |
| Key material | HMAC signing requires `secret` or an HMAC entry in `keys[]`. Asymmetric signing requires `privateKey` or a private-key entry in `keys[]`. Missing signing material is a configuration error. | `packages/jwt/src/signing/signer.ts` |
| Default lifetime | `DefaultJwtSigner` sets `exp` to the signing timestamp plus `accessTokenTtlSeconds`. When `accessTokenTtlSeconds` is unset, the default access-token lifetime is `3600` seconds. | `packages/jwt/src/signing/signer.ts` |
| Default claims | `DefaultJwtSigner` fills `aud`, `iss`, and `exp` from module options when the caller does not provide them. It fills `iat` from the current signing timestamp. | `packages/jwt/src/signing/signer.ts` |
| Per-call overrides | `JwtService.sign(payload, options)` MAY override `aud`, `iss`, `sub`, `nbf`, and `exp`. The `expiresIn` option takes precedence over any existing `payload.exp` value. | `packages/jwt/src/service.ts`, `packages/jwt/src/service.test.ts` |
| Refresh-token algorithm set | Refresh-token signing is limited to HMAC algorithms. If the configured algorithm list contains no HMAC algorithm, refresh-token signing fails. | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts` |
| Refresh-token shape | `RefreshTokenService` issues refresh tokens with `type: 'refresh'`, `jti`, `family`, `sub`, `iat`, and `exp`, then persists a matching store record. | `packages/jwt/src/refresh/refresh-token.ts` |
| Rotation prerequisite | When `refreshToken.rotation` is enabled, the configured refresh-token store MUST implement atomic `rotate(...)` or atomic `consume(...)`. `rotate(...)` is the durable replacement path because it marks the current token consumed and persists the replacement token in one store-owned operation. With `consume(...)` only, the service saves the replacement separately after consumption. Missing atomic support is a configuration error. | `packages/jwt/src/refresh/refresh-token.ts` |
| Rotation failure handling | Reuse of a consumed refresh token invokes optional `revokeByFamily(family)` and raises `JwtInvalidTokenError`. Stores without that capability remain compatible through a conservative `revokeBySubject(subject)` fallback that also revokes independent families for the subject. Replacement-token signing happens before the current token is consumed, and `rotate(...)` stores perform consume-plus-replacement persistence atomically. | `packages/jwt/src/refresh/refresh-token.ts`, `packages/jwt/src/refresh/refresh-token.test.ts` |

## Verification Constraints

| Constraint | Current contract | Source anchor |
| --- | --- | --- |
| Token shape | JWT verification requires exactly three compact-token segments. Malformed tokens fail with `JwtInvalidTokenError`. | `packages/jwt/src/signing/verifier.ts` |
| Algorithm allowlist | The verifier MUST reject any token whose `alg` is not in the configured `algorithms` allowlist. | `packages/jwt/src/signing/verifier.ts` |
| Signature resolution | HMAC verification uses `secretOrKeyProvider`, `keys[]`, or `secret`. Asymmetric verification uses `secretOrKeyProvider`, JWKS, `keys[]`, or `publicKey`. Missing verification material is a configuration error. | `packages/jwt/src/signing/verifier.ts` |
| `kid` requirements | Multi-key HMAC verification, multi-key public-key verification, and JWKS verification require a recognized `kid`. Missing or unknown `kid` values fail verification. | `packages/jwt/src/signing/verifier.ts` |
| Expiration | `requireExp` defaults to enabled. Tokens without `exp` fail unless the verifier explicitly sets `requireExp: false`. Expired tokens raise `JwtExpiredTokenError`. | `packages/jwt/src/signing/verifier.ts` |
| Activation time | Tokens with `nbf` in the future fail with `JWT is not active yet.` after clock-skew adjustment. | `packages/jwt/src/signing/verifier.ts` |
| Issuer and audience | When `issuer` or `audience` is configured, the verifier MUST reject tokens whose `iss` or `aud` claims do not match the configured values. `DefaultJwtVerifier.verifyAccessToken(token, policy?)` may override only algorithm and claim-policy fields (`algorithms`, `issuer`, `audience`, `clockSkewSeconds`, `maxAge`, `requireExp`) per call without rebuilding shared JWKS or key-resolution state. | `packages/jwt/src/signing/verifier.ts` |
| Maximum age | When `maxAge` is configured, the token MUST include a finite `iat` claim. Tokens with future `iat` or age beyond `maxAge + clockSkewSeconds` fail verification. | `packages/jwt/src/signing/verifier.ts` |
| JWKS cache lifecycle | `JwtModule`-managed `DefaultJwtVerifier` instances dispose their verifier-owned JWKS client during module shutdown. Manually constructed `DefaultJwtVerifier` or `JwksClient` instances remain caller-owned and should call `dispose()` during manual shutdown or identity-provider reconfiguration. | `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/module.test.ts` |
| Refresh-token verification | Refresh-token verification is derived from the access-token verifier, but it forces HMAC-only algorithms, `requireExp: true`, the refresh secret, and optional `verifyMaxAgeSeconds`. | `packages/jwt/src/signing/verifier.ts` |
| Route enforcement | `AuthGuard` resolves the active strategy, writes the resolved principal to `requestContext.principal`, converts authentication failures to `401 Unauthorized`, and converts missing required scopes to `403 Forbidden`. | `packages/passport/src/guard.ts` |
| Scope matching | Route scope checks require every declared scope to be present in `principal.scopes`. | `packages/passport/src/guard.ts` |
| Bearer credential extraction | `BearerJwtStrategy` reads the `Authorization` header and verifies `Bearer <token>` credentials; when the header is array-valued only the first entry is read. Credentials must match RFC 6750 `b64token`: one or more ASCII letters, digits, `-`, `.`, `_`, `~`, `+`, or `/`, followed only by optional trailing `=` padding. It rejects `?`, internal `=`, Unicode, whitespace, and control characters before verification. Absent or empty headers raise `AuthenticationRequiredError`; wrong-scheme or malformed headers raise `AuthenticationFailedError`. The scheme match is case-insensitive and requires one or more ASCII spaces. | `packages/passport/src/bearer/bearer-jwt.ts` |
| Bearer preset error causality | Missing or malformed credentials serialize `WWW-Authenticate: Bearer`. Expired bearer credentials raise `AuthenticationExpiredError`, and `JwtInvalidTokenError` credentials raise `AuthenticationFailedError`; each preserves the original JWT verifier error as `cause` and serializes `WWW-Authenticate: Bearer error="invalid_token"`. `JwtConfigurationError` and verifier-provider infrastructure failures propagate unchanged rather than becoming `401 Unauthorized`, and the preset returns the normalized `JwtPrincipal` unchanged. | `packages/passport/src/bearer/bearer-jwt.ts` |
| Bearer preset registration | `BEARER_JWT_STRATEGY_NAME` is the stable strategy name `'jwt'`, `createBearerJwtStrategyRegistration()` returns the registry entry for `PassportModule.forRoot(...)`, and `BearerJwtStrategy` is registered as an application provider. No combined JWT/Passport module facade is introduced. | `packages/passport/src/bearer/bearer-jwt.ts` |

## Principal Model

`@fluojs/jwt` normalizes verified claims into the `JwtPrincipal` shape below.

| Field | Type | Rule | Source anchor |
| --- | --- | --- | --- |
| `subject` | `string` | Required. Verification fails when `sub` is missing or empty. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `issuer` | `string \| undefined` | Copied from `iss` after verification. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `audience` | `string \| string[] \| undefined` | Copied from `aud` after verification. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `roles` | `string[] \| undefined` | Derived only from a string-array `roles` claim. Non-string entries are discarded. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |
| `scopes` | `string[] \| undefined` | Derived from `scopes[]` or from the space-delimited `scope` claim. Empty items are removed during normalization. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/passport/src/scope.ts` |
| `claims` | `Record<string, unknown>` | Full verified claim bag preserved for downstream reads. | `packages/jwt/src/types.ts`, `packages/jwt/src/signing/verifier.ts` |

Principal-handling constraints:

- Application code should treat `requestContext.principal` as the runtime-owned identity boundary populated by the active auth strategy.
- Application code must use injected `JwtService.sign(...)` and `JwtService.verify(...)`; verification returns the normalized `JwtPrincipal`, with original claims available as `principal.claims`. `DefaultJwtSigner` and `DefaultJwtVerifier` remain integration providers for strategy and refresh-token assembly.
- Strategy implementations MAY return any `Principal` shape accepted by `@fluojs/http`, but JWT-based strategies should return the normalized `JwtPrincipal` produced by `DefaultJwtVerifier`.
- Scope-bearing routes should declare scopes through `@RequireScopes(...)`, not by reading raw JWT claims inside controllers.

## Node Crypto Runtime Boundary

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Import-time safety | The root `@fluojs/jwt` import surface does not statically import `node:crypto` values. `node:crypto` primitives are loaded lazily only when signing, verification, JWKS key parsing, or refresh-token id generation actually executes. | `packages/jwt/src/runtime-boundary.test.ts`, `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/signing/jwks.ts`, `packages/jwt/src/refresh/refresh-token.ts` |
| Runtime requirement | Lazy loading is an import-time property only. It does **not** make signing or verification portable across runtimes. Once a signing, verification, JWKS key-parsing, or refresh-token id-generation path executes, that path requires a Node.js-compatible `node:crypto` implementation (`createHmac`, `createSign`, `createVerify`, `createPublicKey`, `timingSafeEqual`, `randomUUID`). | `packages/jwt/src/signing/signer.ts`, `packages/jwt/src/signing/verifier.ts`, `packages/jwt/src/signing/jwks.ts`, `packages/jwt/src/refresh/refresh-token.ts` |
| Supported runtimes | Bun satisfies the `node:crypto` requirement through its Node compatibility layer. Deno and Cloudflare Workers do not provide a compatible `node:crypto` surface for these operations and are not supported JWT signing/verification runtimes. | [Configuration Guardrails](../../packages/jwt/docs/reference/options.md), `packages/jwt/README.md` |

## `decode()` Trust Boundary

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| No verification | `JwtService.decode(token)` reads the JWT payload segment without verifying the signature, `alg`, `exp`, `nbf`, `iss`, `aud`, or any other claim. | `packages/jwt/src/service.ts` |
| Unverified input | The returned object is unverified input. Any claim value read from `decode()` — including `sub`, `roles`, `scopes`, `iss`, `aud`, and `exp` — must be treated as attacker-controlled until `verify()` succeeds. | `packages/jwt/src/service.ts` |
| Authorization prohibition | `decode()` output MUST NOT be used for authorization decisions, identity resolution, or any code path that grants access. Use `JwtService.verify(token, policy?)` to obtain the normalized `JwtPrincipal`; pass per-call `algorithms`, `audience`, `issuer`, `clockSkewSeconds`, `maxAge`, or `requireExp` in `policy`. | `packages/jwt/src/service.ts`, `packages/jwt/src/signing/verifier.ts`, [Configuration Guardrails](../../packages/jwt/docs/reference/options.md), `packages/jwt/README.md` |
| Permitted uses | `decode()` is for diagnostics and non-authoritative inspection only, such as reading token metadata for logging or selecting a verification key before calling `verify()`. | `packages/jwt/src/service.ts` |
## Wiring a Passport.js strategy

The strategy, sessions, and serializers remain application-owned. Supply the strategy provider and its bridge registrations explicitly. `mapPrincipal` validates the provider's user before `AuthGuard` writes the result to `requestContext.principal`.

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

For a route that requires a scope, apply authentication and authorization to the same method:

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
