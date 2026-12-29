# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 모듈
- `CacheModule.forRoot(options)`: 캐시 저장소(memory/redis/custom), 기본 TTL, opt-in `ttlJitter`, 키 전략, `global`, `principalScopeResolver`, Redis namespace `keyPrefix`, `redis.scanCount` 같은 Redis 옵션을 설정합니다.
  애플리케이션 모듈에서 사용하는 기본 패키지 진입점입니다.
- `CacheModule.forRootAsync({ inject, useFactory, global? })`: cache 설정을 DI나 비동기 bootstrap 작업에서 만드는 애플리케이션을 위해 동일한 옵션을 injected factory로 해석합니다. `global`은 이 등록 호출이 소유하며, factory가 reject되면 bootstrap이 실패합니다.

### 공개 타입
- `CacheModuleOptions`: `CacheModule.forRoot(...)`가 받는 애플리케이션-facing 설정이며 optional `ttlJitter`, `observer`, `rememberCacheErrors: 'throw' | 'bypass'`(기본 `'throw'`)를 포함합니다.
- `CacheTtlJitterOptions`, `CacheTtlJitterMode`: Opt-in 양수 TTL 지터의 범위, 방향, deterministic randomness seam을 정의합니다.
- `CacheObserver`: 단일 `onCacheOperation(observation)` 메서드를 가지는 opt-in 관찰 hook입니다.
- `CacheObservation`: 각 operation category를 유효한 outcome과 결합하고 `durationMs`를 전달하는 privacy-safe discriminated union입니다.
- `CacheAsyncModuleOptions`: `CacheModule.forRootAsync(...)`가 받는 injected-factory 설정입니다. `useFactory`는 `CacheModuleOptions`를 반환하며, module visibility는 등록 수준의 `global`만 따릅니다.
- 정규화한 module 및 TTL 지터 shape는 내부 provider assembly 세부사항입니다. 애플리케이션 코드는 `CacheModuleOptions`로 `CacheModule`을 구성하고 DI로 `CacheService`를 받습니다.

### 서비스
- `CacheService`: 수동 캐시 작업(`get`, `set`, `update`, `del`, `remember`, `reset`, `close`)을 위한 기본 API입니다. 애플리케이션 shutdown은 같은 `close()` 경로를 호출하며, 이 경로는 `close()` 또는 `dispose()`를 노출하는 custom store로 teardown을 전달하고 동시에 또는 반복해서 호출한 caller가 첫 teardown 완료를 공유하도록 합니다.
- `CacheUpdateError`: [원자 갱신](../guides/atomic-operations.ko.md#원자-갱신)의 안정적인 `CacheUpdateErrorCode` 분류를 제공하는 오류입니다. 관련 reducer, capability, Redis 구조적 타입도 같은 package root에서 export됩니다.

### 데코레이터

`@CacheKey`, `@CacheTTL`, `@CacheEvict`는 method에만 적용할 수 있습니다. Class, field, getter, setter 또는 accessor에 적용하면 metadata를 등록하기 전에 해당 decorator 이름과 method 전용이라는 조건을 밝히는 동기 오류가 발생합니다. Controller 수준 기본값은 지원하지 않으므로 각 HTTP handler method에 decorator를 적용하세요.

- `@CacheTTL(seconds)`: 특정 핸들러의 TTL을 설정합니다.
- `@CacheKey(key)`: 특정 핸들러의 custom cache key 또는 key factory를 설정합니다.
- `@CacheEvict(key)`: 성공적인 non-GET controller handler가 완료된 뒤 `CacheInterceptor`가 소비하는 HTTP route metadata를 저장합니다. 임의의 service call을 intercept하지 않습니다.
- `cacheRouteMetadataKey`, `getCacheKeyMetadata(...)`, `getCacheTtlMetadata(...)`, `getCacheEvictMetadata(...)`: 캐시 데코레이터 metadata key를 다시 구현하지 않고 cache decorator metadata를 검사해야 하는 first-party interceptor 통합, 진단, 고급 tooling을 위해 공개된 low-level metadata helper입니다.

`getCacheEvictMetadata(...)`는 metadata가 없으면 `undefined`를 반환하고, `''`는 유효한 대상으로 보존합니다. 배열 입력은 등록할 때와 읽을 때 각각 복사하며 빈 문자열 원소도 유지합니다.

### 인터셉터
- `CacheInterceptor`: 자동 GET 응답 캐싱을 처리하고 non-GET HTTP handler에서 `@CacheEvict(...)` metadata를 소비합니다.

### 저장소와 status helper
- `MemoryStore`, `RedisStore`: 내장 store 구현입니다.
- `CACHE_OPTIONS`, `CACHE_STORE`: 패키지 내부와 custom composition에서 사용하는 DI 토큰입니다.
- `createCacheManagerPlatformStatusSnapshot(...)`, `createCacheManagerPlatformDiagnosticIssues(...)`: 플랫폼 status와 diagnostic helper입니다.
