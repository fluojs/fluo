# Standard decorators with TC39 decorator support

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./decorators.ko.md)

<a id="key-capabilities"></a>

fluo uses TC39 standard decorators. You do not need `experimentalDecorators: true` or `emitDecoratorMetadata: true` to use `@Module`, `@Inject`, or `@Scope`. Global visibility is a `Module` option, not another decorator.

Core metadata is written through fluo-owned stores and TC39 `Symbol.metadata` integration points, never through `reflect-metadata` or compiler-emitted design types. Importing `@fluojs/core` does not install a global `Symbol.metadata` polyfill. Fluo's built-in decorators keep working through framework-owned stores, but a custom standard decorator that reads `context.metadata` needs `Symbol.metadata` before its decorated module is evaluated.

Use the side-effect-only preload entry before every static import that can evaluate decorated declarations:

```ts
import '@fluojs/core/metadata-preload';
import './bootstrap.js';
```

`ensureMetadataSymbol()` remains available when an application must dynamically control loading. Calling it in an ordinary bootstrap module after a static decorated import is too late, because ESM evaluates the static import graph before running the bootstrap module body.

### Empty module metadata

`@Module()` and `@Module(undefined)` are shorthand for `@Module({})`. They still register
module metadata, preserve previously declared partial fields and `@Module({ global: true })` in either
order, and advance the metadata version. An undecorated class is different.
