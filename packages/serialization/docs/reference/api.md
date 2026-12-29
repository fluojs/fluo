# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

<a id="public-api-overview"></a>

- **Decorators**: `Expose`, `Exclude`, `Transform`
- **Engine**: `serialize(value)` recursively walks class instances, arrays, plain objects, and mixed graphs while preserving opaque built-ins and non-JSON leaf values unless you transform them
- **HTTP integration**: `SerializerInterceptor` serializes ordinary uncommitted handler results and passes through `AsyncIterable` sources on routes with SSE produced metadata; after the response is committed, it returns the value it received from `next.handle()` unchanged, although other interceptors may still transform the chain result
- **Types**: `ExposeClassOptions` is exported from the root entrypoint for class-level `Expose(...)` options, and `TransformFunction` is exported for callbacks passed to `Transform(...)`

`Expose` can be applied to classes and instance fields. `Exclude` and `Transform` apply to instance fields. All three ignore static field applications without throwing; static values remain unchanged and static transform callbacks are not executed.
