# @fluojs/mongoose

<!-- fluo-mongoose-removal: registration=for-root-or-for-root-async; providers=removed; request-transaction-interceptor=removed -->

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->

세션 인지형 트랜잭션 처리와 라이프사이클 친화적인 외부 연결 관리를 제공하는 fluo용 Mongoose 통합 패키지입니다.

## 목차

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유하고 기존 Mongoose
root import는 직접 재노출합니다. Session-owning connection correlation, manual 및
delegated native 실행, callback/commit retry, model/session option은 Mongoose에
남습니다. `AfterCommitCleanupError`는 여기서 소유하는 `AggregateError` 직접 하위
클래스입니다. [선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [라이프사이클과 종료](#라이프사이클과-종료)
- [공통 패턴](#공통-패턴)
  - [서비스 트랜잭션 경계 (@Transaction)](#서비스-트랜잭션-경계-transaction)
  - [기존 문서 저장](#기존-문서-저장)
  - [요청 트랜잭션](#요청-트랜잭션)
  - [수동 트랜잭션과 currentSession()](#수동-트랜잭션과-currentsession)
  - [커밋 후 캐시 무효화](#커밋-후-캐시-무효화)
- [공개 API](#공개-api)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
pnpm add @fluojs/mongoose
pnpm add mongoose
```

## 사용 시점

- Mongoose를 나머지 애플리케이션과 같은 DI 및 라이프사이클 모델에 연결하고 싶을 때.
- 모든 서비스에서 MongoDB 세션과 트랜잭션을 임시 배관 코드 없이 하나의 wrapper로 다루고 싶을 때.
- 요청 단위 트랜잭션에 명시적 `requestTransaction(...)` 경계가 필요할 때.
- 애플리케이션이 이미 concrete Mongoose connection을 생성·구성하고 있고, fluo가 그 ownership을 대체하지 않고 관측하기를 원할 때.

Root `@fluojs/mongoose` wrapper는 ambient transaction context에 Node.js `node:async_hooks`를 사용하며 패키지 자체의 지원 계약으로 Node.js `>=24.0.0 <27`을 요구합니다. Node 20 및 Node 22 host를 Node.js `>=24.0.0 <27`로 올리세요. Node 24 미만과 Node 27 이상은 지원하지 않습니다. 비 Node 런타임에서는 runtime-specific transaction-context adapter가 문서화되기 전까지 root wrapper를 import하지 말고 raw Mongoose-compatible handle을 애플리케이션 소유 provider 뒤에 등록하세요.

## 빠른 시작

기존 앱에 넣는 module 등록 fragment이며 `mongodb://localhost:27017/test`에서 실행 중인 MongoDB가 필요합니다. Transaction을 사용하려면 replica set 등 MongoDB의 transaction 전제조건도 충족해야 합니다. 앱 bootstrap과 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 유지하세요.

루트 모듈에 Mongoose 연결 인스턴스를 전달하여 `MongooseModule`을 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import { MongooseModule } from '@fluojs/mongoose';
import mongoose from 'mongoose';

const connection = mongoose.createConnection('mongodb://localhost:27017/test');

@Module({
  imports: [
    MongooseModule.forRoot({
      connection,
      dispose: async (conn) => await conn.close(),
    }),
  ],
})
class AppModule {}
```

`MongooseModule.forRootAsync(...)`는 주입된 의존성과 동기 또는 비동기로 옵션을 반환하는 `useFactory`를 지원합니다. 여러 모듈에서 async 등록 helper를 공유할 때는 export된 `MongooseAsyncModuleOptions<TConnection>` 타입을 사용하세요. provider를 전역으로 노출해야 할 때는 최상위 async 등록 옵션에 `global`을 전달하세요. 해석된 옵션은 하나의 애플리케이션 container 안에서 재사용되므로 해당 container의 모든 provider에서 연결 설정과 dispose hook이 일관되게 유지됩니다. 테스트나 multi-app 프로세스에서 같은 async module definition을 재사용해도 memoize된 연결을 공유하지 않고 애플리케이션 container마다 새 옵션을 해석합니다.

등록은 애플리케이션이 이미 소유한 구체 연결 형태를 그대로 받아들입니다. `startSession()`이나 `connection.transaction(...)` 없이 `model(...)`만 노출하는 연결도 연결 타입 단언 없이 `forRoot(...)`, `forRootAsync(...)`, 직접 `MongooseConnection` 생성으로 등록할 수 있으며 `current()`와 `dispose(connection)`는 해당 구체 타입을 유지합니다. Transaction capability는 선택 사항이며, 두 API 모두 없을 때는 [수동 트랜잭션과 currentSession()](#수동-트랜잭션과-currentsession)에 문서화된 fail-open 동작이 적용됩니다.

## 라이프사이클과 종료

`MongooseModule`은 `MongooseConnection`을 fluo 애플리케이션 라이프사이클에 등록합니다. 이 패키지는 원본 Mongoose 연결을 직접 생성하거나 소유하지 않습니다. `connection`에는 concrete Mongoose connection object/function을 전달하고, 연결 문자열, pool, plugin, model compilation ownership은 애플리케이션에 남겨두며, 애플리케이션 종료 시 외부 연결을 닫아야 한다면 `dispose` 훅을 전달하세요.

종료 절차는 트랜잭션 정리 순서를 보존하고, 종료가 시작된 뒤에는 새로운 수동 또는 요청 단위 트랜잭션 경계를 거부합니다.

1. 열린 요청 단위 트랜잭션은 `Application shutdown interrupted an open request transaction.`으로 abort됩니다.
2. 활성 ambient session, 원본 request callback, fail-open 직접 실행 transaction callback은 작업이 settle될 때까지 추적됩니다.
3. 해당 Mongoose 세션은 시작된 callback이 settle된 뒤에만 `abortTransaction()`과 `endSession()` 정리를 끝냅니다.
4. 설정한 `dispose(connection)` 훅은 활성 요청 트랜잭션과 ambient session scope가 모두 settled된 뒤에만 실행됩니다.

Request cancellation 또는 shutdown이 callback 시작 후 boundary를 abort하면, boundary는 abort 결과를 보존하되 원본 callback이 settle될 때까지 기다린 다음 rollback, session 종료, connection dispose를 진행합니다. 따라서 ALS-backed 작업이 이미 정리된 session이나 connection을 사용하며 계속 실행되지 않습니다.

`MongooseConnection.createPlatformStatusSnapshot()`과 export된 low-level `createMongoosePlatformStatusSnapshot(...)` helper는 serving 중에는 `ready`, 요청 트랜잭션을 drain하는 shutdown 중에는 `shutting-down`, dispose hook 완료 후에는 `stopped`를 보고합니다. status details에는 `sessionStrategy`, `transactionContext: 'als'`, 활성 요청/세션 수, 리소스 소유권, strict/session 지원 진단이 포함됩니다. 수동 `transaction()` 호출과 서비스 `@Transaction()` 메서드는 같은 ambient session을 `conn.model(...)`에 노출합니다. 지원되는 facade 메서드(`create`, `find`, `findOne`, `aggregate`, `bulkWrite`)는 해당 세션을 자동으로 첨부합니다. 자동 세션 주입은 `MongooseConnection.model(...)` wrapper 메서드에만 scope되며, `conn.current()`가 반환하는 raw `connection.model(...)` cache/compile 경로를 교체하거나 변형하지 않습니다. 지원되지 않는 model 메서드, `doc.save()`, 외부 유틸리티에 명시적 세션 배관이 필요할 때는 `conn.currentSession()`을 사용하세요. 래핑된 Mongoose connection이 `connection.transaction(...)`을 제공하면 fluo는 Mongoose 자체 ambient-session scope를 보존하면서 동일한 세션을 `currentSession()`으로 노출하도록 해당 API에 트랜잭션 경계를 위임합니다. 요청 단위 트랜잭션은 세션을 획득하는 동안과 위임된 `connection.transaction(...)` 작업을 시작하는 동안 request `AbortSignal`을 관찰하므로, request cancellation은 사용자 callback이 실행되기 전의 startup phase를 중단할 수 있습니다.

중첩 `requestTransaction(...)` 호출은 수동·위임 native transaction에서 ambient session을 재사용하며 `details.activeRequestTransactions`는 바깥 session boundary가 settle될 때까지 추적합니다. 바깥 callback 실패 시 이미 시작된 중첩 작업이 settle된 뒤 native rollback과 session cleanup을 진행합니다. 실행 중인 중첩 callback만 session을 사용할 수 있고 새 경계나 `afterCommit(...)` 등록은 거부됩니다. Shutdown은 이 정리를 drain한 뒤 `dispose(connection)`을 실행합니다. Cleanup 순서와 retry 구분은 [트랜잭션 세션 수명 주기 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/mongoose/docs/transaction-session-lifecycle.ko.md)를 참고하세요.

## 공통 패턴

### 서비스 트랜잭션 경계 (@Transaction)

Canonical 서비스 경계는 `@Transaction((self) => self.repo.conn, boundary?)`로 connection을 명시적으로 선택합니다. Host property 탐색에 의존하지 않으면서 데코레이터가 적용된 메서드 내부의 모든 repository 호출이 같은 MongoDB session을 공유합니다.

```ts
import { Inject } from '@fluojs/core';
import { MongooseConnection, Transaction, type MongooseModelFacade } from '@fluojs/mongoose';

type UserDocumentSaveOptions = {
  readonly validateBeforeSave?: boolean;
  readonly session?: object | null;
};
type UserDocument = {
  readonly _id: string;
  readonly name: string;
  save(options?: UserDocumentSaveOptions): Promise<UserDocument>;
};
type UserCreateModel = MongooseModelFacade<Promise<readonly [UserDocument]>>;
type ProfileCreateModel = MongooseModelFacade<Promise<readonly { readonly userId: string }[]>>;

@Inject(MongooseConnection)
export class UserRepository {
  constructor(readonly conn: MongooseConnection) {}

  async create(data: CreateUserDto) {
    // @Transaction() 내부에서 conn.model()은 세션 인지형 facade를 반환합니다.
    // create, find, findOne, aggregate, bulkWrite 등의 작업은
    // 자동으로 활성 트랜잭션에 참여합니다.
    return this.conn.model<UserCreateModel>('User').create([data]);
  }

  async initProfile(userId: string) {
    return this.conn.model<ProfileCreateModel>('Profile').create([{ userId }]);
  }
}

@Inject(UserRepository)
export class UserService {
  constructor(private readonly repo: UserRepository) {}

  @Transaction((self) => self.repo.conn)
  async onboardUser(dto: CreateUserDto) {
    const [user] = await this.repo.create(dto);
    await this.repo.initProfile(user._id);
    return user;
  }
}
```

Accessor로 target을 지정한 `@Transaction(...)` 메서드 호출은 재진입(reentrant)이 가능합니다. 데코레이터가 적용된 메서드가 다른 데코레이터 적용 메서드를 호출하더라도 하나의 동일한 MongoDB 세션 안에서 실행됩니다. 참고로 v1에서 `doc.save()`는 자동으로 세션을 주입하지 않으므로, 자동 트랜잭션 참여가 필요하다면 지원되는 facade 작업(`model.create()`, `model.find()`, `model.findOne()`, `model.aggregate()`, `model.bulkWrite()`)을 사용하세요.

무인자 `@Transaction()`은 `this.conn`, transaction-capable한 decorated instance, 하나뿐인 중첩 `this.*.conn` collaborator 탐색을 기존 단일 target용 legacy 호환 동작으로만 유지합니다. 일반 recipe가 아닙니다. 다른 connection이나 ORM을 추가하기 전에 경계를 명시적으로 선택하세요.

```ts
@Inject(MongooseConnection)
export class AnalyticsService {
  constructor(private readonly analyticsConnection: MongooseConnection) {}

  @Transaction((self: AnalyticsService) => self.analyticsConnection)
  async rebuildReports() {
    // 추론된 connection 대신 analyticsConnection을 사용합니다.
  }
}
```

### 기존 문서 저장

<!-- fluo-mongoose-save-document-contract: opt-in, active-session, save-compatible-document -->

기존 Mongoose 문서를 활성 explicit-target `@Transaction(...)`, `transaction()`, `requestTransaction()` 경계 안에서 저장해야 하면 opt-in `MongooseConnection.saveDocument(...)` helper를 사용하세요.

```ts
@Transaction((self) => self.conn)
async rename(document: UserDocument) {
  return this.conn.saveDocument(document, { validateBeforeSave: false });
}
```

helper는 native Mongoose save option을 전달하고 ambient session을 붙인 뒤 동일한 document instance를 반환합니다. 활성 트랜잭션 밖에서는 fail-closed하며, 실수로 현재 트랜잭션을 벗어나지 않도록 `{ session: null }` 또는 다른 명시적 session을 거부합니다. document, prototype, model cache를 patch하지 않으므로 `doc.save()` 직접 호출은 계속 native Mongoose 동작이며 자동 session을 받지 않습니다.

### 요청 트랜잭션

`MongooseModule`은 `MongooseConnection`을 export하며 request transaction interceptor는 제공하지 않습니다. request-wide boundary는 같은 interceptor 위치에서 애플리케이션이 소유하고 request `AbortSignal`과 함께 `MongooseConnection.requestTransaction(...)`을 명시적으로 호출하세요.

```ts
import { Inject } from '@fluojs/core';
import type { CallHandler, Interceptor, InterceptorContext } from '@fluojs/http';
import { MongooseConnection } from '@fluojs/mongoose';

@Inject(MongooseConnection)
export class RequestTransactionBoundary implements Interceptor {
  constructor(private readonly mongoose: MongooseConnection) {}

  intercept(context: InterceptorContext, next: CallHandler) {
    return this.mongoose.requestTransaction(
      () => next.handle(),
      context.requestContext.request.signal,
    );
  }
}
```

비즈니스 작업에는 서비스 계층 `@Transaction()`을 사용하세요. 중첩 `requestTransaction(...)` 호출은 ambient transaction/session을 재사용하며, shutdown은 `dispose(connection)` 전에 활성 request transaction이 settle될 때까지 기다립니다.

### 수동 트랜잭션과 currentSession()

`MongooseConnection`은 활성 MongoDB 세션에 접근하기 위한 `currentSession()`과 루트 연결 handle에 접근하기 위한 `current()` 메서드를 제공합니다. 외부 유틸리티에 세션을 전달하거나 복잡한 수동 처리가 필요한 경우 escape hatch로 사용하세요.

이 예제는 애플리케이션이 소유한 native `mongoose.Connection`을 래핑한 `MongooseConnection<Connection>`을 받습니다. 같은 연결에 `status` 필드를 가진 `User` model을 미리 등록하고, native session은 같은 Mongoose 설치본에서 생성해야 합니다. `current().model(...)`은 raw model 접근이므로 `conn.model(...)` facade의 자동 세션 주입을 받지 않습니다.

```ts
import { MongooseConnection } from '@fluojs/mongoose';
import mongoose, { type Connection } from 'mongoose';

export class AdvancedRepository {
  constructor(private readonly conn: MongooseConnection<Connection>) {}

  async customOperation() {
    const session = this.conn.currentSession();
    if (session !== undefined && !(session instanceof mongoose.mongo.ClientSession)) {
      throw new TypeError('Expected a native Mongoose ClientSession.');
    }

    const User = this.conn.current().model('User');
    return User.find({ status: 'active' }).session(session ?? null);
  }
}
```

활성 native session이 있으면 같은 객체를 쿼리에 전달합니다. Session이 없으면 `null`을 전달해 트랜잭션 밖에서 active user를 조회합니다. 활성 세션이 native `ClientSession`이 아니면 쿼리를 실행하기 전에 거부하며 세션 없는 실행으로 전환하지 않습니다.

수동 트랜잭션 블록에는 `conn.transaction()`을 사용하세요:

```ts
await this.conn.transaction(async () => {
  const User = this.conn.model('User');
  await User.create([{ name: 'Ada' }]);
});
```

래핑된 연결이 `connection.transaction(...)`을 구현하고 있다면 fluo는 이를 엄격한 트랜잭션 경계로 취급합니다. 그렇지 않고 `startSession()`이 없는 경우 트랜잭션은 기본값(`strictTransactions: false`)에서 callback 직접 실행으로 fail-open합니다. 이 모드는 local fake나 staged migration에는 유용하지만 rollback 원자성은 제공하지 않습니다. 열린 fail-open 수동 `transaction(...)` callback도 종료 중에 drain되므로 `dispose(connection)`은 해당 callback이 settle된 뒤 실행됩니다. MongoDB transaction 보장이 필요한 production 흐름에서는 `strictTransactions: true`를 설정하세요. 그러면 transaction 지원 누락이 readiness `not-ready`와 helper 예외로 드러납니다.

트랜잭션 안에서 얻은 facade와 미리 꺼내 둔 지원 메서드는 모델 조회, 메서드 조회 또는 쿼리 실행 시점이 아니라 작업을 호출하는 시점에 같은 wrapper의 활성 세션을 사용합니다. 소유 callback이 닫힌 뒤에는 해당 owner가 중첩 요청을 정리하는 동안 아직 실행 중인 중첩 요청 callback에서만 그 세션을 사용할 수 있습니다. 활성 세션이 없으면 세션 주입이나 충돌 검사 없이 원래 인자를 그대로 전달합니다.

지원되는 facade 메서드에서 fluo는 기존 Mongoose 작업 옵션을 보존하고 올바른 options 인자에 ambient `{ session }`만 병합합니다. `create(...)`는 Mongoose의 array overload인 `create([docs], options?)`를 통해서만 session을 주입합니다. Positional `create(docA, docB)` 인자는 마지막 문서에 `timestamps` 같은 option-like field가 있어도 그대로 전달되며 자동 session 주입을 받지 않습니다. 트랜잭션 참여가 필요하면 array overload를 사용하세요. facade는 호출 시점의 활성 세션과 동일한 세션을 명시적으로 전달하면 허용합니다. `findOne(filter, projection, options)`의 세 번째 인자와 같이 지원되는 options 자리에 `{ session: null }`이나 다른 세션 객체를 전달하면 의도치 않은 트랜잭션 이탈을 막기 위해 세션 충돌 오류를 던집니다. Repository code에서 typed operation result가 필요하면 result-specialized `MongooseModelFacade`를 `model<TModel>(...)` 타입 인자로 전달하세요.

### 반환값으로 롤백 선택

먼저 native rollback 확인 capability를 등록하세요. 아래 완전한 등록 helper가 반환하는 module을 애플리케이션 imports에 넣습니다. `forRootAsync`의 factory 결과도 `rollbackObserver`를 받으며, 직접 생성하는 wrapper/facade의 기존 런타임 옵션에도 같은 필드를 전달할 수 있습니다. 이 옵션은 driver native 옵션이 아닙니다.

```ts
import { createMongooseRollbackObserver, MongooseModule } from '@fluojs/mongoose';
import mongoose from 'mongoose';

export function resultTransactions(databaseUrl: string) {
  const connection = mongoose.createConnection(databaseUrl, { monitorCommands: true });
  return MongooseModule.forRoot({
    connection,
    rollbackObserver: createMongooseRollbackObserver(connection.getClient()),
    dispose: () => connection.close(),
  });
}
```

이 구성에서만 아래 `shouldRollback` 예제를 사용합니다. Observer가 없는 기존 wrapper는 평범한 transaction에는 계속 사용할 수 있지만 Result opt-in은 callback 전에 거부됩니다. 다음 capability 타입과 오류도 package root export입니다.

- `createMongooseRollbackObserver(...)`: 위의 public native observation helper입니다.
- `TransactionRollbackObserver`: `run<T>(callback): Promise<T>`로 owner observation scope를 열고 `beginAttempt(transaction)`으로 native attempt를 연결하는 고급 capability 계약입니다.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>`는 독립적으로 확인한 rollback 성공만 반환하고 실패/불확실성은 오류로 보고합니다. Sentinel 일치나 no-op 함수로 구현하지 마세요.
- `TransactionRollbackUnconfirmedError`: 양의 native rollback 확인이 없어 정상 Result를 반환할 수 없음을 나타냅니다.


`shouldRollback`은 callback의 정상 반환값을 동기적으로 판정하는 opt-in입니다. 아래는 등록된 connection wrapper를 받는 완전한 소비자 helper입니다. `persist`는 같은 wrapper의 지원되는 model facade 또는 명시적 ambient session으로 DB 작업을 수행합니다. 이 `Result`는 소비자 타입이며 Fluo의 전역 결과 규칙이 아닙니다.

```ts
import type { MongooseConnection, TransactionBoundaryOptions } from '@fluojs/mongoose';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  conn: MongooseConnection,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return conn.transaction(persist, boundary);
}
```

`transaction(fn, boundary?)`, `requestTransaction(fn, signal?, boundary?)`, canonical `@Transaction(accessor, boundary?)`의 Fluo boundary 자리를 사용합니다. 예를 들어 `@Transaction((self) => self.conn, { shouldRollback: (value: Result<string>) => !value.ok })`로 선언합니다. Mongoose native 옵션 인자는 추가되지 않으며 무인자 탐색은 기존 단일 target용 legacy 호환 동작입니다.

루트 predicate가 `true`이면 native rollback과 필요한 session cleanup 성공 뒤 같은 루트 값이 반환됩니다. 중첩 predicate가 `true`이면 중첩 호출은 원래 값을 반환하면서 공유 owner를 sticky rollback-only로 만듭니다. 루트도 자기 결과를 거부하면 그 루트 실패값을 반환하고, 그렇지 않으면 rollback 뒤 `TransactionRollbackOnlyError`를 던지며 `readonly result: unknown`에 첫 중첩 실패값을 담습니다. 옵션 생략 시 기존 예외 기반 동작을 유지합니다.

fallback 또는 rollback을 소유할 수 없는 legacy target은 opt-in callback 전에 `TransactionRollbackCapabilityError`로 거부합니다. 두 오류는 `@fluojs/mongoose` root export이며 `instanceof`로 구분합니다. native commit·rollback·cleanup 오류는 domain 결과로 가리지 않습니다. 이미 commit한 뒤의 `AfterCommitError`와 `AfterCommitCleanupError`는 이 rollback 오류와 구별해야 합니다.

rollback은 모든 hook을 버립니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않아 최종 commit 시 write와 hook이 유지됩니다. native callback retry는 attempt마다 새 owner와 queue를 만들어 이전 실패값·rollback-only를 넘기지 않으며 commit-only retry는 callback을 다시 실행하지 않습니다. 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않고 savepoint·durability 보장을 추가하지 않습니다. 전체 규칙은 [공유 owner 계약](../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

Result rollback에는 native 증거에 기반한 `rollbackObserver` 등록도 필요합니다. Sentinel이나 local session 상태는 rollback 성공 증거가 아닙니다. Capability가 없으면 callback 전에 거부하고, 확인이 누락되거나 실패하면 native 오류 또는 `TransactionRollbackUnconfirmedError`를 던지며 정상 Result로 바꾸지 않습니다. 구체적인 등록 helper와 지원 범위는 위 공유 계약을 따릅니다.

### 커밋 후 캐시 무효화

`MongooseConnection.afterCommit(...)`은 같은 wrapper가 소유하는 열린 native transaction에 작업을 등록합니다. 다음은 `User` 모델이 이미 compile된 애플리케이션 소유 connection과 `CacheModule`의 `CacheService`를 사용하는 함수입니다. 지원되는 array `create` facade가 ambient session을 붙입니다.

```ts
import type { CacheService } from '@fluojs/cache-manager';
import { MongooseConnection, type MongooseModelFacade } from '@fluojs/mongoose';

type UserCreateModel = MongooseModelFacade<Promise<readonly { name: string }[]>>;

async function createUser(conn: MongooseConnection, cache: CacheService, name: string) {
  return conn.transaction(async () => {
    const users = await conn.model<UserCreateModel>('User').create([{ name }]);
    conn.afterCommit(async () => {
      await cache.del('users:list');
    });
    return users;
  }, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 기존 `strictTransactions: false`와 직접 실행 fallback은 옵션 생략 또는 `false`일 때 그대로지만, native transaction 없는 fallback에서 hook 등록은 거부됩니다. 서비스는 canonical explicit target인 `@Transaction((self) => self.conn, { requireAfterCommit: true })`를 사용합니다.

Delegated `connection.transaction(...)`이 callback을 재시도하면 attempt마다 별도 queue를 사용하고 최종 성공한 attempt만 drain합니다. 폐기된 attempt, rollback, 실패한 commit의 hook은 실행하지 않습니다. commit만 재시도하고 callback은 다시 실행하지 않는 경우 hook을 재등록하지 않습니다. 같은 attempt의 중첩 경계는 queue를 공유하며 savepoint 없는 중첩 예외를 outer가 잡으면 최종 outer commit/rollback 결과를 따릅니다.

사용자 callback이 settle되면 native commit을 시작하기 전에 등록 scope를 닫습니다. 성공한 outer native commit과 소유 session의 `endSession()` 정리 시도 settlement 뒤, 종료된 ALS 밖에서 hook을 FIFO 순서로 하나씩 await합니다. hook의 `current()`는 root connection이고 `currentSession()`에는 이전 session이 없습니다. lifecycle이 허용하는 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중 늦은 등록은 거부됩니다. shutdown은 hook drain까지 기다린 뒤 설정된 `dispose(connection)`을 호출합니다.

Session 정리가 성공했는데 hook이 실패하면, 한 실패로 중단하지 않고 모두 실행한 뒤 `AfterCommitError`를 던집니다. `committed`는 `true`, `results`는 성공과 실패 전체의 FIFO 결과, 상속한 `errors`는 모든 hook 실패 이유입니다. `error instanceof AfterCommitError`로 구분하고 DB write를 다시 실행하지 마세요. Fluo는 hook 실패로 native transaction을 재시도하거나 rollback하지 않으며, 캐시 복구·재조정은 애플리케이션 책임입니다.

수동 session 경로의 hook이 등록되었거나 `requireAfterCommit: true`로 opt-in한 소유 경계(중첩 `requestTransaction`에서 요구한 경우 포함)에서 **commit 성공을 확인한 뒤** `endSession()`이 실패하면 모든 hook을 종료된 ALS 밖에서 그대로 시도하고, drain 후 `AfterCommitCleanupError`로 보고합니다. 이 클래스는 `AfterCommitError`가 아닌 `AggregateError`를 직접 확장하므로 `instanceof AfterCommitError`만으로 잡을 수 없습니다. 별도로 `AfterCommitCleanupError`를 root package에서 import해 구분하세요. `committed`는 `true`, `cause`는 cleanup 실패, `results: readonly PromiseSettledResult<void>[]`는 **hook 결과만** FIFO로 담습니다. `errors`는 cleanup 실패를 첫 항목에, 실패한 hook 이유를 등록 순서대로 뒤에 담습니다. hook이 없어도 opt-in했다면, 또는 등록한 hook이 전부 성공해도 cleanup 실패는 이 오류로 보고되며, cleanup 실패를 `results`의 가상 hook으로 추가하지 않습니다. DB write는 이미 확정되었으므로 이 오류로 native retry·rollback·abort를 실행하지 마세요. Hook도 없고 `requireAfterCommit`도 요구하지 않은 기존 경계는 원래 cleanup 오류 identity와 no-hook request cancellation 계약을 보존합니다.

외부 raw-client transaction·다른 wrapper·connection의 commit은 관찰하지 않습니다. Redis 자체는 Fluo-owned commit tracking이 없어 미지원이며 DB hook의 Redis 호출도 DB+Redis 원자성을 제공하지 않습니다. in-process 성공 owner invocation만 다루고 durable outbox·crash/network exactly-once를 보장하지 않습니다. 전체 계약은 [트랜잭션 문맥 계약](../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따릅니다.

## 공개 API

| 트랜잭션 API | 입력과 완료 |
| --- | --- |
| `transaction(fn, boundary?): Promise<T>` | 기존 async `fn` 뒤에 Fluo `boundary`를 추가합니다. commit 경로는 hook drain 뒤 원래 결과를 반환하며 opt-in rollback은 위의 반환·오류 규칙을 따릅니다. |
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

## 관련 패키지

- `@fluojs/runtime`: 애플리케이션 라이프사이클 및 종료 훅을 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/prisma` / `@fluojs/drizzle`: 대안 데이터베이스 통합 모듈입니다.

## 예제 소스

- `packages/mongoose/src/after-commit.test.ts`: attempt별 hook queue와 session 정리 이후 drain 검증 대상. 공통 동작 matrix는 `tooling/governance/after-commit-contract.test.ts`입니다. Native MongoDB manual/delegated 경로는 [공통 fixture 실행 안내](../prisma/fixtures/after-commit/README.ko.md#실행)를 따르며 실제 결과는 별도 검증 receipt로 확인하세요.

- `packages/mongoose/src/vertical-slice.test.ts`
- `packages/mongoose/src/module.test.ts`
- `packages/mongoose/src/public-api.test.ts`
## 호환되는 서비스 사본

`@Transaction()`은 complete versioned owner capability를 검증한 후에만 호환 same-realm `MongooseConnection`을 받습니다. native rollback confirmation, after-commit hook lifecycle, cleanup, result identity는 원래 connection wrapper의 로컬 상태로 유지됩니다.

`MongooseConnection`은 호환 사본 class injection을 지원합니다. Named connection은 격리된 상태를 유지합니다.
