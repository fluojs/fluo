# auth-jwt-passport example

The runnable source composes canonical HTTP integration from `@fluojs/auth-http` with `@fluojs/jwt`. Earlier `@fluojs/passport` imports remain compatibility aliases.

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Runnable fluo authentication example that combines `@fluojs/jwt` and `@fluojs/auth-http` around the simplest official bearer-token flow.

## what this example demonstrates

- issuing access tokens with the injected `JwtService`
- issuing and rotating refresh tokens through the JWT-owned `RefreshTokenService`
- protecting a route with `@UseAuth('jwt')` and `@RequireScopes(...)`
- exchanging a body-presented refresh token through `@UseAuth('refresh-token')`
- verifying bearer tokens through the built-in `BearerJwtStrategy` preset from `@fluojs/auth-http`
- explicit DI token metadata instead of reflection-based injection
- runtime-owned `/health` and `/ready` endpoints alongside auth routes
- unit, integration, and e2e-style testing with `@fluojs/testing`

## trust boundaries

- `@fluojs/jwt` is a Node-runtime auth package. The root import surface loads lazily, but signing, verification, JWKS key parsing, and refresh-token id generation all require a Node.js-compatible `node:crypto` implementation. Bun satisfies this through its Node compatibility layer; Deno and Cloudflare Workers are not supported JWT signing/verification runtimes.
- `JwtService.decode(token)` reads the payload without verifying the signature or any claim. The returned object is unverified input and must never be used for authorization decisions. `JwtService.verify(token, policy?)` returns the normalized `JwtPrincipal`; claims-only callers use `(await jwt.verify(token)).claims`, and per-call `algorithms`, `audience`, `issuer`, `clockSkewSeconds`, `maxAge`, or `requireExp` stay in the optional policy. `decode()` is for diagnostics and non-authoritative inspection only.

## routes

- `POST /auth/token` — issues a demo access token for a username
- `POST /auth/refresh` — rotates a body-presented refresh token through the shared JWT store
- `GET /profile/` — protected route that requires bearer auth and `profile:read`
- `GET /health`
- `GET /ready`

## how to run

From the repository root:

```sh
pnpm install
pnpm vitest run integration-apps/auth-jwt-passport
```

## project structure

```text
integration-apps/auth-jwt-passport/
├── src/
│   ├── app.ts
│   ├── main.ts
│   ├── app.test.ts
│   └── auth/
│       ├── auth.module.ts
│       ├── auth.controller.ts
│       ├── auth.service.ts
│       ├── bearer.strategy.ts
│       └── login.dto.ts
└── README.md
```

## recommended reading order

1. `src/auth/login.dto.ts` — explicit request boundary
2. `src/auth/auth.service.ts` — JWT issuance
3. `src/auth/bearer.strategy.ts` — re-export of the built-in `BearerJwtStrategy` preset
4. `src/auth/auth.controller.ts` — open token route + protected profile route
5. `src/auth/auth.module.ts` — canonical module-first refresh registration via `JwtModule.forRoot({ global: true, refreshToken })`, `RefreshTokenModule.forRoot()`, and Passport strategy registrations including the stable `createBearerJwtStrategyRegistration()` helper
6. `src/app.test.ts` — service/strategy coverage plus e2e-style HTTP checks through `Test.createApp(...).request(...).send()`

## related docs

- `../README.md` — official examples index
- `../../docs/getting-started/first-feature-path.md`
- `../../docs/architecture/auth-and-jwt.md`
- `../../packages/jwt/README.md`
- `../../packages/passport/README.md`
