# @fluojs/cli

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>
<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->

The canonical CLI for fluo — bootstrap new applications, generate components and React page types, export runtime inspection data, and run code transforms.

> **Deno support ended.** Deno starter generation and Deno dev/build/start lifecycle routing were removed from the CLI. Explicit `--runtime deno`/`--platform deno` generation flags and `fluo dev`/`fluo build`/`fluo start` in projects that depend on `@fluojs/platform-deno` fail with a migration direction instead of silently selecting another runtime. Use Node.js + Fastify by default, or choose Bun/Workers for those deployment models. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).

<a id="when-to-use"></a>

## Overview

- **Bootstrapping**: When starting a new project with a standard, verifiable structure.
- **Generation**: To create modules, controllers, services, and repositories with consistent naming and automatic wiring.
- **Code transforms**: When aligning an existing codebase with fluo's standard decorator model.
- **Inspection**: To export runtime snapshot data and delegate graph viewing or rendering to Studio-owned helpers.

## Installation

The CLI requires Node.js `^24.11.0 || ^26.0.0`, even for Bun and Workers starters. Use `26.10.0` for development.

```bash
pnpm add -g @fluojs/cli
```

Or run directly without installation:

```bash
pnpm dlx @fluojs/cli new my-app
```

## Quick Start

Node HTTP and mixed starters now generate `FluoFactory.create(AppModule, { adapter })`
followed by `app.listen()`, with explicit `createConsoleApplicationLogger()` and
`createNodeShutdownSignalRegistration()` imports from `@fluojs/platform-nodejs`.
Fastify/Express starters declare that direct dependency rather than relying on a
transitive import. Factory owns middleware defaults and startup-failure cleanup;
the host callback owns process signals. Existing generated apps can follow the
[HTTP Factory migration](../../docs/getting-started/migrate-http-factory.md).
Context-only/microservice APIs and not-yet-migrated host-specific starter recipes
retain their separate contracts.

### 1. Create a new project

Scaffold a complete starter application in seconds.

```bash
fluo new my-app --package-manager pnpm
cd my-app
pnpm dev
```

This example pins `pnpm`, so every successful scaffold ends with the same completion block:

```text
Done.
Next steps:
  cd ./my-app
  pnpm dev  # runs fluo dev
```

## Canonical command vocabulary

- Scaffold with `fluo new`; `create` remains a compatibility alias.
- Preview any supported write command with `--dry-run`. It preserves that command's own plan payload and performs no writes, dependency installation, git initialization, or CLI update check.
- Use `fluo doctor` for read-only diagnostics. `info` is a compatibility alias; `analyze` is a separate project summary; none installs or self-updates. `fluo upgrade` reports latest CLI state and migration guidance, but is not read-only: in an interactive TTY with a newer version it may offer, then after explicit approval run, the package-manager global CLI install. Other interactive non-preview commands may offer the same approved self-update. `--dry-run` previews and help/version paths skip update checking.
- Use `--with-slice-test` for module and resource generator slice tests. The former `--with-test` flag is not accepted. Programmatic `GenerateOptions.withTest` was removed; migrate callers to `withSliceTest`.
- Use migration transform kinds (`imports`, `injectable`, `scope`, `bootstrap`, `testing`, `tsconfig`) in `--only` and `--skip`; JSON `transforms` and each file's `appliedTransforms` use the same tokens.
- `--install` and `--no-install` take precedence over programmatic installation settings. `--package-manager` selects scaffold or package-workflow tools and is rejected for lifecycle commands where it cannot affect execution.
- Run `fluo test` from the project root or a subdirectory to execute the installed Vitest suite once. The nearest `package.json` selects the project for tests and Node builds. Declare `vitest` for tests and `vite` and `typescript` for Node builds in that project, even when the workspace hoists them. Pass a file filter, `-t`, `--watch`, or `--coverage` to Vitest. `fluo help test` and `fluo test --help` work before installation; a test run never downloads Vitest, uses a global runner, or checks for CLI updates. See [starter testing scripts](./docs/guides/scaffolding.md#starter-testing-scripts).
- All `fluo new` starters include project-local Oxlint and Oxfmt. Use `--no-lint` and `--no-format` independently to omit either tool, its configuration, and its scripts. This does not change how dependencies are installed.

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages.

## Defaults and Limitations

Use `--dry-run` to preview supported writes without installing dependencies or initializing Git.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="2-generate-a-feature"></a>[2. Generate a feature](./docs/guides/generators.md)
- <a id="common-patterns"></a><a id="diagnostics-and-project-scripts"></a><a id="runtime-connected-studio-devtool"></a>[Diagnostics and project scripts](./docs/guides/diagnostics.md)
- <a id="decorator-codemods"></a>[Decorator Codemods](./docs/guides/codemods.md)
- <a id="runtime-inspection"></a>[Runtime Inspection](./docs/guides/inspection.md)
- <a id="react-page-type-generation"></a>[React Page Type Generation](./docs/guides/react-typegen.md)
- <a id="react-starter-session-composition"></a><a id="progressive-native-http-forms"></a><a id="navigation-permission"></a>[React starter session composition · Progressive native HTTP forms](./docs/guides/react-starter.md)
- [Starter options and output](./docs/guides/scaffolding.md)
- <a id="release-contract"></a><a id="version-inspection"></a><a id="update-checks"></a>[Release Contract · Version Inspection](./docs/reference/releases.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- [Typegen verification](./docs/typegen-verification.md)

[fluo new support matrix](../../docs/reference/fluo-new-support-matrix.md)

## Related Packages

- **[@fluojs/runtime](../runtime/README.md)**: The underlying engine that produces inspection snapshots during bootstrap-safe runtime inspection.
- **[@fluojs/studio](../studio/README.md)**: The web-based UI for viewing `inspect --json` exports and the canonical renderer used by `inspect --mermaid`.
- **[@fluojs/testing](../testing/README.md)**: Used by generated test templates for integration and E2E testing.
- **[@fluojs/vite](../vite/README.md)**: Provides the generated starter Vite decorator transform plugin.
- **[Canonical Runtime Package Matrix](../../docs/reference/package-surface.md)**: The source of truth for official runtime/package combinations.

<a id="example-sources"></a>

## Examples

- [cli.ts](./src/cli.ts) - Command dispatcher and argument parsing.
- [commands/new.ts](./src/commands/new.ts) - Project scaffolding implementation.
- [commands/inspect.ts](./src/commands/inspect.ts) - Runtime inspection export modes and Studio delegation.
- [commands/typegen.ts](./src/commands/typegen.ts) - HTTP catalog/compiler projection and deterministic artifact write/check/watch.
- [commands/migrate.ts](./src/commands/migrate.ts) - Decorator codemods, JSON reporting, and transform filters.
- [commands/package-workflow.ts](./src/commands/package-workflow.ts) - `fluo add` and `fluo upgrade` workflows.
- [commands/scripts.ts](./src/commands/scripts.ts) - `dev`, `build`, and `start` lifecycle command boundaries.
- [update-check.ts](./src/update-check.ts) - Interactive latest-version update checks and opt-out handling.
- [new/](./src/new/) - Starter matrix resolution, prompts, and scaffold execution.
- [dev-runner/](./src/dev-runner/) - Node restart-on-watch process boundary.
- [generators/](./src/generators/) - Template-based file generation logic.
- [transforms/](./src/transforms/) - Code transformation implementations.
