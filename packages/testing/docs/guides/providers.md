# Provider and module overrides

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./providers.ko.md)

## Common Patterns

`Test.createApp(...)` creates its HTTP shell through `FluoFactory.create` and keeps
the caller's middleware after its request-context middleware. It accepts Factory
`logger` and middleware policies. Security headers now default on for the same
baseline as real applications; use `securityHeaders: false` when a test explicitly
needs a header-free baseline. Ordinary tests still use `app.request(...).send()`;
they do not need to open a listener or register process signals. See the
[HTTP Factory migration](../../../../docs/getting-started/migrate-http-factory.md).

### Override providers before compilation

```ts
import { Test } from '@fluojs/testing';
import { vi } from 'vitest';

const module = await Test.createTestingModule({ rootModule: AppModule })
  .overrideProvider(USER_REPOSITORY)
  .useValue({
    create: vi.fn().mockResolvedValue({ id: '1', name: 'Alice' }),
  })
  .compile();

let testError: unknown;
let testFailed = false;
let disposeError: unknown;
let disposeFailed = false;

try {
  const service = await module.resolve(UserService);
} catch (error: unknown) {
  testError = error;
  testFailed = true;
} finally {
  try {
    await module.container.dispose();
  } catch (error: unknown) {
    disposeFailed = true;
    disposeError = error;
  }
}

if (testFailed) {
  if (disposeFailed) {
    throw new AggregateError(
      [testError, disposeError],
      'Test and testing module disposal both failed.',
    );
  }

  throw testError;
}

if (disposeFailed) {
  throw disposeError;
}
```

Each override starts with `overrideProvider(token)` and chooses exactly one provider kind: `.useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, or `.useExisting(otherToken)`. Retain every successfully compiled module and dispose its caller-owned `container` from `finally` (or `afterEach` for suite setup) so passing, failing, and early-returning tests all release lifecycle resources. A completed `container.dispose()` is idempotent. Teardown failures surface; when an in-flight assertion can also fail, report both errors (for example with `AggregateError`) rather than suppressing or replacing the assertion failure.

`compile()` follows production module-bootstrap semantics for lifecycle-bearing singleton providers, including module-declared and overridden factory providers: it resolves the effective provider graph, runs `onModuleInit()` for each resolved instance, then runs `onApplicationBootstrap()` in the same provider order before the testing module is returned. The builder owns its internally created container until that return: if applying overrides, running lifecycle hooks, or synchronizing resolved singletons fails, it disposes the container before rejecting. Successful cleanup preserves the original compile failure; a cleanup failure is reported with the original failure in an `AggregateError`. Successful `TestingModuleRef` behavior is unchanged, and callers retain ownership of `module.container.dispose()` through an unconditional `finally` or `afterEach` cleanup. `get()` keeps DI ownership semantics for synchronous singleton and multi-provider paths, so repeated sync reads reuse the same singleton contributions and the container can still clean them up.

### Preserve module identity with `overrideModule()`

`Test.createTestingModule({ rootModule })` requires an explicit root module so tests compile the same module graph shape that production bootstrap uses. When `overrideModule(source, replacement)` swaps imported modules, the compiled testing module preserves the original `rootModule` and compiled `modules[].type` identities while using the replacement imports for provider resolution. This keeps diagnostics, graph assertions, and module-introspection helpers tied to the application module classes you authored instead of synthetic test-only wrapper classes.

```ts
const module = await Test.createTestingModule({ rootModule: AppModule })
  .overrideModule(StripeModule, FakeStripeModule)
  .compile();

let assertionError: unknown;

try {
  expect(module.rootModule).toBe(AppModule);
  expect(module.modules.some((compiledModule) => compiledModule.type === BillingModule)).toBe(true);
} catch (error: unknown) {
  assertionError = error;
  throw error;
} finally {
  try {
    await module.container.dispose();
  } catch (disposeError: unknown) {
    if (assertionError) {
      throw new AggregateError(
        [assertionError, disposeError],
        'Module override assertion and testing module disposal both failed.',
      );
    }

    throw disposeError;
  }
}
```
