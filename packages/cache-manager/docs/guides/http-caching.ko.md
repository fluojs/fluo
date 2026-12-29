# 쿼리 매개변수 기반 캐싱

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http-caching.md)

내장 HTTP 캐시 키 전략은 경로 부분을 route template metadata가 아니라 구체적인 요청 경로(`requestContext.request.path`)에서 계산합니다. 따라서 같은 `@Get('/:id')` 핸들러를 타더라도 `/users/1`과 `/users/2` 같은 요청은 항상 서로 다른 캐시 키로 분리됩니다.

기본적으로 익명 요청은 구체적인 요청 경로와 정규화한 query string을 함께 사용합니다. 인증된 요청은 principal scope가 있으면 이를 suffix로 덧붙이며, `principalScopeResolver`로 이 suffix를 커스터마이즈할 수 있습니다. query-aware 키는 매개변수 이름과 반복 값 모두를 정규화하므로 `/products?tag=a&tag=b`와 `/products?tag=b&tag=a`는 같은 캐시 엔트리를 공유합니다. query 값이 의도적으로 응답에 영향을 주지 않을 때만 `httpKeyStrategy: 'route'`를 설정하세요.

내장 `route+query` 전략은 디코딩된 매개변수 이름과 각 매개변수의 반복 문자열 값을 프로세스 로케일이나 collation 설정과 무관한 결정적 UTF-16 코드 유닛 순서로 정렬한 뒤 URI 인코딩합니다. Undefined 항목은 생략하고 값은 문자열로 변환하며, 입력 배열을 변경하지 않고 반복 값의 중복 개수를 보존합니다. 대소문자와 Unicode 정규화 형태는 구분됩니다. `é`와 `e\u0301`은 별도로 정렬하며 정규화하거나 중복 제거하지 않습니다.

```typescript
CacheModule.forRoot({
  store: 'memory',
  // query 값이 의도적으로 응답에 영향을 주지 않을 때만 opt-in합니다.
  httpKeyStrategy: 'route',
})
```

완전히 다른 키 전략이 필요하다면 `httpKeyStrategy`에 함수를 전달하거나, literal key 또는 key factory를 받는 `@CacheKey(...)`를 사용하세요. 빈 literal `@CacheKey('')`도 명시적인 key로 유지되며, decorator metadata가 없을 때만 설정된 `httpKeyStrategy`를 선택합니다. 요청을 인식하는 cache key를 만들 때 지원되는 확장 경로는 이러한 function-based hook이며, cache key 생성만 바꾸기 위해 `CacheInterceptor`를 subclass하지 않습니다.

Eviction도 같은 key 공간을 사용합니다. `@CacheEvict('')`, `@CacheEvict([''])`, 그리고 `''` 또는 `''`를 포함한 배열을 반환하는 동기·비동기 resolver는 정확히 그 빈 key를 대상으로 합니다. 혼합 배열은 빈 key와 비어 있지 않은 key를 모두 유지하고, 중복 대상은 한 번만 삭제하며, 빈 배열은 아무것도 삭제하지 않습니다. 이 대상들도 다른 eviction key와 같은 [응답 commit 시점](../concepts/ownership.ko.md#지연-삭제-시점)을 따릅니다.

```typescript
CacheModule.forRoot({
  store: 'memory',
  httpKeyStrategy: (context) => {
    const path = context.requestContext.request.path;
    const query = context.requestContext.request.query;
    const q = String(query.q ?? '').trim().toLowerCase();

    return q ? `${path}?q=${encodeURIComponent(q)}` : path;
  },
})
```

특정 handler 하나만 custom 동작이 필요하다면 handler-level key를 route 가까이에 둘 수 있습니다.

```typescript
@CacheKey((context) => {
  const tenant = context.requestContext.principal?.subject ?? 'anonymous';
  const slug = String(context.requestContext.request.query.slug ?? 'index');

  return `tenant:${tenant}:page:${slug}`;
})
```

HTTP 인터셉터는 나중에 재사용할 수 있는 값이 있는 성공한, 아직 commit되지 않은 GET 핸들러 결과만 캐싱합니다. `undefined`, `SseResponse` 스트림, 이미 commit된 응답, 그리고 status code가 `2xx` 범위를 벗어난 응답은 건너뛰므로 redirect와 error 응답은 cache hit로 저장되지 않습니다.
