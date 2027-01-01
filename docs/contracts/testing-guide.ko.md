# 테스트 요구사항 (Testing Requirements)

<p><strong><kbd>한국어</kbd></strong> <a href="./testing-guide.md">English</a></p>

`Test`는 app과 testing module 생성을 위한 유일한 공개 entrypoint이며 `@fluojs/testing` 또는 `@fluojs/testing/module`에서 import합니다. **Breaking migration:** free-function import를 `Test`로 바꾸고 `Test.createApp(options)` / `Test.createTestingModule(options)`를 사용하세요. 기존 app subpath는 제거됩니다. Provider override에는 `overrideProvider(token).useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, `.useExisting(otherToken)` 중 하나를 사용하고, 제거된 두 인자 호출은 `.useValue(value)`로 바꾸세요. Application HTTP test는 synthetic app/module `dispatch(...)` 경로 대신 `app.request(...).send()`를 사용합니다. 각 harness class는 기존 conformance/portability subpath에서 import하고 free factory 대신 `XHarness.create(options)`를 호출하세요. Option, override, assertion, cleanup은 유지합니다. [패키지 migration 안내](../../packages/testing/README.ko.md#빠른-시작)를 참고하세요.

Vitest 프로젝트에서 단위·통합 테스트를 `src/`와 `test/`에 둔다면 두 파일명 규칙을 모두 포함하세요. 그렇지 않으면 `.spec.tsx` 파일을 발견하지 못한 채 검사가 통과할 수 있습니다.

```ts
import { fluoDecoratorsPlugin } from '@fluojs/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })],
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'test/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: ['@fluojs/core/metadata-preload'],
  },
});
```

## 테스트 유형 (Test Types)

| 테스트 유형 | 필수 적용 표면 | 저장소 기준 도구 및 패턴 |
| --- | --- | --- |
| Unit | 네트워크나 외부 프로세스 의존성이 없는 순수 provider 로직, helper, 실패 분기 | Vitest를 직접 사용합니다. `@fluojs/testing/mock`은 명시적 double을 위한 `ShallowMock.create(...)`, `PrototypeMock.create(...)`를 제공합니다. |
| Integration | 하나의 애플리케이션 슬라이스 안에서 수행하는 실제 module graph 컴파일, provider override, DI visibility 점검 | `Test.createTestingModule({ rootModule })`을 사용한 뒤 `.compile()` 전에 `overrideProvider(token).useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, `.useExisting(otherToken)` 중 하나로 각 provider를 교체합니다. |
| E2E 스타일 HTTP | 실제 HTTP 스택을 통과하는 request dispatch, guard, interceptor, DTO validation, response writing | `@fluojs/testing`의 `Test.createApp({ rootModule })`을 사용한 뒤, app-level route assertion에는 `app.request(method, path).header(...).query(...).principal(...).body(...).send()`를 우선 사용합니다. Cookie-bound route는 `cookies`를 받는 object overload를 사용하며, header parsing 없이 정규화된 `FrameworkRequest.cookies`에 직접 매핑합니다. 저장소 예제는 이 방식으로 `/health`, `/ready`, `/metrics`, auth, CRUD route를 검증합니다. |
| Platform conformance | 프레임워크 지향 플랫폼 패키지와 이식성에 민감한 adapter | 변경이 runtime 또는 adapter contract에 영향을 주는 경우 `@fluojs/testing/platform-conformance`, `@fluojs/testing/http-adapter-portability`, `@fluojs/testing/web-runtime-adapter-portability`, `@fluojs/testing/fetch-style-websocket-conformance`를 사용합니다. |

`ShallowMock.create(...)`는 shallow proxy mock을 만들고, `PrototypeMock.create(Type)`은 constructor 실행이나 재귀 mocking 없이 자체 및 상속 prototype-method spy를 만듭니다. 두 헬퍼는 `ShallowMocked<T>`를 사용합니다. 필요한 data property, instance field, arrow-function member는 명시적으로 제공하세요. `mockToken(token, value)`는 공개 헬퍼로 유지되며 tuple이 아니라 `ValueProvider` descriptor `{ provide: token, useValue: value }`를 반환합니다. Override에는 `.overrideProvider(token).useValue(value)`를 우선 사용하고, descriptor를 재사용할 때는 자체를 넘기지 말고 `.overrideProvider(token).useValue(mockToken(token, value).useValue)`로 값만 전달하세요.

## canonical fluo TDD ladder (Canonical fluo TDD Ladder)

fluo 기능을 테스트 주도 개발(TDD)로 만들 때는 다음 ladder를 사용합니다.

1. **Unit**: 빠른 service, controller, helper, failure branch 테스트는 `src/**` 아래 source 가까이에 둡니다. 클래스를 직접 구성하고 명시적 fake를 넘기거나, typed double이 설정을 명확하게 만들 때 `@fluojs/testing/mock`의 `ShallowMock.create(...)`, `PrototypeMock.create(...)`, 함수만 받아 Vitest `Mock<T>`로 좁히는 `asMock(fn)`, `mockToken(...)` 헬퍼를 사용합니다.
2. **Slice/module integration**: role-specific slice 테스트에서는 `Test.createTestingModule({ rootModule })`로 프로덕션과 같은 형태의 module graph를 컴파일합니다. 이 계층은 DI wiring, provider visibility, lifecycle hook, 그리고 `.compile()` 전 `overrideProvider(token).useValue(value)`, `.useClass(Type)`, `.useFactory(factory, inject?)`, `.useExisting(otherToken)`을 통한 명시적 provider 교체를 검증하는 위치입니다.
3. **HTTP e2e-style**: request-pipeline 테스트는 전용 app-level test 영역에 두고 `Test.createApp({ rootModule })`로 virtual app을 만듭니다. header, query parameter, request body, 정규화된 cookie record, principal, response assertion에는 route assertion helper인 `app.request(...).send()`를 사용하고, assertion 실패 후에도 resource가 해제되도록 app은 `finally`에서 닫습니다. Cookie는 `app.request({ path, cookies })` object overload로 전달하며, helper는 `Cookie` header를 parse하지 않고 해당 record를 `FrameworkRequest.cookies`에 직접 할당합니다. 직접 dispatcher 테스트는 더 낮은 수준의 boundary 자체가 대상인 framework-internal, runtime, adapter, compatibility contract에만 둡니다.
4. **Platform/conformance**: `@fluojs/testing/*-conformance`와 portability harness subpath는 adapter/runtime package 전용으로 남겨 둡니다. 애플리케이션 기능 테스트는 platform-facing contract를 증명하는 경우가 아니면 이 harness를 사용하지 않습니다.

권장 프로젝트 구조:

```txt
src/users/
  users.service.test.ts
  users.controller.test.ts
  users.slice.test.ts

test/
  app.e2e.test.ts
```

NestJS에서 온 경우 metadata 기반 추론을 기대하지 말고 개념을 명시적으로 대응시키세요.

| NestJS 패턴 | fluo 패턴 |
| --- | --- |
| `Test.createTestingModule({ imports: [...] })` | 검증할 slice를 import하는 명시적 root module과 함께 `Test.createTestingModule({ rootModule })`을 사용합니다. |
| 초기화된 Nest app에 대한 Supertest e2e | 네트워크 소켓을 열지 않고 `Test.createApp({ rootModule })`을 만든 뒤 `app.request(method, path).send()`를 사용합니다. |
| 기본 suffix로 `.spec.ts` 사용 | 기본 suffix는 `.test.ts`를 사용하고, scope가 중요하면 `.slice.test.ts`, `.e2e.test.ts`처럼 role-specific 이름을 사용합니다. |

fluo의 테스트 설정은 런타임 모델과 같습니다. 표준 decorator, 명시적 DI token, 작성자가 정의한 module graph를 따릅니다. 테스트는 컴파일할 `rootModule`을 이름으로 지정해야 하며, fluo는 TypeScript design metadata나 legacy reflection flag로 dependency를 추론하지 않습니다. `compile()`은 `overrideProvider(token).useFactory(...)` replacement를 포함한 effective singleton class 및 factory provider의 lifecycle hook을 실행합니다. NestJS migration에서는 request-level 테스트를 metadata-driven module imports 뒤에 숨은 shared application instance로 다루지 말고 `Test.createApp(...).request(...).send()` 시나리오로 다루세요.

수동 `FrameworkRequest`/`FrameworkResponse` stub, `makeRequest(...)`, raw `FluoFactory.create(...)` 테스트는 framework internal, adapter/runtime, compatibility contract에 남겨 둡니다. 이들은 기본 app-developer HTTP 경로보다 의도적으로 낮은 수준의 테스트입니다.

`Test.createApp(...)`은 request-facing 테스트에서 runtime HTTP bootstrap option surface를 따릅니다. 호출자가 app-level middleware를 넘기면, 테스트 헬퍼는 request-context middleware를 추가하면서 호출자의 middleware chain을 제거하지 않습니다.

`overrideModule(source, replacement)`는 테스트 전용 module graph rewrite입니다. source module의 decorator metadata를 변경하면 안 되며, 컴파일된 testing module은 provider 해석에는 replacement module definition을 사용하더라도 diagnostics와 graph assertion을 위해 원래 `rootModule`과 `modules[].type` identity를 유지해야 합니다.

Testing-module builder는 `compile()`이 `TestingModuleRef`를 반환할 때까지 내부에서 생성한 container를 소유합니다. Override 적용, bootstrap lifecycle 작업, 최종 singleton 동기화가 실패하면 `compile()`은 reject하기 전에 복구할 수 없는 해당 container를 dispose합니다. Cleanup이 성공하면 원래 compile 실패를 다시 던지고, disposal도 실패하면 원래 실패와 cleanup 실패를 담은 `AggregateError`를 보고합니다. 성공적으로 반환된 `TestingModuleRef`는 caller-owned container lifecycle을 유지합니다. reference를 보관한 뒤 `finally` 또는 `afterEach`에서 `await module.container.dispose()`를 unconditional하게 호출하세요. 그러면 통과, 실패, 조기 반환 테스트 모두 resource를 해제합니다. 완료된 disposal은 idempotent하며 teardown error는 surface됩니다. operation과 teardown이 모두 실패할 수 있는 코드는 operation error를 mask하지 말고 두 오류를 함께 보존해야 합니다.

`@fluojs/vite`는 `fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })`를 통한 지원 Vitest decorator 엔트리포인트입니다. package export가 바뀔 때는 이 public export와 `@fluojs/core/metadata-preload` setup을 export-map과 build surface 검증에 포함하세요.

`@fluojs/testing`은 `engines.node`를 생략합니다. 본문이 있는 RFC `QUERY`를 실제 Node 리스너로 검증하려면 여전히 Node.js `^24.11.0 || ^26.0.0`이 필요합니다. 선택적 peer인 Vitest는 `@fluojs/testing/mock`에 필요하며 가상 HTTP 요청에는 필요하지 않습니다. Mock helper와 `ShallowMocked<T>` type은 Vitest-compatible mock type boundary를 의도적으로 사용합니다. `ShallowMocked<T>`는 root `@fluojs/testing` 패키지, `@fluojs/testing/types`, `@fluojs/testing/mock`에서 사용할 수 있습니다. Vitest를 실행하지 않는 소비자는 `@fluojs/testing/module`, harness subpath 같은 non-mock entrypoint를 우선 사용하세요.

## React Consumer Loop

React consumer coverage는 synthetic React test runtime을 추가하지 않고 같은 ladder를 확장합니다.

1. Pure helper를 통해 render policy와 metadata composition을 unit test합니다.
2. Direct page return, missing-renderer diagnostic, DTO, request scope, response ownership을
   `Test.createApp({ rootModule })`와 `app.request(...).send()`로 검증합니다.
3. Positive/negative generated-route fixture를 TypeScript로 compile하고 CI에서 non-mutating
   `fluo typegen ... --check`를 실행합니다.
4. Aligned hydration과 `onRecoverableError`로 보고되는 의도적인 mismatch를 검증합니다.
5. Production Playwright hydration과 JavaScript-disabled native form submit을 일반
   `POST` → `303` → `GET` path로 실행합니다.

Evidence는 owning seam에 분산해 유지합니다. `@fluojs/react` unit, `@fluojs/cli` typegen 및 compile fixture,
`@fluojs/testing` request dispatch, official React example의 hydration/browser test가 각각 자기 boundary를
검증합니다. 일반 fixture가 이미 real HTTP dispatcher와 application renderer를 compose할 수 있으므로 반복
setup만으로 React-specific helper를 정당화하지 않습니다.

## 명령어 (Commands)

| 명령어 | 용도 |
| --- | --- |
| `pnpm test` | 저장소 루트에서 workspace Vitest 스위트를 실행합니다. |
| `pnpm vitest run --project packages` | release readiness check에서 쓰는 split project layout으로 package 테스트를 실행합니다. |
| `pnpm vitest run --project apps` | release readiness check에서 쓰는 split project layout으로 app project 테스트를 실행합니다. |
| `pnpm vitest run --project examples` | release readiness check에서 쓰는 split project layout으로 example application 테스트를 실행합니다. |
| `pnpm vitest run --project tooling` | release readiness check에서 쓰는 split project layout으로 tooling 테스트를 실행합니다. |
| `pnpm verify` | build, typecheck, lint, test 순서의 저장소 검증 체인을 실행합니다. |
| `pnpm verify:platform-consistency-governance` | testing 또는 release requirement가 바뀔 때 governed docs와 contract consistency를 검증합니다. |
| `pnpm verify:release-readiness` | `pnpm build`, `pnpm typecheck`, split Vitest projects, `pnpm --dir packages/cli sandbox:matrix`, governance checks를 포함한 canonical release gate를 실행합니다. |

## 커버리지 요구사항 (Coverage Requirements)

- 저장소는 `package.json`이나 governance tooling에서 단일 전역 라인 커버리지 비율을 정의하지 않습니다. 커버리지는 하나의 숫자 임계값이 아니라 contract surface 기준으로 강제됩니다.
- 모든 동작 변경은 영향을 받은 package, example, tooling project 안에서 테스트를 추가하거나 갱신해야 합니다. 가장 가까운 기존 `*.test.ts` 파일이 기본 배치 위치입니다.
- Module wiring 변경은 provider registration, 명시적 provider 교체, DI resolution이 계속 실행되도록 `Test.createTestingModule(...)` 기반 integration coverage를 유지해야 합니다.
- Request-facing HTTP 변경은 `Test.createApp(...).request(...).send()` 기반 request-level coverage를 유지해야 합니다. Direct dispatch test는 low-level dispatch boundary 자체가 검토 대상인 경우에만 적합합니다.
- Platform 및 adapter 변경은 runtime portability에 영향을 줄 때 `@fluojs/testing` harness subpath를 통한 conformance 또는 portability coverage를 유지해야 합니다.
- Release-governed testing 변경은 `pnpm verify:release-readiness`가 사용하는 split Vitest project 모델에서 녹색 상태를 유지해야 합니다. 로컬 `pnpm test` 통과만으로 그 split project run을 대체하지 않습니다.

### 테스트 보존·통합·재작성 기준 (Test Preservation, Consolidation, and Rewrite)

위 ladder와 [행동 계약 규칙](./behavioral-contract-policy.ko.md)에 따라 공개 행동 계약을 실제로 검증할 수 있는 가장 낮은 테스트 경계를 우선합니다. 더 빠르거나 낮은 계층이라는 이유만으로 DI wiring, request pipeline, 실제 listener, adapter-native hook, runtime portability, 실패 또는 cleanup을 해당 경계에서 관찰하는 증거를 제거하지 않습니다.

- **보존:** 독립적인 실행 경계나 입력, 상태, 실패, 관찰 결과를 보호하는 테스트를 유지합니다. 같은 공유 harness라도 서로 다른 실제 platform 또는 adapter에서 실행하면 각각의 계약을 보호할 수 있습니다.
- **통합:** 같은 platform에서 같은 의미의 입력과 상태, 관찰 표면, 단언을 반복하는 테스트는 통합할 수 있습니다. 공통 helper, 같은 테스트 이름, 유사한 setup만으로 중복을 판단하지 않습니다.
- **재작성:** 대체 테스트가 기존 계약을 실제로 검증할 수 있을 때 경계나 구조를 바꿉니다. 실제 회귀 검출 증거 또는 구체적인 전후 대응 관계로 실행 경계, 의미 있는 입력과 실패 상태, 관찰 결과, 누락될 수 있는 독립 단언을 설명합니다. 동등한 증거가 아직 없다면 기존 테스트를 유지하거나 대체 증거를 보강합니다. 테스트 수와 최종 GREEN만으로 동등성을 판단하지 않습니다.
- **추가:** 기존 실행 테스트가 보호하지 않는 회귀, 상태, 관찰 표면 또는 실행 경계를 검증하는 테스트를 추가합니다.

Fastify 파일럿 (#4400, PR #4543)은 실제 Fastify listener의 JSON/text `rawBody` 보존 및 multipart `rawBody` 제외를 검증하던 standalone 테스트 두 개를 기존 `HttpAdapterPortabilityHarness` 호출에 통합했습니다. JSON/text의 HTTP 201과 정확한 parsed/raw 결과, multipart의 HTTP 201, `body: { name: 'Ada' }`, `fileCount: 1`, `hasRawBody: false` 단언은 유지했습니다. 반면 native Fastify `preHandler`에서 multipart `rawBody` 부재를 확인하는 테스트와 `rawBody` capture 중 `maxBodySize` 초과 시 413을 확인하는 테스트는 framework-visible 정상 응답과 다른 독립 경계 및 실패 증거이므로 보존했습니다. 이 사례는 다른 adapter의 테스트를 일괄 삭제하라는 권고가 아닙니다.

기존 PR 리뷰에서 다음 질문으로 판단을 돕습니다. 별도의 필수 gate나 전수 기록을 요구하지 않습니다.

- 새 테스트는 기존 테스트가 보호하지 않는 어떤 회귀, 상태, 관찰 표면 또는 실행 경계를 보호하는가?
- 삭제·통합·재작성하는 테스트를 대체할 실제 실행 테스트는 무엇인가?
- 어떤 입력·결과·실패·cleanup 단언이 빠질 수 있으며, 전후 대응 관계 또는 회귀 검출 증거로 어떻게 확인하는가?
