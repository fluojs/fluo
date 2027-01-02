# Mock helpers from explicit subpaths

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./mocks.ko.md)

**Breaking migration:** import `ShallowMock` / `PrototypeMock` instead of `createMock` / `createDeepMock`, call `ShallowMock.create(...)` / `PrototypeMock.create(...)`, and rename `DeepMocked<T>` imports to `ShallowMocked<T>`. The old names are removed; neither helper performs recursive mocking.

`ShallowMock.create(partial, options)` preserves supplied values and lazily creates a stable `vi.fn()` for each missing property. Supply data properties explicitly; nested objects and return values are not mocked. `PrototypeMock.create(Type)` creates spies for own and inherited prototype methods, including symbol keys, without running constructors or evaluating accessors. Its result is a plain test double, not a class instance; supply instance fields and arrow-function members manually.

```ts
import { PrototypeMock, ShallowMock } from '@fluojs/testing/mock';
import { vi } from 'vitest';

const repo = ShallowMock.create<UserRepository>({ findById: vi.fn() });
const mailer = PrototypeMock.create(MailService);
```

`asMock(fn)` accepts only a function and narrows it to Vitest `Mock<T>`; it is not an arbitrary-value cast. `mockToken(token, value)` creates a `ValueProvider` descriptor shaped as `{ provide: token, useValue: value }` for provider registration, not a tuple. Provider overrides require `.overrideProvider(token).useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, or `.useExisting(otherToken)`; `useValue` preserves every payload as a literal, including provider-shaped objects. `ShallowMock.create(..., { strict: true })` rejects access to unspecified members. `ShallowMocked<T>` is exposed from the root `@fluojs/testing` package, `@fluojs/testing/types`, and `@fluojs/testing/mock`; all three paths intentionally share the same Vitest-compatible mock type boundary without importing Vitest peer declarations through non-mock runtime helpers. Consumers that do not use Vitest should import only non-mock helpers from `@fluojs/testing/module` or the harness subpaths.

Install Vitest `^4.1.11 || ^5.1.2` in the consuming workspace. Without it, `@fluojs/testing/mock` fails both at import and during strict type checking. The root and `/module` need no Vitest runtime or declarations. Check Vitest's own Vite peer separately: Vitest `5.1.2` rejects Vite `6.2.0` even though `@fluojs/vite` accepts it.
