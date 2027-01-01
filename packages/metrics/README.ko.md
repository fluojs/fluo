# @fluojs/metrics

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

HTTP metric과 platform telemetry를 포함해 fluo 애플리케이션을 위한 Prometheus metric을 노출합니다.

<a id="사용-시점"></a>

## 개요

- 애플리케이션이 Prometheus-compatible scraping을 위한 `/metrics` endpoint를 노출해야 할 때
- 손으로 middleware를 작성하지 않고 HTTP latency와 request count를 계측해야 할 때
- application telemetry를 fluo readiness 및 health state와 맞춰야 할 때

## 설치

```bash
pnpm add @fluojs/metrics
```

## 요구 사항

`@fluojs/metrics`는 패키지 자체의 지원 계약인 Node.js `^24.11.0 || ^26.0.0`을 요구합니다.

## 빠른 시작

기존 HTTP 앱에 넣는 module 등록 fragment입니다. 서버 entrypoint와 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따르세요. `/metrics` 접근 보호는 [엔드포인트 보호](./docs/guides/endpoint.ko.md) 설명처럼 배포 경계에서 별도로 구성합니다.

```ts
import { MetricsModule } from '@fluojs/metrics';
import { Module } from '@fluojs/core';

@Module({
  imports: [MetricsModule.forRoot({ http: true })],
})
class AppModule {}
```

`MetricsModule.forRoot()`는 기본적으로 `GET /metrics`를 노출합니다. HTTP request instrumentation middleware를 설치하려면 `http: true` 또는 `http` option object를 전달하세요. HTTP 계측이 활성화되면 request total, error count, request duration을 기록합니다. 운영 환경에서는 scrape endpoint boundary를 명시적으로 다루세요. platform-level proxy가 준비될 때까지 `path: false`로 끄거나 dedicated endpoint middleware를 연결할 수 있습니다.

Scrape endpoint는 active `prom-client` Registry output을 해당 Registry의 Prometheus content type으로 반환합니다. `MetricsModule.forRoot()`는 application bootstrap마다 격리된 Registry를 생성하고, 같은 dynamic module class를 다른 bootstrap에서 재사용해도 격리된 metric state는 새로 만들어집니다. framework metric과 application-defined metric이 하나의 scrape surface를 의도적으로 공유해야 할 때만 bootstrap에서 `METRICS_REGISTRY`를 구성하세요. 기존 `registry` module option은 제거되었습니다. 독립 application마다 별도의 bootstrap provider를 제공하도록 migration하세요.

## 핵심 API

`MetricsModule.forRoot` · `MetricsService` · `METRICS_REGISTRY` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

기본적으로 `GET /metrics`가 노출됩니다. HTTP 요청 계측은 별도로 켜야 합니다.

## 공개 책임

| 표면 | 책임 | 경계 |
| --- | --- | --- |
| `MetricsModule.forRoot(...)` | Prometheus scrape endpoint, default metrics, optional HTTP instrumentation, platform telemetry, registry ownership을 wiring합니다. | `provider`는 현재 `'prometheus'`만 받습니다. `path: false`는 scrape route와 route-scoped endpoint middleware를 비활성화합니다. |
| `MetricsService` | Active Registry 위에서 custom `Counter`, `Gauge`, `Histogram`을 만드는 application-facing facade이며, 고급 Registry 공유를 위한 `getRegistry()`도 제공합니다. | `MetricsService`는 non-global service입니다. `MetricsModule.forRoot(...)` registration을 직접 import한 module 또는 `MetricsService`를 re-export하는 module을 import한 module에서 inject하세요. 관련 없는 sibling module에는 자동으로 제공되지 않습니다. 비즈니스/application metric은 collector helper를 사용하세요. `getRegistry()`는 active `prom-client` Registry를 bootstrap의 `METRICS_REGISTRY`로 직접 받을 수 없는 integration에 넘겨야 할 때만 사용하세요. |
| `METRICS_REGISTRY` | Shared `prom-client` Registry를 위한 bootstrap provider token입니다. | `FluoFactory.create(..., { providers })`를 통해서만 전달하는 sole shared-registry input입니다. |
| `Registry` | Shared-registry setup을 위해 `@fluojs/metrics/integration`이 re-export하는 `prom-client` `Registry` constructor입니다. | 같은 Prometheus Registry 구현체이므로 중복 metric name은 Prometheus semantics에 따라 계속 실패합니다. |
| `METER_PROVIDER` / `PrometheusMeterProvider` / meter type | Provider token 또는 backend-neutral counter/gauge/histogram facade가 필요한 first-party package integration용 low-level meter bridge입니다. | Application code는 package-level integration을 직접 조합하는 경우가 아니면 보통 이 token이 필요하지 않습니다. 현재 bundled provider backend는 Prometheus뿐입니다. |
| `middleware` | Framework HTTP metrics와 endpoint-scoped middleware 뒤의 module middleware chain에 참여하는 module-level middleware입니다. | Route-scoped가 아니므로 scrape route만 보호하려면 `endpointMiddleware`를 사용하세요. |
| `endpointMiddleware` | 설정된 scrape endpoint에만 바인딩되는 class-based `@fluojs/http` middleware constructor입니다. | `path: false`일 때만 무시됩니다. `''`를 포함한 모든 문자열 `path`는 활성 endpoint path입니다. 함수나 global middleware declaration은 이 option의 계약 밖입니다. |

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="http-path-label-정규화"></a><a id="custom-path-label-정규화"></a><a id="http-duration-histogram-bucket-구성"></a>[HTTP path label 정규화](./docs/guides/http.ko.md)
- <a id="메트릭-엔드포인트-보호-또는-비활성화"></a>[메트릭 엔드포인트 보호 또는 비활성화](./docs/guides/endpoint.ko.md)
- <a id="custom-metric은-한-번-생성하고-재사용하기"></a><a id="framework-metric과-app-metric이-하나의-registry를-공유하기"></a><a id="중복-메트릭-이름은-계속-빠르게-실패합니다"></a>[Custom metric은 한 번 생성하고 재사용하기](./docs/guides/registry.ko.md)
- <a id="런타임-플랫폼-텔레메트리"></a><a id="런타임-플랫폼-텔레메트리-스크레이프-계약"></a><a id="기본-프로세스node-메트릭-비활성화"></a>[런타임 플랫폼 텔레메트리](./docs/guides/telemetry.ko.md)
- <a id="공개-api"></a><a id="운영-기본값"></a><a id="호환-가능한-중복-사본"></a>[공개 API](./docs/reference/api.ko.md)
- [공유 registry](./docs/shared-registry.ko.md)

## 관련 패키지

- `@fluojs/http`: 컨트롤러 및 미들웨어 인프라를 제공합니다.
- `@fluojs/runtime`: 플랫폼 셸 및 모듈 정의 로직을 제공합니다.
- `@fluojs/terminus`: 헬스체크 통합을 위해 메트릭과 함께 자주 사용됩니다.

<a id="예제-소스"></a>

## 예제

- `integration-apps/ops-metrics-terminus/src/app.ts`: Metrics 및 Terminus 모듈 구성 예제.
- `packages/metrics/src/metrics-module.test.ts`: 다양한 레지스트리 모드 및 HTTP 정규화 테스트.
