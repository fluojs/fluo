# 원격 JWKS 검증

[전체 주제](./README.ko.md) · [관련 항목](./guides/signing.ko.md#원격-jwks-검증) · [English](./remote-jwks.md)

이 가이드는 관련 문서의 원격 JWKS 설정과 검증 정책을 보완합니다.

## Fetch budget, cache와 cleanup

`jwksRequestTimeoutMs`의 기본값은 `5_000`이며, 예산을 넘기면 진행 중인 JWKS fetch를 abort합니다.

JWKS key는 `jwksCacheTtl` 밀리초 동안 cache되며 기본값은 `600_000`입니다. in-memory cache는 `jwksCacheMaxEntries`로 제한되고 기본값은 `100`입니다. lookup 전 만료된 entry를 정리하고, 제한을 넘으면 가장 오래 보관된 key를 제거합니다. `JwtModule`은 관리 중인 `DefaultJwtVerifier` shutdown hook을 호출하므로 module teardown 중 보관 중인 remote key material이 정리됩니다. 수동으로 생성한 verifier나 client는 수동 shutdown 또는 identity-provider 재설정 시 여전히 `JwksClient.dispose()` / `DefaultJwtVerifier.dispose()`를 호출해야 합니다. 이 dispose method들은 보관 중인 JWKS key material을 정리하고 진행 중인 JWKS fetch를 abort합니다. `jwksCacheTtl`을 `0`으로 설정하면 bounded fetch timeout은 유지하면서 key 보관만 비활성화합니다.

## 검증 근거

- [JWKS client](../src/signing/jwks.ts)
- [Verifier](../src/signing/verifier.ts)
- [JWKS regression](../src/signing/jwks.test.ts)
- [Lifecycle regression](../src/lifecycle-contract.test.ts)
