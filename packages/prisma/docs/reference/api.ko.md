# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### `PrismaModule`

- `PrismaModule.forRoot(options)` / `PrismaModule.forRootAsync(options)`
- `forRoot(...)`와 `forRootAsync(...)`도 이름 있는/scoped 등록을 위해 `name`을 받을 수 있으며, 이름 없는 등록을 전역 provider로 export해야 할 때 `global?: boolean`을 받을 수 있습니다.
- `forRootAsync(...)`는 client와 transaction 설정을 factory에서 반환하는 DI-aware Prisma 옵션을 받습니다. 모듈 identity와 visibility가 factory 실행 전에 결정되도록 `name` 또는 `global`은 최상위 async 등록 옵션에 전달하세요.
- `forRootAsync(...)`는 애플리케이션 컨테이너마다 옵션을 한 번 resolve하여, 별도 bootstrap 사이에서 클라이언트 라이프사이클과 요청 트랜잭션 격리를 보존합니다.
- `strictTransactions: true` 설정 시 트랜잭션 미지원 환경에서 즉시 예외를 발생시킵니다.
- `strictTransactions`가 `false`이면 클라이언트가 interactive `$transaction`을 제공하지 않을 때 직접 실행으로 fallback합니다.
- sync 및 async 등록 모두에서 `client`는 실제 object/function handle이어야 하며, 누락된 handle은 모듈 등록 또는 async bootstrap 중 거부됩니다.
- 이름 있는 등록의 `name`은 public token 생성 전에 trim되며, 빈 이름은 거부됩니다.

### `PrismaService<TClient>`

- `current(): TClient | PrismaTransactionClient<TClient>`
  - 현재 컨텍스트에 맞는 트랜잭션 클라이언트 또는 루트 클라이언트를 반환합니다.
- `transaction(fn, nativeOptions?, boundary?): Promise<T>`
  - 대화형 트랜잭션 내에서 함수를 실행합니다. 이미 트랜잭션 컨텍스트가 활성화되어 있으면 callback은 그 컨텍스트를 재사용하며, 새 Prisma 트랜잭션 경계가 열리지 않기 때문에 중첩 native 트랜잭션 옵션은 거부됩니다. shutdown이 시작된 뒤에는 새 outer transaction boundary를 거부합니다.
- `requestTransaction(fn, signal?, nativeOptions?, boundary?): Promise<T>`
  - HTTP 요청 라이프사이클에 특화된 트랜잭션 경계를 실행합니다. Abort를 인식하고, shutdown 중에는 disconnect 전에 열린 요청 트랜잭션을 drain하며, Prisma client가 `signal` 옵션을 거부하면 해당 옵션 없이 재시도합니다. `transaction()`과 마찬가지로 중첩 호출은 활성 트랜잭션 컨텍스트를 재사용하고, 트랜잭션 설정을 조용히 무시하지 않도록 중첩 native 옵션을 거부합니다.

Provider가 `current()`, `transaction(...)`, `requestTransaction(...)`, `createPlatformStatusSnapshot()` 같은 wrapper 메서드만 필요로 한다면 `PrismaService<TClient>`를 사용하세요. 생성된 Prisma Client delegate를 직접 호출하는 repository 주입에는 `PrismaServiceFacade<TClient>`를 사용하세요. module이 소유하는 주입 facade는 활성 트랜잭션이 있으면 해당 트랜잭션 client로, 없으면 root client로 호출을 전달합니다. `PrismaService.createFacade(...)`는 제거되었으므로 `PrismaModule.forRoot(...)` / `forRootAsync(...)`로 등록하고 `PrismaService`를 주입하세요.

`boundary?: TransactionBoundaryOptions<T>`는 기존 인자 **뒤**의 Fluo 전용 옵션이며 Prisma에 전달하는 native 옵션과 섞지 않습니다. `fn`은 기존 async callback입니다. commit 경로는 등록 hook drain 뒤 원래 `T`를 반환하고, opt-in rollback 경로는 [반환값으로 롤백 선택](../guides/rollback.ko.md#반환값으로-롤백-선택)의 반환·오류 규칙을 따릅니다.

- `afterCommit(callback: AfterCommitCallback): void`
  - 열린 native transaction scope에 callback을 등록하며 직접 실행하지 않습니다. 미지원·native transaction 없음·scope 밖·닫힌 scope에서는 거부됩니다.

### `Transaction`

- `Transaction(accessor, nativeOptions?, boundary?)`: canonical explicit-target 형식입니다. Accessor가 Prisma wrapper를 선택하고 native 옵션과 Fluo policy를 분리해 마지막에 둡니다. Accessor가 `null` 또는 `undefined`를 반환하면 트랜잭션 러너와 데코레이터가 적용된 메서드 본문이 시작되기 전에 거부되며, 비어 있는 accessor 반환값에 대해 자동 service 탐색이 폴백으로 사용되지 않습니다. 기존 options-only, 무인자, accessor-plus-boundary 호출은 legacy 호환 overload로 남습니다.

- 지원하는 호출은 `Transaction()`, `Transaction(nativeOptions)`, `Transaction(nativeOptions, boundary)`, `Transaction(accessor)`, `Transaction(accessor, nativeOptions, boundary)`, `Transaction(accessor, boundary)`입니다. Accessor 함수가 없으면 boundary policy는 둘째 인자에 둡니다. 세 번째 인자(명시적 `undefined` 포함)는 정책을 조용히 버리는 대신 strict TypeScript에서 거부하고, 런타임에서는 메서드 본문 실행 전 decorator 생성 시점에 `TypeError`를 던집니다.

- 서비스 계층 트랜잭션 경계를 위한 표준 TC39 method decorator입니다. 일반 코드는 accessor를 전달하며 자동 service/facade 탐색은 기존 단일 target 서비스에만 호환 동작으로 남습니다.

### 커밋 후 작업 export

모두 root `@fluojs/prisma`에서 import합니다.

- `AfterCommitCallback`: `() => void | Promise<void>`.
- `TransactionBoundaryOptions<T = unknown>`: `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`.
- `createPrismaRollbackObserver(...)`: [공개 네이티브 관찰 도우미](../guides/rollback.ko.md)입니다.
- `TransactionRollbackObserver`: `run<T>(callback): Promise<T>`로 owner observation scope를 열고 `beginAttempt(transaction)`으로 native attempt를 연결하는 고급 capability 계약입니다.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>`는 독립적으로 확인한 rollback 성공만 반환하고 실패/불확실성은 오류로 보고합니다. Sentinel 일치나 no-op 함수로 구현하지 마세요.
- `TransactionRollbackUnconfirmedError`: 양의 native rollback 확인이 없어 정상 Result를 반환할 수 없음을 나타냅니다.
- `TransactionRollbackCapabilityError`: opt-in rollback을 지원하지 않는 경계에서 callback 전에 발생합니다.
- `TransactionRollbackOnlyError`: 중첩 opt-in 실패로 rollback-only인 owner가 루트 실패값을 반환할 수 없을 때 발생하며, `readonly result: unknown`에 첫 중첩 실패값을 담습니다.
- `AfterCommitCapabilityError`: 요청한 native commit capability가 없거나 미지원 경계에 hook을 등록할 때의 오류.
- `AfterCommitError extends AggregateError`: `readonly committed = true`, `results: readonly PromiseSettledResult<void>[]`로 모든 FIFO 결과를 제공하고 상속한 `errors`로 모든 실패를 제공합니다.

### 요청 트랜잭션

- `PrismaService.requestTransaction(...)`은 명시적인 애플리케이션 소유 요청 경계를 열고 request cancellation signal을 받습니다.
- `PrismaTransactionInterceptor`는 제거되었습니다. 기존 interceptor 등록은 `requestTransaction(...)`을 호출하는 애플리케이션 소유 interceptor 또는 controller 경계로 마이그레이션하세요.

### `PRISMA_CLIENT` (Token)

원시 `PrismaClient` 인스턴스를 위한 주입 토큰입니다.

### `PRISMA_OPTIONS` (Token)

`PrismaService`가 소비하는 공개 런타임 옵션을 위한 주입 토큰이며, 공개 형태는 `{ strictTransactions: boolean; rollbackObserver?: TransactionRollbackObserver }`입니다.
`rollbackObserver`를 등록하면 resolve된 옵션이 등록한 observer 객체를 참조 그대로 노출하고, 등록하지 않으면 `rollbackObserver` key를 아예 생략합니다.
이는 등록 identity, client ownership, visibility metadata까지 담는 패키지 내부 정규화 모듈 옵션 토큰보다 의도적으로 좁은 표면이며, 그 내부 토큰은 공개 API가 아닙니다.

### 플랫폼 status

- `createPrismaPlatformStatusSnapshot(input)`: Prisma readiness, health, ownership, ALS 기반 transaction context를 보고하는 persistence platform status snapshot을 생성합니다.

### 이름 있는 Prisma 토큰 헬퍼

- `getPrismaClientToken(name?)`
- `getPrismaOptionsToken(name?)`
- `getPrismaServiceToken(name?)`

이 헬퍼들은 `name`이 없으면 기본 이름 없는 토큰을 반환하고, `name`이 있으면 해당 등록 전용 토큰을 반환합니다.
`getPrismaOptionsToken(name?)`은 `PRISMA_OPTIONS`와 같은 공개 형태(`{ strictTransactions: boolean; rollbackObserver?: TransactionRollbackObserver }`, 등록한 observer 객체의 참조 노출과 미등록 시 key 생략 포함)를 resolve합니다.
이 헬퍼가 이름 있는 등록을 대상으로 삼는 공개 방법이며, 정규화 모듈 옵션 토큰 같은 내부 구현 토큰은 의도적으로 export하지 않습니다.

### 관련 export 타입

- `PrismaAsyncModuleOptions<TClient, TTransactionClient, TTransactionOptions>`
- `PrismaModuleOptions`
- `PrismaClientLike`
- `PrismaHandleProvider`
- `PrismaServiceFacade<TClient>`
- `PrismaTransactionClient<TClient>`
- `InferPrismaTransactionClient<TClient>`
- `InferPrismaTransactionOptions<TClient>`
- `PrismaPlatformStatusSnapshotInput`
  - `createPrismaPlatformStatusSnapshot(...)`의 입력 계약입니다. 바깥 service 또는 manual transaction boundary가 열려 있지 않다면 `activeTransactionBoundaries`를 생략할 수 있으며 snapshot은 `0`으로 보고합니다.
