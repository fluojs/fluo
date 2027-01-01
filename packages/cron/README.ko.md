# @fluojs/cron

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo:cron-nestjs-migration: timezone-mapping -->
<!-- fluo:cron-nestjs-migration: wait-for-completion -->
<!-- fluo:cron-nestjs-migration: unsupported-options -->
<!-- fluo:cron-nestjs-migration: absolute-time -->
<!-- fluo:cron-nestjs-migration: named-interval-timeout -->
<!-- fluo:cron-nestjs-migration: async-configuration -->
<!-- fluo:cron-nestjs-migration: global-visibility -->
<!-- fluo:cron-nestjs-migration: category-switches -->
| Migration proposition | Governed fluo rule |
| --- | --- |
| `timezone-mapping` | `timeZone`은 `timezone`으로 매핑되며 `CronTaskOptions.timezone`은 문자열입니다. |
| `wait-for-completion` | `protect: true`가 Croner 호출의 중복을 막고 `CronLifecycleService`는 작업 실행 중 tick을 거부합니다. |
| `unsupported-options` | 문서화된 fluo 옵션 외 NestJS scheduler 옵션은 지원되지 않습니다. |
| `absolute-time` | `@Cron`은 cron-expression 문자열만 받고 `Date`와 `DateTime` overload는 지원되지 않습니다. |
| `named-interval-timeout` | `@Interval(ms, options)`와 `@Timeout(ms, options)`는 millisecond와 선택적 named task option을 받습니다. |
| `async-configuration` | `CronModule.forRoot(...)`는 동기식이며 async configuration은 호출 전에 해석합니다. |
| `global-visibility` | `CronModule.forRoot(...)`는 기본적으로 local이고 필요할 때 `global: true`를 명시합니다. |
| `category-switches` | `cronJobs`, `intervals`, `timeouts` category switch는 지원되지 않습니다. |

fluo 애플리케이션을 위한 데코레이터 기반 스케줄링 패키지입니다. 앱 라이프사이클에 맞춰 시작/종료를 관리하고, Redis 기반 분산 락(Distributed Locking) 기능을 제공합니다.

<a id="사용-시점"></a>

## 개요

- 정기적인 백그라운드 작업(예: 데이터베이스 정리, 리포트 생성)이 필요할 때 사용합니다.
- 표준 Cron 표현식을 사용하여 작업을 예약하고 싶을 때 적합합니다.
- 다중 인스턴스 환경에서 특정 작업이 한 번에 하나의 인스턴스에서만 실행되도록 보장해야 할 때(분산 락) 사용합니다.
- 일회성 지연 작업(Timeout)이나 고정된 주기의 반복 작업(Interval)이 필요할 때 사용합니다.

## 설치

```bash
npm install @fluojs/cron
```

`@fluojs/cron`이 `croner`를 runtime dependency로 소유하므로 소비자가 scheduler engine을 직접 설치할 필요가 없습니다.

`@fluojs/redis`는 Redis distributed locking을 활성화할 때만 필요합니다. Non-distributed scheduling 경로는 package import, module registration, bootstrap, status snapshot 생성 중 Redis integration을 로드하지 않습니다.

## Node.js 호환성

출시 예정인 `@fluojs/cron` 4의 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`이며, 로컬 scheduling이 공통 runtime 계약과 host timer를 사용하므로 `engines.node`를 생략합니다. Distributed mode는 Redis client의 runtime 요구사항을 유지합니다. Host는 예약 작업의 수명을 유지해야 합니다. 이 패키지는 Cloudflare scheduled-event adapter가 아니며 request 범위의 Worker 수명은 background timer 실행을 보장하지 않습니다.

### 3으로 마이그레이션

`@fluojs/cron` 2에서 3으로 넘어오면서 Node.js 20과 22 지원이 종료되었습니다. 발행된 3.0.0 manifest의 `engines.node`는 Node.js 25를 포함하는 `>=24.0.0 <27`이었습니다.

### 4로 마이그레이션

Cron 4는 Node.js 24.0~24.10과 25를 지원하지 않습니다. 설치 전에 개발 환경과 CI, 배포 이미지를 24.11.0 이상 24.x 또는 26.x 정식 버전으로 변경하고 Runtime과 Cron을 함께 업그레이드하세요.

Dynamic registry task identity는 이제 첫 번째 `name` 인자만 사용합니다. `addCron`, `addInterval`, `addTimeout` 호출에서 `options.name`을 제거하세요. Redis locking을 활성화하려면 `distributed: { enabled: true }`를 사용하고, 비활성 상태를 유지하려면 `distributed`를 생략하세요. boolean `distributed: true`와 `distributed: false`는 더 이상 허용되지 않습니다. Decorator metadata를 읽는 integration 코드는 `getSchedulingTaskMetadata(...)`, `getSchedulingTaskMetadataEntries(...)`, `schedulingMetadataSymbol`을 사용해야 합니다. Cron 전용 metadata alias와 metadata writer는 더 이상 public API가 아닙니다. `normalizeCronModuleOptions(...)`와 `NormalizedCronModuleOptions`는 application configuration API가 아닌 runtime internal입니다.

### Scheduling 계약 마이그레이션

`SchedulingTaskDescriptor` 필드는 이제 `readonly`이며 `get`과 `getAll`이 반환하는 frozen snapshot과 일치합니다. Descriptor를 직접 구성하거나 수정하던 코드는 로컬 계산을 위해 mutable copy를 만들거나(`const local = { ...descriptor }; local.ms = 5_000`), 실제 예약 상태를 변경하려면 `updateIntervalMs`, `updateCronExpression`, `enable`, `disable` 같은 registry method를 사용하세요. 복사본 수정은 registry에 반영되지 않습니다. `getAll()`은 계속 새로운 mutable array를 반환하므로 해당 배열의 정렬, push, splice는 허용됩니다.

`@Cron`, `addCron`, `updateCronExpression`은 표현식만 받습니다. 우연히 허용되던 ISO absolute-time 문자열은 더 이상 허용되지 않으며, 타입을 우회한 `Date`도 거부합니다. 절대시각 예약은 startup-relative timeout으로 대체하지 말고 application-owned code에서 소유하세요. 지원되는 Croner 표현식 문법(다섯/여섯 필드, nickname, 이름, 범위, step, 확장 문법)은 유지됩니다. `2_147_483_647`을 넘는 값을 포함한 양의 정수 millisecond 지연도 계속 지원합니다. fluo는 요청한 전체 지연을 줄이지 않고 취소 가능한 host timer 구간으로 나눕니다.

## 빠른 시작

아래는 스케줄링 provider/module 등록 fragment입니다. 기존 앱의 모듈 그래프에 넣고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)로 bootstrap해야 lifecycle에 따라 작업이 시작됩니다.

`CronModule`을 등록하고 데코레이터를 사용하여 메서드를 스케줄링합니다.

애플리케이션 모듈의 스케줄링 등록은 `CronModule.forRoot(...)`로 구성합니다.
Cron 표현식은 다섯 필드(`minute hour day month weekday`) 또는 여섯 필드(`second minute hour day month weekday`)를 사용할 수 있습니다. 내장 `CronExpression` preset은 sub-minute 정밀도가 필요할 때 여섯 필드 표현식을 사용합니다. Cron task는 application bootstrap 이후에만 시작되고, 이미 시작된 registry에 동적으로 등록한 cron task는 등록 시점에 시작되며, fluo는 `timezone`과 no-overlap 보호를 scheduler에 전달해 같은 task instance가 자기 자신과 겹쳐 실행되지 않게 합니다.

Scheduling decorator는 public instance method에만 적용됩니다. NestJS에서 사용하던 private scheduled method, static helper, legacy decorator metadata 가정 뒤에 숨은 method name을 그대로 옮기지 마세요. 공개 provider/controller method를 노출하고 private 구현 세부사항은 그 method 뒤에 두세요. 명시적인 decorator `name` 값은 non-empty string이어야 하며, dynamic registry validation contract와 동일하게 검증됩니다.

```typescript
import { Module } from '@fluojs/core';
import { CronModule, Cron, CronExpression, Interval, Timeout } from '@fluojs/cron';

class BillingService {
  @Cron(CronExpression.EVERY_MINUTE, { name: 'billing.reconcile' })
  async reconcilePendingInvoices() {
    console.log('송장 정리 중...');
  }

  @Interval(15_000) // 15초마다
  async pollStatus() {
    console.log('상태 폴링 중...');
  }

  @Timeout(5_000) // 시작 5초 후 1회 실행
  async initialSync() {
    console.log('초기 동기화 실행 중...');
  }
}

@Module({
  imports: [CronModule.forRoot()],
  providers: [BillingService],
})
class AppModule {}
```

## 핵심 API

`CronModule.forRoot` · `CronExpression` · `SCHEDULING_REGISTRY` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

`global: true`를 지정하지 않으면 등록 범위는 모듈 내부입니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="nestjs-cron-옵션-마이그레이션"></a>[NestJS Cron 옵션 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="분산-락-사용하기"></a>[분산 락 사용하기](./docs/guides/locking.ko.md)
- <a id="동적-스케줄링"></a>[동적 스케줄링](./docs/guides/scheduling.ko.md)
- <a id="공개-api-개요"></a><a id="모듈"></a><a id="데코레이터"></a><a id="상수-및-토큰"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="제한된-종료"></a>[제한된 종료](./docs/concepts/shutdown.ko.md)

## 관련 패키지

- `@fluojs/redis`: 분산 락 기능을 위해 필요합니다.
- `@fluojs/core`: DI 및 모듈 관리를 위해 필요합니다.
- `croner`: 내부 스케줄링 엔진입니다.

<a id="예제-소스"></a>

## 예제

- `packages/cron/src/module.test.ts`: 데코레이터 및 모듈 라이프사이클에 대한 종합 테스트.
- `packages/cron/src/service.ts`: 런타임 스케줄링, registry, shutdown 동작.
- `packages/cron/src/status.test.ts`: status snapshot 동작.
- `packages/cron/src/distributed-lock-manager.ts`: Redis distributed lock 동작.
