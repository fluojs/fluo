# NestJS Queue Worker에서 마이그레이션

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./nestjs-migration.md)

NestJS queue integration에서 이동하는 consumer는 metadata 기반 processor discovery를 fluo의 명시적 module 및 worker 계약으로 바꿔야 합니다. 이는 compatibility mode가 아니라 source migration입니다.

1. Backing Redis client를 `RedisModule.forRoot(...)`로 등록한 뒤 queue를 소유하는 module graph에서 `QueueModule.forRoot(...)`를 import합니다. NestJS async-module shape를 복사하거나 Queue가 environment configuration을 암묵적으로 읽을 것이라고 기대하지 마세요.
2. `@Processor(...)`, `@Process(...)` 또는 그 밖의 NestJS/Bull provider metadata를 TC39 표준 class decorator인 `@QueueWorker(JobClass, options?)`로 바꿉니다. 각 worker는 호출 가능한 `handle(job)` 메서드를 노출해야 합니다.
3. Decorated worker class를 singleton으로 `@Module({ providers: [...] })`에 추가합니다. Queue는 compiled provider/controller registration을 scan하며, `@Injectable()` metadata, emit된 constructor type, 임의로 import된 class는 scan하지 않습니다. Constructor dependency는 `@Inject(...)`로 명시적으로 선언합니다.

**각 job class와 실제 `jobName`은 worker 하나만 소유합니다.** Queue는 BullMQ resource를 만들기 전에 bootstrap 중 singleton 중복 등록을 거부하며, provider discovery 순서와 무관합니다. 마이그레이션하는 NestJS `@Process(...)` handler마다 별도 job class와 `jobName`을 부여하거나, 여러 handler를 worker 하나의 `handle(job)` 뒤로 통합하세요.

4. Worker가 queue registration에서 도달 가능하도록 유지합니다. 기본 global `QueueModule.forRoot()`는 compiled application graph 전체의 singleton worker를 discovery할 수 있습니다. `global: false`에서는 authored imports/exports를 통해 해당 registration에 도달할 수 있는 module로 discovery가 제한되며, 일치하는 Redis provider도 같은 module tree에서 도달 가능해야 합니다.
5. Processor뿐 아니라 producer도 변환합니다. `@InjectQueue('name')`과 `queue.add('job', payload)`를 `@Inject(getQueueToken(scope?))`, `Queue` facade 의존성, `queue.enqueue(new JobClass(...))`로 바꿉니다. Queue에는 name과 payload를 받는 producer signature가 없으며, plain payload object는 constructor가 `Object`이므로 등록된 JobClass worker를 식별할 수 없습니다.
6. Queue lifecycle ownership과 중복되는 worker 소유 start/stop hook을 제거합니다. Queue는 application bootstrap 중 resource를 만들고 application bootstrap-ready handoff 이후에만 BullMQ processor를 시작하며, shutdown이 시작된 뒤에는 새 enqueue를 거부하고 graceful close와 필요한 force-close에 각각 `workerShutdownTimeoutMs` budget을 적용합니다.

### Producer 마이그레이션: Bull/BullMQ에서 Queue로

NestJS Bull 또는 BullMQ에서는 producer가 queue와 named job을 모두 선택합니다.

```typescript
// 이전: NestJS Bull/BullMQ
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

export class OrdersProducer {
  constructor(@InjectQueue('orders') private readonly queue: Queue) {}

  async placeOrder(orderId: string) {
    await this.queue.add('process-order', { orderId });
  }
}
```

fluo에서는 `ProcessOrderJob`을 `@QueueWorker(ProcessOrderJob, { jobName: 'process-order' })`로 선언하고 등록한 뒤, 정확히 그 exported class의 instance를 enqueue합니다. Worker registration이 BullMQ queue와 named job을 결정하므로 producer는 두 문자열을 제공하지 않습니다.

```typescript
// 이후: fluo
import { Inject } from '@fluojs/core';
import { getQueueToken, type Queue } from '@fluojs/queue';

@Inject(getQueueToken())
export class OrdersProducer {
  constructor(private readonly queue: Queue) {}

  async placeOrder(orderId: string) {
    await this.queue.enqueue(new ProcessOrderJob(orderId));
  }
}
```

`ProcessOrderJob`은 `@QueueWorker`에 전달한 것과 동일한 constructor reference여야 하며, 복사해서 선언한 class나 plain `{ orderId }` object가 아니어야 합니다. 후자는 `enqueue<TJob extends object>`가 object를 받으므로 type-check는 통과하지만 runtime에서 `No @QueueWorker() registered for job type Object.`로 거부됩니다.

Cutover 전에는 persistence identity 차이를 반영하세요. NestJS Bull/BullMQ는 하나의 `queueName` 아래 여러 named job 값을 영속화할 수 있습니다. 반면 fluo는 job type마다 queue/worker pair 하나를 만들면서 worker의 `jobName`을 BullMQ queue name과 named job 양쪽에 사용합니다. 따라서 `jobName`만 설정해서는 여러 named job이 하나의 `queueName`을 공유하는 legacy topology를 보존할 수 없고, `@fluojs/queue`는 NestJS decorator metadata를 해석하거나 기존 serialized payload를 자동 변환하지 않습니다.

애플리케이션이 persisted-job cutover 방식을 선택해야 합니다. Producer를 전환하기 전에 기존 worker로 legacy queue를 drain하거나, 호환 payload를 변환해 fluo의 job별 queue로 다시 enqueue하거나, legacy worker가 이전 작업을 drain하는 동안 fluo에 별도 queue name을 사용하세요. 어떤 경로든 payload class shape, retry/backoff 설정, shutdown budget을 검증한 뒤 producer와 singleton `@QueueWorker(JobClass)` provider를 같은 `QueueModule.forRoot(...)` graph에 배포해야 합니다. `global: false`에서는 worker와 Redis reachability를 보존하고, 처리는 bootstrap-ready handoff 이후에만 시작하며 graceful 또는 forced worker close phase 각각이 `workerShutdownTimeoutMs`로 제한된다는 점을 기억하세요.
