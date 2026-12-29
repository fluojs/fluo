# Refresh Token Lifecycle

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./refresh.ko.md)

The package provides a built-in `RefreshTokenStrategy` plus the `RefreshTokenModule` and `RefreshTokenService` contract for secure token rotation and revocation.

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
    return ctx.principal; // Contains new token pair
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
        store: 'memory', // Use an application-owned atomic durable store in production.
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

Import `JwtModule.forRoot(...)`, `RefreshTokenModule.forRoot()`, and `PassportModule.forRoot(...)` together. `JwtModule` is the sole owner of refresh-token crypto, expiry, rotation, and store configuration. The `global: true` option makes its exported `RefreshTokenService` visible to the sibling `RefreshTokenModule`, whose default registration aliases that service rather than constructing another service or store. The explicit `'memory'` store is development-only opt-in; production must provide one application-owned atomic `RefreshTokenStore`. `RefreshTokenStrategy` is the default endpoint recipe and `PassportModule` registers its `@UseAuth('refresh-token')` name.

`RefreshTokenStrategy` extracts `body.refreshToken` before `Authorization: Bearer <token>`; a present malformed body value fails rather than falling back to the header. Missing credentials become `AuthenticationRequiredError`, malformed credentials and JWT reuse/invalidity become `AuthenticationFailedError`, and expired JWT refresh tokens become `AuthenticationExpiredError`.

A successful exchange resolves `ctx.principal` to the `RefreshTokenPrincipal` shape: the rotated pair is nested under `claims.accessToken` and `claims.refreshToken`, with the verified `subject` at the top level. The separate exported `RefreshTokenAuthResult` type describes the application-facing exchange payload a refresh endpoint returns to clients.

`RefreshTokenStrategy` reads tokens from `body.refreshToken`, `Authorization: Bearer ...`, or `x-refresh-token`; malformed non-string tokens fail authentication. After rotation, it verifies the returned access token through `DefaultJwtVerifier` and uses its normalized subject. A custom `RefreshTokenServicePort` may own refresh state, but it must be registered alongside a globally visible `JwtModule` configuration and return access tokens that configuration accepts; it is not a non-JWT exchange path.

## Account Linking and Status

Use `createConservativeAccountLinkPolicy(...)` and `resolveAccountLinking(...)` to model identity-link decisions. The default conservative policy links one unambiguous existing account link or user-confirmed matches, reports multiple existing links as conflicts, and otherwise creates, skips, rejects, or reports conflicts deterministically.

`createPassportPlatformStatusSnapshot(...)` and `createPassportPlatformDiagnosticIssues(...)` expose readiness/health diagnostics for registered strategies, default strategy configuration, presets, and refresh-token store readiness.
