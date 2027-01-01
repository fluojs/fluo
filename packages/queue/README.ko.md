# @fluojs/queue

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 Redis 기반 분산 작업 처리 패키지입니다. 데코레이터 기반의 워커 탐색, JSON-safe 작업 직렬화, 그리고 수명 주기 관리 기능을 제공합니다.

<a id="사용-시점"></a>

## 개요

- 실행 시간이 길거나 리소스를 많이 사용하는 작업을 백그라운드에서 처리해야 할 때.
- 이메일 발송, 이미지 처리 등 비용이 큰 작업을 요청-응답 주기와 분리하고 싶을 때.
- 재시도 로직, 백오프(Backoff), 데드 레터(Dead-letter) 처리가 포함된 분산 큐가 필요할 때.

## 설치

```bash
npm install @fluojs/queue @fluojs/redis
```

`@fluojs/queue`는 필수 Node.js 범위 `^24.11.0 || ^26.0.0`을 패키지 자체의 지원 계약으로 선언합니다. 이 major version을 적용하기 전에 Node.js 24.11.0 미만, Node.js 25, 사전 릴리스 또는 Node.js 27+를 사용하는 Queue consumer는 지원되는 release로 업그레이드하세요.

`@fluojs/queue`는 BullMQ `^5.81.1`을 포함합니다. 업그레이드할 때 application lockfile을 갱신해 BullMQ의 패치된 dependency graph가 설치되도록 하세요. Queue registration, worker discovery, persisted-job contract는 그대로입니다.

## 빠른 시작

### 1. 작업(Job) 및 워커(Worker) 정의

작업 클래스를 만들고, 이를 처리할 클래스에 `@QueueWorker` 데코레이터를 붙입니다.

```typescript
import { QueueWorker } from '@fluojs/queue';

export class ProcessOrderJob {
  constructor(public readonly orderId: string) {}
}

@QueueWorker(ProcessOrderJob, { attempts: 3, backoff: { type: 'fixed', delayMs: 5000 } })
export class OrderWorker {
  async handle(job: ProcessOrderJob) {
    console.log(`주문 처리 중: ${job.orderId}`);
    // 처리 로직 작성
  }
}
```

### 2. 모듈 등록 및 작업 추가

`QueueModule`을 등록하고 `getQueueToken()`으로 좁은 `Queue` facade를 주입받아 작업을 큐에 추가합니다.

`QueueModule.forRoot(...)`는 애플리케이션 수준 큐 등록을 위한 지원되는 루트 엔트리포인트입니다.

Producer는 job class instance를 넣어 `enqueue(new JobClass(...))`를 호출합니다. `add(name, payload)` 형태의 producer signature는 없습니다. `enqueue(job)`은 `job.constructor`로 대상 worker를 찾고, queue와 named job은 그 worker에 등록된 `jobName`에서 가져옵니다.

```typescript
import { Module, Inject } from '@fluojs/core';
import { getQueueToken, type Queue, QueueModule } from '@fluojs/queue';
import { RedisModule } from '@fluojs/redis';

@Inject(getQueueToken())
export class OrderService {
  constructor(private readonly queue: Queue) {}

  async placeOrder(id: string) {
    await this.queue.enqueue(new ProcessOrderJob(id));
  }
}

@Module({
  imports: [
    RedisModule.forRoot({ host: 'localhost', port: 6379 }),
    QueueModule.forRoot(),
  ],
  providers: [OrderService, OrderWorker],
})
export class AppModule {}
```

## 핵심 API

`QueueModule.forRoot` · `getQueueToken` · `Queue` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본적으로 작업별로 최근 1,000개의 실패 항목을 보관합니다. 개수 제한을 해제하려면 `defaultDeadLetterMaxEntries: false`를 지정하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="nestjs-queue-worker에서-마이그레이션"></a><a id="producer-마이그레이션-bullbullmq에서-queue로"></a>[NestJS Queue Worker에서 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="일반적인-패턴"></a><a id="이름-있는-redis-클라이언트"></a><a id="범위가-지정된-queue-등록"></a><a id="부트스트랩-및-종료-수명-주기"></a>[이름 있는 Redis 클라이언트](./docs/guides/registration.ko.md)
- <a id="분산-재시도-distributed-retries"></a><a id="데드-레터-처리-dead-letter-handling"></a>[분산 재시도 (Distributed Retries)](./docs/guides/retries.ko.md)
- <a id="producer-dispatch-계약"></a>[Producer dispatch 계약](./docs/reference/dispatch.ko.md)
- <a id="공개-api-개요"></a><a id="핵심-구성-요소"></a><a id="타입"></a><a id="atomic-producer-batch"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/redis`: 작업 데이터 저장을 위한 필수 백엔드 패키지입니다.
- `@fluojs/cron`: 정해진 시간에 반복 실행되어야 하는 백그라운드 작업을 위한 패키지입니다.

<a id="예제-소스"></a>

## 예제

- `packages/queue/src/module.test.ts`: 워커 탐색 및 작업 추가 테스트 예제.
- `packages/queue/src/public-surface.test.ts`: 공개 API 계약 검증 예제.
- `packages/queue/src/status.test.ts`: Queue lifecycle status snapshot 테스트 예제.
