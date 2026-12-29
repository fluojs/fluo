# @fluojs/platform-nextjs

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Connect an existing Fluo backend to Next.js App Router Route Handlers or Pages
Router API Routes without replacing Fluo's decorators, modules, factory, or
dependency injection.

## Installation

Supported hosts are Next.js **16.x** (peer `>=16.0.0 <17`) on Node.js
`>=24.11.0 <27` (the Babel 8 compiler toolchain floor), with `@fluojs/runtime`
`>=3.0.0 <4`. Next.js Edge Runtime is
not supported. See the [Node.js support contract](../../docs/reference/node-support.md).

If the application already uses Fluo, add only the adapter:

```bash
pnpm add @fluojs/platform-nextjs
```

For a new Fluo backend inside an existing Next.js application, add the Fluo
packages used by application source as direct dependencies too:

```bash
pnpm add \
  @fluojs/core \
  @fluojs/http \
  @fluojs/runtime \
  @fluojs/platform-nextjs
```

No separate Babel package, loader package, or handwritten decorator options
are required. The adapter ships the Next-specific decorator loader.

<a id="shared-setup"></a>

## Quick Start

Enable the packaged decorator transform while preserving the rest of the
existing Next configuration:

```typescript
// next.config.ts
import { withFluoNextBackend } from '@fluojs/platform-nextjs/next-config';

export default withFluoNextBackend({});
```

Keep the existing decorated Fluo module unchanged:

```typescript
// src/app.module.ts
import { Module } from '@fluojs/core';
import {
  Controller,
  Get,
  HttpCode,
  Post,
  type RequestContext,
} from '@fluojs/http';

@Controller('/api')
class ApiController {
  @Get('/health')
  health() {
    return { status: 'ok' };
  }

  @Post('/echo')
  @HttpCode(201)
  echo(_input: undefined, context: RequestContext) {
    return { body: context.request.body };
  }
}

@Module({ controllers: [ApiController] })
export class AppModule {}
```

Create the adapter, pass it to `FluoFactory`, and start the application exactly
like every other Fluo HTTP platform:

```typescript
// src/backend.ts
import { NextHttpApplicationAdapter } from '@fluojs/platform-nextjs';
import { FluoFactory } from '@fluojs/runtime';

import { AppModule } from './app.module';

export const nextAdapter = NextHttpApplicationAdapter.create();
export const app = await FluoFactory.create(AppModule, {
  adapter: nextAdapter,
});
await app.listen();
```

## Core APIs

`NextHttpApplicationAdapter.create` · `createNextAppRouterHandler` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Use Next.js 16 and Node.js `>=24.11.0 <27`, not Edge. Finish wiring the backend with the App Router or Pages Router guide below.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="app-router"></a>[App Router](./docs/guides/app-router.md)
- <a id="pages-router"></a>[Pages Router](./docs/guides/pages-router.md)
- <a id="fluofactory-integration"></a>[FluoFactory Integration](./docs/guides/factory.md)
- <a id="decorator-compiler-wiring"></a>[Decorator Compiler Wiring](./docs/guides/decorators.md)
- <a id="process-local-application-accessor"></a>[Process-local application accessor](./docs/guides/application-accessor.md)
- <a id="api-migration"></a>[API Migration](./docs/guides/migration.md)
- <a id="development-verification"></a>[Development Verification](./docs/guides/verification.md)
- <a id="head-routing"></a>[HEAD Routing](./docs/reference/head.md)
- <a id="options"></a>[Options](./docs/reference/options.md)
- <a id="runtime-contract"></a>[Runtime Contract](./docs/reference/runtime.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="bounded-body-parsing"></a>[Bounded Body Parsing](./docs/reference/body-parser.md)
- <a id="pipeline-compatibility"></a>[Pipeline Compatibility](./docs/concepts/pipeline.md)
- <a id="lifecycle"></a>[Lifecycle](./docs/concepts/lifecycle.md)
