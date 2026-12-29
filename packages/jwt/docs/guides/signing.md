# Common Patterns · Principal Normalization

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./signing.ko.md)

## Common Patterns

### Asymmetric Signing (RS256/ES256)

Configure public/private key pairs through `JwtModule` and inject `JwtService` in application services.

```typescript
@Module({
  imports: [
    JwtModule.forRoot({
      algorithms: ['RS256'],
      privateKey: '...PEM...',
      publicKey: '...PEM...',
    }),
  ],
})
export class AuthModule {}

const token = await jwt.sign({ roles: ['admin'] }, { subject: 'user-123' });
const principal = await jwt.verify(token);
```

## Principal Normalization

`@fluojs/jwt` automatically unifies `scope` (string) and `scopes` (array) claims into a single `scopes: string[]` property in the `JwtPrincipal`, ensuring consistent behavior for authorization guards.

## Remote JWKS verification

When verification keys come from a remote JWKS endpoint, configure the module with a bounded fetch path so auth traffic cannot hang on a slow or stalled identity provider.

```typescript
JwtModule.forRoot({
  algorithms: ['RS256'],
  jwksRequestTimeoutMs: 5_000,
  jwksUri: 'https://issuer.example.com/.well-known/jwks.json',
});
```

`jwksRequestTimeoutMs` defaults to `5_000` and aborts the outbound JWKS fetch once that budget is exceeded.

JWKS keys are cached for `jwksCacheTtl` milliseconds (`600_000` by default), bounded by `jwksCacheMaxEntries` (`100` by default). A TTL of `0` disables retention but preserves bounded fetch timeouts. `JwtModule` owns managed `DefaultJwtVerifier` shutdown; manually constructed clients or verifiers require `JwksClient.dispose()` / `DefaultJwtVerifier.dispose()` for shutdown or identity-provider reconfiguration. Disposal clears retained keys and aborts active fetches. See the [remote JWKS detail guide](https://github.com/fluojs/fluo/blob/main/packages/jwt/docs/remote-jwks.md) for cache eviction and cleanup details.

`JwtService.verify(token, policy?)` applies per-call algorithm and claim-policy overrides (`algorithms`, `issuer`, `audience`, `clockSkewSeconds`, `maxAge`, `requireExp`) without replacing configured key sources such as `jwksUri`, `keys[]`, `publicKey`, `secret`, or `secretOrKeyProvider`.

When multiple compatible keys are configured, `kid` disambiguates the verification key. Every `keys[]` entry must have a non-empty, unique `kid`; `DefaultJwtSigner` and `DefaultJwtVerifier` reject empty or duplicate values with `JwtConfigurationError` during construction so key rotation cannot select different keys for signing and verification. A single compatible static key can verify tokens without `kid`; JWKS-backed verification relies on the remote key set and its cache policy.

For multi-tenant systems, prefer putting a tenant-specific `kid` in issued token headers and configuring compatible key sources up front. `secretOrKeyProvider` is called with the decoded token header only, so request headers, route params, or other request-context tenant hints must be handled by application-level strategy/guard code before calling the JWT verifier.
