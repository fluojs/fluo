# canonical TDD ladder

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./testing-strategy.md)

애플리케이션 기능 테스트는 가장 작은 명시적 dependency boundary에서 시작해 바깥쪽으로 확장합니다.

1. **Unit**: `src/**` 아래 service, controller, helper, failure branch 가까이에 `*.test.ts` 파일을 둡니다. 클래스를 직접 구성하고 명시적 fake를 넘기거나, typed mock이 설정을 읽기 쉽게 만들 때 `@fluojs/testing/mock` 헬퍼를 사용합니다.
2. **Slice/module integration**: DI wiring과 provider override coverage에는 `Test.createTestingModule({ rootModule })` 기반 `*.slice.test.ts` 파일을 추가합니다.
3. **HTTP e2e-style**: `test/app.e2e.test.ts` 같은 app-level 테스트는 `Test.createApp({ rootModule })`와 route assertion helper인 `app.request(...).send()`로 virtual request pipeline을 검증합니다. Raw dispatcher test는 lower-level boundary 자체가 대상인 framework-internal, runtime, adapter, compatibility contract에만 둡니다.
4. **Platform/conformance**: harness subpath는 일반 애플리케이션 기능 coverage가 아니라 adapter/runtime package contract에만 사용합니다.

```txt
src/users/
  users.service.test.ts
  users.controller.test.ts
  users.slice.test.ts

test/
  app.e2e.test.ts
```

fluo는 테스트가 명시적인 `rootModule`을 이름으로 지정해야 한다는 점에서 NestJS와 다릅니다. 테스트 유틸리티는 legacy TypeScript design metadata나 reflection flag에서 dependency를 추론하지 않고, 작성자가 만든 module graph를 컴파일합니다.
