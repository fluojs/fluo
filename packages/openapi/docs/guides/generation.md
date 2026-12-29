# Empty decorator options

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./generation.ko.md)

<a id="core-capabilities"></a>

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
