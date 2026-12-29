# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

<a id="공개-api-개요"></a>

### 트랜잭션과 커밋 후 작업

| API | 입력과 완료 |
| --- | --- |
| `transaction(fn, nativeOptions?, boundary?): Promise<T>` | 기존 async `fn`과 Drizzle 옵션 뒤에 `boundary`를 추가합니다. commit 경로는 hook drain 뒤 원래 결과를 반환하며 opt-in rollback은 [반환·오류 규칙](../guides/rollback.ko.md)을 따릅니다. |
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

`AfterCommitCallback`은 `() => void | Promise<void>`, `TransactionBoundaryOptions<T = unknown>`는 `{ readonly requireAfterCommit?: boolean; readonly shouldRollback?: (value: T) => boolean }`입니다. `AfterCommitCapabilityError`는 요청한 native commit capability가 없거나 미지원 경계의 hook 등록을 거부합니다. `AfterCommitError extends AggregateError`는 `readonly committed = true`와 `results: readonly PromiseSettledResult<void>[]`를 제공하고 상속한 `errors`에 모든 실패를 담습니다. `boundary?: TransactionBoundaryOptions<T>`는 Fluo 전용이며 native 옵션에 합치지 않습니다. `TransactionRollbackCapabilityError`와 `TransactionRollbackOnlyError`의 실패 조건과 `result`는 [반환값으로 롤백 선택](../guides/rollback.ko.md#반환값으로-롤백-선택)을 참고하세요.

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
