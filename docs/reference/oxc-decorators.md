# Standalone Oxc decorators: keep Babel as the default

[한국어](./oxc-decorators.ko.md)

For [#4951](https://github.com/fluojs/fluo/issues/4951) under [#4887](https://github.com/fluojs/fluo/issues/4887), the two transforms agreed on these **explicitly preloaded** cases. This is not a drop-in replacement. The Oxc field output needs a runtime dependency that the Babel output does not. Neither standalone transform supplies Fluo's preload. The [toolchain contract](./toolchain-contract-matrix.md) is unchanged.

## Reproduce

On 2027-01-01 the [probe](../../tooling/governance/oxc-decorators/run.mjs) used framework and compiler inputs from `9d76730a1e68322588e9b562fd282291c5913041` on macOS arm64. From the repository root with frozen dependencies installed (driver Node `24.21.0`, pnpm `12.31.0`, npm `11.19.0`, TypeScript `6.0.2`), run in order:

```sh
pnpm --filter '@fluojs/testing...' --filter '@fluojs/validation...' build
node tooling/governance/oxc-decorators/run.mjs
pnpm exec vitest run --project tooling tooling/babel/babel8-baseline.test.ts --maxWorkers=1
```

All three exited `0` (five baseline tests). The probe needs npm registry access, `curl` and `tar`. It checks the official Node archives against `SHASUMS256.txt`, installs only in `.omo/oxc-*/consumer`, links checkout packages, copies `.mts` inputs as `.ts` and checks them and `view.tsx` with strict `tsc --noEmit`. It prints HEAD, versions, paths, digests, observations and child exits, then removes its temporary directory. Keep the workspace root free of a hoisted Oxc runtime for the missing-helper control.

The [measurement](../../tooling/governance/oxc-decorators/measure.mjs) runs each compiler in a fresh process using `node-v<version>-darwin-arm64/bin/node --enable-source-maps`, with `NODE_OPTIONS` and `NODE_PATH` empty. Each Node (`24.11.0`, `26.10.0`) × target (`es2022`, `node24`) pair produced the same four exits: Babel/Oxc with preload `0/0`, Babel/Oxc controls `0/0`. A zero means the observations, including expected failures, matched; **controls are not compatibility passes**.

- Baseline: [workspace Babel config](../../tooling/babel/babel.config.cjs), core `8.0.6`, TypeScript preset `8.0.1` before decorators `8.0.2` (`2023-11`). No target preset: the same baseline runs beside each Oxc target.
- Candidate: `oxc-transform@0.165.1`, ESM, `decorator: { legacy: false, lower: true }`, `jsx: 'preserve'`, `@oxc-project/runtime@0.165.1`. Only the shared probe inputs change compiler; the framework `dist` stays Babel-built.

## What matched

- [FieldProbe](../../tooling/governance/oxc-decorators/field.mts) from [Pack](./vite-plus-pack.md): `seed!`, `init:seed → extra:seed! → next:seed!`, own `packProbe=label` on the active bag.
- [Members](../../tooling/governance/oxc-decorators/members.mts): `class:Parent → class:Child → method → method → accessor:12`; the inherited method returned `24`, then `34` after the setter. With `@fluojs/core/metadata-preload` before evaluation, `Parent` and `Child` owned separate `Symbol.metadata` bags. The child's prototype was the parent bag; `Plain` inherited without owning one. `Service` owned a bag independently of its [WeakMap identity](../../packages/core/src/metadata/framework-service.ts) `{ id: '@fluojs/probe/Service', version: 1 }`.
- [Validation](../../tooling/governance/oxc-decorators/validation.mts): decorated `name!: string` created an own field. With preload, `Ada` materialized as an `Input`; missing and numeric names failed with `REQUIRED` and `STRING` on `name`.
- [HTTP](../../tooling/governance/oxc-decorators/http.mts): `Test.createApp` resolved the exact `@Inject` token. Virtual `POST /probe/hello` bound `display_name` to the DTO and returned `201` with `{ greeting: 'hi Ada', dto: true }`; `42` returned `400`, `GET` returned `404`. This measures dispatch, not a listener.
- Both maps embedded the TS input. Throwing in the decorated method mapped the first frame to `Child.fail` at `members.ts:50:11`. Both rejected `class Broken { @field name = ; }` at `1:30` (one-based). Babel threw `BABEL_PARSE_ERROR`; Oxc returned an `errors` entry. Do not execute recovered output.

## Controls and paths on hold

1. Omit preload and run `validation.mts` **before** HTTP. Both compilers still produced `seed!` and the service identity, but the bags were under `Symbol.for('Symbol.metadata')`, not [Core's](../../packages/core/src/metadata/shared.ts) `Symbol.for('fluo.symbol.metadata')`. `Symbol.metadata` was absent, Core saw no own or inherited bag, and missing and numeric names were accepted. [HTTP import](../../packages/http/src/decorators.ts) then installed the symbol, so the later HTTP case passed even in controls. This does not repair earlier DTOs or prove automatic injection.
2. Import the emitted `field.ts.mjs` one directory above the isolated consumer. Babel's inline helpers worked; Oxc failed with `ERR_MODULE_NOT_FOUND` for `@oxc-project/runtime`. The full Oxc inputs used eight helper imports including `decorateElement` and `runInitializers`. Resolve delivery of these helpers before switching unbundled consumers.
3. [Decorated TSX](../../tooling/governance/oxc-decorators/view.tsx) alone exposed a parser difference: bare Babel rejected JSX at `17:19` (one-based); Oxc preserved it. With JSX syntax enabled as in the [Vite plugin](../../packages/vite/src/decorators-plugin.ts) but **without** its preload plugin, Babel also preserved JSX. The same TypeScript JSX-only finish (`h`) yielded `label:ADA` for both. This is not a browser or Vite build.

Automatic injection, Vite+ and packaged consumers remain unverified. Carry the helper and preload reproductions into the parent decision and rerun on current `main` after prerequisites are resolved.
