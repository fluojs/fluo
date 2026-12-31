# @fluojs/studio

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->

CLI sidecar and React viewer workflow for fluo diagnostics, with a Node dev-runner live MVP and backward-compatible static/report artifact loading.

## Installation

Most application projects install Studio as a development-only dependency. The CLI resolves it for `fluo dev --studio`, `fluo inspect --mermaid`, and packaged viewer access, while the application runtime itself does not import Studio.

Studio is a Node.js tooling package and requires Node.js `>=24.0.0 <27`, matching the published package `engines.node` field. Portable [`@fluojs/diagnostics`](../diagnostics/README.md) owns shared declarations and wire readers consumed by Studio. Studio does not install `@fluojs/runtime`, so its published engine floor is not narrowed by runtime. The packaged viewer subpath is resolved by Node package resolution even when it displays artifacts produced by Bun, Deno, or Cloudflare Workers fallback workflows.

Existing Studio root helpers/types remain public facades. `parseStudioPayload`, `parseStudioLiveEvent`, `validateStudioLiveEvent`, `isStudioLiveEvent` consume diagnostics readers; filters/Mermaid/viewer remain in Studio. Optional wire versus normalized parsed routes and version/validation/privacy semantics remain unchanged. New consumers reading data without UI can follow the [optional diagnostics import migration](../../docs/getting-started/migrate-diagnostics.md).

```bash
pnpm add -D @fluojs/studio
```

Use a regular dependency only when a published package or runtime automation imports `@fluojs/studio` at runtime:

```bash
pnpm add @fluojs/studio
```

The published package serves these caller-facing entrypoints:

- `@fluojs/studio` for canonical snapshot parsing, filtering, Mermaid graph rendering helpers, and runtime-connected Studio live event contracts.
- `fluo-studio-viewer` is the public launch path for the packaged React browser viewer.
- `@fluojs/studio/viewer` is only the integration asset-resolution contract for callers that need the packaged HTML entry file.

## Quick Start: Live Devtool

Run a local app with the runtime-connected Studio sidecar:

```bash
fluo dev --studio
```

`fluo dev --studio` starts the normal dev process, starts a token-protected local sidecar, injects explicit Studio runtime config into the Node app child before it imports `@fluojs/runtime`, and prints a URL such as:

```text
[fluo] Studio listening at http://127.0.0.1:51234/?token=...
```

Open that URL to inspect the live React Studio dashboard. The dashboard is built with Feature-Sliced Design layers under `src/app`, `src/pages`, `src/widgets`, `src/features`, `src/entities`, and `src/shared`; cross-widget rendering helpers used by the static/report viewer live in `src/shared/lib` rather than root-level viewer files.

Studio is launched as a CLI-owned sidecar/viewer workflow. It is not an application module to mount inside your fluo runtime. The live MVP targets the Node dev-runner path; non-Node projects should use the static/report inspect workflow until dedicated Bun, Deno, or Workers bridges are implemented and verified.

Live mode shows:

- connection state (`connecting`, `connected`, `restarting`, `reconnecting`, `stale`, `disconnected`, `error`);
- module/provider/controller/route graph nodes and import/export/ownership/dependency edges;
- HTTP method/path/controller handler route descriptors that label `react-page` separately from ordinary `http` handlers and show effective path parameter names;
- recent request flow with route/handler correlation, success/error, status code, and duration;
- bootstrap timing summaries for live and static/report data;
- runtime/request diagnostics with severity, target, message, and fix hints where available.

Runtime inspection integrations may retain arbitrary string route `kind` markers. At the live Studio wire boundary, `react-page` remains distinct, and omitted `kind` defaults to `http`; every supplied `kind` must be a string, with non-string values rejected. Studio preserves accepted route kind strings end-to-end. Each normalized route also carries `graphNodeId`, the explicit correlation key for its route graph node, so the viewer never reconstructs Runtime's private node-ID policy or selects by a potentially duplicated display label. Runtime producers always emit this field without changing existing graph node IDs. Persisted legacy artifacts may omit it; Studio derives the previous `route:<sanitized-route-id>` value once while parsing those inputs.

MVP request flow intentionally means route/handler and dependency-graph correlation, not full method-level service call-chain tracing.

## Core APIs

`parseStudioPayload` · `parseStudioLiveEvent` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The sidecar binds to `127.0.0.1` by default. Runtime instrumentation requires explicit configuration.

The viewer keeps up to 80 requests. It loads the last 80 snapshot rows in the order supplied and places new live requests above them, newest observation first. On overflow, it removes the first remaining snapshot row regardless of `startedAt`. Once only live requests remain, it removes the last row.

Within one sidecar epoch, reconnecting does not reset the last `sequence` applied to the request list. Replayed requests and snapshots at or below that sequence leave the request rows and selection unchanged. Studio still applies the rest of each snapshot, including its diagnostics, before processing subsequent events. A higher sequence can still update a request. This check relies on the sidecar's ordered stream and does not recover missing events.

Studio identifies a request by `requestId`, start instant (`startedAt`), `method`, `path`, and the sanitized `url`. Equivalent timestamps such as `2026-05-28t00:00:03z` and `2026-05-28T00:00:03+00:00` match. Studio compares unsupported timestamps as written. Changes to status, handler, or route update the row in place. A new request reusing a visible ID replaces only that row, even if the start event was missed. If all five values match, Studio cannot distinguish a new request from an update or replay.

Studio ignores updates to known evictions. It tracks up to 1,000 in-flight evictions for up to 1,000 sidecar sequence steps and up to 80 retired requests, including expired predecessors of visible IDs. Beyond these limits, late updates can look new. After in-flight history expires or overflows, an event other than `started` for an absent ID cannot displace a full list if the request started strictly before every visible row.

## Release Policy

- `@fluojs/studio` is part of the intended public publish surface for fluo.
- The app-side CLI/viewer contract is development-only installation (`pnpm add -D @fluojs/studio`); runtime tooling that imports Studio helpers should declare a normal dependency (`pnpm add @fluojs/studio`). Local repo development still uses `pnpm --dir packages/studio dev`.
- The public package surface includes a breaking import migration: `@fluojs/studio/contracts` is removed, so migrate imports to `@fluojs/studio`. Live devtool contracts, file-first parsing, filtering, graph rendering, and report artifact readers remain supported.

## Local Security Model

- The Studio sidecar binds `127.0.0.1` by default.
- Runtime ingestion and browser state/SSE APIs require generated per-run tokens.
- The sidecar does not enable CORS by default.
- Request bodies are not captured by default. Live request events include method/path/url/request id/route/handler/status/duration/error metadata only.
- Live request event validation rejects body-like payload fields, including privacy-sensitive `body`, `headers`, `payload`, `rawBody`, `requestBody`, and `responseBody`, before Studio UI state can retain them.
- Runtime Studio instrumentation is activated only by explicit CLI-provided Studio config. Runtime package source does not read `process.env` directly; without valid injected config, runtime behavior is a no-op.

## Runtime Support Matrix

| Runtime target | MVP expectation |
| --- | --- |
| Node dev-runner | Live sidecar support target through `fluo dev --studio`; the CLI injects explicit Studio runtime config into the Node app child and streams snapshot/request/timing/diagnostic lifecycle events. Static inspect artifacts remain supported. |
| Bun | Live sidecar events are not enabled for this MVP; `fluo dev --studio` rejects Bun projects until a dedicated bridge is implemented and verified. Use `fluo inspect` JSON/report artifacts, Mermaid output, and the packaged viewer as the migration fallback. |
| Deno | Live sidecar events are not enabled for this MVP; `fluo dev --studio` rejects Deno projects until a dedicated bridge is implemented and verified. Use `fluo inspect` JSON/report artifacts, Mermaid output, and the packaged viewer as the migration fallback. |
| Cloudflare Workers | Live sidecar events are unsupported for this MVP unless a dedicated worker bridge is implemented and tested. Use static inspect/report artifacts and the packaged viewer as the migration fallback. |

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="staticreport-compatibility"></a><a id="future-direction"></a>[Static/Report Compatibility · Future Direction](./docs/guides/reports.md)
- <a id="public-api"></a><a id="root-type-exports"></a><a id="published-package-entrypoints"></a><a id="migration-from-the-removed-contracts-subpath"></a>[Public API](./docs/reference/api.md)
- [Public types](./docs/public-types.md)

## Related Packages

- **[@fluojs/cli](../cli/README.md)**: Provides `fluo dev --studio` and inspect/export commands.
- **[@fluojs/runtime](../runtime/README.md)**: Produces live snapshots, request traces, timing, and diagnostics.

<a id="example-sources"></a>

## Examples

- [main.tsx](./src/main.tsx) - React browser viewer entry point.
- [contracts.ts](./src/contracts.ts) - Static and live Studio contract definitions.
