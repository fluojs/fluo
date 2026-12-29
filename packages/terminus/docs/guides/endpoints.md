# Endpoint Middleware

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./endpoints.ko.md)

Use class-based `endpointMiddleware` to protect only Terminus-generated endpoints. Classes resolve through DI and run in declaration order for both `/health` and `/ready`; omitting the option preserves the default unprotected behavior. Custom `path` values are normalized before the middleware route match.

```typescript
import { ForbiddenException, type MiddlewareContext, type Next } from '@fluojs/http';

class HealthProbeAuthMiddleware {
  async handle(context: MiddlewareContext, next: Next): Promise<void> {
    if (context.request.headers['x-health-token'] !== 'secret-token') {
      throw new ForbiddenException('Health endpoints require x-health-token.');
    }

    await next();
  }
}

TerminusModule.forRoot({
  endpointMiddleware: [HealthProbeAuthMiddleware],
  path: '/internal/',
});
```

The middleware above runs for normalized `/internal/health` and `/internal/ready` routes, not for unrelated application routes.

## Readiness Participation

Every indicator participates in both `/health` and `/ready` by default. Set `readiness: false` when a dependency must remain visible in `/health` but must not remove an otherwise ready instance from rotation.

```typescript
TerminusModule.forRoot({
  indicators: [
    HttpHealthIndicator.create({
      key: 'search',
      readiness: false,
      url: 'https://search.example.com/health',
    }),
    MemoryHealthIndicator.create({ key: 'memory', heapUsedThresholdRatio: 0.9 }),
  ],
});
```

If `search` reports `down`, `/health` returns `503` with its diagnostic while `/ready` continues to evaluate `memory`, custom `readinessChecks`, and platform readiness. A failing indicator whose `readiness` is omitted or `true` continues to make both endpoints unavailable.
