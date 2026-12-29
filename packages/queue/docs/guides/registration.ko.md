# 이름 있는 Redis 클라이언트

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

<a id="일반적인-패턴"></a>

`clientName`을 생략하면 애플리케이션의 기본 `@fluojs/redis` 클라이언트를 계속 사용합니다. 큐가 기본 Redis 대신 다른 연결을 사용해야 한다면 `RedisModule.forRoot({ name, ... })`로 등록한 이름을 `clientName`에 지정하세요.

```typescript
QueueModule.forRoot({ clientName: 'jobs' })
```

`@fluojs/queue`는 애플리케이션 부트스트랩 중 해당 Redis 클라이언트를 조회한 뒤 BullMQ용으로 큐가 소유하는 duplicate 연결을 만듭니다. 공유 `@fluojs/redis` 클라이언트의 소유권은 `RedisModule`에 남아 있으며, Queue는 자신이 만든 BullMQ duplicate 연결만 닫습니다. 이 duplicate 연결은 BullMQ Worker가 요구하는 `maxRetriesPerRequest: null` 설정으로 구성되어 시작 동작이 BullMQ의 실제 런타임 제약과 일치합니다.

`QueueModule.forRoot({ global: false })`를 사용하면 각 queue 등록은 해당 `QueueModule.forRoot(...)` 호출을 가져온 동일한 module tree에서 도달할 수 있는 worker만 탐색합니다. 서로 다른 scoped queue feature module은 서로 분리된 상태를 유지하며, Redis client provider도 같은 module tree 안에서 도달 가능해야 합니다.

### 범위가 지정된 Queue 등록

애플리케이션이 non-global queue 등록을 둘 이상 가져오면 명시적인 `scope`를 사용하세요. Scope 이름은 trim되며, 비어 있으면 안 되고, 컴파일된 module graph 안에서 고유해야 합니다. 호환되는 중복 package 사본은 default/scoped queue token과 registration-context marker를 공유하므로 `QueueModule.forRoot({ global: false })`를 두 번 가져오는 duplicate default scoped registration이나 `QueueModule.forRoot({ global: false, scope: 'jobs' })`를 두 번 가져오는 duplicate explicit scope는 BullMQ resource 시작 전 bootstrap에서 결정적인 오류로 실패합니다. Ownership은 application 및 scope별로 격리되고 private per-registration state는 process-global이 아닙니다.

Scope는 DI ownership을 격리하지만 Redis에 저장되는 BullMQ queue를 namespace하지는 않습니다. `clientName`은 DI registration을 선택할 뿐 BullMQ backend identity가 아닙니다. 서로 다른 named client가 같은 Redis database와 BullMQ prefix를 가리킬 수 있습니다.

BullMQ backend를 공유하는 scoped registration마다 `ownershipNamespace`를 선언하세요. 이 stable application-supplied 값은 실제 Redis database와 BullMQ prefix topology를 식별하며, 같은 backend의 registration은 `clientName`과 무관하게 같은 값을 사용해야 합니다. 이 값은 validation identity일 뿐 BullMQ key나 prefix를 바꾸지 않습니다.

Queue는 BullMQ resource를 만들기 전에 각 `(ownershipNamespace, jobName)` pair를 검증합니다. 2.x에서 `ownershipEnforcement` 기본값은 `'warn'`이므로, namespace가 없거나 collision이 있어도 diagnostic을 기록하고 startup 동작을 보존합니다. Resource 생성 전에 collision을 거부하려면 registration에 `ownershipEnforcement: 'reject'`를 설정하세요. 빈 namespace는 유효하지 않습니다. 실제로 서로 다른 BullMQ backend에만 서로 다른 namespace를 사용하고, 의도적인 격리가 필요하면 서로 다른 `jobName`을 설정하세요.

```typescript
QueueModule.forRoot({
  clientName: 'orders',
  global: false,
  ownershipNamespace: 'orders-redis-db-0',
  ownershipEnforcement: 'reject',
  scope: 'orders',
})
```

```typescript
import { Inject, Module } from '@fluojs/core';
import { getQueueToken, QueueModule, type Queue } from '@fluojs/queue';

const EMAIL_QUEUE = getQueueToken('email');

@Inject(EMAIL_QUEUE)
export class EmailPublisher {
  constructor(private readonly queue: Queue) {}
}

@Module({
  imports: [QueueModule.forRoot({ global: false, scope: 'email' })],
  providers: [EmailPublisher, EmailWorker],
})
export class EmailQueueModule {}
```

애플리케이션에 기본 queue 등록이 하나뿐이면 `scope`를 생략하세요. Producer는 기본 등록에 `getQueueToken()`, scoped registration에 `getQueueToken(scope)`을 주입해 각 feature module이 자신의 좁은 `Queue` facade를 resolve하도록 합니다. `QUEUE`, `QueueLifecycleService`, `getQueueLifecycleServiceToken(scope)`은 producer recipe가 아니라 integration·compatibility 경계로 남습니다.

### 부트스트랩 및 종료 수명 주기

Queue는 애플리케이션 부트스트랩 중 worker를 탐색하고 Queue가 소유하는 BullMQ 리소스를 만들지만, BullMQ worker processor는 runtime이 전체 애플리케이션 bootstrap/readiness sequence 완료를 표시한 뒤에만 시작합니다. 다른 `onApplicationBootstrap()` hook에서 enqueue한 job은 Queue 서비스가 초기화된 뒤에는 받을 수 있으며, processor는 뒤에 실행되는 async bootstrap hook이나 애플리케이션 readiness보다 앞서 실행되지 않고 bootstrap-ready handoff 이후 실행됩니다. Queue status는 해당 BullMQ processor가 실제로 시작될 때까지 degraded readiness를 보고합니다. Processor 시작에 실패하면 lifecycle이 `failed`로 이동하고, status snapshot은 worker를 ready로 숨기지 않고 실패를 노출합니다.

애플리케이션 종료가 시작되면 Queue는 상태를 `stopping`으로 바꾸고 새 enqueue를 거부한 다음 Queue 소유 worker/queue/connection을 닫고 pending dead-letter write의 drain을 시도합니다. Queue가 각 pending dead-letter write를 기다리는 시간은 최대 `5_000ms`입니다. 이 대기가 timeout되면 Queue는 timeout을 기록하고 해당 write를 pending count에서 제외한 뒤, record가 Redis에 도달했다는 보장 없이 종료를 계속합니다. Queue는 graceful worker close와 필요한 경우의 force-close attempt에 각각 최대 `workerShutdownTimeoutMs`를 적용합니다. 어느 close phase든 실패하거나 timeout되면 Queue는 실패를 기록하고 남은 queue, connection, dead-letter cleanup을 계속하므로 unresolved BullMQ force-close가 애플리케이션 종료를 무기한 막을 수 없습니다.
