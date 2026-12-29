# 프로바이더 및 모듈 재정의

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./providers.md)

## 주요 패턴

`Test.createApp(...)`는 `FluoFactory.create`로 HTTP shell을 만들며 request-context
middleware 뒤에 호출자의 middleware를 유지합니다. Factory의 `logger`와
middleware policy를 받습니다. 실제 앱과 같은 기본값으로 security headers가
켜지므로, header 없는 baseline을 명시적으로 시험할 때는 `securityHeaders: false`를
사용하세요. 일반 테스트는 계속 `app.request(...).send()`를 사용하며 listener를
열거나 process signal을 등록할 필요가 없습니다.
[HTTP Factory migration](../../../../docs/getting-started/migrate-http-factory.ko.md)을 참고하세요.

### 컴파일 전 프로바이더 오버라이드

```typescript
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

각 override는 `overrideProvider(token)`으로 시작하고 `.useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, `.useExisting(otherToken)` 중 정확히 하나의 provider kind를 선택합니다. 성공적으로 컴파일된 모든 module을 보관하고 caller-owned `container`는 `finally`(suite setup은 `afterEach`)에서 dispose하여 통과, 실패, 조기 반환 테스트 모두 lifecycle resource를 해제하세요. 완료된 `container.dispose()` 호출은 idempotent합니다. Teardown 실패는 surface되며, in-flight assertion도 실패할 수 있다면 어느 하나를 suppress하거나 assertion failure를 대체하지 말고(예: `AggregateError`) 두 오류를 함께 보고하세요.

`compile()`은 module에 선언했거나 override한 factory provider를 포함해 lifecycle hook이 있는 singleton provider에 대해 production module bootstrap과 같은 의미를 따릅니다. effective provider graph를 해석하고, testing module을 반환하기 전에 provider 순서대로 각 instance의 `onModuleInit()`을 실행한 뒤 `onApplicationBootstrap()`을 실행합니다. Builder는 반환 시점까지 내부에서 생성한 container를 소유합니다. Override 적용, lifecycle hook 실행, resolved singleton 동기화가 실패하면 reject하기 전에 container를 dispose합니다. Cleanup이 성공하면 원래 compile 실패를 그대로 보존하고, cleanup도 실패하면 원래 실패와 cleanup 실패를 `AggregateError`로 함께 보고합니다. 성공한 `TestingModuleRef`의 동작은 바뀌지 않으며 호출자는 unconditional `finally` 또는 `afterEach` cleanup을 통해 `module.container.dispose()`의 소유권을 계속 가집니다. `get()`은 synchronous singleton 및 multi-provider 경로에서도 DI ownership 의미를 보존하므로, 반복 sync read는 같은 singleton contribution을 재사용하고 container가 해당 instance를 계속 정리할 수 있습니다.

### `overrideModule()` 사용 시 모듈 identity 보존

`Test.createTestingModule({ rootModule })`에는 명시적인 루트 모듈이 필요합니다. 그래야 테스트가 프로덕션 bootstrap과 같은 모듈 그래프 형태를 컴파일합니다. `overrideModule(source, replacement)`로 import된 모듈을 교체해도, 컴파일된 testing module은 provider 해석에 replacement import를 사용하면서 원래 `rootModule`과 컴파일된 `modules[].type` identity를 보존합니다. 따라서 diagnostics, graph assertion, module introspection 헬퍼는 테스트 전용 synthetic wrapper 클래스가 아니라 사용자가 작성한 애플리케이션 모듈 클래스에 계속 연결됩니다.

```typescript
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
