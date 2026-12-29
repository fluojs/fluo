# 요청 트랜잭션

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./request-transactions.md)

`MongooseModule`은 `MongooseConnection`을 export하며 request transaction interceptor는 제공하지 않습니다. request-wide boundary는 같은 interceptor 위치에서 애플리케이션이 소유하고 request `AbortSignal`과 함께 `MongooseConnection.requestTransaction(...)`을 명시적으로 호출하세요.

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

비즈니스 작업에는 서비스 계층 `@Transaction()`을 사용하세요. 중첩 `requestTransaction(...)` 호출은 ambient transaction/session을 재사용하며, shutdown은 `dispose(connection)` 전에 활성 request transaction이 settle될 때까지 기다립니다.
