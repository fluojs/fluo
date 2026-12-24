# @fluojs/redis

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

Node.js 지원 범위는 `>=24.0.0 <27`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 공유 Redis 연결 계층입니다. 기본 app-scoped `ioredis` client와 선택적인 named client를 제공하며, 모두 애플리케이션 lifecycle로 관리됩니다.

## 목차

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [일반적인 패턴](#일반적인-패턴)
- [공개 API 개요](#공개-api-개요)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
npm install @fluojs/redis ioredis
```

공개 타입과 기본 드라이버에 필요한 `ioredis`는 필수 peer로 유지됩니다. `@fluojs/redis`를 import하거나 `forRoot()`를 호출할 때는 기본 드라이버를 로드하지 않습니다. 패키지 전체의 `engines.node`를 생략해도 지원 런타임이 늘어나지는 않습니다. 호스트가 선택한 드라이버와 그 드라이버에 필요한 네트워크 기능을 지원해야 합니다.

## 사용 시점

- 캐싱, 큐, 전송률 제한(Throttler) 등 여러 모듈에서 공유할 Redis 연결이 필요할 때.
- 애플리케이션 시작 시 자동 연결, 종료 시 안전한 연결 해제 기능을 원할 때.
- JSON 데이터를 다루기 편한 고수준의 Redis 파사드(Facade)가 필요할 때.

## 빠른 시작

기존 앱에 넣는 모듈/서비스 fragment이며 `localhost:6379`에서 실행 중인 Redis가 필요합니다. `CacheRepository`를 앱 module의 `providers`에 등록하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator·시작 설정을 유지하세요.

### 모듈 등록

`RedisModule.forRoot(options)`는 기본 Redis 클라이언트와 `RedisService` 파사드를 등록하는 지원되는 root entrypoint입니다.

`RedisModule.forRoot(...)`는 옵션을 검증하고 모듈 정의를 동기적으로 반환합니다. NestJS의 `forRootAsync(...)`에서 마이그레이션할 때도 호출 전에 secret, host, TLS 옵션을 확정하세요. 기본적으로 bootstrap 중 중복 등록 검사를 통과한 뒤 클라이언트 provider가 `ioredis`를 로드하고 새 클라이언트를 생성합니다. 드라이버 로딩이나 클라이언트 생성에 실패하면 bootstrap도 실패합니다.

생성자를 직접 선택하려면 `Redis`를 직접 import하고 `clientFactory: (options) => new Redis(options)`처럼 `clientFactory`를 전달하세요. 이 경우 provider는 기본 드라이버를 로드하지 않고 팩토리 결과를 기다립니다. 호출마다 `lazyConnect: true`를 지켜 아직 연결되지 않은 새 `ioredis` 호환 클라이언트를 반환하세요. Fluo는 그 객체를 그대로 주입하고 연결과 종료를 관리합니다.

`RedisModule.forRoot(...)`는 외부에서 만든 client를 채택하지 않습니다. 모듈이 종료될 때 팩토리가 반환한 클라이언트도 닫히므로 기존 클라이언트나 공유 클라이언트를 반환하지 말고 모듈 밖에서 관리하세요.

```typescript
import { Module } from '@fluojs/core';
import { RedisModule } from '@fluojs/redis';

@Module({
  imports: [
    RedisModule.forRoot({
      host: 'localhost',
      port: 6379,
    }),
  ],
})
export class AppModule {}
```

### Redis 서비스 사용

`RedisService`를 주입받아 고수준 작업을 수행하거나, `REDIS_CLIENT`를 통해 원시 `ioredis` 인스턴스를 직접 사용할 수 있습니다.

`RedisService.get()`은 JSON parse를 시도하고 실패하면 raw string을 반환합니다. 누락된 key는 `null`을 반환합니다. `RedisService.set()`은 값을 `JSON.stringify()`로 직렬화하며, 유한한 양의 정수 TTL에는 Redis `EX`를 사용하고 유한한 양의 소수 TTL에는 올림한 밀리초 값으로 `PX`를 사용합니다. TTL을 생략하거나 0 이하 또는 유한하지 않은 값을 전달하면 persistent key를 저장합니다.

```typescript
import { Inject } from '@fluojs/core';
import { RedisService } from '@fluojs/redis';

@Inject(RedisService)
export class CacheRepository {
  constructor(private readonly redis: RedisService) {}

  async saveUser(id: string, user: object) {
    await this.redis.set(`user:${id}`, user, 3600);
  }

  async getUser(id: string) {
    return await this.redis.get(`user:${id}`);
  }
}
```

## 일반적인 패턴

### 수명 주기 소유권

`RedisModule.forRoot(...)` 등록은 각각 새 client를 생성하며, `@fluojs/redis`는 `RedisModule.forRoot({ name, ... })`로 등록한 이름 있는 연결을 포함해 그 client의 lifecycle을 직접 관리합니다. 이 module은 기존 client instance를 채택하지 않습니다. 등록 identity는 애플리케이션 전체에서 유일해야 합니다. 이름 없는 기본 등록은 하나만 허용하고, trim한 각 name도 하나만 허용합니다. 호환되는 중복 package 사본은 exported default/named token identity와 registration marker를 공유하므로 mixed-copy 중복도 Redis client 생성 전 bootstrap에서 거부됩니다. Ownership은 애플리케이션별로 격리되며 private lifecycle/guard token과 기본 `RedisService` constructor token 정책은 유지됩니다.

이름 없는 등록과 `name: 'default'` 등록은 서로 다른 raw client와 파사드를 소유하므로 같은 애플리케이션에서 함께 사용할 수 있습니다. 중복 검사는 진단 라벨이 아니라 각 등록의 raw-client 토큰을 기준으로 합니다. 따라서 이름 없는 등록을 두 번 하거나 trim한 이름이 같은 등록을 두 번 하면 client 생성 전에 거부됩니다.

- 호출자가 옵션을 강제로 캐스팅하더라도 Fluo는 항상 `lazyConnect: true`를 강제하므로, 소켓은 import 시점이 아니라 애플리케이션 bootstrap 중에 열립니다.
- bootstrap 단계에서는 클라이언트가 ioredis `wait` 상태일 때만 lifecycle service가 `connect()`를 호출합니다.
- lifecycle이 소유한 `connect()`와 `quit()` 호출은 package timeout(기본 `10_000` ms)으로 제한되어, Redis 명령이 멈춰도 bootstrap/shutdown이 무기한 대기하지 않습니다. `lifecycle.connectTimeoutMs`와 `lifecycle.quitTimeoutMs`로 재정의할 수 있으며, host process가 의도적으로 무제한 대기를 소유하는 경우에만 `0`을 전달하세요. host timer 한계인 `2_147_483_647` ms를 넘는 시간을 포함해 모든 유한한 0 이상의 값을 지원합니다.
- shutdown 단계에서는 ready/connecting 계열 상태에 `quit()`를 우선 시도해 정상 종료를 노리고, monitoring, wait/종료 전이 상태에서는 `disconnect()`를 직접 사용합니다.
- `quit()`가 실패하거나 timeout되면 Fluo는 `disconnect()` 호출 전에 종료 관측을 시작하고, 비동기적으로 `end`에 도달할 때까지 최대 `10_000` ms를 추가로 기다립니다. 정리가 성공하면 shutdown이 resolve되고, 그렇지 않으면 원래 QUIT 오류 또는 timeout을 다시 던집니다. `quitTimeoutMs: 0`으로 QUIT timeout을 비활성화했어도 QUIT이 reject되면 이 정리 기한이 적용됩니다.

### 옵션 정규화

`RedisModuleOptions`는 최종 `ioredis` 생성자 형태가 아니라 `RedisModule.forRoot(...)`가 받는 caller-facing 입력입니다. 일반 `ioredis` 옵션 중 `lazyConnect`와 `name`을 제외한 필드에 다음 Fluo 전용 필드를 추가합니다.

- `clientFactory`는 해당 등록의 기본 클라이언트 생성자를 대체하는 선택적 팩토리입니다.
- `name`은 Fluo 등록과 해당 DI 토큰을 식별합니다. 이 값은 `ioredis` 생성자 `name`이 되지 않습니다. trim한 각 name은 애플리케이션 전체에서 하나만 등록할 수 있는 ownership identity입니다.
- `global`은 module visibility를 제어합니다. 기본 등록은 `false`로 지정하지 않는 한 global이고, named registration은 항상 scoped이며 `global: true`를 거부합니다.
- `lifecycle`은 Fluo가 소유한 `connect()`와 `quit()` timeout guardrail을 설정합니다.
- `sentinelName`은 입력의 `name` 필드가 Fluo 등록 식별자에 예약되어 있으므로 ioredis Sentinel master name을 별도로 받습니다.

Client 생성 전에 다음 순서로 정규화합니다.

1. 일반 ioredis option에서 `clientFactory`, `name`, `global`, `lifecycle`, `sentinelName`을 분리합니다.
2. 등록 `name`을 trim한 뒤 lifecycle timeout을 정규화하고 검증합니다.
3. 빈 등록 `name`을 거부하고 named registration의 `global: true`를 거부합니다.
4. `sentinelName`이 있으면 ioredis 생성자 `name`으로 매핑해 `RedisClientOptions`를 만듭니다.
5. Provider가 `{ ...clientOptions, lazyConnect: true }`로 client를 생성합니다. 호출자가 type restriction을 우회해 `lazyConnect: false`를 강제로 cast하더라도 마지막 할당이 항상 우선합니다.

따라서 `RedisClientOptions`는 provider factory가 소비하는 정규화된 constructor-facing option을 나타냅니다. 일반 ioredis option과 선택적 Sentinel `name`을 포함하지만 Fluo 전용 field와 caller-controlled `lazyConnect`는 포함하지 않습니다. `forRoot(...)`가 받는 `RedisModuleOptions`와 같은 의미가 아닙니다.

### 이름 있는 클라이언트

하나의 애플리케이션에서 여러 Redis 연결이 필요하면 `RedisModule.forRoot({ name, ...options })`를 사용하세요. `name` 없는 `RedisModule.forRoot(options)`는 기본 `REDIS_CLIENT`와 `RedisService` 별칭을 제공하고, 이름 있는 등록은 `getRedisClientToken(name)`과 `getRedisServiceToken(name)`으로 해석합니다.

- `name`을 생략하면 기본 별칭인 `REDIS_CLIENT` / `RedisService`를 사용합니다.
- `name`을 지정하면 `getRedisClientToken(name)` / `getRedisServiceToken(name)`으로 이름 있는 바인딩을 가져옵니다.
- `default`도 사용할 수 있는 이름입니다. `name: 'default'`와 `name: ' default '`는 동일한 named 토큰을 사용하며, 이름 없는 `REDIS_CLIENT` / `RedisService` 별칭과는 구분됩니다.
- `name`은 Fluo 등록만 식별합니다. ioredis Sentinel master name은 `sentinelName`으로 전달하세요. Fluo는 등록 토큰을 바꾸지 않고 이를 ioredis 생성자 `name` 옵션으로 전달합니다.
- 이름 있는 클라이언트도 기본 클라이언트와 동일한 bootstrap/shutdown 계약을 따르며, `REDIS_CLIENT` / `RedisService` 별칭은 기본 등록에서만 export됩니다.
- 이름은 trim되며, blank 또는 whitespace-only name은 token/component helper에서 거부됩니다.

```typescript
import { Module, Inject } from '@fluojs/core';
import type Redis from 'ioredis';
import {
  getRedisClientToken,
  getRedisServiceToken,
  RedisModule,
  RedisService,
} from '@fluojs/redis';

const ANALYTICS_REDIS = getRedisServiceToken('analytics');
const ANALYTICS_REDIS_CLIENT = getRedisClientToken('analytics');

@Inject(RedisService, ANALYTICS_REDIS, ANALYTICS_REDIS_CLIENT)
export class AnalyticsStore {
  constructor(
    private readonly defaultRedis: RedisService,
    private readonly analyticsRedis: RedisService,
    private readonly analyticsClient: Redis,
  ) {}
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    RedisModule.forRoot({ name: 'analytics', host: 'localhost', port: 6380 }),
    RedisModule.forRoot({ name: 'sentinel-cache', sentinelName: 'mymaster', sentinels: [{ host: 'localhost', port: 26379 }] }),
  ],
  providers: [AnalyticsStore],
})
export class AppModule {}
```

### 원시 클라이언트 접근 (Raw Client Access)

파이프라인이나 Lua 스크립트처럼 복잡한 Redis 명령이 필요한 경우 원시 클라이언트를 직접 주입받아 사용합니다.

이미 `RedisService`를 주입받았다면 `redis.getRawClient()`로 같은 underlying `ioredis` instance에 접근할 수 있습니다.

Raw client는 `duplicate`, `watch`, `multi`를 포함한 full ioredis API를 유지합니다. [`@fluojs/cache-manager` 원자 갱신](../cache-manager/README.ko.md#원자-갱신)은 이 기존 seam을 사용하며, `RedisService`에 `update` 메서드나 Redis module option에 `atomicUpdates`가 추가되는 것은 아닙니다. Cache 등록에서 `redis: { atomicUpdates: true }`로 opt-in하세요. Export된 선택적 `RedisAtomicClient` / `RedisAtomicTransaction` 구조적 타입과 격리 `duplicate(...)` 연결의 소유자는 cache-manager이며, 각 연결을 `finally`에서 disconnect합니다. 공유 주입 raw client는 닫지 않습니다. 이는 lifecycle을 애플리케이션이 소유하는 앱 생성 duplicate와 별개입니다. Redis topology, namespace metadata, TTL, retry, 취소 요건은 연결된 cache API 원본이 소유합니다. 작업 전용 연결은 재접속하지 않으며, 연결이 끊기면 WATCH 없는 새 연결에서 commit하지 않고 원래 client 오류를 전파합니다. 공유 client의 재접속 정책은 유지됩니다.

Redis Pub/Sub은 일반적인 shared-client 재사용의 예외입니다. Redis는 구독한 연결을 subscribe mode로 전환하므로, lifecycle-managed `REDIS_CLIENT`나 `RedisService.getRawClient()` 결과를 publisher와 subscriber로 동시에 사용하지 마세요. `client.duplicate()`로 전용 subscriber 연결을 만들거나 명시적인 `RedisModule.forRoot({ name: 'subscriber', ... })` 등록을 사용하고, 그 연결도 별도 lifecycle owner를 갖게 하세요.

`client.duplicate()`를 사용한다면 그 duplicate는 애플리케이션이 소유합니다. 직접 연결하고, subscribe에 사용하며, 자체 shutdown 경로에서 닫아야 합니다. Subscriber 시작/종료 timeout을 fluo가 소유하게 하려면 named registration을 선호하고 `getRedisClientToken(name)`으로 주입하세요.

```typescript
import { Inject } from '@fluojs/core';
import { REDIS_CLIENT } from '@fluojs/redis';
import type Redis from 'ioredis';

@Inject(REDIS_CLIENT)
export class AdvancedService {
  constructor(private readonly client: Redis) {}

  async executeComplex() {
    return await this.client.pipeline().set('foo', 'bar').get('foo').exec();
  }
}
```

```typescript
import { Inject, Module } from '@fluojs/core';
import { getRedisClientToken, RedisModule } from '@fluojs/redis';
import { RedisPubSubMicroserviceTransport } from '@fluojs/microservices/redis';
import type Redis from 'ioredis';

const COMMAND_REDIS = getRedisClientToken();
const SUBSCRIBER_REDIS = getRedisClientToken('subscriber');

@Inject(COMMAND_REDIS, SUBSCRIBER_REDIS)
export class PubSubTransportFactory {
  constructor(
    private readonly commandClient: Redis,
    private readonly subscriberClient: Redis,
  ) {}

  createTransport() {
    return new RedisPubSubMicroserviceTransport({
      publishClient: this.commandClient,
      subscribeClient: this.subscriberClient,
    });
  }
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    RedisModule.forRoot({ name: 'subscriber', host: 'localhost', port: 6379 }),
  ],
  providers: [PubSubTransportFactory],
})
export class RedisConnectionsModule {}
```

`@Inject(...)`는 클래스의 생성자 토큰만 선언하며 클래스를 등록하지 않습니다. fluo는 명시적 모듈 등록에서 프로바이더를 resolve하므로 `PubSubTransportFactory`는 Redis 등록을 import하는 모듈의 `providers` 배열에 반드시 나열해야 합니다. 어느 모듈에도 나열되지 않은 decorated 클래스는 resolve할 수 없습니다.

## 공개 API 개요

### 핵심 구성 요소
- `RedisModule`: Redis 클라이언트 등록 및 수명 주기 훅을 관리합니다.
- `RedisModule.forRoot(options)`: `name`을 생략하면 기본 Redis 클라이언트와 `RedisService` 파사드를 등록하고, `name`을 제공하면 추가 이름 있는 Redis 클라이언트를 등록합니다. 기본 등록은 기본적으로 global이고, 이름 있는 등록은 scoped입니다. `lifecycle.connectTimeoutMs`와 `lifecycle.quitTimeoutMs`로 Fluo가 소유한 연결 시작/종료 시간을 제한할 수 있습니다.
- lifecycle hook은 `RedisModule.forRoot(...).lifecycle`로만 설정합니다. 내부 lifecycle service는 의도적으로 public API에 포함하지 않습니다.
- `RedisService`: JSON 코덱 지원 및 `get`/`set`/`del` 메서드를 제공하는 파사드입니다.
- `REDIS_CLIENT`: 내부 `ioredis` 인스턴스에 접근하기 위한 DI 토큰입니다.
- `DEFAULT_REDIS_CLIENT_NAME`: 안정적인 기본 Redis client name입니다.
- `getRedisClientToken(name)`: 이름 있는 raw client 토큰 헬퍼입니다. `name`을 생략하면 기본 `REDIS_CLIENT` 토큰을 돌려줍니다.
- `getRedisServiceToken(name)`: 이름 있는 `RedisService` 토큰 헬퍼입니다. `name`을 생략하면 기본 `RedisService` 토큰을 돌려줍니다.
- `getRedisComponentId(name)`: Redis 소비 패키지들이 사용하는 상태/의존성 식별자 헬퍼입니다 (`redis.default`, `redis.cache` 등). 호환성을 위해 `getRedisComponentId()`와 `getRedisComponentId('default')`는 모두 기존 `redis.default` 진단 라벨을 유지합니다. 서로 다른 두 등록이 이 라벨을 공유할 수 있으므로 애플리케이션 전체에서 유일한 등록 키로 사용하면 안 됩니다.
- `createRedisPlatformStatusSnapshot(input)`: Redis 연결 상태를 Fluo 플랫폼 health/readiness 스냅샷으로 변환합니다.

### 타입
- `DefaultRedisModuleOptions`: 이름 없는 기본 Redis 등록이 받는 옵션입니다. 선택적 global alias visibility와 lifecycle timeout control을 포함합니다.
- `NamedRedisModuleOptions`: 추가 이름 있는 Redis 등록이 받는 옵션입니다. 필수 `name`과 scoped lifecycle timeout control을 포함합니다.
- `RedisModuleOptions`: `RedisModule.forRoot(...)`가 받는 caller-facing union입니다. `lazyConnect`와 `name`을 제외한 일반 ioredis option에 Fluo 전용 `clientFactory`, `name`, `global`, `lifecycle`, `sentinelName` field를 결합합니다.
- `RedisClientFactory`: `RedisClientOptions & { lazyConnect: true }`를 받아 `Redis | Promise<Redis>`를 반환합니다.
- `RedisClientOptions`: Fluo가 module-only field를 제거하고 `sentinelName`을 ioredis Sentinel `name`으로 매핑한 뒤의 정규화된 constructor-facing option입니다. Provider는 그 다음 마지막 override로 `lazyConnect: true`를 추가합니다.
- `RedisLifecycleOptions`: Fluo가 소유한 `connect()`와 `quit()` lifecycle command의 timeout을 조정하는 선택적 옵션입니다.
- `PersistencePlatformStatusSnapshot`, `RedisStatusAdapterInput`: status snapshot input/output type입니다.

## 관련 패키지

- `@fluojs/cache-manager`: Redis를 백엔드로 사용하는 캐싱 패키지입니다.
- `@fluojs/queue`: Redis 기반의 분산 작업 큐 패키지입니다.
- `@fluojs/throttler`: Redis 기반의 분산 전송률 제한 패키지입니다.

## 예제 소스

- `packages/redis/src/module.test.ts`: 모듈 수명 주기 및 DI 연결 예제.
- `packages/redis/src/public-api.test.ts`: 문서화된 Redis 공개 export를 검증하는 테스트입니다.
- `packages/redis/src/redis-service.ts`: 파사드 구현 및 코덱 로직.
## 호환되는 서비스 사본

기본 공개 Redis 서비스 클래스는 호환 사본 class injection을 지원합니다. Named Redis client와 service는 이름별 격리를 유지합니다.
