# Hosting an HTTP application in Next.js

[한국어](./nextjs-hosting.ko.md)

Next.js owns the socket. In `src/backend.ts`, bind the Fluo dispatcher to an adapter before exposing it to the router:

```ts
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app';

export const nextAdapter = NextHttpApplicationAdapter.create();
const app = await FluoFactory.create(AppModule, { adapter: nextAdapter });
await app.listen();
```

In `app/api/[[...path]]/route.ts`, load the backend on the first request. Import the handler from the App Router subpath, not the package root:

```ts
import { createNextAppRouterHandler } from '@fluojs/platform-nextjs/app-router';

export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } =
  createNextAppRouterHandler(() => import('../../../src/backend').then(({ nextAdapter }) => nextAdapter));
```

See the [adapter documentation](../../packages/platform-nextjs/docs/README.md) for Pages Router, supported runtimes, and compiler configuration.
