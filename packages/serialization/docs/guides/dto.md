# Expose-only output DTOs

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./dto.ko.md)

<a id="common-patterns"></a>

```ts
import { Expose } from '@fluojs/serialization';

@Expose({ excludeExtraneous: true })
class SecureDto {
  @Expose()
  publicData = 'visible';

  internalData = 'hidden';
}
```

`ExposeClassOptions` is the exported class-level options type accepted by `Expose(...)`. Use `excludeExtraneous: true` when a DTO should emit only instance fields with field-level `@Expose()` metadata. Applying `@Expose()` only to a static field never exposes a same-named instance field or creates an output key.

### Value transforms

```ts
import { Transform } from '@fluojs/serialization';

class ProductDto {
  @Transform((price) => `$${Number(price).toFixed(2)}`)
  price = 0;
}
```

When the same field is decorated in a base class and a derived class, transforms run in declaration order from base to derived.
`TransformFunction` is a synchronous `(value: unknown) => unknown` callback: it receives only the current field value, so use it for value-only transforms rather than async work or access to the DTO, property metadata, or serialization context.

### HTTP response shaping with an interceptor

When `SerializerInterceptor` is passed as a class token to `@UseInterceptors(...)`, it is resolved from the request container. Register it as a provider in the controller's module:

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

The two routes use different response owners:

- **Framework-managed response**: `findAll()` returns while `RequestContext.response` is still uncommitted. `SerializerInterceptor` serializes the returned DTOs, then the runtime response writer commits the result.
- **Handler-owned response**: `exportCsv()` writes the final payload through `RequestContext.response.send(...)`. Once `send(...)`, `redirect(...)`, or a manual streaming helper commits the response, `SerializerInterceptor` bypasses `serialize(...)` and returns the value it received from `next.handle()` unchanged. This guarantee is specific to `SerializerInterceptor`; other interceptors may still transform the chain result. Independently, the dispatcher sees the committed response and skips a second success-response write.

Treat a directly written payload as final: apply any required field filtering or encoding before the commit. Serialization cannot post-process a response after handler/runtime response ownership has been committed.

Managed SSE has a separate source boundary. When a route declares SSE produced metadata through `@Sse(...)` or `@Produces('text/event-stream')` and returns an actual `AsyncIterable`, `SerializerInterceptor` passes the original source object to the dispatcher even while the response is uncommitted. It does not acquire an iterator, consume the source ahead of dispatch, or wrap it in a new iterable, preserving a prototype `Symbol.asyncIterator` and its original receiver. SSE metadata alone does not bypass ordinary DTO serialization for a non-`AsyncIterable` result, and serialization on non-SSE routes is unchanged.

Preserving the source does not provide decorator shaping for individual events. The dispatcher encodes each event as an SSE frame; the application must explicitly filter payloads before yielding them. For example, use `yield { data: serialize(dto), event: 'updated' }` to produce a safe payload. Iterator acquisition, backpressure, cleanup, and transport completion remain owned by the [HTTP SSE contract](../../../http/README.md). Source identity is covered in [`src/serializer-interceptor.test.ts`](../../src/serializer-interceptor.test.ts); real HTTP frame delivery through provider-registered global and route interceptors is covered in [`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts).
