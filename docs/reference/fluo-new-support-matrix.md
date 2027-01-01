# fluo new support matrix

<p><strong><kbd>English</kbd></strong> <a href="./fluo-new-support-matrix.ko.md"><kbd>한국어</kbd></a></p>

> **Deno: Removed.** `@fluojs/platform-deno`, `@fluojs/websockets/deno`, and the CLI Deno targets are removed from the active workspace ([#3938](https://github.com/fluojs/fluo/issues/3938)). Every published `@fluojs/platform-deno` version (all 18, final `2.0.2`) is deprecated on npm (observed 2026-11-03). Deno material below is archived history, not maintained API; follow the [Deno migration guide](../getting-started/migrate-from-deno.md).

## current starter coverage vs broader ecosystem support

| surface | status today | what is wired into `fluo new` | where to go next |
| --- | --- | --- | --- |
| **Application starter** | **Scaffolded** | Node.js + HTTP via `--shape application --transport http --runtime node --platform fastify|express|nodejs`, Bun via `--runtime bun --platform bun`, and Cloudflare Workers via `--runtime cloudflare-workers --platform cloudflare-workers` | Fastify remains the default starter baseline when you omit `--platform`; Express, raw Node.js, Bun, and Cloudflare Workers remain recommended application choices. Explicit `--runtime deno`/`--platform deno` requests are removed and fail with migration guidance instead of silently selecting another runtime (CLI 5 per the removal changeset; Changesets is authoritative). |
| **React SSR + Vite starter** | **Scaffolded** | Node.js + Fastify HTTP via `--starter react-vite-ssr`; generates explicit client/server entries, split Vite configs, manifest-fed hydration, an HTTP-owned page router, and focused SSR/hydration/browser tests | Use this named starter for the proven HTTP-first React path. It keeps manifest loading at `src/main.ts`, decorator-bearing declarations in `src/app.ts`, JSX rendering in `.tsx` modules, emits real anchors and full-document navigation, and excludes RSC, Server Functions, file routing, client route tables, prefetch, and data caches. |
| **Microservice starter** | **Scaffolded** | Node.js + no HTTP platform + TCP via `--shape microservice --transport tcp --runtime node --platform none`, Redis Streams via `--transport redis-streams`, NATS via `--transport nats`, Kafka via `--transport kafka`, RabbitMQ via `--transport rabbitmq`, MQTT via `--transport mqtt`, and gRPC via `--transport grpc` | TCP remains the simplest default starter baseline when you omit `--transport`; Redis Streams, NATS, Kafka, RabbitMQ, MQTT, and gRPC ship as runnable starters with transport-specific dependency/env/proto wiring. Broader messaging packages such as `@fluojs/redis` remain ecosystem choices after scaffolding rather than extra `fluo new --transport` starter values. |
| **Mixed starter** | **Scaffolded** | Node.js + Fastify HTTP app + attached TCP microservice via `--shape mixed --transport tcp --runtime node --platform fastify` | This is the only published mixed starter variant. |
| **Broader adapter/runtime ecosystem** | **Partially scaffolded, partially docs-only** | `@fluojs/platform-fastify`, `@fluojs/platform-express`, `@fluojs/platform-nodejs`, `@fluojs/platform-bun`, and `@fluojs/platform-cloudflare-workers` retain application starter paths; `@fluojs/platform-deno` is archived (removed; all published versions deprecated). Other runtime/package combinations remain broader ecosystem docs rather than starter presets. | Use the runtime/package docs below to adopt the remaining docs-only adapters after scaffolding or in hand-authored setups. |

## generated toolchain

All non-Deno starters declare Vite `^8.2.2`, Vitest `^4.1.11`, and `@vitest/coverage-v8` `^4.1.11`. Generated ESM Vite configs use `build.rolldownOptions`. Standard starters retain `fluoDecoratorsPlugin()` in `vite.config.ts`; React SSR keeps it in `vite.server.config.ts`, with decorator-bearing declarations in `.ts` files and JSX in `.tsx` files. `vitest.config.ts` retains the separate `@fluojs/testing/vitest` transform. Direct Oxc/esbuild decorator processing is unsupported.

The representative sandbox matrix installs, builds, typechecks, and tests React SSR, Node HTTP, TCP microservice, and mixed projects. Before any application build, their installed `fluo dev` entries answer real HTTP and/or TCP requests and shut down child processes and watchers. React additionally transforms the SSR entry through Vite and serves client modules/styles on the development server without production `dist` or its manifest; it checks browser hydration and server/client edits. The generated `dev` script delegates to that same entry point. HTTP-capable scenarios also run an aliased decorated DTO field through generated Vitest and build the same fixture with the generated Vite config, then execute the bundle to assert metadata and request binding. React additionally runs production browser hydration checks. The CLI, Node projects and local Workers tools use Node.js `^24.11.0 || ^26.0.0` (development: `26.10.0`). Bun keeps its own engine and Workers deploy to isolates. Existing projects are not rewritten. See the [toolchain contract matrix](./toolchain-contract-matrix.md) for transform ownership.

## interpretation rules

| rule | meaning |
| --- | --- |
| **Starter docs** | Read `fluo new` coverage as the shipped starter contract only. |
| **Reference docs** | Read runtime and package references as the broader ecosystem map outside the shipped starter presets. |
| **Application commands** | Treat explicit `fluo new --shape application --transport http --runtime ... --platform ...` commands for Fastify, Express, raw Node.js, Bun, and Cloudflare Workers as the runnable starter contract. |
| **Named starter command** | Treat `fluo new my-app --starter react-vite-ssr` as the runnable Node.js + Fastify React SSR contract; omitting `--starter` or using `--starter standard` preserves the existing backend matrix. |
| **Microservice commands** | Treat documented `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, and `grpc` variants as the runnable starter contract. Other adapter or package mentions still describe the broader ecosystem. |
| **Plan preview** | Treat `fluo new ... --dry-run` as a non-writing preview of the same resolved starter contract. It prints the selected named starter and recipe, package manager, install/git choices, and dependency sets without creating files, installing dependencies, initializing git, or checking for CLI updates. |

## explicit supported starter values

- `--shape application --transport http` supports the shipped starter platforms `fastify`, `express`, `nodejs`, `bun`, and `cloudflare-workers` through the documented runtime/platform combinations above; `deno` is rejected with migration guidance.
- `--starter` supports exactly `standard` and `react-vite-ssr`. The React variant is fixed to `application/node/http/fastify/standard/single-package`; incompatible shape/runtime/platform/transport selections fail instead of silently widening the starter.
- `--shape microservice --transport` supports exactly `tcp`, `redis-streams`, `nats`, `kafka`, `rabbitmq`, `mqtt`, and `grpc`.
- Supported `fluo new --transport` starter values exclude `redis`; use `redis-streams` for the maintained Redis-backed starter, or add `@fluojs/redis` after scaffolding when you need broader Redis integration choices.
- `--shape mixed` supports the single published starter combination `--transport tcp --runtime node --platform fastify`.
- `--topology` is currently a single-package starter contract for application, microservice, and mixed shapes. Multi-package monorepo generation is not part of `fluo new` today.
- `--tooling` currently resolves to the maintained `standard` preset. Other build/test presets are broader roadmap items, not accepted starter contracts.
- Runtime/platform pairs are exact. For example, Node.js application starters use `--runtime node --platform fastify|express|nodejs`; Bun and Cloudflare Workers application starters use their matching runtime/platform pairs and are not mix-and-match aliases for Node platforms.

## NestJS migration reading

When migrating from NestJS, treat this matrix as the boundary between what the CLI can scaffold and what you must wire manually. `fluo new` can create the starter recipes listed above, but it does not scaffold every NestJS platform, hybrid topology, monorepo layout, or schematic family. After scaffolding, adopt broader packages from the package docs and wire modules explicitly in application code.

## authoritative sources

- `packages/cli/src/new/starter-profiles.ts` and `packages/cli/src/new/resolver.ts` are the sources of truth for named starters and the currently scaffolded `fluo new` matrix.
- [Package Surface](./package-surface.md#canonical-runtime-package-matrix) is the source of truth for the broader runtime/package ecosystem.
- [Bootstrap Paths](../getting-started/bootstrap-paths.md), [Package Chooser](./package-chooser.md), and [Migrate from NestJS](../getting-started/migrate-from-nestjs.md) should link here whenever they need to distinguish the shipped starter matrix from the broader package ecosystem.
