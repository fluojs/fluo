# @fluojs/serialization

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Class-based response serialization and output shaping for fluo with decorator-aware recursive object walking.

<a id="when-to-use"></a>

## Overview

- when you need output DTOs to expose only a controlled subset of fields
- when sensitive values such as password hashes or internal identifiers must never leave the response boundary
- when response data needs lightweight synchronous transforms during serialization
- when you want an HTTP interceptor to apply the same serialization rules automatically

## Installation

```bash
pnpm add @fluojs/serialization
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

## Core APIs

`serialize` · `Expose` · `Transform` · `SerializerInterceptor` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

`serialize()` does not convert every leaf to a JSON primitive. Check non-JSON values before sending a response.

## Decorator Metadata Preload

`@fluojs/serialization` does not install `Symbol.metadata` as an import side effect. When your target runtime does not provide it natively, install it before importing any module that evaluates classes decorated with `@Expose()`, `@Exclude()`, or `@Transform()`:

```ts
// preload.ts — configure this as the application entrypoint
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="common-patterns"></a><a id="expose-only-output-dtos"></a><a id="value-transforms"></a><a id="http-response-shaping-with-an-interceptor"></a>[Expose-only output DTOs](./docs/guides/dto.md)
- <a id="public-api-overview"></a>[Public API](./docs/reference/api.md)
- <a id="cycle-safe-serialization"></a><a id="inherited-decorator-contracts"></a><a id="plain-object-safety"></a><a id="non-json-leaf-values"></a>[Cycle-safe serialization](./docs/concepts/serialization.md)

## Related Packages

- `@fluojs/http`: applies `SerializerInterceptor` to HTTP handlers
- `@fluojs/validation`: handles input-side DTO materialization and validation

<a id="example-sources"></a>

## Examples

- `packages/serialization/src/serialize.test.ts`
- `packages/serialization/src/serializer-interceptor.test.ts`
