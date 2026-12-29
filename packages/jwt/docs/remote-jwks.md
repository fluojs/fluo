# Remote JWKS verification

[All topics](./README.md) · [Related section](./guides/signing.md#remote-jwks-verification) · [한국어](./remote-jwks.ko.md)

This guide supplements the guide’s remote JWKS configuration and verification policy.

## Fetch budget, cache and cleanup

`jwksRequestTimeoutMs` defaults to `5_000` and aborts the outbound JWKS fetch once that budget is exceeded.

JWKS keys are cached for `jwksCacheTtl` milliseconds (`600_000` by default) and the in-memory cache is bounded by `jwksCacheMaxEntries` (`100` by default). Expired entries are pruned before lookups, the oldest retained key is evicted when the bound is exceeded, and `JwtModule` calls the managed `DefaultJwtVerifier` shutdown hook so retained remote key material is cleared during module teardown. Manually constructed verifiers or clients should still call `JwksClient.dispose()` / `DefaultJwtVerifier.dispose()` during manual shutdown or identity-provider reconfiguration. These dispose methods clear retained JWKS key material and abort active JWKS fetches. A `jwksCacheTtl` of `0` disables key retention while still using bounded fetch timeouts.

## Evidence

- [JWKS client](../src/signing/jwks.ts)
- [Verifier](../src/signing/verifier.ts)
- [JWKS regression](../src/signing/jwks.test.ts)
- [Lifecycle regression](../src/lifecycle-contract.test.ts)
