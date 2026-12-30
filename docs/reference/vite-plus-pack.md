# Vite+ Pack evaluation: keep Babel and `tsc` as the default

<p><strong><kbd>English</kbd></strong> <a href="./vite-plus-pack.ko.md"><kbd>한국어</kbd></a></p>

## Decision

Keep the current package build. For the tested `@fluojs/email@4.0.0` surface, `vp pack` can bundle the JavaScript **after Babel** and emit usable declarations without a separate `tsc` CLI step. That run still uses the workspace TypeScript compiler for declarations; it does not demonstrate a TypeScript-free build. Without Babel, the same Pack settings leave decorator syntax in the JavaScript. Node rejects the installed package before its decorators can run, even though Pack, tarball installation, and the strict type check all succeed.

This is a local build evaluation for #4802, not a change to the [application toolchain contract](./toolchain-contract-matrix.md) or the [#4799 tooling decision](./vite-plus-evaluation.md). Do not switch the workspace build, add Vite+ as a workspace dependency, or publish these tarballs.

## Results

Run on December 30, 2026 from `336aab5938fb6a4731764a33f026ce0de6a50e2d`, Linux x64, Node `24.21.0`, pnpm `10.4.1`, npm `11.19.0`, Babel core `8.0.6` (CLI `8.1.4`, decorators `8.0.2`), TypeScript `6.0.2`, and isolated `vite-plus@1.12.0` (its version banner reports tsdown `0.23.11` and Rolldown `1.5.1`).

| Check                                                                             | Current Babel + `tsc`                                                                                             | `vp pack` with Babel           | `vp pack` without Babel                                                                                 |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Build, `pnpm pack`, and both consumer installs                                    | Pass                                                                                                              | Pass                           | Pass                                                                                                    |
| Packed `.js` / `.d.ts` / `.d.ts.map` files                                        | 14 / 14 / 14                                                                                                      | 5 / 5 / 5                      | 5 / 5 / 5                                                                                               |
| Exports and targets, `main`, `types`, `typesVersions`, dependency and peer ranges | Baseline                                                                                                          | Match                          | Match                                                                                                   |
| Node ESM: root without peers; root, `/node`, and `/queue` with peers              | Both pass                                                                                                         | Both pass; same exported names | Both exit `1` while loading the root: `SyntaxError: Invalid or unexpected token` at `@FrameworkService` |
| Strict TypeScript, `NodeNext`, `skipLibCheck: false`                              | Both pass                                                                                                         | Both pass                      | Both pass                                                                                               |
| Core metadata preload and class decorator metadata                                | Preload installs `Symbol.metadata`; `EmailService` identity is `{ id: '@fluojs/email/EmailService', version: 1 }` | Same                           | Preload succeeds; package parsing fails before class metadata is available                              |
| Separate 2023-11 field probe (not in the tarball)                                 | `seed!`; `init:seed`, `extra:seed!`, `next:seed!`; metadata `label`                                               | Same                           | Exit `1` at `@decorate`; no field initialized                                                           |

The three packed export conditions still point to `dist/index`, `dist/node`, and `dist/queue-entry` with `.js` and `.d.ts` extensions. The optional peers remain `@fluojs/queue: ^3.0.3`, `nodemailer: ^10.0.9`, and `@types/nodemailer: ^8.0.0`, with all three `optional` flags intact. `pnpm pack`, not `vp pack`, rewrites `workspace:^` in the tarball manifest. The installed Fluo dependencies came from local tarballs and were not bundled into the candidate.

The Babel-retained artifact is not byte- or layout-equivalent: it shares chunks between entries and consolidates declarations and declaration maps. A follow-up about adopting Pack would need to verify declaration/API and map fidelity beyond the exercised imports, side effects and external dependencies on other package shapes, and the supported runtime and release gates. This run does not establish any of those or test SMTP delivery, a live queue, CJS, or another Node version. Do not treat a green type check as proof of runtime compatibility, and do not substitute legacy decorator lowering for 2023-11.

## Reproduce

Use the [contributor setup](../../CONTRIBUTING.md#local-development-setup) and a prepared frozen install and package outputs at the source revision above. Work in ignored scratch. If the local evidence bundle is available, run `bash .omo/issue-4802/run.sh`; it creates a fresh `run-*` directory under `.omo/issue-4802`. Its `summary.jsonl` points to exact absolute commands, statuses, raw streams, archives, and consumer lockfiles. The runner and evidence are local, not repository inputs.

To reproduce without that bundle:

1. Create an isolated tools prefix with its own private `package.json`. Run `npm install --prefix "$tool" --no-audit --no-fund --save-exact vite-plus@1.12.0`, then use `"$tool/node_modules/.bin/vp"`. Make three fresh copies of `packages/email` source, manifest, README, and tsconfigs in `packages/` under a disposable workspace. Preserve the root workspace manifest, package manifests needed for `workspace:^`, and paths to the original Babel config, `clean-dist.mjs`, and base tsconfigs. Reuse the frozen `node_modules` links **only** for building. Do not copy Email's `dist`.
2. Run `pnpm run build` in the baseline copy, then `pnpm pack --out "$tarballs/baseline.tgz"`. In each candidate copy, use the Pack config below in `vite.config.mjs`. Run `PACK_BABEL=1 "$vp" pack` for the retained arm and `PACK_BABEL=0 "$vp" pack` for the removed arm. Run `pnpm pack --out "$tarballs/babel-retained.tgz"` and `pnpm pack --out "$tarballs/babel-removed.tgz"` in the respective copies. Leave `package.json` unchanged. Export generation is not enabled.
3. Use `tar -tzf` to check the files and `tar -xOzf "$archive" package/package.json` to compare the packed export targets, entries, ranges, and optional flags. Under new directories outside workspace resolution, install each Email tarball with local `file:` tarballs of `auth`, `core`, `di`, `diagnostics`, `http`, `notifications`, `persistence`, `runtime`, and `validation` from the prepared checkout. For the all-entry consumer, also install `queue` and `redis` from local tarballs, `nodemailer@10.1.4`, the frozen `@types/nodemailer`, and `ioredis@5.10.0`. Use `npm install --prefix "$consumer" --ignore-scripts --no-audit --no-fund`. Check the lockfile's Fluo `resolved` values and confirm that root-only does not resolve the three optional peers.
4. With `NODE_PATH` and `NODE_OPTIONS` empty, clear `Symbol.metadata` in each fresh Node process. Import `@fluojs/core` and verify it leaves the symbol absent. Import `@fluojs/core/metadata-preload` **before** dynamically importing the Email entry points. Compare `Object.keys()` on the namespaces and the real paths of the loaded modules. Test `Object.hasOwn(EmailService, Symbol.metadata)` and read the framework identity with `getFrameworkServiceIdentity` from `@fluojs/core/internal` as an evidence probe, not as an application API.
5. In each consumer, install TypeScript `6.0.2` and `@types/node@22.19.15`. Put imports of `EmailService`, `EmailTransport`, and the Core preload in `root.mts`. With peers installed, add `subpaths.mts` importing `EmailNotificationQueueJob` and `EmailNotificationsQueueWorker` from `/queue`; pass a real `nodemailer.createTransport(...)` to `NodemailerEmailTransport.create` from `/node` as a `NodemailerTransporter`. Run `node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck false --module NodeNext --types node --listFiles --pretty false root.mts` (append `subpaths.mts` with peers). Check that every listed declaration resolves inside the consumer and that the Email export declarations are actually loaded.

The observed Pack settings were as follows. Set `PACK_ROOT` to an absolute path to the prepared checkout containing the frozen Babel and config.

```js
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.PACK_ROOT;
const babel = process.env.PACK_BABEL === '1'
  ? await import(pathToFileURL(join(root, 'node_modules/@babel/core/lib/index.js')).href)
  : undefined;

export default {
  pack: {
    entry: { index: 'src/index.ts', 'queue-entry': 'src/queue-entry.ts', node: 'src/node.ts' },
    format: 'esm',
    target: 'es2022',
    fixedExtension: false,
    deps: { neverBundle: true },
    sourcemap: false,
    dts: true,
    plugins: babel ? [{
      name: 'fluo-babel-2023-11',
      transform: {
        order: 'pre',
        filter: { id: /\/src\/(?!.*\.d\.ts$).*\.ts$/u },
        async handler(code, id) {
          const result = await babel.transformAsync(code, {
            filename: id,
            configFile: join(root, 'tooling/babel/babel.config.cjs'),
            babelrc: false,
            sourceMaps: true,
          });
          if (result?.code == null || !result.map) throw new Error(`No Babel output for ${id}`);
          return { code: result.code, map: result.map, moduleType: 'js' };
        },
      },
    }] : [],
  },
};
```

Run the field probe separately, after making the tarballs: compile the following file with the same Babel config in the baseline, and change only Pack's `entry` to `{ field: 'src/field.ts' }`, `dts` to `false`, and `outDir` to `'probe-dist'` for the two candidates. Import the emitted `field.js` from the installed root consumer after preloading and instantiate `FieldProbe`; compare the field, event order, and `FieldProbe[Symbol.metadata].packProbe`. As a negative control, before preload Babel can still populate its `Symbol.for('Symbol.metadata')` fallback, but that key is not the Core preload's `Symbol.for('fluo.symbol.metadata')`.

```ts
export const events: string[] = [];

function decorate(_value: undefined, context: ClassFieldDecoratorContext<FieldProbe, string>) {
  if (!context.metadata) throw new Error('Missing decorator metadata');
  context.metadata.packProbe = context.name;
  context.addInitializer(function () {
    events.push(`extra:${this.label}`);
  });
  return (value: string) => {
    events.push(`init:${value}`);
    return `${value}!`;
  };
}

export class FieldProbe {
  @decorate label = 'seed';
  next = events.push(`next:${this.label}`);
}
```

Run the existing focused regressions from `packages/vite` with the package-local config. The two files passed all five tests with workspace Vitest `4.1.12` and Vite `8.2.4`:

```sh
pnpm exec vitest run -c vitest.config.ts --maxWorkers=1 \
  src/vite8-rolldown.test.ts src/declaration-boundary.test.ts
```
