# 2. Generate a feature

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./generators.ko.md)

Generate a feature slice; some schematics auto-register in the module, while others are files-only and must be wired manually.

```bash
fluo generate module users
fluo generate module users --with-slice-test
fluo generate resource users
fluo generate resource users --with-slice-test
fluo generate e2e users
fluo generate controller users
fluo generate service users
fluo generate request-dto users CreateUser
fluo generate service users --dry-run
```

Supported generator kinds and aliases are `controller`/`co`, `e2e`, `guard`/`gu`, `interceptor`/`in`, `middleware`/`mi`, `module`/`mo`, `repo`/`repository`, `request-dto`/`req`, `resource`/`resrc`, `response-dto`/`res`, and `service`/`s`.

Auto-registered generators are `controller`, `service`, `repo`, `guard`, `interceptor`, and `middleware`. Files-only generators are `e2e`, `module`, `request-dto`, `response-dto`, and `resource`.

`fluo generate module <name> --with-slice-test` adds a `*.slice.test.ts` that compiles the authored module with `Test.createTestingModule({ rootModule })`. `fluo generate resource <name>` creates a complete feature slice with a module, controller, service, repository, request DTO, response DTO, and tests; add `--with-slice-test` to include a resource-level slice test that demonstrates provider override and service resolution. It is a files-only/manual-activation generator: it does not wire the resource module into a parent module automatically, and it should not be treated as a `nest g resource` equivalent that activates routes for you. Import the generated module when you are ready to activate the slice.

`fluo generate e2e <name>` writes `test/<name>.e2e.test.ts` with `Test.createApp({ rootModule: AppModule })` and imports `AppModule` from the default starter root module at `../src/app`, so request-pipeline tests live in the same app-level test area as generated starters. Use generated unit tests for direct class behavior, slice tests for DI wiring and overrides, and e2e tests for routes, guards, interceptors, DTO validation, and response writing through the virtual app.

Existing tests must replace the removed `createTestApp` and `createTestingModule` imports with `import { Test } from '@fluojs/testing'`, then call `Test.createApp(...)` and `Test.createTestingModule(...)`. Options, builder chains, request assertions, and public test types remain unchanged. After compilation, put module assertions in `try` and `await testingModule.container.dispose()` in `finally`; app tests likewise use `await app.close()` in `finally`. Regenerate templates or migrate existing files explicitly; upgrading the CLI does not rewrite them.

Request DTO generation accepts the feature directory separately from the DTO class name, so multiple input contracts such as `CreateUser` and `UpdateUser` can live inside the same `src/users/` slice.

Add `--dry-run` to preview the same target resolution, skipped or overwritten file decisions, module auto-registration plan, files-only wiring status, and next-step hint without creating directories, writing files, or updating modules. `--force` still changes existing-file plan entries from `SKIP` to `OVERWRITE` when content would change, and `--target-directory` scopes the preview to that source directory exactly as it does for a real run.

Generator discovery is intentionally limited to the built-in `@fluojs/cli/builtin` collection. External package-owned or app-local generator collections are deferred: `fluo generate` does not scan config files, load arbitrary packages, follow package discovery conventions, or execute workspace-owned collection code. This keeps generator metadata, option schemas, help output, and file-write boundaries deterministic and testable while preserving the shipped generator contract.
