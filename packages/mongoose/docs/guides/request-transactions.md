# Request Transactions

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./request-transactions.ko.md)

`MongooseModule` exports `MongooseConnection`; it does not provide a request transaction interceptor. Keep a request-wide boundary application-owned at the same interceptor position and call `MongooseConnection.requestTransaction(...)` explicitly with the request `AbortSignal`.

```ts
import { Inject } from '@fluojs/core';
import type { CallHandler, Interceptor, InterceptorContext } from '@fluojs/http';
import { MongooseConnection } from '@fluojs/mongoose';

@Inject(MongooseConnection)
export class RequestTransactionBoundary implements Interceptor {
  constructor(private readonly mongoose: MongooseConnection) {}

  intercept(context: InterceptorContext, next: CallHandler) {
    return this.mongoose.requestTransaction(
      () => next.handle(),
      context.requestContext.request.signal,
    );
  }
}
```

Use service-layer `@Transaction()` for business operations. Nested `requestTransaction(...)` calls reuse an ambient transaction/session, and shutdown waits for active request transactions before running `dispose(connection)`.
