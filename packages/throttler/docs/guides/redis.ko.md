# Redis 저장소 사용

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./redis.md)

<a id="공통-패턴"></a>

다중 인스턴스 배포 환경에서는 `RedisThrottlerStore`를 사용하여 모든 인스턴스 간에 속도 제한 상태를 공유하세요. Redis 기반 윈도우는 Redis 서버 시간을 기준으로 고정되므로, 애플리케이션 노드 간 시계 오차가 있어도 하나의 공통 reset 경계를 강제합니다.

`RedisThrottlerStore`는 패키지 로컬 구조적 `RedisThrottlerClient` 계약을 받습니다. 이 계약은 `eval(script, numberOfKeys, ...args)` 메서드를 제공하는 Redis command client를 의미합니다. `@fluojs/redis`, `ioredis`, 호환 custom client를 전달할 수 있으며, root `@fluojs/throttler` import가 concrete `ioredis` constructor type에 의존하지 않습니다.

```typescript
import { ThrottlerModule, RedisThrottlerStore } from '@fluojs/throttler';
import { REDIS_CLIENT } from '@fluojs/redis';

// 프로바이더 또는 모듈 팩토리 내부에서
const redisClient = await container.resolve(REDIS_CLIENT);
const redisStore = new RedisThrottlerStore(redisClient);

ThrottlerModule.forRoot({
  ttl: 60,
  limit: 100,
  store: redisStore,
});
```

`ThrottlerStore` 계약을 구현한 객체도 `store` 옵션으로 직접 전달할 수 있습니다. `ThrottlerModule.forRoot(...)`는 요청 처리 전에 custom store가 `consume(...)` 함수를 노출하는지 검증합니다.
