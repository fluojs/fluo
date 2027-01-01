# contributing to fluo

<p align="center">
  <a href="./CONTRIBUTING.md">English</a>
  &nbsp;&middot;&nbsp;
  <a href="./CONTRIBUTING.ko.md">한국어</a>
</p>

fluo is built on standard TypeScript decorators and explicit contract discipline. This guide explains how to set up your environment, verify changes, and follow our maintainer workflows.

## local development setup

fluo uses a monorepo structure managed by `pnpm`.

1. **Prerequisites**: Use Node.js `^24.11.0 || ^26.0.0` and stable pnpm 12. Run `nvm use` at the repository root or select `26.10.0` in your version manager, then check `node --version` before installing. `.nvmrc` selects the development version; `engines.node` describes support. Neither changes the primary CI or release runtime.
2. **Install dependencies**:
   ```sh
   pnpm install
   ```
3. **Build all packages**:
   ```sh
   pnpm build
   ```
4. **Run tests across monorepo**:
   ```sh
   pnpm test
   ```

Use the exact `packageManager` from [package.json](./package.json) for installs and lockfile updates. Focused local checks accept any stable `12.x` release, including earlier minor versions. CI, release builds and the lead running `pnpm test:node` require pnpm `12.31.0` and the selected Node version from the [environment lock](./tooling/ci/environment.lock.json).

An uninspectable launcher is not a version mismatch. Use the same direct installation or trusted `dev exec` environment for the probe and the command. To use an already installed pnpm 12 without automatic version switching, export `npm_config_manage_package_manager_versions=false` in that shell for both steps, not just the probe.

## verifying before you push

For all approved changes, including CI/configuration, manifests and lockfiles,
run focused checks for the changed behavior (including
affected typechecks and real-surface tests where applicable), retain the results,
and complete the selected exact-head reviews before opening or updating a PR.
The canonical GitHub CI plan is required on the final PR head before merge.

PR verification selects changed workspace owners and their transitive reverse
dependents across all four dependency sections. Clean builds include prerequisite
declarations and explicit native, starter, browser and packed-consumer companions.
Prose-only changes run documentation and governance checks without runtime suites;
package-local Markdown also selects `pnpm verify:docs` without dropping applicable
package checks. Changesets alone remain release metadata. The English-only website
is built and tested separately in [fluo-docs](https://github.com/fluojs/fluo-docs).
Unknown ownership, dependency graph or global verification changes run the full
profile. Use `--full`, `CI_FORCE_FULL_VERIFY=1`, or the `ci:full-verify` PR label to
request full verification; that choice is frozen in the plan. Extended verification
always runs the full suite. The `Verify` aggregate requires every selected result
and artifact, and admits skipped workflow groups only when they were not selected.

The test catalog reads the target checkout using the same include/exclude patterns
as Vitest. Apps currently has no matching Vitest suite, so only its test command
and capability are explicitly excluded with a `no-suite` reason. Root documentation
governance and the remaining full-plan coverage are retained; actual
apps tests are automatically included when added. A selected command with zero
tests fails. Losing coverage by deleting the last test or renaming it outside
its owner or test pattern is not a pre-existing absent suite: it is blocked by
`coverage-loss` rejection or a real runner zero-match failure. Exclusions are not
PASS results and are recorded in the frozen plan. Required `Verify` still runs
for documentation-only plans and unselected matrix groups.

Full canonical local verification is not an automatic publication prerequisite;
no full local receipt or waiver is required. Applicable current-head local
failures, including receipt revalidation failures, still require fix-back.
Report omitted full local CI as not run, never as passed or with an invented
receipt. For explicitly requested full local reproduction or diagnosis, run
from a clean worktree after selected review:

```sh
pnpm verify:local --base-ref <approved-base-sha>
```

This runs the shared PR task profile in locked Linux/arm64 containers and records
an exact-head receipt. Docker must support arm64 execution, Linux volumes and
host-network Docker fixtures. Apple Silicon and GitHub `ubuntu-24.04-arm` run natively. Use
`--plan` to inspect the plan and `--profile extended` for full secondary coverage.
An unavailable environment fails instead of falling back to native execution.
`pnpm verify` remains a host-native baseline, not a canonical parity receipt.
You can also run individual development checks:

```sh
pnpm build
pnpm typecheck
pnpm format:check  # Check formatting without rewriting files
pnpm lint          # Format check, Oxlint, and public export TSDoc
pnpm test
```

Run `pnpm format` to apply the pinned Oxfmt style. `pnpm verify` and the full
CI plan check formatting through `pnpm lint`; scoped and documentation-only
CI plans run `pnpm format:check` directly. Each uses the same repository-wide
format scope and fails on drift without rewriting files. Extended CI runs
Oxlint and public export TSDoc directly on secondary runtimes so the format
check only runs on the primary runtime.
The scope covers JS/TS (including declarations and JSX/TSX), CSS, and
`package.json` under `packages/`, `integration-apps/`, and `tooling/{babel,benchmarks,ci,docs,governance,testing}/`,
plus the three shared build scripts in `tooling/scripts/`, the root `package.json`,
and [`.oxfmtrc.json`](./.oxfmtrc.json). Generated files, build outputs, lockfiles,
templates, and protected raw and external fixtures are not formatted.

Keep using the standalone tools above. The [Vite+ decision record](./docs/reference/vite-plus-evaluation.md)
explains why `vp lint`, `vp fmt`, and `vp test` are not equivalent replacements for the current checks.

Full and scoped lint share [`.oxlintrc.json`](./.oxlintrc.json). They cover
`packages/*/src/**/*.ts`, `integration-apps/react-vite-ssr/tests/**/*.ts`, and
`tooling/**/*.{ts,mjs}`. The NestJS benchmark sources, generated React test
typegen file, and archived `issue3941` TypeScript evidence remain excluded.
Directory scans also honor Git ignore files. Scoped lint accepts no matches,
but failures in matched files still block the gate.

Oxlint's default rule group is not the old Biome recommended set. The config
opts into mapped rules explicitly, keeps unused code and type-only import
diagnostics at warning level, and leaves the previous explicit opt-outs
unrestricted. Notes for rules without exact parity:

- Hook order and dependency checks are errors within already linted files of
  React projects. Oxlint identifies hooks by name, so the rules are not
  applied to non-React projects such as the GraphQL transport's `useServer`.
- The `no-inner-declarations` replacement also rejected valid block-scoped
  ES-module functions. `no-var` protects against leaking block variables
  without rejecting those functions; it also rejects top-level `var`.
- Keep the normal TypeScript checks for declaration order, duplicate
  parameters, and explicit `void` return types. Review cases the compiler
  permits, such as intentionally discarded callback return values.
- Review type-only exports, optional-chain suggestions, redundant `"use strict"`,
  suspicious constructor signatures, and direct calls of prototype built-ins
  that the mapped rules do not cover. Biome's info-only style diagnostics
  (such as literal keys and template syntax) were not promoted to warnings.
  CSS, GraphQL and Biome configuration diagnostics have no source target here.

The receipt binds clean source identity, profile, environment lock, measured
runtime/browser versions, task results and evidence hashes. Old host-native
receipts are not accepted for this profile. The full primary Node 24 profile retains
four package shards, two tooling shards, browser/native/docs/packed checks;
24.11.0 and Node 26 retain independent builds, every package test and starter
smoke. Affected PRs retain relevant independent compatibility builds/tests and
runtime companions. A separate runtime-only task uses exact 24.11.0. Full secondary coverage also gates the
exact release source before publishing. GitHub permissions, artifact transport,
queueing and external outages still require remote evidence.

## documenting public exports

Changed public exports under `packages/*/src` must follow the repo-wide TSDoc minimum baseline.

- Add a source-level summary to every changed exported symbol.
- Add `@param` for each named exported function parameter.
- Add `@returns` for exported functions with a non-`void` return type.
- Use `@throws`, `@example`, and `@remarks` when they clarify caller-visible behavior, entry-point usage, or lifecycle caveats.
- Keep README examples scenario-driven; keep source `@example` blocks short and hover-friendly.

Use the following repo-local references before inventing a new style:

- `packages/graphql/src/dataloader/dataloader.ts`
- `packages/cache-manager/src/decorators.ts`
- `packages/di/src/container.ts`
- [docs/contracts/public-export-tsdoc-baseline.md](docs/contracts/public-export-tsdoc-baseline.md)

`pnpm lint` now includes `pnpm verify:public-export-tsdoc`, which keeps PR-time enforcement scoped to changed package source files.
Use `pnpm verify:public-export-tsdoc:baseline` when you need to audit the full governed `packages/*/src` surface for backlog TSDoc gaps.

Release-readiness verification is now read-only by default:

- `pnpm verify:release-readiness` validates release gates without dirtying the working tree.
- `pnpm generate:release-readiness-drafts` explicitly refreshes `CHANGELOG.md` draft content plus the release-readiness summary artifacts when maintainers want writable outputs.

Changesets are required when a PR affects the public behavior, API surface, package contents, or release metadata of published `@fluojs/*` packages. They are usually not required for docs-only edits, test-only coverage, examples that do not change published behavior, or internal refactors with no consumer-visible impact. When in doubt, explain the release impact in the PR and maintainers can help choose the right semver intent.

## maintainer workflows

### Supervised Release Orchestration

fluo uses a `supervised-auto` policy for releases.

1. **Automation**: Contributors record release intent in `.changeset/*.md`. On `main`, `.github/workflows/release.yml` opens or updates the Version Packages PR and, after that PR is merged, publishes the changed public packages through CI with npm trusted publishing/provenance.
2. **Supervision**: Maintainers review the Version Packages PR, generated package changelogs, package version bumps, and release-readiness evidence before merge. The central supervisor handles final review and cleanup boundaries.
3. **Consistency**: Do not manually tag or publish packages. Do not use the deprecated single-package workflow for releases. Always use the canonical CI-only Changesets flow to maintain the integrity of behavioral contracts and release artifacts.

### CLI sandbox verification

When modifying `@fluojs/cli` or core runtime packages, use the sandbox scripts to verify end-to-end behavior.

Inside `packages/cli/`:
- `pnpm sandbox:create`: Generates a fresh starter app in a temporary directory.
- `pnpm sandbox:matrix`: Runs the representative generated-project smoke suite for the default app, TCP microservice, and mixed starter baselines.
- `pnpm sandbox:verify`: Runs `build`, `typecheck`, and `test` inside the sandbox app.
- `pnpm sandbox:test`: Runs integration tests against the sandbox app.
- `pnpm sandbox:clean`: Removes the sandbox directory.

### example verification

[Standalone examples](https://github.com/fluojs/fluo-examples) use published packages. Regression fixtures in `integration-apps/` are first-class workspace members and verification targets. They participate in the monorepo dependency graph, TypeScript type-checking, and Vitest test runs.

After building packages, run `pnpm prepare:react-typegen` before directly invoking
Vitest or the examples compiler. It generates missing React example artifacts
at `integration-apps/react-vite-ssr/src/generated/react-pages.ts` and
`integration-apps/react-vite-ssr/tests/typegen-fixture/generated/react-pages.ts`; both are
Git-ignored. Existing artifacts are checked without rewriting them, so stale,
malformed or unsupported output still fails. After changing compiler inputs,
explicitly run the example's `typegen` and `typegen:fixture` scripts to regenerate
both, then run `typegen:check`. Root `typecheck`, normal tests and example scripts
prepare their consumers; CI consumer jobs prepare after package build/restore.
Build archives carry package dist, not these artifacts.

- **Typecheck**: `pnpm typecheck` includes `tsc -p integration-apps/tsconfig.json --noEmit`. Examples share path-mapped workspace packages, so editor resolution and CI catch type errors in example code.
- **Tests**: `pnpm test` runs `vitest run`, which includes the `examples` project defined in `vitest.config.ts`. Each example has tests in `src/app.test.ts`.
- **Dependencies**: Each example has a `package.json` with `workspace:*` dependencies on `@fluojs/*` packages. Run `pnpm install` after adding or changing example dependencies.

When modifying core packages, verify that examples still pass:

```sh
pnpm prepare:react-typegen
pnpm vitest run integration-apps/
pnpm typecheck
```

### using worktrees

We recommend using `git worktree` for multi-tasking or resolving issues in isolation.
- Our canonical worktree path is `.worktrees/`.
- `git worktree add -b issue-123 .worktrees/issue-123 origin/main`

## behavioral contracts

fluo maintains strict behavioral contracts. Before opening a PR, ensure you have:
1. Read the affected package `README.md`.
2. Checked [docs/contracts/behavioral-contract-policy.md](docs/contracts/behavioral-contract-policy.md).
3. Updated documentation if runtime behavior or API surface changed.
4. Added regression tests for any contract-affecting changes.

## issue intake

Describe one independently verifiable change. Include **Problem** (what happens and the evidence), **Expected change** (the outcome), **Preserve** (working behavior or non-goals), and **Verification** (an example that demonstrates success). You need not know internal paths or commands. The issue is the work specification. Complete older reports need no rewrite.

- Use **Bug Report** for reproducible errors in the framework or CLI.
- Use **DX/Maintainability Request** for developer experience improvements or refactoring suggestions.
- Opening an issue before a PR is encouraged when the problem needs discussion, but it is not required for focused fixes, documentation updates, or clearly scoped improvements.
- AI-assisted contributions from tools such as Codex or Claude are welcome. Please keep the PR connected to the original context by linking the issue, discussion, or short problem statement that motivated the change.
- For large feature proposals, open an issue or discussion first so maintainers can align on API shape, behavioral contracts, and release impact before implementation gets too deep.

## PR process

- All PRs should target the `main` branch.
- Follow the structure in `.github/PULL_REQUEST_TEMPLATE.md`.
- Link related issues or discussions when they exist. If there is no issue, summarize the problem and intended outcome in the PR description.
- Add a new `.changeset/*.md` entry for each affected public package. For [internal-only work](./docs/contracts/release-governance.md#release-metadata-contract), omit it or use `pnpm changeset --empty`. Never bump an unrelated package to satisfy a check.
- Before pushing, run the focused checks and selected reviews required for the
  change. Only for explicitly requested full local reproduction or diagnosis,
  run `pnpm verify:local` after review and attach its authenticated exact-head
  receipt or failure evidence. Full GitHub CI, mergeability and merge authority
  remain required before merge.
