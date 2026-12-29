# Static/Report Compatibility · Future Direction

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./reports.ko.md)

## Static/Report Compatibility

Studio still accepts JSON exports from the fluo CLI. Runtime produces snapshots, the CLI owns artifact export/write/delegation, and Studio owns the public helpers and viewer surface that parse, filter, inspect, and render those snapshots for people and automation callers. Use the versioned report artifact from `fluo inspect --report` as the default recipe for newly stored artifacts. Raw snapshots, snapshot-plus-timing envelopes, and legacy standalone timing diagnostics remain supported readers for compatibility. New snapshots may include compiled `routes`; Studio validates string `kind` values and parameter-name-only `params`, displays `react-page` as **React page**, preserves arbitrary route kind strings, and keeps artifacts without `routes` or older route entries without those fields backward compatible as ordinary HTTP diagnostics. Parsed route results normalize omitted legacy `kind` to `http`, `params` to `[]`, and `graphNodeId` to the previous route-node ID convention, while invalid supplied values are rejected and the exported wire-input fields remain optional for persisted artifact compatibility.

This file-first path is the compatibility and migration fallback for CI, support handoffs, architecture reviews, and non-Node runtime targets. After a successful bootstrap, `fluo inspect` reads `PlatformShell.snapshot()` and routes to produce a `PlatformShellSnapshot` with reported platform components and their dependencies; it does not contain the compiled module/provider graph or provider scope metadata that Node live Studio derives at runtime. The live path publishes compiled module, provider, controller, and route graph data (including provider scope metadata), separate bootstrap timing events, and request trace events. Bun, Deno, and Cloudflare Workers projects should generate inspect/static artifacts and launch them with the packaged `fluo-studio-viewer` instead of expecting live sidecar events in the MVP. Workflows that need that compiled DI graph must stay on the supported Node live path with `fluo dev --studio`. Integrations that need the HTML asset path resolve the Node-based package entrypoint (`node -p "require.resolve('@fluojs/studio/viewer')"`) even when the inspected artifact came from a non-Node runtime fallback workflow.

1. **Export a versioned report artifact**:
   ```bash
   fluo inspect ./src/app.module.ts --report --output inspect-report.json
   ```

2. **Open the packaged Studio viewer**:
   ```bash
   pnpm add -D @fluojs/studio
   pnpm exec fluo-studio-viewer
   ```

   The `fluo-studio-viewer` command serves the packaged viewer from `127.0.0.1` and prints its HTTP URL. Open that URL in a browser instead of opening `dist/index.html` directly. `@fluojs/studio/viewer` remains only the integration asset-resolution contract for callers that resolve the packaged HTML entry. For repo-local Studio development, use:
   ```bash
   pnpm --dir packages/studio dev
   ```

3. **Load the file**: Drag and drop `inspect-report.json` into the Studio web interface. Search and filter controls preserve focus while the graph, connection explorer, diagnostics, and summary update.

## Future Direction

The MVP is local and runtime-connected. Future releases should consider, but do not yet ship, cloud-hosted Studio, accounts/auth, team sharing, production monitoring dashboards, richer bidirectional commands, and a possible VS Code extension.
