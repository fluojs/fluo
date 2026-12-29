# Process-local application accessor

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./application-accessor.ko.md)

Existing lazy handlers retain one Promise per closure. Choose the root export
`defineNextApplication({ key, load })` only when RSC, auth callbacks, and Route
Handlers must use one application in the same JS process and `globalThis`.
The Node/Next/runtime and decorator compiler prerequisites in Shared Setup remain.

| Field | Contract |
| --- | --- |
| Input | Fixed application-owned string `key`, argument-free async `load` |
| Default | Opt-in; existing lazy helpers are unchanged. Definition does not load |
| Output/order | The first invocation claims the key and stores a Promise before running load. Calls with that key return the exact same Promise |
| Failures | Sync throws and async rejections remain cached. Redefining with another loader retains the first result; there is no automatic retry |
| Ownership | The caller owns bootstrap/listen failure cleanup, consumer drain, `app.close()` or context/container disposal. The accessor registers no signals |
| Reload | HMR evaluation does not replace a live graph. After close, the Promise still yields the closed graph. No reset/evict API; restart the host to apply a new bootstrap |
| Isolation | Different keys, processes, workers, serverless instances, and JS globals are isolated. This is not a distributed singleton or a guarantee of one connection |
| Data | Do not capture request/actor/session data in key or load. Only application resource Promises belong in the global cache; pass request data as method arguments or through request scopes |
| Type/identity | All loaders using one key must agree on application type/contract. There is no runtime shape validation or class-name identity inference |

This file reuses [`src/backend.ts` from Quick Start](../../README.md#quick-start) without each bundle implementing its own
global Promise. Route every shared consumer through the accessor; mixing it with
direct backend imports can bootstrap outside this cache.

```typescript
// src/application.ts
import { defineNextApplication } from '@fluojs/platform-nextjs';

export const getApplication = defineNextApplication({
  key: 'my-blog/application/v1',
  load: () => import('./backend'),
});
```

The route facade obtains its adapter from the same graph.

```typescript
// app/api/[[...path]]/route.ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';
import { getApplication } from '../../../src/application';

export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } =
  createNextAppRouterHandler(() => getApplication().then(({ nextAdapter }) => nextAdapter));
```

Keep service contracts separate from runtime class imports. Import the following
module from the existing `AppModule`. The owning module registers the provider and
alias once each; tokens injected from other modules must be exported.

```typescript
// src/posts-contract.ts
import { publicToken } from '@fluojs/core';

export interface PostsReader { title(): string }
export const POSTS = publicToken<PostsReader>('my-blog/posts/v1');
```

```typescript
// src/posts.module.ts
import { Module } from '@fluojs/core';
import { POSTS, type PostsReader } from './posts-contract';

class PostsService implements PostsReader {
  title() { return 'FluoBlog'; }
}

@Module({
  providers: [PostsService, { provide: POSTS, useExisting: PostsService }],
  exports: [POSTS],
})
export class PostsModule {}
```

Using this application function from RSC or auth callbacks also removes repeated
`container.resolve` calls and runtime class imports.

```typescript
// src/posts.ts
import { getApplication } from './application';
import { POSTS } from './posts-contract';

export async function getPosts() {
  return (await getApplication()).app.container.resolve(POSTS); // Promise<PostsReader>
}
```

Add aliases/exports only for tokens needing a public boundary. Existing class
token providers are not replaced, and distinct constructors with identical names
are not merged. `Symbol.for(...)` + `useExisting` + `resolve<PostsReader>(...)`
remains the valid manual recipe; `publicToken` only adds inference for that symbol.
Every declaration of one namespace must agree on the service contract.
Cyclic initialization in which load awaits its own accessor is unsupported.

[`src/application-accessor.test.ts`](../../src/application-accessor.test.ts) covers concurrency, failure, module evaluation,
and pending/failed/successful close. [`src/application-public-types.test.ts`](../../src/application-public-types.test.ts) compiles
emitted public declarations. [`e2e/next.test.mjs`](../../e2e/next.test.mjs) exercises separate RSC/auth/route
evaluations, overlapping initialization, key/process isolation, request-data
separation, and retained close/failure in an actual Next production build.
