# @fluojs/jwt

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

`JwtPrincipal` extends the shared `Principal` from `@fluojs/auth`. JWT retains claim validation/normalization and refresh rotation/replay; `@fluojs/auth-http` is the canonical owner of HTTP credentials, guards and refresh exchange. Earlier Passport imports remain compatible.

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

HTTP-agnostic JWT token core that handles signing access tokens and verifying them into a normalized `JwtPrincipal`.

<a id="when-to-use"></a>

## Overview

- When you need to issue or verify JWT access tokens in a backend application.
- When you want a stable `JwtPrincipal` shape (subject, roles, scopes) regardless of the underlying token claim variants.
- When implementing refresh token rotation with replay detection.

## Installation

```bash
npm install @fluojs/jwt
```

## Quick Start

These are registration and service usage fragments. Register the module in the application graph and replace the example secret with an application-owned signing key. The sign/verify block uses `jwt`, an injected instance of the registered `JwtService`. Follow [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md) for startup and decorator configuration.

### Register the Module

Configure the JWT module with your signing keys and policy.

Import JWT support through `JwtModule.forRoot(...)` or `JwtModule.forRootAsync(...)`.

```typescript
import { Module } from '@fluojs/core';
import { JwtModule } from '@fluojs/jwt';

@Module({
  imports: [
    JwtModule.forRoot({
      algorithms: ['HS256'],
      secret: 'your-secure-secret',
      issuer: 'my-api',
      audience: 'my-app',
      accessTokenTtlSeconds: 3600,
    }),
  ],
})
export class AuthModule {}
```

## Core APIs

`JwtModule.forRoot` · `JwtService` · `JwksClient` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Async registration resolves module settings, not request-specific verification options.

## Error recognition

Use `isJwtError(...)` plus the stable `code` when JWT errors cross package boundaries. It validates the versioned JWT owner contract and rejects unbranded lookalikes or incompatible versions; Passport's built-in strategies use this path to preserve expired versus invalid classification across compatible duplicate copies.

## Compatible service copies

`JwtService`, signer, verifier, and refresh-token service classes support ordinary class injection across compatible same-realm copies. JWT option tokens remain isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="async-registration-with-injected-settings"></a>[Async Registration with Injected Settings](./docs/guides/registration.md)
- <a id="sign-and-verify-tokens"></a>[Sign and Verify Tokens](./docs/guides/sign-and-verify.md)
- <a id="common-patterns"></a><a id="asymmetric-signing-rs256es256"></a><a id="principal-normalization"></a><a id="remote-jwks-verification"></a>[Signing, verification and JWKS](./docs/guides/signing.md)
- <a id="passport-refresh-exchange"></a><a id="refresh-tokens"></a>[Passport refresh exchange · Refresh tokens](./docs/guides/refresh.md)
- <a id="configuration-guardrails"></a><a id="node-runtime-boundary"></a><a id="decode-trust-boundary"></a>[Configuration Guardrails](./docs/reference/options.md)
- <a id="public-api-overview"></a><a id="core-classes"></a><a id="types"></a><a id="errors-and-diagnostics"></a><a id="migration"></a>[Public API](./docs/reference/api.md)
- [Remote JWKS verification](./docs/remote-jwks.md)

## Related Packages

- `@fluojs/passport`: The auth execution layer that uses this core for guards and strategies.
- `@fluojs/config`: Recommended for managing secrets and JWT options across environments.

<a id="example-sources"></a>

## Examples

- `packages/jwt/src/module.test.ts`: Module registration and DI patterns.
- `packages/jwt/src/signing/signer.test.ts`: Token signing examples.
- `integration-apps/auth-jwt-passport/src/auth/auth.service.ts`: Real-world token issuance.
