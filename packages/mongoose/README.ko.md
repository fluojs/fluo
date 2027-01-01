# @fluojs/mongoose

<!-- fluo-mongoose-removal: registration=for-root-or-for-root-async; providers=removed; request-transaction-interceptor=removed -->

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>
<!-- fluo-mongoose-contract: application-owned-connection, ambient-session-merge, preserves-operation-options, strict-fail-open, explicit-target -->

세션 인지형 트랜잭션 처리와 라이프사이클 친화적인 외부 연결 관리를 제공하는 fluo용 Mongoose 통합 패키지입니다.

<a id="사용-시점"></a>

## 개요

- Mongoose를 나머지 애플리케이션과 같은 DI 및 라이프사이클 모델에 연결하고 싶을 때.
- 모든 서비스에서 MongoDB 세션과 트랜잭션을 임시 배관 코드 없이 하나의 wrapper로 다루고 싶을 때.
- 요청 단위 트랜잭션에 명시적 `requestTransaction(...)` 경계가 필요할 때.
- 애플리케이션이 이미 concrete Mongoose connection을 생성·구성하고 있고, fluo가 그 ownership을 대체하지 않고 관측하기를 원할 때.

Root `@fluojs/mongoose` wrapper는 ambient transaction context에 Node.js `node:async_hooks`를 사용하며 패키지 자체의 지원 계약으로 Node.js `^24.11.0 || ^26.0.0`을 요구합니다. Node 20 및 Node 22 host를 Node.js `^24.11.0 || ^26.0.0`로 올리세요. Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상은 지원하지 않습니다. 비 Node 런타임에서는 runtime-specific transaction-context adapter가 문서화되기 전까지 root wrapper를 import하지 말고 raw Mongoose-compatible handle을 애플리케이션 소유 provider 뒤에 등록하세요.

## 설치

```bash
pnpm add @fluojs/mongoose
pnpm add mongoose
```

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

등록은 애플리케이션이 이미 소유한 구체 연결 형태를 그대로 받아들입니다. `startSession()`이나 `connection.transaction(...)` 없이 `model(...)`만 노출하는 연결도 연결 타입 단언 없이 `forRoot(...)`, `forRootAsync(...)`, 직접 `MongooseConnection` 생성으로 등록할 수 있으며 `current()`와 `dispose(connection)`는 해당 구체 타입을 유지합니다. Transaction capability는 선택 사항이며, 두 API 모두 없을 때는 [수동 트랜잭션과 currentSession()](./docs/guides/manual-transactions.ko.md#수동-트랜잭션과-currentsession)에 문서화된 fail-open 동작이 적용됩니다.

## 핵심 API

`MongooseModule` · `MongooseConnection` · `Transaction` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

원본 Mongoose 연결은 패키지가 생성하지 않으므로 직접 제공하세요.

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

## 호환되는 서비스 사본

`@Transaction()`은 complete versioned owner capability를 검증한 후에만 호환 same-realm `MongooseConnection`을 받습니다. native rollback confirmation, after-commit hook lifecycle, cleanup, result identity는 원래 connection wrapper의 로컬 상태로 유지됩니다.

`MongooseConnection`은 호환 사본 class injection을 지원합니다. Named connection은 격리된 상태를 유지합니다.

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유하고 기존 Mongoose
root import는 직접 재노출합니다. Session-owning connection correlation, manual 및
delegated native 실행, callback/commit retry, model/session option은 Mongoose에
남습니다. `AfterCommitCleanupError`는 여기서 소유하는 `AggregateError` 직접 하위
클래스입니다. [선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="서비스-트랜잭션-경계-transaction"></a><a id="기존-문서-저장"></a>[서비스 트랜잭션 경계 (@Transaction)](./docs/guides/transactions.ko.md)
- <a id="요청-트랜잭션"></a>[요청 트랜잭션](./docs/guides/request-transactions.ko.md)
- <a id="수동-트랜잭션과-currentsession"></a>[수동 트랜잭션과 currentSession()](./docs/guides/manual-transactions.ko.md)
- <a id="반환값으로-롤백-선택"></a>[반환값으로 롤백 선택](./docs/guides/rollback.ko.md)
- <a id="커밋-후-캐시-무효화"></a>[커밋 후 캐시 무효화](./docs/guides/after-commit.ko.md)
- <a id="공개-api"></a><a id="관련-export-타입"></a>[공개 API](./docs/reference/api.ko.md)
- [트랜잭션 세션 수명 주기](./docs/transaction-session-lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 애플리케이션 라이프사이클 및 종료 훅을 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/prisma` / `@fluojs/drizzle`: 대안 데이터베이스 통합 모듈입니다.

<a id="예제-소스"></a>

## 예제

- `packages/mongoose/src/after-commit.test.ts`: attempt별 hook queue와 session 정리 이후 drain 검증 대상. 공통 동작 matrix는 `tooling/governance/after-commit-contract.test.ts`입니다. Native MongoDB manual/delegated 경로는 [공통 fixture 실행 안내](../prisma/fixtures/after-commit/README.ko.md#실행)를 따르며 실제 결과는 별도 검증 receipt로 확인하세요.

- `packages/mongoose/src/vertical-slice.test.ts`
- `packages/mongoose/src/module.test.ts`
- `packages/mongoose/src/public-api.test.ts`
