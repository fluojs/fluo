# @fluojs/prisma

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

`@fluojs/prisma`는 `PrismaClient`를 fluo 모듈 시스템에 연결하고 자동 연결 관리와 ALS 기반 트랜잭션을 제공합니다. Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 `engines.node` 제약을 두지 않지만, 다른 런타임으로 지원을 확대하거나 Prisma 클라이언트와 드라이버의 요구 사항을 변경하지는 않습니다.

<a id="사용-시점"></a>

## 개요

- Node.js `^24.11.0 || ^26.0.0`에서 Prisma를 ORM으로 사용하면서 fluo의 의존성 주입 및 라이프사이클 훅과 통합하고 싶을 때.
- 여러 서비스와 리포지토리 사이에서 `tx` 객체를 일일이 전달하지 않고도 트랜잭션 컨텍스트를 안정적으로 공유하고 싶을 때.
- 애플리케이션 시작 시 자동 `$connect`, 종료 시 자동 `$disconnect`가 필요할 때.

## 설치

```bash
pnpm add @fluojs/prisma
# @prisma/client도 함께 설치되어 있어야 합니다.
pnpm add @prisma/client
```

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

## 핵심 API

`PrismaModule.forRoot` · `PrismaModule.forRootAsync` · `Transaction` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

클라이언트를 먼저 생성하세요. 비동기 등록에서는 팩토리 반환값 대신 등록 옵션에 `name` 또는 `global`을 지정하세요.

## 호환되는 서비스 사본

`@Transaction()`은 non-enumerable owner/version capability와 complete transaction surface를 검증한 경우에만 다른 same-realm 사본의 호환 Prisma service 또는 module facade를 인식합니다. explicit accessor, 제한된 unambiguous implicit discovery, rollback confirmation, after-commit hook, cleanup, result identity는 해당 wrapper의 소유로 유지됩니다.

`PrismaService`는 호환 사본 class injection을 지원합니다. Named client와 transaction은 격리된 상태를 유지합니다.

공유 boundary 타입, rollback observation 계약과 공통 오류 constructor는
[`@fluojs/persistence`](../persistence/README.ko.md)가 소유합니다. 기존 Prisma root
import는 원본을 직접 재노출하며 SQL rollback 관찰, native option,
client 추론, retry와 cleanup은 Prisma에 남습니다.
[선택적 import 마이그레이션](../../docs/getting-started/migrate-persistence-contracts.ko.md)을 참고하세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="공통-패턴"></a><a id="서비스-트랜잭션-경계-transaction"></a>[서비스 트랜잭션 경계 (@Transaction)](./docs/guides/transactions.ko.md)
- <a id="요청-트랜잭션-경계"></a>[요청 트랜잭션 경계](./docs/guides/request-transactions.ko.md)
- <a id="여러-클라이언트를-위한-이름-있는-등록"></a>[여러 클라이언트를 위한 이름 있는 등록](./docs/guides/named-clients.ko.md)
- <a id="수동-트랜잭션과-current"></a>[수동 트랜잭션과 current()](./docs/guides/manual-transactions.ko.md)
- <a id="반환값으로-롤백-선택"></a>[반환값으로 롤백 선택](./docs/guides/rollback.ko.md)
- <a id="커밋-후-캐시-무효화"></a>[커밋 후 캐시 무효화](./docs/guides/after-commit.ko.md)
- <a id="비동기-설정과-격리"></a><a id="수동-모듈-조합"></a>[비동기 설정과 격리](./docs/guides/registration.ko.md)
- <a id="공개-api-개요"></a><a id="prismamodule"></a><a id="prismaservicetclient"></a><a id="transaction"></a><a id="커밋-후-작업-export"></a><a id="요청-트랜잭션"></a><a id="prisma_client-token"></a><a id="prisma_options-token"></a><a id="플랫폼-status"></a><a id="이름-있는-prisma-토큰-헬퍼"></a><a id="관련-export-타입"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="종료와-status-계약"></a>[종료와 status 계약](./docs/concepts/shutdown.ko.md)
- [트랜잭션 수명 주기](./docs/transaction-lifecycle.ko.md)

## 관련 패키지

- `@fluojs/runtime`: 애플리케이션 라이프사이클 훅을 관리합니다.
- `@fluojs/http`: 명시적 `requestTransaction(...)` 경계와 함께 사용할 수 있는 요청 라이프사이클 primitive를 제공합니다.
- `@fluojs/terminus`: Prisma를 위한 헬스 인디케이터를 제공합니다.

<a id="예제-소스"></a>

## 예제

- `packages/prisma/src/after-commit.test.ts`: 커밋 후 hook 계약 검증 대상. native 경계는 `packages/prisma/fixtures/after-commit/`, 공통 동작은 `tooling/governance/after-commit-contract.test.ts`에서 확인하며 실행 결과는 별도 검증 receipt가 필요합니다.

- `packages/prisma/src/vertical-slice.test.ts`: 표준 DTO → 서비스 → 리포지토리 → Prisma 흐름 예제.
- `packages/prisma/src/module.test.ts`: 모듈 라이프사이클, 이름 있는 클라이언트, async factory, strict transaction 동작, status snapshot 테스트.
