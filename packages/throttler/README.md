# @fluojs/throttler

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Decorator-based rate limiting for fluo applications with in-memory and Redis store adapters.

<a id="when-to-use"></a>

## Overview

- To prevent brute-force attacks on sensitive endpoints (e.g., login, registration).
- To protect your API from being overwhelmed by too many requests from a single client.
- To implement usage quotas or tiered rate limits for different types of users.
- When you need a simple way to apply rate limits using decorators on controllers or methods.

## Installation

`@fluojs/throttler` supports Node.js `^24.11.0 || ^26.0.0` but omits `engines.node` for the shared in-memory guard/store path. Redis mode retains the selected client's runtime requirements. Per-process state is not durable or shared between Worker isolates; metadata omission does not change that limitation.

```bash
npm install @fluojs/throttler
```

## Quick Start

This controller/module fragment belongs in an existing HTTP app. Retain the decorator/entrypoint configuration from [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.md). The module below registers the declared `AuthController` in `controllers`.

Register the `ThrottlerModule`, wire `ThrottlerGuard` with `@UseGuards(...)`, and apply the `Throttle` decorator to controllers or methods that need route-specific limits.

```typescript
import { Module } from '@fluojs/core';
import { ThrottlerGuard, ThrottlerModule, Throttle, SkipThrottle } from '@fluojs/throttler';
import { Controller, Post, UseGuards } from '@fluojs/http';

@Controller('/auth')
@UseGuards(ThrottlerGuard)
class AuthController {
  @Post('/login')
  @Throttle({ ttl: 60, limit: 5 }) // Override: 5 requests per minute
  login() {
    return { success: true };
  }

  @Post('/public-info')
  @SkipThrottle() // Bypass throttling
  getInfo() {
    return { info: '...' };
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      ttl: 60,   // 60 seconds
      limit: 10, // 10 requests
    }),
  ],
  controllers: [AuthController],
})
class AppModule {}
```

## Core APIs

`ThrottlerModule.forRoot` · `ThrottlerGuard` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

The default identity source is the socket’s `remoteAddress`. Configure `trustProxy` only for trusted proxies.

## Compatible service copies

`ThrottlerGuard` supports compatible-copy class injection; throttler options remain isolated.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="redis-storage"></a>[Redis Storage](./docs/guides/redis.md)
- <a id="custom-key-generation"></a>[Custom Key Generation](./docs/guides/keys.md)
- <a id="nestjs-migration-boundaries"></a>[NestJS Migration Boundaries](./docs/guides/nestjs-migration.md)
- <a id="public-api-overview"></a><a id="modules"></a><a id="decorators"></a><a id="guards"></a><a id="stores"></a><a id="status-and-diagnostics"></a>[Public API](./docs/reference/api.md)

## Related Packages

- `@fluojs/http`: Required for HTTP context and Exception handling.
- `@fluojs/redis`: Official Redis client integration for `RedisThrottlerStore`; `ioredis` and compatible structural clients are also supported.

<a id="example-sources"></a>

## Examples

- `packages/throttler/src/module.test.ts`: Tests for module configuration, decorator overrides, and HTTP guard integration through `Test.createApp(...)`.
- `packages/throttler/src/guard.ts`: The core logic for request throttling and header management.
- `packages/throttler/src/redis-store.test.ts`: Redis store contract and server-time behavior.
- `packages/throttler/src/status.test.ts`: Status and diagnostic helper behavior.
