# @fluojs/prisma

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 애플리케이션을 위한 Node.js `>=24.0.0 <27` Prisma lifecycle 및 ALS 기반 transaction context입니다. `PrismaClient`를 모듈 시스템에 연결하고 자동 연결 관리와 요청 범위 트랜잭션을 제공합니다.

## 목차

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유합니다. 기존 Prisma root
import는 원본을 직접 재노출하며 SQL rollback 관찰, native option,
client 추론, retry와 cleanup은 Prisma에 남습니다.
[선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [공통 패턴](#공통-패턴)
  - [서비스 트랜잭션 경계 (@Transaction)](#서비스-트랜잭션-경계-transaction)
  - [요청 트랜잭션 경계](#요청-트랜잭션-경계)
  - [여러 클라이언트를 위한 이름 있는 등록](#여러-클라이언트를-위한-이름-있는-등록)
  - [수동 트랜잭션과 current()](#수동-트랜잭션과-current)
  - [커밋 후 캐시 무효화](#커밋-후-캐시-무효화)
  - [종료와 status 계약](#종료와-status-계약)
  - [비동기 설정과 격리](#비동기-설정과-격리)
  - [수동 모듈 조합](#수동-모듈-조합)
- [공개 API 개요](#공개-api-개요)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
pnpm add @fluojs/prisma
# @prisma/client도 함께 설치되어 있어야 합니다.
pnpm add @prisma/client
```

## 사용 시점

- Node.js `>=24.0.0 <27`에서 Prisma를 ORM으로 사용하면서 fluo의 의존성 주입 및 라이프사이클 훅과 통합하고 싶을 때.
- 여러 서비스와 리포지토리 사이에서 `tx` 객체를 일일이 전달하지 않고도 트랜잭션 컨텍스트를 안정적으로 공유하고 싶을 때.
- 애플리케이션 시작 시 자동 `$connect`, 종료 시 자동 `$disconnect`가 필요할 때.

## 빠른 시작

기존 앱에 넣는 module 등록 fragment입니다. 애플리케이션의 Prisma schema와 datasource를 구성하고 해당 schema로 client를 생성한 뒤 사용하세요. 실제 DB 연결과 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator·시작 설정이 필요합니다.

루트 모듈에 `PrismaClient` 인스턴스를 전달하여 `PrismaModule`을 등록합니다.

```typescript
import { Module } from '@fluojs/core';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

@Module({
  imports: [
    PrismaModule.forRoot({ client: prisma }),
  ],
})
class AppModule {}
```

## 공통 패턴

### 서비스 트랜잭션 경계 (@Transaction)

일반 서비스 트랜잭션 경계에는 명시적인 target accessor를 사용하세요. Prisma의 canonical 형식은 `@Transaction((self) => self.prisma, nativeOptions?, boundary?)`입니다. 첫 인자는 등록된 wrapper를 선택하고, 둘째 인자만 Prisma-native transaction 옵션으로 전달하며, 마지막 인자는 Fluo boundary policy입니다. 이 형식은 여러 persistence handle을 가진 서비스가 잘못된 client를 선택하지 않게 합니다. `@Transaction()`은 단일 target 호환 경로로만 유지되므로 다른 client나 ORM을 추가하기 전에 accessor로 마이그레이션하세요.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaService, Transaction } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';
import { UserRepository } from './user.repository';

@Inject(PrismaService, UserRepository)
export class UserService {
  constructor(
    private readonly prisma: PrismaService<PrismaClient>,
    private readonly repo: UserRepository,
  ) {}

  @Transaction((self) => self.prisma)
  async onboardUser(dto: CreateUserDto) {
    const user = await this.repo.create(dto);
    await this.repo.initProfile(user.id);
    return user;
  }
}
```

`@Transaction((self) => self.prisma)` 메서드 호출은 재진입(reentrant)이 가능합니다. 데코레이터가 적용된 메서드가 다른 데코레이터 적용 메서드를 호출하더라도 하나의 동일한 Prisma 트랜잭션 안에서 실행됩니다.

### 요청 트랜잭션 경계

비즈니스 작업에는 서비스 계층 `@Transaction()`을 사용하세요. 전체 요청에 하나의 트랜잭션이 정말 필요하면 애플리케이션 코드가 명시적인 `PrismaService.requestTransaction(...)` 경계를 소유하고 request `AbortSignal`을 전달합니다. 제거된 `PrismaTransactionInterceptor`에는 대체 export가 없으므로 기존 `@UseInterceptors(PrismaTransactionInterceptor)` 사용을 이 애플리케이션 소유 경계로 마이그레이션하세요.

facade와 interceptor 마이그레이션 세부 사항은 [Prisma 등록 마이그레이션](../../docs/getting-started/migrate-prisma-registration.ko.md)을 참고하세요.

요청 전체 원자성이 정말 필요한 경우에는 application code에서 boundary와 cancellation input을 명시적으로 드러내세요.
이 controller fragment는 애플리케이션의 `./orders.service`가 `checkout(input: { readonly orderId: string })` 비동기 메서드를 제공한다고 가정합니다. `@RequestDto(CheckoutInput)`과 `@FromBody('orderId')`가 요청 본문을 첫 번째 인자에 바인딩합니다.

```typescript
import { Inject } from '@fluojs/core';
import { Controller, FromBody, Post, RequestDto, type RequestContext } from '@fluojs/http';
import { PrismaService } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';
import { OrdersService } from './orders.service';

class CheckoutInput {
  @FromBody('orderId')
  orderId = '';
}

@Inject(PrismaService, OrdersService)
@Controller('/orders')
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService<PrismaClient>,
    private readonly orders: OrdersService,
  ) {}

  @Post('/checkout')
  @RequestDto(CheckoutInput)
  checkout(input: CheckoutInput, context: RequestContext) {
    const { request } = context;
    return this.prisma.requestTransaction(
      () => this.orders.checkout(input),
      request.signal,
    );
  }
}
```

이는 서비스 `@Transaction()`을 대체하는 방식이 아니라 요청 경계 패턴입니다. 요청 전체 트랜잭션은 HTTP 작업 전체에서 데이터베이스 lock을 유지할 수 있으므로 boundary를 짧고 명시적으로 유지하세요. 기존 전역 route interceptor에는 같은 `requestTransaction(() => next.handle(), context.requestContext.request.signal)` 호출을 애플리케이션 소유 interceptor provider에 두세요.

### 여러 클라이언트를 위한 이름 있는 등록

한 애플리케이션에는 이름 없는 기본 등록을 최대 하나만 두세요. 여러 feature에서 같은 클라이언트를 사용한다면 `forRoot(...)`나 `forRootAsync(...)`를 반복 호출하지 말고, 한 번 반환받은 등록 모듈을 공유하세요. 추가 클라이언트에는 앞뒤 공백을 제거한 뒤에도 고유한 최상위 `name`을 부여하고, 같은 이름으로 `getPrismaServiceToken(name)`, `getPrismaClientToken(name)`, `getPrismaOptionsToken(name)`을 호출해 필요한 토큰을 주입하세요. `forRootAsync(...)`의 `name`은 factory 반환값이 아니라 등록 옵션에 둡니다. 이름은 대소문자를 구분하며, 이름이 `'default'`인 등록은 이름 없는 기본 등록과 별개입니다.

하나의 앱에서 도달 가능한 별개 등록의 식별자가 같으면 `FluoFactory.create(...)`와 `FluoFactory.createApplicationContext(...)` 모두 Prisma의 `useFactory`, `$connect()` 또는 `$disconnect()`를 호출하기 전에 실패합니다. 앱 코드가 이미 생성한 정적 클라이언트 객체의 생성까지 취소하지는 않습니다. 독립적으로 부팅한 앱들은 같은 이름이나 같은 async 등록 모듈을 재사용할 수 있습니다. 범용 `duplicateProviderPolicy`의 의미는 바뀌지 않으며, `warn`이나 `ignore`도 Prisma 등록 충돌을 허용하지 않습니다. 업그레이드 전 [Prisma 등록 마이그레이션](../../docs/getting-started/migrate-prisma-registration.ko.md#중복-등록-정리)을 참고하세요.

이름 있는 클라이언트를 사용할 때는 `@Transaction()`에 해당 서비스로 접근할 수 있는 accessor를 전달하세요. 기본 `@Transaction()` 해석은 Prisma service/facade 형태의 속성만 선택합니다. 다른 persistence 통합의 transaction-like 객체는 무시되므로 모호한 host에서는 명시적 accessor를 사용해야 합니다.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaModule, PrismaService, getPrismaServiceToken, Transaction, type PrismaServiceFacade } from '@fluojs/prisma';

const usersPrismaModule = PrismaModule.forRoot({ name: 'users', client: usersPrisma });
const analyticsPrismaModule = PrismaModule.forRoot({ name: 'analytics', client: analyticsPrisma });

@Inject(getPrismaServiceToken('users'), getPrismaServiceToken('analytics'))
export class MultiDatabaseService {
  constructor(
    private readonly users: PrismaServiceFacade<typeof usersPrisma>,
    private readonly analytics: PrismaServiceFacade<typeof analyticsPrisma>,
  ) {}

  @Transaction((self) => self.users)
  async updateAndLog(userId: string, data: any) {
    const user = await this.users.user.update({ where: { id: userId }, data });
    // 이 호출은 'analytics'가 별도로 트랜잭션을 열지 않는 한 'users' 트랜잭션 밖에 있습니다.
    await this.analytics.report.create({ data: { event: 'update', userId } });
    return user;
  }
}
```

명시적 accessor가 `null` 또는 `undefined`를 반환하면 데코레이터가 적용된 메서드는 어떤 트랜잭션 러너나 메서드 본문도 시작하기 전에 거부됩니다. 이 데코레이터는 자동 탐색으로 폴백하지 않으며, 비어 있는 accessor 반환값을 다른 등록된 Prisma 서비스로 대체하지 않습니다.

### 수동 트랜잭션과 current()

`PrismaService`는 트랜잭션 범위 내에 있으면 자동으로 트랜잭션용 클라이언트를, 그렇지 않으면 루트 클라이언트를 반환하는 `current()` 메서드를 제공합니다. 외부 라이브러리에 클라이언트를 전달하거나 복잡한 수동 트랜잭션 처리가 필요한 경우 escape hatch로 사용하세요.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaService } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

@Inject(PrismaService)
export class AdvancedRepository {
  constructor(private readonly prisma: PrismaService<PrismaClient>) {}

  async customOperation() {
    const tx = this.prisma.current();
    // fluo가 자동으로 감싸지 않는 작업을 수행하거나, 
    // PrismaClient를 직접 기대하는 외부 유틸리티에 전달할 때 tx를 사용하세요.
    return tx.user.findMany();
  }
}
```

수동 대화형 트랜잭션 블록에는 `prisma.transaction()`을 사용하세요:

```typescript
await this.prisma.transaction(async () => {
  const tx = this.prisma.current();
  const user = await tx.user.create({ data });
  await tx.profile.create({ data: { userId: user.id } });
});
```

이미 활성 트랜잭션 컨텍스트가 있는 상태에서 `transaction()`을 호출하면 `PrismaService`는 중첩 Prisma 트랜잭션을 새로 열지 않고 활성 트랜잭션 클라이언트를 재사용합니다. 중첩 호출에는 isolation level 같은 native 트랜잭션 옵션을 전달하면 안 됩니다. 활성 컨텍스트에서 native 옵션을 제공하면 ambient transaction을 재사용하는 동안 호출자의 의도를 조용히 버리지 않도록 예외로 거부합니다. 별도 `boundary`의 `requireAfterCommit`은 native 옵션이 아니라 현재 경계의 capability 요구입니다.

### 반환값으로 롤백 선택

먼저 native rollback 확인 capability를 등록하세요. 아래 완전한 등록 helper가 반환하는 module을 애플리케이션 imports에 넣습니다. `forRootAsync`의 factory 결과도 `rollbackObserver`를 받으며, 직접 생성하는 wrapper/facade의 기존 런타임 옵션에도 같은 필드를 전달할 수 있습니다. 이 옵션은 driver native 옵션이 아닙니다.

```ts
import { createPrismaRollbackObserver, PrismaModule } from '@fluojs/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

export function resultTransactions(databaseUrl: string) {
  const observed = createPrismaRollbackObserver(new PrismaPg({ connectionString: databaseUrl }));
  return PrismaModule.forRoot({
    client: new PrismaClient({ adapter: observed.adapter }),
    rollbackObserver: observed.rollbackObserver,
  });
}
```

이 구성에서만 아래 `shouldRollback` 예제를 사용합니다. Observer가 없는 기존 wrapper는 평범한 transaction에는 계속 사용할 수 있지만 Result opt-in은 callback 전에 거부됩니다.


`shouldRollback`은 callback이 정상 반환한 값을 동기적으로 판정하는 opt-in입니다. 아래는 등록된 `PrismaService<PrismaClient>`를 받는 완전한 소비자 helper입니다. `persist`는 같은 wrapper의 `current()` 또는 facade로 DB 작업을 수행하는 애플리케이션 callback이며, `Result`도 애플리케이션 타입입니다. Fluo가 이 형태를 인식하거나 전역 `Result`를 제공하지 않습니다.

```ts
import type { PrismaClient } from '@prisma/client';
import type { PrismaService, TransactionBoundaryOptions } from '@fluojs/prisma';

type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function persistWithResult<T>(
  prisma: PrismaService<PrismaClient>,
  persist: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const boundary: TransactionBoundaryOptions<Result<T>> = {
    shouldRollback: (value) => !value.ok,
  };
  return prisma.transaction(persist, undefined, boundary);
}
```

Request 경계는 `requestTransaction(fn, signal?, nativeOptions?, boundary?)`입니다. Canonical decorator 형식은 `@Transaction(accessor, nativeOptions?, boundary?)`이며, 예를 들어 `@Transaction((self) => self.prisma, undefined, { shouldRollback: (value: Result<string>) => !value.ok })`로 선언합니다. Accessor가 wrapper를 선택하고 native 옵션은 둘째, Fluo policy는 마지막입니다. Options-only와 무인자 decorator 호출은 기존 단일 target용 legacy 호환 형식이므로 다른 client나 ORM을 추가하기 전에 마이그레이션하세요.

루트에서 `{ ok: false, error: 'CONFLICT' }`를 반환하면 native rollback과 필요한 cleanup이 성공한 뒤 **동일한 객체**를 받습니다. 옵션 생략 시 값 자체는 rollback을 유발하지 않습니다. 중첩 predicate가 실패를 표시하면 중첩 호출은 원래 값을 반환하지만 공유 owner는 sticky rollback-only가 됩니다. 루트 predicate도 루트 결과를 거부하면 그 루트 값을 반환하고, 그렇지 않으면 rollback 뒤 `TransactionRollbackOnlyError`가 첫 중첩 실패값을 `readonly result: unknown`으로 담아 던져집니다.

`TransactionRollbackCapabilityError`는 fallback이나 rollback을 소유할 수 없는 legacy target에서 callback 실행 전에 발생합니다. 두 오류는 `@fluojs/prisma`의 root export이며 `instanceof`로 구분합니다. native commit·rollback·cleanup 오류는 domain 결과로 바꾸지 않고 전파됩니다. 이미 commit한 뒤의 `AfterCommitError`와 혼동하지 마세요.

rollback은 모든 hook을 폐기합니다. 단순히 잡힌 중첩 예외는 rollback-only를 만들지 않으므로 최종 commit 시 기존 write와 hook을 유지합니다. native callback retry마다 owner를 새로 만들며, 외부 raw transaction과 Redis `MULTI/EXEC`는 지원하지 않습니다. savepoint나 durability 보장을 추가하지 않습니다. 전체 중첩·재시도·실패 규칙은 [공유 owner 계약](../../docs/architecture/transactions.ko.md#반환값-기반-롤백)을 따릅니다.

Result rollback에는 native 증거에 기반한 `rollbackObserver` 등록도 필요합니다. Sentinel이나 local session 상태는 rollback 성공 증거가 아닙니다. Capability가 없으면 callback 전에 거부하고, 확인이 누락되거나 실패하면 native 오류 또는 `TransactionRollbackUnconfirmedError`를 던지며 정상 Result로 바꾸지 않습니다. 구체적인 등록 helper와 지원 범위는 위 공유 계약을 따릅니다.

### 커밋 후 캐시 무효화

`PrismaService.afterCommit(...)`은 같은 wrapper가 소유하는 열린 native transaction에 작업을 등록합니다. 이 예제는 기존 Prisma `User` 모델(`id`, `name`), 등록된 `PrismaService<PrismaClient>`와 `CacheModule`의 `CacheService`를 사용하는 애플리케이션 함수입니다.

```ts
import type { PrismaClient } from '@prisma/client';
import type { CacheService } from '@fluojs/cache-manager';
import { PrismaService } from '@fluojs/prisma';

async function renameUser(
  prisma: PrismaService<PrismaClient>,
  cache: CacheService,
  id: string,
  name: string,
) {
  return prisma.transaction(async () => {
    const user = await prisma.current().user.update({ where: { id }, data: { name } });
    prisma.afterCommit(async () => {
      await cache.del(`user:${id}`);
    });
    return user;
  }, undefined, { requireAfterCommit: true });
}
```

`requireAfterCommit: true`는 사용자 callback 전에 native commit 관찰 capability를 검사하고 없으면 `AfterCommitCapabilityError`로 거부합니다. 생략하거나 `false`로 두어도 기존 `strictTransactions` 기본값과 fail-open fallback은 바뀌지 않지만, native transaction 없는 fallback에서는 hook을 등록할 수 없습니다. 서비스 코드에서는 canonical explicit target을 유지하고 요구를 마지막에 둡니다. `@Transaction((self) => self.prisma, undefined, { requireAfterCommit: true })`입니다.

Hook은 outer native commit 성공과 scope 종료 뒤, 종료된 ALS 밖에서 FIFO 순서로 하나씩 await됩니다. rollback·실패한 commit·폐기된 callback attempt에서는 실행하지 않습니다. 중첩 경계는 같은 queue를 공유하므로 savepoint 없이 잡힌 중첩 예외는 최종 outer commit/rollback 결과를 따릅니다. hook 안의 root read는 이전 transaction handle을 사용하지 않으며 새 transaction은 새 queue를 소유합니다. scope 밖·닫힌 scope·drain 중 늦은 등록은 거부되고 shutdown은 hook drain 후 disconnect합니다.

하나의 hook이 실패해도 모두 실행한 뒤 `AfterCommitError`를 던집니다. DB는 이미 commit되었으므로 원래 write를 재시도하지 마세요. 다음은 위 함수를 호출하는 오류 처리 조각이며 `report`와 캐시 복구 정책은 애플리케이션이 소유합니다.

```ts
import { AfterCommitError } from '@fluojs/prisma';

try {
  await renameUser(prisma, cache, id, name);
} catch (error) {
  if (error instanceof AfterCommitError) {
    report({ committed: error.committed, results: error.results, errors: error.errors });
  }
  throw error;
}
```

`results`는 성공과 실패 전체를 등록 순서로, `errors`는 모든 실패 이유를 담습니다. DB transaction의 native retry/rollback으로 hook 실패를 처리하지 않습니다. 외부 raw-client transaction·다른 wrapper·다른 connection의 commit은 관찰하지 않습니다. Redis 자체는 지원 대상이 아니며 DB hook의 Redis 호출도 DB+Redis 원자성을 만들지 않습니다. in-process 성공 owner invocation만 다루며 crash/network exactly-once나 durable outbox를 보장하지 않습니다. 전체 순서와 한계는 [트랜잭션 문맥 계약](../../docs/architecture/transactions.ko.md#커밋-후-작업)을 따르세요.

### 종료와 status 계약

같은 `PrismaService`를 동시에 초기화하면 진행 중인 `$connect()`의 성공 또는 실패를 함께 받습니다. 초기화에 성공한 뒤에는 다시 연결하지 않으며, shutdown이 시작된 뒤에는 종료가 완료되지 않았거나 실패했더라도 새 `$connect()`를 시작하지 않습니다.

`PrismaService.requestTransaction(...)`은 정상 serving 전과 중에는 사용할 수 있지만, 애플리케이션 shutdown이 시작된 뒤에는 새 요청 범위 트랜잭션을 거부합니다. 새 outer 수동 `transaction(...)` 및 서비스 `@Transaction()` boundary도 shutdown 시작 후에는 거부됩니다. 이미 열린 boundary는 `$disconnect()` 전에 drain되므로 shutdown이 활성 Prisma transaction과 경합하지 않습니다. Shutdown은 진행 중인 `$connect()`가 settle될 때까지 기다린 뒤 `$disconnect()`를 실행하며, shutdown 시작 뒤 늦게 완료된 connect는 ready 상태를 복원하거나 새 transaction work를 허용할 수 없습니다. 종료 중에는 열린 요청 트랜잭션을 abort하고, 가장 바깥 transaction boundary가 settle될 때까지 추적한 다음 `$disconnect()` 실행 전에 drain합니다. 기존 수동 `transaction(...)` boundary 안에서 열린 중첩 `requestTransaction(...)` 호출도 동일합니다. 해당 호출은 ambient Prisma transaction client를 재사용하고, 바깥 boundary가 끝날 때까지 `details.activeRequestTransactions`에 표시되며, 두 번째 Prisma transaction을 열지 않습니다. 등록된 클라이언트에 native `$transaction` runner가 없는 경우(`strictTransactions: false` fallback), 취소는 abort 경합을 통해 호출자에게 즉시 오류를 반환하지만 요청은 실제 callback이 settle될 때까지 추적됩니다. abort 이후에도 실행 중인 fallback callback은 `details.activeRequestTransactions`를 0보다 크게 유지하며, 완료 또는 reject되기 전까지 `$disconnect()`를 지연시킵니다. 이 fallback drain은 실제 callback만 기다리며, rollback 원자성이나 강제 callback 중단, timeout, 추가 호스트 런타임 지원을 추가하지 않으므로 callback이 스스로 정지 시점을 결정해야 합니다.

`createPrismaPlatformStatusSnapshot(...)`와 `PrismaService.createPlatformStatusSnapshot()`은 같은 라이프사이클 계약을 진단 surface에 노출합니다.

- `readiness.status`는 `onModuleInit()`이 클라이언트를 연결하기 전, Prisma가 종료 중이거나 stopped 상태일 때, `strictTransactions`가 켜져 있는데 `$transaction(...)`을 지원하지 않을 때, 그리고 클라이언트가 interactive transaction을 지원하지만 호스트 런타임이 `AsyncLocalStorage`를 제공하지 않을 때 `not-ready`입니다. ALS 미지원 상태의 readiness reason은 `Prisma transaction context requires AsyncLocalStorage support from the host runtime.`이며 `details.transactionContext`가 `unavailable`로 보고됩니다. 이 상태는 Prisma 클라이언트 자체는 연결되어 있고 기능적으로 정상일 수 있으므로 일반 database readiness 실패와 구분됩니다.
- `health.status`는 종료 중 열린 요청, 수동 또는 서비스 트랜잭션 경계를 drain하는 동안 `degraded`, disconnect 이후 `unhealthy`입니다.
- `details.activeRequestTransactions`, `details.activeTransactionBoundaries`, `details.lifecycleState`, `details.strictTransactions`, `details.supportsTransaction`, `details.transactionAbortSignalSupport`는 현재 트랜잭션과 트랜잭션 capability 상태를 설명합니다.
- `details.activeTransactionBoundaries`는 shutdown이 `$disconnect()` 전에 drain하는 현재 열린 바깥 `transaction(...)` 및 service `@Transaction()` boundary 수를 나타냅니다. 요청 전용 `requestTransaction(...)` activity는 포함하지 않으며, 해당 activity는 `details.activeRequestTransactions`에서 별도로 확인할 수 있습니다.
- `details.transactionContext: 'als'`는 요청 및 서비스 트랜잭션 경계가 사용하는 async-local transaction context를 식별합니다. `details.transactionContext: 'unavailable'`은 호스트 런타임이 사용 가능한 `AsyncLocalStorage`를 노출하지 않았음을 나타냅니다. 클라이언트가 interactive `$transaction`을 지원하면 `transaction()`과 `requestTransaction()`은 Prisma 트랜잭션을 열기 전에 예외를 던집니다. native runner가 없고 `strictTransactions`가 `false`(기본값)이며 `shouldRollback`과 `requireAfterCommit`을 요구하지 않으면, ALS가 없어도 두 API는 트랜잭션을 열지 않고 callback을 직접 실행합니다. 초기화 후 readiness는 `ready`이며 `details.transactionContext`는 `unavailable`로 유지됩니다.
- `ownership.externallyManaged: false`와 `ownership.ownsResources: true`는 패키지가 fluo 애플리케이션 라이프사이클 안에서 등록된 클라이언트의 `$connect()` / `$disconnect()` lifecycle hook을 소유한다는 의미입니다.

`details.transactionContext`가 `unavailable`이면 패키지는 동기 stack 기반 컨텍스트로 fallback하지 않습니다. async boundary 사이에서 `current()`를 잃기 때문입니다. fallback boundary는 애플리케이션이 소유합니다. interactive transaction을 지원하는 클라이언트를 사용하면서 트랜잭션 컨텍스트 없이도 데이터베이스 접근이 필요한 호출자는 (예: `PRISMA_CLIENT` 토큰을 통해) 원시 `PrismaClient`를 직접 호출하고 자체 일관성 semantics를 관리하거나, `AsyncLocalStorage`를 제공하는 호스트 런타임(Node.js `>=24.0.0 <27`가 문서화된 경로)에서 실행해야 합니다. 위의 비엄격·runner 없는 직접 실행 경로도 트랜잭션이나 원자성을 보장하지 않으며, 일관성 semantics는 애플리케이션이 소유합니다. ALS가 없고 클라이언트가 interactive transaction을 지원할 때는 `not-ready`를 운영적으로 실행 가능한 신호로 취급하세요. health check에 노출하고, 호스트가 ALS를 제공하거나 애플리케이션이 비트랜잭션 접근 경로로 전환할 때까지 트랜잭션 의존 handler로 트래픽을 라우팅하지 마세요.

### 비동기 설정과 격리

주입된 설정이나 다른 비동기 소스에서 Prisma 클라이언트를 만들어야 할 때는 `PrismaModule.forRootAsync(...)`를 사용하세요. 비동기 factory는 애플리케이션 컨테이너마다 한 번 resolve되며, 테스트나 여러 앱을 띄우는 프로세스에서 같은 모듈 정의를 재사용하더라도 별도 bootstrap 사이에서 공유되지 않습니다.

```typescript
import { PrismaClient } from '@prisma/client';
import { PrismaModule } from '@fluojs/prisma';

PrismaModule.forRootAsync({
  inject: [DatabaseConfig],
  useFactory: (config: DatabaseConfig) => ({
    client: new PrismaClient({ datasources: { db: { url: config.url } } }),
    strictTransactions: true,
  }),
});
```

하나의 컴파일된 애플리케이션 안에서는 하위 provider가 동일하게 resolve된 `PrismaService`, ALS 트랜잭션 컨텍스트, 라이프사이클 관리 대상 클라이언트를 공유합니다. 서로 다른 애플리케이션 컨테이너는 독립된 factory 결과를 받으므로 `$connect` / `$disconnect` 소유권과 요청 트랜잭션 상태가 격리됩니다.

native 트랜잭션 경계에는 호스트가 제공하는 `AsyncLocalStorage` 지원이 필요합니다. 패키지 manifest는 `engines.node >=24.0.0 <27`을 선언하며, root wrapper는 문서화된 Node.js `>=24.0.0 <27` Prisma 통합 경로입니다. `@fluojs/prisma`는 런타임이 노출하는 `globalThis.AsyncLocalStorage` 또는 Node.js의 `process.getBuiltinModule('node:async_hooks')` 호스트 경계를 통해 ALS를 resolve합니다. 두 경로 모두 사용할 수 없거나 host builtin lookup이 실패하면 `createPlatformStatusSnapshot().details.transactionContext`에 `unavailable`로 보고됩니다. interactive transaction을 지원하는 클라이언트에서는 동기 stack fallback으로 async boundary 사이의 `current()`를 잃는 대신, Prisma 트랜잭션을 열기 전에 `transaction()`과 `requestTransaction()`이 예외를 던집니다. native runner가 없으면 `shouldRollback`과 `requireAfterCommit`을 요구하지 않는 비엄격 직접 실행 경로는 계속 사용할 수 있으며, 초기화 후 컨텍스트가 `unavailable`이어도 readiness는 `ready`입니다.

### 수동 모듈 조합

`PrismaModule.forRoot(...)` / `forRootAsync(...)`를 사용해 Prisma를 등록합니다. 커스텀 `defineModule(...)` 등록 안에서 Prisma 지원을 조합해야 할 때도 동일한 모듈 entrypoint를 import해서 사용하세요.

```typescript
import { defineModule } from '@fluojs/runtime';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

class ManualPrismaModule {}

defineModule(ManualPrismaModule, {
  imports: [PrismaModule.forRoot({ client: prisma })],
});
```

## 공개 API 개요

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

`boundary?: TransactionBoundaryOptions<T>`는 기존 인자 **뒤**의 Fluo 전용 옵션이며 Prisma에 전달하는 native 옵션과 섞지 않습니다. `fn`은 기존 async callback입니다. commit 경로는 등록 hook drain 뒤 원래 `T`를 반환하고, opt-in rollback 경로는 [반환값으로 롤백 선택](#반환값으로-롤백-선택)의 반환·오류 규칙을 따릅니다.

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
- `createPrismaRollbackObserver(...)`: 위의 public native observation helper입니다.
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

## 관련 패키지

- `@fluojs/runtime`: 애플리케이션 라이프사이클 훅을 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/terminus`: Prisma를 위한 헬스 인디케이터를 제공합니다.

## 예제 소스

- `packages/prisma/src/after-commit.test.ts`: 커밋 후 hook 계약 검증 대상. native 경계는 `packages/prisma/fixtures/after-commit/`, 공통 동작은 `tooling/governance/after-commit-contract.test.ts`에서 확인하며 실행 결과는 별도 검증 receipt가 필요합니다.

- `packages/prisma/src/vertical-slice.test.ts`: 표준 DTO → 서비스 → 리포지토리 → Prisma 흐름 예제.
- `packages/prisma/src/module.test.ts`: 모듈 라이프사이클, 이름 있는 클라이언트, async factory, strict transaction 동작, status snapshot 테스트.
## 호환되는 서비스 사본

`@Transaction()`은 non-enumerable owner/version capability와 complete transaction surface를 검증한 경우에만 다른 same-realm 사본의 호환 Prisma service 또는 module facade를 인식합니다. explicit accessor, 제한된 unambiguous implicit discovery, rollback confirmation, after-commit hook, cleanup, result identity는 해당 wrapper의 소유로 유지됩니다.

`PrismaService`는 호환 사본 class injection을 지원합니다. Named client와 transaction은 격리된 상태를 유지합니다.
