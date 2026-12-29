# 커스텀 키 생성

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./keys.md)

기본적으로 throttler는 raw socket `remoteAddress`만으로 클라이언트 식별자를 해석합니다. 배포가 `Forwarded`, `X-Forwarded-For`, `X-Real-IP`를 덮어쓰는 신뢰 가능한 리버스 프록시 뒤에 있다면, 애플리케이션이 실제로 관찰하는 프록시 주소로 제한한 `trustProxy` 구성을 우선 권장합니다. `trustProxyHeaders: true`는 광범위한 legacy compatibility 전용이며 새 deployment에는 권장하지 않습니다. 신뢰 가능한 소켓 식별자나 프록시 식별자가 없으면 서로 다른 호출자를 같은 버킷으로 합치지 않도록 예외를 던집니다. API 키나 사용자 ID 등 다른 식별자를 사용하도록 커스터마이징할 수도 있습니다.

카운터는 route identity와 client identity로 구분됩니다. route 부분에는 module, controller, method, path, version과 HTTP route compiler가 할당한 deterministic source/method position이 포함됩니다. 따라서 display name과 emitted source가 같은 서로 다른 compiled handler도 격리되며, 동일한 artifact layout은 애플리케이션 인스턴스 간에 같은 identity를 생성해 distributed bucket 공유를 유지합니다. 요청이 거부되면 `ThrottlerGuard`는 `429`를 반환하고 `Retry-After`를 설정합니다.

```typescript
ThrottlerModule.forRoot({
  ttl: 60,
  limit: 100,
  // 이 알려진 reverse proxy에서 온 forwarding metadata만 허용합니다.
  trustProxy: ['192.0.2.10/32'],
});
```

`trustProxy`는 기본 client key의 명시적인 forwarding boundary입니다. `false`, trusted-hop 수, address/CIDR rule 또는 predicate를 받을 수 있습니다. 신뢰되지 않았거나 malformed인 forwarding data는 direct transport identity를 대체할 수 없습니다. `trustProxyHeaders: true`는 광범위한 legacy full-header compatibility 전용이며 새 deployment에는 `trustProxy`를 사용하세요.

```typescript
ThrottlerModule.forRoot({
  ttl: 60,
  limit: 100,
  keyGenerator: (context) => {
    const apiKeyHeader = context.request.headers['x-api-key'];
    const apiKey = Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader;

    if (!apiKey) {
      throw new Error('Missing API key for throttler tracking.');
    }

    return `api-key:${apiKey}`;
  },
});
```
