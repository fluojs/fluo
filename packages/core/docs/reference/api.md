# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

[`@fluojs/diagnostics`](../../../diagnostics/README.md) owns shared graph/trace/live/timing data declarations. Existing Studio type imports from `@fluojs/core/internal` remain as re-exports. New data-only consumers should use diagnostics; metadata execution remains in core. [Import migration](../../../../docs/getting-started/migrate-diagnostics.md) is optional.

For the breaking declaration changes, follow the
[Core and DI migration guide](../../../../docs/getting-started/migrate-core-di-declarations.md).
`Module({ global: true })` replaces `Global`; injection is variadic only. Existing
token arrays must be spread. Scope values are literals.

Own and effective metadata reads are deliberately different: `getOwnClassDiMetadata`
returns only the class's own record, while `getClassDiMetadata` and
`getInheritedClassDiMetadata` apply base-to-leaf overrides, including an explicit
empty inject list. Module metadata stays class-local. On the request-pipeline seam,
`getOwnConstructorRequestPipelineMetadataBag` reads only the constructor's own bag;
`getRequestPipelineMetadataBag` includes inherited keys. These reader distinctions,
frozen snapshots, and write-version invalidation are not alternate authoring APIs.

The root package also re-exports the transaction-boundary primitives owned by
`@fluojs/persistence` and shared by
`@fluojs/prisma`, `@fluojs/drizzle`, and `@fluojs/mongoose`. Import
`AfterCommitCallback`, `TransactionBoundaryOptions`, `AfterCommitCapabilityError`,
`AfterCommitError`, `TransactionRollbackCapabilityError`,
`TransactionRollbackOnlyError`, and `TransactionRollbackUnconfirmedError` from
`@fluojs/core` for existing callers, or use the canonical `@fluojs/persistence` import. Each ORM root
re-exports these same values and types, so `instanceof` is stable across imports.
Concrete driver rollback observers and Mongoose `AfterCommitCleanupError` remain
driver-owned; common observation declarations live in persistence.
See the [optional import migration](../../../../docs/getting-started/migrate-persistence-contracts.md).

- **Decorators**: `Module`, `Inject`, `Scope`
- **Errors**: `FluoError`, `InvariantError`, `FluoCodeError`, `FluoErrorOptions`, `formatTokenName`, `AfterCommitCapabilityError`, `AfterCommitError`, `TransactionRollbackCapabilityError`, `TransactionRollbackOnlyError`, `TransactionRollbackUnconfirmedError`
- **Metadata runtime**: `ensureMetadataSymbol`, `getModuleMetadata`
- **Typed public token**: `publicToken<T>(namespace)`, `PublicToken<T>`
- **Types**: `Constructor<T>`, `Token<T>`, `InjectionToken<T>`, `ForwardRefToken<T>`, `OptionalInjectToken<T>`, `MaybePromise<T>`, `AsyncModuleOptions`, `MetadataPropertyKey`, `MetadataSource`, `AfterCommitCallback`, `TransactionBoundaryOptions<T>`
- **Lifecycle hook types**: `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`, `LifecycleHooks`
- **Request-pipeline integration seam**: DTO validation/binding metadata helpers plus standard decorator metadata-bag readers via `@fluojs/core/request-pipeline`
- **Internal subpath**: broader metadata helpers, controller/route helpers, injection helpers, and clone utilities via `@fluojs/core/internal`
