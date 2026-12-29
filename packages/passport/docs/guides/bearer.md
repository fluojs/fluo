# Bearer JWT Preset

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./bearer.ko.md)

<a id="common-patterns"></a>

Use the built-in `BearerJwtStrategy` when your app authenticates `Authorization: Bearer <token>` requests; no application-owned parsing code is required.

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

Register `BearerJwtStrategy` as a provider in the same application module that imports `PassportModule` and `JwtModule`; `JwtModule` remains the owner of verification configuration, and the preset does not introduce a combined JWT/Passport module facade. The preset registers under the stable strategy name `BEARER_JWT_STRATEGY_NAME` (`'jwt'`), so protected routes keep using `@UseAuth('jwt')`, and `createBearerJwtStrategyRegistration()` returns the matching `AuthStrategyRegistration`.

Credential extraction is strict. The credential must match RFC 6750 `b64token`: one or more ASCII letters, digits, `-`, `.`, `_`, `~`, `+`, or `/`, followed only by optional trailing `=` padding. It rejects `?`, internal `=`, Unicode, whitespace, and control characters before verification. A missing or empty `Authorization` header throws `AuthenticationRequiredError`, and when the adapter surfaces an array-valued `Authorization` header only the first entry is read. A wrong-scheme or malformed header throws `AuthenticationFailedError`; the scheme match is case-insensitive and uses one or more ASCII spaces. Missing and malformed credentials serialize the bare `WWW-Authenticate: Bearer` challenge. Verification failures keep `DefaultJwtVerifier` error causality: expired credentials throw `AuthenticationExpiredError`, and `JwtInvalidTokenError` credentials throw `AuthenticationFailedError`, each preserving the original JWT error as `cause` and serializing `WWW-Authenticate: Bearer error="invalid_token"`. `JwtConfigurationError` and verifier-provider infrastructure failures propagate unchanged instead of becoming credential failures. `AuthGuard` maps only credential failures to the canonical `401 Unauthorized` response, and scope mismatches still produce `403 Forbidden`.

`BearerJwtStrategy` returns the normalized `JwtPrincipal` from `DefaultJwtVerifier.verifyAccessToken(...)` unchanged, preserving `subject`, `claims`, `issuer`, `audience`, `roles`, and `scopes`.

A custom `AuthStrategy` remains the extension point for token revocation, account-state checks, alternate extraction, and application-owned policy.
