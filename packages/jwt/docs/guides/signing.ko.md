# 일반적인 패턴 · 주체 정규화 (Principal Normalization)

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./signing.md)

## 일반적인 패턴

### 비대칭 서명 (RS256/ES256)

`JwtModule`에 공개키/개인키 쌍을 설정하고 애플리케이션 서비스에 `JwtService`를 주입합니다.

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

## 주체 정규화 (Principal Normalization)

`@fluojs/jwt`는 `scope` (문자열)와 `scopes` (배열) 클레임을 자동으로 감지하여 `JwtPrincipal`의 단일 `scopes: string[]` 속성으로 통합합니다. 이를 통해 권한 가드에서 일관된 로직을 적용할 수 있습니다.

## 원격 JWKS 검증

검증 키를 원격 JWKS 엔드포인트에서 가져올 때는, 느리거나 멈춘 identity provider 때문에 인증 경로가 무한정 대기하지 않도록 fetch budget을 명시적으로 제한하세요.

```typescript
JwtModule.forRoot({
  algorithms: ['RS256'],
  jwksRequestTimeoutMs: 5_000,
  jwksUri: 'https://issuer.example.com/.well-known/jwks.json',
});
```

`jwksRequestTimeoutMs`의 기본값은 `5_000`이며, 예산을 넘기면 진행 중인 JWKS fetch를 abort합니다.

JWKS key는 `jwksCacheTtl` 밀리초(기본값 `600_000`) 동안 cache되며 `jwksCacheMaxEntries`(기본값 `100`)로 제한됩니다. TTL을 `0`으로 설정하면 bounded fetch timeout은 유지하면서 key 보관을 비활성화합니다. `JwtModule`은 관리 중인 `DefaultJwtVerifier` shutdown을 소유하며, 수동으로 생성한 client나 verifier는 shutdown 또는 identity-provider 재설정 시 `JwksClient.dispose()` / `DefaultJwtVerifier.dispose()`를 호출해야 합니다. Dispose는 보관 중인 key를 정리하고 진행 중인 fetch를 abort합니다. Cache eviction과 cleanup 세부 동작은 [원격 JWKS 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/jwt/docs/remote-jwks.ko.md)를 참고하세요.

`JwtService.verify(token, policy?)`는 호출 단위의 알고리즘/클레임 정책 재정의(`algorithms`, `issuer`, `audience`, `clockSkewSeconds`, `maxAge`, `requireExp`)를 적용하며, `jwksUri`, `keys[]`, `publicKey`, `secret`, `secretOrKeyProvider` 같은 구성된 key source 자체를 교체하지는 않습니다.

호환되는 키가 여러 개 설정되어 있으면 `kid`가 검증 키를 구분합니다. `keys[]`의 모든 entry는 비어 있지 않고 고유한 `kid`를 가져야 합니다. `DefaultJwtSigner`와 `DefaultJwtVerifier`는 key rotation 중 서명과 검증이 서로 다른 키를 선택하지 않도록 construction 시점에 빈 값 또는 중복 값을 `JwtConfigurationError`로 거부합니다. 호환되는 정적 키가 하나뿐이면 `kid` 없이도 토큰을 검증할 수 있고, JWKS 기반 검증은 원격 key set과 cache policy를 따릅니다.

멀티테넌트 시스템에서는 발행된 토큰 header에 tenant-specific `kid`를 넣고 호환되는 key source를 미리 구성하는 방식을 권장합니다. `secretOrKeyProvider`는 decoded token header만 인자로 받으므로, request header, route param, 기타 request-context tenant hint는 JWT verifier 호출 전에 애플리케이션 수준 strategy/guard 코드에서 처리해야 합니다.
