# OpenAPI 3 Migration Guide

<p><strong><kbd>English</kbd></strong> <a href="./openapi-migration.ko.md"><kbd>한국어</kbd></a></p>

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

### Default Error Contract

Unless already declared, the generator adds 400, 401, 403, 404 and 500 responses using `ErrorResponse`. Select `defaultErrorResponsesPolicy: 'omit'` if your client must omit the generated defaults. Explicit response declarations remain:

```ts
import { Module } from '@fluojs/core';
import { Controller, Get } from '@fluojs/http';
import { ApiResponse, OpenApiModule } from '@fluojs/openapi';

@Controller('/status')
class StatusController {
  @Get('/')
  @ApiResponse({ status: 200, description: 'Available' })
  read() { return { available: true }; }
}

@Module({
  controllers: [StatusController],
  imports: [OpenApiModule.forRoot({ title: 'Status', version: '1' })],
})
export class AppModule {}
```

Migrate application registration only through `OpenApiModule.forRoot(...)` or `OpenApiModule.forRootAsync(...)`. Use `OpenApiDocumentBuilder.build({ title, version, sources?, descriptors?, operationPathPrefix? })` for offline documents. Do not use `buildOpenApiDocument`, `BuildOpenApiDocumentOptions`, or `OpenApiHandlerRegistry`.

Use `@ApiResponse({ status, ... })`, and put explicit body schemas under `@ApiBody({ content: { 'application/json': { schema } } })`. OpenAPI 3.1 accepts numeric exclusive bounds and null unions/`anyOf`; legacy `nullable` and boolean exclusive forms fail.

`operationPathPrefix` changes operation paths only and is applied before descriptor deduplication and transforms. It combines with URI versioning (`/api/v2`) but never changes module document/UI routes, `info.version`, or host global prefixes.
