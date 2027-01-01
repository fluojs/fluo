# @fluojs/runtime

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

The assembly layer that compiles a module graph and wires DI and HTTP into a runnable application shell.

Request-transaction abort forwarding and active-work helpers are now owned by
[`@fluojs/persistence`](../persistence/README.md) and directly re-exported from this
root. Existing imports, listener cleanup, reason identity and settlement behavior
remain compatible. This adds no eager Node or ORM dependency and leaves runtime
shutdown orchestration here; see the [optional import migration](../../docs/getting-started/migrate-persistence-contracts.md).

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages.

<a id="when-to-use"></a>

## Overview

Use this package when you need to:
- **Bootstrap a fluo application**: Convert your modules into a running HTTP server or microservice.
- **Orchestrate DI and Lifecycle**: Manage module-graph compilation, provider wiring, and application hooks (`onModuleInit`, `onApplicationBootstrap`).
- **Create Standalone Contexts**: Run CLI tasks, scripts, or workers that need DI but not an HTTP server.
- **Diagnostic Inspection**: Produce machine-readable platform snapshots, compiled route catalogs, and diagnostic issues for CLI export while leaving graph viewing and Mermaid presentation to Studio.

## Installation

On Node.js, the [supported range](../../docs/reference/node-support.md) is `^24.11.0 || ^26.0.0`. There is no package-wide `engines.node` installation gate.

[`@fluojs/diagnostics`](../diagnostics/README.md) owns shared state, health/readiness, ownership, snapshot, issue, graph/trace/live/timing declarations. Existing runtime root Platform*/BootstrapTiming*/RuntimeDiagnostics* and `@fluojs/runtime/devtools` producer type imports remain available. Producer routes still require graphNodeId/kind/params, unlike optional wire routes. PlatformShell orchestration, actual resources and lifecycle remain runtime-owned. See the [optional import migration](../../docs/getting-started/migrate-diagnostics.md).

```bash
npm install @fluojs/runtime
```

The published package intentionally declares no package-wide `engines.node`: its root, `./web`, and runtime-neutral internal seams contain no eager Node builtin imports and are shared by Node, Bun, Deno, Cloudflare Workers, and other Web-standard hosts. Node listener, filesystem, logger, compression, and process-signal responsibilities live in `@fluojs/platform-nodejs`, which declares the verified Node engine range. Deno-specific integrations are deprecated migration paths, not new host choices. Follow the [Deno migration guide](../../docs/getting-started/migrate-from-deno.md).

## Quick Start

The minimal HTTP example declares the controller, module, and listener together. Also install the directly imported `@fluojs/core`, `@fluojs/http`, and `@fluojs/platform-nodejs` and apply the standard decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

### Minimal HTTP Application

The `FluoFactory` is the primary entrypoint for creating applications.

```typescript
import { Module } from '@fluojs/core';
import { Controller, Get } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';
import { NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';

@Controller('/')
class AppController {
  @Get()
  index() {
    return { hello: 'world' };
  }
}

@Module({
  controllers: [AppController],
})
class AppModule { }

// Create and start the application
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
});

await app.listen();
```

The `@Get()` above uses the empty relative path, so the controller serves GET `/`.
With `@Controller('cats')` it would serve `/cats`, not bypass the prefix. An empty
`@Module()` can also bootstrap and close without inventing providers.

## Core APIs

`FluoFactory.create` · `Application.listen` · `Application.close` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Startup runs `onModuleInit()` before `onApplicationBootstrap()`. Shutdown runs `onModuleDestroy()` before `onApplicationShutdown(signal?)`, in reverse instance order.

## Compatible framework service copies

`compileModuleGraph()` accepts a caller-owned `ModuleGraphCompileCache` from a compatible same-realm runtime copy only after validating its complete versioned owner capability. Cache snapshots remain cloned, LRU and size remain owned by that cache, and disposal is observed through its original methods.

Module exports remain authoritative when a designated service class comes from a compatible package copy; this behavior does not make unexported providers visible.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="canonical-http-factory"></a>[Canonical HTTP Factory](./docs/guides/http-factory.md)
- <a id="health-endpoint-middleware"></a>[Health endpoint middleware](./docs/guides/health.md)
- <a id="streaming-multipart-consumption"></a><a id="optional-early-hints-capability"></a><a id="conditional-request-bootstrap"></a><a id="access-log-observers"></a><a id="framework-managed-and-handler-owned-responses"></a>[Streaming multipart consumption · Optional Early Hints capability](./docs/guides/http-features.md)
- <a id="http-binder-composition"></a>[HTTP binder composition](./docs/guides/binders.md)
- <a id="application-context-no-http"></a>[Application Context (No HTTP)](./docs/guides/context.md)
- <a id="migrating-platformshell-lifecycle-overlap"></a><a id="migrating-nestjs-lifecycle-hooks"></a>[Migrating PlatformShell Lifecycle Overlap](./docs/guides/lifecycle-migration.md)
- <a id="studio-devtools-bridge"></a>[Studio Devtools Bridge](./docs/guides/studio.md)
- <a id="global-exception-filters"></a><a id="content-negotiation"></a><a id="optional-html-error-representations"></a>[Global Exception Filters](./docs/guides/errors.md)
- <a id="module-composition"></a>[Module Composition](./docs/guides/modules.md)
- <a id="node-static-asset-source"></a><a id="runtime-specific-entry-points"></a><a id="node-specific-package-fluojsplatform-nodejs"></a><a id="node-compression-failure-migration"></a><a id="runtime-cleanup-callbacks"></a>[Node Static Asset Source · Runtime-Specific Entry Points](./docs/reference/entry-points.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="bounded-body-parsing"></a>[Bounded Body Parsing](./docs/reference/body-parser.md)
- <a id="behavioral-contracts"></a>[Behavioral Contracts](./docs/concepts/lifecycle.md)

## Related Packages

- [@fluojs/core](../core): Core decorators and metadata system.
- [@fluojs/di](../di): Dependency injection container implementation.
- [@fluojs/http](../http): HTTP routing, controllers, and dispatcher.
- [@fluojs/serialization](../serialization): Decorator-aware shaping for framework-managed, uncommitted HTTP handler results.
- [@fluojs/platform-nodejs](../platform-nodejs): Official Node.js HTTP adapter.
- [@fluojs/studio](../studio): Viewer, filtering, and rendering helpers for runtime-produced snapshots and diagnostic issues.

<a id="example-sources"></a>

## Examples

- [integration-apps/minimal](../../integration-apps/minimal): Smallest possible bootstrap.
- [integration-apps/realworld-api](../../integration-apps/realworld-api): Full application with complex module wiring.
- [packages/runtime/src/bootstrap.test.ts](./src/bootstrap.test.ts): Behavioral tests for bootstrap phases.
