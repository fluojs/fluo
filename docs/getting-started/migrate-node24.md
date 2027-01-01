# Upcoming Node 24 Release Migration

<p><strong><kbd>English</kbd></strong> <a href="./migrate-node24.ko.md"><kbd>한국어</kbd></a></p>

## Release preparation status

This guide prepares consumers for the coordinated release in #3679, part of #3169.
It does not announce an npm release or a documentation deployment. The maintainer
owns the actual release and publication of these migration documents. Run the
package-upgrade examples only after the maintainer makes the release available.

Of 46 public packages, 39 Official packages have `major` Changesets for reduced
Node support. Five `0.x` packages (`auth`, `auth-http`, `diagnostics`, `persistence`,
`react`) require `minor` releases. The Bun and Workers adapters have documentation
patches only. These are
per-package bumps, not one shared version number. Pending feature and fix notes,
including the listener, Vite compatibility, Vitest peer, and generated-starter
changes, contribute to one next Changesets release per package.

Follow this order: **Node everywhere first, Fluo packages second, moved imports
third**, then configuration and toolchain adjustments.

## 1. Upgrade Node everywhere

Move local development, CI runners, container build and runtime stages, and
production hosts to Node.js `^24.11.0 || ^26.0.0` before installing Fluo.
The runtime drops Node 24.0–24.10; both runtime and compiler drop Node 25.
Node 22 and earlier, 23, 27+ and prereleases are also unsupported. Choose
stable 24.x from 24.11.0 or stable 26.x from 26.0.0. Select `26.10.0` for development
(`nvm use` in this repository). A non-strict installation may only warn; a
successful install does not imply support.

- Update version-manager pins, CI `node-version`, and application `engines.node`.
  Verify `node --version` in each environment, not only in the interactive shell.
- Replace images such as `node:20-slim` or `node:22-slim` with `node:24-slim` in
  **both** container stages. Rebuild images and reinstall dependencies and native
  addons under the new runtime. Do not bypass the migration with `--ignore-engines`.
- Keep the lockfile, refresh it under a supported Node when updating dependencies, and use
  the refreshed lockfile for frozen CI installs.
- Test `24.11.0`, `24.21.0` and `26.10.0` if you support both lines.
  Fluo also runs a separate runtime-only exercise on `24.11.0` without installing
  dependencies or loading Babel. Primary CI and publishing remain on Node 24.

The shared/native-host engine omissions remain intentional. Bun and Cloudflare
Workers deployments keep their native runtime metadata and deployment commands.
Upgrade Node-hosted CLI/build tooling separately; Workers' starter Node engine
describes local CLI/Wrangler tooling, not the deployed isolate.

## 2. Upgrade the Fluo package set together

Inventory direct dependencies and development dependencies with
`pnpm list --depth 0`. After publication, select each installed package's
coordinated version from the Changesets-generated release notes, including
platform adapters and optional integrations. Do not leave a direct dependency on
an old major while assuming dependency propagation migrates its contract.

For example, an application using the runtime, config, and raw Node adapter
would update those packages and its installed tooling as follows:

```bash
pnpm add @fluojs/runtime@4 @fluojs/config@3 @fluojs/platform-nodejs@3
pnpm add -D @fluojs/cli@5 @fluojs/testing@4 @fluojs/vite@4
```

This is not the complete package set for every application. Include its direct
`@fluojs/core`, `@fluojs/di`, `@fluojs/http`, adapters, and integrations at their
own coordinated majors. Update an installed global CLI separately if you use one.
Read each package's retained feature and breaking-change notes as well as this
program guide; the guide does not replace unrelated migrations.

For 0.x dependencies, explicitly select the new minor from the published notes.
For example, `@fluojs/auth-http@^0.2.0` will not select `0.3.0`:

```bash
pnpm add @fluojs/auth-http@^0.3.0 @fluojs/react@^0.4.0
```

Do not request React `1.0` or infer graduation from other packages' major bumps.
The pending Vite patch notes and CLI minor notes are retained, but aggregate with
this coordinated major intent; they do not schedule a second release.

New projects created by the released CLI use each internal package's own release
range, not a shared CLI major or the old `^1.0.0` defaults. During the canonical
release workflow, the build after Changesets versioning regenerates
`packages/cli/src/new/published-internal-dependencies.ts` from the starter registry
and the versioned package manifests. The compiled metadata ships inside the CLI
artifact and works without the monorepo. Local sandbox tarballs override these
ranges, so sandbox success alone does not verify published-mode ranges; the CLI's
published dependency and standalone artifact tests cover that boundary. Do not
edit package versions or publish locally to refresh this metadata.

## 3. Replace moved Node imports

Install `@fluojs/platform-nodejs` as a direct dependency wherever your application
or integration imports its Node helpers, then update source, tests, and tooling:

| Removed import | Replacement |
| --- | --- |
| `@fluojs/runtime/node` | `@fluojs/platform-nodejs` |
| `@fluojs/runtime/internal-node` | `@fluojs/platform-nodejs/internal` |

```ts
import {
  NodeHttpApplicationAdapter,
} from '@fluojs/platform-nodejs';
```

No compatibility shim remains at the old paths. Adapter creation is consolidated
in `NodeHttpApplicationAdapter.create(options)`; also apply the
[adapter creation migration](./migrate-node-adapter-create.md).
Other moved symbols retain their names. This includes Node listeners, filesystem assets, loggers, compression,
and process-signal helpers. Integration authors using the former internal Node
seam must move to the platform-owned internal seam, not a private source path.
Express and Fastify now consume that same platform-owned boundary.
Portable bootstrap imports stay on `@fluojs/runtime`; fetch-style helpers stay on
`@fluojs/runtime/web`. The custom HTTP method and body-bearing `QUERY` additions
use the supported Node 24 and 26 ranges, not the earlier listener-only Node 20/22 floor.

## 4. Preserve portable configuration boundaries

Do not restore `engines.node` on shared/native-host packages merely to match
their neighbors. Follow the complete [package classification](../reference/node-support.md#portable-package-boundaries),
including the mandatory shared dependencies of Bun and Workers adapters.
Node-specific subpaths and optional integrations keep their existing requirements.

Config's in-memory load, merge, validation, clone, and service access remain
portable. Pass application-owned maps and explicitly opt out of env files on
portable hosts:

```ts
import { ConfigModule } from '@fluojs/config';

const config = ConfigModule.load({
  envFilePaths: [],
  defaults: { PORT: 3000 },
  processEnv: { PORT: '8080' },
  runtimeOverrides: {},
});
```

Config does not read ambient environment variables automatically. Supply a
snapshot at the application boundary. Use ordered `envFilePaths` from lowest to
highest precedence. With no explicit in-memory source, `ConfigModule.load({})`
and `ConfigModule.forRoot()` default to `<cwd>/.env`. An explicit `cwd` or
`watch: true` also requests the default file if `envFilePaths` is omitted.
Use `envFilePaths: []` to disable file loading. Explicit env files, default `.env` loading, and `watch: true`
are Node-only features supported on `^24.11.0 || ^26.0.0`.

The existing lazy `process.getBuiltinModule(...)` capability boundary raises
`CONFIG_RUNTIME_UNAVAILABLE` when the host cannot provide the Node builtins.
Use in-memory options or run the feature on Node. This guard is not a Node
version comparison and does not reject portable root imports.

## 5. Migrate the Vite and testing toolchain

Existing generated projects are **not** rewritten when you upgrade the CLI.
For projects adopting the new non-Deno generated baseline, update these together and move Babel-using projects to the Babel 8 baseline (`@babel/core` `^8.0.6`, `@babel/plugin-proposal-decorators` `^8.0.2`, `@babel/preset-typescript` `^8.0.1`), removing any `allowDeclareFields` option from `babel.config.cjs`:

```bash
pnpm add -D vite@^8.2.2 vitest@^4.1.11 @vitest/coverage-v8@^4.1.11
```

The commands above specify dependency ranges. For the exact Vite and Vitest versions verified in the workspace, see the root importer in [pnpm-lock.yaml](../../pnpm-lock.yaml). The published
`@fluojs/vite` peer remains `vite >=6.2.0`; that broad peer contract is not a claim
that generated projects remain on Vite 6. `@fluojs/testing` changes its required
Vitest peer from the previous Vitest 3 line to `^4.1.11`. Upgrade consumers of its
mock helpers and configure the decorator transform through `@fluojs/vite`.

1. In ESM Vite configs, migrate `build.rollupOptions` to
   `build.rolldownOptions`, reviewing the application's input, output, and external
   options against Rolldown. Existing Node starters also change the server target
   from `node20` to `node24`, set `engines.node` to `^24.11.0 || ^26.0.0`, and update
   `@types/node` to `^24.0.0`.
2. Use `fluoDecoratorsPlugin()` from `@fluojs/vite` for application decorators
   and `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`
   for Vitest. Configure `@fluojs/core/metadata-preload` before decorated modules
   evaluate.
3. Remove the generated Babel `ignore` entry for `src/**/*.test.ts` from your
   existing Babel config. Test mode transforms decorators declared inside tests;
   application mode still skips tests.
4. Keep the Babel decorator proposal setting `version: '2023-11'` and the
   TypeScript preset. Do not enable `experimentalDecorators` or
   `emitDecoratorMetadata`, or replace Babel with direct Oxc/esbuild decorator
   processing. React SSR keeps decorated declarations in `.ts` and JSX in `.tsx`.
5. Preserve Bun/Workers native build and deployment commands. Deno generation is
   removed; migrate Deno projects with the [Deno migration guide](./migrate-from-deno.md).

## 6. Verify the migrated application

Refresh the lockfile, then run the application's install, build, typecheck, and
tests under a supported Node version. Exercise the real HTTP listener, startup/shutdown, and any
microservice transports you use. Run driver-specific Drizzle query and migration
tests where applicable. For React SSR, verify the first page, production assets,
and warning-free hydration. Check that tests containing decorated classes execute
through the Babel testing plugin.

Review peer/engine diagnostics and resolve them rather than suppressing them.
An application that cannot yet migrate must stay on its existing release line;
this program does not backport the new boundaries or Node floor to old majors.

## Maintainer release boundary

Changesets remains the only version/changelog generator. The release-preparation
checks are:

```bash
pnpm verify
pnpm verify:docs
pnpm verify:platform-consistency-governance
pnpm verify:release-readiness
pnpm verify:changeset-release-lane -- --lane=stable --base-ref=main
pnpm changeset status --since=main
```

Major Changesets require explicit maintainer approval before merge.
Actual publication remains maintainer-owned on `main` through
`.github/workflows/release.yml` and the reviewed Version Packages PR. A passing
local check is not evidence of registry publication or document deployment.
#3169 remains the umbrella until the maintainer-run release.

See [Node.js Support](../reference/node-support.md),
[Toolchain Contract Matrix](../reference/toolchain-contract-matrix.md), and
[Release Governance](../contracts/release-governance.md).
