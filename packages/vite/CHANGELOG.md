# @fluojs/vite

## [Unreleased]

## 4.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4867](https://github.com/fluojs/fluo/pull/4867) [`8c564f9`](https://github.com/fluojs/fluo/commit/8c564f9117bc19f8a602b296cc2f3b429cbd905a) Thanks [@ayden94](https://github.com/ayden94)! - Format the Next.js adapter and decorator loader, the Vite decorator transform, and the Studio viewer sources with no changes to routing, transform order, or rendered viewer text.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4493](https://github.com/fluojs/fluo/pull/4493) [`b326adf`](https://github.com/fluojs/fluo/commit/b326adfb26c1b4445da3179b72a30dffa1d8acab) Thanks [@ayden94](https://github.com/ayden94)! - Move detailed Babel configuration examples and diagnostics into linked English and Korean guides while preserving the README transform contract and published package surface.

- [#4816](https://github.com/fluojs/fluo/pull/4816) [`580bb94`](https://github.com/fluojs/fluo/commit/580bb949d5d74bf094e1ef6de17a7be581d724aa) Thanks [@ayden94](https://github.com/ayden94)! - Defer Node built-in imports in the Vite decorator plugin used by Studio's build: load `node:url` only to convert custom Babel config file URLs and `node:path` only for path-based config error diagnostics.

- [#4811](https://github.com/fluojs/fluo/pull/4811) [`3965656`](https://github.com/fluojs/fluo/commit/39656561444f2c425fcb9adca82c84280cf21cd3) Thanks [@ayden94](https://github.com/ayden94)! - Preserve intentionally empty Babel output and its source map so later Vite transforms do not receive code that Babel removed.

- [#4813](https://github.com/fluojs/fluo/pull/4813) [`006499b`](https://github.com/fluojs/fluo/commit/006499bc410743a2d476e6c72b5913e789640077) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the runtime metadata preload for decorated modules that import only types from `@fluojs/core/metadata-preload`.

## 3.0.0

### Major Changes

- [#3868](https://github.com/fluojs/fluo/pull/3868) [`0b8c491`](https://github.com/fluojs/fluo/commit/0b8c4918f6aff322e3c27bd85d296cb6cb76a2f6) Thanks [@ayden94](https://github.com/ayden94)! - Upgrade the compiler toolchain to Babel 8 and raise its Node.js floor.

  `@fluojs/vite` now requires Babel 8 peers (`@babel/core` `>=8.0.0`, `@babel/plugin-proposal-decorators` `>=8.0.0`, `@babel/preset-typescript` `>=8.0.0`), `@fluojs/platform-nextjs` ships Babel 8 dependencies (`@babel/core` `^8.0.6`, `@babel/plugin-proposal-decorators` `^8.0.2`, `@babel/preset-typescript` `^8.0.1`), and CLI-generated projects install the same Babel 8 baseline without passing the removed `allowDeclareFields` preset option. The TC39 `{ version: '2023-11' }` decorator transform and decorated field behavior are preserved, and the `@babel/core@<8` override keeps third-party Babel 7 resolutions pinned to the security-fixed 7.29.7 line.

  These compiler toolchain packages and generated compiler-toolchain projects now require Node.js `>=24.11.0 <27` (Babel 8's own upstream floor; Node 22 stays excluded). Other Node runtime packages keep `>=24.0.0 <27`, and CI moves the exact `24.0.0` verification to a separately required runtime-only lane that executes real built-runtime imports and HTTP/listener/config behavior on artifacts built under a supported compiler Node without loading Babel 8. Migrate hosts and configs with the updated [Node.js support guide](../../docs/reference/node-support.md) and [Node 24 migration guide](../../docs/getting-started/migrate-node24.md) (Korean: `node-support.ko.md`, `migrate-node24.ko.md`) before upgrading.

  Parenthesize conditional async transport factories in Discord, Email, and Slack for Babel 8 parser compatibility without changing their runtime APIs or supported runtime floors.

  Migration: Node.js >=24.0.0 <24.11.0 support is removed for the compiler toolchain packages. Upgrade development, CI, and Next.js hosting environments to Node.js >=24.11.0 <27 before installing these versions. Update generated Node projects to the same engine range, install the Babel 8 dependencies listed above, and remove `allowDeclareFields` from custom Babel configs while retaining decorators `{ version: '2023-11' }`. Runtime-only packages retain their existing Node.js >=24.0.0 <27 support.

### Patch Changes

- [#3857](https://github.com/fluojs/fluo/pull/3857) [`68b1dd0`](https://github.com/fluojs/fluo/commit/68b1dd0c58c14127c94ca0578a166318b3d2d3ad) Thanks [@ayden94](https://github.com/ayden94)! - Use the TypeScript preset's `allowDeclareFields` option only with Babel 7, preserving declaration-only fields while letting built-in decorator transforms and newly generated configs compile with Babel 8.

- [#3970](https://github.com/fluojs/fluo/pull/3970) [`aa0dadc`](https://github.com/fluojs/fluo/commit/aa0dadcc2c3d3221c76bda46e0ecf3915cac69a8) Thanks [@ayden94](https://github.com/ayden94)! - Clarify README prerequisites and distinguish application fragments from complete examples. Repair first-use examples, align English/Korean guidance and toolchain requirements, and separate deprecated Deno migration paths from new-project recommendations.

- [#3865](https://github.com/fluojs/fluo/pull/3865) [`2e3bfdf`](https://github.com/fluojs/fluo/commit/2e3bfdf4be2904a79297c332b899fc5ee5a83a0c) Thanks [@ayden94](https://github.com/ayden94)! - Accept `file://` URLs for the decorators plugin's `babelConfigFile` option and distinguish missing or unloadable custom Babel configs from missing Babel peers in transform diagnostics.

## 2.0.1

### Patch Changes

- [#3784](https://github.com/fluojs/fluo/pull/3784) [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711) Thanks [@ayden94](https://github.com/ayden94)! - Unify Vite and Vitest decorator transformation through `fluoDecoratorsPlugin`, add the explicit `@fluojs/core/metadata-preload` entrypoint, and remove the deprecated `@fluojs/testing/vitest` and `@fluojs/testing/vitest/tooling` public subpaths. Migrate Vitest configs to `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })` with `@fluojs/core/metadata-preload` in `setupFiles`.

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

### Patch Changes

- [#3694](https://github.com/fluojs/fluo/pull/3694) [`f9c605b`](https://github.com/fluojs/fluo/commit/f9c605b5be3eb6ad7563e5617829dabc615be484) Thanks [@ayden94](https://github.com/ayden94)! - Require Vitest 4.1.11 or newer within the Vitest 4 release line for the public mock helpers and `@fluojs/testing/vitest` tooling entrypoints.

  Update the Vite plugin documentation to describe the workspace Vite 8.2.2/Rolldown verification gate while preserving the published `vite >=6.2.0` peer contract.

  Migration: Node.js 20 and Node.js 22 support is removed; all Node.js versions below 24 and Node.js 27+ are unsupported. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before installing this coordinated release. Upgrade `vitest` from version 3 to `^4.1.11` in workspaces that consume `@fluojs/testing` mock or Vitest tooling surfaces.

- [#3697](https://github.com/fluojs/fluo/pull/3697) [`a39f7b8`](https://github.com/fluojs/fluo/commit/a39f7b847095c5cc05f16a866e0649a1a0191ce4) Thanks [@ayden94](https://github.com/ayden94)! - Generate new non-Deno projects with Vite ^8.2.2, Vitest ^4.1.11, and matching @vitest/coverage-v8 ^4.1.11. Generated ESM Vite configs use Rolldown options while retaining the Babel application decorator plugin and the separate Vitest testing transform. React SSR keeps decorated declarations in .ts files and JSX in .tsx files.

  Existing projects are not rewritten. When adopting the new generated toolchain, update the three dependency ranges together, rename build.rollupOptions to build.rolldownOptions, and retain fluoDecoratorsPlugin() and fluoBabelDecoratorsPlugin(); direct Oxc/esbuild decorator processing is unsupported. Remove the generated Babel ignore rule for src/\*_/_.test.ts so the testing plugin can transform decorators declared inside tests instead of leaving them to the default compiler. The Node.js >=24.0.0 <27 policy and Bun/Deno/Workers runtime metadata are unchanged.

  The @fluojs/vite patch updates its shipped README pair to distinguish the generated Vite 8/Vitest 4 baseline from its unchanged Vite >=6.2.0 peer range. It does not change the plugin API or transform behavior.

- [#3693](https://github.com/fluojs/fluo/pull/3693) [`f57309d`](https://github.com/fluojs/fluo/commit/f57309d75779ccc234191b401e70d02a2103f3e2) Thanks [@ayden94](https://github.com/ayden94)! - Back the documented Vite `>=6.2.0` peer range with an executable Vite 8.2.2/Rolldown build gate that verifies field-decorator metadata survives the pre-transform boundary.

- [#3507](https://github.com/fluojs/fluo/pull/3507) [`c6cc61b`](https://github.com/fluojs/fluo/commit/c6cc61b6d77685c221961f0b17bc383a745beb6f) Thanks [@ayden94](https://github.com/ayden94)! - Keep React SSR + Vite starter decorator declarations in `src/app.ts` so generated projects stay within the supported `@fluojs/vite` transform boundary while JSX remains in `.tsx` modules.

- [#3568](https://github.com/fluojs/fluo/pull/3568) [`4cf200c`](https://github.com/fluojs/fluo/commit/4cf200cd677d676f8fb5a2349ceb069fe840c9d9) Thanks [@ayden94](https://github.com/ayden94)! - Fix silently dropped field decorators on Vite 7+. `fluoDecoratorsPlugin()` ran in Vite's normal plugin stage, so Vite's own transpiler (oxc on Vite 7+) stripped field decorators such as `@FromBody`, `@FromQuery`, `@FromPath`, `@FromHeader`, `@FromCookie`, `@Optional`, and `@Convert` before Babel received the file. The plugin now sets `enforce: 'pre'` so Babel transforms the original TypeScript source and standard decorators keep their runtime behavior.

## 1.0.7

### Patch Changes

- [#2331](https://github.com/fluojs/fluo/pull/2331) [`1446f20`](https://github.com/fluojs/fluo/commit/1446f201163823673019adde09e2c698b82c9eea) Thanks [@ayden94](https://github.com/ayden94)! - Keep lazy Babel peer diagnostics file-specific after a failed import, document the Node.js/Vite/Babel runtime contract in the Vite package and reference docs, and add regression coverage for bare plugin creation, successful lazy-load reuse, and concurrent eligible transforms.

- [#2474](https://github.com/fluojs/fluo/pull/2474) [`c787733`](https://github.com/fluojs/fluo/commit/c7877330563efe2ea756f71204957cfc0a8657b3) Thanks [@ayden94](https://github.com/ayden94)! - Keep the lazy Babel peer boundary covered by regression tests while removing the test-only Babel importer helper from emitted declarations.

## 1.0.6

### Patch Changes

- [#2175](https://github.com/fluojs/fluo/pull/2175) [`2230091`](https://github.com/fluojs/fluo/commit/22300918e9141c20793d59b44187ec4d8bfc7486) Thanks [@ayden94](https://github.com/ayden94)! - Document the generated Vite/Vitest decorator transform boundary and add regression coverage for lazy Babel loading plus peer dependency diagnostics.

## 1.0.5

### Patch Changes

- [#2080](https://github.com/fluojs/fluo/pull/2080) [`5867a47`](https://github.com/fluojs/fluo/commit/5867a47ed8dc28128f55a143cfb88112ce93a9e7) Thanks [@ayden94](https://github.com/ayden94)! - Lazy-load Babel from the Vite transform hook so importing `@fluojs/vite` no longer fails before Vite reaches a transform, and report missing Babel peers as transform-time diagnostics.

## 1.0.4

### Patch Changes

- [#2057](https://github.com/fluojs/fluo/pull/2057) [`74eff1a`](https://github.com/fluojs/fluo/commit/74eff1a8d0b3ad92ff556de73144e53407320a84) Thanks [@ayden94](https://github.com/ayden94)! - Fix the Vite decorator plugin boundary so application files with `test` or `spec` substrings still transform, keep the public implementation out of `src/internal`, and avoid requesting Babel sourcemaps when Vite build sourcemaps are disabled.

## 1.0.3

### Patch Changes

- [#2012](https://github.com/fluojs/fluo/pull/2012) [`cc61938`](https://github.com/fluojs/fluo/commit/cc619386cefd7430a7959e70d63da7869c87138a) Thanks [@ayden94](https://github.com/ayden94)! - Lock the Vite decorator transform contract to Babel's `2023-11` decorators proposal and document the package discovery path.

## 1.0.2

### Patch Changes

- [#1843](https://github.com/fluojs/fluo/pull/1843) [`4591da9`](https://github.com/fluojs/fluo/commit/4591da979f0cc5bf16733b35ad90669b2788b73c) Thanks [@ayden94](https://github.com/ayden94)! - Preserve the documented Vite plugin `node_modules` skip boundary for Windows-style resolved module IDs that use backslash separators.

## 1.0.0

### Minor Changes

- 1b75835: Extract the generated Vite decorator transform into the new `@fluojs/vite` package so `fluo new` projects import a maintained plugin instead of copying the Babel implementation inline.
- 4c3f271: Align the Vite plugin peer dependency contract with its Babel runtime resolution and tighten transform boundaries for application TypeScript files.

  This is a consumer-visible install contract change: `@babel/core` now requires `>=7.26.0`, `vite` now requires `>=6.2.0`, and the Babel decorator plugin/TypeScript preset are explicit peers. The minor bump is intentional for this beta package because consumers below those peer floors must update their build dependencies before upgrading.

### Patch Changes

- 7f6452b: Keep package build outputs aligned with the documented Vite plugin boundary by excluding `src/**/*.spec.ts` files alongside `src/**/*.test.ts` files.

## 1.0.0-beta.3

### Minor Changes

- [#1647](https://github.com/fluojs/fluo/pull/1647) [`4c3f271`](https://github.com/fluojs/fluo/commit/4c3f271514b264098b36d1f133fb8a1a7679bfd9) Thanks [@ayden94](https://github.com/ayden94)! - Align the Vite plugin peer dependency contract with its Babel runtime resolution and tighten transform boundaries for application TypeScript files.

  This is a consumer-visible install contract change: `@babel/core` now requires `>=7.26.0`, `vite` now requires `>=6.2.0`, and the Babel decorator plugin/TypeScript preset are explicit peers. The minor bump is intentional for this beta package because consumers below those peer floors must update their build dependencies before upgrading.

### Patch Changes

- [#1697](https://github.com/fluojs/fluo/pull/1697) [`7f6452b`](https://github.com/fluojs/fluo/commit/7f6452b3619750b5571a846d1435940679ad5e2b) Thanks [@ayden94](https://github.com/ayden94)! - Keep package build outputs aligned with the documented Vite plugin boundary by excluding `src/**/*.spec.ts` files alongside `src/**/*.test.ts` files.

## 1.0.0-beta.2

### Minor Changes

- [#1563](https://github.com/fluojs/fluo/pull/1563) [`1b75835`](https://github.com/fluojs/fluo/commit/1b7583508375a8a4cd7b5cbfa69bced006e5df5d) Thanks [@ayden94](https://github.com/ayden94)! - Extract the generated Vite decorator transform into the new `@fluojs/vite` package so `fluo new` projects import a maintained plugin instead of copying the Babel implementation inline.

## 1.0.0-beta.1

Initial prerelease package for fluo-owned Vite build utilities.

- Add `fluoDecoratorsPlugin()` for generated fluo starter `vite.config.ts` files.
