# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### `TerminusModule`

- `static forRoot(options: TerminusModuleOptions): ModuleType`
  - 인디케이터 및 provider 등록을 위한 메인 엔트리 포인트입니다.
  - Option에는 `imports`, `indicators`, `indicatorProviders`, `readinessChecks`, `execution.indicatorTimeoutMs`, `path`가 포함됩니다.

### `TerminusHealthService`

- `check(): Promise<HealthCheckReport>`
  - 현재 등록된 인디케이터를 실행해 집계된 보고서를 반환합니다.
- `isHealthy(): Promise<boolean>`
  - 현재 집계 결과가 완전히 healthy 상태인지 반환합니다.
- `isReady(): Promise<boolean>`
  - readiness에 참여하는 모든 indicator가 현재 `up`을 보고하는지 반환합니다.

### `HealthIndicator`

- `readiness?: boolean`
  - indicator의 `/ready` 참여 여부를 제어하며 기본값은 `true`입니다. 내장 indicator의 모든 option 객체가 이 설정을 지원합니다.

### 직접 helper와 token

- `runHealthCheck(...)`, `assertHealthCheck(...)`: 직접 aggregation/testing helper입니다.
- `TERMINUS_HEALTH_INDICATORS`, `TERMINUS_INDICATOR_PROVIDER_TOKENS`: 등록된 indicator와 provider token을 위한 DI token입니다. `TerminusModule.forRoot(...)`는 두 token을 모두 export하므로 downstream module은 Terminus 내부를 재구성하지 않고도 구성된 indicator/provider-token set을 확인할 수 있습니다.
- Built-in indicator는 독립 객체에 `XHealthIndicator.create()`를 노출합니다. Prisma, Drizzle, Redis는 `indicatorProviders`용 DI provider helper도 노출하며, 애플리케이션 등록은 계속 `TerminusModule.forRoot(...)`를 사용해야 합니다.

### `@fluojs/terminus/redis`

- `RedisHealthIndicator.create()`, `createRedisHealthIndicatorProvider()`
  - Redis 전용 인디케이터 헬퍼는 선택적 Redis 피어가 설치되지 않은 환경에서도 루트 패키지 import가 안전하도록 전용 subpath에서 export됩니다.
  - Provider는 기본적으로 default `@fluojs/redis` client token을 resolve하고, `clientName`이 있으면 named token을 resolve하며, Redis platform status semantics를 readiness 진단에 재사용합니다.

### `@fluojs/terminus/node`

- `MemoryHealthIndicator.create()`, `DiskHealthIndicator.create()`
  - Node 전용 indicator는 이 전용 subpath에서만 export됩니다. Disk check의 filesystem access는 lazy-load되므로 root package import 시점에는 Node filesystem module을 load하지 않습니다.


### `HealthCheckError`

- 커스텀 인디케이터 내부에서 "down" 상태를 알리기 위해 이 에러를 발생시킵니다.
