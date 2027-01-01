# @fluojs/passport

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Neutral identity/results/account-linking belong to `@fluojs/auth`; HTTP guards/strategies/credentials/refresh integration to `@fluojs/auth-http`; crypto and rotation/replay to `@fluojs/jwt`; Passport.js binding to `@fluojs/passport`. Existing Passport examples/imports are compatibility paths; canonical HTTP registration uses auth-http `AuthModule.forRoot(...)`.

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Passport.js strategy bridge for fluo, with compatibility re-exports of the authentication execution layer now owned by auth/auth-http. The retained `AuthGuard` alias populates `requestContext.principal` with the same behavior.

<a id="when-to-use"></a>

## Overview

- When you need to protect routes with authentication and authorization (RBAC/Scopes).
- When using multiple auth strategies (e.g., JWT, Cookies, API Keys) in the same application.
- When you need a bridge to existing Passport.js strategies.
- When implementing refresh token rotation or account-linking policies.

## Installation

```bash
npm install @fluojs/passport
```

## Quick Start

These compatibility registration/controller fragments belong in an existing HTTP app. Use [`@fluojs/auth-http`](../auth-http/README.md) for new HTTP authentication registration. Applications retaining the path below must also install `@fluojs/jwt`, register `ProfileController` in the application module's `controllers`, and provide a real signing key.

### 1. Register Modules

Use the built-in bearer JWT preset and register it with `PassportModule.forRoot(...)`.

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

`BearerJwtStrategy` is the first-party strategy preset for `Authorization: Bearer <token>` credentials. JWT-based passport strategies require both pieces of module wiring: `JwtModule.forRoot(...)` registers `DefaultJwtVerifier`, the `providers` entry exposes `BearerJwtStrategy` to that verifier through DI, and `PassportModule.forRoot(...)` registers the named strategy that `@UseAuth('jwt')` resolves. Returning the `DefaultJwtVerifier.verifyAccessToken(...)` result unchanged preserves the normalized principal contract (`subject`, `claims`, `issuer`, `audience`, `roles`, and `scopes`) that `AuthGuard` writes to `requestContext.principal`.

### 2. Protect Routes

Use `@UseAuth()` to enforce authentication and `@RequireScopes()` to enforce authorization.

```typescript
import { Controller, Get, type RequestContext } from '@fluojs/http';
import { UseAuth, RequireScopes } from '@fluojs/passport';

@Controller('/profile')
export class ProfileController {
  @Get('/')
  @UseAuth('jwt')
  @RequireScopes('profile:read')
  async getProfile(input: never, ctx: RequestContext) {
    return { user: ctx.principal };
  }
}
```

## Core APIs

`PassportModule` · `AuthGuard` · `BearerJwtStrategy` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

For the bearer preset, register the strategy as a provider. `JwtModule` owns verification.

## Compatible service copies

`AuthGuard` supports ordinary class injection across compatible same-realm copies, including the `UseAuth`/guard path; strategy registries remain isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="bearer-jwt-preset"></a>[Bearer JWT Preset](./docs/guides/bearer.md)
- <a id="passportjs-bridge"></a>[Passport.js Bridge](./docs/guides/bridge.md)
- <a id="cookie-auth-preset"></a>[Cookie Auth Preset](./docs/guides/cookies.md)
- <a id="refresh-token-lifecycle"></a><a id="account-linking-and-status"></a>[Refresh Token Lifecycle](./docs/guides/refresh.md)
- <a id="public-api-overview"></a><a id="decorators"></a><a id="module-and-guard-entry-points"></a><a id="strategy-contracts-and-errors"></a><a id="metadata-and-scope-helpers"></a><a id="bearer-jwt-preset-1"></a><a id="cookie-auth-preset-1"></a><a id="passportjs-bridge-1"></a><a id="refresh-token-preset"></a><a id="refresh-ownership-migration"></a><a id="account-linking"></a><a id="status-and-diagnostics"></a>[Public API](./docs/reference/api.md)
- [Passport.js bridge](./docs/passport-js-bridge.md)

## Related Packages

- `@fluojs/jwt`: The underlying token core for JWT-based strategies.
- `@fluojs/http`: Provides the routing and guard infrastructure.

<a id="example-sources"></a>

## Examples

- `packages/passport/src/guard.test.ts`: Guard execution and scope enforcement patterns.
- `packages/passport/src/adapters/passport-js.ts`: Implementation of the Passport.js bridge.
- `packages/passport/src/bearer/bearer-jwt.ts`: Built-in bearer JWT strategy preset.
