# Cycle-safe serialization

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./serialization.ko.md)

The serializer cuts active cyclic references safely instead of recursing forever, so complex object graphs can still be turned into plain response-shaped objects without unbounded recursion. The same reference tracker is shared across class instances, plain objects, arrays, and mixed object-array graphs. Self-referential arrays and object-array cycles are cut at the active back edge, while completed shared references are reused in the serialized graph rather than dropped: if two sibling fields, or an object field and an array entry, point at the same source object, both serialized fields point at the same serialized object. Only a value that is encountered again while it is already being serialized is cut to `undefined`.

## Inherited decorator contracts

Serialization metadata declared on a base class is inherited by derived DTOs. `@Expose()`, `@Exclude()`, and `@Transform()` rules applied to shared base fields still take effect when you serialize subclass instances.
Field decorators target instance fields only. Static applications are ignored, including across inheritance, so they never expose, exclude, or transform a same-named instance field.
Derived decorators own their metadata updates, so overriding a field or class option never changes the later serialization of the base DTO or a sibling DTO.

Class-level `excludeExtraneous` also follows normal inheritance. A derived class with `@Expose()` and no options keeps the nearest inherited setting, so an expose-only base DTO remains expose-only in subclasses. Use `@Expose({ excludeExtraneous: false })` on the derived class only when you intentionally want to re-enable ordinary enumerable fields while still honoring inherited field-level `@Exclude()` metadata.

Undecorated class instances without a callable `toJSON()` are still traversed recursively, so decorated nested descendants are respected even when the parent object has no serialization metadata. An undecorated class instance that defines a callable `toJSON()` is not traversed: it passes through unchanged and the final JSON writer emits its `toJSON()` representation, so decorated descendants reachable only through its fields are not metadata-shaped. Add serialization metadata to such a class (for example `@Expose({ excludeExtraneous: false })`) when you need field-by-field shaping instead.

## Plain-object safety

`serialize()` treats plain objects and null-prototype records as data containers, not decorated class instances. Enumerable symbol keys are serialized, own `__proto__`, `constructor`, and `prototype` keys are treated as data rather than prototype mutations, and objects with custom or unsafe `constructor` fields are walked safely without throwing. A plain object or null-prototype record that has its own callable `toJSON` (enumerable or not) passes through unchanged so the final JSON writer emits its `toJSON()` representation; a non-callable `toJSON` value is serialized as ordinary data.

## Non-JSON leaf values

`serialize()` applies decorator metadata and recursively walks arrays/plain objects, but it does not coerce every leaf into strict JSON types. Opaque built-ins such as `Date`, `Map`, `Set`, `URL`, `URLSearchParams`, `RegExp`, `Error`, `ArrayBuffer`, typed arrays, `WeakMap`, `WeakSet`, `Promise`, `ReadableStream`, and `Blob` pass through unchanged instead of being flattened as DTO-like class instances; `ReadableStream`, `Blob`, and `File` are recognized through the current realm's constructors when available. Built-ins are detected realm-safely through internal brand checks, so values created in another realm (for example through `node:vm`, iframes, or isolated test runners) pass through with reference identity preserved, while ordinary DTOs that only resemble a built-in are still walked as records. Undecorated class instances that define a callable `toJSON()` also pass through unchanged so the final JSON writer applies their own representation (for example money, decimal, or id value objects with private state); classes that carry serialization metadata (`@Expose()`, `@Exclude()`, `@Transform()`, or `excludeExtraneous`) keep metadata-driven shaping even when they define `toJSON()`. Values such as `bigint`, functions, and symbols can also pass through unchanged unless you normalize them with `@Transform(...)` or before writing the final HTTP response.
