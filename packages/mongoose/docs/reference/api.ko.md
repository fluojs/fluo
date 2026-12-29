# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

| 트랜잭션 API | 입력과 완료 |
| --- | --- |
| `transaction(fn, boundary?): Promise<T>` | 기존 async `fn` 뒤에 Fluo `boundary`를 추가합니다. commit 경로는 hook drain 뒤 원래 결과를 반환하며 opt-in rollback은 [반환·오류 규칙](../guides/rollback.ko.md)을 따릅니다. |
| `requestTransaction(fn, signal?, boundary?): Promise<T>` | 기존 request `AbortSignal` 뒤에 `boundary`를 받습니다. |
| `afterCommit(callback: AfterCommitCallback): void` | 열린 native scope에 등록하며 즉시 실행하지 않습니다. 미지원·native transaction 없음·scope 밖·닫힌 scope는 거부됩니다. |
| `Transaction(accessor, boundary?)` | Canonical explicit-target 형식입니다. Fluo `boundary`는 둘째 인자이며 무인자 탐색은 기존 단일 target용 legacy 호환 동작입니다. |

경계 API의 `boundary?: TransactionBoundaryOptions<T>`는 Fluo 전용이며 native Mongoose 옵션 인자는 추가하지 않습니다. `afterCommit` 자체에는 boundary 인자가 없습니다.

Root `@fluojs/mongoose`의 추가 export:

- `AfterCommitCallback`: `() => void | Promise<void>`.
- `TransactionBoundaryOptions<T = unknown>`: `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`.
- `TransactionRollbackCapabilityError`: opt-in rollback을 지원하지 않는 경계에서 callback 전에 발생합니다.
- `TransactionRollbackOnlyError`: 중첩 opt-in 실패로 rollback-only인 owner가 루트 실패값을 반환할 수 없을 때 발생하며, `readonly result: unknown`에 첫 중첩 실패값을 담습니다.
- `AfterCommitCapabilityError`: 요청한 native commit capability가 없거나 미지원 경계에 hook을 등록할 때의 오류.
- `AfterCommitError extends AggregateError`: `readonly committed = true`와 `results: readonly PromiseSettledResult<void>[]`로 모든 FIFO 결과를 제공하고 상속한 `errors`로 모든 실패를 제공합니다.
- `AfterCommitCleanupError extends AggregateError`: hook 등록 또는 `requireAfterCommit: true` opt-in이 있는 수동 session 경계의 확인된 commit 이후 cleanup 실패를 보고하는 별도 클래스입니다. `readonly committed = true`, cleanup 실패인 `cause`, hook-only FIFO `results: readonly PromiseSettledResult<void>[]`, cleanup-first `errors`를 제공합니다. `AfterCommitError`의 하위 클래스가 아닙니다.

- `MongooseConnection.saveDocument(document, options?)` — native save option과 document identity를 보존하면서 현재 트랜잭션 session으로 기존 문서를 명시적으로 저장합니다.
- `MongooseModule.forRoot(options)` / `MongooseModule.forRootAsync(options)`
- `MongooseConnection`
- `MongooseConnection.createPlatformStatusSnapshot()` — platform observability surface를 위해 health/readiness, resource ownership, 활성 request/session drain 수, strict transaction 지원 진단을 보고합니다.
- `MongooseConnection.model<TModel>(name, ...args)` — 활성 트랜잭션 밖에서는 원본 모델을, 안에서는 facade를 반환합니다. facade는 원본 모델이나 connection을 변형하지 않고 `create`, `find`, `findOne`, `aggregate`, `bulkWrite`의 지원되는 overload가 호출될 때 활성 세션을 조회합니다.
- `Transaction`
- `MONGOOSE_CONNECTION`, `MONGOOSE_DISPOSE`, `MONGOOSE_OPTIONS`
- `createMongoosePlatformStatusSnapshot(...)`
- sync 및 async 등록 모두에서 `connection`은 실제 object/function handle이어야 하며, 누락된 handle은 모듈 등록 또는 async bootstrap 중 거부됩니다.
- `Transaction`은 서비스 계층 세션 트랜잭션 경계를 위한 표준 TC39 method decorator입니다. 일반 코드는 accessor를 전달하며 `this.conn`, decorated instance, 하나의 고유한 중첩 `this.*.conn` collaborator 탐색은 legacy 단일 target 호환 동작으로만 남습니다.

### 관련 export 타입

- `MongooseModuleOptions<TConnection>`
- `MongooseAsyncModuleOptions<TConnection>`
- `MongooseConnectionLike`
- `MongooseSessionLike`
- `MongooseModelFacade`
- `MongooseHandleProvider`
- `MongoosePlatformStatusSnapshotInput`
