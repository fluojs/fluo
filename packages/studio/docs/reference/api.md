# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

Studio is primarily a CLI-launched sidecar and browser viewer, but the published package also exposes documented contracts used by tooling and automation. Treat `@fluojs/studio` as the canonical owner of snapshot parsing, filtering, Mermaid graph rendering, and live Studio event validation semantics. The root export directly owns every public helper and type.

Bootstrap timing phase names accept only `bootstrap_module`, `register_runtime_tokens`, `resolve_lifecycle_instances`, `run_bootstrap_lifecycle`, and `create_dispatcher`; all other values are rejected in static payloads and live timing events.

| Contract | Description |
|---|---|
| `parseStudioPayload(rawJson)` | Accepts raw snapshot JSON, standalone timing JSON, snapshot+timing envelopes, and `fluo inspect --report` artifacts; returns the parsed payload plus the original JSON string. |
| `applyFilters(snapshot, filter)` | Applies readiness/severity/query filters without mutating the source snapshot. |
| `renderMermaid(snapshot)` | Produces Mermaid graph text from the loaded platform graph, including internal component dependency edges and external dependency nodes. Filtered snapshots render deterministically, producing identical Mermaid text before and after JSON serialization. |
| `parseStudioLiveEvent(rawJson)` / `validateStudioLiveEvent(value)` | Validate runtime-connected sidecar/SSE envelopes and return normalized route entries before UI state consumes them. |
| `isStudioLiveEvent(value)` | Runtime-safe type guard for checking sidecar/SSE envelopes before parsing or dispatch. |
| `StudioLiveSnapshot` | Live graph/routes/requests/timing/diagnostics snapshot consumed by the React UI. |
| `StudioLiveEvent` | Versioned live event envelope for `snapshot`, `request`, `timing`, `diagnostic`, `restart`, `disconnect`, and `heartbeat`. |
| `StudioPayload` / `StudioInspectionSnapshot` / `StudioReportArtifact` / `StudioReportSummary` | Static/report compatibility contracts, including optional compiled route diagnostics; Studio renders report artifacts with their canonical seven-field summary and derives the same view from raw snapshots or snapshot-plus-timing envelopes, marking unavailable raw-snapshot timing explicitly. |

### Root type exports

Import public types from `@fluojs/studio`. Representative static/report types include
`FilterState`, `ParsedPayload`, `BootstrapTimingDiagnostics`, `PlatformDiagnosticIssue`,
`PlatformShellSnapshot`, `StudioInspectionSnapshot`, `StudioPayload`, `StudioReportArtifact`,
and `StudioReportSummary`. Live types include `StudioConnectionState`, `StudioGraphNode`,
`StudioGraphEdge`, `StudioLiveDiagnostic`, `StudioLiveEvent`, `StudioLiveSnapshot`,
and `StudioRequestTrace` (metadata only, without request or response bodies).

`StudioRouteDescriptor` is the live/static wire input; `StudioRouteKind` preserves arbitrary string
markers, defaults omitted input to `http`, and rejects non-string input.
`StudioNormalizedRouteDescriptor` requires `graphNodeId` and materializes legacy `kind` and `params`
defaults. `StudioParsedInspectionSnapshot`, `StudioParsedLiveSnapshot`, `StudioParsedPayload`,
and `StudioParsedLiveEvent` expose normalized route entries while retaining legacy wire compatibility.
See the [public type detail guide](https://github.com/fluojs/fluo/blob/main/packages/studio/docs/public-types.md)
for the full root type table.

### Published package entrypoints

- `@fluojs/studio`: root helper barrel for snapshot parsing/filtering/rendering and live contracts.
- `fluo-studio-viewer`: public CLI launch path for the packaged React browser viewer bundle.
- `@fluojs/studio/viewer`: integration asset-resolution subpath for the packaged `dist/index.html` file.

`@fluojs/studio/viewer` is only the integration asset-resolution contract: callers resolve the packaged HTML file path, not a JavaScript module or TypeScript declaration entrypoint.

### Migration from the removed contracts subpath

`@fluojs/studio/contracts` is no longer exported. Replace every helper and type import with `@fluojs/studio`; the helper behavior and the wire-input optional fields versus normalized parsed-output required fields are unchanged. For newly persisted inspect artifacts, write a versioned report with `fluo inspect <module-path> --report --output <path>`; existing raw snapshot and timing artifact readers remain supported.
