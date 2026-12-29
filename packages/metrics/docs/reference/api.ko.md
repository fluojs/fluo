# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

- `MetricsModule.forRoot(options)`
- 의도적으로 공유하는 `Registry`를 위한 bootstrap 전용 token `METRICS_REGISTRY`
- `MetricsService` 및 `counter(...)`, `gauge(...)`, `histogram(...)`, `getRegistry()`
- `METER_PROVIDER` (Token)
- `PrometheusMeterProvider`
- Meter abstraction type: `MeterProvider`, `MeterCounter`, `MeterGauge`, `MeterHistogram`
- `HttpMetricsMiddleware` 및 HTTP path-label 옵션 타입
- `provider`(현재는 `'prometheus'`만 지원), module-level `middleware`, endpoint-scoped `endpointMiddleware`를 포함한 module option
- `@fluojs/metrics/integration`이 `prom-client`에서 re-export한 `Registry`

### 운영 기본값

- `path`의 기본값은 `'/metrics'`입니다. `''`를 포함한 모든 문자열 path는 scrape endpoint를 노출하며, `path: false`로만 scrape endpoint를 완전히 비활성화할 수 있습니다.
- bootstrap `METRICS_REGISTRY` provider를 제공하지 않으면 application bootstrap마다 fresh isolated Registry, `MetricsService`, meter provider, telemetry collector set을 소유합니다.
- `METRICS_REGISTRY`는 `FluoFactory.create(..., { providers })`를 통해서만 전달합니다. 같은 token을 가진 관련 없는 module provider는 metrics ownership을 구성하지 않습니다.
- scrape response는 active Registry의 Prometheus content type과 Registry contents를 사용합니다.
- `defaultMetrics`의 기본값은 `true`이며, `defaultMetrics: false`로 해당 Registry의 Prometheus 기본 프로세스/Node.js collector를 끌 수 있습니다.
- `endpointMiddleware`는 class-based route-scoped middleware를 스크레이프 엔드포인트에만 바인딩합니다. HTTP 계측이 활성화된 경우 endpoint middleware 실패는 내장 HTTP collector에 집계됩니다.
- HTTP 메트릭은 `http: true` 또는 `http` 옵션 객체를 전달한 경우에만 설치되며, 설치된 뒤에는 기본적으로 템플릿 기반 경로 라벨 정규화를 사용합니다.
- `http.durationHistogramBuckets`는 내장 HTTP request duration histogram bucket을 명시적인 초 단위 경계로 대체합니다.
- 내장 HTTP collector는 같은 Registry를 공유하는 모듈 인스턴스 사이에서 framework-owned이고 예상 label schema 및 일치하는 HTTP instrumentation configuration을 가진 경우에만 재사용됩니다. 플랫폼 텔레메트리 Gauge는 framework-owned이고 예상 label schema를 가진 경우에만 재사용되며, 커스텀 애플리케이션 메트릭 이름 충돌은 Prometheus의 중복 이름 실패 동작을 유지합니다.
- Shared Registry 텔레메트리 refresh는 소유 metrics module이 하나라도 active인 동안 유지되고 마지막 module이 종료되면 원래 `metrics()` 함수를 복원합니다.
- raw path 라벨은 `allowUnsafeRawPathLabelMode: true`를 명시한 bounded internal route에서만 사용해야 합니다.
- 플랫폼 텔레메트리는 `PLATFORM_SHELL`이 실제로 누락된 경우에만 생략되며, 그 외 resolve 실패는 스크레이프를 실패시킵니다.
- 직전 성공 스크레이프에서 노출된 플랫폼 텔레메트리 시리즈는 `PLATFORM_SHELL`을 사용할 수 없게 된 스크레이프 또는 이후 module instance가 재사용된 Registry를 다른 플랫폼 snapshot으로 갱신한 스크레이프에서 제거됩니다.

### 호환 가능한 중복 사본

호환되는 same-realm `@fluojs/metrics` 사본은 정확히 같은 `Registry`에 이미 등록된 framework-owned HTTP collector와 default collector를 인식합니다. Registry-bound ownership metadata만 재사용하며 독립 Registry, application telemetry, capability detection은 공유하지 않습니다. platform capability detection은 이 contract와 별도이며 #3822의 범위입니다. 호환되는 물리 `prom-client` 사본의 실제 `Registry`는 collector나 telemetry mutation 전에 complete public Registry surface를 검증한 경우에만 bootstrap provider boundary에서 허용하며, 불완전한 lookalike는 거부합니다.
