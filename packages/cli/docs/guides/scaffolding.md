# Starter options and output

Use Node.js `^24.11.0 || ^26.0.0` for the CLI (development: `26.10.0`). Bun starters use Node for `fluo dev` and `fluo test`, not native build/start. Workers use Node for local CLI/Wrangler tools, not the deployed isolate.

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./scaffolding.ko.md)

In non-interactive output, an install prints `Installing dependencies with pnpm...` and the package-manager output before the [Quick Start completion block](../../README.md#quick-start), while `--no-install` prints `Skipping dependency installation.`. In an interactive terminal, the wizard reports the same install state through its status UI (`Dependencies installed` or `Dependency installation skipped`) instead of those non-interactive stdout lines, then prints the common completion block. A completed pnpm install writes `pnpm-lock.yaml`; `--no-install` leaves it absent until you run `pnpm install` in the generated project. If you omit `--package-manager pnpm`, the CLI selects a manager from the current invocation or workspace signals and falls back to pnpm, so both the next-step command and the lockfile become manager-specific; other managers write their own lockfile instead of `pnpm-lock.yaml` when installation runs.

`--package-manager` selects a tool, not a version. For pnpm, Bun, and Yarn, `fluo new` writes `packageManager` only when the first user-agent token identifies the selected tool and an exact stable version. For example, `pnpm/10.8.2` produces `"packageManager": "pnpm@10.8.2"` even with `--no-install`. The CLI omits the field for npm or a missing, malformed, or mismatched token. It does not run a version command or contact a registry to fill it in. Programmatic `userAgent` takes precedence over `runCli`'s `env.npm_config_user_agent` for this field.

`fluo create` is an alias for `fluo new`. Use `fluo version`, `fluo help <command>`, `fluo doctor`/`fluo info`/`fluo analyze`, `fluo add`, and `fluo upgrade` for version checks, command help, diagnostics, first-party package shortcuts, and upgrade guidance.

Generated Node.js `dev`, `build`, and `start` package scripts delegate to `fluo dev`, `fluo build`, and `fluo start`. The CLI owns the Node-oriented lifecycle command, prepends the project-local `node_modules/.bin` when invoking local toolchain binaries, and defaults `NODE_ENV` to `development` for `dev` and `production` for `build`/`start` when the caller has not set it explicitly. Bun and Workers generated `dev` scripts keep the same `fluo dev` abstraction but default to Bun or Wrangler native watch loops to reduce Node-supervised dev processes; use `fluo dev --runner fluo` (or `FLUO_DEV_RUNNER=fluo`) when you need the fluo-owned restart boundary for its debounce/hash reporter contract. Their production/deployment scripts are runtime-native: Bun uses `bun build ./src/main.ts --outdir ./dist --target bun` and `bun dist/main.js`, and Workers exposes Wrangler `preview`/`deploy` scripts instead of `start`. By default, `fluo dev` and `fluo start` show app logs only (application stdout/stderr) so the lifecycle output shape is unified where the CLI owns the process boundary. Use `--reporter pretty` when you want concise fluo-branded lifecycle status and `app │`-prefixed application stdout/stderr, and use `--verbose` (or `FLUO_VERBOSE=1`) when you need raw runtime/tooling watcher output for debugging.

Generated starters set their `@fluojs/cli` `devDependency` from the generator CLI package version that created the project, so lifecycle scripts such as `pnpm dev`, `pnpm build`, and `pnpm start` keep using the same CLI behavior that scaffolded the starter instead of a stale hard-coded range.

All starter recipes using the `standard` tooling preset, including `react-vite-ssr`, pin Oxlint `1.100.0` and Oxfmt `0.45.0` as project-local dev dependencies. After installing dependencies, run `pnpm lint` and `pnpm format:check` to check a new project without rewriting it. `pnpm lint:fix` and `pnpm format` apply fixes. With npm, Yarn, or Bun, use the corresponding package manager's `run` command. The scripts use the binaries installed in the project and do not require a global install.

Pass `--no-lint` to omit `oxlint`, `.oxlintrc.json`, `lint`, and `lint:fix`, or `--no-format` to omit `oxfmt`, `.oxfmtrc.json`, `format`, and `format:check`. Either flag works independently; combine them to omit both sets. `--no-install` controls installation only and still writes the selected configuration and scripts. Both tools exclude the React starter's `src/generated/react-pages.ts`, whose bytes are owned by `typegen`. Existing projects are not rewritten.

In published mode, every other internal `@fluojs/*` dependency and dev dependency uses
`^<package version>` from that package's release manifest. The CLI build generates
this metadata after Changesets versioning and ships it in `dist`, so an unpacked
CLI does not need the monorepo or a registry lookup to scaffold. Versions remain
independent, including React's `0.x` line; they are not all set to the CLI's major.
This applies to every HTTP, microservice, mixed, React, Bun, and Workers
starter. Internal local-sandbox tarball overrides still take precedence.

Generated standard starter `vite.config.ts` files import `fluoDecoratorsPlugin()` from `@fluojs/vite`, while the React SSR + Vite starter applies the same plugin in `vite.server.config.ts`. The React starter keeps decorator-bearing declarations in `src/app.ts` and JSX rendering in `.tsx` modules, so the supported `.ts` transform boundary stays explicit. Decorator transform updates therefore ship through the maintained Vite package instead of being copied inline into every new project.

New projects declare Vite `^8.2.2`, Vitest `^4.1.11`, and `@vitest/coverage-v8` `^4.1.11`. Generated ESM Vite configs use `build.rolldownOptions`; Babel handles standard decorators through `fluoDecoratorsPlugin()` before Rolldown/Oxc processes application code, while `vitest.config.ts` uses `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })` with `@fluojs/core/metadata-preload`. Direct Oxc/esbuild decorator processing is not supported. Node starters and local Workers tooling declare Node.js `^24.11.0 || ^26.0.0`. The [generated toolchain baseline](../../../../docs/reference/toolchain-contract-matrix.md) does not rewrite existing projects.

When upgrading an existing starter, remove the `ignore: ['src/**/*.test.ts']` rule from `babel.config.cjs`. Generated Babel configs no longer exclude test files, so the testing plugin also transforms decorators declared inside tests before Vitest 4 executes them.

New projects declare Babel 8 dependencies (`@babel/core ^8.0.6`, `@babel/cli ^8.0.6`, `@babel/plugin-proposal-decorators ^8.0.2`, `@babel/preset-typescript ^8.0.1`) and emit a Babel config that never passes the removed `allowDeclareFields` option. Its `2023-11` decorator transform handles decorated fields in application and test TypeScript. Existing project configs are not rewritten.

Generated standard HTTP starters use a TDD-first Vitest layout: fast greeting unit tests and `greeting.slice.test.ts` stay colocated under `src/greeting/`, app dispatch tests stay in `src/app.test.ts`, and the default e2e-style request-pipeline tests live in `test/app.e2e.test.ts` with `Test.createApp({ rootModule })` plus `app.request(...).send()`. The React starter instead includes focused streamed SSR, DOM hydration, and production Playwright hydration tests. Its `test:browser` script starts the built Fastify server and fails on missing assets, hydration warnings, or navigation that bypasses the server-owned route.

For generated Node.js application projects, `fluo dev` runs through a fluo-owned restart boundary by default. The runner watches source and common config inputs, debounces atomic-save bursts, hashes file content before restarting, loads `.env` for each Node app child process it spawns, and ignores noisy output/cache paths such as `node_modules`, `dist`, `.git`, `.fluo`, coverage, cache folders, and editor swap files. Pressing Ctrl+S without changing file content should not restart the app. Planned restarts and terminal shutdown first send `SIGTERM` to the current app child, then force-kill it after a bounded grace period so a non-cooperative child cannot hang the restart supervisor indefinitely. On terminal app child exit or crash outside a planned restart, the runner closes watchers, clears the pending restart timer and paths, unregisters its `SIGINT`/`SIGTERM` handlers, and exits with the child terminal code. A terminal error from either the primary recursive watcher or a fallback directory watcher, a required source target that is missing or inaccessible before watcher registration, or an unavailable required fallback source watcher after recursive watching is unavailable follows that same cleanup path. This covers total fallback acquisition failure, partial failure after sibling watchers are acquired, and failure for a directory discovered while the fallback watcher is running; the runner terminates the current app child within the existing bound and exits with code `1` instead of leaving the child or sibling watchers running. This is full-process restart-on-watch, not module-level HMR; config watch reloads are a separate in-process config concern, and future HMR work must document which modules can be safely hot-swapped. Use `fluo dev --raw-watch` or `FLUO_DEV_RAW_WATCH=1` when you need the runtime-native Node watcher for debugging. Generated Bun/Workers projects delegate watch/reload behavior to `bun --watch` or `wrangler dev` by default. Use `fluo dev --runner fluo` or `FLUO_DEV_RUNNER=fluo` when those projects should return to the fluo-owned restart runner, and use `FLUO_DEV_WATCH_IGNORE=path,pattern` to add extra ignored paths for that runner.

`fluo new` supports Node.js + Fastify, Express, and raw Node.js HTTP application starters on the same Node-oriented install/build flow:

```bash
fluo new my-app --shape application --transport http --runtime node --platform fastify
fluo new my-express-app --shape application --transport http --runtime node --platform express
fluo new my-node-app --shape application --transport http --runtime node --platform nodejs
```

The raw Node starter creates its adapter with `NodeHttpApplicationAdapter.create(options)`, then calls `FluoFactory.create(AppModule, { adapter })` and `app.listen()`. The host owns `app.close()` and explicit signal registration/cleanup. Follow the [Node adapter creation migration](../../../../docs/getting-started/migrate-node-adapter-create.md) when moving from run-helper middleware/logger/signal defaults. Existing projects are not rewritten.

The application matrix also includes runtime-native Bun and Cloudflare Workers starters with runtime-specific entrypoints, scripts, and dependency sets:

```bash
fluo new my-bun-app --shape application --transport http --runtime bun --platform bun
fluo new my-worker-app --shape application --transport http --runtime cloudflare-workers --platform cloudflare-workers
```

The Cloudflare Workers template calls
`CloudflareWorkerApplicationHost.create(AppModule)` and exports
`export default { fetch: worker.fetch }`. The host owns first-request bootstrap,
retry, generation replacement, and drain recovery. Each generation internally
creates its adapter, calls `FluoFactory.create(AppModule, { adapter })`, and awaits
no-socket `app.listen()`. Use the host's `{ fromEnv }` overload when the first
Worker environment must select bootstrap configuration.

Select the official HTTP-first React SSR + Vite application with the named starter flag:

```bash
fluo new my-react-app --starter react-vite-ssr
```

This starter fixes the schema to Node.js + Fastify HTTP. Run `pnpm dev`, open
`/products/sku-42?preview=true`, follow the link to `/search?q=catalog`, and edit
`src/page.tsx` or `src/page-search.tsx`; page UI no longer needs to carry Vite assets,
the document shell, or the server/client route snapshot wiring. Both explicit `@Router(...)` /
`@Path(...)` handlers in `src/app.ts` return `ReactNavigationPage.create(page, { module, props })`
with their HTTP-validated DTO data, so the existing HTTP
dispatcher remains authoritative.
Production shell delivery depends on the host/proxy forwarding chunks instead of
collecting the whole body; see the
[Fastify streaming recipe](../../../platform-fastify/docs/guides/native.md#streaming-responses).

The generated shared shell includes `useRouter().refresh()` for an explicit same-page
credentialed HTTP revalidation: it retains shell resources and history, resets page-local
state only after approval, and exposes pending/error/retry controls. It returns a typed
completion result rather than confirming browser paint. Existing generated applications
that relied on a document reload should use `window.location.reload()` explicitly;
see the [refresh migration](../../../../docs/getting-started/migrate-react-refresh.md).
This is separate from development-time Fast Refresh and does not add automatic
post-mutation revalidation.
The starter's product page slot displays the HTTP-approved product name. Its ordinary
`@Post('/:sku')` handler accepts a DTO-bound name and redirects with `303` to a fresh
document `GET`; this form also works without JavaScript. To inspect an external update
without replacing the shell, update the product through that HTTP endpoint and click
`Refresh current page`: the old value stays visible during the request and a new
approved name replaces it without a history entry.

The React `dev` script now delegates to the same `fluo dev` path as a direct CLI invocation.
The generated production asset controller reuses immutable build-file bytes within
each application instance and shares concurrent reads. Failed reads are discarded;
development assets are read again so edits remain visible.
The Node restart runner coalesces source events with a 50 ms trailing-edge debounce
by default. `FLUO_DEV_RELOAD_DEBOUNCE_MS` retains its explicit override; content
hashing still prevents unchanged saves from restarting the application.
The development gateway negotiates streaming gzip for eligible JavaScript and CSS
responses, retaining decoded content and backpressure. Already encoded, range,
HEAD and `no-transform` responses are not transformed. Compressed responses vary
by `Accept-Encoding` and use weak ETags.
After dependency installation, either starts without an application production build:
Vite transforms the SSR entry; a stable development gateway serves the public HTTP port
and WebSocket while each Fastify app generation listens on a private ephemeral port.
Client modules, refresh preamble and CSS remain on the same origin. Client-only React edits
use Fast Refresh and CSS edits use HMR without replacing the app child; direct HTTP
requests load the latest SSR page through the existing DTO-bound route. React preserves
state only for compatible component boundaries; incompatible exports or hook changes may
remount or reload. Syntax errors show in the Vite overlay and terminal and recover after
correction in the same session. Server-only edits close and drain the old app before
bootstrapping new handlers behind the gateway; the browser document and client resources
remain alive. Requests in the gap receive 503 and `Retry-After: 1`, and a failed
bootstrap stays unavailable until a corrective save. Shared server/client changes may
reload once after readiness to avoid mixed versions. Watched `.env` and Vite config
edits retain the child restart boundary; raw watch and other runtimes keep their own modes.
After a config-triggered process replacement, retry a fresh document request if an
in-flight client module load was interrupted; document retention applies to server-only edits.
`build` and `start` retain the separate production manifest and static asset path;
no dev preamble is included there. Existing generated apps must follow the
[React dev HMR migration](../../../../docs/getting-started/migrate-react-dev-hmr.md).
`@fluojs/config`'s watched env snapshot reload is separate from code restart.

For React, Node's native watch escape hatch watches only source, `.env`, and Vite
configs on macOS/Windows so emitted `dist` does not trigger another build. Linux
uses the fluo restart runner for React even with `--runner native`/`--raw-watch`,
because Node does not support `--watch-path` there. On macOS/Windows raw watch
still uses native process restarts, not Fast Refresh. Bun and Workers watch
selection and other starter modes are unchanged; Node React/Vite is the supported
Fast Refresh path.

Generated application wiring stays visible instead of becoming a framework abstraction:
`src/entry-server.tsx` owns the replaceable `ReactPageRenderer` and `ReactServerEntry` creation,
`src/react-app.tsx` shares one document, persistent shell, page slot and `ReactClientRouterProvider`
between server and client, `src/entry-client.tsx` resolves the validated initial built
destination and calls `hydrateRoot(...)`, and `src/main.ts` uses
`src/load-manifest.ts` to load the generated Vite manifest before `@fluojs/react/vite` parses it.
Missing build output, incompatible entry selectors, and hydration mismatches identify those exact
application files and the lifecycle command to rerun. Generated `Link` output remains a real anchor
and `router.push(...)` performs HTTP-approved soft navigation for build-mapped destinations;
unsupported pages and disabled JavaScript keep native document navigation. Additional pages
need a page module and HTTP handler/DTO, not edits to client entry, renderer, manifest, or router store.
The generated production hydration test observes negotiated GETs before opening the page:
hydration and acknowledged controls must not trigger an initial-data GET, and search requires
one HTTP approval. It also checks the actual built manifest and browser asset inventory so
the search destination is not eagerly loaded by the first product page. This is correctness
coverage, not a hydration-time or navigation-percentile performance receipt; see
[client delivery diagnostics](../../../../docs/guides/react-performance-benchmarks.md#client-delivery-diagnostics).
The generated shell opts into `ReactNavigationExperience`: pending and polite announcements
remain outside the keyed page slot, a destination render error offers a local reset, and
`@PageMetadata(...)` supplies request-selected title/meta/link descriptors to SSR and soft
navigation. The default focus/scroll policy can be replaced through `onApprovedNavigation`.
The local render reset does not issue another HTTP request; #3864 owns transport retry and
explicit document exit on its separate preserved-failure path. Existing generated consumers
must update their app-owned composition to opt in; installing a new package version does not
change the low-level provider's focus/scroll policy.
The [composition migration guide](../../../../docs/getting-started/migrate-react-starter-composition.md)
explains how existing generated apps opt in. The starter
intentionally excludes RSC, Server Functions, file routing, a client route table, SPA document
swapping, prefetch, and a data cache.

The client build keeps a manifest identity for `src/entry-server.tsx` but emits an empty
marker, not server-only code. Its real implementation builds under `dist/server`; the
browser bundle receives only page components in the `src/page*.tsx` importer map.

This two-page starter is not yet the complete CRUD/jukebox product path: the existing
[Vite example](../../../../integration-apps/react-vite-ssr/README.md) demonstrates advanced native-form
and prefetch policy while the starter provides the canonical page authoring composition.
The starter selects network/5xx, incompatible-build and recoverable mapped import-failure shell preservation and shows retry or ordinary-document
navigation in its persistent shell; the low-level provider remains document-first unless
an app passes `failurePolicy`. The [product contract](../../../../docs/contracts/react-fullstack-product.md)
tracks the remaining form freshness, auth, deployment and full-journey acceptance gates.
The production starter derives a v2 `buildId` from its complete loaded Vite manifest
and same-origin `/assets/` base, supplies it to `ReactModule.forRoot(...)` and
`ReactClientRouterProvider`, and serves hashed bootstrap, CSS, lazy modules and favicon.
It retains the approved shell on `incompatible-build` or mapped `import-failure`
and offers an explicit document update. A missing module key is not an import failure.
Deploy B assets before B server/manifest, retain A assets for a chosen old-tab window,
and see the [deployment recipe](../../../../docs/guides/react-production-deployment.md) and
[v1 migration](../../../../docs/getting-started/migrate-react-production-assets.md).
Application-owned production manifest loading and asset/CDN hosting remain explicit.

`fluo new` also exposes microservice starter paths. TCP is the default when you omit `--transport`, and the starter matrix includes runnable Redis Streams, NATS, Kafka, RabbitMQ, MQTT, and gRPC variants with transport-specific dependencies, env templates, and entrypoints:

```bash
fluo new my-microservice --shape microservice --transport tcp --runtime node --platform none
fluo new my-redis-streams-service --shape microservice --transport redis-streams --runtime node --platform none
fluo new my-nats-service --shape microservice --transport nats --runtime node --platform none
fluo new my-kafka-service --shape microservice --transport kafka --runtime node --platform none
fluo new my-rabbitmq-service --shape microservice --transport rabbitmq --runtime node --platform none
fluo new my-mqtt-service --shape microservice --transport mqtt --runtime node --platform none
fluo new my-grpc-service --shape microservice --transport grpc --runtime node --platform none
```

Supported `--shape microservice --transport` starter values are exactly `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, and `grpc`. Use `redis-streams` for the maintained Redis-backed starter, or add `@fluojs/redis` manually after scaffolding when you need broader Redis integration patterns.

The NATS/Kafka/RabbitMQ starter contracts stay explicit about external brokers and caller-owned client libraries. Generated projects wire `nats` + `JSONCodec()`, `kafkajs` producer/consumer collaborators, and `amqplib` publisher/consumer collaborators directly in `src/app.ts` so the starter contract is runnable without pretending the base fluo packages hide those dependencies. Those broker clients are created lazily by the generated transport wrapper when the Fluo lifecycle starts listening, sends, or emits; importing `src/app.ts` for `fluo inspect`, tests, or static tooling does not connect to a broker or open external resources before the application lifecycle owns teardown. During shutdown, each wrapper still attempts to close its owned clients when delegated transport shutdown fails. Kafka partial connection failures disconnect acquired clients, and RabbitMQ channel creation failures close the acquired connection before the startup error is rethrown.

The starter matrix also includes a mixed single-package starter: one Fastify HTTP app with an attached TCP microservice in the same generated project.

```bash
fluo new my-mixed-app --shape mixed --transport tcp --runtime node --platform fastify
```

When `fluo new` runs in an interactive TTY, the wizard uses the same flags/config model. It first offers the standard backend and React SSR + Vite named starters. The standard branch then asks for the shape-first path (`application` -> runtime + HTTP platform, `microservice` -> transport); the React branch uses its fixed Node.js + Fastify HTTP contract. Both continue with the maintained tooling preset, package-manager choice, dependency installation, and git initialization. Non-interactive flags and programmatic `runNewCommand(...)` calls use the same resolved defaults.

By default, `fluo new my-app` writes to `./my-app`. Use `--target-directory <path>` when the project name and destination path should differ, or when automation should write to an explicit directory:

```bash
fluo new my-app --target-directory ./apps/api
```

Scaffolding refuses to overwrite conflicting files in a non-empty target by default. Add `--force` only when you intentionally want generated files with different contents to be overwritten:

```bash
fluo new my-app --target-directory ./apps/api --force
```

Use `--dry-run` when you want to preview the fully resolved starter without side effects:

```bash
fluo new my-app --shape application --runtime node --platform fastify --dry-run
fluo new my-react-app --starter react-vite-ssr --dry-run
fluo new my-service --shape microservice --transport tcp --dry-run
fluo new my-mixed-app --shape mixed --dry-run
```

Plan preview mode resolves the same named starter, project name, shape, runtime, platform, transport, tooling preset, package manager, install choice, and git choice as a real scaffold. It prints the selected starter and recipe, their dependency sets, and the exact versions, configuration paths, and scripts selected for linting and formatting. It exits without creating files, installing dependencies, or initializing a git repository.

For a docs-level table that separates the shipped starter matrix (standard Node.js Fastify/Express/raw Node.js HTTP, React SSR + Vite on Node.js + Fastify, Bun, Cloudflare Workers, TCP/Redis Streams/NATS/Kafka/RabbitMQ/MQTT/gRPC microservices, plus mixed) from the remaining broader adapter ecosystem, see the [fluo new support matrix](../../../../docs/reference/fluo-new-support-matrix.md). Package-level integrations such as `@fluojs/redis` remain part of the broader ecosystem, but they are not extra `fluo new --transport` starter flags.

## Starter testing scripts

Install dev dependencies with the project's package manager. Every new starter generates `test` as `fluo test` and `test:watch` as `fluo test --watch`. Where present, `test:cov` runs `fluo test --coverage`. The dedicated `test:e2e` and React `test:browser` scripts still invoke Vitest and Playwright directly, respectively. Existing projects are not rewritten.

```bash
pnpm test
pnpm exec fluo test src/greeting -t GreetingService
pnpm exec fluo test --watch
pnpm exec fluo test --coverage
```

`fluo test` runs Vitest at the project root, using its existing config, metadata preload, and TypeScript decorator transform. It runs once unless Vitest is asked to watch, forwards arguments without a shell, and preserves Vitest's output and exit status. Ctrl+C or `SIGTERM` is forwarded to Vitest, and the CLI waits for it to exit. Fluo does not install Vitest, fall back to a global runner, or check for CLI updates. Vitest still owns its own optional dependency prompts.

### Project-local tools

From a subdirectory, `fluo test`, `fluo dev`, `fluo build` and `fluo start` use the nearest `package.json`. An invalid manifest stops the command. Paths such as test filters are relative to that project root. The installer does not select the runtime: installing a Node app with Bun still gives a Node build.

Declare `vitest` for `fluo test`, and both `vite` and `typescript` (provides `tsc`) for Node `fluo build`, in `dependencies`, `devDependencies` or `optionalDependencies` of the app itself. The CLI runs the package's `bin` entry with Node, not a package script or a name on `PATH`. An app-local installation takes precedence. Under Yarn PnP, run with the project's PnP loader active so the app's direct dependency mapping is available. React development resolves the Vite module from the same package boundary; a directly installed local Vite module still works in older React apps without a declaration.

For a shared installation, the first enclosing workspace must include the app. An intervening `package.json` without a workspace declaration does not stop the search. To use a hoisted registry package, the CLI requires an installation record linking the app to that copy. A compatible version or a declaration in `package.json` alone is not enough, even for `*`. If the record is missing, the CLI reports the tool as not installed. Run the workspace installer again to restore the record.

For a shared pnpm tool, the installed package instance must match the app's full peer dependency context. For example, two copies of the same Vitest version using different Vite versions are not interchangeable.

For pnpm `catalog:` and named catalogs such as `catalog:mytools`, the CLI checks the current workspace catalog, the app's dependency and catalog entries in `node_modules/.pnpm/lock.yaml`, and the installed package version. This applies to both local and hoisted packages. For `file:` dependencies, the link target or the installer's record of the source must match the declared path, even for a local copy. A stale registry package cannot stand in for a file dependency. If the source cannot be verified, the CLI reports a missing installation rather than running another copy.

If a declaration is missing, add it to the app, not just the workspace root. If the package or entry is missing, or the installed version does not satisfy the app's semver range, reinstall the app's dependencies. Fluo does not impose new starter versions on existing apps. The installer resolves tags, file references and catalogs. Help and lifecycle previews do not require these tools. `--no-lint` and `--no-format` disable their respective tools at creation; an older project without those scripts is not opted in by upgrading the CLI. Neither test nor build checks for `oxlint` or `oxfmt`.

The command boundary is exercised in `src/commands/project-tools.test.ts` and `src/commands/test-command.test.ts`.
