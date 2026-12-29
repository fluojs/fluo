# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

`ForwardRef.create(fn)` and `Optional.create(token)` own wrapper creation and return
frozen plain records, preserving resolver and token identity without resolving them.
Metadata and provider registration still snapshot wrapper records. Both Core and DI
export the shared `ForwardRefToken<T>` and `OptionalInjectToken<T>` types.
The removed creation functions, runtime scope namespace, and old wrapper type names
have no compatibility aliases. Follow the
[Core and DI migration guide](../../../../docs/getting-started/migrate-core-di-declarations.md).
`Optional.create` is a DI token factory, not the unrelated HTTP `Optional` field decorator.

| Surface | Kind | Description |
|---|---|---|
| `Container` | Root export | The main DI container class. `new Container()` takes no arguments and creates a root container; child request scopes are package-owned and created with `createRequestScope()`. Supplying constructor arguments throws `ContainerResolutionError`. |
| `container.register(...providers)` | `Container` instance method | Registers one or more providers. |
| `container.override(...providers)` | `Container` instance method | Replaces existing providers atomically per call, invalidates cached instances, and ensures stale instance disposal settles before the next replacement resolution continues. |
| `container.resolve<T>(token)` | `Container` instance method | Asynchronously resolves a token to an instance. |
| `container.inspectResolutionState()` | `Container` instance method | Exposes the supported framework-owned container introspection seam for testing/tooling helpers that must preserve cache ownership through snapshot read-only map views, frozen provider records, and controlled cache adoption. Prefer `has(...)` and `resolve(...)` for application code. |
| `container.createRequestScope()` | `Container` instance method | Creates a child container for request-scoped dependencies. This is the only supported path to parent-linked, request-scope-enabled containers that share the root singleton cache. |
| `container.has(token)` | `Container` instance method | Checks if a token is registered in the container or its parents. |
| `container.hasRequestScopedDependency(token)` | `Container` instance method | Checks whether resolving a token may require a request-scope container because its provider graph contains request-scoped dependencies or is cyclic. |
| `container.dispose()` | `Container` instance method | Disposes request children before parent/root caches, shares an active attempt, and retries only failed `onDestroy()` hooks on a later explicit call. |
| `ForwardRef.create(fn)` | Returns a token wrapper that defers lookup for declaration-order issues; it does not make constructor dependency cycles resolvable. |
| `isForwardRef(value)` | Type guard for values produced by `ForwardRef.create(...)`; useful when integrating custom provider tooling with DI token wrappers. |
| `Optional.create(token)` | Returns a token wrapper that marks one dependency as optional; missing optional dependencies resolve to `undefined`. |
| `isOptionalToken(value)` | Type guard for values produced by `Optional.create(...)`; useful when inspecting provider-level `inject` arrays. |
| `Scope` | Type-only union of `'singleton'`, `'request'`, and `'transient'`. Import the decorator from `@fluojs/core`. |
| Provider types | `Provider`, `ClassProvider`, `FactoryProvider`, `ValueProvider`, and `ExistingProvider` describe the public registration shapes accepted by `register(...)` and `override(...)`. |
| Token wrapper types | `ForwardRefToken` and `OptionalInjectToken` describe the wrapper values returned by `ForwardRef.create(...)` and `Optional.create(...)`. |
| Container helper types | `ClassType`, `Disposable`, and `RequestScopeContainer` support typed provider declarations, teardown hooks, and request-scope helper boundaries. |
| Container introspection helper types | `ContainerResolutionState`, `ContainerResolutionCacheOwner`, and `ContainerFactoryResolutionState` describe the read-only graph/cache views and controlled cache adoption helpers returned by `inspectResolutionState()`. |
| `FactoryResolutionKind` | Root export | Classifies whether a factory provider returned synchronously (`sync`) or through a promise (`async`) for container diagnostics and introspection. |
| `NormalizedProvider` | Compatibility-only public type for the container's validated provider record shape. Prefer authoring providers with `Provider` or the specific provider interfaces; the container owns normalized record construction. |
| `@fluojs/di/internal` | Package-integration seam exposing `validateProviderInputs(...)` so sibling fluo packages can apply the container's canonical provider validation before their own traversal. Application code should continue to register providers through `Container`. |
| `DiErrorContext` | Structured context attached to DI errors so logs and tests can inspect tokens, scopes, modules, dependency chains, and hints. |
| Error classes | `InvalidProviderError`, `ContainerResolutionError`, `RequestScopeResolutionError`, `ScopeMismatchError`, `CircularDependencyError`, `DuplicateProviderError`. Use `isDiError(...)` at package boundaries; it validates the versioned DI owner contract and required common fields across compatible duplicate copies. |

Resolving a multi-provider token returns an array of resolved values in registration order.

Alias providers also accept `multi: true`. Each alias contributes its target's
resolved value at its registration position alongside class, factory, or value
contributions:

```typescript
class Plugin {}
const PLUGINS = Symbol('plugins');
const container = new Container().register(
  Plugin,
  { provide: PLUGINS, useValue: 'first', multi: true },
  { provide: PLUGINS, useExisting: Plugin, multi: true },
);
const plugins = await container.resolve<unknown[]>(PLUGINS);
// ['first', the same instance returned by container.resolve(Plugin)]
await container.dispose();
```

The alias follows the target's scope: singleton identity is shared, request
targets use the resolving request scope, and transient targets are resolved
afresh. A singleton consumer cannot inject a multi token with a request-scoped
alias target; it fails with `ScopeMismatchError` before any factory or constructor
runs. `hasRequestScopedDependency(...)` follows those targets too.
`override(...)` replaces the entire multi set, including alias contributions;
single and multi replacements for one token cannot be mixed in the same call.
Omitting `multi` or setting it to `false` keeps ordinary single-alias resolution.
Executable evidence: `packages/di/src/container-multi-alias.test.ts`.
