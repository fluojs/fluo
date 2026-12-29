# Common Patterns · No implicit scalar coercion

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./materialization.ko.md)

## Common Patterns

### `materialize()` vs `validate()`

- `materialize(value, Target)` builds a typed instance and validates it recursively
- `validate(instance, Target)` validates an already-created root value and may
  temporarily materialize plain nested `@ValidateNested(...)` values to run their
  nested DTO rules without replacing the caller's properties

`validate()` rejects malformed roots such as strings, arrays, `null`, and
`undefined` with a deterministic `DtoValidationError` before field or class rules
run. It accepts already-created target DTO instances and plain root objects so
request-pipeline binders can validate their prepared DTO payloads without scalar
coercion.

`materialize()` copies safe own enumerable properties from plain input objects,
applies DTO binding metadata, and recursively hydrates `@ValidateNested(...)`
fields. It preserves the request-pipeline contract that transports or binders own
source selection and scalar conversion before validation runs.
When materializing a plain input object, safe extra own enumerable properties are retained by default; only dangerous keys such as
`__proto__`, `constructor`, and `prototype`, plus inherited or non-enumerable
properties, are excluded. Pass `{ undeclaredProperties: 'reject' }` as the third
`materialize()` argument to reject safe enumerable properties that are not
initialized DTO fields, validation or binding metadata fields, or binding aliases.
The policy applies recursively to plain nested DTO values and reports
`UNDECLARED_PROPERTY` issues instead of silently stripping input. Existing DTO
instances are not an undeclared-property boundary.
Existing nested values that are already instances of the declared nested DTO are
preserved; plain nested values are hydrated only for the affected nested field or
collection entry.
The root value passed to `materialize()` must already be a plain object or an
instance of the target DTO; malformed roots such as strings, arrays, and `null`
are rejected before the target DTO constructor or field initializers run.

### Missing values and validation groups

Ordinary field validators skip both `null` and `undefined`. Add `@IsDefined()`
when either value must fail as a missing required field. `@IsOptional()` remains
useful when the optional contract should be explicit and should short-circuit the
other validators on that field.

Validation groups are not a supported execution surface. Decorator options do
not include class-validator-style `groups` or `always`, and `validate()` /
`materialize()` do not accept a group selection. Model different workflows with
separate DTOs, mapped DTO helpers, `@ValidateIf(...)`, or explicit class-level
validation instead of assuming group-based execution.

### DTO inheritance

Derived DTOs inherit field-level and class-level validation rules from their base
DTO. Adding validation decorators to the derived DTO creates derived-owned
metadata and does not change how the base DTO validates. The same isolation holds
when extending a class returned by a mapped DTO helper.

## No implicit scalar coercion

`materialize()` is intentionally strict. If a transport gives you `'42'` and your DTO expects `number`, the transport or binding layer must convert it first.
Numeric validators, including `@IsLatitude()` and `@IsLongitude()`, validate numeric DTO values without treating numeric strings as already-converted numbers.

`@IsEnum(...)` accepts declared enum values. For numeric TypeScript enums, generated
reverse-map member names are not values and are rejected.
