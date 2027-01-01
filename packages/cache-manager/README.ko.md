# @fluojs/cache-manager

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo:cache-http-key-strategy: default=route+query;route=query-insensitive-opt-in;full=removed -->

메모리(Memory), Redis, custom store 어댑터를 지원하는 fluo 애플리케이션용 범용 캐시 관리 패키지입니다. 데코레이터 기반의 HTTP 응답 캐싱과 프로그래밍 방식의 애플리케이션 레벨 캐시 API를 모두 제공합니다.

<a id="사용-시점"></a>

## 개요

- 비용이 많이 드는 데이터베이스 쿼리나 외부 API 응답을 캐싱하고 싶을 때 사용합니다.
- GET 응답을 캐싱하여 HTTP 성능을 향상시키고 싶을 때 적합합니다.
- 여러 인스턴스 간에 캐시 상태를 공유해야 할 때(Redis 사용) 사용합니다.
- "Remember" 패턴(값이 없으면 조회 후 캐싱)을 간편하게 구현하고 싶을 때 사용합니다.

## 설치

```bash
npm install @fluojs/cache-manager
```

`@fluojs/cache-manager`는 Node.js `^24.11.0 || ^26.0.0`을 지원하며, 공통 memory/custom-store root에 Node 설치 제약을 두지 않도록 `engines.node`를 생략합니다. Redis mode는 선택한 client의 runtime 요구사항을 따릅니다. 이 metadata 변경은 모든 store의 Workers 지원을 보장하거나 Node 지원 버전을 확장하지 않습니다.

root `@fluojs/cache-manager` import는 memory-only 설치에서도 안전합니다. Redis client는 Redis 저장소 경로를 명시적으로 선택할 때만 필요합니다.

Lifecycle이 관리되는 `@fluojs/redis` client로 Redis 기반 캐싱을 사용하는 경우:

```bash
npm install @fluojs/cache-manager @fluojs/redis ioredis
```

대신 애플리케이션이 소유하는 compatible client를 `redis.client`로 직접 전달할 수 있습니다. 이 경로에는 `@fluojs/redis`가 필요하지 않습니다. 필수 `get`, `set`, `del`, tuple-returning `scan` operation을 제공하는 client package를 설치하고, 해당 client는 애플리케이션 lifecycle에서 닫으세요.

## 빠른 시작

기존 HTTP 앱에 추가하는 controller/module fragment입니다. `AppModule`을 시작하는 entrypoint와 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따르세요. 애플리케이션 레벨 예제의 `fetchUserProfile`은 소비자가 구현하는 조회 함수입니다.

### HTTP 응답 캐싱

`CacheModule`을 등록하고 컨트롤러에 `CacheInterceptor`를 사용합니다.

내장 메모리 경로는 기본적으로 안전한 상한을 갖습니다. `ttl`을 생략하면 fluo는 기본 TTL 300초를 적용하고, 메모리 저장소의 live 엔트리가 1,000개를 넘으면 가장 오래된 키부터 제거합니다.

`store` 옵션은 `'memory'`, `'redis'` 또는 custom `CacheStore` 객체를 받습니다. `store`를 생략하거나 `undefined`로 설정하면 기본 메모리 저장소를 유지합니다. `CacheModule.forRoot(...)`는 등록 중 store를 동기적으로 검증합니다. `'mongo'`처럼 지원하지 않는 문자열은 조용히 메모리로 fallback하지 않고 지원하는 내장 저장소 이름을 안내하는 구성 오류를 던집니다.

```typescript
import { Module } from '@fluojs/core';
import { Controller, Get, UseInterceptors } from '@fluojs/http';
import { CacheModule, CacheInterceptor, CacheTTL } from '@fluojs/cache-manager';

@Controller('/products')
class ProductController {
  @Get('/')
  @UseInterceptors(CacheInterceptor)
  @CacheTTL(60) // 60초 동안 캐싱
  list() {
    return [{ id: 1, name: 'Product A' }];
  }
}

@Module({
  imports: [CacheModule.forRoot({ store: 'memory' })],
  controllers: [ProductController],
})
class AppModule {}
```

### 애플리케이션 레벨 캐싱

`CacheService`를 주입받아 프로그래밍 방식으로 캐시를 관리합니다.

```typescript
import { Inject } from '@fluojs/core';
import { CacheService } from '@fluojs/cache-manager';

@Inject(CacheService)
class UserService {
  constructor(private readonly cache: CacheService) {}

  async getProfile(userId: string) {
    return this.cache.remember(`user:${userId}`, async () => {
      // 캐시에 값이 없을 때만 이 로직이 실행됩니다.
      return fetchUserProfile(userId);
    }, 300); // 5분
  }
}
```

## 핵심 API

`CacheModule.forRoot` · `CacheInterceptor` · `CacheTTL` · `CacheService.remember` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본 HTTP 캐시 키는 쿼리를 포함합니다. 응답이 쿼리에 따라 달라지지 않을 때만 경로 전용 전략을 사용하세요.

## 호환되는 서비스 사본

Cache interception은 complete versioned owner capability를 통해 다른 same-realm `@fluojs/http` 사본의 호환 manual `SseResponse`를 인식합니다. 해당 response를 cache하거나 replay하지 않으며 dispatcher completion은 원래 HTTP 사본의 소유로 유지됩니다.

`CacheService`와 `CacheInterceptor`는 호환 사본 class injection을 지원하며 cache store와 option token은 격리된 상태를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="redis-저장소-사용"></a>[Redis 저장소 사용](./docs/guides/redis-storage.ko.md)
- <a id="원자-갱신"></a>[원자 갱신](./docs/guides/atomic-operations.ko.md)
- <a id="ttl-지터"></a>[TTL 지터](./docs/guides/expiration.ko.md)
- <a id="remember-저장소-오류-정책"></a>[remember 저장소 오류 정책](./docs/guides/store-errors.ko.md)
- <a id="쿼리-매개변수-기반-캐싱"></a>[쿼리 매개변수 기반 캐싱](./docs/guides/http-caching.ko.md)
- <a id="캐시-작업-관찰"></a>[캐시 작업 관찰](./docs/guides/observability.ko.md)
- <a id="비동기-설정"></a><a id="수동-모듈-조합"></a>[비동기 설정](./docs/guides/registration.ko.md)
- <a id="nestjs-캐시-마이그레이션"></a>[NestJS 캐시 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="공개-api-개요"></a><a id="모듈"></a><a id="공개-타입"></a><a id="서비스"></a><a id="데코레이터"></a><a id="인터셉터"></a><a id="저장소와-status-helper"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="캐시-소유권과-reset-범위"></a><a id="메모리-저장소-운영-한계"></a><a id="지연-삭제-시점"></a>[캐시 소유권과 reset 범위 · 메모리 저장소 운영 한계](./docs/concepts/ownership.ko.md)
- [원자적 갱신: 저장소 계약](./docs/atomic-updates.ko.md)

[NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.ko.md)

## 관련 패키지

- `@fluojs/redis`: Lifecycle-managed Redis client를 위한 optional 통합입니다. `redis.client`로 애플리케이션 소유 `RedisCompatibleClient`를 직접 전달하면 필요하지 않습니다.
- `@fluojs/http`: HTTP 인터셉터 및 데코레이터 사용 시 필요합니다.

<a id="예제-소스"></a>

## 예제

- `packages/cache-manager/src/module.test.ts`: 모듈 설정 및 프로바이더 테스트.
- `packages/cache-manager/src/interceptor.test.ts`: HTTP 캐싱 및 삭제 테스트.
- `packages/cache-manager/src/service.ts`: 코어 `CacheService` 구현.
- `packages/cache-manager/src/status.test.ts`: status 및 diagnostic helper 테스트.
- `packages/cache-manager/src/cache-observer.test.ts`: 캐시 관찰 계약 테스트.
