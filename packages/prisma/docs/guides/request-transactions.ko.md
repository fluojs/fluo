# 요청 트랜잭션 경계

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./request-transactions.md)

비즈니스 작업에는 서비스 계층 `@Transaction()`을 사용하세요. 전체 요청에 하나의 트랜잭션이 정말 필요하면 애플리케이션 코드가 명시적인 `PrismaService.requestTransaction(...)` 경계를 소유하고 request `AbortSignal`을 전달합니다. 제거된 `PrismaTransactionInterceptor`에는 대체 export가 없으므로 기존 `@UseInterceptors(PrismaTransactionInterceptor)` 사용을 이 애플리케이션 소유 경계로 마이그레이션하세요.

facade와 interceptor 마이그레이션 세부 사항은 [Prisma 등록 마이그레이션](../../../../docs/getting-started/migrate-prisma-registration.ko.md)을 참고하세요.

요청 전체 원자성이 정말 필요한 경우에는 application code에서 boundary와 cancellation input을 명시적으로 드러내세요.
이 controller fragment는 애플리케이션의 `./orders.service`가 `checkout(input: { readonly orderId: string })` 비동기 메서드를 제공한다고 가정합니다. `@RequestDto(CheckoutInput)`과 `@FromBody('orderId')`가 요청 본문을 첫 번째 인자에 바인딩합니다.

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

이는 서비스 `@Transaction()`을 대체하는 방식이 아니라 요청 경계 패턴입니다. 요청 전체 트랜잭션은 HTTP 작업 전체에서 데이터베이스 lock을 유지할 수 있으므로 boundary를 짧고 명시적으로 유지하세요. 기존 전역 route interceptor에는 같은 `requestTransaction(() => next.handle(), context.requestContext.request.signal)` 호출을 애플리케이션 소유 interceptor provider에 두세요.
