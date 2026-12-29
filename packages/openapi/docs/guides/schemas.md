# Integrated DTO Schemas

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./schemas.ko.md)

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

## OpenAPI 3.1 Exclusive Bounds
`OpenApiSchemaObject` accepts finite numeric `minimum`, `maximum`,
`exclusiveMinimum`, and `exclusiveMaximum` values. Final schema validation,
including after `documentTransform`, rejects non-finite numeric bounds and
length/size bounds that are not non-negative integers. This restriction applies
to projected and explicit OpenAPI schemas, not runtime validator configuration.
Legacy boolean `exclusiveMinimum` and `exclusiveMaximum` inputs are rejected,
including when an untyped `documentTransform` introduces them.

## OpenAPI 3.1 Nullable Schemas
`OpenApiSchemaObject` rejects legacy `nullable`. Use a `type` union such as `['string', 'null']`, or an `anyOf` branch with `{ type: 'null' }`; those OpenAPI 3.1 forms are preserved after `documentTransform`.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->
