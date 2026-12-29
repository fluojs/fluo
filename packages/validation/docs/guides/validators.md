# Custom field validation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./validators.ko.md)

`Validate(callback)` invokes `callback(value, context)`. `context.dto` is the
containing DTO, and `context.propertyKey` is the decorated field key.

`@IsObject()` accepts only plain objects, including null-prototype records. It
rejects class instances, `Date`, `Map`, and `Set` values.

## Network validators

`@IsIP()` validates IPv4 and IPv6 strings by default. Pass `@IsIP('4')` or
`@IsIP('6')` to restrict a field to one IP version, or pass
`@IsIP('4_or_6')` when you want to state the default "either IPv4 or IPv6"
contract explicitly while still using the same runtime behavior as `@IsIP()`.

## Nested validation

`@ValidateNested(...)` supports object fields, arrays, `Set`, and `Map`. Nested DTO paths use dot/index notation in validation issues, cycles are detected safely, and shared references are allowed.
Array, `Set`, and `Map` members are validated and materialized automatically; `each: true` is not required to enable nested collection traversal. The option remains accepted for existing DTOs.
Pass either a DTO class or a lazy constructor factory such as `() => ChildDto` or `function resolveChildDto() { return ChildDto; }` when nested types need deferred resolution.
