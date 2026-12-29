# CORS Configuration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./configuration.ko.md)

CORS is handled via bootstrap options. fluo manages the underlying CORS logic rather than relying on a separate Fastify plugin.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
// Simple origin string
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: 'https://my-frontend.com',
  logger: createConsoleApplicationLogger(),
});

// Fine-grained control
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: {
    origin: ['https://a.com', 'https://b.com'],
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
  },
  logger: createConsoleApplicationLogger(),
});

// Explicitly disabled
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  cors: false,
  logger: createConsoleApplicationLogger(),
});
```

## Global Prefix
Configure a global routing prefix and exclude specific paths like health checks.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  globalPrefix: '/api',
  globalPrefixExclude: ['/health'],
  logger: createConsoleApplicationLogger(),
});
```

## Logging
The native Fastify logger is disabled. Factory defaults to the portable logger. Pass `logger: createConsoleApplicationLogger()` for Node console output, or a custom `ApplicationLogger` when a host or test needs to capture diagnostics.

## Middleware
You can register runtime-level middleware that runs before the request reaches the handlers. Note that these are standard `MiddlewareLike` functions, not Fastify-specific plugins.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    port: 3000,
  }),
  middleware: [myCustomMiddleware],
  logger: createConsoleApplicationLogger(),
});
```
