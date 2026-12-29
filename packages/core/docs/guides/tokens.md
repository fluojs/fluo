# Typed public token

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./tokens.ko.md)

`publicToken<T>(namespace)` gives the exact `Symbol.for(namespace)` symbol the
`PublicToken<T>` type. `container.resolve(token)` in `@fluojs/di` infers
`Promise<T>` while existing string/symbol/class `Token<T>` values remain supported.

```ts
import { publicToken } from '@fluojs/core';

export interface PostsReader { title(): string }
export const POSTS = publicToken<PostsReader>('my-blog/posts/v1');
```

The application owns the namespace; every declaration must agree on the service
contract. Use distinct namespaces for different applications and versions for
incompatible contracts. This type is not runtime validation or provider
registration. Declare `{ provide: POSTS, useExisting: PostsService }` in the
owning module. Injection from another module still requires `exports: [POSTS]`
and an import of the owning module. Re-evaluated classes remain distinct
constructors even with identical names; they are never automatically unified.
The existing `Symbol.for(...)` + `useExisting` + explicit `resolve<T>(...)`
recipe remains valid.
