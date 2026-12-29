# 명시적인 의존성 메타데이터

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./metadata.md)

`@Inject(...)`는 리플렉션 기반 추론 대신 코드 안에서 의존성 토큰을 직접 드러냅니다. 이 데코레이터는 표준 클래스 데코레이터이므로 constructor parameter나 property가 아니라 생성자 토큰을 선언할 클래스 위에 붙입니다. 상속된 constructor 토큰을 명시적으로 비우려면 `@Inject()`를 사용하면 됩니다.

```ts
const CONFIG_TOKEN = Symbol('CONFIG_TOKEN');

@Inject(CONFIG_TOKEN)
class UsesConfigValue {
  constructor(private readonly config: Config) {}
}
```

여러 constructor 토큰은 `@Inject(A, B)`처럼 variadic 호출로 지정하면 dependency metadata가 표준 데코레이터 사용 방식과 맞게 유지됩니다. 기존 목록은 `@Inject(...tokens)`로 spread합니다. 제거된 `@Inject([A, B])` 형태는 타입 검사에서 거부되고 런타임에서 `TypeError`를 던집니다. `@Inject()`의 상속 토큰 지우기는 유지됩니다. 데코레이션 시점에 아직 사용할 수 없는 토큰은 해당 토큰만 `ForwardRef.create(...)`로 감싸고, 없어도 되는 의존성은 해당 토큰만 `Optional.create(...)`로 감쌉니다. 이 wrapper helper들은 `@fluojs/di`가 제공하는 runtime DI helper입니다. `@fluojs/core`는 `@Inject(...)`가 받는 공유 wrapper 타입만 export합니다.

```ts
import { Inject } from '@fluojs/core';
import { ForwardRef, Optional } from '@fluojs/di';

@Inject(ForwardRef.create(() => AuditLogger), Optional.create(CacheClient))
class UsesDeferredAndOptionalDeps {}
```

## 형제 패키지를 위한 공용 메타데이터 헬퍼

`getModuleMetadata()`는 테스트와 도구에서 read-only 모듈 inspection을 할 수 있도록 공개 루트 엔트리포인트에서 사용할 수 있습니다. `@fluojs/validation`, `@fluojs/serialization`, `@fluojs/openapi` 같은 request-pipeline 패키지는 DTO validation/binding 및 표준 데코레이터 metadata bag 접근을 위해 문서화된 `@fluojs/core/request-pipeline` 메타데이터 통합 seam을 사용합니다. 더 넓은 내부 메타데이터 reader/writer는 `@fluojs/core/internal` 아래에 있으며, `@fluojs/di`, `@fluojs/http`, `@fluojs/runtime` 같은 패키지들이 같은 메타데이터 모델을 공유할 수 있게 합니다.

애플리케이션 코드는 공개 데코레이터, `ensureMetadataSymbol()`, read-only module metadata inspection을 `@fluojs/core`에서 import해야 합니다. `@fluojs/core/internal` 서브패스는 메타데이터 레코드, 컨트롤러/라우트 헬퍼, injection/validation 헬퍼, clone 유틸리티가 필요한 fluo 패키지를 위한 경로입니다. 표준 metadata bag helper는 current/native `Symbol.metadata`와 fallback symbol이 섞인 lookup을 처리합니다. 어느 era에서 온 own metadata든 같은 key에 대해서는 어느 era에서 온 inherited metadata보다 우선하지만, child가 다른 key만 소유한 경우 parent constructor의 inherited key는 계속 보입니다. DI와 모듈 그래프 hot path의 allocation을 줄이기 위해 `getModuleMetadata()`, `getOwnClassDiMetadata()`, `getInheritedClassDiMetadata()`, `getClassDiMetadata()`는 frozen snapshot을 반환하며 write 사이에는 같은 reference를 재사용할 수 있습니다. 이 결과, collection 필드, class DI wrapper-token entry(`ForwardRefToken` / `OptionalInjectToken`), module provider descriptor wrapper와 middleware route-config wrapper(그 안의 `routes` 배열 포함)는 immutable로 취급해야 합니다. 데코레이션 이후 caller가 소유한 dependency wrapper 객체를 변경해도 저장된 class DI metadata를 다시 쓸 수 없습니다. `useValue` payload 객체와 runtime middleware/guard/interceptor instance는 mutable reference로 유지되며 이 snapshot 때문에 freeze되지 않습니다. 다른 metadata reader는 각 reader의 테스트가 stable-reference 재사용을 문서화하지 않는 한 기존 defensive-read 동작을 유지합니다.

내부 injection metadata 헬퍼 `defineInjectionMetadata()`와 `getInjectionSchema()`는 deprecated이며 다음 `@fluojs/core` major 릴리스에서 제거됩니다. 런타임 동작과 export는 그대로 유지됩니다.

First-party package integration은 하나의 JavaScript realm 안에서 호환되는 사본 간에 명시적으로 versioned metadata store를 공유하기 위해 internal metadata registry를 사용할 수 있습니다. Registry는 metadata만 전달합니다. Application, provider, request, container state를 process-global로 만들지 않으며 entry는 원래 metadata target이 weak하게 소유합니다.

Internal `RouteMetadata.method` declaration은 string을 받으므로 `@fluojs/http`가 built-in method 및 reserved `ALL` wildcard sentinel과 함께 canonical uppercase custom HTTP method token을 저장할 수 있습니다. Method-token validation과 `ALL` reservation은 이 low-level metadata record가 아니라 public HTTP decorator가 소유합니다.

```ts
import { getModuleMetadata } from '@fluojs/core';

const metadata = getModuleMetadata(AppModule);
console.log(metadata.providers);
```
