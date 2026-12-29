# Canonical TDD Ladder

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./testing-strategy.ko.md)

For application features, build tests from the smallest explicit dependency boundary outward:

1. **Unit**: place `*.test.ts` files next to the service, controller, helper, or failure branch under `src/**`. Construct the class directly with explicit fakes, or use `@fluojs/testing/mock` helpers when typed mocks keep setup readable.
2. **Slice/module integration**: add `*.slice.test.ts` files for DI wiring and provider override coverage with `Test.createTestingModule({ rootModule })`.
3. **HTTP e2e-style**: place app-level tests such as `test/app.e2e.test.ts` around the virtual request pipeline with `Test.createApp({ rootModule })` and `app.request(...).send()` as the route assertion helper. Keep raw dispatcher tests for framework-internal, runtime, adapter, or compatibility contracts where that lower-level boundary is the subject.
4. **Platform/conformance**: use harness subpaths only for adapter/runtime package contracts, not ordinary application feature coverage.

```txt
src/users/
  users.service.test.ts
  users.controller.test.ts
  users.slice.test.ts

test/
  app.e2e.test.ts
```

fluo differs from NestJS by requiring tests to name an explicit `rootModule`. The testing utilities compile the module graph you authored instead of inferring dependencies from legacy TypeScript design metadata or reflection flags.
