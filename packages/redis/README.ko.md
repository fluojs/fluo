# @fluojs/redis

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 공유 Redis 연결 계층입니다. 기본 app-scoped `ioredis` client와 선택적인 named client를 제공하며, 모두 애플리케이션 lifecycle로 관리됩니다.

<a id="사용-시점"></a>

## 개요

- 캐싱, 큐, 전송률 제한(Throttler) 등 여러 모듈에서 공유할 Redis 연결이 필요할 때.
- 애플리케이션 시작 시 자동 연결, 종료 시 안전한 연결 해제 기능을 원할 때.
- JSON 데이터를 다루기 편한 고수준의 Redis 파사드(Facade)가 필요할 때.

## 설치

```bash
npm install @fluojs/redis ioredis
```

공개 타입과 기본 드라이버에 필요한 `ioredis`는 필수 peer로 유지됩니다. `@fluojs/redis`를 import하거나 `forRoot()`를 호출할 때는 기본 드라이버를 로드하지 않습니다. 패키지 전체의 `engines.node`를 생략해도 지원 런타임이 늘어나지는 않습니다. 호스트가 선택한 드라이버와 그 드라이버에 필요한 네트워크 기능을 지원해야 합니다.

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

## 핵심 API

`RedisModule.forRoot` · `RedisService` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

`forRoot()`는 옵션을 동기 검증합니다. 인증 정보와 TLS 설정은 등록 전에 준비하세요.

## 호환되는 서비스 사본

기본 공개 Redis 서비스 클래스는 호환 사본 class injection을 지원합니다. Named Redis client와 service는 이름별 격리를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="이름-있는-클라이언트"></a><a id="원시-클라이언트-접근-raw-client-access"></a>[이름 있는 클라이언트](./docs/guides/clients.ko.md)
- <a id="옵션-정규화"></a>[옵션 정규화](./docs/reference/options.ko.md)
- <a id="공개-api-개요"></a><a id="핵심-구성-요소"></a><a id="타입"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="일반적인-패턴"></a><a id="수명-주기-소유권"></a>[수명 주기 소유권](./docs/concepts/lifecycle.ko.md)

## 관련 패키지

- `@fluojs/cache-manager`: Redis를 백엔드로 사용하는 캐싱 패키지입니다.
- `@fluojs/queue`: Redis 기반의 분산 작업 큐 패키지입니다.
- `@fluojs/throttler`: Redis 기반의 분산 전송률 제한 패키지입니다.

<a id="예제-소스"></a>

## 예제

- `packages/redis/src/module.test.ts`: 모듈 수명 주기 및 DI 연결 예제.
- `packages/redis/src/public-api.test.ts`: 문서화된 Redis 공개 export를 검증하는 테스트입니다.
- `packages/redis/src/redis-service.ts`: 파사드 구현 및 코덱 로직.
