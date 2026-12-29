# Request-Wide Controller Boundaries

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./request-transactions.ko.md)

Prefer service-level `@Transaction()` for business operations. If you are migrating a NestJS controller/interceptor pattern where an entire request must be transactional, call `DrizzleDatabase.requestTransaction(...)` explicitly at the controller, route adapter, or request orchestration boundary and pass the request `AbortSignal` when one is available:

```ts
import { Inject } from '@fluojs/core';
import { Controller, Post, type RequestContext } from '@fluojs/http';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { CheckoutService } from './checkout.service';

type AppDatabase = ReturnType<typeof drizzle>;

@Controller('/checkout')
@Inject(DrizzleDatabase, CheckoutService)
export class CheckoutController {
  constructor(
    private readonly db: DrizzleDatabase<AppDatabase>,
    private readonly checkout: CheckoutService,
  ) {}

  @Post()
  create(input: CheckoutInput, context: RequestContext) {
    return this.db.requestTransaction(
      () => this.checkout.createOrder(input),
      context.request.signal,
    );
  }
}
```

`DrizzleDatabase.requestTransaction(...)` is the explicit request-wide boundary. Move business transaction boundaries to services, and use it only for the rare controller-level case where all request work, rather than one service method, must share a transaction. Pass the request `AbortSignal` directly so shutdown and client cancellation can settle the boundary.
