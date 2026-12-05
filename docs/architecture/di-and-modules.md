# DI Resolution Rules

Fluo rejects circular Module imports. Do not wrap entries in `imports` with `ForwardRef.create()`; change the dependency direction instead.

The caller that starts the shared attempt sets its direct or parent ownership. Calling public `child.dispose()` directly detaches the request child after the attempt settles; a retained child reference can call `dispose()` again. A child first reached through parent or root disposal remains parent-tracked after failure. A later direct retry detaches a parent-retained child after settlement.

See `path:packages/di/src/container.ts:734-763`, the [verified disposal ranges](../../tooling/governance/fixtures/source-ranges/disposal.txt), `packages/di/src/container-disposal-ownership.test.ts`, and `packages/di/src/container-disposal-retry.test.ts`.

For provider cleanup use `onModuleDestroy()` or `onApplicationShutdown(signal?)`. The NestJS `beforeApplicationShutdown` hook is unsupported; there is no compatibility shim. See [shutdown ordering](./lifecycle-and-shutdown.md).

<p><strong><kbd>English</kbd></strong> <a href="./di-and-modules.ko.md"><kbd>한국어</kbd></a></p>

## Provider Registration

- A fluo module MUST declare application providers through `@Module({ providers: [...] })`.
- A provider token MAY be registered by class shorthand such as `UsersService`, or by an explicit provider object with `provide`.
- Supported explicit provider forms are `{ provide, useClass }`, `{ provide, useValue }`, `{ provide, useFactory }`, and `{ provide, useExisting }`.
- Class shorthand registers the class constructor as both the public token and the implementation.
- `{ provide, useClass }` MUST resolve constructor dependencies from `provider.inject` when present, otherwise from the `@Inject(...)` metadata declared on `useClass`.
- `{ provide, useFactory }` MUST resolve dependencies from the `inject` array only.
- `{ provide, useValue }` MUST register a ready value and MUST NOT declare constructor dependencies.
- `{ provide, useExisting }` MUST alias one token to another existing token.
- Provider scope defaults to `singleton`. A class provider or factory provider MAY override that with `scope`, or with `@Scope(...)` metadata on the implementation class.
- A module MUST declare cross-module visibility through `imports` and `exports`.
- A module MAY export its own provider tokens.
- A module MAY re-export tokens exported by an imported module.
- A module MUST NOT export a token that is neither local nor re-exported from an imported module.
- A module marked with `@Module({ global: true })` or `global: true` makes its exported tokens visible without direct imports. Non-exported providers remain private.

`@Module()` and `@Module(undefined)` use `{}`: they register a module, preserve earlier partial
metadata and `@Module({ global: true })` regardless of decorator order, and increment the module metadata version.
They do not infer providers or injections and are not equivalent to leaving a class undecorated.
See [Public Decorator Defaults](../reference/decorator-defaults.md).

## Injection Rules

- fluo uses explicit token-based injection. Constructor resolution MUST use declared tokens, not emitted type metadata.
- A class or controller with required constructor parameters MUST provide matching class-level `@Inject(...)` metadata unless the provider object supplies `inject` explicitly.
- `@Inject(...)` tokens MUST cover every required constructor parameter. Missing entries fail module-graph validation with `ModuleInjectionMetadataError`.
- `@Inject()` with no tokens records an explicit empty override and clears inherited constructor token metadata.
- Constructor tokens MAY be classes, strings, symbols, `ForwardRef.create(...)` wrappers, or `Optional.create(...)` wrappers.
- `ForwardRef.create(...)` wraps one token whose value is not defined at decoration time because of declaration order; it does not make true constructor cycles resolvable.
- `Optional.create(token)` wraps one dependency token as optional. A missing optional token resolves to `undefined` instead of throwing.
- A provider or controller MAY inject tokens that are local to the current module.
- A provider or controller MAY inject tokens exported by directly imported modules.
- A provider or controller MAY inject tokens exported by global modules.
- A provider or controller MUST NOT inject a token that is not local, not exported by an imported module, and not visible through a global module. That failure raises `ModuleVisibilityError` during bootstrap.

## Scope Model

| Scope | Registration rule | Resolution rule |
| --- | --- | --- |
| `singleton` | Default for class, value, alias, and factory providers unless overridden. | One instance is shared from the root container cache. When the request container that owns an existing-token `override()` resolves that token directly, it caches the replacement in its own request cache instead. |
| `request` | Declared with `@Scope('request')` or `scope: 'request'`. | One instance is created per request container created by `createRequestScope()`. |
| `transient` | Declared with `@Scope('transient')` or `scope: 'transient'`. | A new instance is created for each resolution. |

- A request-scoped provider MUST be resolved from a request container. Resolving it from the root container raises `RequestScopeResolutionError`.
- A singleton provider MUST NOT depend on a request-scoped provider. That mismatch raises `ScopeMismatchError`.
- A request-scope container MUST NOT use `register()` to introduce a singleton provider or use `override()` to introduce a singleton provider for a token that is not already visible. Root-level singleton registration happens before request scopes are created.
- A request-scope container MAY use `override()` to replace a token already visible through its scope chain for that request. When the replacement is a default-scope, non-alias provider, it is cached in the request cache of the nearest request-scope ancestor that owns the override; resolutions initiated directly by that owner and by nested request-scope descendants share it, and the root singleton cache remains unchanged. Request-scoped, transient, and alias replacements retain their ordinary resolution semantics.
- `createRequestScope()` creates a child container that shares the root singleton cache for inherited singleton providers and isolates that child's request-scoped instances.

## Constraints

- fluo MUST NOT rely on `emitDecoratorMetadata` or implicit constructor type reflection for DI resolution.
- Provider tokens MUST be defined when registration metadata is normalized. `null` or `undefined` inject tokens are invalid.
- Circular provider dependency chains fail resolution with `CircularDependencyError`. `ForwardRef.create(...)` only defers declaration-time token lookup; it does not make true constructor cycles resolvable, so those cycles must be removed by refactoring.
- Duplicate registration of the same token inside one container MUST fail unless the replacement is intentional through `container.override(...)`.
- A rejected `container.override(...)` batch MUST NOT change any registration, cached instance, or disposal ownership. The whole batch is validated before the first mutation.
- Duplicate provider tokens across modules are governed at bootstrap by `duplicateProviderPolicy`, with `warn` as the default policy.
- Module visibility is private by default. Cross-module access MUST pass through explicit `exports` and `imports`, or through exports from a global module.
- This rule set covers the current fluo model defined by `@Module(...)`, `@Inject(...)`, `@Scope(...)`, `@fluojs/di`, and the runtime module-graph validator.
