# 노출 전용 출력 DTO

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./dto.md)

<a id="주요-패턴"></a>

```ts
import { Expose } from '@fluojs/serialization';

@Expose({ excludeExtraneous: true })
class SecureDto {
  @Expose()
  publicData = 'visible';

  internalData = 'hidden';
}
```

`ExposeClassOptions`는 `Expose(...)`가 받는 class-level option을 표현하는 export 타입입니다. DTO가 field-level `@Expose()` metadata가 있는 instance field만 내보내야 할 때 `excludeExtraneous: true`를 사용하세요. Static field에만 `@Expose()`를 적용해도 같은 이름의 instance field가 노출되거나 output key가 생성되지 않습니다.

### 값 변환

```ts
import { Transform } from '@fluojs/serialization';

class ProductDto {
  @Transform((price) => `$${Number(price).toFixed(2)}`)
  price = 0;
}
```

같은 필드가 base class와 derived class 모두에서 decorate되면 transform은 base에서 derived 순서로 실행됩니다.
`TransformFunction`은 동기식 `(value: unknown) => unknown` callback입니다. 현재 field value만 전달받으므로 async 작업이나 DTO, property metadata, serialization context 접근이 아니라 value-only transform에 사용하세요.

### HTTP 인터셉터와 함께 사용

`@UseInterceptors(...)`에 `SerializerInterceptor`를 class token으로 전달하면 request container에서 resolve합니다. 컨트롤러의 module에 provider로 등록하세요.

```ts
import { Module } from '@fluojs/core';
import { Controller, Get, type RequestContext, UseInterceptors } from '@fluojs/http';
import { SerializerInterceptor } from '@fluojs/serialization';

@Controller('/users')
@UseInterceptors(SerializerInterceptor)
class UsersController {
  @Get('/')
  findAll() {
    return [new UserEntity()];
  }

  @Get('/export.csv')
  async exportCsv(_input: undefined, context: RequestContext) {
    context.response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    await context.response.send('id,username\n1,fluo');
  }
}

@Module({
  controllers: [UsersController],
  providers: [SerializerInterceptor],
})
class UsersModule {}
```

두 route는 서로 다른 응답 소유자를 사용합니다.

- **Framework-managed response**: `findAll()`은 `RequestContext.response`가 아직 commit되지 않은 상태에서 반환합니다. `SerializerInterceptor`가 반환된 DTO를 직렬화한 뒤 runtime response writer가 결과를 commit합니다.
- **Handler-owned response**: `exportCsv()`는 최종 payload를 `RequestContext.response.send(...)`로 직접 씁니다. `send(...)`, `redirect(...)`, 또는 수동 streaming helper가 response를 commit하면 `SerializerInterceptor`는 `serialize(...)`를 건너뛰고 `next.handle()`에서 받은 값을 그대로 반환합니다. 이 보장은 `SerializerInterceptor`에만 해당하며, 다른 interceptor는 chain 결과를 계속 변환할 수 있습니다. 이와 별개로 dispatcher는 commit된 response를 확인하고 두 번째 success-response write를 건너뜁니다.

직접 쓰는 payload는 최종 결과로 취급하세요. 필요한 field filtering이나 encoding을 commit 전에 적용해야 합니다. Handler/runtime response ownership이 commit된 뒤에는 serialization이 응답을 후처리할 수 없습니다.

관리형 SSE에는 별도의 source 경계가 있습니다. `@Sse(...)` 또는 `@Produces('text/event-stream')`로 SSE produced metadata를 선언한 route가 실제 `AsyncIterable`을 반환하면, response가 아직 commit되지 않았어도 `SerializerInterceptor`는 source 객체를 그대로 dispatcher에 전달합니다. Iterator를 획득하거나 source를 미리 소비하거나 새 iterable로 감싸지 않으므로 prototype의 `Symbol.asyncIterator`와 원래 receiver를 보존합니다. SSE metadata만 있고 결과가 `AsyncIterable`이 아니면 기존 DTO 직렬화를 유지하며, 비SSE route의 직렬화 동작은 바뀌지 않습니다.

Source 보존은 event별 decorator shaping을 제공하지 않습니다. Dispatcher는 각 event를 SSE frame으로 encoding하며, 필요한 payload filtering은 애플리케이션이 yield 전에 명시적으로 적용해야 합니다. 예를 들어 `yield { data: serialize(dto), event: 'updated' }`로 안전한 payload를 만드세요. 관리형 stream의 iterator 획득, backpressure, cleanup 및 transport 종료는 계속 [HTTP SSE 계약](../../../http/README.ko.md)이 소유합니다. Source identity는 [`src/serializer-interceptor.test.ts`](../../src/serializer-interceptor.test.ts), provider를 등록한 global/route interceptor의 실제 HTTP frame 전달은 [`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts)에서 검증합니다.
