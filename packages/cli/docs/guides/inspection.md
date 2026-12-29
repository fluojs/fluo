# Runtime Inspection

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./inspection.ko.md)

Export your application structure and troubleshoot initialization issues without making the CLI own graph rendering.

```bash
# Store a versioned report as the default inspect artifact recipe
fluo inspect ./src/app.module.ts --report --output artifacts/inspect-report.json

# Export Mermaid through the optional Studio renderer
fluo inspect ./src/app.module.ts --mermaid

# Export snapshot for @fluojs/studio
fluo inspect ./src/app.module.ts --format json > snapshot.json

# Write the same JSON snapshot to a CI artifact path without shell redirection
fluo inspect ./src/app.module.ts --json --output artifacts/inspect-snapshot.json

# Include bootstrap timing next to the runtime-produced snapshot
fluo inspect ./src/app.module.ts --timing

# Emit a support triage report with summary, snapshot, diagnostics, and timing
fluo inspect ./src/app.module.ts --report --output artifacts/inspect-report.json

# Inspect a named module export; defaults to AppModule
fluo inspect ./src/app.module.ts --export AdminModule --json
```

`--format json` is explicitly equivalent to `--json`: either writes exactly one JSON document to stdout while runtime diagnostics go to stderr, and any other `--format` value is rejected.
Mermaid output follows the same stream boundary: its graph is the only stdout payload, and bootstrap diagnostics always go to stderr.

The runtime produces the inspection snapshot. `fluo inspect` accepts generated TypeScript source modules such as `./src/app.ts` or `./src/app.module.ts` through an explicit TypeScript loader boundary, while existing `.js` and `.mjs` module paths continue to load through native Node.js ESM. The CLI bootstraps an adapterless application so the authoritative HTTP dispatcher descriptors are available, then adds the runtime-owned `routes` projection to JSON, timing envelopes, and report snapshots. The CLI owns inspect orchestration, JSON serialization, report wrapping, and `--output <path>` artifact writes; Studio owns snapshot parsing, filtering, connection inspection, viewer rendering, and Mermaid graph semantics. Use `fluo inspect <module-path> --report --output <path>` as the default recipe for newly stored artifacts. `fluo inspect` still serializes the snapshot as JSON by default when no output mode flag is provided, and raw snapshots, timing envelopes, and legacy timing readers remain supported for compatibility. `fluo inspect --mermaid` delegates snapshot-to-Mermaid rendering to the optional `@fluojs/studio` contract. `--export <name>` selects the module export to bootstrap and defaults to `AppModule`; `--timing` records bootstrap timing diagnostics next to the JSON snapshot output, including when `--timing` is provided without an explicit `--json` flag, and `--report` wraps the runtime-produced snapshot with a stable summary for CI/support triage. `--timing` cannot be combined with Mermaid output. `--output <path>` writes the selected inspect payload to an explicit artifact path instead of stdout; it does not make the inspected application writable or change module graph state beyond the normal bootstrap/close cycle.

Each `routes[]` entry contains `id`, `kind`, `method`, effective `path`, optional effective `version`,
parameter names in `params`, and the originating `module`, `controller`, and `handler`. React
`@Path(...)` handlers use `kind: 'react-page'`; ordinary HTTP handlers use `kind: 'http'`. The
artifact never contains parameter values, request bodies, cookies, headers, or query values, and the
route projection does not participate in matching, conflict detection, or dispatch. Install Studio
in the project that runs the command when you need Mermaid output:

```bash
pnpm add -D @fluojs/studio
```

If Studio is missing, CI and other non-interactive runs fail fast with install guidance instead of prompting or running a package manager. Interactive runs may ask whether you want to install Studio, but `fluo inspect` does not run installs unless an explicit install flow is implemented and approved.
