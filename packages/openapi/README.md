# @fluojs/openapi

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Descriptor-driven OpenAPI 3.1.0 document generation for fluo, with standard decorators for explicit documentation metadata and optional Swagger UI support.

<a id="when-to-use"></a>

## Overview

- When you want to provide interactive documentation for your REST API using **Swagger UI**.
- When you need a machine-readable **OpenAPI 3.1.0** specification for client generation or testing.
- When you want to keep your API documentation in sync with your code using standard decorators.
- When you need to derive request models from DTO binding/validation metadata and declare response models explicitly.
- When one application needs separate JSON and UI routes for multiple API versions or audiences.

## Installation

```bash
pnpm add @fluojs/openapi
```

`@fluojs/openapi` supports Node.js `^24.11.0 || ^26.0.0` but omits `engines.node`: document generation and HTTP registration use shared metadata/runtime contracts rather than a Node-only host. The selected HTTP adapter still owns deployment compatibility. This metadata change does not certify every adapter on Workers or broaden the supported Node versions.

## Quick Start

This HTTP example declares the controller, module, and listener together. Also install the directly imported `@fluojs/core`, `@fluojs/http`, `@fluojs/runtime`, and `@fluojs/platform-nodejs` as application dependencies and apply the decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

Register the `OpenApiModule` and pass `sources`, prebuilt `descriptors`, or both so the document builder knows which HTTP handlers to include. When both inputs are provided, they are merged.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { Controller, Get } from '@fluojs/http';
import { Module } from '@fluojs/core';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
import { OpenApiDocumentBuilder, OpenApiModule, ApiOperation, ApiResponse, ApiTag } from '@fluojs/openapi';

@ApiTag('Users')
@Controller('/users')
class UsersController {
  @ApiOperation({ summary: 'List all users' })
  @ApiResponse({ status: 200, description: 'Success' })
  @Get('/')
  list() {
    return [];
  }
}

@Module({
  imports: [
    OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'My API',
      version: '1.0.0',
      ui: true, // Enable Swagger UI at /docs
    })
  ],
  controllers: [UsersController]
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();
// OpenAPI JSON: http://localhost:3000/openapi.json
// Swagger UI: http://localhost:3000/docs
```

If you need to bypass controller discovery, create handler descriptors with `createHandlerMapping(...)` from `@fluojs/http` and pass them through `descriptors`. `OpenApiModule` does not infer handlers from `@Module({ controllers: [...] })` on its own.

When a prebuilt descriptor and a discovered source resolve to the same OpenAPI path and HTTP method, the later descriptor wins. Because `OpenApiModule` composes discovered `sources` first and explicit `descriptors` second, explicit descriptors take precedence without emitting duplicate operations or silently leaving stale source metadata in the generated document.

## Core APIs

`OpenApiModule` · `ApiOperation` · `ApiResponse` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Document generation and HTTP registration rely on shared metadata. No package-wide Node engine gate is imposed.

## Migrating to 3.0

- Replace `buildOpenApiDocument(options)` with `OpenApiDocumentBuilder.build(options)` and replace `BuildOpenApiDocumentOptions` with `OpenApiDocumentBuilderOptions`.
- Remove `OpenApiHandlerRegistry`; pass `sources` and `descriptors` directly to the builder or `OpenApiModule`.
- Use object-only `@ApiResponse({ status, ...options })`.
- Replace `@ApiBody({ schema })` with `@ApiBody({ content: { 'application/json': { schema } } })`.
- Replace `nullable` with a null type union or `anyOf`, and replace boolean exclusive bounds with finite numeric values.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="core-capabilities"></a><a id="empty-decorator-options"></a><a id="automated-specification-generation"></a><a id="openapi-31-path-item-validation"></a><a id="migrating-to-20"></a>[Specification generation and validation](./docs/guides/generation.md)
- <a id="response-media-types"></a><a id="default-success-responses"></a><a id="response-documentation-boundary"></a>[Response Media Types](./docs/guides/responses.md)
- <a id="integrated-dto-schemas"></a><a id="openapi-31-exclusive-bounds"></a><a id="openapi-31-nullable-schemas"></a>[Integrated DTO Schemas](./docs/guides/schemas.md)
- <a id="versioning-support"></a><a id="security-documentation"></a>[Versioning Support](./docs/guides/versioning.md)
- <a id="deterministic-swagger-ui-assets"></a><a id="configurable-document-routes"></a>[Deterministic Swagger UI Assets](./docs/guides/swagger-ui.md)
- <a id="module-option-determinism"></a><a id="async-registration-and-options"></a>[Module Option Determinism](./docs/guides/registration.md)
- <a id="nestjs-migration-contract-differences"></a>[NestJS Migration Contract Differences](./docs/guides/nestjs-migration.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/core`: Shared metadata utilities.
- `@fluojs/http`: Controller and routing integration.
- `@fluojs/validation`: Schema and model generation from DTOs.

<a id="example-sources"></a>

## Examples

- `packages/openapi/src/openapi-module.test.ts`: Integration tests and usage examples.
- `packages/openapi/src/openapi-module-routes.test.ts`: Default, custom, multi-document, and route-collision examples.
- `packages/openapi/src/schema-builder.test.ts`: Document builder and schema generation examples.
