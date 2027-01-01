# Setup Command Reference

<p><strong><kbd>English</kbd></strong> <a href="./quick-start.ko.md"><kbd>한국어</kbd></a></p>

## Prerequisites

This is the CLI setup command reference. For a guided first application, use the [FluoBlog tutorial](https://github.com/fluojs/fluo-docs/blob/main/apps/docs/content/docs/tutorial/create-app.mdx).

- Node.js `^24.11.0 || ^26.0.0` on the host. Select `26.10.0` for development; `engines.node` does not select a runtime.
- `pnpm` available on the host system.
- Shell session with permission to install a global package or run `pnpm dlx`.
- Default generated application path: Node.js runtime, HTTP transport, Fastify platform.

This is the `generated-app` path: commands run in a separate generated project with registry dependencies. Repository examples use workspace dependencies and their own scripts; do not apply the FluoBlog checkpoint commands or copy a checkpoint's whole `app.ts` into this starter.

## Installation

The fluo CLI is your central tool for project scaffolding and component generation.

Global install:

```bash
pnpm add -g @fluojs/cli
```

Expected output pattern:

```text
Packages: +1
dependencies:
+ @fluojs/cli <version>
Done in <time>
```

No-install execution path:

```bash
pnpm dlx @fluojs/cli new my-fluo-app
```

## Project Creation

Default application starter:

```bash
fluo new my-fluo-app --package-manager pnpm
cd my-fluo-app
```

Completion output pattern:

```text
Done.
Next steps:
  cd ./my-fluo-app
  pnpm dev  # runs fluo dev
```

The `Done.` and `Next steps` block is common to every successful scaffold. In non-interactive output, installing dependencies prints `Installing dependencies with pnpm...` and the package-manager output before this block, while `--no-install` prints `Skipping dependency installation.`. In an interactive terminal, the wizard reports the same state through its status UI (`Dependencies installed` or `Dependency installation skipped`) instead of those non-interactive stdout lines, then prints the common completion block. This literal example pins pnpm; if you omit `--package-manager pnpm`, the selected manager determines the next-step command and lockfile.

Representative explicit starters:

```bash
fluo new my-app --shape application --transport http --runtime node --platform fastify
fluo new my-express-app --shape application --transport http --runtime node --platform express
fluo new my-node-app --shape application --transport http --runtime node --platform nodejs
fluo new my-bun-app --shape application --transport http --runtime bun --platform bun
fluo new my-worker-app --shape application --transport http --runtime cloudflare-workers --platform cloudflare-workers
fluo new my-microservice --shape microservice --transport tcp --runtime node --platform none
fluo new my-redis-streams-service --shape microservice --transport redis-streams --runtime node --platform none
fluo new my-nats-service --shape microservice --transport nats --runtime node --platform none
fluo new my-kafka-service --shape microservice --transport kafka --runtime node --platform none
fluo new my-rabbitmq-service --shape microservice --transport rabbitmq --runtime node --platform none
fluo new my-mqtt-service --shape microservice --transport mqtt --runtime node --platform none
fluo new my-grpc-service --shape microservice --transport grpc --runtime node --platform none
fluo new my-mixed-app --shape mixed --transport tcp --runtime node --platform fastify
```

Generated artifacts for the default application starter:

```text
my-fluo-app/
├── .env
├── .gitignore
├── README.md
├── babel.config.cjs
├── package.json
├── pnpm-lock.yaml # present after pnpm dependency installation
├── tsconfig.json
├── tsconfig.build.json
├── vite.config.ts
├── vitest.config.ts
├── test/
│   └── app.e2e.test.ts
└── src/
    ├── app.ts
    ├── app.test.ts
    ├── main.ts
    └── greeting/
        ├── greeting.controller.ts
        ├── greeting.controller.test.ts
        ├── greeting.module.ts
        ├── greeting.repo.ts
        ├── greeting.repo.test.ts
        ├── greeting.response.dto.ts
        ├── greeting.service.ts
        ├── greeting.service.test.ts
        └── greeting.slice.test.ts
```

The tree above describes the default Node.js + Fastify application starter after the pinned pnpm dependency installation completes. That install creates `pnpm-lock.yaml`; `fluo new ... --no-install` omits it until you run `pnpm install` in the generated project. If another package manager is selected, its installation writes that manager's lockfile instead of `pnpm-lock.yaml`. The `vite.config.ts` artifact imports `fluoDecoratorsPlugin()` from `@fluojs/vite` for application-file decorator transforms, while `vitest.config.ts` uses `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })` from the same package for test/spec modules and their application imports. Every transformed module with decorators preloads `@fluojs/core/metadata-preload` before its declarations evaluate. Other shipped starter recipes deliberately differ: Deno omits the Node/Vite/Babel/Vitest config files and keeps a Deno-native `src/app.test.ts`; Cloudflare Workers uses `src/worker.ts` plus `wrangler.jsonc`; gRPC microservices add `proto/math.proto`; and microservice or mixed starters emit `src/math/*` transport handlers instead of the HTTP-only greeting tree alone.

Authoritative starter matrix: [fluo new support matrix](../reference/fluo-new-support-matrix.md).

The default `src/main.ts` creates `FastifyHttpApplicationAdapter` through its static `create(...)`, passes it to `FluoFactory.create(AppModule, ...)` with an explicit Node logger and shutdown callback, then awaits `app.listen()`. Keep `ConfigModule.forRoot({ envFilePaths: ['.env'], processEnv: process.env })`, `GreetingModule`, and `HealthModule.forRoot()` in `src/app.ts`, including their starter tests. Add features to these imports instead of replacing the root module.

The [bootstrap recipe](./bootstrap-paths.md) owns Factory defaults, cleanup, signals, metadata preparation, and config validation timing. The generated entrypoint parses `PORT` with `Number.parseInt(..., 10)` and falls back to `3000` only for a non-finite result. Preserve the generated standard-decorator application/test transforms. If a custom host needs `ensureMetadataSymbol()`, prepare it before decorated modules evaluate, not after static imports have already evaluated.

In an interactive terminal, the `fluo new` wizard resolves the same maintained starter matrix before writing files.

### Choosing a destination

By default, `fluo new my-fluo-app` writes into `./my-fluo-app`. Use `--target-directory` when the project name and filesystem destination should differ, or when automation needs an explicit output path:

```bash
fluo new my-fluo-app --target-directory ./apps/api
```

The target directory must be empty or absent by default. Add `--force` only when you intentionally want the scaffold to overwrite conflicting generated files in an existing target:

```bash
fluo new my-fluo-app --target-directory ./apps/api --force
```

### Previewing a starter plan

Use `--dry-run` when you need to inspect the resolved starter without touching the filesystem:

```bash
fluo new my-fluo-app --dry-run
fluo new my-service --shape microservice --transport tcp --dry-run
fluo new my-mixed-app --shape mixed --dry-run
```

Plan preview mode resolves the same project name, target directory, shape, runtime, platform, transport, tooling preset, package manager, dependency installation choice, and git initialization choice as a real scaffold. It prints the selected starter recipe and runtime/dev dependency sets, then exits with no side effects. It does not create files, install dependencies, or initialize git.

## Development Server

The default Fastify starter uses plain HTTP for local development. For listener-owned TLS, configure the adapter's [https option](../guides/fastify-tls.md).

Generated project start command from the project root:

```bash
pnpm dev
```

The default Node.js + Fastify starter generates lifecycle scripts that run `fluo dev`, `fluo build`, and `fluo start`. Those CLI lifecycle runners select the starter's runtime commands and default `NODE_ENV` to `development` for dev and `production` for build/start unless the caller already set it. Bun and Cloudflare Workers starters still use the `fluo dev` abstraction, but default to each runtime's native watch loop to reduce Node-supervised dev processes; `fluo dev --runner fluo` restores the fluo-owned restart-on-watch boundary when you need its debounce/hash reporter contract. Their generated production/deployment scripts use runtime-native commands: Bun builds with `bun build` and starts with `bun dist/main.js`, and Workers exposes Wrangler `preview`/`deploy` scripts instead of a `start` script.

Expected output pattern:

```text
Server listening on http://localhost:3000
```

Default verification endpoints:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/greeting
```

Expected output:

```text
{"status":"ok"}
{"message":"Hello from fluo","framework":"fluo","project":"my-fluo-app"}
```

## Invariants

- `tsconfig.json` keeps `experimentalDecorators` disabled.
- `tsconfig.json` keeps `emitDecoratorMetadata` disabled.
- The default generated Node.js application listens on port `3000` during `pnpm dev`, which delegates to `fluo dev`; its generated build/start scripts likewise delegate to `fluo build` and `fluo start`.
- Generated Bun and Cloudflare Workers applications keep the `fluo dev` command abstraction, default to runtime-owned watch/reload behavior, and expose `fluo dev --runner fluo` for the fluo-owned restart-on-watch contract.
- Generated Bun application production scripts are runtime-native after build, and generated Cloudflare Workers applications use Wrangler `preview`/`deploy` scripts instead of `start`. Deno generation is removed; explicit Deno requests fail with migration guidance (see the [Deno migration guide](./migrate-from-deno.md)).
- The default generated application exposes runtime `/health` plus starter-owned `/greeting`.
- `fluo new` starter variants map to the maintained starter matrix documented in the [CLI starter guide](../../packages/cli/docs/guides/scaffolding.md) and the support matrix.
- `fluo new --dry-run` is a read-only preview path. It resolves the starter plan and dependency sets without writing project files, running dependency installation, initializing git, or checking for CLI updates.
