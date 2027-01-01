# 트랜잭션 문맥 계약

<p><a href="./transactions.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->
<!-- fluo:transaction-compatible-copy: same-realm-owner-version, complete-consumed-surface, original-receiver, separate-rollback-after-commit-cleanup-result-identity -->

이 문서는 `@fluojs/persistence`, `@fluojs/prisma`, `@fluojs/drizzle`, `@fluojs/mongoose` 전반의 현재 트랜잭션 문맥 계약을 정의합니다.

`@fluojs/persistence`는 공통 boundary 타입·오류·rollback observation 선언,
Result policy와 FIFO hook settlement 및 abort forwarding·active-work 등록/settlement를 소유합니다.
기존 core/ORM 오류·타입과 runtime root request helper는 원본을 직접 재노출합니다.
공개 import와 primitive API는 [persistence README](../../packages/persistence/README.ko.md),
선택적인 전환은 [migration 안내](../getting-started/migrate-persistence-contracts.ko.md)가 설명합니다.
구체 native observer, ALS, connection/session, callback attempt와 driver cleanup은 각 ORM에 남습니다.
Mongoose observer는 session-owning connection 문맥을 유지하고 `AfterCommitCleanupError`는
Mongoose-owned `AggregateError`의 직접 하위 클래스입니다. Portable primitive는 새 ORM host 지원,
새 retry·savepoint·durability 보장이나 diagnostics/status 소유권 이동을 뜻하지 않습니다.

공통 source는 `packages/persistence/src/{transaction,result-rollback,request-transaction,after-commit}.ts`이고,
`packages/persistence/src/*.test.ts`와 `tooling/governance/after-commit-contract.test.ts`가 이를 검증합니다.
실제 native 및 packed import 검증은 아래 fixture와 duplicate-module-safety 실행 receipt로 별도 확인합니다.

## 호환되는 wrapper 사본

Transaction decorator는 non-enumerable package owner/version capability와 complete consumed wrapper surface를 함께 검증한 경우에만 호환되는 same-realm package 사본의 wrapper 또는 module-owned facade를 받습니다. 해당 wrapper는 원래 receiver로 호출하고 explicit accessor를 보존하며, legacy Prisma discovery는 하나의 unambiguous supported handle로 계속 제한됩니다. 이 인식은 transaction state를 병합하지 않습니다. native rollback confirmation, `shouldRollback`, `requireAfterCommit`, hook discard/drain, cleanup, result identity는 원래 wrapper의 소유로 유지됩니다.

## Canonical 데코레이터 target

일반 서비스 코드는 트랜잭션 owner를 명시적으로 선택합니다.

```ts
@Transaction((self) => self.prisma, prismaNativeOptions, boundary)
@Transaction((self) => self.db, drizzleNativeOptions, boundary)
@Transaction((self) => self.conn, boundary)
```

첫 인자는 항상 target accessor입니다. Prisma와 Drizzle은 accessor 뒤에서만 driver-native 옵션을 받고, 마지막 `boundary`는 Fluo 소유 policy(`requireAfterCommit` 또는 `shouldRollback`)입니다. Mongoose에는 decorator 수준 native-options 인자가 없으므로 boundary가 두 번째 인자로 남습니다. 이 분리는 driver 옵션이 Fluo policy로 해석되는 일을 막고 여러 database나 ORM에서 자동 선택으로 잘못된 handle을 고르는 일을 막습니다.

무인자 탐색은 기존 단일 target 서비스의 legacy 호환 동작으로 남습니다. 일반 예제나 안전한 migration 목적지는 아니므로 다른 registration, database, ORM을 추가하기 전에 accessor로 교체하세요.

## 지원되는 연동

| 패키지 | ambient 문맥 운반체 | 주요 접근 API | 요청 경계 API | 현재 지원 범위 |
| --- | --- | --- | --- | --- |
| `@fluojs/prisma` | `AsyncLocalStorage<TTransactionClient>` | 명시적 `@Transaction((self) => self.prisma, nativeOptions?, boundary?)` | 명시적 애플리케이션 소유 `PrismaService.requestTransaction(...)` | `$transaction(...)`을 사용할 수 있을 때 활성 Prisma interactive transaction client를 공유합니다. |
| `@fluojs/drizzle` | `AsyncLocalStorage<TTransactionDatabase>` | 명시적 `@Transaction((self) => self.db, nativeOptions?, boundary?)` | 명시적 애플리케이션 소유 `DrizzleDatabase.requestTransaction(...)` | `database.transaction(...)`을 사용할 수 있을 때 활성 Drizzle transaction database handle을 공유합니다. |
| `@fluojs/mongoose` | `AsyncLocalStorage<MongooseSessionLike>` | 명시적 `@Transaction((self) => self.conn, boundary?)` | 명시적 애플리케이션 소유 `MongooseConnection.requestTransaction(...)` | `connection.startSession()` 또는 위임된 `connection.transaction(...)`을 사용할 수 있을 때 활성 Mongoose session을 공유합니다. |

## 서비스 트랜잭션 경계 (기본)

fluo에서 트랜잭션을 관리하는 canonical 방법은 서비스 계층의 explicit-target `@Transaction(...)` 데코레이터입니다. 이는 경계를 정의하고 어떤 persistence wrapper가 소유하는지 정확히 지정합니다.

```ts
// 서비스 (기본 경계)
@Transaction((self) => self.prisma)
async createUser(dto) { 
  // 여기의 모든 레포지토리 호출은 동일한 ambient 트랜잭션을 공유합니다
  return this.repo.create(dto); 
}

// 레포지토리 (current-less)
async create(dto) { 
  // 영속성 클라이언트는 자동으로 ambient 트랜잭션을 해석합니다
  return this.prisma.user.create({ data: dto }); 
}
```

### 미래의 ORM 어댑터
fluo 에코시스템에 추가되는 모든 새로운 ORM 연동 패키지는 이 서비스 경계 계약을 충족하는 explicit-target `@Transaction(accessor, ...)` 데코레이터를 노출해야 합니다.

## 문맥 해석 규칙

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 서비스 -> 레포지토리 흐름 | 서비스의 데코레이터가 경계를 설정하며, 레포지토리는 세션을 전달하거나 `current()`에 명시적으로 접근할 필요 없이 클라이언트를 사용합니다. | `packages/core/src/decorators/transaction.ts` (추상), `packages/mongoose/src/connection.ts` (자동 세션) |
| 루트 vs ambient 핸들 | Prisma와 Drizzle 영속성 핸들은 활성 트랜잭션 핸들이 있으면 그 값을, 없으면 루트 client/database를 해석합니다. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts` |
| 이름 있는 Drizzle 핸들 | 이름 있는 Drizzle 핸들은 각각 분리된 ALS context를 소유합니다. multi-client service는 decorator target discovery에 의존하지 않고 `@Transaction((self) => self.analytics)`로 이름 있는 핸들을 명시적으로 선택합니다. | `packages/drizzle/src/named-registration.ts`, `packages/drizzle/src/transaction.ts` |
| Mongoose 문서 저장 helper | `MongooseConnection.saveDocument(document, options?)`는 기존 문서를 위한 opt-in 경로입니다. ambient session과 native save option을 병합하고 document identity를 보존하며, 누락되거나 충돌하는 session을 거부합니다. 직접 `doc.save()` 동작은 바꾸지 않습니다. | `packages/mongoose/src/connection.ts` |
| Mongoose 세션 자동 바인딩 | 지원되는 `MongooseConnection.model(...)` facade 작업(`create`, `find`, `findOne`, `aggregate`, `bulkWrite`)은 ambient 트랜잭션 세션을 자동으로 첨부합니다. 지원되지 않는 model 메서드, `doc.save()`, raw `conn.current().model(...)` 호출, 고급 교차 연결 시나리오에는 명시적인 세션 전달이 필요합니다. | `packages/mongoose/src/connection.ts` |
| Mongoose legacy target 탐색 | 무인자 Mongoose `@Transaction()`은 기존 단일 target 호환을 위해서만 `this.conn`, decorated instance, 하나의 고유한 중첩 `this.*.conn` collaborator를 탐색합니다. 일반 코드는 `@Transaction((self) => self.analytics.conn)` 같은 accessor를 전달합니다. | `packages/mongoose/src/transaction.ts` |
| 중첩 경계 재사용 | 이미 트랜잭션이 활성화되어 있으면 `@Transaction()`은 새 경계를 열지 않고 기존 경계를 재사용합니다. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| 중첩 옵션 제한 | Prisma와 Drizzle은 ambient 트랜잭션이 이미 활성화된 상태에서 중첩 native 트랜잭션 옵션을 허용하지 않습니다. 별도 `boundary`의 `requireAfterCommit`은 native 옵션이 아니라 현재 경계의 capability 요구입니다. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts` |
| strict 모드 | 연동 패키지는 등록된 client/connection이 트랜잭션을 지원하지 않을 때 예외를 던지도록 설정할 수 있습니다. strict 모드가 아니면 트랜잭션 헬퍼는 직접 실행으로 폴백합니다. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| Drizzle legacy target 탐색 | 무인자 또는 options-only Drizzle `@Transaction()`은 기존 단일 target 호환을 위해서만 `this.db`, 직접 property, 중첩 `.db`, decorated instance 순서로 탐색합니다. 일반 코드는 `@Transaction((self) => self.ordersDb)` 같은 accessor를 전달합니다. | `packages/drizzle/src/transaction.ts` |

## 경계 의미론

| 경계 | 현재 동작 | 소스 기준 |
| --- | --- | --- |
| Explicit-target `@Transaction(...)` 경계 | 패키지 wrapper를 선택하고 메서드를 해당 transaction runner로 감싸며 결과 client/session을 ALS에 바인딩합니다. | `packages/prisma/src/service.ts`, `packages/drizzle/src/database.ts`, `packages/mongoose/src/connection.ts` |
| 수동 Prisma 경계 | `PrismaService.transaction(...)`은 `fn`을 `$transaction(...)` 내부에서 실행하고 트랜잭션 클라이언트를 ALS에 바인딩합니다. 인자와 반환값은 [Prisma API](../../packages/prisma/docs/reference/api.ko.md#공개-api-개요)가 소유합니다. | `packages/prisma/src/service.ts` |
| 수동 Drizzle 경계 | `DrizzleDatabase.transaction(...)`은 `fn`을 `database.transaction(...)` 내부에서 실행하고 트랜잭션 데이터베이스를 ALS에 바인딩합니다. 인자와 반환값은 [Drizzle API](../../packages/drizzle/docs/reference/api.ko.md#공개-api-개요)가 소유합니다. | `packages/drizzle/src/database.ts` |
| 수동 Mongoose 경계 | `MongooseConnection.transaction(...)`은 `connection.transaction(...)`에 위임하거나 수동 `startTransaction()` 사이클을 관리합니다. 인자와 반환값은 [Mongoose API](../../packages/mongoose/docs/reference/api.ko.md#공개-api)가 소유합니다. | `packages/mongoose/src/connection.ts` |

Drizzle fail-open fallback은 등록된 database handle이 `database.transaction(...)`을 노출하지 않고 `strictTransactions`가 `false`일 때만 적용됩니다. 이 모드에서 `transaction(...)`과 `requestTransaction(...)`은 callback을 root handle에서 직접 실행하므로 local fake나 점진적 migration 경로는 계속 사용할 수 있지만 rollback 원자성은 없습니다. Fallback callback에서도 root handle은 ALS에 바인딩됩니다. 따라서 중첩 boundary는 이 비원자적 context를 재사용하고, 중첩 request 작업은 ambient request abort signal을 관찰하며, 중첩 직접 callback은 `dispose(database)` 전에 소유 shutdown drain에 남습니다. 누락된 `database.transaction(...)` method를 거부하려면 `strictTransactions: true`를 설정하세요. Method가 없을 때 readiness는 `not-ready`가 되고 helper는 예외를 던집니다. 기존 드라이버가 callback을 await하는지는 검증하지 않습니다.

Mongoose connection ownership은 애플리케이션에 남아 있습니다. `MongooseModule.forRoot(...)`와 `forRootAsync(...)`는 concrete connection handle을 요구하며, 애플리케이션이 `dispose(connection)`을 제공하지 않는 한 raw Mongoose connection을 생성하거나, model을 compile하거나, 닫지 않습니다. Mongoose fail-open fallback은 등록된 connection에 `connection.transaction(...)`과 `startSession()`이 모두 없고 `strictTransactions`가 `false`일 때만 적용됩니다. 이 모드에서 `transaction(...)`과 `requestTransaction(...)`은 rollback 원자성 없이 callback을 직접 실행합니다. 열려 있는 fail-open 수동 `transaction(...)` callback은 종료 중에도 tracking되므로 `dispose(connection)`은 직접 실행이 settle될 때까지 기다립니다. MongoDB transaction 보장이 필요한 production 흐름에서는 `strictTransactions: true`를 설정하세요. 그러면 두 transaction API를 모두 사용할 수 없을 때 readiness가 `not-ready`가 되고 helper가 예외를 던집니다. `MongooseConnection.createPlatformStatusSnapshot()`은 health/readiness surface를 위해 export된 `createMongoosePlatformStatusSnapshot(...)` helper와 같은 진단을 노출합니다.

### Bun 1.4 Drizzle 예외 기반 트랜잭션

루트 `@fluojs/drizzle` wrapper는 Node.js `^24.11.0 || ^26.0.0`을 전체 지원하며, Bun 1.4에서는 `@libsql/client`를 사용하는 `drizzle-orm/libsql` 같은 비동기 드라이버를 조건부로 지원합니다. Runner는 비동기 callback을 native commit 또는 rollback까지 await해야 합니다. 실제 Bun SQLite 테스트에서 ALS transaction handle, commit된 write, 예외 발생 시 행 수 0으로 되돌아가는 rollback, route를 통한 module boundary, 활성 callback 종료 후 disposal을 확인합니다. Bun의 동기 `drizzle-orm/bun-sqlite` runner는 지원하지 않습니다. Await 이후 callback이 예외를 던지기 전에 commit할 수 있어 `current()`가 범위 내 handle을 선택해도 행이 남습니다. `strictTransactions: true`는 누락된 `transaction(...)` method만 검사하며 이 사례를 판별하지 못합니다. 사용자 작업 전에 모든 동기 runner를 부작용 없이 식별하는 방법이 입증되지 않았으므로 일반적인 runtime guard를 도입하지 않습니다.

이 Bun 증거는 예외 기반 트랜잭션과 lifecycle에만 적용됩니다. 아래 Result rollback observer와 after-commit 절은 Node 범위에 남으며, ALS 선택이나 이 SQLite 예외 테스트만으로 Bun의 native observation·hook 보장을 확립하지 않습니다. [Drizzle 패키지 소유 문서](../../packages/drizzle/README.ko.md#런타임-지원)와 [Bun native regression](../../tooling/native-runtime/drizzle-bun-conformance.test.mjs)을 확인하세요.

## 반환값 기반 롤백

이 절은 세 wrapper의 opt-in `shouldRollback`과 공유 transaction owner의 rollback-only 계약을 소유합니다. 공개 import, 정확한 인자 위치와 타입이 지정된 소비자 예제는 [Prisma](../../packages/prisma/docs/guides/rollback.ko.md#반환값으로-롤백-선택), [Drizzle](../../packages/drizzle/docs/guides/rollback.ko.md#반환값으로-롤백-선택), [Mongoose](../../packages/mongoose/docs/guides/rollback.ko.md#반환값으로-롤백-선택) 롤백 가이드가 소유합니다.

| 계약 필드 | 동작 |
| --- | --- |
| 범위와 전제 | 지원되는 Node.js `^24.11.0 \|\| ^26.0.0`에서 같은 Fluo wrapper가 직접 소유하는 native transaction에 적용됩니다. Prisma interactive `$transaction`, Drizzle `database.transaction`, Mongoose delegated transaction 또는 rollback 가능한 native session 경로가 필요합니다. |
| 입력과 기본값 | `TransactionBoundaryOptions<T = unknown>`의 `readonly shouldRollback?: (value: T) => boolean`은 해당 callback이 정상 반환한 값을 동기적으로 판정합니다. 생략하면 기존 예외 기반 동작을 유지합니다. Fluo는 전역 `Result` 타입이나 `ok`, `success`, `error` 필드 규칙을 도입하지 않습니다. 결과 형태와 실패 판정은 소비자가 정합니다. |
| 사전 capability 검사 | `shouldRollback`을 제공했지만 native rollback을 소유할 수 없는 fallback 또는 legacy decorator target이면 사용자 callback **전에** `TransactionRollbackCapabilityError`로 거부합니다. `strictTransactions: false`여도 opt-in을 직접 실행으로 흘려보내지 않습니다. |
| 루트 반환 | 루트 predicate가 `true`이면 native rollback을 수행하고, rollback과 필요한 cleanup이 성공한 뒤 **같은 루트 반환값**을 돌려줍니다. 객체를 복사하거나 내부 제어 예외로 바꾸어 노출하지 않습니다. predicate가 `false`이고 owner가 rollback-only가 아니면 기존 commit과 hook drain 뒤 반환합니다. |
| 중첩 반환과 owner | 같은 wrapper의 중첩 경계는 native transaction, hook queue, rollback-only 상태를 공유합니다. 중첩 predicate가 `true`이면 그 중첩 호출은 원래 값을 반환하되 owner를 해제할 수 없는 rollback-only로 표시하고 **첫 중첩 실패값**을 보존합니다. 이후 성공값이나 잡힌 예외로 이 상태를 지울 수 없습니다. 별도 savepoint나 부분 rollback은 아닙니다. |
| 루트의 최종 판정 | 중첩 실패로 rollback-only인 owner는 루트가 끝나면 rollback합니다. 루트 predicate도 루트 반환값을 거부하면 같은 **루트 실패값**을 반환합니다. 그렇지 않으면, 루트 predicate가 생략된 경우를 포함하여, rollback 뒤 `TransactionRollbackOnlyError`를 던집니다. `readonly result: unknown`은 첫 중첩 실패값이며 소비자가 사용 전에 타입을 좁힙니다. |
| 실패 구분 | native runner가 보고한 commit, rollback, cleanup 오류는 그대로 전파되며 domain 결과나 `TransactionRollbackOnlyError`로 가리지 않습니다. callback 또는 predicate의 예외가 outer native 경계까지 전파되면 예외 기반 rollback 경로를 따릅니다. `TransactionRollbackOnlyError`는 이미 commit된 작업의 hook 실패를 나타내는 `AfterCommitError`나 Mongoose `AfterCommitCleanupError`와 다릅니다. |
| Hook과 재시도 | rollback은 owner의 모든 hook을 폐기합니다. native runner가 callback을 재시도하면 attempt마다 새 owner와 queue를 사용하므로 폐기된 attempt의 실패값·rollback-only·hook이 다음 attempt로 넘어가지 않습니다. Fluo가 별도 재시도 정책을 추가하지 않으며 commit-only retry는 callback을 다시 실행하지 않습니다. |
| 제한과 대안 | raw client가 외부에서 연 transaction, 다른 wrapper·connection, Redis `MULTI/EXEC`는 지원하지 않습니다. savepoint, DB+Redis 원자성, durability, durable outbox, crash recovery 또는 network exactly-once 보장을 추가하지 않습니다. 영속 전달은 애플리케이션 Outbox 등 별도 설계가 필요합니다. |

**엄격한 native 확인:** `rollbackObserver`를 Fluo module/service 런타임 옵션에 등록해야 Result rollback을 선택할 수 있습니다. Native 옵션이나 `TransactionBoundaryOptions<T>`에 넣지 않습니다. Prisma 7.5는 rollback rejection을 숨기므로 `createPrismaRollbackObserver(new PrismaPg(...))`의 반환 adapter로 client를 생성하고 짝이 맞는 observer를 등록합니다. 이 helper는 public adapter factory를 감싸 attempt마다 SQL `ROLLBACK` 실행 성공과 adapter cleanup 성공을 **모두** 확인합니다. 이미 생성된 opaque client를 소급 지원하지 않습니다. `createDrizzleRollbackObserver(poolOrClient)`는 반환 proxy로 node-postgres Drizzle을 생성하고 SQL rollback 및 pool client release를 확인합니다. 다른 driver는 검증된 별도 public observation capability가 없으면 지원하지 않습니다. `createMongooseRollbackObserver(connection.getClient())`는 connection 생성 시 `monitorCommands: true`가 필요하며 session, transaction number, request와 connection/service ID로 attempt의 command 시작과 완료를 연관시킵니다. MongoDB 7.2의 숨겨진 abort 오류도 관찰하고 `writeConcernError`가 있는 성공 이벤트, 누락된 이벤트, 미완료 요청, local `TRANSACTION_ABORTED` 상태를 성공으로 해석하지 않습니다. Capability 부재/불일치는 사용자 callback 전에 `TransactionRollbackCapabilityError`로 거부합니다. 확인 가능한 오류는 전파하고 양의 확인을 얻지 못하면 `TransactionRollbackUnconfirmedError`를 던지며, 원래 실패 Result나 성공값을 정상 반환하지 않습니다. SQL rollback 없이 cleanup만 성공한 경우도 확인 실패입니다. Mongo에서 실제 transaction command가 없었던 경계도 abort 이벤트 부재를 성공으로 간주하지 않으므로 확인 불가 오류가 날 수 있습니다. 수동 Mongoose에서 callback과 abort/cleanup이 함께 실패하면 `AggregateError.errors`에 원래 오류를 보존하고 `cause`는 앞선 실패입니다. 기본 예외 기반 호출은 observer 없이 기존대로 동작합니다. 공개 helper의 타입과 완전한 등록 예제는 위 롤백 가이드가 소유하며 [native fixture](../../packages/prisma/fixtures/after-commit/README.ko.md#수용-검증-항목)가 실제 SQL/cleanup 및 Mongo command 관찰을 검증합니다. Private driver 메서드는 패치하지 않습니다.

**기존 예외와의 차이:** `shouldRollback`이 표시한 중첩 실패와 달리, 평범한 중첩 callback 예외를 outer callback이 잡았다는 사실만으로 rollback-only가 되지는 않습니다. opt-in 실패가 없는 owner가 최종 commit하면 그 중첩 호출의 write와 등록 hook도 기존대로 유지됩니다. 반대로 중첩 predicate가 실패값을 이미 표시했다면 호출자가 그 값을 무시하고 성공을 반환해도 commit할 수 없습니다.

검증은 이 절의 계약과 각 wrapper의 구현·package regression, [native fixture](../../packages/prisma/fixtures/after-commit/README.ko.md#실행)를 함께 대조해야 합니다. #3718의 문서나 검증 대상 목록 자체는 native 실행 통과 증거가 아니며, 실제 명령·종료 코드·DB 관측은 별도 verification receipt에 기록합니다.

## 커밋 후 작업

이 절은 세 wrapper의 `afterCommit` 실행 순서·실패·수명 계약의 규범 원본입니다. [Prisma](../../packages/prisma/docs/guides/after-commit.ko.md), [Drizzle](../../packages/drizzle/docs/guides/after-commit.ko.md), [Mongoose](../../packages/mongoose/docs/guides/after-commit.ko.md)의 커밋 후 작업 가이드는 공개 import, 호출 인자, decorator overload와 캐시 무효화 예제를 소유하며, 웹사이트는 이 계약에서 파생됩니다.

| 계약 필드 | 동작 |
| --- | --- |
| 범위와 전제 | 지원되는 Node.js `^24.11.0 \|\| ^26.0.0`에서 등록된 Prisma, Drizzle, Mongoose wrapper가 직접 소유하는 native transaction에만 적용됩니다. Prisma interactive `$transaction`, Drizzle `database.transaction`, Mongoose delegated `connection.transaction` 또는 native session의 commit 경로가 필요합니다. |
| 입력과 기본값 | `afterCommit`은 인자 없는 동기/비동기 callback을 등록하고 즉시 `void`를 반환합니다. `boundary.requireAfterCommit` 생략 또는 `false`는 기존 native 옵션, `strictTransactions` 기본값과 fail-open fallback을 바꾸지 않습니다. |
| 사전 capability 검사 | `requireAfterCommit: true`이면 사용자 transaction callback을 호출하기 **전에** native commit 관찰 capability를 검사하고 미지원이면 `AfterCommitCapabilityError`로 거부합니다. 이 옵션을 생략했어도 미지원 또는 native transaction 없는 fallback에서 hook 등록은 거부됩니다. |
| 등록 수명 | 같은 wrapper의 열린 transaction callback scope 안에서만 등록할 수 있습니다. 바깥, 이미 닫힌 scope, drain 중의 늦은 등록은 거부됩니다. `afterCommit` 호출은 hook 실행이나 commit 자체가 아닙니다. |
| 완료와 반환 | 사용자 callback이 settle되면 native commit 시작 전에 등록 scope를 닫습니다. outer native commit 성공과 session 정리 시도 settlement 뒤 hook을 등록 순서(FIFO)대로 하나씩 await합니다. outer boundary는 drain까지 기다린 뒤 원래 callback 결과를 반환합니다. 중첩 boundary의 반환은 commit 또는 hook 완료를 뜻하지 않습니다. |
| 실패 | rollback, 실패한 commit, 폐기된 callback attempt의 hook은 실행하지 않습니다. hook 실패 뒤에도 나머지 hook을 모두 실행하고 `AfterCommitError`로 보고합니다. Mongoose의 확인된 commit 이후 수동 session cleanup 실패는 아래의 별도 `AfterCommitCleanupError`를 사용합니다. DB는 이미 committed이며 Fluo는 native transaction을 재시도하거나 rollback하지 않습니다. |
| 자원과 종료 | 등록 scope는 native commit 시작 전에 닫습니다. commit 성공과 Mongoose 소유 session의 `endSession()` 정리 시도 settlement 뒤, 종료된 transaction ALS 밖에서 hook을 실행합니다. 확인된 commit 이후 수동 cleanup 실패도 hook을 생략하지 않습니다. shutdown은 실행 중인 hook까지 기다린 뒤 `$disconnect()` 또는 설정된 `dispose(...)`를 진행합니다. shutdown의 새 transaction admission 제한은 그대로 유지됩니다. |

### 중첩 경계와 재시도

같은 wrapper의 중첩 `transaction`, `requestTransaction`, `@Transaction`은 outer queue를 공유하며 별도 commit이나 savepoint를 만들지 않습니다. 중첩 callback이 예외를 던졌지만 outer callback이 이를 잡고 최종 commit하면, 그 중첩 호출에서 이미 등록한 hook도 실행합니다. 최종 outer 결과가 rollback이면 모두 버립니다. 중첩 예외만으로 공유 queue의 일부를 rollback했다고 가정하지 마세요.

Mongoose에 위임된 `connection.transaction(...)`이 사용자 callback을 재시도할 때는 **callback attempt마다 별도 queue**를 소유합니다. 폐기된 attempt의 queue는 버리고 최종 성공한 attempt만 drain합니다. 같은 attempt의 commit만 재시도하는 native 동작은 callback을 다시 호출하지 않으므로 hook을 다시 등록하지 않습니다. 이 구분은 native retry 위임이며 Fluo가 hook 실패를 transaction 재시도 사유로 바꾸는 기능이 아닙니다.

Hook 안에서 현재 wrapper를 다시 읽으면 종료된 transaction handle/session을 받지 않습니다. Prisma/Drizzle은 root handle을, Mongoose는 root connection과 활성 session이 없는 상태를 사용합니다. lifecycle이 허용하는 동안 hook에서 명시적으로 연 새 transaction은 독립 queue를 소유합니다. 이전 callback에서 캡처한 native transaction handle을 hook에 넘기거나 재사용하지 마세요.

### 커밋 이후 실패 처리

각 패키지는 `AfterCommitError`를 `AggregateError`의 하위 클래스로 export합니다. `readonly committed = true`는 원래 DB write가 이미 commit되었음을 나타냅니다. `results: readonly PromiseSettledResult<void>[]`는 성공과 실패 **전체**를 등록 순서대로 담고, 상속한 `errors`는 모든 실패 이유를 같은 순서로 담습니다. 동기 throw와 비동기 rejection을 모두 수집하며 하나의 실패로 뒤 hook을 생략하지 않습니다.

Mongoose의 수동 session 경로의 hook이 등록되었거나 `requireAfterCommit: true`로 opt-in한 소유 경계(중첩 `requestTransaction`에서 요구한 경우 포함)에서 commit 성공을 확인한 뒤 `endSession()`이 실패하면, 모든 hook을 종료된 ALS 밖에서 시도한 후 root export `AfterCommitCleanupError`를 던집니다. `AggregateError`의 직접 하위 클래스이며 `AfterCommitError`의 하위 클래스는 아닙니다. `committed`는 `true`, `cause`는 cleanup 실패이고, `results: readonly PromiseSettledResult<void>[]`는 hook 결과만 FIFO로 담습니다. `errors`에는 cleanup 실패가 먼저, 그 뒤에 실패한 hook 이유가 등록 순서대로 들어갑니다. hook이 없어도 opt-in했다면, 또는 등록한 hook이 모두 성공해도 cleanup 오류는 남으며 cleanup을 가상의 hook 결과로 만들지 않습니다. 이는 확인된 commit 이후의 cleanup 실패이지 commit 실패나 DB rollback이 아닙니다. Hook도 없고 `requireAfterCommit`도 요구하지 않은 기존 경계는 원래 cleanup 오류 identity와 no-hook request cancellation 계약을 보존합니다.

호출자는 transaction callback/commit 실패와 `AfterCommitError`, Mongoose의 `AfterCommitCleanupError`를 각각 구분해야 합니다. 캐시 무효화나 commit 이후 cleanup이 실패했다면 원래 DB write를 다시 실행하지 말고 애플리케이션이 정한 idempotent 복구·재조정 경로를 사용하세요. 어느 post-commit 오류도 native transaction retry·rollback·abort의 사유가 아닙니다. drain을 기다리므로 오래 걸리는 hook은 boundary 응답과 shutdown도 늦춥니다.

### 캐시와 전달 보장의 한계

DB write callback 안에서 `CacheService.del(...)` 또는 Redis invalidation을 수행할 hook을 등록하면 rollback 때 캐시를 먼저 지우는 문제를 피할 수 있습니다. cache와 연결은 애플리케이션이 등록하고, TTL·복구·idempotency·의존 자원의 shutdown 순서도 애플리케이션이 설계합니다. DB commit과 cache 삭제 사이의 관찰 구간이나 concurrent stale cache refill까지 제거하는 보장은 아닙니다.

Raw-client 외부 transaction, 다른 wrapper 또는 다른 connection의 commit은 관찰하지 않습니다. Redis는 Fluo-owned commit tracking이 없으므로 이 API의 지원 대상이 아닙니다. 미래 `MULTI/EXEC` 지원은 별도 설계·검토가 필요하며, DB hook에서 Redis를 호출해도 DB+Redis 원자성은 생기지 않습니다.

이는 성공한 in-process owner invocation에 대한 실행 계약입니다. 분산 transaction, durable outbox, 프로세스 crash 이후 전달, network exactly-once를 보장하지 않습니다. Commit 이후 process가 종료되면 hook이 실행되지 않을 수 있고 외부 시스템의 응답 유실도 해결하지 못합니다. durable delivery가 필요하면 DB write와 outbox record를 같은 native transaction에 저장하고 별도의 idempotent dispatcher와 reconciliation을 설계하세요.

### 근거와 검증 범위

| 대상 | 구현·검증 경로 |
| --- | --- |
| Prisma | `packages/prisma/src/service.ts`, `packages/prisma/src/transaction.ts`, `packages/prisma/src/index.ts`, [패키지 회귀 테스트](../../packages/prisma/src/after-commit.test.ts) |
| Drizzle | `packages/drizzle/src/database.ts`, `packages/drizzle/src/transaction.ts`, `packages/drizzle/src/index.ts`, [패키지 회귀 테스트](../../packages/drizzle/src/after-commit.test.ts) |
| Mongoose | `packages/mongoose/src/connection.ts`, `packages/mongoose/src/transaction.ts`, `packages/mongoose/src/index.ts`, [패키지 회귀 테스트](../../packages/mongoose/src/after-commit.test.ts) |
| 실제 native commit fixture | [실행 안내](../../packages/prisma/fixtures/after-commit/README.ko.md#실행): 빌드된 세 패키지의 공개 import, PostgreSQL과 MongoDB manual/delegated 경로 |
| 공통 runtime 동작 matrix | [`tooling/governance/after-commit-contract.test.ts`](../../tooling/governance/after-commit-contract.test.ts) |

위 경로는 #3717의 계약 검증 대상이며 목록 자체가 실행 성공 증거는 아닙니다. 저장소 의존성을 설치한 지원 Node.js 환경에서 `pnpm vitest run --project packages packages/prisma/src/after-commit.test.ts packages/drizzle/src/after-commit.test.ts packages/mongoose/src/after-commit.test.ts`와 `pnpm vitest run --project tooling tooling/governance/after-commit-contract.test.ts`를 실행하세요. Native fixture의 환경·실행 명령·commit 관찰 결과는 fixture 안내와 lead의 검증 receipt에서 확인하세요. Wrapper double만 통과한 결과를 native DB 검증으로 간주하지 않습니다.

## 요청 범위 호환성

| 패턴 | 동작 |
| --- | --- |
| 명시적 요청 경계 | 전체 요청을 트랜잭션으로 감싸야 하는 경우 애플리케이션 코드가 controller, route adapter, request orchestration 경계에서 `requestTransaction(...)`을 직접 호출할 수 있습니다. |
| Deprecated 인터셉터 호환성 | Prisma, Drizzle, Mongoose transaction interceptor는 제거되었습니다. Request-wide 등록은 request `AbortSignal`과 함께 각 wrapper의 명시적 `requestTransaction(...)`을 호출하는 애플리케이션 소유 boundary로 마이그레이션하세요. 비즈니스 원자성에는 서비스 `@Transaction()`을 우선 사용하세요. |

NestJS controller 또는 interceptor transaction 패턴을 마이그레이션할 때 일반적인 비즈니스 원자성은 explicit-target 서비스 `@Transaction(...)` 메서드에 두세요. Prisma, Drizzle, Mongoose request-wide boundary는 애플리케이션이 소유하며 `PrismaService.requestTransaction(...)`, `DrizzleDatabase.requestTransaction(...)`, `MongooseConnection.requestTransaction(...)`에 request `AbortSignal`을 전달합니다.

제거된 Prisma facade와 interceptor의 마이그레이션 단계는 [Prisma 등록 마이그레이션](../getting-started/migrate-prisma-registration.ko.md)을 참고하세요.

## 고급 / 탈출구 (Escape Hatch)

| API | 목적 |
| --- | --- |
| `current()` / `currentSession()` | ambient 트랜잭션 핸들에 대한 수동 접근. 표준 레포지토리 패턴 밖에서 원시 영속성 클라이언트 접근이 필요한 경우에만 사용하세요. |
| 명시적 클라이언트 선택 | `@Transaction((self) => self.analyticsPrisma)`를 통해 트랜잭션 경계의 대상이 될 특정 영속성 클라이언트 인스턴스를 지정할 수 있습니다. |

## 제약 사항

- 트랜잭션 관리의 기본 경로는 explicit-target `@Transaction(accessor, ...)`를 통한 서비스 계층이며 무인자 탐색은 legacy 단일 target 호환 동작입니다.
- `MongooseConnection.saveDocument(...)`는 opt-in이며 활성 ambient session이 필요합니다. 트랜잭션 밖에서는 fail-closed하고 충돌하는 명시적 `session`을 거부하며 native `doc.save()`는 수정하지 않습니다.
- 지원되는 Mongoose facade 작업은 자동으로 ambient 트랜잭션 세션에 참여합니다. 해당 표준 흐름에서는 명시적인 세션 전달이 권장되지 않으며, 지원되지 않는 model 메서드에는 여전히 명시적인 세션 전달이 필요합니다.
- 롤백은 기본적으로 commit 전 예외 기반입니다. `@Transaction()`의 callback에서 outer native boundary까지 전파된 예외는 트랜잭션을 중단합니다. 별도 Fluo `boundary.shouldRollback`은 정상 반환값에 대한 opt-in이며 [반환값 기반 롤백](#반환값-기반-롤백)의 공유 owner 규칙을 따릅니다. 이미 commit한 뒤의 `AfterCommitError`나 Mongoose `AfterCommitCleanupError`는 rollback을 뜻하지 않습니다.
