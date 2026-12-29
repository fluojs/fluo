# Custom metric은 한 번 생성하고 재사용하기

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registry.md)

`MetricsService.counter(...)`, `gauge(...)`, `histogram(...)`은 active Registry에 Prometheus collector를 생성합니다. `MetricsService`는 non-global service이므로, 이를 inject하는 provider 또는 controller는 `MetricsModule.forRoot(...)` registration을 직접 import하거나 `MetricsService`를 re-export하는 module을 import한 module에 속해야 합니다. 관련 없는 sibling module에는 자동으로 제공되지 않습니다. 각 custom metric은 provider construction 또는 application startup 중 한 번만 만들고, business action이 발생할 때는 반환된 collector를 재사용하세요.

```ts
import { Inject } from '@fluojs/core';
import { MetricsService } from '@fluojs/metrics';

@Inject(MetricsService)
class OrdersService {
  private readonly ordersCreated: ReturnType<MetricsService['counter']>;

  constructor(metrics: MetricsService) {
    this.ordersCreated = metrics.counter({
      name: 'orders_created_total',
      help: 'Total orders created',
    });
  }

  recordOrderCreated(): void {
    this.ordersCreated.inc();
  }
}
```

같은 이름으로 `MetricsService.counter(...)`를 다시 호출하면 collector를 다시 만들려고 하므로 Prometheus의 duplicate-name failure behavior를 따릅니다. 요청이나 command handler마다 새로 만들지 말고 collector를 저장해 재사용하세요.

`MetricsService.getRegistry()`는 module scrape endpoint, 내장 HTTP collector, platform telemetry, service를 통해 만든 custom collector가 함께 사용하는 동일한 active `prom-client` Registry를 반환합니다. Bootstrap을 직접 소유한다면 public `METRICS_REGISTRY` token으로 명시적 shared registry를 구성하세요. `getRegistry()`는 DI로 `MetricsService`를 받은 advanced integration이 이미 활성화된 Registry에 third-party Prometheus collector를 등록해야 할 때 사용합니다.

## Framework metric과 app metric이 하나의 registry를 공유하기

애플리케이션이 `Counter`, `Registry` 같은 raw collector를 `prom-client`에서 직접
import하기로 했다면 애플리케이션 의존성에 `prom-client`를 추가하세요.

```bash
pnpm add prom-client
```

`@fluojs/metrics`는 내부적으로 `prom-client`를 사용하지만, 그 의존성만으로 애플리케이션에서
`prom-client`를 지원되는 transitive import로 사용할 수 있는 것은 아닙니다. 아래 setup은
`@fluojs/metrics/integration`이 re-export하는 `Registry`를 사용하므로 해당 direct dependency가 필요하지 않습니다.

```ts
import { Module } from '@fluojs/core';
import { METRICS_REGISTRY, MetricsModule } from '@fluojs/metrics';
import { Registry } from '@fluojs/metrics/integration';
import { FluoFactory } from '@fluojs/runtime';

const registry = new Registry();

@Module({
  imports: [MetricsModule.forRoot({ http: true })],
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  providers: [{ provide: METRICS_REGISTRY, useValue: registry }],
});
```

`Registry`는 `@fluojs/metrics/integration`이 re-export하므로 이 setup에는 `prom-client` 직접 dependency가 필요하지 않습니다. application collector는 위의 `MetricsService` pattern으로 생성하세요.

공유 Registry는 framework ownership, label schema, effective instrumentation configuration(`pathLabelMode`, 정확히 같은 `pathLabelNormalizer` 참조, `unknownPathLabel`, 순서가 있는 `durationHistogramBuckets`)이 일치할 때만 `http_requests_total`, `http_errors_total`, `http_request_duration_seconds`를 재사용합니다. 호환되지 않는 등록은 빠르게 실패합니다. `fluo_component_ready`, `fluo_component_health`, `fluo_metrics_registry_mode`도 같은 ownership 및 schema 규칙을 따릅니다. Scrape는 stale framework telemetry를 제거하고 최신 active module registration을 사용하며 마지막 registration 종료 뒤 원래 Registry `metrics()`를 복원합니다. App-owned 중복 이름은 계속 빠르게 실패합니다. Collector 호환성과 scrape 소유권은 [공유 registry 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/metrics/docs/shared-registry.ko.md)를 참고하세요.

## 중복 메트릭 이름은 계속 빠르게 실패합니다

Prometheus 메트릭 이름은 하나의 Registry 안에서 고유해야 합니다. 공유 Registry 모드는 애플리케이션 메트릭의 중복 이름을 조용히 덮어쓰지 않고 이 동작을 유지합니다. 애플리케이션이 내장 HTTP collector 또는 플랫폼 텔레메트리 Gauge 이름을 미리 등록한 경우, `MetricsModule.forRoot()`는 app-owned collector를 재사용하지 않고 충돌을 거부합니다.
