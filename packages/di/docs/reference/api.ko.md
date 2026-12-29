# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

`ForwardRef.create(fn)`과 `Optional.create(token)`이 wrapper 생성을 소유하며
resolver와 token을 resolve하지 않고 identity를 보존한 frozen plain record를 반환합니다.
Metadata와 provider 등록은 계속 wrapper record를 snapshot합니다. Core와 DI는
공유 타입 `ForwardRefToken<T>`과 `OptionalInjectToken<T>`을 같은 이름으로 export합니다.
제거된 생성 함수, runtime scope namespace, 이전 wrapper 타입 이름에는 호환 alias가
없습니다. [Core와 DI migration 가이드](../../../../docs/getting-started/migrate-core-di-declarations.ko.md)를
따르세요. `Optional.create`는 DI token factory이며 별개의 HTTP `Optional` field decorator가 아닙니다.

| Surface | 종류 | 설명 |
|---|---|---|
| `Container` | Root export | 메인 DI 컨테이너 클래스입니다. `new Container()`는 인자를 받지 않고 루트 컨테이너를 만들며, child request scope는 package가 소유하고 `createRequestScope()`로 생성합니다. constructor 인자를 전달하면 `ContainerResolutionError`를 던집니다. |
| `container.register(...providers)` | `Container` instance method | 하나 이상의 프로바이더를 등록합니다. |
| `container.override(...providers)` | `Container` instance method | 호출 단위로 원자적으로 기존 provider를 교체하고 cached instance를 무효화하며 다음 replacement resolution이 계속되기 전에 오래된 instance dispose가 settle되도록 보장합니다. |
| `container.resolve<T>(token)` | `Container` instance method | 토큰을 인스턴스로 비동기 해석합니다. |
| `container.inspectResolutionState()` | `Container` instance method | snapshot read-only map view, frozen provider record, controlled cache adoption을 통해 cache ownership을 보존해야 하는 testing/tooling helper를 위한 지원 대상 framework-owned container introspection seam을 노출합니다. 애플리케이션 코드는 `has(...)`와 `resolve(...)`를 우선 사용하세요. |
| `container.createRequestScope()` | `Container` instance method | 요청 스코프 의존성을 위한 자식 컨테이너를 생성합니다. parent에 연결되고 request scope가 활성화되며 root singleton cache를 공유하는 컨테이너를 얻는 유일한 지원 경로입니다. |
| `container.has(token)` | `Container` instance method | 컨테이너나 부모에 토큰이 등록되어 있는지 확인합니다. |
| `container.hasRequestScopedDependency(token)` | `Container` instance method | 토큰 해석 시 provider 그래프에 request-scoped 의존성이나 순환이 있어 request-scope 컨테이너가 필요할 수 있는지 확인합니다. |
| `container.dispose()` | `Container` instance method | parent/root cache보다 request child를 먼저 정리하고 active 시도를 공유하며, 이후 명시적 호출에서 실패한 `onDestroy()` hook만 재시도합니다. |
| `ForwardRef.create(fn)` | 선언 순서 문제를 위해 조회를 지연하는 토큰 래퍼를 반환합니다. 실제 생성자 순환을 해석 가능하게 만들지는 않습니다. |
| `isForwardRef(value)` | `ForwardRef.create(...)`가 만든 값인지 확인하는 type guard입니다. 커스텀 provider tooling이 DI token wrapper와 통합될 때 사용할 수 있습니다. |
| `Optional.create(token)` | 하나의 의존성을 optional로 표시하는 토큰 래퍼를 반환합니다. 누락된 optional dependency는 `undefined`로 해석됩니다. |
| `isOptionalToken(value)` | `Optional.create(...)`이 만든 값인지 확인하는 type guard입니다. provider 수준 `inject` 배열을 검사할 때 사용할 수 있습니다. |
| `Scope` | `'singleton'`, `'request'`, `'transient'`의 타입 전용 union입니다. Decorator는 `@fluojs/core`에서 import합니다. |
| Provider types | `Provider`, `ClassProvider`, `FactoryProvider`, `ValueProvider`, `ExistingProvider`는 `register(...)`와 `override(...)`가 받는 공개 registration shape를 설명합니다. |
| Token wrapper types | `ForwardRefToken`과 `OptionalInjectToken`은 `ForwardRef.create(...)`와 `Optional.create(...)`이 반환하는 wrapper 값을 설명합니다. |
| Container helper types | `ClassType`, `Disposable`, `RequestScopeContainer`는 typed provider 선언, teardown hook, request-scope helper 경계를 지원합니다. |
| Container introspection helper types | `ContainerResolutionState`, `ContainerResolutionCacheOwner`, `ContainerFactoryResolutionState`는 `inspectResolutionState()`가 반환하는 read-only graph/cache view와 controlled cache adoption helper를 설명합니다. |
| `FactoryResolutionKind` | Root export | container 진단과 introspection을 위해 factory provider가 동기적으로 반환했는지(`sync`) 또는 promise를 통해 반환했는지(`async`)를 분류합니다. |
| `NormalizedProvider` | 컨테이너가 검증한 provider record shape를 위한 compatibility-only 공개 타입입니다. provider를 작성할 때는 `Provider`나 구체 provider interface를 우선 사용하세요. normalized record 생성은 컨테이너가 소유합니다. |
| `@fluojs/di/internal` | sibling fluo package가 자체 순회 전에 컨테이너의 canonical provider validation을 적용할 수 있도록 `validateProviderInputs(...)`를 노출하는 package-integration seam입니다. 애플리케이션 코드는 계속 `Container`를 통해 provider를 등록해야 합니다. |
| `DiErrorContext` | DI error에 붙는 구조화된 context입니다. 로그와 테스트가 token, scope, module, dependency chain, hint를 검사할 수 있게 합니다. |
| 에러 클래스 | `InvalidProviderError`, `ContainerResolutionError`, `RequestScopeResolutionError`, `ScopeMismatchError`, `CircularDependencyError`, `DuplicateProviderError`. 패키지 경계에서는 `isDiError(...)`를 사용하세요. 이 함수는 호환되는 중복 사본 사이에서 버전이 있는 DI 소유자 규약과 필수 공통 필드를 검증합니다. |

multi-provider 토큰을 resolve하면 등록 순서대로 해석된 값의 배열이 반환됩니다.

Alias provider도 `multi: true`를 받습니다. 각 alias는 class, factory, value
contribution과 함께 자신의 등록 위치에 target의 해석된 값을 추가합니다.

```typescript
class Plugin {}
const PLUGINS = Symbol('plugins');
const container = new Container().register(
  Plugin,
  { provide: PLUGINS, useValue: 'first', multi: true },
  { provide: PLUGINS, useExisting: Plugin, multi: true },
);
const plugins = await container.resolve<unknown[]>(PLUGINS);
// ['first', the same instance returned by container.resolve(Plugin)]
await container.dispose();
```

Alias는 target의 scope를 따릅니다. singleton identity를 공유하고, request target은
해석하는 request scope를 사용하며, transient target은 매번 새로 해석합니다.
singleton consumer가 request-scoped alias target을 포함한 multi token을 주입받으면
어떤 factory나 constructor도 실행되기 전에 `ScopeMismatchError`가 발생합니다.
`hasRequestScopedDependency(...)`도 이 target을 추적합니다.
`override(...)`는 alias contribution을 포함한 전체 multi set을 교체하며,
같은 token의 single replacement와 multi replacement를 한 호출에서 섞을 수 없습니다.
`multi`를 생략하거나 `false`로 지정하면 기존 single-alias 해석을 유지합니다.
실행 가능한 근거: `packages/di/src/container-multi-alias.test.ts`.
