# @fluojs/openapi

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Descriptor-driven OpenAPI 3.1.0 document generation for fluo, with standard decorators for explicit documentation metadata and optional Swagger UI support.

## Table of Contents

- [Installation](#installation)
- [When to Use](#when-to-use)
- [Quick Start](#quick-start)
- [Core Capabilities](#core-capabilities)
- [Public API](#public-api)
- [Related Packages](#related-packages)
- [Example Sources](#example-sources)

## Installation

```bash
pnpm add @fluojs/openapi
```

`@fluojs/openapi` retains Node.js `>=24.0.0 <27` support but omits `engines.node`: document generation and HTTP registration use shared metadata/runtime contracts rather than a Node-only host. The selected HTTP adapter still owns deployment compatibility. This metadata change does not certify every adapter on Workers or broaden the supported Node versions.

## When to Use

- When you want to provide interactive documentation for your REST API using **Swagger UI**.
- When you need a machine-readable **OpenAPI 3.1.0** specification for client generation or testing.
- When you want to keep your API documentation in sync with your code using standard decorators.
- When you need to derive request models from DTO binding/validation metadata and declare response models explicitly.
- When one application needs separate JSON and UI routes for multiple API versions or audiences.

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

## Core Capabilities

### Empty decorator options

`@ApiOperation()` / `@ApiOperation(undefined)` and `@ApiBody()` / `@ApiBody(undefined)`
use the existing `{}` semantics. No summary, description, deprecated flag, required flag,
or schema is invented. Empty body metadata preserves a DTO-inferred body and adds no
`requestBody` when none is inferred. Empty writes can overwrite earlier stacked metadata,
so these calls are not always equivalent to omitting the decorator. Existing application-time
`null` failures remain. `ApiTag(tag)`, object-only `ApiResponse({ status, ... })`, and parameter/security
names remain required; the supported OpenAPI Path Item methods do not change.

### Automated Specification Generation
fluo inspects only the controllers and handler descriptors supplied through `sources` and `descriptors` to build an OpenAPI 3.1.0 document. This includes paths, methods, parameters, and request bodies for that explicit input set; importing a controller into an application module does not add it automatically.

### OpenAPI 3.1 Path Item Validation
The builder emits only standard Path Item operations: `get`, `put`, `post`, `delete`, `options`, `head`, `patch`, and `trace`. Fluo catch-all `ALL` descriptors are runtime routing inputs, not OpenAPI operations, so document generation rejects them instead of serializing a nonstandard `all` key. Unsupported descriptor methods fail with the same path-specific error.

After `documentTransform`, every Path Item is validated again. Transforms may use the OpenAPI 3.1 operations (including `trace`), fixed fields (`$ref`, `summary`, `description`, `servers`, and `parameters`), and `x-*` specification extensions. Keys such as `all`, `query`, or other unknown fields fail document generation before the document is exposed.

### Migrating to 2.0

Before upgrading, replace every `@All()` route or custom handler descriptor with separate supported HTTP method routes, or exclude it from OpenAPI input. In `documentTransform`, remove nonstandard Path Item keys such as `all` and `query`; retain only standard operations, fixed fields, and `x-*` extensions. Unsupported input now throws during document generation instead of emitting an invalid document.

### Response Media Types
When an HTTP handler declares `@Produces(...)` from `@fluojs/http`, generated OpenAPI responses use those media types as the response `content` keys. For example, `@Produces('application/json', 'application/problem+json')` on a handler with an `@ApiResponse(...)` schema emits both media types with the same response schema instead of silently falling back to only `application/json`.

### Default Success Responses
When a handler does not declare `@ApiResponse(...)` or `@HttpCode(...)`, the OpenAPI builder applies method-only implicit defaults: `POST` handlers default to `201`, and other methods default to `200`. Bodyless or runtime-dependent cases such as `DELETE` and `OPTIONS` should declare the intended success status explicitly with `@HttpCode(...)` or `@ApiResponse(...)`.

### Response Documentation Boundary
The builder does not inspect handler return values or TypeScript return types to infer response content. A default success response contains only its status and the description `OK`. Add `@ApiResponse(...)` with `schema` or `type` when the OpenAPI document must describe a response body; without either field, an explicit response still contains status and description only.

### Integrated DTO Schemas
Works with `@fluojs/validation` to derive request schemas from DTO binding and validation metadata. Response DTOs become OpenAPI components only when they are referenced explicitly, such as with `@ApiResponse({ status, type: ResponseDto })` or `extraModels`.

`@ValidateNested(ChildDto)`, `@ValidateNested(function () { return ChildDto; })`,
and `@ValidateNested(() => ChildDto)` resolve to the same nested schema target.
Factories are deferred until document build or module bootstrap, rather than
evaluated during decorator or module registration, so forward references work.
Schema generation calls factories without `new` and does not execute DTO
constructors or initializers. Factory invocation is not guaranteed to occur
only once.

In DTO-inferred request bodies, each `@FromBody('post_title')` field is documented
under its body source key (`post_title`), including symbol-backed DTO fields with
explicit keys. Fields without an override keep their property names. The default
strict HTTP binder accepts those source keys and rejects unknown body keys; use
the documented keys when submitting JSON. Response and `extraModels` schemas
retain DTO property names, even when the same class also supplies a request body.

Inferred query, header, and cookie parameter requiredness and top-level body
required entries follow HTTP binding metadata: `@Optional()` allows omission,
whereas `@IsOptional()` alone does not. Initializers and absent validation rules
do not make a required binding optional. Path parameters remain required.
An inferred `requestBody` is required when any body binding is required, and
is omitted entirely when there are no body bindings. Mixed-source DTO bodies
contain only body-bound fields, excluding top-level validation-only fields.

Nested request objects, each-array items, recursive references, and composed
targets use their external binding aliases for properties, required entries,
and declared-field unions. Nested validation-only fields remain included.
Nested requiredness retains the existing validation/model projection; it is
not top-level transport admission. This projection does not claim full JSON
Schema equivalence for null/undefined skips, `IsDefined`, `ValidateIf`,
constructor defaults, or custom validators. Response and `extraModels`
projections retain their property names, requiredness, and standalone closure.
Equivalent projections reuse component names; differing projections receive
collision-safe variants, including when only a descendant has an alias.

`@ApiBody({ description: 'Article input' })` adds a description to an inferred
body without replacing its JSON content. Likewise, `@ApiBody({ required: false })`
overrides inferred requiredness. Supplying `content` explicitly replaces inferred
content. Metadata alone never creates a `requestBody` without inferred content;
empty `@ApiBody()` retains the behavior described above.
Explicit `@ApiQuery`, `@ApiHeader`, and `@ApiCookie` metadata still takes
precedence over inference; path requiredness remains forced. These overrides,
explicit response schemas, and `documentTransform` change documentation only,
not runtime binding or validation.

For generated schemas, repeated `Min` rules fold the strongest lower
bound with `Math.max` and repeated `Max` rules fold the strongest upper bound
with `Math.min`; `Length`, `MinLength`, and `MaxLength` combine into the strongest
`minLength`/`maxLength` bounds; `ArrayNotEmpty`, `ArrayMinSize`, and
`ArrayMaxSize` do the same for `minItems`/`maxItems`. `IsIn` and `IsEnum` emit
the deduped intersection of their allowed values, emitting an impossible schema
(`not: {}`) for disjoint constraints. In structured request bodies and model
components, distinct `ValidateNested` targets are
composed deterministically (such as with `allOf` under `IntersectionType`), with
`{ each: true }` taking array-schema precedence when both nested forms are
present. These are OpenAPI projection rules only: runtime nested collection
traversal remains owned by `@fluojs/validation`.

When distinct nested targets share a property, the composition accepts the union
of their declared child fields while enforcing every target's property constraints
and required entries. For example, targets declaring `name` and `rank` accept
`{ name: 'fluo', rank: 1 }` together, but reject undeclared extra fields.
Composition-specific component variants permit the other targets' fields; the
original standalone components retain their own properties, required entries,
and `additionalProperties: false`. Using the same child DTO in a request,
response, or `extraModels` does not loosen that standalone schema. Identical
targets still use a single reference, and nested recursive references remain
component references. This schema projection does not change runtime validation,
missing-value handling, or HTTP admission.

DTO-inferred `query`, `header`, `path`, and `cookie` parameters follow the
non-body transport boundary. Single, repeated, and composed `ValidateNested`
targets all project to scalar `{ type: 'string' }` schemas. With `{ each: true }`,
`query` and `header` use arrays of string items and retain applicable
`minItems`/`maxItems`; `path` and `cookie` use strings under their existing
source rules. Each metadata takes precedence when scalar and each forms coexist.
`IsArray` without nested rules retains its existing `items: {}` behavior.
Non-body nested metadata alone creates no model or composition components;
components and references remain when the same model is used by a body,
`ApiResponse`, or `extraModels`. Transport aliases, requiredness (including
always-required path parameters), explicit parameter overrides, and
`documentTransform` authority remain unchanged.

This document projection does not add JSON/deep-object parsing or automatic
nested materialization to the default HTTP binder. Application-owned converters
and binders remain available under their existing contracts.

Numeric, string length, and array size rules infer their corresponding schema
types even without a separate type decorator. The same projection applies to
DTO parameters and explicitly referenced response/extra models. For a known
array, applicable primitive, numeric, length and enum rules with `each: true`
describe `items`, independently of outer array size rules. An enum by itself
preserves mixed JSON primitive values and uses `type: 'null'` for null alone.
An item must also satisfy its other `each` rules: for example, `@Min(0, { each: true })`
excludes null even when an item enum lists it. This does not
make every DTO field nullable, change requiredness, or reproduce JavaScript
reference identity or non-JSON values. Runtime missing-value and collection
traversal behavior remains unchanged.

### OpenAPI 3.1 Exclusive Bounds
`OpenApiSchemaObject` accepts finite numeric `minimum`, `maximum`,
`exclusiveMinimum`, and `exclusiveMaximum` values. Final schema validation,
including after `documentTransform`, rejects non-finite numeric bounds and
length/size bounds that are not non-negative integers. This restriction applies
to projected and explicit OpenAPI schemas, not runtime validator configuration.
Legacy boolean `exclusiveMinimum` and `exclusiveMaximum` inputs are rejected,
including when an untyped `documentTransform` introduces them.

### OpenAPI 3.1 Nullable Schemas
`OpenApiSchemaObject` rejects legacy `nullable`. Use a `type` union such as `['string', 'null']`, or an `anyOf` branch with `{ type: 'null' }`; those OpenAPI 3.1 forms are preserved after `documentTransform`.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

### Versioning Support
Handles URI-based versioning from `@fluojs/http` automatically. Your OpenAPI paths will correctly reflect the resolved versioned routes.

### Security Documentation
Easily document authentication requirements like Bearer tokens or API keys using `@ApiBearerAuth()` and `@ApiSecurity(name, scopes?)`.

Stacking multiple `@ApiSecurity(name, scopes?)` decorators for the same scheme merges scopes into one cumulative OpenAPI security requirement for that scheme. This keeps OAuth-style requirements deterministic when a route declares overlapping scopes such as `['reports:read']` and `['reports:write', 'reports:read']`, while different schemes remain separate requirements.

### Deterministic Swagger UI Assets
When `ui: true` is enabled, the generated `/docs` page references an exact `swagger-ui-dist` asset version so release behavior stays deterministic across package updates. If your deployment requires self-hosted assets for offline or CSP-controlled environments, set `swaggerUiAssets.cssUrl` and `swaggerUiAssets.jsBundleUrl`; the generated HTML escapes those URLs and does not expose the Swagger UI instance on `window.ui`.

### Configurable Document Routes
Each `OpenApiModule` registration serves JSON at `documentPath` and reserves its Swagger UI route at `uiPath`. The defaults remain `/openapi.json` and `/docs`, so existing applications do not need configuration changes. Set both paths when one application imports multiple OpenAPI modules:

```typescript
@Module({
  imports: [
    OpenApiModule.forRoot({
      documentPath: '/openapi/public.json',
      sources: [{ controllerToken: PublicController }],
      title: 'Public API',
      ui: true,
      uiPath: '/docs/public',
      version: '1.0.0',
    }),
    OpenApiModule.forRoot({
      documentPath: '/openapi/admin.json',
      sources: [{ controllerToken: AdminController }],
      title: 'Admin API',
      ui: true,
      uiPath: '/docs/admin',
      version: '1.0.0',
    }),
  ],
})
class AppModule {}
```

Paths follow the `@fluojs/http` route grammar and normalize duplicate or trailing slashes. Route collisions do not use document-descriptor precedence: if two normalized `GET` routes collide—between JSON and UI paths, separate OpenAPI modules, or another application controller—application bootstrap fails with `RouteConflictError`. The UI route remains reserved when `ui` is false so the configured endpoint can return the documented `Swagger UI is disabled.` not-found response.

Both static `uiPath` routes and dynamic routes with full-segment `:param` placeholders link to that registration's static `documentPath`. For example, `uiPath: '/docs/:audience'` with `documentPath: '/spec/audiences.json'` makes `/docs/public` and `/docs/admin` use the same JSON document. Under `globalPrefix: '/api/v1'`, `/api/v1/docs/public` and its trailing-slash variant both link to `/api/v1/spec/audiences.json`, preserving the prefix exactly once. The same rule applies to `uiPath: '/'`. When a prefix is active, the unprefixed JSON path still returns 404. The UI does not infer values for `documentPath` parameters. See the [OpenAPI generation contract](../../docs/architecture/openapi.md#output-surface) for verification boundaries.

### Module Option Determinism
`OpenApiModule.forRoot(...)` snapshots and freezes its document options at registration time. Mutating the original options object, `documentPath`, `uiPath`, `sources`, `descriptors`, `securitySchemes`, `extraModels`, or `swaggerUiAssets` after registration does not alter the served OpenAPI document or UI HTML. This includes arrays and nested data consumed by document generation, such as descriptor request/response settings and security scheme flows/scopes; registrations made from the same input have independent snapshots. The generated singleton document is also served through defensive copies, so downstream response serialization or tests cannot mutate the stored document for later requests. `OpenApiModule.forRootAsync(...)` fixes `documentPath` and `uiPath` from the outer registration before module compilation, applies the same snapshot once the async document-options factory resolves, and propagates factory failures during bootstrap.

The snapshot selects document data from sources and descriptors before recursive copying. Guard, interceptor, and module middleware instances remain owned by HTTP and the application: OpenAPI registration, bootstrap, and document requests do not traverse, clone, freeze, or invoke their execution state. Their identity, receiver, and mutable state remain available to HTTP dispatch, including class instances and plain objects with cyclic state or unrelated getters. Controller/DTO constructors and `documentTransform` keep their original function references. This boundary does not add cyclic document-data support or change HTTP's immutable descriptor, route, and metadata containers.

### Async Registration and Options
Use `OpenApiModule.forRootAsync(...)` when title/version/source configuration comes from DI or async setup. Put registration-time `documentPath` and `uiPath` beside `inject` and `useFactory`; return `sources`, `descriptors`, `securitySchemes`, `extraModels`, `defaultErrorResponsesPolicy`, `documentTransform`, `ui`, and `swaggerUiAssets` from the factory. `defaultErrorResponsesPolicy` defaults to injecting standard error responses and an `ErrorResponse` schema, while `documentTransform` runs after document generation and before serving.

### NestJS Migration Contract Differences
Generated documents are not a one-to-one NestJS Swagger compatibility layer. By default, fluo adds `400`, `401`, `403`, `404`, and `500` responses that do not replace explicitly declared responses, and includes the shared `ErrorResponse` schema. Verify the generated error contract before regenerating clients; set `defaultErrorResponsesPolicy: 'omit'` when the legacy document must not receive those default responses.

In the default `ErrorResponse`, `error.details[].source` is optional. When present, it is one of the `MetadataSource` values: `path`, `query`, `header`, `cookie`, `body`, or `files`. The `files` value identifies validation errors for uploaded files; it does not imply automatic inference of file schemas in request bodies.

Fluo derives each `operationId` deterministically from the controller tag, handler name, HTTP method, and normalized path. Collisions receive numeric suffixes. If generated clients rely on legacy identifiers, rename the generated operation IDs in `documentTransform` before the document is served, then verify the transformed document with the client generator.

With `forRootAsync(...)`, `documentPath` and `uiPath` are outer registration options because their routes are compiled before `useFactory(...)` resolves. Keep those paths beside `inject` and `useFactory`; return only document configuration from the factory. A path returned by the factory cannot reconfigure the already-registered routes.

## Public API

- `OpenApiModule`: Main entry point for OpenAPI integration.
- `ApiTag`, `ApiOperation`, `ApiResponse`: Documentation decorators.
- `ApiBody`, `ApiParam`, `ApiQuery`, `ApiHeader`, `ApiCookie`: Request-body and parameter documentation decorators; `ApiBody` metadata augments inferred content, while explicit body `content` replaces it.
- `ApiBearerAuth`, `ApiSecurity`: Security requirement decorators.
- `ApiExcludeEndpoint`: Omit specific handlers from documentation.
- `ApiOperationOptions`, `ApiResponseOptions`, `ApiParameterOptions`, `ApiBodyOptions`: Decorator option types accepted by `@ApiOperation(...)`, `@ApiResponse(...)`, `@ApiParam(...)`, `@ApiQuery(...)`, `@ApiHeader(...)`, `@ApiCookie(...)`, and `@ApiBody(...)`.
- `OpenApiDocumentBuilder`: Programmatic offline document builder; call `OpenApiDocumentBuilder.build(options)`.
- `getControllerTags`, `getMethodApiMetadata`: Metadata readers for advanced tests and integration tooling.
- `OpenApiModuleOptions`, `OpenApiAsyncModuleOptions`, `OpenApiRouteOptions`, `OpenApiSwaggerUiAssetsOptions`, `OpenApiDocumentBuilderOptions`, `DefaultErrorResponsesPolicy`: Option types for module and builder integrations.
- `OpenApiDocument`, `OpenApiSecuritySchemeObject`, and related OpenAPI shape types: Typed document surface for tests, tooling, and integrations.
- `OpenApiSchemaObject`: Typed schema surface for explicit `@ApiBody(...)` and `@ApiResponse(...)` schemas, including OpenAPI 3.1 composition (`allOf`, `oneOf`, `anyOf`), null unions, finite exclusive bounds, object/array constraints, examples/defaults, and read/write/deprecated annotations. Legacy `nullable` and boolean exclusive bounds are rejected.

## Related Packages

- `@fluojs/core`: Shared metadata utilities.
- `@fluojs/http`: Controller and routing integration.
- `@fluojs/validation`: Schema and model generation from DTOs.

## Example Sources

- `packages/openapi/src/openapi-module.test.ts`: Integration tests and usage examples.
- `packages/openapi/src/openapi-module-routes.test.ts`: Default, custom, multi-document, and route-collision examples.
- `packages/openapi/src/schema-builder.test.ts`: Document builder and schema generation examples.

## Migrating to 3.0

- Replace `buildOpenApiDocument(options)` with `OpenApiDocumentBuilder.build(options)` and replace `BuildOpenApiDocumentOptions` with `OpenApiDocumentBuilderOptions`.
- Remove `OpenApiHandlerRegistry`; pass `sources` and `descriptors` directly to the builder or `OpenApiModule`.
- Use object-only `@ApiResponse({ status, ...options })`.
- Replace `@ApiBody({ schema })` with `@ApiBody({ content: { 'application/json': { schema } } })`.
- Replace `nullable` with a null type union or `anyOf`, and replace boolean exclusive bounds with finite numeric values.
