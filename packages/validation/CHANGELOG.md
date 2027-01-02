# @fluojs/validation

## [Unreleased]

## 3.0.0

### Major Changes

- [#4950](https://github.com/fluojs/fluo/pull/4950) [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e) Thanks [@ayden94](https://github.com/ayden94)! - Node.js support.

  Migration: Node.js 25 is unsupported. Use Node.js ^24.11.0 || ^26.0.0.

### Patch Changes

- [#4687](https://github.com/fluojs/fluo/pull/4687) [`432f765`](https://github.com/fluojs/fluo/commit/432f7658e3794aa8ef56ce2836c72f300c6badaf) Thanks [@ayden94](https://github.com/ayden94)! - Include `files` in the default OpenAPI error detail schema and the documented validation issue sources. Regenerated clients can now represent upload validation errors already returned by the HTTP adapter.

- [#4854](https://github.com/fluojs/fluo/pull/4854) [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared release build artifact acquisition script without changing artifact provenance checks, retry behavior, or cleanup.

- [#4863](https://github.com/fluojs/fluo/pull/4863) [`358cd84`](https://github.com/fluojs/fluo/commit/358cd84a2735cbbb91ef90b97454499b484b7ae1) Thanks [@ayden94](https://github.com/ayden94)! - Format validation and serialization sources without changing DTO validation, Standard Schema output, or response serialization behavior.

- [#4853](https://github.com/fluojs/fluo/pull/4853) [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b) Thanks [@ayden94](https://github.com/ayden94)! - Format the shared Babel configuration and workspace build scripts without changing preset order, package build order, or public behavior.

- [#4788](https://github.com/fluojs/fluo/pull/4788) [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd) Thanks [@ayden94](https://github.com/ayden94)! - Reorganize the English and Korean package READMEs around installation, first use, and key limitations. Follow the linked package guides and references for detailed API and lifecycle contracts. No runtime behavior or public exports change.

- [#4946](https://github.com/fluojs/fluo/pull/4946) [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd) Thanks [@ayden94](https://github.com/ayden94)! - Build packages with pnpm 12.31.0 and the existing dependency resolutions. This changes the release toolchain, not the package manager required by applications.

- [#4011](https://github.com/fluojs/fluo/pull/4011) [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93) Thanks [@ayden94](https://github.com/ayden94)! - Remove package-wide Node engine installation gates from shared runtime packages
  and existing Bun/Workers integration paths. This also removes transitive
  first-party Node engine gates from native adapters.

  Supported Node versions remain `>=24.0.0 <27`; Node-specific subpaths, crypto,
  drivers, optional peers and native runtime limitations retain their documented
  contracts. Omitting `engines.node` does not add support for unverified runtimes
  or make every exported feature portable.

- [#4808](https://github.com/fluojs/fluo/pull/4808) [`9d1329d`](https://github.com/fluojs/fluo/commit/9d1329ded71d09781ba4c5314578bb2174c21607) Thanks [@ayden94](https://github.com/ayden94)! - Update documentation references after moving standalone examples to fluojs/fluo-examples. Local integration tests now live in integration-apps/. No runtime or API changes.

- [#4073](https://github.com/fluojs/fluo/pull/4073) [`2afd87f`](https://github.com/fluojs/fluo/commit/2afd87f67501281fac933d1b3264858a807b3494) Thanks [@ayden94](https://github.com/ayden94)! - Correct validation quick-start and NestJS migration guidance for installing TC39 decorator metadata before DTO modules evaluate, binding successful schema output from requests to HTTP handler input arguments, and restoring mapped DTO defaults explicitly in subclasses while preserving PartialType patch semantics.

- [#4069](https://github.com/fluojs/fluo/pull/4069) [`685cdc6`](https://github.com/fluojs/fluo/commit/685cdc6a1e9356e1004268be915405372bcc2e1d) Thanks [@ayden94](https://github.com/ayden94)! - Fix `isDtoValidationError` to reject malformed optional issue `field` and `source` values. Valid issues, including all supported metadata sources and omitted optional fields, remain accepted across compatible duplicate package copies.

- [#4655](https://github.com/fluojs/fluo/pull/4655) [`e6fd415`](https://github.com/fluojs/fluo/commit/e6fd4152f5dde89735dddc501d548e4086281dd2) Thanks [@ayden94](https://github.com/ayden94)! - Recognize nested DTO classes regardless of whitespace or comments after the class keyword, including anonymous classes with an adjacent opening brace. Direct classes and lazy constructor factories now consistently validate and materialize nested values while preserving existing instances and validation issue paths and sources.

- Updated dependencies [[`87b37b5`](https://github.com/fluojs/fluo/commit/87b37b5b33c15fea5197ed6c635d0e11cbe03b70), [`c7d8153`](https://github.com/fluojs/fluo/commit/c7d8153fce0974fad55423591374ba41ac58ed36), [`59e9955`](https://github.com/fluojs/fluo/commit/59e995560248a19533e1d0e4d58cf10ed57555e1), [`54dced9`](https://github.com/fluojs/fluo/commit/54dced97e2c87646f0ff1f782dea360ac3393e88), [`81e5c81`](https://github.com/fluojs/fluo/commit/81e5c81e8587cc39f1ce9f009e74e03046d792ca), [`0292be2`](https://github.com/fluojs/fluo/commit/0292be25da54ccf22ac24feebc6b971822b59526), [`2deb5dd`](https://github.com/fluojs/fluo/commit/2deb5ddea68fcf5ea776253932f54e3740fca635), [`3d56d60`](https://github.com/fluojs/fluo/commit/3d56d600bda8d4e471f6b71ab8a5d2e43b19f06e), [`4bef9e6`](https://github.com/fluojs/fluo/commit/4bef9e6048f3c2fc96a261b19ebdec0a4944ebcf), [`e144f7f`](https://github.com/fluojs/fluo/commit/e144f7f873aecbaa8309f2090ffe14a695d4fa3b), [`e7ff174`](https://github.com/fluojs/fluo/commit/e7ff174e08d8e0b5e1e52faa00af450580e94edd), [`37c0c31`](https://github.com/fluojs/fluo/commit/37c0c31f8bbbc752688c035d02259ecb8ac9615a), [`1fa5499`](https://github.com/fluojs/fluo/commit/1fa5499fdf25a3d8877e93ac2b2217868a34eedd), [`a436c3b`](https://github.com/fluojs/fluo/commit/a436c3b855f05087d04ef921e05eac9e53f7de93)]:
  - @fluojs/core@3.0.0

## 2.1.2

### Patch Changes

- [#3828](https://github.com/fluojs/fluo/pull/3828) [`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a) Thanks [@ayden94](https://github.com/ayden94)! - Preserve public error classification and structured fields across compatible same-realm duplicate package copies by using validated, version-aware owner contracts at first-party package boundaries.

- Updated dependencies [[`96a0180`](https://github.com/fluojs/fluo/commit/96a0180f00f14296e9961d703de2ede386a8489a), [`5ff6861`](https://github.com/fluojs/fluo/commit/5ff686131040d9b02fdc79cfc9da849e98bb4744), [`f4b7257`](https://github.com/fluojs/fluo/commit/f4b72574ecf3f57ca22716fe334ce2a0629357f5)]:
  - @fluojs/core@2.1.2

## 2.1.1

### Patch Changes

- [#3803](https://github.com/fluojs/fluo/pull/3803) [`11b9270`](https://github.com/fluojs/fluo/commit/11b9270a3e42a108b4d9b8617690aeddbe98b400) Thanks [@ayden94](https://github.com/ayden94)! - Make `@fluojs/validation/mapped-types` the only public import path for
  `PickType`, `OmitType`, `PartialType`, and `IntersectionType`. The validation
  root no longer exports runtime or declaration aliases.

  **Breaking migration:** replace every mapped helper import from
  `@fluojs/validation`, `@nestjs/mapped-types`, or mapped bindings from
  `@nestjs/swagger` with `@fluojs/validation/mapped-types`. The Nest migration
  CLI performs that named-import rewrite while preserving aliases and type-only
  bindings, leaving unsupported import forms for manual review.

  OpenAPI now projects combined numeric bounds (`Min`/`Max`), string-length, and
  array-size constraints using the strongest bounds, intersects and dedupes
  `IsIn` with `IsEnum` (emitting `{ not: {} }` for disjoint constraints),
  composes distinct `ValidateNested` targets deterministically with `allOf`, and
  gives `ValidateNested(..., { each: true })` array-schema precedence.
  Regenerate and review committed OpenAPI schema snapshots after upgrading;
  generated schemas may change even though validation traversal and validator
  issue contracts are preserved.

- Updated dependencies [[`02678e6`](https://github.com/fluojs/fluo/commit/02678e6bd244d3c3fe51f4264365cbf73ce7c6b4), [`78fed4b`](https://github.com/fluojs/fluo/commit/78fed4bf1fcfd8c6a00c616d87131ec7b92b1a92), [`0def58e`](https://github.com/fluojs/fluo/commit/0def58eec9c7cd78a260d80c3e7faa85fd7e7711), [`7b20f50`](https://github.com/fluojs/fluo/commit/7b20f5038f19c4d3910c5fd0bcdfdad0d5fec686)]:
  - @fluojs/core@2.1.1

## 2.1.0

### Minor Changes

- [#3732](https://github.com/fluojs/fluo/pull/3732) [`493b3da`](https://github.com/fluojs/fluo/commit/493b3dacafc247a81193ecfb6bf23387f71358d1) Thanks [@ayden94](https://github.com/ayden94)! - Add opt-in DTO and route input policies for unknown body fields and non-object
  bodies while preserving strict defaults, dangerous-key rejection, and original
  request visibility for guards and interceptors.

  Add createSchemaDto and StandardSchemaBinder for explicit body/path/query
  mappings, transport aliases, repeated-query policies, and typed Standard Schema
  output binding. Add parseStandardSchema to preserve transformed/defaulted output
  and await asynchronous validators without changing validation-only ValidateClass.
  Schema failures, including empty issues arrays, remain explicit failures.

  Add a bootstrap binder factory that composes once with the configured default
  binder, preserving global converters for ordinary DTOs. Pure application contexts,
  native parser behavior, and HEAD policies are unchanged.

  Declare the validation development dependency used by the testing package's
  input conformance suite so package-local typechecking resolves its public types.

### Patch Changes

- Updated dependencies [[`b90fba6`](https://github.com/fluojs/fluo/commit/b90fba6836b64160c9c903500a9b5832f7c0427d)]:
  - @fluojs/core@2.1.0

## 2.0.0

### Major Changes

- [#3696](https://github.com/fluojs/fluo/pull/3696) [`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3) Thanks [@ayden94](https://github.com/ayden94)! - Prepare the coordinated Node.js 24 release with explicit major intent for every current stable public package and minor intent for @fluojs/react. React remains on 0.x; this is not a 1.0 graduation. Pending feature and fix Changesets contribute their notes to the same next release per package, not a second Vite or CLI release. No package versions or changelogs are generated in this preparation change.

  Node-bound packages and generated Node starters adopt the package-owned support range `>=24.0.0 <27`. Config's env-file, default `.env`, and watch features use that Node-only policy while its in-memory root stays portable. Preserve the eight package-wide engine omissions: config, email, i18n, platform-bun, platform-cloudflare-workers, platform-deno, react, and runtime.

  Migration: Node.js 20 and Node.js 22 support is removed. Upgrade local development, CI, container build/runtime stages, and production to Node.js >=24.0.0 <27 before upgrading Fluo packages, then replace @fluojs/runtime/node imports with @fluojs/platform-nodejs and @fluojs/runtime/internal-node with @fluojs/platform-nodejs/internal. There is no compatibility shim. Reinstall dependencies and native addons, refresh the lockfile, and verify application startup and shutdown.

  Existing generated projects are not rewritten by a CLI upgrade. Adopt Vite ^8.2.2, Vitest and @vitest/coverage-v8 ^4.1.11 together, migrate build.rollupOptions to build.rolldownOptions, retain the separate Babel application/testing plugins, and remove the Babel ignore rule for src/\*_/_.test.ts. Node starters use node24 and @types/node ^24.0.0. The @fluojs/vite peer contract remains vite >=6.2.0; @fluojs/testing requires vitest ^4.1.11.

  Follow the [English migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.md) or [Korean migration guide](https://github.com/fluojs/fluo/blob/main/docs/getting-started/migrate-node24.ko.md). Exact Node 24.0.0 and latest Node 26.x remain separate verification claims; latest Node 24.x owns release automation and Node 26 is never a publish runtime. Actual release and migration-document publication belong to the maintainer through the canonical Changesets workflow on main. This change does not claim publication; [#3169](https://github.com/fluojs/fluo/issues/3169) remains the release umbrella.

### Minor Changes

- [#3526](https://github.com/fluojs/fluo/pull/3526) [`08ea346`](https://github.com/fluojs/fluo/commit/08ea346cdfb087da050f961cdb4d5841dc922e51) Thanks [@ayden94](https://github.com/ayden94)! - Add an opt-in `materialize()` policy that rejects undeclared properties recursively while preserving the default extra-property behavior.

### Patch Changes

- [#3527](https://github.com/fluojs/fluo/pull/3527) [`8b63f78`](https://github.com/fluojs/fluo/commit/8b63f78b87f4cd28c040d4a5bf50bb26501b5b7d) Thanks [@ayden94](https://github.com/ayden94)! - Correct the documented `Validate` callback signature and clarify that `IsObject` accepts plain objects only.

- [#2820](https://github.com/fluojs/fluo/pull/2820) [`4f89ac4`](https://github.com/fluojs/fluo/commit/4f89ac4dc77169badb160804d86f78d612989af4) Thanks [@ayden94](https://github.com/ayden94)! - Hydrate plain nested DTO fields and collection members when materializing existing DTO instances while preserving root and nested DTO identities.

- [#3496](https://github.com/fluojs/fluo/pull/3496) [`758fa42`](https://github.com/fluojs/fluo/commit/758fa42f64317751123d5a9ff8e03c414fc20fb2) Thanks [@ayden94](https://github.com/ayden94)! - Restore missing-value short-circuiting so `@IsNotEmpty()` skips `null` and `undefined` unless `@IsDefined()` owns requiredness, and `@IsOptional()` bypasses `@ValidateIf()` predicates for missing fields.

- [#3492](https://github.com/fluojs/fluo/pull/3492) [`2cce586`](https://github.com/fluojs/fluo/commit/2cce58646b5b10e6fb39c4b54c1d74734e7308c5) Thanks [@ayden94](https://github.com/ayden94)! - Preserve and validate colliding nested rules copied by `IntersectionType`.

- [#3064](https://github.com/fluojs/fluo/pull/3064) [`5e59219`](https://github.com/fluojs/fluo/commit/5e59219c5346d9fa3d70719f7204fcf5e9f602f6) Thanks [@ayden94](https://github.com/ayden94)! - Preserve cycle guards across DTO materialization and nested validation without rejecting shared raw references.

- [#3495](https://github.com/fluojs/fluo/pull/3495) [`5dec76e`](https://github.com/fluojs/fluo/commit/5dec76e05a229b4ef52d112fd593bc167e650a3c) Thanks [@ayden94](https://github.com/ayden94)! - Reject generated reverse-map member names when validating numeric TypeScript enums with `IsEnum`.

- Updated dependencies [[`f9e479a`](https://github.com/fluojs/fluo/commit/f9e479aa9b8f911b3b0d3c98821d9d6d6dbcebc3), [`857ff80`](https://github.com/fluojs/fluo/commit/857ff80a7cd62f475a64853de9be17b8d1fe8604), [`deca575`](https://github.com/fluojs/fluo/commit/deca575cad1405fa7a45034fa4880ee7d1a808ea), [`344d9bc`](https://github.com/fluojs/fluo/commit/344d9bc15c59ac45572eb63aa3d3c06858d19549), [`271540e`](https://github.com/fluojs/fluo/commit/271540e9f2c1e5f6b18766291de19e056a3b669a), [`7b61b03`](https://github.com/fluojs/fluo/commit/7b61b03239f2f4f7bc9692fbf430731798909317)]:
  - @fluojs/core@2.0.0

## 1.0.6

### Patch Changes

- [#2727](https://github.com/fluojs/fluo/pull/2727) [`2c09f35`](https://github.com/fluojs/fluo/commit/2c09f3541a6ffb33a26e045f531fbecbabd5dfe7) Thanks [@ayden94](https://github.com/ayden94)! - Traverse array, Set, and Map members automatically with `ValidateNested`, matching the documented collection contract without requiring `each: true`.

- [#2636](https://github.com/fluojs/fluo/pull/2636) [`94f6518`](https://github.com/fluojs/fluo/commit/94f6518bf26b6bb412759c48d043e05e153ce533) Thanks [@ayden94](https://github.com/ayden94)! - Prevent validation decorators declared on derived DTOs from mutating inherited field-level or class-level metadata on base DTOs.

- [#2299](https://github.com/fluojs/fluo/pull/2299) [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896) Thanks [@ayden94](https://github.com/ayden94)! - Add the documented `@fluojs/core/request-pipeline` metadata integration seam and migrate validation, serialization, and OpenAPI internals to it instead of importing `@fluojs/core/internal` directly.

- Updated dependencies [[`d7e3a98`](https://github.com/fluojs/fluo/commit/d7e3a981e9edd6ec098af1827b2081c49c5197e7), [`337c0e2`](https://github.com/fluojs/fluo/commit/337c0e2eeeabce3c4e6fa1749c6919f62a88d925), [`ea78a19`](https://github.com/fluojs/fluo/commit/ea78a1985114392a1658509bd7132987dd289942), [`e8dd36e`](https://github.com/fluojs/fluo/commit/e8dd36e53e1be1bc96f69587cc7d3641ffdf3896)]:
  - @fluojs/core@1.1.0

## 1.0.5

### Patch Changes

- [#2023](https://github.com/fluojs/fluo/pull/2023) [`fc95494`](https://github.com/fluojs/fluo/commit/fc95494fdd3972c7bade7043c8031bbc55742f12) Thanks [@ayden94](https://github.com/ayden94)! - Avoid installing `Symbol.metadata` during validation and serialization imports, export the public `TransformFunction` type from serialization, and add regression coverage for documented validation and HTTP serialization contracts.

## 1.0.4

### Patch Changes

- [#1994](https://github.com/fluojs/fluo/pull/1994) [`45b50e6`](https://github.com/fluojs/fluo/commit/45b50e649b5f3a833555523c20b11d3bb0a07f5b) Thanks [@ayden94](https://github.com/ayden94)! - Align validation and serialization edge contracts with regression coverage for IP options, dangerous keys, custom scalar validators, cyclic arrays, and mixed object graphs.

- Updated dependencies [[`d675879`](https://github.com/fluojs/fluo/commit/d675879e7401c248baff4576974bc519c2aa6629)]:
  - @fluojs/core@1.0.3

## 1.0.3

### Patch Changes

- [#1923](https://github.com/fluojs/fluo/pull/1923) [`794ebf3`](https://github.com/fluojs/fluo/commit/794ebf3123f50165fb7a1c909c1c575dbd431a1b) Thanks [@ayden94](https://github.com/ayden94)! - Complete the public TSDoc baseline for validation decorator exports so generated API documentation includes matching parameter and return metadata.

## 1.0.1

### Patch Changes

- [#1840](https://github.com/fluojs/fluo/pull/1840) [`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986) Thanks [@ayden94](https://github.com/ayden94)! - Preserve mapped DTO field metadata through documented subclassing patterns while preventing subset and partial DTO helpers from inheriting base class-level validators that depend on omitted or optional fields.

- Updated dependencies [[`3aa93d9`](https://github.com/fluojs/fluo/commit/3aa93d9bbea28342f225b727f2ec0640acdf7986)]:
  - @fluojs/core@1.0.1

## 1.0.0

### Patch Changes

- b15ac1b: Return deterministic validation errors for malformed validation roots and document nested DTO instance preservation during materialization.
- 1dda8b5: Ensure first-party standard decorator modules install `Symbol.metadata` before decorated classes evaluate, preventing missing metadata bags in runtimes such as Bun.
- 65a08db: Harden nested DTO lazy factory resolution and keep latitude/longitude validation aligned with strict no-coercion scalar validation.
- 8422e56: Reject malformed `materialize()` root payloads before DTO constructors or field initializers run, preserving request-boundary safety for invalid inputs.
- Updated dependencies [4fdb48c]
- Updated dependencies [c5aebdf]
- Updated dependencies [33987e4]
- Updated dependencies [fa0ecca]
- Updated dependencies [aaab8c4]
  - @fluojs/core@1.0.0

## 1.0.0-beta.4

### Patch Changes

- [#1619](https://github.com/fluojs/fluo/pull/1619) [`b15ac1b`](https://github.com/fluojs/fluo/commit/b15ac1bacccf53b39862ef0243182107840e9a3a) Thanks [@ayden94](https://github.com/ayden94)! - Return deterministic validation errors for malformed validation roots and document nested DTO instance preservation during materialization.

- [#1703](https://github.com/fluojs/fluo/pull/1703) [`65a08db`](https://github.com/fluojs/fluo/commit/65a08db23814e2234bf5739fecf04f710b02a996) Thanks [@ayden94](https://github.com/ayden94)! - Harden nested DTO lazy factory resolution and keep latitude/longitude validation aligned with strict no-coercion scalar validation.

- Updated dependencies [[`aaab8c4`](https://github.com/fluojs/fluo/commit/aaab8c440caddbf32e7657b859e36a238c7ea3f0)]:
  - @fluojs/core@1.0.0-beta.5

## 1.0.0-beta.3

### Patch Changes

- [#1544](https://github.com/fluojs/fluo/pull/1544) [`1dda8b5`](https://github.com/fluojs/fluo/commit/1dda8b5e8c949123125dfc73a4e20ad98b1e7cf5) Thanks [@ayden94](https://github.com/ayden94)! - Ensure first-party standard decorator modules install `Symbol.metadata` before decorated classes evaluate, preventing missing metadata bags in runtimes such as Bun.

- Updated dependencies [[`4fdb48c`](https://github.com/fluojs/fluo/commit/4fdb48ca03c76a4164856cd1f9cb18c743bfbad3)]:
  - @fluojs/core@1.0.0-beta.4

## 1.0.0-beta.2

### Patch Changes

- [#1504](https://github.com/fluojs/fluo/pull/1504) [`8422e56`](https://github.com/fluojs/fluo/commit/8422e566e4d22b466542ef457d36c2e99e1a634a) Thanks [@ayden94](https://github.com/ayden94)! - Reject malformed `materialize()` root payloads before DTO constructors or field initializers run, preserving request-boundary safety for invalid inputs.

- Updated dependencies [[`c5aebdf`](https://github.com/fluojs/fluo/commit/c5aebdfe141bda72a6701516c48ace0f5caf5ee2)]:
  - @fluojs/core@1.0.0-beta.3
