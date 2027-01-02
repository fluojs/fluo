# 명시적 서브패스의 mock 헬퍼

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./mocks.md)

**Breaking migration:** `createMock` / `createDeepMock` 대신 `ShallowMock` / `PrototypeMock`을 import하고 `ShallowMock.create(...)` / `PrototypeMock.create(...)`를 호출하며, `DeepMocked<T>` import는 `ShallowMocked<T>`로 바꾸세요. 기존 이름은 제거되며 두 헬퍼 모두 재귀 mocking을 하지 않습니다.

`ShallowMock.create(partial, options)`는 제공한 값을 보존하고 누락된 각 속성에 같은 `vi.fn()`을 지연 생성합니다. Data property는 명시적으로 제공하세요. 중첩 객체와 반환값은 mock하지 않습니다. `PrototypeMock.create(Type)`은 constructor 실행이나 accessor 평가 없이 symbol key를 포함한 자체 및 상속 prototype method의 spy를 만듭니다. 결과는 class instance가 아닌 일반 test double이므로 instance field와 arrow-function member는 직접 제공하세요.

```typescript
import { ShallowMock, PrototypeMock } from '@fluojs/testing/mock';
import { vi } from 'vitest';

const repo = ShallowMock.create<UserRepository>({ findById: vi.fn() });
const mailer = PrototypeMock.create(MailService);
```

`asMock(fn)`은 함수만 받아 Vitest `Mock<T>`로 좁히며, 임의의 값을 변환하는 cast가 아닙니다. `mockToken(token, value)`는 tuple이 아니라 provider 등록을 위한 `{ provide: token, useValue: value }` 형태의 `ValueProvider` descriptor를 만듭니다. Override에는 `.overrideProvider(token).useValue(value)`를 우선 사용하세요. 이 헬퍼를 쓴다면 descriptor 자체가 아니라 `.overrideProvider(token).useValue(mockToken(token, value).useValue)`로 값만 전달하세요. `ShallowMock.create(..., { strict: true })`는 지정하지 않은 member 접근을 거부합니다. `ShallowMocked<T>`는 root `@fluojs/testing` 패키지, `@fluojs/testing/types`, `@fluojs/testing/mock`에서 모두 노출됩니다. 세 경로는 Vitest peer declaration을 non-mock runtime helper로 끌어들이지 않으면서 같은 Vitest-compatible mock type boundary를 공유합니다. Vitest를 사용하지 않는 소비자는 `@fluojs/testing/module`, 또는 harness subpath에서 non-mock helper만 import하세요.

mock 헬퍼를 사용할 워크스페이스에 Vitest `^4.1.11 || ^5.1.2`를 설치하세요. 설치하지 않으면 `@fluojs/testing/mock`의 import와 strict 타입 검사가 모두 실패합니다. 루트와 `/module`에는 Vitest 런타임이나 타입 선언이 필요하지 않습니다. Vitest 자체의 Vite peer도 따로 확인하세요. `@fluojs/vite`가 허용하는 Vite `6.2.0`을 Vitest `5.1.2`는 허용하지 않습니다.
