# Public types

[All topics](./README.md) · [Related section](./reference/api.md#root-type-exports) · [한국어](./public-types.ko.md)

## Root type exports

| Type export | Description |
|---|---|
| `FilterState` | Query, readiness status, and diagnostic severity filters applied by Studio without mutating the source snapshot. |
| `ParsedPayload` | Return shape from `parseStudioPayload(rawJson)`, including the parsed `StudioPayload` and original JSON string. |
| `BootstrapTimingDiagnostics` / `BootstrapTimingPhase` | Versioned bootstrap timing artifact contract; timing may be omitted, but present malformed or non-finite values are rejected. |
| `PlatformCheckResult` | One named readiness or health check outcome in a platform report. |
| `PlatformDiagnosticIssue` | Studio-owned runtime-neutral diagnostic issue contract for Studio consumers. |
| `PlatformDiagnosticSeverity` | Diagnostic severity union used by filters and live diagnostics. |
| `PlatformHealthReport` / `PlatformHealthStatus` | Aggregate health result and its status union. |
| `PlatformReadinessStatus` | Readiness status union used by filters and graph annotations. |
| `PlatformReadinessReport` | Aggregate readiness result for a platform snapshot. |
| `PlatformShellSnapshot` | Studio-owned runtime-neutral snapshot contract for inspect artifacts. |
| `PlatformSnapshot` / `PlatformState` | Per-component snapshot contract and lifecycle state union. |
| `StudioInspectionSnapshot` | Static inspect snapshot that optionally carries validated compiled route descriptors. |
| `StudioPayload` | Static artifact envelope containing a snapshot, timing diagnostics, and/or report artifact. |
| `StudioReportArtifact` | CI/support report artifact produced by `fluo inspect --report`. |
| `StudioReportSummary` | Stable summary fields embedded in a report artifact. |
| `StudioConnectionState` | UI-side connection state for live or static Studio sessions. |
| `StudioConnectionStatus` | Connection status union, including live lifecycle states and `static`. |
| `StudioDisconnectPayload` | Live disconnect lifecycle payload. |
| `StudioGraphEdge` | Serializable edge in the runtime-connected Studio dependency graph. |
| `StudioGraphEdgeKind` | Edge kind union for imports, ownership, route exposure, dependency, and export relationships. |
| `StudioGraphNode` | Serializable node in the runtime-connected Studio dependency graph. |
| `StudioGraphNodeKind` | Node kind union for modules, providers, controllers, routes, platform nodes, and external dependencies. |
| `StudioHeartbeatPayload` | Live heartbeat payload used to keep sidecar/UI sessions fresh. |
| `StudioLiveDiagnostic` | Runtime diagnostic shape surfaced by the live diagnostics panel. |
| `StudioLiveEvent` | Versioned sidecar/SSE event union for snapshots, requests, timing, diagnostics, restarts, disconnects, and heartbeats. |
| `StudioLiveEventBase` | Generic base envelope shared by all live Studio events. |
| `StudioLiveEventSource` | App/runtime source metadata attached to live Studio events. |
| `StudioLiveSnapshot` | Live graph/routes/requests/timing/diagnostics snapshot consumed by the React UI. |
| `StudioRequestStatus` | Request lifecycle status union used by live request traces. |
| `StudioRequestTrace` | Request trace metadata emitted without request or response bodies. |
| `StudioRestartPayload` | Runtime/app restart lifecycle payload emitted by CLI-owned dev supervision. |
| `StudioRouteDescriptor` | Live/static wire-input route descriptor with `kind`, method/effective path, parameter names, controller-handler identity, and optional legacy-compatible `graphNodeId` correlation. |
| `StudioRouteKind` | Open string route kind accepted by Studio validators and Runtime producers; arbitrary string markers are preserved, omitted input defaults to `http`, and non-string input is rejected. |
| `StudioNormalizedRouteDescriptor` | Parsed route descriptor with required `graphNodeId` correlation and legacy `kind` and `params` defaults materialized. |
| `StudioParsedInspectionSnapshot` / `StudioParsedLiveSnapshot` / `StudioParsedPayload` / `StudioParsedLiveEvent` | Parsed outputs that expose normalized route entries while preserving the legacy optional wire-input contract. |

See the [Static/report compatibility contract](./guides/reports.md#staticreport-compatibility).
