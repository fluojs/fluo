# toolchain contract matrix

<p><strong><kbd>English</kbd></strong> <a href="./toolchain-contract-matrix.ko.md"><kbd>한국어</kbd></a></p>

> **Deno: Removed.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, and the CLI Deno targets are removed from the active workspace ([#3938](https://github.com/fluojs/fluo/issues/3938)). Every published `@fluojs/platform-deno` version (all 18, final `2.0.2`) is deprecated on npm (observed 2026-11-03). Deno material below is archived history, not maintained API; follow the [Deno migration guide](../getting-started/migrate-from-deno.md).

For existing projects preparing for the upcoming release, follow the [coordinated Node 24 migration](../getting-started/migrate-node24.md). It covers Vite 8.2.2/Vitest 4.1.11 peers, Rolldown configs, and removal of the test-file Babel ignore without assuming a CLI upgrade rewrites existing configs.

## generated app baseline

| surface | contract | version / notes |
| --- | --- | --- |
| **TypeScript** | `v6.0+` | `strict: true`, `experimentalDecorators: false`, `module: esnext`, generated configs avoid deprecated `baseUrl` aliasing |
| **Babel** | `v8.0+` | Root workspace pins `@babel/core` `^8.0.6`, `@babel/cli` `^8.0.6`, `@babel/plugin-proposal-decorators` `^8.0.2` with `{ version: '2023-11' }`, and `@babel/preset-typescript` `^8.0.1`; the packaged Next adapter and both Babel-using examples declare the same Babel 8 line. The removed `allowDeclareFields` option is never passed, and decorated fields including declaration-only fields are preserved. Babel 8 no longer enables JSX parsing implicitly for `.tsx` files; the built-in `@fluojs/vite` transform restores it for `.tsx` modules. Transitive Babel 7 dependencies of third-party packages are not forced to 8. |
| **Vite** | `v8.2+` | Root workspace declares Vite `^8.2.2` and overrides it to exactly 8.2.2. Generated non-Deno projects also declare `^8.2.2`; their ESM configs use `build.rolldownOptions`. `fluoDecoratorsPlugin()` transforms application decorators with Babel before Rolldown/Oxc; direct Oxc/esbuild decorator processing is unsupported. |
| **@fluojs/vite** | `v1.0+`; Node.js `>=24.11.0 <27` | Generated non-Deno Vite config files import `fluoDecoratorsPlugin()` from `@fluojs/vite`; the React SSR starter applies it at the server-build boundary. The plugin owns Vite application-file decorator transforms, retains its published Vite `>=6.2.0` peer range, keeps Babel peer loading lazy until an eligible transform runs, and verifies field-decorator metadata with executable workspace Vite 8.2.2 coverage. |
| **Vitest** | `v4.1+` | Root, package-local workspace, and generated non-Deno toolchains declare `vitest` `^4.1.11`. Generated projects pair it with `@vitest/coverage-v8` `^4.1.11`, `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`, and `@fluojs/core/metadata-preload`. |
| **Node.js** | Runtime packages: `>=24.0.0 <27`; Babel 8 compiler tooling, the private workspace, examples, and generated projects: `>=24.11.0 <27` | The locked primary `24.x` runs full PR verification and docs once. Exact `24.11.0` and locked `26.x` each run fresh install/build, all package tests and four-starter smoke on PRs; their complete static/tooling/apps/examples/browser coverage runs in the extended profile on schedule and before publishing the exact release source. Exact `24.0.0` remains a required runtime-only exercise without a workspace install or Babel. Local and remote verification share the Linux/arm64 environment and task catalog. Node 26 never publishes; shared and multi-runtime packages omit Node installation gates according to the package classification. See [support and migration](./node-support.md). |

## CLI & scaffolding contracts

| goal | command | output contract |
| --- | --- | --- |
| **Project Creation (default HTTP)** | `fluo new my-app` | Generates the compatibility-baseline starter: a single-package Node.js + Fastify HTTP app. |
| **Project Creation (explicit HTTP)** | `fluo new my-app --shape application --transport http --runtime node --platform fastify` | Resolves to the same generated output as the default HTTP starter. |
| **Project Creation (React SSR + Vite)** | `fluo new my-app --starter react-vite-ssr` | Generates the fixed Node.js + Fastify HTTP React starter with explicit client/server entries, Vite manifest loading at `src/main.ts`, decorator-bearing declarations in `src/app.ts`, JSX rendering in `.tsx` modules, application-owned page rendering, direct JSX, hydration, real anchors, full-document navigation, and focused Vitest/Playwright checks. RSC, Server Functions, file routing, client route tables, prefetch, and data caches are excluded. |
| **Project Creation (microservice)** | `fluo new my-service --shape microservice --transport tcp --runtime node --platform none` | Generates the runnable single-package TCP microservice starter. `--transport redis-streams`, `--transport nats`, `--transport kafka`, `--transport rabbitmq`, `--transport mqtt`, and `--transport grpc` scaffold the other shipped starter variants with transport-specific dependency/env/proto wiring. Broader packages such as `@fluojs/redis` remain post-scaffold integration choices instead of extra `fluo new --transport` values. |
| **Project Creation (mixed)** | `fluo new my-app --shape mixed --transport tcp --runtime node --platform fastify` | Generates the mixed single-package starter: one Fastify HTTP app with an attached TCP microservice. |
| **Interactive wizard** | `fluo new` in a TTY | Selects the same `standard` or `react-vite-ssr` named starter as the non-interactive flag path. The standard branch continues through the shape-first schema; the React branch fixes Node.js + Fastify HTTP before collecting tooling, package manager, install, and git choices. |
| **CLI self-update prompt** | `fluo <command>` in an interactive TTY | Checks the cached npm `latest` dist-tag for `@fluojs/cli`; when newer, asks before running the package-manager command that appears to own the current global install (`npm install -g`, `pnpm add -g`, `bun add -g`, or `yarn global add`, with npm fallback) and reruns the same argv under the updated `fluo` binary. `fluo new` and `fluo create` bypass the fresh cache before scaffolding so first-run starter creation observes newly published CLI behavior sooner; other non-help commands keep the normal cache TTL. CI, non-TTY, npm-script, `FLUO_NO_UPDATE_CHECK=1`, `--no-update-check`, pure help/version paths, and registry failures skip the prompt. |
| **Development watch restart** | `fluo dev` in a generated application project | Uses the fluo-owned restart runner by default for Node starters. The runner debounces filesystem bursts, hashes content before restart, ignores noisy output/cache/editor paths, and keeps app-log-only output, color preservation, and restart clear/header behavior consistent. A terminal error from a primary or fallback watcher, a required source target that is missing or becomes unreadable before watcher registration, or an unavailable required fallback watcher during total acquisition, partial acquisition after siblings succeed, runtime discovery of a new directory, or traversal that establishes no source coverage, closes all watchers, clears pending restart work, removes signal handlers, terminates the app child within the existing bound, and exits with code `1`. This is restart-on-watch, not true HMR. `fluo dev --raw-watch` or `FLUO_DEV_RAW_WATCH=1` restores the runtime-native `node --watch` command for Node debugging. Bun/Deno/Workers keep the `fluo dev` abstraction but default to runtime-owned watch/reload behavior (`bun --watch src/main.ts`, `deno run --watch --allow-env --allow-net --allow-read=.env src/main.ts`, or `wrangler dev --show-interactive-dev-session=false`); Deno keeps broad env access because the generated `AppModule` snapshots application-owned values with `Deno.env.toObject()`. Use `fluo dev --runner fluo` or `FLUO_DEV_RUNNER=fluo` when those projects need the fluo-owned restart runner instead. |
| **HTTP starter testing layout** | Generated non-Deno HTTP application starters | Generates fast unit tests under `src/greeting/`, a slice/module graph test at `src/greeting/greeting.slice.test.ts`, app dispatch tests in `src/app.test.ts`, and the default e2e-style suite at `test/app.e2e.test.ts` using `Test.createApp({ rootModule })` plus `app.request(...).send()`. Generated Vitest config includes both `src/**/*.test.ts` and `test/**/*.test.ts`, while supported scripts include `test`, `test:watch`, `test:cov`, and `test:e2e`. Existing `src/app.e2e.test.ts` users can move those tests to `test/app.e2e.test.ts` without changing the request helper. |
| **React starter verification** | Generated `react-vite-ssr` project | The installed CLI's direct `fluo dev` and generated `dev` script share a restart lifecycle: Vite transforms the SSR entry and serves browser modules/styles on the development server without production `dist` or its manifest. The sandbox verifies cold requests, assets, browser hydration and interaction, server/client edits, and shutdown before production build. `typecheck`, `test`, `build`, and `start` cover the separate production lifecycle; `test:browser` starts the built server and verifies streamed HTML, manifest assets, warning-free hydration, real-anchor navigation, and full-document `router.push(...)` navigation. |
| **React page type generation** | `fluo typegen <module-path> --output <path>` | Bootstraps the selected module with runtime logs suppressed in a short-lived generation child, waits for child exit, projects authoritative compiled `HandlerDescriptor` values through `createReactPageCatalog(...)`, and atomically publishes a versioned artifact. Reports `CREATE`, `UPDATE`, or `UNCHANGED`; identical output is not rewritten. |
| **React page type check** | `fluo typegen <module-path> --output <path> --check` | Performs the same bootstrap and generation without target writes. Exact current bytes return `UNCHANGED`/`0`; missing, stale, malformed, and unsupported-version targets have dedicated diagnostics and exit codes. |
| **React page type watch** | `fluo typegen <module-path> --output <path> --watch` | Watches before bootstrap, including compiler-graph source/type-only/config inputs outside the module directory. Refreshes dependencies, coalesces 100 ms bursts, serializes generation, ignores output/temp files, rejects invalidated publication, preserves last-valid output on failure and releases owned work/watchers/signals on shutdown. |
| **React consumer testing loop** | Vitest + `Test.createApp(...)` + TypeScript compile fixtures + Playwright | Covers render-policy units, direct page/missing-renderer request dispatch, typed route ids/params and stale generation, aligned and mismatched hydration, production assets, and JavaScript-disabled native form fallback. Existing fixtures compose real package seams; no React-specific testing helper is provided. |
| **Non-Node production lifecycle** | Generated Bun and Cloudflare Workers package scripts | Bun generated projects keep `dev: fluo dev`, then build with `bun build ./src/main.ts --outdir ./dist --target bun` and start with `bun dist/main.js`. Cloudflare Workers generated projects keep `dev: fluo dev`, build with `wrangler deploy --dry-run`, expose `preview: wrangler dev --remote --show-interactive-dev-session=false`, expose `deploy: wrangler deploy`, and intentionally omit `start` so deployment uses Wrangler's native publish flow. |
| **Resource Generation** | `fluo g <type>` | Produces consistent naming suffixes (`.service.ts`, `.controller.ts`). Request DTOs may target an explicit feature directory with `fluo g req users CreateUser`. `fluo g module User --with-slice-test` emits `src/users/user.slice.test.ts`, `fluo g resource User --with-slice-test` emits resource-level provider override coverage in `src/users/user.slice.test.ts`, and `fluo g e2e users` emits `test/users.e2e.test.ts` with `Test.createApp({ rootModule })`. |
| **Diagnostics (JSON)** | `fluo inspect <module-path> --format json` or `--json` | Exports runtime-produced graph, readiness, health, diagnostics, and compiled route inspection data in exactly one JSON document on stdout. Runtime diagnostics are written to stderr. `--format json` is explicitly equivalent to `--json`; other `--format` values are rejected at the CLI boundary. Route entries contain effective path/version and parameter names, with `kind: 'react-page'` for React pages and `kind: 'http'` for ordinary handlers. JSON is also the default output mode when no output mode is selected. `--timing` may be used with or without an explicit JSON option to include bootstrap timing diagnostics next to the snapshot. |
| **Diagnostics (timing)** | `fluo inspect <module-path> --timing --output artifacts/inspect-with-timing.json` | Writes the default JSON snapshot plus bootstrap timing diagnostics as a `{ snapshot, timing }` artifact. Without `--output`, the same JSON envelope is written to stdout. |
| **Diagnostics report** | `fluo inspect <module-path> --report --output artifacts/inspect-report.json` | Writes a CI/support triage JSON report containing a stable summary, the runtime-produced snapshot, diagnostics, and bootstrap timing. `--output <path>` is an explicit artifact path and does not make inspection own application writes. |
| **Diagnostics (Mermaid)** | `fluo inspect <module-path> --mermaid` | Delegates snapshot-to-Mermaid rendering to the optional `@fluojs/studio` contract. The CLI loads Studio's renderer, writes the Mermaid text to stdout or `--output <path>`, and does not own graph rendering semantics. |

## React typegen artifact and process contract

Artifact version 2 extends this same lifecycle to query wire aliases, module props
and form saved-data contracts. `--tsconfig <path>` selects actual compiler inputs;
`--options <export>` selects actual shared bootstrap options from the module namespace.
Generation creates/closes the application but never listens. Type-only sources,
extended configuration and compiler options/version enter freshness; the generated
output is excluded from its own fingerprint. Ordinary typecheck/build must execute
the existing `--check` first and reject missing/stale/malformed/unsupported output
without silent regeneration. Supported wire/JSON/version boundaries and consumer
verification are owned by the [end-to-end types contract](../contracts/react-end-to-end-types.md),
not by this matrix's presence or a focused test pass.

Generated source starts with the current `@fluojs/react/typegen` artifact version and ends with a
completion marker. Check mode classifies a missing target before parsing, exact bytes as unchanged,
an incomplete current artifact as malformed, a different recognized version as unsupported, and a
complete current artifact with different bytes as stale. Neither check mode nor a failed generation
writes the target.

Default write, check, and watch generations co-import the application and tooling namespaces in one
short-lived child, wait for its exit, and remove parent IPC/error/exit listeners before completing.
This bounds loader and native module-graph lifetime across repeated watch runs. The explicit
programmatic `loadReactTypegenModules` override is the compatibility exception: generation remains
in the caller process and uses those supplied namespaces for TypeScript and native inputs.

| mode/result | stdout | stderr | exit code | target mutation |
| --- | --- | --- | ---: | --- |
| write `CREATE` / `UPDATE` / `UNCHANGED` | `<ACTION> <absolute-output-path>` | none | `0` | Atomic create/update; unchanged skips the write. |
| check `UNCHANGED` | `UNCHANGED <absolute-output-path>` | none | `0` | Never. |
| check `MISSING` | none | `MISSING <path>: <guidance>` | `2` | Never. |
| check `STALE` | none | `STALE <path>: <guidance>` | `3` | Never. |
| check `MALFORMED` | none | `MALFORMED <path>: <guidance>` | `4` | Never. |
| check `UNSUPPORTED_VERSION` | none | `UNSUPPORTED_VERSION <path>: <version guidance>` | `5` | Never. |
| command/setup/bootstrap/filesystem failure | none | failure message | `1` | No partial artifact is published. |
| watch ready/regeneration | initial action and any startup-buffered action, `WATCHING <module-directory>`, then actions | recoverable `ERROR <output>: <message>` | `0` on signal shutdown; `1` on watcher/command failure | The watcher is active before startup generation and readiness follows its buffered rerun. Only complete atomic generations publish; failed generations preserve the last valid file. |

A current-version check target is `MALFORMED` unless its complete body can be reproduced by the
canonical generator grammar. A complete generated artifact that differs only because its catalog is
older is `STALE`. Watch generations evaluate current native `.js` and `.mjs` dependency graphs
without adding a source scanner or another route discovery path.

## inspect artifact output contract

[Runtime source ranges](../../tooling/governance/fixtures/source-ranges/runtime.txt) identify the checked export map, bootstrap, and Node listener excerpts. The digest covers the exact excerpt after its recorded indentation adjustment.

<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->
<!-- fluo-studio-report-bootstrap-failure-contract: begin -->
`fluo inspect` produces a static report only after successful application bootstrap. If bootstrap fails, inspect the error on stderr: neither stdout nor the requested output file contains a partial compiled DI graph. The live Node inspector is a separate interface.
<!-- fluo-studio-report-bootstrap-failure-contract: end -->

`fluo inspect` supports exactly one primary artifact output mode at a time: `--json`, `--mermaid`, or `--report`. `--timing` augments JSON output with bootstrap timing diagnostics and defaults to JSON when no explicit output mode is selected. `--output <path>` writes the selected payload to the requested path, creating parent directories when needed, and omits terminal output for that payload. Without `--output`, the selected payload is written to stdout so shell redirection remains valid for CI artifacts.

| mode | payload | artifact contract |
| --- | --- | --- |
| `--json` | `RuntimeInspectionSnapshot` JSON composed from the runtime platform shell and authoritative compiled HTTP descriptors. | Stable machine-readable snapshot for Studio, scripts, and support triage. `routes[]` contains route identity and parameter names only; it excludes request values, bodies, cookies, headers, and query values. With `--timing`, the payload becomes `{ snapshot, timing }`, where `timing` is versioned bootstrap timing diagnostics. |
| `--timing` | `{ snapshot, timing }` JSON envelope. | Timing augmentation for profiling bootstrap work while preserving the default snapshot contract. `--timing --output <path>` writes the snapshot-plus-timing envelope to the requested artifact path. |
| `--mermaid` | Mermaid graph text rendered by `@fluojs/studio` from the runtime snapshot. | Requires `@fluojs/studio` to be resolvable from the inspected project or CLI package. Non-interactive runs fail fast with install guidance when Studio is missing. |
| `--report` | Versioned JSON report with `summary`, a route-aware `snapshot`, `timing`, and `generatedAt`. | Intended for CI/support artifacts such as `artifacts/inspect-report.json`. The summary includes component, diagnostic, warning, and error totals plus readiness status, health status, and total timing milliseconds. |

`--timing` records bootstrap timing diagnostics next to JSON/report workflows. It is not valid with `--mermaid`, because Mermaid rendering remains a Studio-owned snapshot rendering contract rather than a timing artifact format.
For every artifact mode, bootstrap diagnostics are written to stderr. In Mermaid mode stdout contains only the graph, and `--output <path>` writes that graph to the artifact without terminal payload output.

## naming conventions (CLI output)

| type | suffix | example |
| --- | --- | --- |
| **Controller** | `.controller.ts` | `users.controller.ts` |
| **Service** | `.service.ts` | `users.service.ts` |
| **Repository** | `.repo.ts` | `users.repo.ts` |
| **DTO (Input)** | `.request.dto.ts` | `users/create-user.request.dto.ts` from `fluo g req users CreateUser` |
| **DTO (Output)** | `.response.dto.ts` | `user.response.dto.ts` |
| **Slice test** | `.slice.test.ts` | `users/user.slice.test.ts` from `fluo g module User --with-slice-test` or `fluo g resource User --with-slice-test` |
| **E2E test** | `.e2e.test.ts` | `test/users.e2e.test.ts` |

## build configuration

| stage | tool | contract |
| --- | --- | --- |
| **Transform** | Babel | Applies the Stage 3 decorator transform through `@babel/plugin-proposal-decorators` with `{ version: '2023-11' }`. |
| **Vite app transform** | `@fluojs/vite` | Generated `vite.config.ts` applies `fluoDecoratorsPlugin()` to application `.ts` files, skips tests/declarations/dependencies/non-TypeScript files, runs `@babel/plugin-proposal-decorators` plus `@babel/preset-typescript`, and reports missing Babel peers from the transform hook. The React SSR + Vite starter therefore keeps decorator-bearing declarations in `src/app.ts` while JSX remains in `.tsx` modules. Importing `@fluojs/vite` or creating the plugin does not load `@babel/core`. The workspace Vite 8.2.2/Rolldown integration gate verifies the pre-stage ordering and executes the bundled field-decorator metadata result. |
| **Bundle** | Vite | Bundles generated applications for the selected runtime. |
| **Next.js app transform and bundle** | [`@fluojs/platform-nextjs/next-config`](../../packages/platform-nextjs/docs/guides/decorators.md#decorator-compiler-wiring) + Turbopack | For existing Next.js 16.x applications (peer `>=16.0.0 <17`) on Node.js `>=24.11.0 <27`, `withFluoNextBackend()` appends the packaged `decorators-loader` to server-side application `*.ts` rules, excluding browser and dependency files. It preserves existing config and rules, runs Babel decorators `{ version: '2023-11' }` plus the TypeScript preset, and returns JavaScript to Turbopack. Decorated declarations stay in `.ts`, not `.tsx`. This packaged integration supports Turbopack only, not webpack or the Next.js Edge Runtime; it is not a Vite plugin or a CLI starter. |
| **Validate** | `@fluojs/vite` + Vitest | Generated `vitest.config.ts` applies `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })` and `@fluojs/core/metadata-preload`, so test/spec and application modules share the canonical decorator transform while declarations and dependencies remain excluded. |
| **Constraint** | Replacement tools | Replacing this chain, for example with direct `esbuild` decorator handling, is outside the documented support contract. |

## related reference

The [Next.js Decorator Compiler Wiring](../../packages/platform-nextjs/docs/guides/decorators.md#decorator-compiler-wiring)
owns the Next compiler's opt-in `include`/`exclude` and `preserveModulePaths`
contract. Existing defaults remain, without forcing a version-specific `type`
option. The [real fixture](../../packages/platform-nextjs/e2e/README.md) exercises
server DTOs together with client store SSR through dev/build/start.

- [package-surface.md](./package-surface.md)
