# 요청 전체 컨트롤러 경계

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./request-transactions.md)

비즈니스 작업에는 서비스 레벨 `@Transaction()`을 우선 사용하세요. 전체 요청을 하나의 transaction으로 감싸던 NestJS controller/interceptor 패턴을 마이그레이션해야 한다면 controller, route adapter, request orchestration 경계에서 `DrizzleDatabase.requestTransaction(...)`을 명시적으로 호출하고 가능한 경우 request `AbortSignal`을 전달하세요.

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

`DrizzleDatabase.requestTransaction(...)`은 명시적인 request-wide boundary입니다. 일반적인 비즈니스 원자성은 서비스 `@Transaction()` 메서드에 두고, 전체 request 작업을 하나의 transaction으로 묶어야 하는 드문 controller-level 경우에만 사용하세요. shutdown과 client cancellation이 boundary를 정리할 수 있도록 request `AbortSignal`을 직접 전달하세요.
