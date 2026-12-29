# 공개 타입

[전체 주제](./README.ko.md) · [관련 항목](./reference/api.ko.md#root-type-export) · [English](./public-types.md)

## Root type export

| Type export | 설명 |
|---|---|
| `FilterState` | 원본 snapshot을 변경하지 않고 Studio가 적용하는 query, readiness status, diagnostic severity filter입니다. |
| `ParsedPayload` | `parseStudioPayload(rawJson)`의 반환 shape로, parsed `StudioPayload`와 원본 JSON string을 포함합니다. |
| `BootstrapTimingDiagnostics` / `BootstrapTimingPhase` | Versioned bootstrap timing artifact 계약입니다. timing은 생략할 수 있지만, 명시된 malformed 또는 non-finite 값은 거부합니다. |
| `PlatformCheckResult` | Platform report의 이름 있는 readiness 또는 health check 결과입니다. |
| `PlatformDiagnosticIssue` | Studio 소비자를 위한 Studio-owned runtime-neutral diagnostic issue 계약입니다. |
| `PlatformDiagnosticSeverity` | Filter와 live diagnostic에서 사용하는 diagnostic severity union입니다. |
| `PlatformHealthReport` / `PlatformHealthStatus` | Aggregate health 결과와 status union입니다. |
| `PlatformReadinessStatus` | Filter와 graph annotation에서 사용하는 readiness status union입니다. |
| `PlatformReadinessReport` | Platform snapshot의 aggregate readiness 결과입니다. |
| `PlatformShellSnapshot` | Inspect artifact를 위한 Studio-owned runtime-neutral snapshot 계약입니다. |
| `PlatformSnapshot` / `PlatformState` | Component별 snapshot 계약과 lifecycle state union입니다. |
| `StudioInspectionSnapshot` | 검증된 compiled route descriptor를 optional로 포함하는 static inspect snapshot입니다. |
| `StudioPayload` | Snapshot, timing diagnostics, report artifact를 담을 수 있는 static artifact envelope입니다. |
| `StudioReportArtifact` | `fluo inspect --report`가 생성하는 CI/support report artifact입니다. |
| `StudioReportSummary` | Report artifact에 포함되는 stable summary field입니다. |
| `StudioConnectionState` | Live 또는 static Studio session을 위한 UI-side connection state입니다. |
| `StudioConnectionStatus` | Live lifecycle state와 `static`을 포함하는 connection status union입니다. |
| `StudioDisconnectPayload` | Live disconnect lifecycle payload입니다. |
| `StudioGraphEdge` | Runtime-connected Studio dependency graph의 serializable edge입니다. |
| `StudioGraphEdgeKind` | Import, ownership, route exposure, dependency, export 관계를 나타내는 edge kind union입니다. |
| `StudioGraphNode` | Runtime-connected Studio dependency graph의 serializable node입니다. |
| `StudioGraphNodeKind` | Module, provider, controller, route, platform node, external dependency를 나타내는 node kind union입니다. |
| `StudioHeartbeatPayload` | Sidecar/UI session을 fresh 상태로 유지하는 live heartbeat payload입니다. |
| `StudioLiveDiagnostic` | Live diagnostics panel에 표시되는 runtime diagnostic shape입니다. |
| `StudioLiveEvent` | Snapshot, request, timing, diagnostic, restart, disconnect, heartbeat를 위한 versioned sidecar/SSE event union입니다. |
| `StudioLiveEventBase` | 모든 live Studio event가 공유하는 generic base envelope입니다. |
| `StudioLiveEventSource` | Live Studio event에 붙는 app/runtime source metadata입니다. |
| `StudioLiveSnapshot` | React UI가 소비하는 live graph/routes/requests/timing/diagnostics snapshot입니다. |
| `StudioRequestStatus` | Live request trace에서 쓰는 request lifecycle status union입니다. |
| `StudioRequestTrace` | Request/response body 없이 emit되는 request trace metadata입니다. |
| `StudioRestartPayload` | CLI-owned dev supervision이 emit하는 runtime/app restart lifecycle payload입니다. |
| `StudioRouteDescriptor` | `kind`, method/effective path, parameter name, controller-handler identity, optional legacy-compatible `graphNodeId` correlation을 포함하는 live/static wire-input route descriptor입니다. |
| `StudioRouteKind` | Studio validator와 Runtime producer가 수용하는 open string route kind입니다. 임의의 문자열 marker는 보존하고, 생략된 입력은 `http`로 기본 설정하며, non-string 입력은 거부합니다. |
| `StudioNormalizedRouteDescriptor` | 필수 `graphNodeId` correlation과 legacy `kind`, `params` default가 materialize된 parsed route descriptor입니다. |
| `StudioParsedInspectionSnapshot` / `StudioParsedLiveSnapshot` / `StudioParsedPayload` / `StudioParsedLiveEvent` | Legacy optional wire-input contract을 보존하면서 normalized route entry를 노출하는 parsed output입니다. |

[관련 문서의 정적/리포트 호환성 계약](./guides/reports.ko.md#정적리포트-호환성)을 참고하세요.
