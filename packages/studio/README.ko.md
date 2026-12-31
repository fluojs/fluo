# @fluojs/studio

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->

fluo 진단을 위한 CLI sidecar 및 React viewer workflow입니다. Node dev-runner live MVP와 기존 static/report artifact 로딩을 함께 지원합니다.

## 설치

대부분의 애플리케이션 프로젝트는 Studio를 개발 전용 의존성으로 설치합니다. CLI가 `fluo dev --studio`, `fluo inspect --mermaid`, 패키징된 viewer 접근을 위해 Studio를 해석하며, 애플리케이션 런타임 자체는 Studio를 직접 import하지 않습니다.

Studio는 Node.js tooling package이며 배포 package의 `engines.node` field와 동일하게 Node.js `>=24.0.0 <27`을 요구합니다. 공유 declaration과 wire reader는 portable [`@fluojs/diagnostics`](../diagnostics/README.ko.md)가 소유하고 Studio는 이를 소비합니다. Studio는 `@fluojs/runtime`을 설치하지 않으므로 배포 engine floor는 runtime package로 인해 좁아지지 않습니다. 패키징된 viewer subpath는 Bun, Deno, Cloudflare Workers fallback workflow가 만든 artifact를 표시하는 경우에도 Node package resolution으로 해석합니다.

기존 Studio root helper/type는 유지되는 public facade입니다. `parseStudioPayload`, `parseStudioLiveEvent`, `validateStudioLiveEvent`, `isStudioLiveEvent`는 diagnostics의 공유 reader를 소비하며 filter/Mermaid/viewer는 Studio에 남습니다. Optional wire와 normalized parsed route, version/validation/privacy 의미는 유지합니다. UI 없이 데이터를 읽는 새 consumer는 [선택적 diagnostics import 마이그레이션](../../docs/getting-started/migrate-diagnostics.ko.md)을 따르세요.

```bash
pnpm add -D @fluojs/studio
```

배포 패키지나 runtime automation이 실행 중에 `@fluojs/studio`를 import하는 경우에만 일반 dependency로 설치합니다.

```bash
pnpm add @fluojs/studio
```

배포된 패키지는 다음 caller-facing entrypoint를 제공합니다.

- `@fluojs/studio`: canonical snapshot 파싱, 필터링, Mermaid graph 렌더링 헬퍼와 runtime-connected Studio live event 계약
- `fluo-studio-viewer`가 공개 실행 경로이며 패키징된 React 브라우저 viewer를 시작합니다.
- `@fluojs/studio/viewer`는 패키징된 HTML 진입 파일이 필요한 호출자를 위한 통합용 asset-resolution 계약으로만 제공합니다.

## 빠른 시작: 라이브 개발 도구

로컬 앱을 runtime-connected Studio sidecar와 함께 실행합니다.

```bash
fluo dev --studio
```

`fluo dev --studio`는 일반 dev process를 실행하고, token-protected local sidecar를 시작하며, 앱이 `@fluojs/runtime`을 import하기 전에 명시적인 Studio runtime config를 Node 앱 child에 주입하고 다음과 같은 URL을 출력합니다.

```text
[fluo] Studio listening at http://127.0.0.1:51234/?token=...
```

그 URL을 열면 live React Studio dashboard에서 런타임 상태를 볼 수 있습니다. Dashboard 코드는 `src/app`, `src/pages`, `src/widgets`, `src/features`, `src/entities`, `src/shared`의 Feature-Sliced Design layer로 구성되며, static/report viewer가 여러 widget에서 공유하는 rendering helper는 root-level viewer file이 아니라 `src/shared/lib`에 둡니다.

Studio는 CLI가 실행하는 sidecar/viewer workflow입니다. fluo runtime 안에 mount하는 application module이 아닙니다. Live MVP는 Node dev-runner 경로를 대상으로 하며, non-Node 프로젝트는 dedicated Bun, Deno, Workers bridge가 구현되고 검증될 때까지 정적/리포트 inspect workflow를 사용해야 합니다.

Live mode는 다음을 보여줍니다.

- connection state(`connecting`, `connected`, `restarting`, `reconnecting`, `stale`, `disconnected`, `error`)
- module/provider/controller/route graph node와 import/export/ownership/dependency edge
- `react-page`를 일반 `http` handler와 구분하고 effective path parameter name을 보여주는 HTTP method/path/controller handler route descriptor
- route/handler correlation, success/error, status code, duration을 포함한 최근 request flow
- live 및 static/report 데이터의 bootstrap timing summary
- severity, target, message, 가능한 fix hint가 포함된 runtime/request diagnostics

Runtime inspection integration은 임의의 문자열 route `kind` marker를 유지할 수 있습니다. Live Studio wire boundary에서는 `react-page`를 별도로 유지하고, 생략된 `kind`만 `http`로 기본 설정합니다. 제공된 모든 `kind`는 문자열이어야 하며 non-string 값은 거부합니다. Studio는 허용된 route kind 문자열을 end-to-end로 보존합니다. 정규화된 각 route는 해당 route graph node의 명시적 correlation key인 `graphNodeId`도 포함하므로 viewer가 Runtime의 private node-ID 정책을 다시 구현하거나 중복될 수 있는 display label로 선택하지 않습니다. Runtime producer는 기존 graph node ID를 변경하지 않고 항상 이 field를 내보냅니다. 저장된 legacy artifact는 이를 생략할 수 있으며, Studio는 해당 input을 parse할 때 이전 `route:<sanitized-route-id>` 값을 한 번만 파생합니다.

MVP request flow는 route/handler와 dependency-graph correlation을 의미합니다. full method-level service call-chain tracing은 아직 포함하지 않습니다.

## 핵심 API

`parseStudioPayload` · `parseStudioLiveEvent` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

사이드카는 기본적으로 `127.0.0.1`에 바인딩됩니다. 런타임 계측은 별도로 설정해야 합니다.

뷰어는 요청을 최대 80건까지 표시합니다. 스냅샷의 마지막 80건은 전달받은 순서대로 유지하고, 새 라이브 요청을 처음 관측할 때마다 목록 맨 위에 추가합니다. 80건을 초과하면 `startedAt`과 관계없이 남아 있는 스냅샷의 첫 행을 제거합니다. 라이브 요청만 남으면 목록의 마지막 행을 제거합니다.

같은 사이드카 `epoch` 안에서 재연결하면 요청 목록에 마지막으로 적용한 `sequence`를 유지합니다. 이 값 이하의 순번으로 요청이나 스냅샷이 재전송돼도 요청 목록과 선택은 바뀌지 않습니다. 진단을 포함한 나머지 스냅샷 데이터는 그대로 적용한 뒤 후속 이벤트를 처리합니다. 더 높은 순번의 이벤트는 기존 요청을 갱신할 수 있습니다. 이 판정은 사이드카가 이벤트를 순서대로 전송한다는 전제에 따르며, 누락된 이벤트를 복구하지는 않습니다.

뷰어는 `requestId`, 시작 시각(`startedAt`), `method`, `path`, 런타임이 정제한 `url`로 요청을 구분합니다. `2026-05-28t00:00:03z`와 `2026-05-28T00:00:03+00:00`처럼 같은 시각을 나타내는 표기는 동일하게 처리하고, 지원하지 않는 시각 표기는 원문 그대로 비교합니다. 상태, 핸들러, 라우트가 바뀌면 기존 위치에서 갱신합니다. 새 요청이 목록에 있는 ID를 재사용하면 시작 이벤트를 놓쳤더라도 해당 행만 교체합니다. 다섯 값이 모두 같으면 새 요청과 기존 요청의 갱신 또는 재전송을 구분할 수 없습니다.

뷰어는 목록에서 제거한 요청의 기록이 남아 있는 동안 그 요청의 갱신을 무시합니다. 진행 중에 제거한 요청은 최대 1,000건을 사이드카 시퀀스 기준 최대 1,000단계까지 추적합니다. 추적이 끝난 요청은 현재 표시된 ID의 이전 요청을 포함해 최대 80건의 식별 정보를 별도로 보관합니다. 기록이 사라지면 늦게 도착한 갱신을 새 요청으로 볼 수 있습니다. 진행 중 요청의 기록이 만료되거나 한도를 넘긴 뒤에는 목록에 없는 ID의 `started` 이외 이벤트에 한해 시작 시각을 비교합니다. 목록이 가득 차 있고 해당 요청이 모든 행보다 먼저 시작했다면 기존 행을 유지합니다.

## 릴리스 정책

- `@fluojs/studio`는 fluo의 intended public publish surface에 포함되는 공개 배포 패키지입니다.
- 애플리케이션 쪽 CLI/viewer 계약은 개발 전용 설치(`pnpm add -D @fluojs/studio`)입니다. Studio helper를 import하는 runtime tooling은 일반 dependency(`pnpm add @fluojs/studio`)로 선언해야 합니다. 저장소 내부 개발 경로는 계속 `pnpm --dir packages/studio dev`를 사용합니다.
- 공개 패키지 표면에는 breaking import migration이 포함됩니다. `@fluojs/studio/contracts`는 제거되었으므로 import를 `@fluojs/studio`로 옮기세요. Live devtool 계약, file-first parsing, filtering, graph rendering, report artifact reader는 계속 지원합니다.

## 로컬 보안 모델

- Studio sidecar는 기본적으로 `127.0.0.1`에 bind됩니다.
- Runtime ingestion과 browser state/SSE API는 실행마다 생성되는 token을 요구합니다.
- Sidecar는 기본적으로 CORS를 활성화하지 않습니다.
- Request body는 기본적으로 수집하지 않습니다. Live request event는 method/path/url/request id/route/handler/status/duration/error metadata만 포함합니다.
- Live request event validation은 Studio UI state가 값을 보관하기 전에 privacy-sensitive `body`, `headers`, `payload`, `rawBody`, `requestBody`, `responseBody`를 포함한 body-like payload field를 거부합니다.
- Runtime Studio instrumentation은 CLI가 제공한 명시적 Studio config가 있을 때만 활성화됩니다. Runtime package source는 `process.env`를 직접 읽지 않으며, 유효한 injected config가 없으면 runtime 동작은 no-op입니다.

## 런타임 지원 매트릭스

| Runtime target | MVP expectation |
| --- | --- |
| Node dev-runner | `fluo dev --studio`를 통한 live sidecar support target입니다. CLI가 명시적인 Studio runtime config를 Node 앱 child에 주입하고 snapshot/request/timing/diagnostic lifecycle event를 stream합니다. Static inspect artifact도 계속 지원합니다. |
| Bun | 이번 MVP에서는 live sidecar event를 활성화하지 않습니다. Dedicated bridge를 구현하고 검증하기 전까지 `fluo dev --studio`는 Bun 프로젝트를 거부합니다. Migration fallback으로 `fluo inspect` JSON/report artifact, Mermaid output, 패키징된 viewer를 사용합니다. |
| Deno | 이번 MVP에서는 live sidecar event를 활성화하지 않습니다. Dedicated bridge를 구현하고 검증하기 전까지 `fluo dev --studio`는 Deno 프로젝트를 거부합니다. Migration fallback으로 `fluo inspect` JSON/report artifact, Mermaid output, 패키징된 viewer를 사용합니다. |
| Cloudflare Workers | 별도 worker bridge를 구현하고 검증하지 않는 한 이번 MVP에서는 live sidecar event가 unsupported입니다. Migration fallback으로 static inspect/report artifact와 패키징된 viewer를 사용합니다. |

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="정적리포트-호환성"></a><a id="향후-방향"></a>[정적/리포트 호환성 · 향후 방향](./docs/guides/reports.ko.md)
- <a id="공개-api"></a><a id="root-type-export"></a><a id="배포-패키지-진입점"></a><a id="제거된-contracts-subpath-마이그레이션"></a>[공개 API](./docs/reference/api.ko.md)
- [공개 타입](./docs/public-types.ko.md)

## 관련 패키지

- **[@fluojs/cli](../cli/README.ko.md)**: `fluo dev --studio`와 inspect/export 명령을 제공합니다.
- **[@fluojs/runtime](../runtime/README.ko.md)**: live snapshot, request trace, timing, diagnostics를 생산합니다.

<a id="예제-소스"></a>

## 예제

- [main.tsx](./src/main.tsx) - React 브라우저 viewer 진입점
- [contracts.ts](./src/contracts.ts) - static/live Studio 계약 정의
