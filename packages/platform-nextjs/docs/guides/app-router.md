# App Router

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./app-router.ko.md)

Add one optional catch-all Route Handler:

```typescript
// app/api/[[...path]]/route.ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';

export const {
  GET,
  POST,
  PUT,
  PATCH,
  DELETE,
  HEAD,
  OPTIONS,
} = createNextAppRouterHandler(() =>
  import('../../../src/backend').then(({ nextAdapter }) => nextAdapter),
);
```

Next.js still discovers one filesystem route. Fluo owns decorator metadata,
route matching, module bootstrap, dependency injection, request scope, body
parsing, errors, and controller dispatch behind that facade. Route Handlers
default to the Node.js runtime that Fluo backends require, so no `runtime`
override is needed.
