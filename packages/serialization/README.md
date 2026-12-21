# @fluojs/serialization

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Node.js support is `>=24.0.0 <27`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Class-based response serialization and output shaping for fluo with decorator-aware recursive object walking.

## Table of Contents

- [Installation](#installation)
- [When to Use](#when-to-use)
- [Decorator Metadata Preload](#decorator-metadata-preload)
- [Quick Start](#quick-start)
- [Common Patterns](#common-patterns)
- [Public API Overview](#public-api-overview)
- [Related Packages](#related-packages)
- [Example Sources](#example-sources)

## Installation

```bash
pnpm add @fluojs/serialization
```

## When to Use

- when you need output DTOs to expose only a controlled subset of fields
- when sensitive values such as password hashes or internal identifiers must never leave the response boundary
- when response data needs lightweight synchronous transforms during serialization
- when you want an HTTP interceptor to apply the same serialization rules automatically

## Decorator Metadata Preload

`@fluojs/serialization` does not install `Symbol.metadata` as an import side effect. When your target runtime does not provide it natively, install it before importing any module that evaluates classes decorated with `@Expose()`, `@Exclude()`, or `@Transform()`:

```ts
// preload.ts — configure this as the application entrypoint
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

## Quick Start

```ts
import { Exclude, Expose, Transform, serialize } from '@fluojs/serialization';

class UserEntity {
  @Expose()
  id = '';

  @Expose()
  @Transform((value) => String(value).toUpperCase())
  username = '';

  @Exclude()
  passwordHash = '';
}

const user = Object.assign(new UserEntity(), {
  id: '1',
  username: 'fluo',
  passwordHash: 'secret',
});

console.log(serialize(user));
// { id: '1', username: 'FLUO' }
```

## Common Patterns

### Expose-only output DTOs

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

Preserving the source does not provide decorator shaping for individual events. The dispatcher encodes each event as an SSE frame; the application must explicitly filter payloads before yielding them. For example, use `yield { data: serialize(dto), event: 'updated' }` to produce a safe payload. Iterator acquisition, backpressure, cleanup, and transport completion remain owned by the [HTTP SSE contract](../http/README.md). Source identity is covered in `src/serializer-interceptor.test.ts`; real HTTP frame delivery through provider-registered global and route interceptors is covered in `../runtime/src/application.test.ts`.

### Cycle-safe serialization

The serializer cuts active cyclic references safely instead of recursing forever, so complex object graphs can still be turned into plain response-shaped objects without unbounded recursion. The same reference tracker is shared across class instances, plain objects, arrays, and mixed object-array graphs. Self-referential arrays and object-array cycles are cut at the active back edge, while completed shared references are reused in the serialized graph rather than dropped: if two sibling fields, or an object field and an array entry, point at the same source object, both serialized fields point at the same serialized object. Only a value that is encountered again while it is already being serialized is cut to `undefined`.

### Inherited decorator contracts

Serialization metadata declared on a base class is inherited by derived DTOs. `@Expose()`, `@Exclude()`, and `@Transform()` rules applied to shared base fields still take effect when you serialize subclass instances.
Field decorators target instance fields only. Static applications are ignored, including across inheritance, so they never expose, exclude, or transform a same-named instance field.
Derived decorators own their metadata updates, so overriding a field or class option never changes the later serialization of the base DTO or a sibling DTO.

Class-level `excludeExtraneous` also follows normal inheritance. A derived class with `@Expose()` and no options keeps the nearest inherited setting, so an expose-only base DTO remains expose-only in subclasses. Use `@Expose({ excludeExtraneous: false })` on the derived class only when you intentionally want to re-enable ordinary enumerable fields while still honoring inherited field-level `@Exclude()` metadata.

Undecorated class instances without a callable `toJSON()` are still traversed recursively, so decorated nested descendants are respected even when the parent object has no serialization metadata. An undecorated class instance that defines a callable `toJSON()` is not traversed: it passes through unchanged and the final JSON writer emits its `toJSON()` representation, so decorated descendants reachable only through its fields are not metadata-shaped. Add serialization metadata to such a class (for example `@Expose({ excludeExtraneous: false })`) when you need field-by-field shaping instead.

### Plain-object safety

`serialize()` treats plain objects and null-prototype records as data containers, not decorated class instances. Enumerable symbol keys are serialized, own `__proto__`, `constructor`, and `prototype` keys are treated as data rather than prototype mutations, and objects with custom or unsafe `constructor` fields are walked safely without throwing. A plain object or null-prototype record that has its own callable `toJSON` (enumerable or not) passes through unchanged so the final JSON writer emits its `toJSON()` representation; a non-callable `toJSON` value is serialized as ordinary data.

### Non-JSON leaf values

`serialize()` applies decorator metadata and recursively walks arrays/plain objects, but it does not coerce every leaf into strict JSON types. Opaque built-ins such as `Date`, `Map`, `Set`, `URL`, `URLSearchParams`, `RegExp`, `Error`, `ArrayBuffer`, typed arrays, `WeakMap`, `WeakSet`, `Promise`, `ReadableStream`, and `Blob` pass through unchanged instead of being flattened as DTO-like class instances; `ReadableStream`, `Blob`, and `File` are recognized through the current realm's constructors when available. Built-ins are detected realm-safely through internal brand checks, so values created in another realm (for example through `node:vm`, iframes, or isolated test runners) pass through with reference identity preserved, while ordinary DTOs that only resemble a built-in are still walked as records. Undecorated class instances that define a callable `toJSON()` also pass through unchanged so the final JSON writer applies their own representation (for example money, decimal, or id value objects with private state); classes that carry serialization metadata (`@Expose()`, `@Exclude()`, `@Transform()`, or `excludeExtraneous`) keep metadata-driven shaping even when they define `toJSON()`. Values such as `bigint`, functions, and symbols can also pass through unchanged unless you normalize them with `@Transform(...)` or before writing the final HTTP response.

## Public API Overview

- **Decorators**: `Expose`, `Exclude`, `Transform`
- **Engine**: `serialize(value)` recursively walks class instances, arrays, plain objects, and mixed graphs while preserving opaque built-ins and non-JSON leaf values unless you transform them
- **HTTP integration**: `SerializerInterceptor` serializes ordinary uncommitted handler results and passes through `AsyncIterable` sources on routes with SSE produced metadata; after the response is committed, it returns the value it received from `next.handle()` unchanged, although other interceptors may still transform the chain result
- **Types**: `ExposeClassOptions` is exported from the root entrypoint for class-level `Expose(...)` options, and `TransformFunction` is exported for callbacks passed to `Transform(...)`

`Expose` can be applied to classes and instance fields. `Exclude` and `Transform` apply to instance fields. All three ignore static field applications without throwing; static values remain unchanged and static transform callbacks are not executed.

## Related Packages

- `@fluojs/http`: applies `SerializerInterceptor` to HTTP handlers
- `@fluojs/validation`: handles input-side DTO materialization and validation

## Example Sources

- `packages/serialization/src/serialize.test.ts`
- `packages/serialization/src/serializer-interceptor.test.ts`
