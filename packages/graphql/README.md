# @fluojs/graphql

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Decorator-based GraphQL integration for fluo. Built on **GraphQL Yoga**, it provides a high-performance, specification-compliant GraphQL execution pipeline with deep DI integration and first-party DataLoader support.

<a id="when-to-use"></a>

## Overview

- When building type-safe GraphQL APIs using TypeScript decorators (**Code-first**).
- When integrating an existing executable `GraphQLSchema` object into a fluo application.
- When you need seamless dependency injection within GraphQL resolvers, including request-scoped providers.
- When performing efficient data fetching using GraphQL-operation-scoped **DataLoader** patterns.

## Installation

```bash
pnpm add @fluojs/graphql graphql graphql-yoga
```

`@fluojs/graphql` includes `ws@^8.21.0` for optional GraphQL-over-WebSocket subscriptions. Refresh the application lockfile when upgrading so the patched package-owned WebSocket runtime is installed; applications do not need to add `ws` directly unless they import it themselves.

The package requires `graphql-yoga@^5.24.5` with patched GraphQL Tools dependencies (`@graphql-tools/utils` >=12.0.1) and `graphql@^16.13.1`. Refresh the application lockfile when upgrading; no workspace-only overrides are required. Existing module registration, resolvers, and subscription APIs remain compatible.

The verified runtime for `@fluojs/graphql` is Node.js `^24.11.0 || ^26.0.0`. The package does not declare a package-wide `engines.node` constraint. Bun, Deno, and Cloudflare Workers remain unsupported.

Importing the package and registering `GraphqlModule` do not load the WebSocket transport. At bootstrap, the package imports the mutable GraphQL helper directly instead of using `node:module`. Only enabled WebSocket subscriptions load `graphql-ws` and `ws` and require a Node HTTP/S adapter with upgrade support.

## Quick Start

The first async registration block is a fragment replacing the registration portion of the complete HTTP example below. Keep the `Module` and `GraphqlModule` imports and an already-declared `HelloResolver` in scope. For the complete example, also install `@fluojs/core`, `@fluojs/runtime`, and `@fluojs/platform-nodejs` directly and apply the decorator configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md).

Register `GraphqlModule.forRoot(...)` and define a resolver using standard decorators. Use
`GraphqlModule.forRootAsync({ inject, useFactory })` when module options must be resolved from
explicit application-graph dependencies before GraphQL registration.

`forRootAsync(...)` resolves its factory once per application context before the GraphQL lifecycle
starts. It supports only explicit `inject` tokens and `useFactory`; NestJS-style `imports`,
`useClass`, `useExisting`, and implicit discovery are rejected.

```typescript
class GraphqlSettings {
  graphiql = true;
}

@Module({
  imports: [
    GraphqlModule.forRootAsync({
      inject: [GraphqlSettings],
      useFactory: async (settings) => ({
        graphiql: settings.graphiql,
      }),
    }),
  ],
  providers: [GraphqlSettings, HelloResolver],
})
export class AppModule {}
```

This Quick Start demonstrates async registration without a separate example application.
Register resolver classes in the application module's `providers`. The optional `resolvers`
array is only an allowlist for already registered resolver providers; omit it or pass `[]` to
discover every registered resolver.

You can also pass an executable `GraphQLSchema` via `schema` when you want schema-first integration instead of code-first resolver discovery.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { Module } from '@fluojs/core';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
import { GraphqlModule, Query, Resolver, Arg } from '@fluojs/graphql';

class HelloInput {
  @Arg('name')
  name = '';
}

@Resolver()
class HelloResolver {
  @Query({ input: HelloInput })
  hello(input: HelloInput): string {
    return `Hello, ${input.name}!`;
  }
}

@Module({
  imports: [
    GraphqlModule.forRoot()
  ],
  providers: [HelloResolver]
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();
// curl -X POST http://localhost:3000/graphql \
//   -H "Content-Type: application/json" \
//   -d '{"query": "{ hello(name: \"fluo\") }"}'
```

Migrating from NestJS? Read the [NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.md#graphql-migration-boundaries) before porting resolver authorization, schema nullability, scopes, or subscriptions.

## Core APIs

`GraphqlModule.forRoot` · `Resolver` · `Args` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Use `@Args()`, `@Parent()` and `@Context()` on methods with zero-based indexes, not on parameters.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="core-capabilities"></a><a id="code-first-resolvers"></a><a id="object-field-resolvers"></a>[Code-first Resolvers](./docs/guides/resolvers.md)
- <a id="graphql-operation-scoped-dataloaders"></a>[GraphQL-Operation-Scoped DataLoaders](./docs/guides/data-loaders.md)
- <a id="operational-guardrails"></a>[Operational Guardrails](./docs/reference/operations.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="resolver-lifecycle-contracts"></a><a id="protocol-support"></a>[Resolver Lifecycle Contracts](./docs/concepts/lifecycle.md)

## Related Packages

- `@fluojs/core`: Core DI and module system.
- `@fluojs/http`: Underlying HTTP abstraction.
- `@fluojs/validation`: Integrated DTO validation for GraphQL inputs.

<a id="example-sources"></a>

## Examples

- `../../integration-apps/graphql/README.md`: Official runnable application for module registration, resolver discovery, operation-scoped DataLoader use, and an SSE subscription.
- `packages/graphql/src/module.test.ts`: Integration tests and usage examples for module registration, resolver execution, request-scoped containers, subscriptions, and guardrail defaults.
- `packages/graphql/src/field-resolver-input.test.ts`: Executable HTTP, request-scope, validation, scalar/list argument, subscription, and binding-collision coverage for object field DTO inputs.
- `packages/graphql/src/runtime-support.test.ts`: Checks that the package omits `engines.node` and its mandatory dependencies allow the supported Node.js range.
- `packages/graphql/field-resolver-rfc.md`: Implemented contract and follow-up boundaries for object field resolvers.
