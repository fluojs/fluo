# Explicit dependency metadata

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./metadata.ko.md)

`@Inject(...)` keeps dependency wiring visible in code instead of relying on emitted reflection metadata. It is a standard class decorator: place it on the class whose constructor tokens you are declaring, not on constructor parameters or properties. Call `@Inject()` when you want to record an explicit empty override for inherited constructor tokens.

```ts
const CONFIG_TOKEN = Symbol('CONFIG_TOKEN');

@Inject(CONFIG_TOKEN)
class UsesConfigValue {
  constructor(private readonly config: Config) {}
}
```

Pass multiple constructor tokens as variadic arguments, such as `@Inject(A, B)`, so dependency metadata stays aligned with standard decorator usage. Spread existing lists with `@Inject(...tokens)`. The removed `@Inject([A, B])` form is rejected at typecheck and throws `TypeError` at runtime; `@Inject()` still clears inherited tokens. If a token is unavailable at decoration time, wrap that one token with `ForwardRef.create(...)`; if a dependency may be absent, wrap that token with `Optional.create(...)`. The wrapper helpers are runtime DI helpers from `@fluojs/di`; `@fluojs/core` only exports the shared wrapper types accepted by `@Inject(...)`.

```ts
import { Inject } from '@fluojs/core';
import { ForwardRef, Optional } from '@fluojs/di';

@Inject(ForwardRef.create(() => AuditLogger), Optional.create(CacheClient))
class UsesDeferredAndOptionalDeps {}
```

## Shared metadata helpers for sibling packages

`getModuleMetadata()` is available from the public root entrypoint for read-only module inspection in tests and tooling. Request-pipeline packages such as `@fluojs/validation`, `@fluojs/serialization`, and `@fluojs/openapi` use the documented `@fluojs/core/request-pipeline` metadata integration seam for DTO validation, binding, and standard decorator metadata-bag access. Broader internal readers and writers live under `@fluojs/core/internal`, which is how packages like `@fluojs/di`, `@fluojs/http`, and `@fluojs/runtime` consume the same metadata model.

Application code should import public decorators, `ensureMetadataSymbol()`, and read-only module metadata inspection from `@fluojs/core`. The `@fluojs/core/internal` subpath is reserved for fluo packages that need metadata records, controller/route helpers, injection and validation helpers, or clone utilities. Standard metadata bag helpers handle mixed-era lookups across current/native `Symbol.metadata` and the fallback symbol: own metadata from either era overrides inherited metadata from either era for the same key, while inherited keys from parent constructors remain visible when the child owns a different key. To reduce DI and module-graph hot-path allocations, `getModuleMetadata()`, `getOwnClassDiMetadata()`, `getInheritedClassDiMetadata()`, and `getClassDiMetadata()` return frozen snapshots and may reuse the same reference between writes. Treat those results, their collection fields, class DI wrapper-token entries (`ForwardRefToken` / `OptionalInjectToken`), module provider descriptor wrappers, and middleware route-config wrappers (including their `routes` arrays) as immutable. Mutating caller-owned dependency wrapper objects after decoration cannot rewrite stored class DI metadata. `useValue` payload objects and runtime middleware/guard/interceptor instances remain mutable references and are not frozen by these snapshots. Other metadata readers keep their existing defensive-read behavior unless their own tests document stable-reference reuse.

The internal injection metadata helpers `defineInjectionMetadata()` and `getInjectionSchema()` are deprecated and will be removed in the next `@fluojs/core` major release. Their runtime behavior and exports remain unchanged.

First-party package integrations may use the internal metadata registry to share explicitly versioned metadata stores across compatible copies in one JavaScript realm. The registry carries metadata only: it does not make application, provider, request, or container state process-global, and its entries remain weakly owned by their original metadata targets.

The internal `RouteMetadata.method` declaration accepts a string so `@fluojs/http` can store canonical uppercase custom HTTP method tokens as well as built-in methods and the reserved `ALL` wildcard sentinel. Method-token validation and `ALL` reservation remain owned by the public HTTP decorators rather than this low-level metadata record.

```ts
import { getModuleMetadata } from '@fluojs/core';

const metadata = getModuleMetadata(AppModule);
console.log(metadata.providers);
```
