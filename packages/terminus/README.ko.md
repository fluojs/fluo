# @fluojs/terminus

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

공통 health/readiness root는 `engines.node`를 생략합니다. Node 전용 memory/disk 검사는 Node.js `^24.11.0 || ^26.0.0`에서 `@fluojs/terminus/node`를 통해 선택하며, database와 Redis indicator의 driver별 요구사항은 유지됩니다.
<!-- fluo-terminus-contract: registration=application-owned-TerminusModule.forRoot;health=aggregated-diagnostics;ready-admission=binary;ready-body=ready|starting|unavailable;default-liveness=absent;unhealthy-status=503;route-protection=path-scoped-external-boundary;indicator-readiness=opt-out;readiness-checks=additive -->

fluo 애플리케이션을 위한 헬스 인디케이터(Health Indicator) 툴킷입니다. `@fluojs/terminus`는 런타임의 기본 health/readiness 엔드포인트 위에 의존성 인식 상태 보고 기능을 추가합니다.

Canonical 계약은 [Health와 Readiness](../../docs/contracts/health-and-readiness.ko.md)입니다. 이 README는 설치와 필수 package API를 유지하면서 Docs가 소유한 계약을 요약하며, 위 sentinel도 검증되는 요약으로 유지합니다. 시작, close 순서와 자원 소유권은 [Lifecycle & Shutdown](../../docs/architecture/lifecycle-and-shutdown.ko.md)을 따릅니다.

Node listener helper는 이제 `@fluojs/runtime/node`가 아니라 `@fluojs/platform-nodejs`에 속합니다. 이 package boundary 변경은 Terminus 등록이나 readiness를 바꾸지 않습니다. `TerminusModule.forRoot(...)`는 계속 애플리케이션이 소유하고, `/health`는 진단을 집계하며, `/ready`는 readiness가 성공할 때만 트래픽을 수용합니다.

<a id="사용-시점"></a>

## 개요

- 외부 의존성(데이터베이스, Redis, API 등)의 상태를 애플리케이션 헬스 체크 결과에 포함해야 할 때.
- 표준 모니터링 패턴에 맞는 구조화된 JSON 헬스 보고서가 필요할 때.
- 필요한 하위 readiness signal이 unavailable 상태일 때 `/ready` 체크가 rotation에서 빠지도록 설정해야 할 때.

## 설치

```bash
pnpm add @fluojs/terminus
```

사용하는 indicator provider seam에 필요한 선택적 peer만 설치하세요.

```bash
pnpm add @fluojs/redis ioredis
pnpm add @fluojs/prisma @prisma/client
pnpm add @fluojs/drizzle drizzle-orm
```

## 빠른 시작

`TerminusModule.forRoot()`를 통해 헬스 인디케이터를 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import { HttpHealthIndicator, TerminusModule } from '@fluojs/terminus';
import { MemoryHealthIndicator } from '@fluojs/terminus/node';

@Module({
  imports: [
    TerminusModule.forRoot({
      indicators: [
        HttpHealthIndicator.create({ key: 'upstream-api', url: 'https://example.com/health' }),
        MemoryHealthIndicator.create({ key: 'memory', heapUsedThresholdRatio: 0.9 }),
      ],
    }),
  ],
})
class AppModule {}
```

## 핵심 API

`TerminusModule.forRoot` · `TerminusHealthService.check` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

지표에 필요한 의존성은 모듈 가져오기나 전역 프로바이더로 제공하세요. 이름이 지정된 Redis 토큰이 누락되면 부트스트랩이 실패합니다.

## NestJS 마이그레이션 경계

`@nestjs/terminus`에서 마이그레이션할 때는 `TerminusModule.forRoot(...)`를 fluo의 기본 API로 취급하세요. fluo는 `HealthCheckService.check([...])`를 호출하는 controller-level `@HealthCheck()` 메서드를 주요 애플리케이션 계약으로 모델링하지 않습니다. 테스트나 커스텀 애플리케이션 코드에서 `TerminusHealthService.check()`를 직접 호출할 수는 있지만, 프로덕션 엔드포인트 등록은 indicator와 readiness hook을 module option에 두어 runtime `/health`와 `/ready` 경로가 platform diagnostics를 일관되게 포함하도록 해야 합니다.

Terminus는 별도의 process-only liveness route도 기본으로 만들지 않습니다. 기본 route model은 집계 진단을 위한 `GET /health`, HTTP `200` 또는 `503`의 binary readiness를 위한 `GET /ready`입니다. 배포 환경에서 좁은 의미의 process liveness probe가 필요하다면, Terminus가 NestJS-style 추가 route를 만들어 준다고 가정하지 말고 애플리케이션 또는 배포 계층에서 해당 probe를 정의하세요. 이 runtime-owned route는 NestJS controller의 `@HealthCheck()` 또는 `@UseGuards()` metadata를 명시적으로 거부하므로, path-scoped application 또는 adapter middleware, network policy, deployment-owned probe boundary에서 보호해야 합니다.

Runtime-specific indicator는 subpath별로 분리되어 있습니다. Node.js memory 및 disk check에는 `@fluojs/terminus/node`를 사용하고, Redis check에는 `@fluojs/terminus/redis`를 사용하세요. Prisma와 Drizzle provider helper는 token-only DI seam을 해석하므로 해당 선택적 peer가 없어도 root package import는 안전하게 유지되며, Node disk filesystem access도 lazy하게 유지되어 애플리케이션이 runtime-specific probe에 명시적으로 opt in합니다.

## 호환되는 서비스 사본

`TerminusHealthService`는 호환 사본 class injection을 지원합니다. 명시적인 indicator import와 provider는 계속 필요합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="내장-인디케이터"></a><a id="di-기반-인디케이터"></a><a id="의존성-모듈과-di-기반-인디케이터-조합하기"></a>[내장 인디케이터](./docs/guides/indicators.ko.md)
- <a id="엔드포인트-미들웨어"></a><a id="readiness-참여"></a>[엔드포인트 미들웨어](./docs/guides/endpoints.ko.md)
- <a id="공개-api-개요"></a><a id="terminusmodule"></a><a id="terminushealthservice"></a><a id="healthindicator"></a><a id="직접-helper와-token"></a><a id="fluojsterminusredis"></a><a id="fluojsterminusnode"></a><a id="healthcheckerror"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="실행-가드레일"></a><a id="실패-시맨틱"></a>[실행 가드레일](./docs/concepts/failures.ko.md)

## 관련 패키지

- `@fluojs/metrics`: 가시성(Observability) 확보를 위해 자주 함께 사용됩니다.
- `@fluojs/prisma` / `@fluojs/drizzle` / `@fluojs/redis`: 특정 인디케이터를 위한 피어 의존성입니다.

<a id="예제-소스"></a>

## 예제

- `integration-apps/ops-metrics-terminus/src/app.ts`: 헬스 체크와 메트릭의 엔드투엔드 통합 예제.
- `packages/terminus/src/health-check.test.ts`: 집계 및 단언(assertion) 흐름 예제.
