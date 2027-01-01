# Registering a GraphQL service

[한국어](./graphql-registration.ko.md)

`@fluojs/graphql` targets Node.js `^24.11.0 || ^26.0.0`. Bun, Deno and Workers are not supported GraphQL hosts.

### Resolving Module Options Asynchronously

Use `GraphqlModule.forRootAsync` with `inject` and `useFactory` to resolve options from the application graph. NestJS dynamic module `imports`, `useClass`, and `useExisting` are not supported.

### NestJS Migration Boundaries

<!-- fluo:graphql-nestjs-migration: principal=before-graphql; connection-params=untrusted-record; endpoint=fixed-/graphql; nest-path-option=unsupported; root-signature=input-context; decorator-targets=public-instance; private-static-targets=rejected; output-nullability=explicit; root-default=nullable; root-required=nullable-false; arg-nullability=nullable; resolver-scope=request; operation-disposal=completion-or-disconnect; async-iterable-cleanup=application-owned; field-resolver=code-first; schema-first-field-resolver=unsupported; nest-dynamic-module=unsupported; parameter-decorators=unsupported -->

Authenticate before `/graphql`; subscription connection parameters are untrusted. Use public instance methods for code-first field resolvers. `@FieldResolver({ input: ArgsDto })` declares the input type; `@Parent`, `@Context`, and `@Args` are method bindings, not parameter decorators. Release application-owned async iterables on completion or disconnect. See the [migration table](../getting-started/migrate-from-nestjs.md#graphql-migration-boundaries).
