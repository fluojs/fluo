# Router and Path Decorators

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./decorators.ko.md)

`@Path()` and `@Path(undefined)` use `''`, so `@Router('/cats')` serves GET `/cats`
and `@Router()` serves GET `/`. An explicit `'/'` has the same effective route but a
different raw path and never escapes the prefix. Omitted options leave the React metadata's
`options` property absent; `Path(undefined, options)` still records explicit options.
HTTP, React, and inspection metadata keep their existing contracts, including route conflicts
and grammar rejection. `PageLayout`, `SuspenseFallback`, and `PageMetadata` still require values.

`@Router(basePath)` marks a class as a React router and writes HTTP controller metadata equivalent
to `@Controller(basePath)`. It also stores React router marker metadata readable through
`getReactRouterMetadata(...)` for diagnostics and future rendering integration.

`@Path(path, options?)` marks a method as a React page route and writes HTTP `GET` route metadata
equivalent to `@Get(path)`. It also stores React render metadata readable through
`getReactPathMetadata(...)`. The optional `options` object is metadata only in this phase; it does
not change HTTP matching or dispatch.

```tsx
import { Router, Path } from '@fluojs/react';
import { FromPath, Optional, RequestDto, FromQuery } from '@fluojs/http';

class DashboardEditRequest {
  @FromPath('id')
  id = '';

  @Optional()
  @FromQuery('tab')
  tab?: string;
}

@Router('/dashboard')
class DashboardRouter {
  @Path('/:id/edit')
  @RequestDto(DashboardEditRequest)
  edit(input: DashboardEditRequest) {
    return { page: 'dashboard-edit', input };
  }
}
```

React page paths use the exact `@fluojs/http` route grammar: literal segments and full-segment
`:param` placeholders only. Wildcards, catch-all routes, optional segments, regex-like tokens,
mixed literal/parameter segments such as `user-:id`, and suffix params such as `:id.json` are not
supported.

The [HTTP catch-all route grammar decision](../../../../docs/architecture/http-catch-all-route-grammar.md)
defers wildcard adoption. React does not add its own syntax: page handlers should keep explicit
server routes, and any future catch-all must first become an approved `@fluojs/http` contract.
