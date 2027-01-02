# Node.js Support

<p><strong><kbd>English</kbd></strong> <a href="./node-support.ko.md"><kbd>한국어</kbd></a></p>

## Support matrix

Fluo supports Node.js `^24.11.0 || ^26.0.0`: stable 24.x from 24.11.0 and stable 26.x from 26.0.0. The ten Node-bound runtime and viewer packages and three Babel 8 tools declare this range, as do the private root, nine integration apps and generated Node toolchains. The other 33 public packages omit the installation gate.

For development, run `nvm use` at the repository root to select `.nvmrc` (`26.10.0`). This does not select the CI or release runtime. The verification image installs each version once and rejects conflicting checksums. `floor` and `compat24` share a binary, not commands or evidence.

| Runtime | CI verification | Release role |
| --- | --- | --- |
| `floor` `24.11.0` | Execute the primary build's runtime-only bundle through public entries: HTTP listener, dispatch, config and shutdown; no workspace install or Babel load | Minimum runtime, not the release runtime |
| `compat24` `24.11.0` | PR: independent frozen install/fresh build and affected package tests, relevant four-starter smoke and conditional Node regressions; full PR: all packages; extended: full verification and browser journeys | Minimum compiler host |
| `primary` `24.21.0` | Selected primary PR verification, relevant docs and generated starter dev/production browser matrix; full PR and extended retain all primary checks | Primary CI; publishing stays on Node 24 |
| `compat26` `26.10.0` | PR: independent frozen install/fresh build and affected package tests, relevant four-starter smoke; full PR: all packages; extended: full verification and browser journeys | Development default and compatibility; never publish |
| Bun, Cloudflare Workers | Their existing independent adapter/native-runtime lanes | Runtime-native deployment contracts |

The shared catalog in `tooling/ci/local-verification-manifest.json` retains 17 task definitions. Definition counts differ from profile-specific execution task counts. `tooling/ci/local-verification.mjs` freezes the plan, `tooling/ci/verification-runner.mjs` executes it, and `.github/workflows/node-verification.yml` hosts one task per invocation. Job counts for `.github/workflows/ci.yml` include `plan`, `host` and the required `Verify` aggregate.

| Plan | Manifest definitions | Execution tasks | Expanded jobs | Secondary compatibility |
| --- | --- | --- | --- | --- |
| Full PR (`profile=pr`, `mode=full`) | 17 | 25 | 28 | Four package shards + one starter smoke task per runtime |
| Extended (`profile=extended`, `mode=full`) | 17 | 17 | 20 | One composite task with full verification per runtime |
| Scoped PR (`profile=pr`, `mode=scoped`) | 17 | Selection-dependent | Selection-dependent | One composite task per selected runtime, plus a second package shard for wide selections |

For scoped PRs with at least 500 selected package test files, each of the three runtimes runs the same package filters in two Vitest shards. The first task retains all selected standalone commands and conditional smoke checks. The second repeats only the runtime-specific setup and runs the other half of the suite. Both primary tasks consume the verified build; each secondary task builds independently. The local and CI plans require results from both shards.

Only full PR plans expand the `compatibility-floor` and `compatibility-next` definitions into `compatibility-floor-1`–`compatibility-floor-4` plus `compatibility-floor-smoke`, and `compatibility-next-1`–`compatibility-next-4` plus `compatibility-next-smoke`. Each task independently runs `pnpm install --frozen-lockfile` and a fresh `pnpm build` under its secondary Node. Package tasks run with `--shard=i/4 --maxWorkers=1`, JSON/default reporters and `/evidence/<task-id>-vitest.json`. Smoke tasks run the existing locked four-starter smoke once per runtime. This means ten independent installs/builds across the secondary runtimes; primary build artifacts do not replace secondary compiler verification. Scoped PRs retain affected package tests and conditional starter smoke in the same composite task. Extended retains full typecheck, lint, `test:verify` and the full starter matrix once per secondary runtime. Workflow partitions for build, compatibility and remaining verification tasks must be disjoint and cover every planned task.

Full primary package tests retain four shards and tooling retains two. Selected apps/examples and direct Node regressions remain in `tooling-1`; an apps command with no matching suite is explicitly recorded as not applicable. `react-product`, which depends on the primary build, exclusively owns browser installation and the entire `capture tooling`, and is the required producer of the tooling domain receipt. A successful `tooling-1` cannot replace a missing product receipt. Scoped PRs select the product task exactly once only when the existing React/example selection condition holds. Capture's internal build/browser/fault/recovery order and normal deployment restoration remain intact, as does the separate `capture starters` in `starters`. The primary build supplies selected package artifacts and, when required, the runtime-floor bundle. Exact Node `24.11.0` executes that bundle without installing workspace dependencies or loading Babel.

Full PRs that change JavaScript or TypeScript scripts under `.agents/` or `tooling/` also run `pnpm test:node` exactly once in `compatibility-floor-smoke`, using the locked `compat24` Node `24.11.0` after that task's independent frozen install and fresh build. Mixed script/package inputs do not duplicate this suite. Scoped PRs whose `tooling-1` selects `node --test` from `selection.toolingPaths` run the same paths in the existing `compatibility-floor` composite task, preserving selected package tests and conditional starter smoke. Unrelated email leaf and prose-only changes add no floor Node execution. Node `26.x` receives no extra Node suite; extended secondary verification already includes it through `test:verify` and does not add a duplicate.

For full PRs this adds Node suite execution time to the existing floor smoke, with no additional job, install or build. Scoped plans add the existing floor composite task and its independent install/build only when that task was not already selected; otherwise they reuse its bootstrap. Record actual GitHub elapsed time and summed job elapsed time from the completed final-head run. The plan alone proves neither cost savings nor the 15-minute budget.

Selected `react-product` is emitted first in the existing post-build task matrix, preserving the relative order of all other tasks and the frozen plan order. This is a matrix creation preference, not a guarantee of GitHub start times. Speed improvement remains unverified until fresh CI measurement.

This replaces the previous full three-version PR matrix with a full primary profile and two compatibility profiles. Per-PR assurance on secondary versions is narrower: full secondary typecheck, lint, tooling, apps/examples and browser verification moves to `.github/workflows/extended-verification.yml` and the exact-source prerequisite of `.github/workflows/release.yml`, apart from the conditional floor Node regressions described above. A previous scheduled success never substitutes for the publishing commit's extended verification.

`tooling/ci/environment.lock.json` pins exact versions and download checksums for the shared Debian Linux/arm64 verification environment. `node.primary` selects the default Node 24 patch. To update pnpm 12, change the root `package.json` `packageManager` (currently `pnpm@12.31.0`), the package manager entry in `pnpm-lock.yaml` and the environment lock's pnpm version, tarball URL and checksum together in one reviewed change. The CI plan and local host check the root manifest against the environment lock before image lookup, reuse or build, regardless of the working directory. Missing, invalid or mismatched declarations fail.

The Docker build context does not include the workspace manifest. The image installer and a probe run without a checkout use the lock directly. The installer links the default Node PATH to the locked version-specific directory, and the probe checks that PATH resolves both the installed Node and pnpm binaries and that their actual versions match. Compatibility tasks still select their own Node runtime. This policy does not change the separate benchmark or publishing toolchains.

Scheduled runs report available Node 24/26 releases without changing the lock automatically. Generated starter PR checks use the four reviewed snapshots in `tooling/cli/verification-locks/`: external resolutions stay frozen, while current-source internal tarball integrity is rebound only after its dependency graph matches the snapshot. A changed graph fails with regeneration guidance. Capture replacement snapshots from real fresh installations with `captureStarterSnapshot` in `tooling/cli/starter-lockfile.mjs` and the pinned Bun YAML parser, review their dependency changes, then run the locked matrix. Standalone sandbox commands retain fresh resolution by default; the extended profile also runs a separate fresh-resolution starter matrix.

In CI, `host` runs the real Docker runner fixture alongside build and compatibility jobs after `plan`. The canonical local command runs the fixture before task fan-out. Both verify source isolation, artifact restoration and failure evidence without recursively starting Docker fixtures inside test containers. An unavailable daemon fails this gate rather than skipping it.

Tasks reuse pnpm's integrity-checked package store, but retain separate checkouts and `node_modules` layouts. Workspace build outputs cross task boundaries only through the verified build archive. Retried jobs update canonical artifact aliases only after saving attempt-specific task evidence, so earlier failure logs and browser traces remain available.

Compatibility tasks do not share workspaces, `dist` or `node_modules`. The concurrent isolation check at the same relative `dist` path writes each task's token, waits for both ready events before release, then checks that each task sees only its own token. Fixed sleeps or coincidentally overlapping completion times do not prove isolation. The immutable image cache is keyed by the environment lock, Dockerfile recipe and installer; cache hits still require each job's image restore/load and runtime probe. Additional tasks do not eliminate repeated image preparation, installation or build costs.

`pnpm verify:local --base-ref <sha>` runs the same PR tasks in isolated Linux/arm64
containers and records an exact-head receipt. `--plan` prints the frozen plan
without passing evidence; `--profile extended` also runs full secondary coverage.
Docker must support arm64 execution, Linux-owned writable volumes, Unix-socket
access and host-network fixture connections. Apple Silicon and GitHub
`ubuntu-24.04-arm` use native execution. Source and file-watch tests run inside
Linux volumes rather than macOS bind mounts. An unavailable environment fails;
native macOS or Linux/amd64 execution never silently replaces canonical verification.

The repeated-development PR verification budgets are 15 minutes (900 seconds)
locally and a further 15 minutes (900 seconds) on GitHub, judged separately from
completed canonical runs. The GitHub budget interval is the earliest job's
`started_at` through the required `Verify` job's `completed_at`. Retain overall
run creation-to-completion time as well. Report initial queue time and
dependency-release-to-runner wait separately without subtracting them from
user-visible overall elapsed time. Only initial provisioning of the locked
environment is classified separately. Recurring image restore/load/probe,
artifact transfer, source installation, builds, tests, evidence upload and final
aggregation remain in the repeated-execution budget.

Parallelization is intended to reduce waiting, not proof of speed or cost savings.
Additional jobs and repeated runtime builds may increase summed runner elapsed
time, which must be reported separately. Summed job elapsed is neither CPU usage
nor billed cost. Job counts or successful `--plan` output do not establish budget
compliance. For example, an actual final verdict of 17 minutes (1020 seconds)
is a FAIL against the 15-minute budget even if faster than before. A budget miss
requires the measured result and a separate owner decision before completion or
merge. Without a completed canonical local run, the local 15-minute budget is
NOT MEASURED; GitHub success or host-native checks cannot prove it. Speed
improvement remains unknown until measured. Prepared outputs may be reused only
after source and output-inventory validation; standalone preparation and tests
whose subject is a fresh build still execute their builds.

Receipts bind the source tree, base/diff, profile, catalog, environment lock,
actual runtime/browser versions, required task results and log/artifact digests.
Old host-native receipts do not prove this Linux profile. GitHub permissions,
artifact transport, queueing and external outages still require remote evidence.
Failure census reports retain failed attempts even when a later run succeeds.

Receipt identity also binds a clean Git status digest at startup, each command
boundary, and finalization. Artifact consumers use exact run/name/SHA/digest
provenance and bounded retries only for observed intermediary `403` and narrow
transient `5xx` responses; authentication, ordinary authorization, malformed
metadata, expired artifacts, and digest mismatch fail immediately. The census
queries attempt details and attempt-specific jobs, applies a strict UTC
`[since, until)` window, and records pagination/completeness limits rather than
silently treating unavailable data as success.

Full-verification package builds are transferred only within the same workflow run, commit, and Node version. The runtime-floor bundle intentionally crosses from compiler Node to exact Node `24.11.0`, while retaining the same run, commit, artifact identity, and digest checks. A tar archive preserves package `dist` directories and the CLI's generated dependency metadata, including executable permissions and symbolic links; it does not bypass public declaration fixtures or package global setup. Generated starter verification runs after the build without waiting for tests to finish. The locked primary Node consolidates the former duplicate PR verification and runs `pnpm verify:docs` once. The aggregate gate does not treat a required job's failure, cancellation, or skip as success.

Two native tasks preserve all maintained runtime-specific checks. `native-bun` runs Bun routing/lifecycle and Drizzle using their respective locked versions. `native-web` runs every Bun/Workers portability case and both native cookie commands. Grouping does not replace a floor runtime with a newer one. Any required command failure, missing evidence, cancellation or unexpected skip blocks `Verify`.

The existing primary `packages-1` task also owns three separate commands:
`pnpm --filter @fluojs/platform-nextjs test:e2e`,
`node --test packages/email/tests/queue-binary-attachments.node.test.mjs`, and
`node --test packages/discord/src/webhook-cancellation.test.ts`. Full PR and
extended plans retain all three; scoped plans retain each command when its
package is selected, including through a transitive reverse dependent. Each
consumes the provenance-bound primary build archive after a task-local frozen
install. Next stages public distribution files and the packaged loader into a
temporary real Next dev/build/start app. Email uses the emitted public root and
queue exports with recording transport/queue fixtures; Discord directly imports
the emitted webhook module. These are distinct from source Vitest, packed
installation, native database, and provider delivery evidence.

Next resolves React and React DOM from its own installation, including pnpm peer layouts. Root workspace links for those packages are not required. To check cleanup after the real host matrix, run `FLUO_E2E_FAIL_OPERATION=1 pnpm --filter @fluojs/platform-nextjs test:e2e`. Expect a nonzero exit with `FLUO_E2E_EXPECTED_OPERATION_FAILURE`. The report records the original failure, each child’s settlement, gate closure, and temporary app removal. If cleanup also fails, the operation error comes first.

`native-web` additionally runs
`node --test tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.test.mjs`
as an independent injected lifecycle command, alongside the separate real-workerd
cookie command. It is not imported as a substitute for either native command.
Each selected command has its own ordered result and log digest; missing, failed,
stale or altered evidence blocks aggregation. Next's `report.json` and child
command logs are copied into task diagnostics on both success and failure.
Prose-only plans add none of these host/emitted/native commands or builds.
This admission keeps the 17 definitions and existing task/job partitions.

The focused `test:node-floor` command remains available for local checks, not as a substitute for full CI verification. It covers manifest classification, all scaffold profiles, config env-file/watch behavior, the published portable runtime import, Node HTTP listeners, adapter portability, and the existing Vite compatibility seam. The required runtime-only lane executes on exact Node `24.11.0`, so CI does not substitute a later 24.x patch for the runtime floor claim.

## Packed toolchain comparison (#4888)

This January 1, 2027 experiment measures installation and resolution, not decorator transforms, application readiness, Vite+ or a support change. Keep the [toolchain contract](./toolchain-contract-matrix.md), including `@fluojs/vite`'s `vite >=6.2.0`. A working tool on Node 25 does not make Node 25 supported.

The [probe](../../tooling/governance/node-toolchain-compatibility/run.sh) reads a Git archive but uses the checkout's scripts. To reproduce the historical results below, run both commands from commit `f726bdae0c870c34c4f23f08213c574f0c883746` on Apple Silicon with Docker Desktop (`desktop-linux`, amd64 emulation enabled), Git, Bash and access to Docker Hub, nodejs.org and npm. Since #4915 the probe expects [testing mocks](../../packages/testing/docs/guides/mocks.md) to work with Vitest 5.1.2 and uses 4.1.10 for the out-of-range peer check.

```sh
bash tooling/governance/node-toolchain-compatibility/run.sh 9d76730a1e68322588e9b562fd282291c5913041
bash tooling/governance/node-toolchain-compatibility/run.sh HEAD
env -u npm_config_manage_package_manager_versions pnpm test:node-floor
```

The probe prints the source SHA, inputs, resolved paths and exits. Linux `arm64` runs natively; Linux `x64` runs under `linux/amd64` emulation. On both, primary is `/usr/local/bin/node`, other binaries are `<tmp>/<version>/node`. Relative to each consumer's `node_modules`, the CLIs are `vite/bin/vite.js`, `vitest/vitest.mjs` and `typescript/bin/tsc`. Loaded bindings include `@rollup/rollup-linux-<arch>-gnu/rollup.linux-<arch>-gnu.node` (Vite 6/7), `@rolldown/binding-linux-<arch>-gnu/rolldown-binding.linux-<arch>-gnu.node` (8) and `@oxc-transform/binding-linux-<arch>-gnu/transform.linux-<arch>-gnu.node` (standalone Oxc).

Each Linux container removes its fixtures on exit. `primary` 24.21.0, `compat24` 24.11.0 and `compat26` 26.10.0 each run a separate pnpm 12.31.0 frozen install, build and pack the 12-package closure. `floor` runs only the primary `--dist` bundle with the same 24.11.0 binary used later for `compat24`: config, greeting, health and shutdown pass without a floor install. The local `test:node-floor` suite above is separate (802 tests on primary macOS arm64); allow its isolated Babel fixture to select its pinned pnpm 10.4.1. Forcing 12 there fails frozen overrides validation before the test.

Results below are `npm install --engine-strict --strict-peer-deps` / ESM import / strict NodeNext `tsc --noEmit` exits. `–` means installation stopped the row. npm 11.19.0 uses `--ignore-scripts` and a 2027-01-01 00:00 UTC registry cutoff, TypeScript 6.0.2 and `@types/node` 24.19.1. These are fresh consumers of local tarballs, not the published registry packages or a copy of the workspace lock. The lock resolves Vite 8.2.4, Rolldown 1.2.7 and Vitest 4.1.12; Vite 8.4.6, Vitest 5.1.2 and standalone Oxc 0.165.1 are comparison inputs.

Both architectures gave the same results per run: 58 installs succeeded, 23 were rejected (14 engine, 9 peer). All 58 main imports succeeded. Of 79 typechecks including subpath probes, 55 passed, 18 rejected the missing mock peer and 6 exposed the declaration gaps below. A zero probe exit means those observations reproduced, not that every combination works.

| Vite on all three compiler hosts | No Vitest | Vitest 4.1.12 | Vitest 5.1.2 candidate |
| --- | --- | --- | --- |
| 6.2.0 | 0/0/0 | 0/0/0 | 1/–/–: Vitest requires Vite `^6.4.0 \|\| ^7 \|\| ^8` |
| 6.4.0, 7.0.0 | 0/0/0 | 0/0/0 | 0/0/0 |
| 8.2.4, 8.4.6 with `@vitejs/plugin-react` 6.1.2 | 0/0/0 | 0/0/0 | 0/0/0 |

- All columns include packed `@fluojs/vite` 3.0.0 and its Babel 8 peers. The first two also include `@fluojs/platform-nodejs` 2.0.3 and `@fluojs/testing` 3.0.4 (root, module, http). Without Vitest, only the additional mock check fails (import 1, `tsc` 2/TS2307); with 4 it passes. Installed runners include matching `@vitest/coverage-v8`, `vitest/config` and `vitest/node`.
- The 5 column omits `@fluojs/testing` and adds `oxc-transform` and `@oxc-project/runtime`. Installing 5 with packed testing and Vite 8.2.4 separately failed with `ERESOLVE` (then optional peer `^4.1.11`, #4915). Plugin 6.1.2 with Vite 7.0.0 also failed with `ERESOLVE` (requires Vite 8). Both exited 1, not registry failures.
- **Declaration gaps:** `@oxc-project/runtime/helpers/applyDecs2311` imports, but its separate strict value import on Vite 8.2.4 exits 2 (TS7016). Adding React plugin 5.1.4 to the 6.2.0/no-Vitest row gives 0/0/2: Babel 8 lacks exported `ParserOptions`/`TransformOptions` (TS2459/TS2305) and `convert-source-map` lacks declarations (TS7016). Neither result is a passing typecheck.

On Node `24.{0..10}.0` (eleven binaries), 25.9.0 and **actual** 27.0.0-alpha.0.6.0, standalone Vite 8.2.4 + Vitest 4 + coverage + Oxc gives 0/0/0 (helper runtime only). npm warns on the alpha. Packed `@fluojs/platform-nodejs` with the engine-free testing closure gives 1/–/– (`EBADENGINE`) on each; Vitest 5 alone with Vite 8.2.4 also rejects 25.9.0. No stable Node 27 binary was available. On primary, npm's `checkEngine` against packed `@fluojs/vite` rejects synthetic 27.0.0 (1) but accepts synthetic 26.1.0-rc.1 (0); neither is a Node execution or a supported release.

## PR verification selection

The frozen PR plan selects changed workspace owners and transitive reverse
dependents through dependencies, devDependencies, peerDependencies and
optionalDependencies. Prerequisite builds include emitted declarations and
explicit native/starter/browser/packed-consumer edges absent from package
manifests. Packed/starter inventories and tooling declaration checks can require
all package builds without selecting unrelated package tests. Selected examples
retain the shared `integration-apps/tsconfig.json` typecheck; filtering a workspace does
not narrow that shared compiler contract. The planner therefore builds the
transitive package dependencies of every example without selecting additional tests.

Prose-only changes run documentation and governance without package runtime
suites. Package-local Markdown also selects `verify:docs` without dropping applicable
package or companion tests. Executable docs and enforcement are not prose. Changesets
alone request release checks, not documentation governance. The separate `fluo-docs`
repository owns website build and artifact verification. Unknown ownership, unresolved local graph edges,
manifest changes and global CI/build/test inputs force full verification.
`--full`, `CI_FORCE_FULL_VERIFY=1` and the `ci:full-verify` PR label explicitly
request full verification, frozen into the canonical plan. Extended verification
always selects the full suite regardless of the diff.

Build restoration authenticates the selected inventory and plan digest before
prepared output reuse. Standalone global setup retains its existing builds.
Workflow matrices, artifact production/acquisition and aggregation follow that
same plan. Only unselected groups may be skipped; a selected skipped, missing,
failed, cancelled, stale or tampered result blocks the always-running `Verify`.
Documentation execution remains eligible when the unselected build job is skipped.

## Portable package boundaries

`engines.node` is installation metadata for Node versions, not a runtime selector. npm normally warns on an incompatible version; `engine-strict` can reject installation, including transitive dependencies. It does not execute a Node version check inside a Worker or make a package portable. Bun currently does not enforce this field. Do not add both `node` and `bun` expecting an either/or runtime expression, or invent a Workers engine version: Workers deployment compatibility belongs to its host configuration.

All 46 public packages are classified below. Names in the table use the `@fluojs/` prefix.

| Installation policy | Packages | Reason |
| --- | --- | --- |
| No package-wide Node engine: shared roots (23) | `auth`, `cache-manager`, `config`, `core`, `cqrs`, `cron`, `di`, `diagnostics`, `discord`, `email`, `event-bus`, `http`, `i18n`, `notifications`, `openapi`, `persistence`, `react`, `runtime`, `serialization`, `slack`, `terminus`, `throttler`, `validation` | Shared contracts, runtime-neutral composition or explicit host-specific feature boundaries. Keep mandatory first-party dependencies free of Node installation gates. |
| No package-wide Node engine: native/mixed hosts (5) | `drizzle`, `platform-bun`, `platform-cloudflare-workers`, `socket.io`, `websockets` | Existing Bun or Workers paths must remain installable without a first-party Node gate. Drizzle supports only the documented async Bun driver path; Socket.IO supports Node/Bun, not Workers. |
| No package-wide Node engine: feature-specific requirements (5) | `graphql`, `microservices`, `prisma`, `redis`, `testing` | GraphQL server dependencies load at bootstrap; WebSockets require Node HTTP upgrade. TCP loads `node:net` on use. Prisma transactions require host async context. Redis loads its default driver when resolving the client; `ioredis` remains a required peer. Only the testing mock subpath requires Vitest; network checks need the appropriate listener. |
| Node listeners and tooling `^24.11.0 \|\| ^26.0.0` (4) | `platform-express`, `platform-fastify`, `platform-nodejs`, `studio` | Express and Fastify depend on the Node adapter. The listeners use Node HTTP and streams; the Studio viewer serves files through a Node HTTP server. The floor is the tested support policy, not the first Node version with these APIs. |
| Node authentication `^24.11.0 \|\| ^26.0.0` (3) | `jwt`, `auth-http`, `passport` | JWT operations use `Buffer` and `node:crypto` even though root import alone does not. HTTP authentication requires JWT and the Node HTTP context; Passport re-exports HTTP authentication strategies. |
| Node integrations `^24.11.0 \|\| ^26.0.0` (3) | `metrics`, `mongoose`, `queue` | Metrics loads Node process collectors and `prom-client`; Mongoose uses `node:async_hooks` for transaction context; Queue uses BullMQ and `node:crypto`. |
| Node compiler engine `^24.11.0 \|\| ^26.0.0` (3) | `cli`, `platform-nextjs`, `vite` | Babel-dependent Node tooling. The private root, integration apps and generated Node toolchains declare the same engine. |

New packages omit the Node installation gate by default. Classify an exception when core functionality or a required dependency needs Node. Omitting `engines.node` in 33 packages does not imply universal runtime compatibility. When running on Node, the supported range is `^24.11.0 || ^26.0.0`. Optional peers, external dependencies, drivers and runtime-specific subpaths retain their own installation and execution requirements. The recursive manifest regression follows mandatory first-party dependencies only; it does not certify optional integrations or third-party runtime behavior.

For example, Workers HTTP depends on `http` → `auth`, `core`, `di`, `validation`, plus `runtime` → `diagnostics`, `persistence`. A Node gate anywhere in this shared closure would still affect a strict installer even when the Workers adapter itself omits it. Node-only tools may be installed separately under their required Node version.

References: [npm engines semantics](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#engines), [Bun installer engine handling](https://github.com/oven-sh/bun/blob/main/src/install/PackageManager/CommandLineArguments.rs), and [Workers Node compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

Diagnostics root and all public subpaths are data contracts/readers without host builtins, runtime implementation, Studio UI or import-time resources. Studio and CLI declare Node `^24.11.0 || ^26.0.0`. Diagnostics does not inherit their installation gate.

Package-wide Node metadata is not a claim about every conditional export or runtime-native adapter. Runtime behavior follows the [Bun](../../packages/platform-bun/docs/README.md) and [Workers](../../packages/platform-cloudflare-workers/docs/README.md) adapter contracts. Config's in-memory root stays portable; env-file/default `.env` loading and watch mode are Node-only features supported on `^24.11.0 || ^26.0.0`. Their capability guard raises `CONFIG_RUNTIME_UNAVAILABLE` when the host cannot supply the builtin boundary. Import and feature invocation do not enforce a Node version.

Generated Node HTTP (Fastify, Express, raw Node), mixed, all seven microservice transports, and React SSR + Fastify starters declare `^24.11.0 || ^26.0.0`, build for `node24`, use `@types/node@^24.0.0`, and generate Babel 8 dependencies with a Babel 8-compatible config. The CLI diagnoses unsupported Node versions before loading commands. Bun starters need Node for local `fluo dev` and `fluo test`, not for native build/start. Workers' Node engine describes local CLI/Wrangler tooling, not the deployed isolate.

## Migration

The CLI does not rewrite existing applications. See the [consumer migration guide](../getting-started/migrate-node24.md) for listener imports, configuration and toolchain details.
