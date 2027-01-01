# 스케줄링과 실행 중첩

[English](./scheduling.md)

## NestJS cron 옵션 이전

다섯 필드 또는 여섯 필드 표현식을 사용합니다. `waitForCompletion`에 해당하는 옵션이 없습니다. 겹친 tick은 queue하지 않고 건너뜁니다. 모든 실행을 처리해야 하면 application-owned queue를 사용하세요.

<!-- fluo:cron-nestjs-migration: timezone-mapping -->
<!-- fluo:cron-nestjs-migration: wait-for-completion -->
<!-- fluo:cron-nestjs-migration: unsupported-options -->
<!-- fluo:cron-nestjs-migration: absolute-time -->
<!-- fluo:cron-nestjs-migration: named-interval-timeout -->
<!-- fluo:cron-nestjs-migration: async-configuration -->
<!-- fluo:cron-nestjs-migration: global-visibility -->
<!-- fluo:cron-nestjs-migration: category-switches -->

| 규칙 | 계약 |
| --- | --- |
| `timezone-mapping` | `timeZone`은 `timezone`으로 매핑되며 `CronTaskOptions.timezone`은 문자열입니다. |
| `wait-for-completion` | `protect: true`가 Croner 호출의 중복을 막고 `CronLifecycleService`는 작업 실행 중 tick을 거부합니다. |
| `unsupported-options` | 문서화된 fluo 옵션 외 NestJS scheduler 옵션은 지원되지 않습니다. |
| `absolute-time` | `@Cron`은 cron-expression 문자열만 받고 `Date`와 `DateTime` overload는 지원되지 않습니다. |
| `named-interval-timeout` | `@Interval(ms, options)`와 `@Timeout(ms, options)`는 millisecond와 선택적 named task option을 받습니다. |
| `async-configuration` | `CronModule.forRoot(...)`는 동기식이며 async configuration은 호출 전에 해석합니다. |
| `global-visibility` | `CronModule.forRoot(...)`는 기본적으로 local이고 필요할 때 `global: true`를 명시합니다. |
| `category-switches` | `cronJobs`, `intervals`, `timeouts` category switch는 지원되지 않습니다. |

## 분산 락

Redis peer는 distributed-lock 경로에서만 필요합니다. 로컬 스케줄링에는 필요하지 않습니다. distributed lock은 획득할 때마다 별도 lease token을 사용합니다. dynamic 재스케줄링은 이전 핸들이 멈출 때까지 provisional replacement의 tick을 gate하며 아직 확정되지 않은 핸들은 활성 상태가 아닙니다.

## Queue worker 이전

`@fluojs/queue`는 필수 Node.js `^24.11.0 || ^26.0.0` 범위를 선언합니다. `QueueModule.forRoot`는 NestJS processor metadata를 읽지 않습니다. `@QueueWorker(JobClass)`를 적용한 singleton provider를 도달 가능한 모듈에 등록하고 module scope로 제한하려면 `global: false`를 사용하세요. bootstrap-ready worker는 Redis에 연결할 수 있어야 합니다. `workerShutdownTimeoutMs`로 종료 대기를 제한합니다.

BullMQ 전환 전에 `queueName`, `jobName`, named job의 payload 및 retry metadata를 비교하세요. 영속 작업이 호환되지 않으면 drain하거나 변환한 작업을 별도 queue에 다시 enqueue합니다. DI scope가 다르다고 별도 Redis 백엔드가 되는 것은 아닙니다.
