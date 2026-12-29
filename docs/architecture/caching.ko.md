# 캐시 계약

<p><a href="./caching.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 문서는 `@fluojs/cache-manager`, `@fluojs/http`, 그리고 선택적인 Redis 저장소 경로 전반의 현재 캐시 계약을 정의합니다.

패키지 API 시그니처, 필수 예제, 기본값, 오류 코드는 [cache-manager 문서](../../packages/cache-manager/docs/README.ko.md)가 소유하며 [원자 갱신](../../packages/cache-manager/docs/guides/atomic-operations.ko.md#원자-갱신)도 포함합니다. 이 아키텍처 문서는 별도 API 권위가 아니라 그 조합을 설명합니다.

## 모듈 및 저장소 모델

`rememberCacheErrors`의 API 소유자는 [remember 저장소 오류 정책](../../packages/cache-manager/docs/guides/store-errors.ko.md#remember-저장소-오류-정책)입니다. `'throw'`가 기본이며 생략/`undefined`도 같은 의미입니다. `'bypass'`는 `remember` 내부 store 읽기·쓰기 실패만 격리합니다. 다른 untyped 값은 구성 오류이며 `forRoot`는 등록 시, 동기·비동기 `forRootAsync` factory는 결과 resolve 시 검증합니다.

| 표면 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 모듈 진입점 | 애플리케이션은 `CacheModule.forRoot(...)`로 캐시 지원을 등록합니다. 공개 옵션에는 `store`, `ttl`, opt-in `ttlJitter`, `httpKeyStrategy`, `principalScopeResolver`, top-level `keyPrefix`, `redis`, opt-in `observer`, `global`이 포함됩니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/module.ts` |
| 비동기 모듈 진입점 | `CacheModule.forRootAsync({ inject, useFactory, global? })`는 동일한 공개 옵션을 injected factory로 해석하고 `forRoot(...)`와 같은 기본값으로 정규화합니다. Inject한 토큰은 모듈을 생성하는 container에서 사용할 수 있는 bootstrap runtime provider 또는 globally visible module export에서 해석되며, parent-local provider와 일반 sibling/parent export는 보이지 않습니다. Factory는 cache provider가 처음 resolve될 때 등록마다 한 번 실행되고, factory가 reject되면 부분 설정된 cache provider를 등록하지 않고 bootstrap이 실패합니다. Module metadata는 factory 실행 전에 확정되므로 모듈 가시성은 등록 호출의 `global`이 결정하고 factory 결과의 `global` 값은 무시됩니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/module.ts` |
| 캐시 서비스 | `CacheService`는 `get`, `set`, `update`, `remember`, `del`, `reset`과 공개 `close()` teardown 경계를 제공하는 직접 애플리케이션 캐시 파사드입니다. | `packages/cache-manager/src/service.ts` |
| HTTP 통합 | `CacheInterceptor`는 GET read-through 캐싱을 수행하고 non-GET controller handler 이후 `@CacheEvict(...)` metadata를 소비합니다. 이 decorator는 해당 HTTP pipeline 밖의 임의 service method를 intercept하지 않습니다. | `packages/cache-manager/src/decorators.ts`, `packages/cache-manager/src/interceptor.ts` |
| 메모리 저장소 | `MemoryStore`는 캐시 엔트리를 프로세스 내부에 보관하고, 접근 시점에 만료를 지연 정리하며, 가장 오래된 키부터 제거하면서 라이브 엔트리를 `1,000`개로 제한합니다. | `packages/cache-manager/src/stores/memory-store.ts` |
| Redis 저장소 | `RedisStore`는 JSON 직렬화된 엔트리를 prefix가 붙은 키 공간에 저장하고, 일반 양수 TTL `set` 쓰기에는 `EX`, update에는 절대 만료 `PXAT`를 사용하며, 설정된 prefix를 scan해서 reset을 수행합니다. Opt-in atomic mode는 reset 후 namespace epoch를 남깁니다. | `packages/cache-manager/src/stores/redis-store.ts` |
| Redis client 통합 | `redis.client`는 직접 전달한 `RedisCompatibleClient`를 받고 `@fluojs/redis`를 load하지 않은 채 가장 높은 우선순위를 가지며, 해당 client의 lifecycle은 애플리케이션이 소유합니다. 이 값이 없으면 cache module이 `@fluojs/redis`를 선택적으로 load하고 기본 또는 `redis.clientName` raw-client token을 해석합니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/module.ts` |
| Redis namespace 소유권 | Top-level `keyPrefix`는 기본값이 `fluo:cache:`이고 모든 Redis key와 `reset()` scan 범위를 제한합니다. 비어 있지 않은 prefix의 Redis glob metacharacter는 `SCAN` 전에 escape되어 prefix가 literal로 match됩니다. 빈 prefix는 wildcard scan을 비활성화하고 reset을 현재 `RedisStore` 인스턴스가 추적한 key로 제한합니다. | `packages/cache-manager/src/module.ts`, `packages/cache-manager/src/stores/redis-store.ts` |

### 앱 소유 Redis 클라이언트

ioredis `Redis` 인스턴스는 adapter나 type assertion 없이 공개 `RedisCompatibleClient` 계약을 직접 만족합니다. 연결은 앱이 소유하고 종료할 때 닫습니다. 이 경로에는 `@fluojs/redis`가 필요하지 않습니다.

```ts
import Redis from 'ioredis';
import { Module } from '@fluojs/core';
import { CacheModule } from '@fluojs/cache-manager';

const cacheClient = new Redis({ host: 'localhost', port: 6379 });
@Module({
  imports: [CacheModule.forRoot({ store: 'redis', redis: { client: cacheClient } })],
})
export class AppModule {}
```

## 캐시 키 규칙

<!-- fluo:cache-http-key-strategy: default=route+query;route=query-insensitive-opt-in;full=removed -->

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 기본 키 소스 | `@CacheKey(...)`가 없으면 `CacheInterceptor`가 `httpKeyStrategy`에서 키를 계산합니다. | `packages/cache-manager/src/interceptor.ts`, `packages/cache-manager/src/types.ts` |
| 내장 전략 | 지원되는 전략 값은 `'route'`, `'route+query'`, 사용자 정의 함수입니다. 기본값인 `'route+query'`는 path와 정렬된 query string을 사용하며, query-insensitive 응답에만 `'route'`를 설정합니다. | `packages/cache-manager/src/module.ts`, `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/interceptor.ts` |
| 확장 경로 | 애플리케이션은 function-based `httpKeyStrategy` 설정 또는 handler-local `@CacheKey(...)` factory로 key 생성을 커스터마이즈합니다. key 생성만 바꾸기 위해 `CacheInterceptor`를 subclass하는 것은 문서화된 확장 경로가 아닙니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/decorators.ts`, [쿼리 매개변수 기반 캐싱](../../packages/cache-manager/docs/guides/http-caching.ko.md), `packages/cache-manager/README.md` |
| query 정규화 | query를 포함하는 키에서는 디코딩된 매개변수 이름과 각 매개변수의 반복 문자열 값을 프로세스 로케일이나 collation 설정과 무관한 결정적 UTF-16 코드 유닛 순서로 정렬한 뒤 URI 인코딩합니다. 순서만 다른 query string은 동일한 키로 매핑되며, 대소문자, Unicode 정규화 형태, 반복 값의 중복 개수는 구분됩니다. | `packages/cache-manager/src/interceptor.ts` |
| principal 격리 | 내장 키 전략은 요청 path와 resolver scope의 `%`를 `%25`로, `\|`를 `%7C`로 escape하고, path에서는 추가로 `?`를 `%3F`로 escape합니다. Query 구성 요소는 기존 URI 인코딩을 유지합니다. `principalScopeResolver`가 정의된 값을 반환하면 `\|principal:<escaped scope>`를 추가합니다. 사용자 정의 resolver가 없으면 issuer가 있는 인증된 요청은 `\|principal:<URI-encoded issuer>:<URI-encoded subject>`를 추가하고, issuer가 생략되면 `\|principal:<URI-encoded subject>`를 사용하여 빈 문자열을 포함한 모든 명시적 issuer와 구분합니다. Issuer가 없는 principal을 제외하면 `%`, `\|`, `?`가 없는 path와 `%`, `\|`가 없는 scope의 기존 키는 유지됩니다. | `packages/cache-manager/src/interceptor.ts` |
| 명시적 override | `@CacheKey(...)`는 빈 문자열을 포함한 정적 문자열 또는 resolver 함수를 저장할 수 있으며, 해당 핸들러의 계산된 GET 키를 덮어씁니다. Metadata가 없을 때만 설정된 fallback strategy를 선택합니다. | `packages/cache-manager/src/decorators.ts`, `packages/cache-manager/src/interceptor.ts` |

## TTL 및 쓰기 규칙

아래 jitter와 invalid-TTL no-op 규칙은 `set` / `remember` 쓰기 및 HTTP 캐싱에 관한 것입니다. `update`는 TTL 생략 시 live entry의 절대 만료를 보존하고 생성에만 module 기본값을 사용하며, invalid TTL은 `RangeError`로 reject하고 의도적으로 jitter를 적용하지 않습니다. 초에서 밀리초로의 올림과 명시적 삭제 계약은 API 원본을 참고하세요.

`rememberCacheErrors: 'bypass'`는 store `get` 실패를 miss로 처리하고 loader 후 정상 쓰기를 시도합니다. Store `set` 실패는 이미 얻은 값을 반환하며 loader를 재실행하지 않습니다. Loader의 동기 throw/rejection, TTL 준비, jitter random callback 오류와 잘못된 sample은 우회하지 않고 그대로 전파합니다. 같은 서비스의 현재 reset generation에서 정상 miss와 우회한 읽기는 같은 key의 in-flight loader 결과 또는 원래 실패를 공유합니다. 실패가 settle되면 bookkeeping을 해제하고 다음 호출은 다시 로드할 수 있으며 다른 key는 독립적입니다. `get`, `set`, `del`, `reset`, `close`, `update`의 직접 오류 계약은 바뀌지 않습니다.

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 기본 TTL 해석 | `CacheService.set(...)`는 TTL을 `ttlSeconds ?? options.ttl`로 해석하므로 per-call TTL이 지터 계산 전에 우선합니다. | `packages/cache-manager/src/service.ts` |
| Opt-in TTL 지터 | `ttlJitter`를 생략하거나 `undefined`로 설정한 경우에만 지터가 비활성화되며 malformed option value는 module 등록을 실패시킵니다. `CacheService`는 각 양수 resolved TTL에 설정된 bounded ratio와 direction을 한 번 적용한 뒤 store로 넘깁니다. 주입된 random sample이 유한한 `[0, 1]` 범위를 벗어나면 write를 거부합니다. 모든 effective TTL은 선택한 direction bound 안에서 양수이자 유한하게 유지되며 JavaScript의 가장 작은 양수 또는 가장 큰 유한값에서만 포화됩니다. Memory, Redis, custom store는 모두 동일한 effective TTL을 받습니다. | `packages/cache-manager/src/service.ts`, `packages/cache-manager/src/ttl-jitter.ts` |
| 쓰기 비활성화 | TTL이 유한하지 않거나 `0`보다 작으면 캐시 쓰기를 수행하지 않습니다. | `packages/cache-manager/src/service.ts` |
| 무기한 엔트리 | `ttl: 0`은 만료 없음 의미입니다. 메모리 저장소는 이런 엔트리에 `expiresAt`을 두지 않고, Redis 저장소는 `EX` 없이 기록합니다. | `packages/cache-manager/src/service.ts`, `packages/cache-manager/src/stores/memory-store.ts`, `packages/cache-manager/src/stores/redis-store.ts` |
| GET 전용 응답 캐싱 | `CacheInterceptor`는 `GET` 요청에 대해서만 read-through 캐싱을 수행합니다. GET이 아닌 요청은 캐시 읽기와 쓰기를 건너뜁니다. | `packages/cache-manager/src/interceptor.ts` |
| 캐시 가능한 응답 형태 | 인터셉터는 나중에 재생할 수 있는 성공한 GET 결과만 캐싱합니다. 핸들러가 `undefined`, `SseResponse`, 2xx가 아닌 status, 이미 커밋된 응답을 반환한 경우 캐싱하지 않습니다. | `packages/cache-manager/src/interceptor.ts` |
| read-through 중복 제거 | `CacheService.remember(...)`는 key별 in-flight promise 맵으로 동시 miss를 중복 제거하며, 그 범위는 하나의 `CacheService` 인스턴스입니다. `CacheInterceptor`는 동시 GET miss를 합치지 않으며 각 miss가 handler를 호출합니다. | `packages/cache-manager/src/service.ts`, `packages/cache-manager/src/interceptor.ts` |

## 원자 갱신 조정

`update`는 순수한 단일 key 갱신이며 원본 load 합치기, 도메인 트랜잭션, 분산 락이 아닙니다. 두 내장 store 모두 store별 key별 FIFO로 update를 대기시키며 독립 key는 동시에 진행합니다. Memory의 `local-process` 범위는 facade들이 공유하는 하나의 store 인스턴스이며 프로세스의 모든 store가 아닙니다. 선택적 `atomicUpdate`가 없는 custom store도 유효하지만 이 API는 `unsupported`로 거부하며 read/modify/write fallback을 추론하지 않습니다.

Redis에는 cache 측의 명시적 `redis.atomicUpdates: true`(또는 `RedisStoreOptions.atomicUpdates`), compatible raw client의 격리 `duplicate(...)`, Redis >=6.2, 비어 있지 않은 앱 namespace가 필요합니다. Standalone/single-primary 트랜잭션이 지원 범위이며 Cluster 지원은 주장하지 않습니다. WATCH는 data, namespace epoch, key 무효화 identity를 관찰합니다. 일반 쓰기 경합은 reducer를 재실행할 수 있지만 삭제/reset/만료는 오래된 작업을 거부합니다. Namespace의 모든 참여자가 opt-in해야 합니다. `del`과 `{ action: 'delete' }` update는 key가 없어도 한 트랜잭션에서 UUID marker를 쓰고 data를 삭제합니다. Reset은 epoch 하나를 보존하고 marker를 포함한 다른 namespace key를 SCAN합니다. 작업 전용 연결은 재접속하지 않으며, 연결이 끊기면 WATCH 없는 새 연결에서 commit하지 않고 원래 client 오류를 전파합니다. 공유 client의 재접속 정책은 유지됩니다.

API 원본에 NUL로 시작하는 예약 metadata key와 persistent 비용이 정의되어 있습니다. Reset 후 epoch 하나, reset 전까지 서로 다른 삭제 key마다 marker 하나가 남습니다. Metadata를 외부에서 수정하거나 eviction하면 안 되며 failover durability는 보장하지 않습니다. SCAN reset은 분산 전역 snapshot이 아니고 원격 reset 시작 후 시작한 update를 전역으로 차단하지 않습니다.

Service는 삭제, reset, close 경계에 걸쳐 수용된 reducer와 queued update를 추적합니다. Reset/close는 작업 전체와 격리 연결 정리를 drain하며, 취소를 무시하는 reducer는 이 drain을 무기한 붙잡을 수 있습니다. Reducer 안에서 중첩 same-key update나 reset/close를 await하지 마세요. Reset과 경합하는 update는 `invalidated`로 거부될 수 있으므로 reset을 await한 뒤 새로 시작하세요. Dispatch 전 abort는 commit을 막지만 Redis EXEC dispatch 후 취소는 커밋된 트랜잭션을 되돌릴 수 없습니다. 완료를 기다려야 하며 `del`은 이때도 무효화 순서를 안전하게 유지합니다.

Custom capability는 무효화를 동기적으로 등록하고 I/O/reducer 작업 전에 선택적 `CacheStoreUpdateOptions.admission`을 await합니다. Cache-manager는 격리 트랜잭션 client를 소유하고 disconnect하며, 공유 raw ioredis client는 [`@fluojs/redis`](../../packages/redis/docs/guides/clients.ko.md#원시-클라이언트-접근-raw-client-access) 또는 앱 소유로 남습니다. `remember` loader 합치기 범위나 Redis 패키지 runtime API를 변경하는 것은 아닙니다.

근거: [update 타입](../../packages/cache-manager/src/atomic-update.ts), [service lifecycle](../../packages/cache-manager/src/service.ts), [memory](../../packages/cache-manager/src/stores/memory-store.ts), [Redis](../../packages/cache-manager/src/stores/redis-store.ts), [단위/lifecycle 테스트](../../packages/cache-manager/src/cache-update.test.ts), [앱 consumer](../../packages/cache-manager/src/cache-update.consumer.test.ts), [native Redis 테스트](../../packages/cache-manager/test/redis-update.native.test.ts). [API 원본의 명령](../../packages/cache-manager/docs/guides/atomic-operations.ko.md#원자-갱신)은 workspace 테스트와 Docker `redis:7.4-alpine` suite를 구분하며 링크가 실행 기록을 뜻하지는 않습니다.

## 무효화 규칙

Bypass에서도 pending read, loader, write와 겹친 같은 generation의 `del` 무효화를 유지합니다. 값을 변경한 뒤 실패한 store 쓰기도 필요한 stale-write 삭제를 수행하고 삭제 실패는 전파합니다. Reset/close 이전 loader의 늦은 저장을 억제하며 이전 generation의 정리로 reset 이후 새 값을 삭제하지 않습니다. Reset/close는 이미 시작된 store 작업을 drain하고 이후 store 수용 순서를 유지하지만, 아직 store 작업에 진입하지 않은 origin loader를 기다리는 보장은 없습니다. Lifecycle 실패는 우회하지 않으며 반복 close는 첫 teardown 완료/실패를 공유합니다.

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 데코레이터 경로 | `@CacheEvict(...)`는 단일 키, 키 목록, 또는 resolver 함수를 HTTP route metadata로 저장합니다. 이 metadata는 non-GET controller handler에서 `CacheInterceptor`만 소비하며, service method와 그 밖의 non-HTTP call path는 `CacheService.del(...)` 또는 다른 명시적 애플리케이션 경로로 무효화해야 합니다. | `packages/cache-manager/src/decorators.ts`, `packages/cache-manager/src/interceptor.ts` |
| eviction 시점 | GET이 아닌 handler에서는 downstream handler가 성공하고 response writer가 commit을 확인한 뒤에만 eviction이 실행됩니다. Writer reject, commit 확인 없이 settle된 writer, 또는 commit 전 request abort는 지연 eviction을 취소하므로 shutdown과 disconnect에서도 이전 cached read를 유지합니다. `response.send(...)`를 호출하지 않고 commit하는 adapter 경로도 bounded 5초 fallback을 유지하지만, deadline에 `response.committed`가 이미 commit을 확인한 경우에만 eviction을 실행합니다. 확인되지 않은 response는 취소하므로 경과 시간만으로 이후의 실패한 commit보다 먼저 cache를 삭제하지 않습니다. Fallback timer는 Node.js에서 unref되고 writer가 settle되면 clear됩니다. | `packages/cache-manager/src/interceptor.ts`, `packages/cache-manager/src/deferred-eviction.ts` |
| 실패 격리 | `safeGet`, `safeSet`, `safeDel`은 저장소 오류를 삼킵니다. 캐시 실패가 다른 정상 핸들러를 실패시키지 않습니다. | `packages/cache-manager/src/interceptor.ts` |
| 진행 중 로드 무효화 | `CacheService.del(...)`은 아직 로딩 중인 키를 표시하여, 같은 로드 주기 중 무효화된 키가 `remember(...)`에 의해 다시 채워지지 않도록 합니다. | `packages/cache-manager/src/service.ts` |
| 저장소 작업 동시성 | 일반적인 `get`, `set`, `del` store 호출은 동시에 실행되므로 한 키의 느린 store 호출이 관련 없는 키를 지연시키지 않습니다. `reset()`과 저장소 teardown은 배타적으로 실행됩니다. 이후 store 호출을 대기시키고, 이미 시작된 호출이 종료되기를 기다린 뒤 단독으로 실행됩니다. | `packages/cache-manager/src/store-operation-scheduler.ts`, `packages/cache-manager/src/service.ts` |
| 전체 reset | `CacheService.reset()`은 내부 reset version을 증가시키고, 진행 중/대기 중인 load bookkeeping과 진행 중 무효화 마커를 지운 뒤, 하위 저장소를 reset합니다. | `packages/cache-manager/src/service.ts` |
| 저장소 teardown | 애플리케이션 종료 중 `CacheService`는 custom store의 `close()` hook을 호출하며, `close()`가 없는 기존 `dispose()` 전용 store도 호환됩니다. 새 resource-owning store는 socket, pool, timer 또는 기타 외부 handle을 해제하도록 `close()`를 구현해야 합니다. 동시에 또는 반복해서 호출한 service/lifecycle close는 실패를 포함한 첫 teardown promise를 공유하므로, 하나의 authoritative completion boundary 뒤에서 teardown이 한 번만 실행됩니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/service.ts` |
| teardown 소유권 diagnostic | `createCacheManagerPlatformStatusSnapshot(...)`은 store 분류만이 아니라 teardown 책임에서 `storeOwnershipMode`를 해석합니다. 메모리와 custom store는 `CacheService`가 lifecycle teardown 전달을 소유하므로 기본적으로 `framework`입니다. Redis는 `CacheService`에 대해 `external`로 유지됩니다. `@fluojs/redis`를 통해 해석된 client는 해당 integration이 lifecycle을 소유하고, `redis.client`로 직접 전달한 client는 애플리케이션이 lifecycle을 소유합니다. 명시적인 `storeOwnershipMode`는 store 기본값보다 우선합니다. | `packages/cache-manager/src/status.ts`, `packages/cache-manager/src/service.ts` |

## 관찰 규칙

`update`는 기존 `CacheObservation` event를 내보내지 않습니다. 아래 taxonomy는 그대로이며 update 실패는 직접 호출자에게 전달됩니다.

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| opt-in seam | `CacheModule.forRoot(...)`가 `observer`를 받지 않으면 cache operation 관찰은 비활성화됩니다. 옵션이 없으면 `CacheService`는 관찰 작업 없이 기존 경로를 실행합니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/module.ts`, `packages/cache-manager/src/service.ts` |
| 프라이버시 경계 | `CacheObservation`은 `operation`, `outcome`, `durationMs`만 전달합니다. cache key, 캐시된 값, loader 결과, error 객체는 observer로 전달되지 않습니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/service.ts` |
| operation taxonomy | `operation`은 `get`, `set`, `del`, `remember`, `reset`, `close` 중 하나입니다. `remember`는 호출당 한 번 보고되며 내부 read는 별도 `get`으로 보고되지 않습니다. | `packages/cache-manager/src/service.ts` |
| outcome 분류 | `CacheObservation`은 discriminated union으로, `get`과 `remember`에는 `hit`, `miss`, `error`만 허용하고 `set`, `del`, `reset`, `close`에는 `success`, `error`만 허용합니다. 오류 없는 miss/합류는 `miss`, 캐시 hit는 `hit`입니다. 자신의 읽기 또는 공유 load의 쓰기를 우회한 호출은 값이 resolve되어도 `error`를 한 번 보고하며, 둘 다 실패해도 중복 보고하지 않습니다. 다른 caller의 읽기 오류는 전파하지 않고 내부 `get`/`set` event도 추가하지 않습니다. | `packages/cache-manager/src/types.ts`, `packages/cache-manager/src/service.ts` |
| timing | `durationMs`는 런타임의 monotonic `performance.now()` clock으로 store queue 직렬화를 포함한 전체 `CacheService` 작업을 측정합니다. | `packages/cache-manager/src/service.ts` |
| 실패 격리 | observer 오류는 삼켜집니다. throw된 error나 rejected promise는 캐시 결과를 바꾸지 않고 unhandled rejection으로도 노출되지 않으며, cache 작업은 observer 작업을 await하지 않습니다. | `packages/cache-manager/src/service.ts` |
| HTTP fail-soft 상호작용 | `CacheInterceptor`는 여전히 store 실패를 삼켜서 캐시 오류가 정상 핸들러를 실패시키지 않도록 하며, 그 실패는 `error` observation으로 운영자에게 노출됩니다. | `packages/cache-manager/src/interceptor.ts`, `packages/cache-manager/src/service.ts` |
| metrics 독립성 | observer는 `@fluojs/metrics`와 독립적입니다. 애플리케이션은 이미 운영 중인 metrics backend에 observation을 연결합니다. | [캐시 작업 관찰](../../packages/cache-manager/docs/guides/observability.ko.md), `packages/cache-manager/README.md` |

## 제약 사항

- 기본 메모리 저장소는 프로세스 로컬이며 클러스터 안전하지 않습니다. 다중 인스턴스 배포는 Redis 저장소나 다른 공유 custom store가 필요합니다.
- `redis.client`로 compatible client를 직접 전달하면 Redis 저장소에 `@fluojs/redis`가 필요하지 않습니다. 직접 전달한 client는 애플리케이션이 소유하며 애플리케이션이 시작하고 닫아야 합니다.
- Redis 저장소 값은 `RedisStore`가 `JSON.stringify(...)`와 `JSON.parse(...)`를 사용하므로 JSON 호환 형태여야 합니다.
- 캐시 무효화는 키 기반만 지원합니다. 기본 계약은 interceptor 계층에서 tag 기반이나 wildcard 무효화를 제공하지 않습니다.
- 메모리 저장소의 TTL 강제는 타이머 기반이 아니라 접근 기반의 lazy 방식입니다.
- TTL 지터는 양수 만료 시점만 분산합니다. Distributed locking, refresh-ahead caching, cross-instance stampede coordination을 제공하지 않으며 `ttl: 0`과 invalid TTL 의미를 보존합니다.
- 캐시 관찰은 operation 단위로만 제공됩니다. 이 계약은 key별 metric, cardinality를 가지는 label, store 내부 counter를 노출하지 않습니다.
- 캐시 패키지는 `CacheStore` 인터페이스로 확장을 정의합니다. custom store는 `get`, `set`, `del`, `reset`을 구현해야 하며, 리소스를 소유하는 store는 optional `close()` 또는 `dispose()` teardown도 구현하는 것이 좋습니다.
