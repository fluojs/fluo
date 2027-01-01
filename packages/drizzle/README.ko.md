# @fluojs/drizzle

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

트랜잭션 인지형 데이터베이스 래퍼와 선택적 dispose hook을 제공하는 fluo용 Drizzle ORM 통합 패키지입니다. Node.js는 전체 지원 범위이고 Bun 1.4는 비동기 트랜잭션 드라이버를 사용할 때 조건부로 지원합니다.

<a id="사용-시점"></a>

## 개요

- Node.js `^24.11.0 || ^26.0.0` 애플리케이션에서 Drizzle을 다른 fluo 모듈과 같은 DI·모듈·라이프사이클 모델 안에 넣고 싶을 때
- Bun 1.4 애플리케이션에서 `drizzle-orm/libsql`처럼 검증된 비동기 트랜잭션 드라이버로 예외 기반 트랜잭션을 사용할 때
- repository 코드가 root handle과 현재 트랜잭션 handle 사이를 `current()` 하나로 다루고 싶을 때
- 애플리케이션 종료 시 underlying driver 정리 로직도 함께 실행해야 할 때

## 설치

```bash
npm install @fluojs/drizzle drizzle-orm@^0.45.2
# 사용하는 Drizzle adapter에 맞는 driver도 함께 설치하세요. 예:
npm install pg
```

`@fluojs/drizzle`은 Drizzle ORM `>=0.45.2`를 요구합니다. 더 오래된 Drizzle ORM release를 사용 중이라면 peer를 업그레이드하고 lockfile을 갱신한 뒤, 업그레이드된 ORM을 대상으로 driver별 query 및 migration test를 실행하세요.

## 런타임 지원

루트 `@fluojs/drizzle` 패키지의 전체 Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 지원하는 Bun 경로에 Node 설치 제약을 부과하지 않도록 manifest는 `engines.node`를 생략합니다. Ambient transaction context에는 계속 `node:async_hooks`를 사용합니다. Node 20 및 Node 22 host를 Node.js `^24.11.0 || ^26.0.0`로 올리세요. Node 24.11.0 미만, Node 25, 사전 릴리스 및 Node 27 이상은 지원하지 않습니다. 이 metadata 변경은 Workers 지원을 추가하거나 아래의 driver 제한을 바꾸지 않습니다.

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

Deno, Cloudflare Workers와 그 밖의 검증되지 않은 비 Node host는 이 루트 wrapper 지원 범위 밖입니다. 이들 host 또는 wrapper와 맞지 않는 드라이버에서는 raw Drizzle handle을 `{ provide, useFactory }`나 `{ provide, useValue }` 같은 애플리케이션 소유 fluo provider 뒤에 등록하세요. Package chooser/surface 문서에서 raw-provider 패턴을 보여 줍니다.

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

## 핵심 API

`DrizzleModule.forRootAsync` · `Transaction` · `afterCommit` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

비동기 등록에는 `inject`와 `useFactory`를 사용합니다. NestJS의 `imports`, `useClass`, `useExisting`을 통해 의존성을 탐색하지 않습니다.

## 호환되는 서비스 사본

`@Transaction()`은 complete versioned owner capability를 통해서만 호환 same-realm `DrizzleDatabase` 또는 facade를 받습니다. package 사본 사이의 transaction state를 병합하지 않고 native transaction lifecycle, rollback policy, after-commit hook drain/discard, cleanup, result identity를 보존합니다.

`DrizzleDatabase`는 호환 사본 class injection을 지원합니다. Named database registration은 격리된 상태를 유지합니다.

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유합니다. 기존 Drizzle root
import는 원본을 직접 재노출합니다. SQL rollback과 pooled release 관찰,
native option과 client 추론은 Drizzle에 남으며 status 활동과 shutdown
settlement는 별도 수명을 유지합니다.
[선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="서비스-트랜잭션-경계-transaction"></a>[서비스 트랜잭션 경계 (@Transaction)](./docs/guides/transactions.ko.md)
- <a id="수동-트랜잭션과-current"></a>[수동 트랜잭션과 current()](./docs/guides/manual-transactions.ko.md)
- <a id="반환값으로-롤백-선택"></a>[반환값으로 롤백 선택](./docs/guides/rollback.ko.md)
- <a id="커밋-후-캐시-무효화"></a>[커밋 후 캐시 무효화](./docs/guides/after-commit.ko.md)
- <a id="요청-전체-컨트롤러-경계"></a>[요청 전체 컨트롤러 경계](./docs/guides/request-transactions.ko.md)
- <a id="이름-있는-클라이언트"></a><a id="수동-모듈-구성"></a>[이름 있는 클라이언트 · 수동 모듈 구성](./docs/guides/registration.ko.md)
- <a id="공개-api-개요"></a><a id="트랜잭션과-커밋-후-작업"></a><a id="루트-전용-호출-이관"></a><a id="drizzlemodule"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="종료와-상태-계약"></a>[종료와 상태 계약](./docs/concepts/shutdown.ko.md)
- [트랜잭션 수명 주기](./docs/transaction-lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 모듈 시작과 종료 순서를 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/prisma`, `@fluojs/mongoose`: 같은 런타임 모델 위에서 동작하는 다른 데이터 통합 패키지입니다.

<a id="예제-소스"></a>

## 예제

- `packages/drizzle/src/after-commit.test.ts`: 커밋 후 hook 검증 대상. 공통 동작 matrix는 `tooling/governance/after-commit-contract.test.ts`, native commit fixture는 `packages/prisma/fixtures/after-commit/`이며 Prisma fixture가 모든 Drizzle driver를 검증한다는 뜻은 아닙니다. 실행 결과는 별도 검증 receipt가 필요합니다.

- `packages/drizzle/src/vertical-slice.test.ts`
- `packages/drizzle/src/module.test.ts`
- `packages/drizzle/src/public-api.test.ts`
