# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

공유 graph/trace/live/timing 데이터 선언의 소유자는 [`@fluojs/diagnostics`](../../../diagnostics/README.ko.md)입니다. 기존 `@fluojs/core/internal` Studio type import는 공유 선언 재노출로 유지됩니다. 새 data-only consumer는 diagnostics를 사용하고 metadata 실행부는 core에 남겨 두세요. [Import 마이그레이션](../../../../docs/getting-started/migrate-diagnostics.ko.md)은 선택 사항입니다.

Breaking 선언 변경은
[Core와 DI migration 가이드](../../../../docs/getting-started/migrate-core-di-declarations.ko.md)를
따르세요. `Global`은 `Module({ global: true })`로 대체하며 injection은 variadic만
지원합니다. 기존 token 배열은 spread하고 scope 값은 literal로 지정하세요.

Own과 effective metadata read는 의도적으로 다릅니다. `getOwnClassDiMetadata`는
클래스 자체 record만 반환하며, `getClassDiMetadata`와 `getInheritedClassDiMetadata`는
명시적인 빈 inject 목록을 포함해 base-to-leaf override를 적용합니다. Module metadata는
class-local입니다. Request-pipeline seam의 `getOwnConstructorRequestPipelineMetadataBag`는
constructor 자체 bag만 읽고 `getRequestPipelineMetadataBag`는 inherited key를 포함합니다.
이 reader 구분, frozen snapshot, write-version invalidation은 대체 authoring API가 아닙니다.

Root package는 `@fluojs/persistence`가 소유하고 `@fluojs/prisma`, `@fluojs/drizzle`, `@fluojs/mongoose`가
공유하는 transaction boundary primitive도 재노출합니다. 기존 코드에서는
`AfterCommitCallback`, `TransactionBoundaryOptions`,
`AfterCommitCapabilityError`, `AfterCommitError`,
`TransactionRollbackCapabilityError`, `TransactionRollbackOnlyError`,
`TransactionRollbackUnconfirmedError`를 `@fluojs/core`에서 계속 import하거나 canonical `@fluojs/persistence`를 사용하세요. 각 ORM
root는 같은 값과 타입을 re-export하므로 import 경로가 달라도 `instanceof` identity가
유지됩니다. 구체 Driver rollback observer와 Mongoose `AfterCommitCleanupError`는 계속
driver가 소유하며 공통 observation 선언은 persistence에 있습니다.
[선택적인 import 전환](../../../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

- **데코레이터**: `Module`, `Inject`, `Scope`
- **에러**: `FluoError`, `InvariantError`, `FluoCodeError`, `FluoErrorOptions`, `formatTokenName`, `AfterCommitCapabilityError`, `AfterCommitError`, `TransactionRollbackCapabilityError`, `TransactionRollbackOnlyError`, `TransactionRollbackUnconfirmedError`
- **메타데이터 런타임**: `ensureMetadataSymbol`, `getModuleMetadata`
- **Typed public token**: `publicToken<T>(namespace)`, `PublicToken<T>`
- **타입**: `Constructor<T>`, `Token<T>`, `InjectionToken<T>`, `ForwardRefToken<T>`, `OptionalInjectToken<T>`, `MaybePromise<T>`, `AsyncModuleOptions`, `MetadataPropertyKey`, `MetadataSource`, `AfterCommitCallback`, `TransactionBoundaryOptions<T>`
- **Lifecycle hook 타입**: `OnModuleInit`, `OnApplicationBootstrap`, `OnModuleDestroy`, `OnApplicationShutdown`, `LifecycleHooks`
- **Request-pipeline 통합 seam**: `@fluojs/core/request-pipeline`을 통한 DTO validation/binding 메타데이터 헬퍼와 표준 데코레이터 metadata bag reader
- **내부 서브패스**: `@fluojs/core/internal`을 통한 더 넓은 메타데이터 헬퍼, 컨트롤러/라우트 헬퍼, injection 헬퍼, clone 유틸리티
