# Decorator Compiler Wiring

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./decorators.ko.md)

`withFluoNextBackend()` adds the adapter's packaged loader to the server-side
Turbopack `*.ts` rule for application files, excluding browser and dependency
files. The loader applies the same Babel TC39 decorators
`2023-11` transform used by `@fluojs/vite` and returns JavaScript to Turbopack.
The removed `allowDeclareFields` preset option is never passed; declaration-only
and decorated fields keep their handling with Babel 8.
The packaged Next adapter declares Babel 8 dependencies
(`@babel/core ^8.0.6`, `@babel/plugin-proposal-decorators ^8.0.2`, and
`@babel/preset-typescript ^8.0.1`).

The packaged compiler integration supports Turbopack only, not webpack.
Keep decorated backend declarations in `.ts` files; the helper does not add
a `.tsx` rule. See the [compiler tooling table](../../../../docs/reference/toolchain-contract-matrix.md#build-configuration).

The Vite plugin itself cannot be inserted into Next.js because Vite and
Turbopack have different plugin contracts. The shared compiler recipe is the
reusable part; the adapter provides the Next-specific loader and config object.

Existing `turbopack` options, aliases, and rules are preserved. When an
application already has a `*.ts` rule, the Fluo decorator rule is appended.
The helper returns a new configuration object and does not mutate its input.

Applications with both a backend and client stores can declare compiler scope
and output path preservation in the second argument. This example assumes
decorated declarations and DTOs live under `src/backend/`.

```typescript
import {
  type FluoNextBackendOptions,
  withFluoNextBackend,
} from '@fluojs/platform-nextjs/next-config';

const backend = {
  include: 'src/backend/**',
  exclude: '**/*.test.ts',
  preserveModulePaths: true,
} satisfies FluoNextBackendOptions;

export default withFluoNextBackend({}, backend);
```

| Option | Default | Contract |
| --- | --- | --- |
| `include` | Omitted | Restrict eligible paths with a Turbopack path glob or `RegExp`. |
| `exclude` | Omitted | Exclude paths with a Turbopack path glob or `RegExp`. Both it and `include` apply. |
| `preserveModulePaths` | `false` | When `true`, omit `as: '*.js'` to retain the original `.ts` module path. |

Turbopack applies path conditions to project-relative paths under
`turbopack.root` (the Next project by default). The helper does not evaluate
patterns itself. `include`/`exclude` augment the existing
server/application/content conditions; they cannot re-include browser or foreign
dependency files. The existing content condition matches `@` followed by a word
character, so imports and comments can match without decorators. Client-module
SSR is not a browser compilation; declare its boundary with `include` or
`exclude`. The helper does not change the scope of existing user rules.

Omitting the options preserves the existing broad `*.ts` selection and
`as: '*.js'` output rule. With path preservation, the same Babel JavaScript
output is parsed under its original TypeScript filename; no version-specific
`type: 'ecmascript'` option is forced. Include every backend declaration and DTO:
decorated files outside the scope may not work without their own compiler
configuration. Compiler errors propagate through Next dev/build.

In the real Next 16.3.4 fixture, the legacy helper resolves the client store SSR
import as `./store.ts.js`, failing dev GET `/` and the production build.
Scope restriction and path preservation are independent opt-ins. See the
[real Next fixture](../../e2e/README.md) for reproduction and version-specific
verification commands within the supported range.
