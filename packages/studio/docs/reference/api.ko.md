# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

Studio는 주로 CLI가 실행하는 sidecar와 browser viewer이지만, 배포된 패키지는 도구/자동화가 사용할 수 있는 계약도 함께 공개합니다. `@fluojs/studio`를 snapshot parsing, filtering, Mermaid graph rendering, live Studio event validation 의미론의 canonical owner로 취급합니다. Root export가 모든 public helper와 type을 직접 소유합니다.

Bootstrap timing phase 이름은 `bootstrap_module`, `register_runtime_tokens`, `resolve_lifecycle_instances`, `run_bootstrap_lifecycle`, `create_dispatcher`만 허용하며, 그 밖의 모든 값은 static payload와 live timing event에서 거부됩니다.

| 규격 | 설명 |
|---|---|
| `parseStudioPayload(rawJson)` | raw snapshot JSON, standalone timing JSON, snapshot+timing envelope, `fluo inspect --report` artifact를 받아 parsed payload와 원본 JSON string을 반환합니다. |
| `applyFilters(snapshot, filter)` | 원본 snapshot을 변경하지 않고 readiness/severity/query filter를 적용합니다. |
| `renderMermaid(snapshot)` | 내부 component dependency edge와 외부 dependency node를 포함해 로드된 platform graph를 Mermaid text로 변환합니다. 필터링된 snapshot은 JSON 직렬화 전후에 동일한 Mermaid text로 결정론적으로 렌더링됩니다. |
| `parseStudioLiveEvent(rawJson)` / `validateStudioLiveEvent(value)` | UI state가 사용하기 전에 runtime-connected sidecar/SSE envelope를 검증하고 normalized route entry를 반환합니다. |
| `isStudioLiveEvent(value)` | parsing 또는 dispatch 전에 sidecar/SSE envelope를 확인하는 runtime-safe type guard입니다. |
| `StudioLiveSnapshot` | React UI가 소비하는 live graph/routes/requests/timing/diagnostics snapshot입니다. |
| `StudioLiveEvent` | `snapshot`, `request`, `timing`, `diagnostic`, `restart`, `disconnect`, `heartbeat`를 위한 versioned live event envelope입니다. |
| `StudioPayload` / `StudioInspectionSnapshot` / `StudioReportArtifact` / `StudioReportSummary` | Optional compiled route diagnostics를 포함하는 static/report 호환성 계약이며, Studio는 report artifact의 canonical seven-field summary를 렌더링하고 raw snapshot 또는 snapshot-plus-timing envelope에서는 같은 view를 파생하며 raw snapshot에 timing이 없음을 명시적으로 표시합니다. |

### Root type export

공개 타입은 `@fluojs/studio`에서 import합니다. 대표 static/report 타입은
`FilterState`, `ParsedPayload`, `BootstrapTimingDiagnostics`, `PlatformDiagnosticIssue`,
`PlatformShellSnapshot`, `StudioInspectionSnapshot`, `StudioPayload`, `StudioReportArtifact`,
`StudioReportSummary`입니다. Live 타입에는 `StudioConnectionState`, `StudioGraphNode`,
`StudioGraphEdge`, `StudioLiveDiagnostic`, `StudioLiveEvent`, `StudioLiveSnapshot`,
`StudioRequestTrace`(request/response body 없는 metadata)가 포함됩니다.

`StudioRouteDescriptor`는 live/static wire input입니다. `StudioRouteKind`는 임의 문자열 marker를
보존하고 생략 시 `http`가 기본이며 non-string 입력은 거부합니다.
`StudioNormalizedRouteDescriptor`는 `graphNodeId`가 필수이고 legacy `kind`와 `params` default를
materialize합니다. `StudioParsedInspectionSnapshot`, `StudioParsedLiveSnapshot`, `StudioParsedPayload`,
`StudioParsedLiveEvent`는 legacy wire 호환성을 유지하며 normalized route entry를 노출합니다.
전체 root type 표는 [공개 타입 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/studio/docs/public-types.ko.md)를 참고하세요.

### 배포 패키지 진입점

- `@fluojs/studio`: snapshot parsing/filtering/rendering과 live contract용 root helper barrel
- `fluo-studio-viewer`: 패키징된 React 브라우저 viewer bundle을 위한 공개 CLI 실행 경로
- `@fluojs/studio/viewer`: 패키징된 `dist/index.html` 파일을 위한 integration asset-resolution subpath

`@fluojs/studio/viewer`는 통합용 asset-resolution 계약으로만 제공됩니다. 호출자는 JavaScript module이나 TypeScript declaration entrypoint가 아니라 패키징된 HTML 파일 경로를 resolve합니다.

### 제거된 contracts subpath 마이그레이션

`@fluojs/studio/contracts`는 더 이상 export되지 않습니다. 모든 helper와 type import를 `@fluojs/studio`로 바꾸세요. Helper 동작과 wire-input optional field 및 normalized parsed-output required field의 차이는 변하지 않습니다. 새 inspect artifact는 `fluo inspect <module-path> --report --output <path>`로 versioned report를 저장하고, 기존 raw snapshot과 timing artifact reader는 계속 지원합니다.
