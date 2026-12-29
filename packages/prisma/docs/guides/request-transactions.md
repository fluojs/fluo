# Request Transaction Boundaries

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./request-transactions.ko.md)

Use service-layer `@Transaction()` for business operations. When a complete request truly needs one transaction, application code owns an explicit `PrismaService.requestTransaction(...)` boundary and forwards the request `AbortSignal`. The removed `PrismaTransactionInterceptor` has no replacement export; migrate existing `@UseInterceptors(PrismaTransactionInterceptor)` uses to this application-owned boundary.

See [Migrate Prisma Registration](../../../../docs/getting-started/migrate-prisma-registration.md) for facade and interceptor migration details.

When request-wide atomicity is genuinely required, make the boundary and cancellation input visible in application code:
This controller fragment assumes the application's `./orders.service` provides an async `checkout(input: { readonly orderId: string })` method. `@RequestDto(CheckoutInput)` and `@FromBody('orderId')` bind the request body to the first argument.

```typescript
import { Inject } from '@fluojs/core';
import { Controller, FromBody, Post, RequestDto, type RequestContext } from '@fluojs/http';
import { PrismaService } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';
import { OrdersService } from './orders.service';

class CheckoutInput {
  @FromBody('orderId')
  orderId = '';
}

@Inject(PrismaService, OrdersService)
@Controller('/orders')
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService<PrismaClient>,
    private readonly orders: OrdersService,
  ) {}

  @Post('/checkout')
  @RequestDto(CheckoutInput)
  checkout(input: CheckoutInput, context: RequestContext) {
    const { request } = context;
    return this.prisma.requestTransaction(
      () => this.orders.checkout(input),
      request.signal,
    );
  }
}
```

This is a request-boundary pattern, not a replacement for service `@Transaction()`. A request-wide transaction can hold database locks for the entire HTTP operation, so keep the boundary short and explicit. For an existing global route interceptor, place the same `requestTransaction(() => next.handle(), context.requestContext.request.signal)` call in an application-owned interceptor provider.
