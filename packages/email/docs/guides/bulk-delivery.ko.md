# 큐 기반 대량 전달

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./bulk-delivery.md)

`@fluojs/notifications`가 대량 이메일 전달을 백그라운드로 넘겨야 한다면 `QueueModule`을 import하고, `getQueueToken()`으로 `Queue` facade를 주입해 `createEmailNotificationsQueueAdapter(queue)`를 만든 뒤, `EmailNotificationsQueueWorker`를 애플리케이션 provider로 등록합니다. 루트 `EmailModule`은 worker를 자동 등록하지 않으므로 `@fluojs/email/queue`를 import하지 않는 애플리케이션은 런타임에서 `@fluojs/queue`를 필요로 하지 않습니다.

이 예제를 사용하려면 부트스트랩 시 `QueueModule.forRoot()`에서 이름 없는 기본 Redis 클라이언트에 접근할 수 있어야 하며, Redis 서버에도 연결할 수 있어야 합니다. 앱에 이름 없는 기본 `RedisModule.forRoot(...)` 등록이 이미 있다면 그 등록을 재사용합니다. `global: false`처럼 등록 범위가 제한되어 Queue에서 보이지 않는다면, 모듈의 `imports`와 `exports`를 통해 같은 등록에 접근할 수 있게 합니다. 앱에 이름 없는 기본 Redis 등록이 없을 때만 [Queue 빠른 시작](../../../queue/README.ko.md#빠른-시작)에 따라 새로 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import {
  EmailModule,
  EMAIL_CHANNEL,
} from '@fluojs/email';
import { createEmailNotificationsQueueAdapter, EmailNotificationsQueueWorker } from '@fluojs/email/queue';
import { NotificationsModule } from '@fluojs/notifications';
import { getQueueToken, QueueModule } from '@fluojs/queue';

@Module({
  imports: [
    QueueModule.forRoot(),
    EmailModule.forRoot({
      defaultFrom: 'noreply@example.com',
      transport: {
        kind: 'bulk-email-api',
        create: () => bulkEmailTransport,
        ownsResources: false,
      },
    }),
    NotificationsModule.forRootAsync({
      inject: [EMAIL_CHANNEL, getQueueToken()],
      useFactory: (channel, queue) => ({
        channels: [channel],
        queue: {
          adapter: createEmailNotificationsQueueAdapter(queue),
          bulkThreshold: 25,
        },
      }),
    }),
  ],
  providers: [EmailNotificationsQueueWorker],
})
export class AppModule {}
```

내장 queue worker 계약의 기본값은 다음과 같습니다:

- `attempts: 3`
- `backoff: { type: 'exponential', delayMs: 1000 }`
- `concurrency: 5`
- `rateLimiter: { max: 50, duration: 1000 }`
- `jobName: 'fluo.email.notification'`

이 기본값은 `@fluojs/email/queue`에서 `DEFAULT_EMAIL_QUEUE_WORKER_OPTIONS`로 export되므로, 호출 측에서 커스텀 queue adapter/worker를 만들 때 동일한 계약을 문서화하거나 반영할 수 있습니다.

Behavioral contract 메모:

- Queue 지원은 opt-in입니다. 루트 `@fluojs/email` 엔트리포인트와 `EmailModule`은 `@fluojs/queue`를 import하거나 `EmailNotificationsQueueWorker`를 등록하거나 queue peer 설치를 요구하지 않습니다.
- `EmailNotificationsQueueWorker`는 `@fluojs/email/queue`에서 export되며, queue 기반 전달을 활성화하는 애플리케이션이 직접 등록해야 합니다.
- 내장 adapter는 결정적인 `NotificationsQueueJob.id`를 queued email payload에 보존하고 Queue의 `deduplicationKey`로 전달합니다. Queue가 이를 BullMQ에 유효한 job id로 매핑하므로 BullMQ가 반복 notification dispatch 시도를 deduplicate할 수 있습니다.
- Notification bulk adapter는 parallel single-job enqueue 대신 Queue의 atomic `enqueueMany(...)` seam에 위임하고, 각 notification ID를 해당 entry의 `deduplicationKey`로 유지합니다.
- 단건 및 일괄 enqueue는 바이너리 첨부의 실제 `Uint8Array` 뷰 범위만 JSON 표현으로 저장하며, worker가 transport handoff 전에 동일한 길이와 바이트의 `Uint8Array`로 복원합니다. 빈 바이너리 첨부, 문자열 content, filename, contentType 및 첨부 순서를 보존하며 호출자 입력을 변경하지 않습니다. 공개 첨부 입력은 계속 `string | Uint8Array`이고 사전 인코딩은 필요하지 않습니다. 기존 문자열 첨부 job과 첨부 없는 job도 계속 처리합니다.
- 두 producer는 원래 JSON projection을 따르고 선택된 첨부의 native content만 인코딩하며 생략된 필드는 복구하지 않습니다. Projection 오류나 잘못된 형태를 보정하지 않으며 opaque metadata와 template data는 기존 JSON 동작을 유지합니다. Native `Uint8Array`는 realm과 관계없이 판별합니다. 내부 wire 형식은 계속 `{ bytes: number[] }`입니다. Projection, 인코딩 및 구형 저장 job 상세는 [큐 첨부 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/email/docs/queue-attachments.ko.md)를 참고하세요.
- 배포 전에 기존 producer를 정지하고 이미 저장된 구형 바이너리 job의 존재와 처리 방침을 확인하세요. 운영자는 원본 첨부에서 복구하여 재등록하는 등의 방법으로 해당 job을 처리해야 합니다. 이번 수정은 과거에 일반 객체로 저장된 바이너리 payload를 자동 복원하거나 저장된 큐를 자동 마이그레이션하지 않습니다.
- worker는 지원하지 않는 구형 숫자 키 content와 잘못된 wire payload를 transport 호출 전에 `EmailMessageValidationError`로 거부합니다. 내부 wire content에는 0부터 255까지의 정수로 구성된 `bytes` 배열만 있어야 하며, `{ bytes: [] }`는 유효한 빈 첨부로 처리합니다. Native `Uint8Array` content는 사용자 정의 `bytes` 속성보다 우선합니다. 공개 job 타입에 JSON 메서드를 요구하지 않고 직접 `worker.handle({ notification, queuedAt })`를 호출할 수 있습니다. 복원할 wire 바이트가 없으면 worker는 원본 notification과 native/문자열 첨부 객체를 변경 없이 channel에 전달하여 상속된 getter를 보존합니다.
- worker는 transport handoff 전에 queued notification channel이 구성된 `EmailChannel.channel`과 정확히 일치하는지 확인합니다. 일치하지 않으면 `EmailMessageValidationError`로 실패하므로 non-email 작업이 email transport에 도달하지 않습니다.
- worker는 `EmailChannel` 전달 semantics를 재사용하므로 transport가 수락된 수신자 0명 또는 `pending`/`rejected` 수신자를 보고하면 queued job이 실패합니다. 따라서 incomplete delivery는 성공한 job으로 승인되지 않고 `@fluojs/queue`의 retry/dead-letter 흐름으로 넘어갑니다.
