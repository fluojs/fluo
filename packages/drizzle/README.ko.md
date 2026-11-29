# @fluojs/drizzle

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

트랜잭션 인지형 데이터베이스 래퍼와 선택적 dispose hook을 제공하는 fluo용 Drizzle ORM 통합 패키지입니다. Node.js는 전체 지원 범위이고 Bun 1.4는 비동기 트랜잭션 드라이버를 사용할 때 조건부로 지원합니다.

## 목차

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유합니다. 기존 Drizzle root
import는 원본을 직접 재노출합니다. SQL rollback과 pooled release 관찰,
native option과 client 추론은 Drizzle에 남으며 status 활동과 shutdown
settlement는 별도 수명을 유지합니다.
[선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

- [설치](#설치)
- [런타임 지원](#런타임-지원)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [주요 패턴](#주요-패턴)
  - [서비스 트랜잭션 경계 (@Transaction)](#서비스-트랜잭션-경계-transaction)
  - [수동 트랜잭션과 current()](#수동-트랜잭션과-current)
  - [커밋 후 캐시 무효화](#커밋-후-캐시-무효화)
  - [요청 전체 컨트롤러 경계](#요청-전체-컨트롤러-경계)
  - [이름 있는 클라이언트](#이름-있는-클라이언트)
  - [종료와 상태 계약](#종료와-상태-계약)
- [수동 모듈 구성](#수동-모듈-구성)
- [공개 API 개요](#공개-api-개요)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
npm install @fluojs/drizzle drizzle-orm@^0.45.2
# 사용하는 Drizzle adapter에 맞는 driver도 함께 설치하세요. 예:
npm install pg
```

`@fluojs/drizzle`은 Drizzle ORM `>=0.45.2`를 요구합니다. 더 오래된 Drizzle ORM release를 사용 중이라면 peer를 업그레이드하고 lockfile을 갱신한 뒤, 업그레이드된 ORM을 대상으로 driver별 query 및 migration test를 실행하세요.

## 런타임 지원

루트 `@fluojs/drizzle` 패키지의 전체 Node.js 지원 범위는 `>=24.0.0 <27`입니다. 지원하는 Bun 경로에 Node 설치 제약을 부과하지 않도록 manifest는 `engines.node`를 생략합니다. Ambient transaction context에는 계속 `node:async_hooks`를 사용합니다. Node 20 및 Node 22 host를 Node.js `>=24.0.0 <27`로 올리세요. Node 24 미만과 Node 27 이상은 지원하지 않습니다. 이 metadata 변경은 Workers 지원을 추가하거나 아래의 driver 제한을 바꾸지 않습니다.

Bun 1.4에서는 드라이버가 **비동기 transaction callback을 commit 또는 rollback까지 await할 때** 루트 wrapper import, `DrizzleModule` bootstrap, 트랜잭션 범위의 `current()` 선택을 사용할 수 있습니다. 예를 들어 로컬 `file:` SQLite database와 `@libsql/client`를 사용하는 `drizzle-orm/libsql` 드라이버가 있습니다. 두 패키지를 설치하고 비동기 handle을 일반적인 방식으로 등록합니다.

```ts
import { createClient } from '@libsql/client';
import { DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/libsql';

const client = createClient({ url: 'file:app.db' });
const persistence = DrizzleModule.forRoot({
  database: drizzle(client),
  dispose: () => client.close(),
});
```

동기식 `drizzle-orm/bun-sqlite` transaction runner는 이 wrapper에서 **지원하지 않습니다**. 비동기 callback이 완료되기 전에 commit할 수 있어 `current()`는 여전히 트랜잭션 handle을 선택하지만, 이후 callback 예외가 발생해도 write가 남습니다. `strictTransactions: true`는 `database.transaction(...)`의 존재만 검사하며 callback을 await하지 않는 runner를 판별하지 못합니다. 사용자 작업 전에 모든 동기 드라이버를 부작용 없이 판별하는 방법이 입증되지 않았으므로 일반적인 runtime guard를 추가하지 않습니다. 비동기 드라이버를 선택하고 실제 database에서 rollback을 확인하세요. 여기서 Bun 검증 범위는 예외 기반 commit/rollback과 module lifecycle이며, Node 범위의 Result rollback observer 및 after-commit 보장까지 포함하지 않습니다.

Deno, Cloudflare Workers와 그 밖의 검증되지 않은 비 Node host는 이 루트 wrapper 지원 범위 밖입니다. 이들 host 또는 wrapper와 맞지 않는 드라이버에서는 raw Drizzle handle을 `{ provide, useFactory }`나 `{ provide, useValue }` 같은 애플리케이션 소유 fluo provider 뒤에 등록하세요. Package chooser/surface 문서와 Bun/Cloudflare book 장에서 raw-provider 패턴을 보여 줍니다.

## 사용 시점

- Node.js `>=24.0.0 <27` 애플리케이션에서 Drizzle을 다른 fluo 모듈과 같은 DI·모듈·라이프사이클 모델 안에 넣고 싶을 때
- Bun 1.4 애플리케이션에서 `drizzle-orm/libsql`처럼 검증된 비동기 트랜잭션 드라이버로 예외 기반 트랜잭션을 사용할 때
- repository 코드가 root handle과 현재 트랜잭션 handle 사이를 `current()` 하나로 다루고 싶을 때
- 애플리케이션 종료 시 underlying driver 정리 로직도 함께 실행해야 할 때

## 빠른 시작

PostgreSQL용 module 등록 fragment입니다. 실행 중인 PostgreSQL과 `DATABASE_URL`, `pg`, `@fluojs/config`가 필요합니다. 앱 entrypoint와 decorator 설정은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 유지하세요.

```ts
import { ConfigModule, ConfigService } from '@fluojs/config';
import { Module } from '@fluojs/core';
import { DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

@Module({
  imports: [
    ConfigModule.forRoot({
      global: true,
      processEnv: {
        DATABASE_URL: process.env.DATABASE_URL,
      },
    }),
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const pool = new Pool({
          connectionString: config.getOrThrow<string>('DATABASE_URL'),
        });

        return {
          database: drizzle(pool),
          dispose: async () => {
            await pool.end();
          },
        };
      },
    }),
  ],
})
export class AppModule {}
```

`forRootAsync(...)`는 factory 의존성으로 `inject`와 `useFactory`만 받으며 NestJS `imports`, `useClass`, `useExisting`, decorator metadata를 탐색하지 않습니다. 생성되는 async module에는 `imports`가 없으므로 sibling module이 export하거나 parent module이 import한 token은 option provider에 보이지 않습니다. 대신 factory 의존성을 global module로 등록하세요. 위의 `ConfigModule.forRoot(...)` 등록은 기본적으로 `ConfigService`를 전역 export하며, 생성된 async Drizzle module이 `ConfigService`를 볼 수 있는 전역 export임을 명확히 하기 위해 `global: true`를 명시했습니다. 다른 token도 importing application의 `providers`나 imports에 의존하지 말고, 해당 token을 소유하고 export하는 module을 bootstrap 전에 global로 만드세요.

## 주요 패턴

### 서비스 트랜잭션 경계 (@Transaction)

Canonical 서비스 경계는 `@Transaction((self) => self.db, nativeOptions?, boundary?)`로 Drizzle wrapper를 명시적으로 선택합니다. Host property 탐색에 의존하지 않으면서 데코레이터가 적용된 메서드 내부의 모든 repository 호출이 같은 Drizzle transaction을 공유합니다.

```ts
import { Inject } from '@fluojs/core';
import { Transaction, DrizzleDatabase, type DrizzleDatabaseFacade } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { users, profiles } from './schema';

type AppDatabase = ReturnType<typeof drizzle>;

@Inject(DrizzleDatabase)
export class UserRepository {
  constructor(private readonly db: DrizzleDatabaseFacade<AppDatabase>) {}

  async create(data: any) {
    // facade 타입은 루트와 트랜잭션 핸들 양쪽에서 지원하는 Drizzle 호출을 노출합니다.
    // @Transaction() 내부에서 호출되면 자동으로 활성 트랜잭션에 참여합니다.
    const [user] = await this.db.insert(users).values(data).returning();

    if (!user) {
      throw new Error('User insert did not return a row.');
    }

    return user;
  }

  async initProfile(userId: string) {
    return this.db.insert(profiles).values({ userId });
  }
}

@Inject(DrizzleDatabase, UserRepository)
export class UserService {
  constructor(
    private readonly db: DrizzleDatabase<AppDatabase>,
    private readonly repo: UserRepository,
  ) {}

  @Transaction((self) => self.db)
  async onboardUser(dto: any) {
    const user = await this.repo.create(dto);
    await this.repo.initProfile(user.id);
    return user;
  }
}
```

Accessor로 target을 지정한 `@Transaction(...)` 메서드 호출은 재진입(reentrant)이 가능합니다. 데코레이터가 적용된 메서드가 다른 데코레이터 적용 메서드를 호출하더라도 하나의 동일한 Drizzle 트랜잭션 안에서 실행됩니다.

무인자와 options-only 호출은 기존 단일 target용 legacy 호환 동작으로만 host-object heuristic을 유지합니다. 순서는 `this.db`, 직접 property, 중첩 `.db` property, decorated instance입니다. 이는 일반 recipe가 아닙니다. 다른 database나 ORM을 추가하기 전에 명시적 accessor로 마이그레이션하여 property 순서가 잘못된 owner를 선택하지 않게 하세요.

### 수동 트랜잭션과 current()

`DrizzleDatabase`는 트랜잭션 범위 내에 있으면 자동으로 활성 트랜잭션 handle을, 그렇지 않으면 root handle을 반환하는 `current()` 메서드를 제공합니다. 외부 유틸리티에 handle을 전달하거나 복잡한 수동 트랜잭션 처리가 필요한 경우 escape hatch로 사용하세요.

```ts
import { DrizzleDatabase } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { users } from './schema';

type AppDatabase = ReturnType<typeof drizzle>;

export class AdvancedRepository {
  constructor(private readonly db: DrizzleDatabase<AppDatabase>) {}

  async customOperation() {
    const tx = this.db.current();
    // fluo가 자동으로 감싸지 않는 작업을 수행하거나,
    // Drizzle handle을 직접 기대하는 외부 유틸리티에 전달할 때 tx를 사용하세요.
    return tx.select().from(users);
  }
}
```

수동 트랜잭션 블록에는 `db.transaction()`을 사용하세요:

```ts
await this.db.transaction(async () => {
  const current = this.db.current();

  await current.insert(users).values(user);
  await current.insert(profiles).values(profile);
});
```

중첩 호출은 활성 transaction boundary를 재사용합니다. 이미 boundary가 활성화되어 있는데 중첩 호출이 native transaction option을 전달하면, 기존 transaction을 조용히 바꾸지 않고 해당 중첩 option을 거부합니다. 별도 `boundary`의 `requireAfterCommit`은 native 옵션이 아니라 현재 경계의 capability 요구입니다.

`database.transaction(...)`을 사용할 수 없고 `strictTransactions`가 `false`(기본값)이면 `transaction()`과 `requestTransaction()`은 의도적으로 fail-open(fail-open fallback)하여 callback을 root handle에서 직접 실행합니다. 이는 local fake, read-only adapter, 점진적 migration에는 유용하지만 원자적이지 않으므로 실제 데이터베이스 transaction으로 취급하면 안 됩니다. 누락된 `database.transaction(...)` method를 거부하려면 `strictTransactions: true`를 설정하세요. Startup 및 readiness 진단에서 해당 누락을 드러내고 transaction helper는 직접 실행하는 대신 예외를 던집니다. 이 설정은 기존 드라이버가 callback을 await하는지 확인하지 않습니다. Fail-open callback도 root-handle ALS context에서 실행되므로 중첩 helper는 fallback boundary를 재사용하고, 중첩 request 작업은 ambient request `AbortSignal`을 상속하며, shutdown은 dispose 전에 중첩 직접 실행을 drain합니다. 이 context 보존은 rollback 원자성을 추가하지 않습니다.

`strictTransactions: true`는 누락된 transaction method를 거부할 뿐 `drizzle-orm/bun-sqlite` 같은 기존 동기 runner를 거부하지 않습니다. ALS 선택과 readiness 상태는 해당 드라이버의 rollback 증거가 아닙니다.

Transaction 안에서 생성된 async 작업은 소유 transaction이 commit, rollback 또는 다른 방식으로 settle된 뒤 실행되더라도 ALS context를 상속할 수 있습니다. 이렇게 상속된 continuation에서 나중에 호출하는 `transaction(...)` 또는 `requestTransaction(...)`은 닫힌 transaction handle을 재사용하지 않고 lifecycle tracking이 적용된 새 root로 처리됩니다. Shutdown은 `dispose(database)` 전에 이 새 root를 drain하며, owner가 settle되기 전에 시작한 호출은 계속 활성 boundary를 공유합니다.

### 반환값으로 롤백 선택

먼저 native rollback 확인 capability를 등록하세요. 아래 완전한 등록 helper가 반환하는 module을 애플리케이션 imports에 넣습니다. `forRootAsync`의 factory 결과도 `rollbackObserver`를 받으며, 직접 생성하는 wrapper/facade의 기존 런타임 옵션에도 같은 필드를 전달할 수 있습니다. 이 옵션은 driver native 옵션이 아닙니다.

```ts
import { createDrizzleRollbackObserver, DrizzleModule } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

export function resultTransactions(databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl });
  const observed = createDrizzleRollbackObserver(pool);
  const database = drizzle(observed.client);
  type NativeTransaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
  type NativeOptions = Parameters<typeof database.transaction>[1];
  return DrizzleModule.forRoot<typeof database, NativeTransaction, NativeOptions>({
    database,
    rollbackObserver: observed.rollbackObserver,
    dispose: () => pool.end(),
  });
}
```

이 구성에서만 아래 `shouldRollback` 예제를 사용합니다. Observer가 없는 기존 wrapper는 평범한 transaction에는 계속 사용할 수 있지만 Result opt-in은 callback 전에 거부됩니다. 다음 capability 타입과 오류도 package root export입니다.

- `createDrizzleRollbackObserver(...)`: 위의 public native observation helper입니다.
- `TransactionRollbackObserver`: `run<T>(callback): Promise<T>`로 owner observation scope를 열고 `beginAttempt(transaction)`으로 native attempt를 연결하는 고급 capability 계약입니다.
- `TransactionRollbackObservation`: `confirmRollback(): true | Promise<true>`는 독립적으로 확인한 rollback 성공만 반환하고 실패/불확실성은 오류로 보고합니다. Sentinel 일치나 no-op 함수로 구현하지 마세요.
- `TransactionRollbackUnconfirmedError`: 양의 native rollback 확인이 없어 정상 Result를 반환할 수 없음을 나타냅니다.

직접 연결된 `Client`에서 `BEGIN`이 거부되면 observer의 관찰 범위가 자동으로 해제되어, 다음 독립 관찰 호출이 같은 client에서 수동 release, `ROLLBACK`, observer 재생성 없이 `BEGIN`과 `COMMIT`을 다시 실행합니다. 첫 `BEGIN`이 아직 진행 중일 때 다른 관찰 범위의 겹친 `BEGIN`은 하부 query 전에 거부되며 그 거절이 진행 중인 소유자의 관찰 범위를 해제하지 않습니다. 거부된 `BEGIN` 자체는 양의 rollback 확인 증거로 인정되지 않습니다.


`shouldRollback`은 callback의 정상 반환값에 대한 동기 opt-in predicate입니다. 다음은 등록된 Node PostgreSQL wrapper를 받는 완전한 소비자 helper입니다. `persist`는 같은 wrapper의 `current()` 또는 facade로 DB 작업을 수행합니다. `Result`는 소비자 정의이며 Fluo는 전역 결과 형태를 도입하지 않습니다.

```ts
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { DrizzleDatabase, TransactionBoundaryOptions } from '@fluojs/drizzle';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  db: DrizzleDatabase<NodePgDatabase>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return db.transaction(persist, undefined, boundary);
}
```

Request는 `requestTransaction(fn, signal?, nativeOptions?, boundary?)`를, canonical decorator는 `@Transaction(accessor, nativeOptions?, boundary?)`를 사용합니다. 예를 들어 `@Transaction((self) => self.db, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`처럼 셋째 자리에 predicate를 선언합니다. 무인자와 options-only 호출은 기존 단일 target용 legacy 호환 동작입니다. Fluo policy를 native 옵션과 합치지 않으며 중첩 native 옵션도 계속 거부합니다.

루트 predicate가 `true`이면 native rollback과 필요한 cleanup 성공 뒤 같은 루트 값이 반환됩니다. 중첩 predicate가 `true`이면 중첩 호출은 원래 값을 반환하면서 공유 owner를 sticky rollback-only로 만듭니다. 루트도 자기 결과를 거부하면 그 루트 실패값을 반환하고, 그렇지 않으면 rollback 뒤 `TransactionRollbackOnlyError`가 첫 중첩 실패값을 `readonly result: unknown`으로 보고합니다. 옵션을 생략하면 기존 예외 기반 동작을 유지합니다.

fallback 또는 rollback을 소유할 수 없는 legacy target은 opt-in callback 전에 `TransactionRollbackCapabilityError`로 거부합니다. 두 오류는 `@fluojs/drizzle` root export이며 `instanceof`로 구분합니다. native commit·rollback·cleanup 오류는 domain 값으로 가리지 않습니다. 이미 commit된 hook 실패인 `AfterCommitError`와 별개입니다.

rollback은 owner의 모든 hook을 버립니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않아 최종 commit 시 write와 hook이 유지됩니다. native callback retry는 attempt마다 새 owner를 사용합니다. 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않으며 savepoint·durability 보장을 추가하지 않습니다. 전체 규칙은 [공유 owner 계약](../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

Result rollback에는 native 증거에 기반한 `rollbackObserver` 등록도 필요합니다. Sentinel이나 local session 상태는 rollback 성공 증거가 아닙니다. Capability가 없으면 callback 전에 거부하고, 확인이 누락되거나 실패하면 native 오류 또는 `TransactionRollbackUnconfirmedError`를 던지며 정상 Result로 바꾸지 않습니다. 구체적인 등록 helper와 지원 범위는 위 공유 계약을 따릅니다.

### 커밋 후 캐시 무효화

`DrizzleDatabase.afterCommit(...)`은 같은 wrapper의 열린 native transaction에 작업을 등록합니다. 다음은 기존 `./schema`의 `users` 테이블(`id`, `name`), 등록된 Node PostgreSQL Drizzle handle과 `CacheModule`의 `CacheService`를 사용하는 애플리케이션 함수입니다.

```ts
import type { CacheService } from '@fluojs/cache-manager';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { eq } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/node-postgres';
import { users } from './schema';

async function renameUser(
  db: DrizzleDatabase<ReturnType<typeof drizzle>>,
  cache: CacheService,
  id: string,
  name: string,
) {
  return db.transaction(async () => {
    await db.current().update(users).set({ name }).where(eq(users.id, id));
    db.afterCommit(async () => {
      await cache.del(`user:${id}`);
    });
  }, undefined, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 생략 또는 `false`는 기존 `strictTransactions: false`와 fail-open fallback을 바꾸지 않지만, native transaction 없는 fallback에서 hook 등록은 거부됩니다. Canonical decorator는 명시적 target을 첫째, 요구를 마지막에 둡니다. `@Transaction((self) => self.db, undefined, { requireAfterCommit: true })` 또는 `@Transaction((self) => self.db, nativeOptions, { requireAfterCommit: true })`입니다.

성공한 outer native commit과 scope 종료 뒤, 종료된 ALS 밖에서 hook을 FIFO 순서로 하나씩 await합니다. 중첩 경계는 queue를 공유하며 별도 savepoint가 없으므로 잡힌 중첩 예외는 최종 outer 결과를 따릅니다. rollback·실패한 commit·폐기된 callback attempt의 hook은 실행하지 않습니다. hook의 root read는 종료된 handle을 받지 않고 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중의 늦은 등록은 거부되며 shutdown은 hook까지 기다린 뒤 `dispose(database)`를 호출합니다.

Hook 실패 후에도 나머지를 모두 실행하고 `AfterCommitError`를 던집니다. `committed`는 `true`, `results`는 성공과 실패 전체의 FIFO 결과, 상속한 `errors`는 모든 실패 이유입니다. `error instanceof AfterCommitError`로 구분하고 이미 commit된 DB write를 재실행하지 마세요. 캐시만 복구할지 재조정할지는 애플리케이션 정책이며 Fluo는 hook 오류로 native transaction을 재시도하거나 rollback하지 않습니다.

네이티브 runner가 commit에 진입한 뒤에는 `requestTransaction(...)` 경계에 hook이 등록되었거나 소유 경계에 `requireAfterCommit: true`가 설정된 경우(중첩 호출이 설정한 경우 포함) 늦은 요청 취소보다 확인된 commit 성공이 우선합니다. 이 경우에도 모든 hook의 drain을 기다리며, hook 실패는 늦은 abort로 대체하지 않고 `AfterCommitError`로 보고합니다. hook이 모두 성공하면 원래 callback 결과를 반환합니다.

Raw-client 외부 transaction·다른 wrapper·connection의 commit은 관찰하지 않습니다. Redis에는 지원되는 Fluo-owned commit tracking이 없으며 hook에서 Redis를 호출해도 DB+Redis 원자성은 없습니다. in-process 성공 owner invocation만 다루고 durable outbox·crash/network exactly-once는 보장하지 않습니다. 전체 계약은 [트랜잭션 문맥 계약](../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따릅니다.

### 요청 전체 컨트롤러 경계

비즈니스 작업에는 서비스 레벨 `@Transaction()`을 우선 사용하세요. 전체 요청을 하나의 transaction으로 감싸던 NestJS controller/interceptor 패턴을 마이그레이션해야 한다면 controller, route adapter, request orchestration 경계에서 `DrizzleDatabase.requestTransaction(...)`을 명시적으로 호출하고 가능한 경우 request `AbortSignal`을 전달하세요.

```ts
import { Inject } from '@fluojs/core';
import { Controller, Post, type RequestContext } from '@fluojs/http';
import { DrizzleDatabase } from '@fluojs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { CheckoutService } from './checkout.service';

type AppDatabase = ReturnType<typeof drizzle>;

@Controller('/checkout')
@Inject(DrizzleDatabase, CheckoutService)
export class CheckoutController {
  constructor(
    private readonly db: DrizzleDatabase<AppDatabase>,
    private readonly checkout: CheckoutService,
  ) {}

  @Post()
  create(input: CheckoutInput, context: RequestContext) {
    return this.db.requestTransaction(
      () => this.checkout.createOrder(input),
      context.request.signal,
    );
  }
}
```

`DrizzleDatabase.requestTransaction(...)`은 명시적인 request-wide boundary입니다. 일반적인 비즈니스 원자성은 서비스 `@Transaction()` 메서드에 두고, 전체 request 작업을 하나의 transaction으로 묶어야 하는 드문 controller-level 경우에만 사용하세요. shutdown과 client cancellation이 boundary를 정리할 수 있도록 request `AbortSignal`을 직접 전달하세요.

### 이름 있는 클라이언트

추가 client는 비어 있지 않은 `name`으로 등록하고 `DrizzleDatabase` class token 대신 package-owned token을 주입합니다.

```ts
const ANALYTICS_DRIZZLE = getDrizzleHandleProviderToken('analytics');

DrizzleModule.forRoot({ database: primaryDatabase });
DrizzleModule.forRoot({ database: analyticsDatabase, name: 'analytics' });

@Inject(ANALYTICS_DRIZZLE)
class AnalyticsService {
  constructor(private readonly analytics: DrizzleDatabase<AnalyticsDatabase>) {}

  @Transaction((self: AnalyticsService) => self.analytics)
  async rebuild() {}
}
```

`getDrizzleDatabaseToken`, `getDrizzleDisposeToken`, `getDrizzleOptionsToken`,
`getDrizzleHandleProviderToken`은 trim된 이름마다 서로 다른 안정적인 identity를 반환합니다. 이름 있는 client는
non-global이며 ALS transaction context, shutdown drain, disposal, status를 독립적으로 소유합니다. consumer는 일치하는
이름 있는 token을 export하는 module을 import해야 하며, 이름이 runtime container를 분리하지는 않습니다. `name`을 생략하면
기존 default token과 `DrizzleDatabase` class token은 유지됩니다. module-owned facade는 두 핸들이 지원하는 직접 Drizzle 호출을
`DrizzleDatabase.current()`로 전달하며, request-wide transaction에는 명시적
`DrizzleDatabase.requestTransaction(...)` boundary가 필요합니다.

애플리케이션 container당 이름을 생략한 `DrizzleModule.forRoot(...)` 또는 `forRootAsync(...)`는 하나만 등록하세요.
이름을 생략한 등록이 둘이면 sync/async 조합을 포함해 async options factory나 lifecycle wrapper를
실행하기 전에 bootstrap이 실패합니다. 추가 client마다 서로 다른 `name`을 지정하고 해당 이름의 token을
주입하세요. 명시적인 `name: 'default'`는 이름 없는 등록과 별개의 이름 있는 client입니다. 기존에 이름을
생략한 등록을 여러 개 조합했다면 업그레이드 전에 default 하나만 남기고 나머지에 이름을 붙이세요.
그러면 종료 시 각 등록이 자체 `dispose(database)` hook을 소유합니다.

### 종료와 상태 계약

애플리케이션 종료 중에는 `DrizzleDatabase`가 아직 활성 상태인 요청 트랜잭션을 abort하고, 열린 요청 및 수동 transaction callback이 settle되거나 rollback될 때까지 기다린 뒤 선택적 `dispose(database)` hook을 실행합니다. 여기에는 `database.transaction(...)`을 사용할 수 없고 `strictTransactions`가 `false`일 때의 fail-open 수동 `transaction(...)` callback도 포함되므로, 직접 실행 fallback도 pool이나 외부 관리 리소스를 닫기 전에 drain됩니다.
상속한 owner가 settle된 뒤 새 boundary를 시작하는 transaction continuation은 닫힌 transaction handle을 더 이상 재사용하지 않습니다. 이 continuation은 독립적으로 tracking되는 root가 되며, shutdown은 disposal 전에 해당 continuation root를 기다립니다.
기존 요청 boundary 안에서 열린 중첩 `requestTransaction(...)` 호출은 활성 Drizzle transaction을 재사용하면서도 ambient request abort signal을 관찰합니다. 중첩 호출이 자체 `AbortSignal`을 전달하면 합성된 신호가 해당 중첩 callback의 ambient context에도 설치됩니다. 그 callback이 이후에 여는 `requestTransaction(...)` 호출은 자체 신호 여부와 무관하게 같은 합성 취소를 관찰합니다. 따라서 중첩 신호만 취소하면 해당 중첩 호출과 그 후손이 같은 중첩 취소 사유로 reject되고, 바깥 요청 신호, 독립된 sibling 요청 작업, 재사용 중인 활성 transaction handle은 그대로 유지됩니다. 이 전파는 fail-open boundary에 rollback 원자성을 추가하지 않으며 이미 실행 중인 사용자 작업을 중단하지도 않습니다. 기존 수동 transaction boundary 안에서 열린 중첩 `requestTransaction(...)` 호출도 두 번째 Drizzle transaction을 열지 않고 shutdown settlement tracking에 참여하며, 해당 settlement handle은 바깥 수동 transaction이 settle될 때까지 tracking에 남아 shutdown이 `dispose(database)`를 실행하기 전에 그 바깥 경계까지 drain하게 합니다. 단, platform status activity count는 더 짧게 유지됩니다. 중첩 request callback이 settle되는 즉시, 바깥 수동 transaction이 계속 실행 중이어도 `details.activeRequestTransactions`는 감소합니다.
종료가 시작된 뒤 새 `transaction(...)` 및 `requestTransaction(...)` 호출은 거부되므로, 종료 boundary를 지난 뒤 시작되는 늦은 트랜잭션보다 dispose가 먼저 실행되는 상황을 방지합니다.
트랜잭션이 상속된 자식 callback의 정산을 기다리는 동안 소유 요청이 취소되면 `requestTransaction(...)`은 자식 callback의 정산을 기다립니다. 이후 commit 가능한 결과를 네이티브 runner에 넘기기 전에 취소를 다시 확인하고, hook이 등록되어 있거나 `requireAfterCommit`이 설정되어 있어도 `AbortError`로 rollback 경로에 들어갑니다. 이미 결정된 rollback-only 또는 실패는 취소로 대체하지 않습니다.

네이티브 runner가 commit에 진입한 뒤의 취소는 해당 commit을 되돌리지 않습니다. 등록된 hook이 없고 소유 경계의 `requireAfterCommit` 요구도 없는 기존 경계에서 `requestTransaction(...)`은 runner의 정산을 기다린 뒤, commit이 성공했다면 callback 결과 대신 취소 사유로 reject합니다. 네이티브 실패는 그대로 전파합니다.

`createDrizzlePlatformStatusSnapshot(...)`과 `DrizzleDatabase.createPlatformStatusSnapshot()`은 같은 계약을 진단 surface에 노출합니다.

- Drizzle이 종료 중이거나 중지된 상태이면, 또는 `strictTransactions`가 켜져 있는데 `database.transaction(...)` 지원이 없으면 `readiness.status`는 `not-ready`입니다.
- 요청 트랜잭션을 drain하는 종료 중에는 `health.status`가 `degraded`이고, dispose 이후에는 `unhealthy`입니다.
- `details.activeRequestTransactions`, `details.lifecycleState`, `details.strictTransactions`, `details.supportsTransaction`은 현재 요청 트랜잭션과 트랜잭션 지원 상태를 설명합니다.
- `details.transactionContext: 'als'`는 요청 및 service transaction boundary가 사용하는 async-local transaction context를 나타냅니다.
- `ownership.externallyManaged: true`와 `ownership.ownsResources: false`는 이 패키지가 설정된 dispose hook은 실행하지만 underlying driver resource의 소유권을 주장하지 않는다는 뜻입니다.

## 수동 모듈 구성

`DrizzleModule.forRoot(...)` / `forRootAsync(...)`를 사용해 Drizzle을 등록합니다. 커스텀 `defineModule(...)` 안에서 Drizzle 지원을 조합해야 할 때도 동일한 모듈 entrypoint를 import해서 사용하세요.

```ts
import { defineModule } from '@fluojs/runtime';
import { DrizzleModule } from '@fluojs/drizzle';

const database = {
  transaction: async <T>(callback: (tx: typeof database) => Promise<T>) => callback(database),
};

class ManualDrizzleModule {}

defineModule(ManualDrizzleModule, {
  imports: [DrizzleModule.forRoot({ database })],
});
```

## 공개 API 개요

### 트랜잭션과 커밋 후 작업

| API | 입력과 완료 |
| --- | --- |
| `transaction(fn, nativeOptions?, boundary?): Promise<T>` | 기존 async `fn`과 Drizzle 옵션 뒤에 `boundary`를 추가합니다. commit 경로는 hook drain 뒤 원래 결과를 반환하며 opt-in rollback은 위의 반환·오류 규칙을 따릅니다. |
| `requestTransaction(fn, signal?, nativeOptions?, boundary?): Promise<T>` | 기존 request `AbortSignal`과 native 옵션 자리를 유지하며 마지막에 `boundary`를 받습니다. |
| `afterCommit(callback: AfterCommitCallback): void` | 열린 native scope에 등록합니다. 즉시 실행하지 않으며 미지원·native transaction 없음·scope 밖·닫힌 scope에서는 거부합니다. |
| `Transaction(accessor, nativeOptions?, boundary?)` | Canonical explicit-target 형식입니다. Native 옵션은 둘째, Fluo `boundary`는 셋째이며 무인자와 options-only overload는 기존 단일 target용 legacy 호환 동작입니다. |

다음 값과 타입은 root `@fluojs/drizzle`에서 import합니다.

```ts
import {
  AfterCommitCapabilityError,
  AfterCommitError,
  TransactionRollbackCapabilityError,
  TransactionRollbackOnlyError,
  type AfterCommitCallback,
  type TransactionBoundaryOptions,
} from '@fluojs/drizzle';
```

`AfterCommitCallback`은 `() => void | Promise<void>`, `TransactionBoundaryOptions<T = unknown>`는 `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`입니다. `AfterCommitCapabilityError`는 요청한 native commit capability가 없거나 미지원 경계의 hook 등록을 거부합니다. `AfterCommitError extends AggregateError`는 `readonly committed = true`와 `results: readonly PromiseSettledResult<void>[]`를 제공하고 상속한 `errors`에 모든 실패를 담습니다. `boundary?: TransactionBoundaryOptions<T>`는 Fluo 전용이며 native 옵션에 합치지 않습니다. `TransactionRollbackCapabilityError`와 `TransactionRollbackOnlyError`의 실패 조건과 `result`는 [반환값으로 롤백 선택](#반환값으로-롤백-선택)을 참고하세요.

- `DrizzleModule.forRoot(options)` / `DrizzleModule.forRootAsync(options)`
- `DrizzleDatabase`
- `DrizzleDatabaseFacade<TDatabase>`
- `Transaction`
- `DRIZZLE_DATABASE`, `DRIZZLE_DISPOSE`, `DRIZZLE_HANDLE_PROVIDER`, `DRIZZLE_OPTIONS`
- `getDrizzleDatabaseToken(name?)`, `getDrizzleDisposeToken(name?)`, `getDrizzleHandleProviderToken(name?)`, `getDrizzleOptionsToken(name?)`
- `createDrizzlePlatformStatusSnapshot(...)`
- `DrizzleDatabaseLike`
- `DrizzleModuleOptions`
- `DrizzleHandleProvider`

`DRIZZLE_HANDLE_PROVIDER`는 lifecycle-aware `DrizzleDatabase` wrapper를 가리키는 alias token입니다. `@fluojs/terminus` 같은 health integration은 이 token을 통해 raw database ping으로 fallback하기 전에 `createPlatformStatusSnapshot()`을 읽습니다.

`DrizzleModule`은 importing module을 위해 `DRIZZLE_DATABASE`, `DRIZZLE_DISPOSE`, `DRIZZLE_OPTIONS`를 export합니다. `DRIZZLE_DATABASE`는 설정된 raw Drizzle handle을 주입하므로 lifecycle-aware facade와 ambient transaction handle 선택을 우회합니다. 애플리케이션 repository에는 `DrizzleDatabase` 또는 `DrizzleDatabaseFacade`를 우선 사용하고, 설정된 driver handle이 꼭 필요한 integration에만 raw token을 주입하세요. `DRIZZLE_DISPOSE`는 설정된 선택적 cleanup hook을, `DRIZZLE_OPTIONS`는 정규화된 runtime option을 노출합니다.

애플리케이션 database는 `DrizzleModule.forRoot(...)` 또는 `DrizzleModule.forRootAsync(...)`로 등록하세요. provider가 `current()`, `transaction(...)`, `requestTransaction(...)`, `createPlatformStatusSnapshot()` 같은 wrapper 메서드만 필요로 하면 `DrizzleDatabase<TDatabase>`를 사용하세요. 리포지토리에서 양쪽 handle이 지원하는 `select().from(...)` 같은 query를 직접 호출하려면 `DrizzleDatabaseFacade<TDatabase>`를 사용합니다. 이 facade는 wrapper 메서드를 그대로 유지하며, 직접 query는 활성 트랜잭션 handle이 있으면 그 handle로, 없으면 root handle로 전달합니다. 활성 handle에 없는 멤버를 root handle에서 다시 찾지 않습니다.

`Transaction`은 서비스 계층 트랜잭션 경계를 위한 표준 TC39 method decorator입니다. Canonical 형식은 `Transaction(accessor, nativeOptions?, boundary?)`입니다. 무인자와 options-only target 탐색은 기존 단일 target용 legacy 호환 동작이며 다른 database나 ORM을 도입하기 전에 마이그레이션해야 합니다.

### 루트 전용 호출 이관

기존 `facade.batch(...)` 같은 libSQL 루트 전용 호출은 이제 타입 검사에서 거부됩니다. 아래처럼 `DRIZZLE_DATABASE`로 원래 루트 handle을 주입받는 provider로 옮기세요. 이름 있는 등록에는 대응하는 `getDrizzleDatabaseToken(name)`을 사용합니다. 아래 provider는 이름 없는 libSQL 등록을 import하는 모듈에 추가하며, `./schema`에는 등록된 DB의 `entries` 테이블이 있다고 가정합니다.

```ts
import { Inject } from '@fluojs/core';
import { DRIZZLE_DATABASE } from '@fluojs/drizzle';
import type { drizzle } from 'drizzle-orm/libsql';
import { entries } from './schema';

@Inject(DRIZZLE_DATABASE)
export class EntryBatchReader {
  constructor(private readonly root: ReturnType<typeof drizzle>) {}

  read() {
    return this.root.batch([this.root.select().from(entries)]);
  }
}
```

이 provider는 ambient 트랜잭션 경계 밖에서 호출하세요. Raw token은 활성 트랜잭션 handle을 선택하지 않으며, 호출을 경계 안에 배치해도 해당 경계의 commit이나 rollback에 참여하지 않습니다. 원자성이 필요하다면 배치 작업을 두 handle이 지원하는 query로 다시 구성하고 facade를 통해 같은 트랜잭션 안에서 실행하세요.

### `DrizzleModule`

- `DrizzleModule.forRoot(options)` / `DrizzleModule.forRootAsync(options)`
- `forRootAsync(...)`는 database/dispose/transaction 설정을 factory에서 반환하는 DI-aware Drizzle 옵션을 받습니다. provider를 전역으로 노출해야 할 때는 최상위 async 등록 옵션에 `global`을 전달하세요.
- `forRootAsync(...)`는 애플리케이션 container마다 옵션을 한 번 resolve합니다. 테스트나 multi-app process에서 같은 module definition을 재사용해도 memoized factory result를 공유하지 않고 각 container가 독립적인 database/dispose 결과를 받습니다.
- `strictTransactions: true`를 설정하면 transaction 지원이 없는 database handle에서 예외를 던집니다.
- 추가 이름 있는 등록은 non-global입니다. Consumer는 일치하는 `getDrizzle*Token(name)`을 export하는 module을 import하고 해당 token으로 주입하며, 이름이 runtime container를 분리하지는 않습니다. 각 등록은 독립 ALS transaction context, drain, disposal, status를 소유하고 `@Transaction((self) => self.analytics)`로 명시적으로 선택합니다.
- sync 및 async 등록 모두에서 `database`는 실제 object/function handle이어야 하며, 누락된 handle은 모듈 등록 또는 async bootstrap 중 거부됩니다.

## 관련 패키지

- `@fluojs/runtime`: 모듈 시작과 종료 순서를 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/prisma`, `@fluojs/mongoose`: 같은 런타임 모델 위에서 동작하는 다른 데이터 통합 패키지입니다.

## 예제 소스

- `packages/drizzle/src/after-commit.test.ts`: 커밋 후 hook 검증 대상. 공통 동작 matrix는 `tooling/governance/after-commit-contract.test.ts`, native commit fixture는 `packages/prisma/fixtures/after-commit/`이며 Prisma fixture가 모든 Drizzle driver를 검증한다는 뜻은 아닙니다. 실행 결과는 별도 검증 receipt가 필요합니다.

- `packages/drizzle/src/vertical-slice.test.ts`
- `packages/drizzle/src/module.test.ts`
- `packages/drizzle/src/public-api.test.ts`
## 호환되는 서비스 사본

`@Transaction()`은 complete versioned owner capability를 통해서만 호환 same-realm `DrizzleDatabase` 또는 facade를 받습니다. package 사본 사이의 transaction state를 병합하지 않고 native transaction lifecycle, rollback policy, after-commit hook drain/discard, cleanup, result identity를 보존합니다.

`DrizzleDatabase`는 호환 사본 class injection을 지원합니다. Named database registration은 격리된 상태를 유지합니다.
