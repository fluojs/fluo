<!-- packages: @fluojs/prisma -->
<!-- project-state: FluoBlog v1.9 -->

# Chapter 12. Database Integration with Prisma

<!-- fluo:docs-navigation:start -->
> **이전 판 안내 — 기초 개념·애플리케이션 레퍼런스.** 현재 학습은 [제품·패턴 중심 3권 시리즈](../README.ko.md)에서 시작하세요. 이 장은 이전 판의 참고자료입니다. 기존 프로젝트 이야기, 버전·`project-state` 표시, 이전·다음 장 안내는 검증된 누적 실행 스냅샷이나 필수 학습 순서를 뜻하지 않습니다. 현재 API·환경 조건은 [패키지 레퍼런스](../../docs/reference/package-surface.ko.md)와 [toolchain 계약](../../docs/reference/toolchain-contract-matrix.ko.md)에서 확인하세요.
>
> [이 권의 주제별 목차](./toc.ko.md) · [Book 허브](../README.ko.md)

<!-- fluo:docs-navigation:end -->
이 장은 FluoBlog를 메모리 기반 예제에서 실제 데이터베이스를 사용하는 애플리케이션으로 확장하는 방법을 설명합니다. Chapter 11에서 설정 관리를 정리했다면, 이제 그 설정을 바탕으로 Prisma와 데이터 저장소를 연결합니다.

## Learning Objectives
- Fluo 애플리케이션에서 ORM으로서의 Prisma의 역할을 이해합니다.
- Fluo 생태계 내에서 `@fluojs/prisma`를 설치하고 구성합니다.
- Prisma의 DSL을 사용하여 데이터베이스 스키마를 정의합니다.
- 데이터베이스를 스키마와 동기화하기 위해 마이그레이션을 실행하는 방법을 배웁니다.
- `PrismaService`를 사용하여 기본적인 CRUD 작업을 수행합니다.
- 데이터를 보존하기 위해 Prisma를 FluoBlog 프로젝트에 통합합니다.

## Prerequisites
- Chapter 11 완료.
- FluoBlog 모듈 구조와 기본 서비스 분리를 이해합니다.
- 관계형 데이터베이스와 CRUD의 기초 개념을 알고 있습니다.
- 터미널에서 패키지 설치와 CLI 명령 실행에 익숙합니다.

## 12.1 Why Prisma and Fluo?
이전 장들에서 우리는 견고한 HTTP API를 구축했지만, 모든 데이터는 메모리에만 있었습니다. 그래서 서버를 재시작하면 데이터가 사라지고, FluoBlog는 아직 실제 서비스라기보다 데모에 가까운 상태에 머물게 됩니다.

바로 여기서 11장에서 정리한 설정 관리가 힘을 발휘합니다. 이제 연결 정보를 안정적으로 읽어 올 수 있으므로, 다음 단계로 넘어가 게시물, 사용자, 댓글을 실제 데이터베이스에 저장할 수 있습니다.

Prisma는 명시적이고 타입 안전한 개발이라는 Fluo의 철학과 잘 맞는 현대적인 객체 관계 매핑(ORM) 도구입니다. 복잡한 클래스 기반 데코레이터나 모호한 마법에 의존하는 기존 ORM과 달리, Prisma는 데이터베이스 구조와 TypeScript 타입의 단일 진실 공급원(Single Source of Truth) 역할을 하는 중앙 "스키마" 파일을 사용합니다.

### Key Benefits of Prisma
- **타입 안정성**: Prisma는 스키마에 맞춤화된 클라이언트를 생성하여 데이터베이스 쿼리에 대한 완전한 자동 완성 및 타입 체크를 제공합니다.
- **선언적 스키마**: 복잡한 JS/TS 클래스 대신 사람이 읽기 쉬운 형식으로 데이터 모델을 정의합니다.
- **자동화된 마이그레이션**: 시간이 지남에 따라 데이터베이스 스키마가 진화하는 복잡성을 Prisma가 처리하며, 변경 이력을 관리합니다.
- **Fluo 통합**: `@fluojs/prisma` 패키지가 연결 생명주기와 트랜잭션 컨텍스트를 대신 관리해 줍니다.

### Why standard-first matter for Databases
`@fluojs/prisma`를 사용하면 프레임워크의 나머지 부분과 동일한 "표준 우선" 원칙을 따르는 데이터베이스 계층을 선택하게 됩니다. 컬럼이나 테이블에 대한 독자적인 데코레이터가 없으며, 모든 것이 Prisma 스키마를 통해 처리됩니다. 이 방식은 데이터베이스 로직을 마이그레이션하고 팀 간에 공유하기 쉽게 만들며, 데코레이터가 많은 다른 ORM 대안보다 구조를 더 분명하게 유지합니다.

또한 이 분리는 TypeScript 코드를 비즈니스 로직에 집중하게 하고, 데이터베이스 통신이라는 무거운 작업은 검증된 네이티브 엔진이 처리하게 합니다.

### The Role of Database Modeling in Software Engineering
좋은 데이터베이스 모델링은 단순히 데이터를 저장하는 것을 넘어 공학적인 설계의 영역입니다. 잘 설계된 스키마는 애플리케이션의 비즈니스 규칙을 반영하며, 앱이 확장되더라도 데이터의 일관성을 보장합니다. Prisma의 선언적 스키마를 사용하면 이러한 규칙들을 사전에 깊이 고민하게 되며, 결과적으로 더 깔끔하고 안정적인 애플리케이션 아키텍처를 구축할 수 있습니다.

### Decoupling Data and Logic
Fluo와 Prisma 조합의 핵심 강점 중 하나는 데이터 정의와 애플리케이션 로직의 명확한 분리입니다. 데이터 모델은 언어 중립적인 `.prisma` 파일에 정의되고, 비즈니스 로직은 TypeScript 파일에 존재합니다. 이러한 분리를 통해 코드와 독립적으로 데이터 구조를 발전시킬 수 있으며, 이는 다른 ORM으로는 달성하기 어려운 수준의 유연성을 제공합니다.

### The Power of Introspection
Prisma의 강점 중 하나는 인트로스펙션입니다. 이미 운영 중인 데이터베이스가 있다면, Prisma는 해당 구조를 "읽어서" 자동으로 `schema.prisma` 파일이 생성될 수 있도록 해줍니다. 이는 이미 데이터베이스가 존재하는 기존 프로젝트에 `fluo`와 Prisma를 도입할 때 유용합니다. 수천 줄의 모델 코드를 수동으로 작성하는 대신, 테이블 매핑은 Prisma에 맡기고 기능 구현에 집중할 수 있습니다.

### Type-Safe Queries by Default
Prisma를 사용하면 작성하는 쿼리가 기본적으로 타입 안전합니다. 존재하지 않는 필드를 선택하려 하거나 숫자형 컬럼에 문자열을 전달하려고 하면, 코드를 실행하기 전에 TypeScript 컴파일러가 에러를 잡아냅니다. 이 안전성은 `fluo`가 추구하는 명시성과 잘 맞고, 기존 Node.js 애플리케이션에서 자주 보던 런타임 에러를 줄여 줍니다. 데이터베이스 계층을 추측이 아니라 타입으로 다루게 되는 셈입니다.

## 12.2 Setting up the Environment
목표가 분명해졌으니, 먼저 프로젝트 환경부터 준비하겠습니다. `@fluojs/prisma`는 transaction context가 host `AsyncLocalStorage`에 의존하므로 Node.js `>=24.0.0 <27`용 Prisma 통합 경로입니다. 필요한 패키지를 설치해야 합니다.

```bash
pnpm add @fluojs/prisma @prisma/client
pnpm add -D prisma
```

설치가 완료되면 프로젝트에서 Prisma를 초기화합니다. 이 단계는 단순히 파일을 생성하는 작업이 아니라, FluoBlog가 앞으로 데이터베이스 구조를 선언하고 추적할 기준점을 만드는 과정입니다.

```bash
npx prisma init
```

이 명령은 `schema.prisma` 파일이 포함된 `prisma/` 디렉토리를 생성하고, `.env` 파일에 `DATABASE_URL` 항목을 추가합니다. 이후의 스키마 정의와 마이그레이션은 모두 이 디렉토리를 중심으로 진행되므로, 프로젝트에서 데이터 계층의 출발점이 분명해집니다.

### Choosing Your Database Provider
Prisma는 PostgreSQL, MySQL, SQLite, SQL Server, CockroachDB, 그리고 MongoDB를 포함한 광범위한 데이터베이스를 지원합니다. FluoBlog의 경우, 로컬 개발을 위해 PostgreSQL이나 SQLite를 추천합니다. SQLite는 별도의 데이터베이스 서버를 설치할 필요 없이 로컬 파일에 데이터를 저장하므로 초기 실습에 편리합니다. 하지만 프로덕션 환경의 애플리케이션을 위해서는 PostgreSQL과 같은 관계형 데이터베이스가 표준입니다.

## 12.3 Defining the FluoBlog Schema
Prisma 초기화가 끝났다면, 이제 실제로 저장할 데이터 구조를 정의할 차례입니다. `prisma/schema.prisma`를 엽니다. 블로그의 핵심 모델인 `User`와 `Post`를 정의하겠습니다.

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model User {
  id        Int      @id @default(autoincrement())
  email     String   @unique
  name      String?
  posts     Post[]
  createdAt DateTime @default(now())
}

model Post {
  id        Int      @id @default(autoincrement())
  title     String
  content   String?
  published Boolean  @default(false)
  author    User     @relation(fields: [authorId], references: [id])
  authorId  Int
  createdAt DateTime @default(now())
}
```

### Understanding the DSL
- `model`: 데이터베이스 테이블을 정의합니다.
- `@id`: 기본 키(Primary Key)를 표시합니다.
- `@default(autoincrement())`: 자동 증가하는 정수를 설정합니다.
- `@relation`: 테이블 간의 연결 방식(이 경우 1:N 관계)을 정의합니다.

Prisma DSL은 강력하면서도 직관적으로 설계되었습니다. 예를 들어, `User` 모델의 `Post[]` 구문은 한 사용자가 여러 게시물을 가질 수 있음을 즉시 알려주며, `Post` 모델의 `author User` 구문은 각 게시물이 단일 사용자에게 연결되어 있음을 보여줍니다. 이러한 상호 참조이면서도 명시적인 방식 덕분에 Prisma는 고품질의 TypeScript 타입을 생성할 수 있으며, 수동으로 작성한 SQL로는 구현하기 매우 까다로운 깊은 포함(deep inclusion)이나 중첩 쓰기(nested writes)와 같은 강력한 기능을 가능하게 합니다.

### Leveraging Enums and Complex Types
Prisma는 게시물 상태(예: `DRAFT`, `PUBLISHED`, `ARCHIVED`)와 같이 고정된 값의 집합을 표현하는 데 완벽한 `enum` 타입을 지원합니다. 스키마에 열거형을 사용함으로써 애플리케이션에 또 다른 타입 안전 계층을 추가하고, 유효한 상태만 데이터베이스에 저장되도록 보장할 수 있습니다. 이는 오타 하나로 데이터 오염이 발생할 수 있는 일반 문자열을 사용하는 것에 비해 큰 개선입니다.

### Advanced Modeling: Default Values and Constraints
`@default(autoincrement())` 외에도 Prisma는 다양한 기본값 전략을 제공합니다. 예를 들어, 레코드가 생성될 때 자동으로 현재 타임스탬프를 설정하는 `@default(now())`를 사용하거나, 기본 키를 위해 `cuid()` 또는 `uuid()`와 같은 함수를 사용하여 전역적으로 고유한 식별자를 생성할 수 있습니다. 이러한 내장 제약 조건들은 작성해야 할 보일러플레이트 코드를 줄여주며, 데이터베이스가 레코드 무결성의 진실의 원천으로 유지되도록 보장합니다.

### Data Modeling Best Practices
스키마를 정의할 때 관계에 대해 신중하게 생각하세요. FluoBlog에서 한 명의 `User`는 여러 개의 `Post`를 가질 수 있지만, 각 `Post`는 단 한 명의 `author`만 가집니다. 이러한 일대다(1:N) 관계는 대부분의 콘텐츠 관리 시스템의 기초입니다. 또한 어떤 필드가 선택적이어야 하는지(`?` 수식어 사용), 어떤 필드가 합리적인 기본값을 가져야 하는지도 고려하세요. 잘 설계된 스키마는 고성능 애플리케이션의 토대입니다.

더 나아가, 기본 키뿐만 아니라 고유 제약 조건(unique constraints)의 사용을 고려해 보세요. `User` 모델에서 `email` 필드는 `@unique`로 표시되어 있습니다. 이는 두 명의 사용자가 동일한 이메일 주소로 가입할 수 없음을 보장하며, 인증 시스템에서 필수적인 요구 사항입니다. Prisma 스키마를 통해 이러한 규칙을 데이터베이스 수준에서 강제함으로써 애플리케이션의 데이터 무결성을 한 층 더 보호할 수 있습니다.

### Handling Large Datasets with Indexes
FluoBlog이 성장하여 수천 개의 게시물이 쌓임에 따라 쿼리 성능이 최우선 순위가 됩니다. Prisma를 사용하면 스키마에 직접 인덱스를 정의할 수 있습니다. 예를 들어, 제목으로 검색하는 속도를 높이기 위해 `Post` 모델에 `@@index([title])`를 추가할 수 있습니다. 스키마 정의 단계에서 이러한 인덱스를 미리 계획함으로써 데이터가 늘어나더라도 애플리케이션이 빠르고 반응성 있게 유지되도록 보장할 수 있습니다. 또한 복잡한 쿼리 패턴을 위해 여러 컬럼을 결합한 인덱스를 정의하여 데이터베이스 성능을 더욱 최적화할 수 있습니다.

스키마 정의 후에는 TypeScript 클라이언트를 생성해야 합니다. 그래야 이후에 작성할 애플리케이션 코드가 방금 선언한 데이터 모델과 정확히 맞물립니다.

```bash
npx prisma generate
```

### The Generation Process
`prisma generate`를 실행하면 Prisma 엔진은 `schema.prisma` 파일을 분석하고 커스텀 `node_modules/.prisma/client` 패키지를 생성합니다. 이 패키지에는 특정 데이터베이스 구조에 대한 전체 타입 안전 API가 포함되어 있습니다. 이는 생성된 코드이기 때문에 항상 스키마와 완벽하게 일치합니다. 모델에 새 필드를 추가하고 다시 생성하면, 새로운 필드는 즉시 TypeScript 코드에서 전체 자동 완성 지원과 함께 사용할 수 있게 됩니다. 이러한 "코드 우선" 방식의 데이터베이스 클라이언트는 개발자 생산성을 획기적으로 향상시킵니다.

## 12.4 Running Migrations
이제 스키마가 준비되었으므로, 선언한 구조를 실제 데이터베이스 테이블로 바꿔야 합니다. 즉, `schema.prisma`에 적은 설계가 데이터베이스가 이해하는 실제 구조로 바뀌는 단계입니다.

```bash
npx prisma migrate dev --name init_blog_schema
```

이 명령은 다음과 같은 작업을 수행합니다.
1. `prisma/migrations/`에 새로운 SQL 마이그레이션 파일을 생성합니다.
2. 로컬 데이터베이스에 마이그레이션을 적용합니다.
3. Prisma Client를 다시 생성하여 새로운 스키마와 동기화되도록 합니다.

### Why Migrations Matter
마이그레이션은 데이터베이스를 위한 "버전 관리"와 같습니다. 이를 통해 데이터 구조를 시간이 지나도 안전하고 예측 가능하게 진화시킬 수 있습니다. 프로덕션 서버에서 수동으로 `ALTER TABLE` 명령을 실행하는 것은 위험하고 에러가 발생하기 쉽지만, 마이그레이션 파일을 저장소에 커밋하면 배포 시 CI/CD 파이프라인이 이를 실행하여 모든 환경(테스트, 스테이징, 프로덕션)이 정확히 동일한 데이터베이스 구조를 갖도록 보장합니다.

Fluo 프로젝트에서는 이러한 마이그레이션을 소스 코드의 일부로 취급합니다. 모든 개발자와 프로덕션 서버가 동일한 상태를 유지할 수 있도록 버전 관리 시스템(Git 등)에 커밋해야 합니다. 애플리케이션 코드, 생성된 클라이언트, 실제 데이터베이스가 함께 움직여야 하기 때문입니다.

## 12.5 Registering PrismaModule

데이터베이스 구조를 만들었다면, 이제 Prisma를 Fluo 런타임 안에 자연스럽게 연결해야 합니다. Fluo에서는 Prisma Client를 서비스에 직접 가져와서 사용하지 않습니다. 대신 `PrismaModule`을 사용하여 연결의 생명주기를 관리합니다.

### Registration in AppModule
`src/app.module.ts`를 엽니다.

```typescript
import { Module } from '@fluojs/core';
import { PrismaModule } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

@Module({
  imports: [
    PrismaModule.forRoot({
      // Fluo가 이 클라이언트의 생명주기 소유권을 가집니다.
      client: new PrismaClient(),
    }),
  ],
})
export class AppModule {}
```

이렇게 등록하면 Fluo는 애플리케이션이 시작될 때 데이터베이스에 자동으로 연결하고, 애플리케이션이 정상적으로 종료될 때 연결을 해제합니다.

### Advanced Lifecycle Management
`PrismaModule`은 공개 수명 주기 계약을 의도적으로 작게 유지합니다. 제공된 클라이언트에 Prisma의 기본 `$connect()`와 `$disconnect()` 메서드가 있으면 시작 시 연결하고 정상 종료 시 연결을 해제하지만, 그 외의 연결 전(pre-connection)·연결 해제 후(post-disconnection) 훅을 별도로 노출하지는 않습니다. Shutdown이 startup과 겹치면 진행 중인 `$connect()`를 기다린 뒤 연결을 해제하며, 늦게 완료된 connect가 모듈을 다시 ready 상태로 만들거나 새 transaction work를 허용하지 않습니다. 시작 시 헬스 체크나 종료 시 텔레메트리 전송이 필요하다면 문서화되지 않은 모듈 콜백을 기대하기보다 Prisma 클라이언트 주변에 자체 provider 로직을 조합해 처리하세요.

### Configuring Connection Pooling
트래픽이 많은 환경에서는 데이터베이스 연결을 효율적으로 관리하는 것이 중요합니다. Prisma는 대부분의 작업을 자동으로 처리하지만, 대규모 애플리케이션에서는 `new PrismaClient(...)`를 만들 때 연결 동작을 세밀하게 조정하고 싶을 수 있습니다. `PrismaModule.forRoot(...)`는 그렇게 구성된 클라이언트를 받아 fluo 안에서 수명 주기만 관리하며, 세부적인 풀·datasource 튜닝 자체는 Prisma Client 구성에 속합니다.

### Global vs. Scoped Registration
`AppModule`에 이름 없는 기본 등록을 하나만 두고, 여러 feature가 같은 클라이언트를 쓰면 새로 등록하지 말고 같은 등록 모듈을 공유하세요. 기본 등록을 전역으로 노출해야 한다면 `global: true`를 지정할 수 있지만 이름 있는 등록은 scoped로 유지됩니다. 별도의 분석 데이터베이스에는 `PrismaModule.forRoot({ name: 'analytics', client })`처럼 trim 후 고유한 이름을 주고 `@Inject(getPrismaServiceToken('analytics'))`로 대응되는 서비스를 주입하세요.

한 앱에서 별도 등록 두 개가 같은 식별자를 쓰면 Prisma 팩터리와 연결·해제 호출 전에 부팅이 실패합니다. 독립 앱에서 같은 이름을 쓰는 것은 충돌이 아닙니다. 기존 앱의 업그레이드는 [Prisma 등록 마이그레이션](../../docs/getting-started/migrate-prisma-registration.ko.md#중복-등록-정리)을 참고하세요.

## 12.6 Using PrismaService

등록이 끝난 뒤에는 애플리케이션 코드가 데이터베이스와 어떻게 대화할지 정해야 합니다. `@fluojs/prisma` 패키지는 서로 연관된 두 가지 주입 형태를 제공합니다. `PrismaService<TClient>`는 `current()`, `transaction(...)`, `requestTransaction(...)`, `afterCommit(...)`을 제공하는 lifecycle/transaction wrapper이고, `PrismaServiceFacade<TClient>`는 생성된 Prisma Client delegate 호출까지 현재 root 또는 transaction client로 전달하는 repository-facing proxy입니다.

`afterCommit(callback: () => void | Promise<void>): void`는 연결 시작·해제 훅이 아니라 같은 서비스가 소유한 활성 트랜잭션의 성공한 바깥 네이티브 커밋 뒤 작업을 등록하는 API입니다. 경계 밖·닫힌 경계·네이티브 지원 없는 직접 실행 경로에서는 등록할 수 없습니다. `transaction(fn, nativeOptions?, boundary?)`나 `requestTransaction(fn, signal?, nativeOptions?, boundary?)`의 마지막 인수에 `{ requireAfterCommit: true }`를 주면 콜백 실행 전에 커밋 관찰 능력을 요구합니다. 기존 옵션과 기본 fail-open 동작은 유지됩니다.

상세 의미는 [트랜잭션 장](./ch13-transactions.ko.md), 권위 있는 계약은 [Transaction Context](../../docs/architecture/transactions.ko.md)와 [Prisma README](../../packages/prisma/README.ko.md)를 따릅니다. 훅 실패의 `AfterCommitError.committed`는 `true`이므로 일반 DB 실패처럼 전체 쓰기를 재시도하지 않습니다. 이 기능은 캐시 삭제 순서를 정할 수 있지만 outbox나 크래시·네트워크 exactly-once를 제공하지 않습니다. [after-commit 테스트](../../packages/prisma/src/after-commit.test.ts)는 검증 대상이며, 이 장의 CRUD 예제로 그 통과를 주장하지 않습니다.

### Data Access Object (DAO) Pattern
데이터베이스 로직을 비즈니스 로직과 분리하는 것이 좋습니다. `PostsRepository`를 만들어 보겠습니다.

```typescript
import { Inject } from '@fluojs/core';
import { PrismaService, type PrismaServiceFacade } from '@fluojs/prisma';
import { PrismaClient } from '@prisma/client';

@Inject(PrismaService)
export class PostsRepository {
  constructor(private readonly prisma: PrismaServiceFacade<PrismaClient>) {}

  async createPost(data: { title: string; content?: string; authorId: number }) {
    // 기본 흐름: 모델을 직접 호출합니다.
    return this.prisma.post.create({ data });
  }

  async findMany() {
    return this.prisma.post.findMany({
      include: { author: true },
    });
  }
}
```

이 예시는 `PostsRepository`가 해당 모듈의 `providers` 배열에 등록되어 있다고 가정합니다.

### 트랜잭션 인지 (Transaction Awareness)
fluo에서 주입된 `PrismaServiceFacade`는 컨텍스트를 인지합니다. 즉, `this.prisma.post.create()`를 호출할 때 facade는 현재 활성 트랜잭션(다음 장에서 다룰 내용) 내부에서 실행 중인지 아니면 단독 작업으로 실행 중인지를 자동으로 결정합니다.

`PrismaServiceFacade`의 생성된 모델 delegate를 직접 호출함으로써 리포지토리는 실행 컨텍스트에 신경 쓰지 않고 쿼리 자체에만 집중할 수 있습니다. Transaction boundary를 열거나 확인하기만 하는 provider는 대신 `PrismaService<TClient>`를 주입해야 합니다. 서비스 레벨 트랜잭션에서 여러 쓰기 작업을 하나로 묶더라도 동일한 리포지토리 코드를 계속 사용할 수 있습니다.

이 패턴은 fluo의 "트랜잭션 중립적(Transaction Agnostic)" 리포지토리 설계의 핵심입니다. 이를 통해 데이터 접근 계층을 깔끔하고 타입 안전하게 유지하면서 다양한 트랜잭션 경계에서도 성능을 보장할 수 있습니다.

### AsyncLocalStorage 없는 readiness
`PrismaServiceFacade`와 `PrismaService`가 의존하는 트랜잭션 컨텍스트는 호스트가 제공하는 `AsyncLocalStorage`를 기반으로 합니다. `@fluojs/prisma`가 Node.js `>=24.0.0 <27`를 대상으로 하더라도, 이 engine 범위 자체가 host lookup에서 사용 가능한 `AsyncLocalStorage`를 항상 얻는다는 보장은 아닙니다. 패키지는 먼저 `globalThis.AsyncLocalStorage`를 확인한 뒤, 예외가 발생해도 안전하도록 보호된 `process.getBuiltinModule('node:async_hooks')` 조회를 시도합니다. 두 경로 모두 `AsyncLocalStorage` 생성자를 반환하지 않거나 built-in module 조회가 예외를 던지면, async boundary 사이에서 `current()`를 조용히 잃는 동기 stack 기반 컨텍스트로 fallback하지 않고 fail closed합니다. 클라이언트가 interactive transaction을 지원하는 경우 `transaction()`과 `requestTransaction()`은 Prisma 트랜잭션을 열기 전에 예외를 던지고, `createPlatformStatusSnapshot()`은 `readiness.status: 'not-ready'`와 `details.transactionContext: 'unavailable'`을 보고합니다.

이 `not-ready` 상태는 일반 database readiness 실패와 구분됩니다. Prisma 클라이언트 자체는 연결되어 있고 기능적으로 정상일 수 있습니다. fallback boundary는 애플리케이션이 소유합니다. 트랜잭션 컨텍스트 없이도 데이터베이스 접근이 필요한 handler는 (예: `PRISMA_CLIENT` 토큰을 통해) 원시 `PrismaClient`를 직접 호출하고 자체 일관성 semantics를 관리하거나, `AsyncLocalStorage`를 제공하는 호스트에서 실행해야 합니다. `unavailable` readiness 상태를 health check에 노출하고, 호스트가 ALS를 제공하거나 애플리케이션이 비트랜잭션 접근 경로로 전환할 때까지 트랜잭션 의존 handler로 트래픽을 라우팅하지 마세요.

### Error Handling in Database Operations
데이터베이스 작업 시 유니크 제약 조건 위반, 연결 타임아웃, 외래 키 에러 등 다양한 문제가 발생할 수 있습니다. Prisma는 이러한 상황에 대해 특화된 에러 클래스를 제공합니다. fluo는 이러한 에러를 리포지토리나 서비스 레이어에서 조기에 포착하고, API 사용자에게 명확한 피드백을 제공할 수 있는 의미 있는 HTTP 예외(예: 유니크 제약 조건 위반의 경우 `ConflictException`)로 변환할 것을 권장합니다.

에러 처리를 리포지토리 내부에 중앙 집중화함으로써 서비스 레이어를 깔끔하게 유지하고 고수준의 오케스트레이션에 집중할 수 있습니다. 예를 들어, `PostsRepository`가 유니크 제약 조건 위반 에러를 잡으면, 이를 서비스 레이어가 이해할 수 있는 더 구체적인 도메인 에러로 다시 던질 수 있습니다. 이러한 계층화된 에러 관리 방식은 견고하고 유지보수가 쉬운 복잡한 시스템을 구축하는 비결입니다.

### Handling Timeouts and Retry Logic
데이터베이스 작업은 네트워크 문제나 일시적인 서버 과부하 등으로 인해 본질적으로 불안정할 수 있습니다. 이러한 경우 단순히 실패하는 것만으로는 부족하며, 합리적인 타임아웃 및 재시도 전략을 구현해야 합니다. Prisma를 사용하면 각 쿼리에 대한 타임아웃을 지정할 수 있으며, 이를 fluo의 인터셉터와 결합하여 일시적인 실패에 대한 자동 재시도 로직을 구현할 수 있습니다. 이러한 선제적인 에러 처리를 통해 취약한 애플리케이션을 진정으로 회복력 있는 시스템으로 탈바꿈시킬 수 있습니다.

### Performance Monitoring and Logging
고성능 백엔드를 유지하려면 데이터베이스 쿼리에 대한 가시성이 필요합니다. Prisma는 쿼리와 실행 시간을 기록할 수 있는 기능을 제공하며, 이는 느린 작업을 식별하는 데 매우 유용합니다. 이러한 로깅을 fluo의 전역 로거에 통합함으로써 HTTP 요청 로그와 함께 데이터베이스 활동을 볼 수 있으며, 애플리케이션의 성능에 대한 전체적인 그림을 그릴 수 있습니다. 특정 시간 임계값을 초과하는 쿼리에 대해 알림을 설정할 수도 있어, 사용자에게 영향을 주기 전에 성능 저하 문제를 파악하고 수정할 수 있습니다.

## 12.7 Summary
이 장에서 우리는 메모리에만 머물던 FluoBlog에 영구적인 데이터베이스 계층을 더해 실제 애플리케이션다운 형태를 갖추게 했습니다.

우리는 다음을 배웠습니다.
- Prisma는 데이터를 관리하는 타입 안전하고 선언적인 방법을 제공합니다.
- `schema.prisma` 파일은 데이터베이스 구조의 진실 공급원입니다.
- 마이그레이션을 통해 시간이 지남에 따라 데이터베이스를 안전하게 진화시킬 수 있습니다.
- `PrismaModule`은 Prisma를 Fluo의 생명주기에 통합합니다.
- `PrismaService`와 그 컨텍스트 인식 설계는 유연하고 트랜잭션 인식적인 데이터 접근을 가능하게 합니다.

데이터베이스가 구축됨에 따라 FluoBlog는 이제 게시물을 안정적으로 저장하고 검색할 수 있습니다. 이번 장에서는 설정, 스키마 정의, 마이그레이션, 런타임 연결까지 순서대로 쌓아 올렸고, 그 덕분에 다음 문제로 자연스럽게 넘어갈 수 있습니다. 실제 데이터 작업에서는 여러 단계가 함께 성공하거나 실패해야 하는 경우가 많으므로, 다음 장에서는 트랜잭션을 사용하여 이러한 시나리오를 처리하는 방법을 배우겠습니다.

## 12.8 Deep Dive: Prisma and Modular Architecture

### The Benefits of a Centralized Repository Layer
리포지토리 계층을 중앙 집중화하면 데이터 액세스 로직이 여러 곳에 흩어지는 것을 방지할 수 있습니다. 이는 특히 애플리케이션의 규모가 커질 때 유지보수성을 크게 향상시킵니다. 예를 들어, 특정 쿼리의 성능을 최적화해야 할 때 해당 엔티티의 리포지토리 파일만 수정하면 모든 서비스에 즉시 반영됩니다. 또한, 리포지토리는 데이터베이스 스키마와 애플리케이션 도메인 모델 사이의 완충 지대 역할을 하여, 스키마 변경이 비즈니스 로직에 미치는 영향을 최소화합니다.

### Testing Repositories with Prisma
리포지토리의 단위 테스트를 작성할 때 Prisma는 매우 유용한 기능을 제공합니다. 실제 데이터베이스를 사용하는 통합 테스트 외에도, Prisma Client를 모킹(Mocking)하여 빠르고 격리된 단위 테스트를 수행할 수 있습니다. fluo의 의존성 주입 시스템 덕분에 테스트 코드에서 실제 `PrismaService` 대신 모킹된 서비스를 간편하게 주입할 수 있으며, 이는 개발 주기를 단축하고 코드의 신뢰성을 높여줍니다.

### Prisma Middleware and Extensions
Prisma는 미들웨어와 익스텐션(Extensions) 시스템을 통해 쿼리 실행 전후에 커스텀 로직을 삽입할 수 있는 강력한 확장성을 제공합니다. 이를 활용하면 모든 쿼리에 대해 실행 시간을 측정하는 로깅 기능을 추가하거나, 특정 데이터를 암호화/복호화하는 보안 계층을 구현할 수 있습니다. 또한, 소프트 딜리트(Soft Delete) 기능을 전역적으로 적용하여 실제로 데이터를 삭제하는 대신 삭제 플래그만 업데이트하도록 강제할 수도 있습니다.

### Optimizing Query Performance with Prisma
Prisma Client는 쿼리 결과에서 필요한 필드만 선택하는 `select` 구문과 연관된 데이터를 효율적으로 가져오는 `include` 구문을 지원합니다. 이를 적절히 사용하면 불필요한 데이터를 전송하는 'Over-fetching' 문제를 방지하고 쿼리 실행 속도를 최적화할 수 있습니다. 또한, 복잡한 비즈니스 요구사항을 위해 Prisma가 자동으로 생성하는 쿼리 외에도 로우(Raw) SQL 쿼리를 직접 실행할 수 있는 기능을 제공하므로, 극도의 성능 최적화가 필요한 경우에도 유연하게 대처할 수 있습니다.

### Handling Concurrency with Prisma
다중 사용자가 동시에 데이터를 수정하는 환경에서는 데이터 정합성을 유지하는 것이 중요합니다. Prisma는 낙관적 락(Optimistic Locking)과 비관적 락(Pessimistic Locking) 전략을 모두 지원합니다. 대부분의 웹 애플리케이션에서는 레코드의 버전 번호를 사용하여 충돌을 감지하는 낙관적 락이 효율적입니다. Prisma 스키마에 `version` 필드를 추가하고 업데이트 시 이를 체크함으로써, 동시에 발생한 수정 작업 중 하나가 다른 작업을 덮어쓰는 문제를 안전하게 예방할 수 있습니다.

### Scaling Prisma in a Microservices Environment
마이크로서비스 아키텍처에서 Prisma를 사용할 때는 각 서비스가 자신만의 전용 데이터베이스를 관리하도록 설계해야 합니다. Prisma의 모듈식 스키마 정의는 서비스 간의 경계를 명확히 유지하는 데 도움을 줍니다. 또한, 서비스 간의 데이터 정합성을 위해 분산 트랜잭션이 필요한 경우, Prisma의 트랜잭션 API를 서비스 메시나 메시지 큐와 결합하여 견고한 분산 시스템을 구축할 수 있습니다.

### Final Thoughts on Database Integration
데이터베이스 통합은 단순히 테이블에 연결하는 것에서 끝나지 않습니다. 애플리케이션 전체를 위한 신뢰할 수 있고 성능이 좋은 토대를 구축하는 일입니다. Prisma의 기능과 fluo의 구조적 명시성을 결합하면 장기적으로 유지하기 쉬운 데이터 계층을 만들 수 있습니다.

데이터베이스 스키마와 마이그레이션은 핵심 소스 코드의 일부로 다뤄야 합니다. 리포지토리를 가볍고 집중된 상태로 유지하고, 코드가 트랜잭션을 인식하도록 항상 서비스의 모델 메서드를 직접 호출하세요.
 이 원칙을 지키면 FluoBlog가 커져도 데이터 접근 흐름을 안정적으로 유지할 수 있습니다.
