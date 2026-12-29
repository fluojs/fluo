# Optional route paths · Route path contract

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./routing.ko.md)

## Optional route paths

`Get`, `Post`, `Put`, `Patch`, `Delete`, `Options`, `Head`, `All`, `Sse`, and HTTP `Query`
accept omitted or `undefined` paths, meaning `''`. `Route(method)` has the same path default,
but its method remains required. With `@Controller('cats')`, `@Get()` dispatches `GET /cats`;
with `@Controller()`, it dispatches `GET /`. `('/')` resolves to the same route but keeps a
different raw path; it never escapes the controller prefix. Duplicate detection and invalid
path/method rejection are unchanged. These are factories, not bare `@Get` decorators.

`Sse()` preserves GET plus `text/event-stream` and stream lifecycle. `All()` remains a wildcard
and HTTP `Query()` means RFC QUERY, not query-string binding or GraphQL Query. Root and
`@fluojs/http/portable` share these defaults without expanding adapter method support. See the
[complete 165-API reconciliation](../../../../docs/reference/decorator-defaults.md) for unchanged
required arguments such as `HttpCode(status)` and `Header(name, value)`.

## Route path contract

HTTP route decorators such as `@Controller()`, `@Get()`, and `@Post()` accept only:

- literal path segments like `/users` or `/healthz`
- full-segment path params like `/:id` or `/users/:userId/posts/:postId`

Trailing slashes and duplicate slashes are normalized during route mapping, so `//users///:id/` resolves to `/users/:id`.

Route decorators do **not** support wildcard, regex-like, or mixed-segment syntax such as `*`, `?`, `/(.*)`, `user-:id`, or `:id.json`. Wildcard matching remains middleware-only via `forRoutes(AuthMiddleware, '/users/*')`.

Register `forRoutes(AuthMiddleware, '/*')` to run middleware on `/`, `/users`, and `/users/42`
before the handler. `normalizeRoutePattern(...)` preserves the canonical root wildcard `/*`,
including duplicate-slash forms such as `////*`. `matchRoutePattern(...)` normalizes duplicate
and trailing slashes in patterns and paths: `/cats/*` matches `/cats` and `/cats/42`, but
does not match `/cat` or `/cats-other`. Exact patterns such as `/users/` match `/users`,
without matching `/users/42`.

Catch-all route grammar is intentionally deferred. The
[HTTP catch-all route grammar decision](../../../../docs/architecture/http-catch-all-route-grammar.md)
records the evaluated syntaxes, provisional precedence and params shape, OpenAPI limitations,
adapter native fast-path constraints, and the evidence required before this HTTP contract can be
revisited. No syntax described there is active route behavior.

## Custom HTTP method contract

Use `@Query(path)` for RFC `QUERY`, or `@Route(method, path)` for another HTTP extension method such as `PURGE` or WebDAV `PROPFIND`:

```ts
import { Controller, Query, Route } from '@fluojs/http';

@Controller('/operations')
export class OperationsController {
  @Query('/search')
  search() {
    return { method: 'QUERY' };
  }

  @Route('purge', '/cache')
  purgeCache() {
    return { method: 'PURGE' };
  }
}
```

`@Route(...)` accepts a non-empty HTTP token, canonicalizes it to uppercase before metadata registration, and rejects whitespace, separators, control characters, and non-ASCII token characters with `InvalidHttpMethodError`. `ALL` is reserved for the framework-owned `@All(...)` wildcard and is rejected by `@Route(...)`. Method-specific routes, including custom methods, take precedence over `@All(...)`, participate in duplicate detection and route versioning, and use the ordinary DTO binding, validation, guard, interceptor, and response pipeline. Unless status metadata says otherwise, successful `QUERY` and extension-method handlers default to `200`.

Adapter wire support is an explicit portability contract. Supported Node listeners, Fastify and Express wildcard fallbacks, and Bun, Deno, and Cloudflare Workers fetch dispatch execute `QUERY` and representative extension methods without converting them into ordinary methods. Custom methods stay off Bun native `routes` acceleration, while Fastify registers their method names only so its wildcard fallback can receive them; neither path creates a native fluo route handoff. `CONNECT` remains outside ordinary controller-route conformance.

Custom runtime methods do not become OpenAPI Path Item operations automatically. `@fluojs/openapi` continues to accept only its documented standard operation methods, so exclude custom-method descriptors from OpenAPI input or document those endpoints through an application-owned extension.

## Versioning

`createHandlerMapping(...)` supports URI, header, media-type, and custom versioning strategies through `VersioningType` and the `versioning` option. Route registration keeps exact/static matches ahead of fallbacks while preserving registration order for equivalent normalized routes.
