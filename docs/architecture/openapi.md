# OpenAPI Generation Contract

<p><strong><kbd>English</kbd></strong> <a href="./openapi.ko.md"><kbd>한국어</kbd></a></p>

This document defines the current OpenAPI document-generation contract implemented by `@fluojs/openapi`.
For breaking API replacements, see the paired [OpenAPI 3 Migration Guide](./openapi-migration.md).

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

## Module Registration Rules

| Rule | Current contract | Source anchor |
| --- | --- | --- |
| Module entrypoints | Applications register OpenAPI through `OpenApiModule.forRoot(options)` or `OpenApiModule.forRootAsync(options)`. | `packages/openapi/src/openapi-module.ts` |
| Required options | The options provider MUST resolve `title` and `version`. Missing either value fails module setup. `sources` and `descriptors` are optional as values, but omitting both produces no documented operations because the module does not scan the application graph. | `packages/openapi/src/openapi-module.ts` |
| Handler inclusion | The module includes HTTP handlers only from `sources` and `descriptors`. It does not infer handlers from `@Module({ controllers: [...] })` by itself. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/README.md` |
| Source composition and collisions | When both inputs are provided, descriptors discovered from `sources` are composed first and explicit `descriptors` second. For duplicate OpenAPI path/method operations, the later descriptor wins, so an explicit descriptor overrides a discovered source operation. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/openapi-module.test.ts` |
| Exposed routes | Each runtime module serves JSON at `documentPath` (default `/openapi.json`) and reserves `uiPath` (default `/docs`). Swagger UI is opt-in: the UI route serves the page only when `ui: true`; otherwise it throws `NotFoundException`. | `packages/openapi/src/openapi-module.ts` |
| Async route options | `forRootAsync(...)` receives `documentPath` and `uiPath` on the outer registration because routes are compiled before its injected document-options factory resolves. | `packages/openapi/src/openapi-module.ts` |
| Runtime route collisions | Document and UI paths use normal HTTP path normalization. Any duplicate normalized `GET` route within one registration, across multiple OpenAPI registrations, or against another application controller fails bootstrap with `RouteConflictError`; runtime routes never use OpenAPI descriptor later-wins precedence. | `packages/openapi/src/openapi-module.ts`, `packages/http/src/mapping.ts`, `packages/openapi/src/openapi-module-routes.test.ts` |

## Metadata Sources

| Source | Current contract | Source anchor |
| --- | --- | --- |
| Base document version | `OpenApiDocumentBuilder.build(...)` always emits `openapi: '3.1.0'`. | `packages/openapi/src/schema-builder.ts` |
| HTTP route metadata | Paths, HTTP methods, handler names, and resolved URI-versioned routes come from fluo HTTP handler descriptors. Express-style `:id` path segments are converted to `{id}` in the final document. | `packages/openapi/src/schema-builder.ts` |
| Descriptor method validation | Descriptor operations are limited to OpenAPI Path Item methods that fluo can author: `GET`, `PUT`, `POST`, `DELETE`, `OPTIONS`, `HEAD`, `PATCH`, and `TRACE`. Runtime-only `ALL` and any future or custom unsupported method fail generation before operation emission. | `packages/openapi/src/path-item.ts`, `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/path-item.test.ts` |
| Controller tags | `@ApiTag(...)` defines controller tags. If absent, the controller class name becomes the default tag. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| Operation metadata | `@ApiOperation(...)` stores `summary`, `description`, and `deprecated` flags per handler. | `packages/openapi/src/decorators.ts` |
| Response metadata | `@ApiResponse(...)` stores explicit status/description/schema/type metadata. DTO `type` values become component schema references. Handler return values and TypeScript return types are not inspected. Without `@ApiResponse(...)`, the builder emits only a method-derived or `@HttpCode(...)` success status with description `OK`, not an inferred response schema. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| Parameter and body metadata | `@ApiParam(...)`, `@ApiQuery(...)`, `@ApiHeader(...)`, and `@ApiCookie(...)` supply explicit parameter metadata. `@ApiBody(...)` description and requiredness augment DTO-inferred request content (including `required: false`); explicit `content` replaces inferred content. Metadata without inferred or explicit content emits no `requestBody`. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| DTO schema generation | DTO schemas are derived from binding and validation metadata through `getDtoBindingSchema(...)` and `getDtoValidationSchema(...)`, then emitted into `components.schemas`. Request-body properties and required entries use explicit `@FromBody(...)` source keys, including symbol-backed fields; otherwise they use DTO property names. Response and extra-model schemas always use DTO property names, even when the same DTO is a request model. `Length`/`MinLength`/`MaxLength`, array size rules, and `IsIn`/`IsEnum` combine deterministically into the strongest bounds or enum intersection; `ValidateNested(..., { each: true })` selects an array schema without changing validation traversal. | `packages/openapi/src/schema-builder.ts`, `packages/http/src/adapters/dto-binding-plan.ts` |
| Schema bounds and nulls | Numeric, length and size rules infer their corresponding types and combine strongest bounds; applicable `each: true` rules describe known array items independently of outer size. Null-only enums use the null type and mixed JSON primitive enums retain their values, without changing runtime missing-value behavior or requiredness. Final schemas require finite inclusive/exclusive numeric bounds and non-negative integer length/size bounds. Explicit null unions/`anyOf` are preserved; legacy `nullable` and boolean exclusive forms fail deterministically after `documentTransform`. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/schema-bounds.ts`, `packages/openapi/src/schema-builder.test.ts`, `packages/openapi/src/schema-bounds.test.ts` |
| Non-body nested parameter projection | DTO-inferred `query`/`header`/`path`/`cookie` parameters project single, repeated, and composed nested targets to scalar strings. `{ each: true }` takes precedence over scalar forms: `query`/`header` use arrays of string items with applicable size bounds, while `path`/`cookie` use strings. Non-body metadata alone registers no model or composition components. Transport aliases, optional non-path fields, always-required path parameters, explicit parameter overrides, and final transform authority remain intact. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/schema-builder.test.ts`, `packages/openapi/src/openapi-module.test.ts` |
| Schema bounds and nulls | `OpenApiSchemaObject` accepts finite numeric exclusive bounds and explicit null unions/`anyOf` only. Legacy `nullable` and boolean exclusive forms fail deterministically after `documentTransform`. | `packages/openapi/src/schema-bounds.ts`, `packages/openapi/src/openapi-document-builder.test.ts` |
| Security metadata | `@ApiBearerAuth()` and `@ApiSecurity(name, scopes?)` contribute operation-level security requirements. `securitySchemes` options populate `components.securitySchemes`. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts` |

`ValidateNested` resolves a direct DTO class, an ordinary function factory
returning that class, and an arrow factory to the same target. Factory resolution
is deferred from decorator and module registration until document build or
module bootstrap, allowing forward references. Schema generation calls factories
without `new` and does not execute DTO constructors or initializers. Factory
invocation is not guaranteed to occur only once. All three forms pointing to
one constructor deduplicate to a single component reference. Executable evidence
is in `packages/openapi/src/nested-dto-resolution.test.ts` and
`packages/openapi/src/openapi-module.test.ts`.

In structured bodies and model components, distinct `ValidateNested` targets on
one property compose their declared child
fields as a union with every target's constraints and required entries preserved.
The composition rejects fields outside that union. Composition-specific component
variants leave standalone request, response, and extra-model components closed
with `additionalProperties: false`; single-target references retain their existing
meaning. Repeated, shared, and recursive models keep resolvable component
references without leaking composition permissions into standalone schemas.
These projection rules preserve the validation and HTTP admission contracts.
Executable evidence is in `packages/openapi/src/schema-builder.test.ts`, with
runtime admission coverage in
`packages/validation/src/intersection-nested-rules.test.ts`.

Non-body parameter projection applies equally to the offline builder and
`GET documentPath` under both runtime registration methods. When a model is
also used by a body, response, or `extraModels`, its structured components and
resolvable references remain. The default HTTP binder's wire inputs,
own-property lookup, converter order, and validation stay unchanged. This adds
no JSON/deep-object parsing or automatic nested materialization, and does not
restrict existing application-owned converters or binders.

## Request DTO Projection

Request projection follows transport omission at the top level: inferred
query/header/cookie parameters and body required entries use binding
`optional === true`, set by `@Optional()`. `@IsOptional()` alone, initializers,
and missing validation rules do not allow transport omission. Path parameters
remain required. A body is required if any body binding is required; DTOs with
no body bindings produce no inferred body. Mixed-source body components exclude
other sources and top-level validation-only fields.

Nested request properties, required entries, and composition field unions use
binding aliases through objects, each-array items, and recursive references.
Validation-only nested fields and their existing required projection remain.
Nested materialization is not reinterpreted as top-level HTTP binding, and
the schema does not promise general equivalence for validation null/undefined
skips, `IsDefined`, `ValidateIf`, constructor defaults, or custom validators.
Response and `extraModels` retain property names, requiredness and closure.
Equivalent projections keep existing component names; differing projections
use collision-safe variants even when only descendants differ. Explicit
parameter metadata, `ApiBody` augmentation/content replacement, explicit
response schemas and `documentTransform` retain precedence without changing
runtime binding. HTTP evidence for both registration modes lives in
`packages/openapi/src/openapi-module.test.ts`.

## Empty Decorator Options

`ApiOperation()` and `ApiBody()` accept omitted or `undefined` options as `{}`. Operation
fields remain absent from generated documents when undefined. An empty body override preserves
DTO inference and creates no `requestBody` without an inferred body. Empty metadata still
overwrites the same key in stacking and retains defensive snapshots; decorator omission is not
always equivalent. Out-of-type `null` keeps its existing decorator-application failure. Status,
tag, parameter names, and security scheme names remain required. See the
[full defaults audit](../reference/decorator-defaults.md) and `packages/openapi/src/decorator-defaults.test.ts`.

## Output Surface

| Surface | Current contract | Source anchor |
| --- | --- | --- |
| JSON document | `GET documentPath` returns the generated `OpenApiDocument`; `documentPath` defaults to `/openapi.json`. | `packages/openapi/src/openapi-module.ts` |
| Swagger UI | With `ui: true`, `GET uiPath` renders HTML that points to that module instance's `documentPath`, including under a runtime global prefix. `uiPath` defaults to `/docs`. The default assets use the pinned `swagger-ui-dist` version `5.32.2`; `swaggerUiAssets.cssUrl` and `swaggerUiAssets.jsBundleUrl` can replace those URLs for self-hosted or CSP-controlled deployments. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/swagger-ui.ts` |
| Default error responses | `defaultErrorResponsesPolicy` defaults to `'inject'`. The builder can also omit framework-added defaults when set to `'omit'`. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/openapi-module.test.ts` |
| Extra models | `extraModels` lets the module include DTO constructors that are not otherwise discovered from handlers. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts` |
| Final transform | `documentTransform(document)` can rewrite the generated document before it is exposed. Its Path Items are validated against OpenAPI 3.1 operations (including `trace`), fixed fields (`$ref`, `summary`, `description`, `servers`, `parameters`), and `x-*` extensions; unknown keys fail generation. Exclusive-bound and nullable normalization then runs on the validated transformed result. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/path-item.ts`, `packages/openapi/src/schema-bounds.ts` |

Swagger UI document URL resolution applies equally to `forRoot` and
`forRootAsync`. Static `uiPath` routes and full-segment `:param` UI routes both
use that registration's static `documentPath`. For example, requests to
`/docs/public` and `/docs/admin` for `/docs/:audience` link to the same document.
A trailing slash on the UI request does not change the result, and `uiPath: '/'`
is supported. Duplicate and trailing slashes in configuration follow existing
HTTP normalization. Regular-expression metacharacters in permitted literal
segments and `$&` in `documentPath` remain path data rather than replacement
instructions. Values for `documentPath` parameters are not inferred.

An omitted `globalPrefix` or `'/'` adds no prefix. `/api`, `/api/v1`, and prefixes
with duplicate or trailing slashes preserve the normalized public prefix
exactly once. For example, `/api/v1/docs/public/` links to
`/api/v1/spec/audiences.json`, while unprefixed `/spec/audiences.json` still
returns 404. Separate registrations link to their own documents. Executable
evidence is in `packages/openapi/src/swagger-ui.test.ts` for inline script
execution, `packages/openapi/src/openapi-module.test.ts` for Node HTTP adapter
requests and JSON responses, and `packages/openapi/src/openapi-module-routes.test.ts`
for per-registration routes, snapshots, and collisions.

## Generation Boundaries

- `@ApiExcludeEndpoint()` removes one handler from generated `paths`, but it does not change the runtime route itself.
- OpenAPI generation is descriptor-driven. Controllers or handlers not represented in `sources` or `descriptors` are outside the generated document boundary.
- `@All(...)` remains an `@fluojs/http` runtime matching feature and cannot be represented as one OpenAPI operation. Split documented behavior into explicit standard-method handlers or leave the catch-all descriptor outside the OpenAPI input.
- Response generation is metadata-driven rather than return-value-driven. Use `@ApiResponse(...)` with `schema` or `type` when clients need response content in the document.
- The package documents the HTTP surface only. It does not generate contracts for non-HTTP transports.
- Swagger UI is optional and runtime-served; the OpenAPI JSON document remains available even when UI support is disabled.
- Disabling Swagger UI does not unregister `uiPath`; that route remains reserved and returns the explicit disabled-UI not-found response.
- The package uses explicit metadata and DTO schema readers from fluo packages.
