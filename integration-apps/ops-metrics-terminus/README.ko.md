# ops-metrics-terminus 예제

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

`@fluojs/metrics`와 `@fluojs/terminus`에 초점을 둔 runnable fluo 운영 예제입니다. 작은 앱에서 runtime health/readiness, Prometheus scrape, custom metric이 어떻게 함께 맞물리는지를 보여줍니다.

## 이 예제가 보여주는 것

- HTTP 계측과 endpoint middleware를 포함한 `MetricsModule.forRoot(...)` 기반 `/metrics`
- `TerminusModule.forRoot(...)`를 통한 `/health`, `/ready`
- 의도적으로 shared Registry 위에서 application-facing `MetricsService`를 통해 등록한 custom Prometheus counter 하나
- Template-normalized HTTP request label과 token-protected metrics scraping
- terminus와 metrics에 함께 노출되는 runtime-aligned health/readiness semantics
- `@fluojs/testing`을 사용한 unit / integration / e2e 스타일 검증

## 라우트

- `GET /ops/jobs/trigger` — 예제용 custom counter 증가
- `GET /metrics` — 이 runnable 예제에서 `x-metrics-token: secret-token`으로 보호되는 Prometheus scrape endpoint
- `GET /health`
- `GET /ready`

## 실행 방법

저장소 루트에서:

```sh
pnpm install
pnpm vitest run integration-apps/ops-metrics-terminus
```

## 프로젝트 구조

```text
integration-apps/ops-metrics-terminus/
├── src/
│   ├── app.ts
│   ├── main.ts
│   ├── app.test.ts
│   └── ops/
│       ├── metrics-registry.ts
│       ├── ops.module.ts
│       ├── ops.controller.ts
│       └── ops-metrics.service.ts
├── README.md
└── README.ko.md
```

## 권장 읽기 순서

1. `src/app.ts` — metrics + terminus 등록, HTTP 계측, scrape endpoint 보호
2. `src/ops/metrics-registry.ts` — `FluoFactory.create(..., { providers: opsMetricsBootstrapProviders })`에 전달하는 shared Registry ownership
3. `src/ops/ops-metrics.service.ts` — application-facing `MetricsService` custom counter 등록과 재사용
4. `src/ops/ops.controller.ts` — metrics 상태를 바꾸는 라우트
5. `src/app.test.ts` — `Test.createApp(...).request(...).send()` 기반 `/health`, `/ready`, `/metrics`, custom route 검증

## 관련 문서

- `../README.ko.md` — 공식 examples 인덱스
- `../../docs/getting-started/first-feature-path.ko.md`
- `../../docs/architecture/observability.ko.md`
- `../../packages/metrics/README.ko.md`
- `../../packages/terminus/README.ko.md`
