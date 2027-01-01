# @fluojs/core

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

모든 fluo 패키지가 공통으로 사용하는 표준 데코레이터, 공유 계약, 메타데이터 프리미티브를 제공하는 기반 패키지입니다.

<a id="사용-시점"></a>

## 개요

- 표준 데코레이터로 모듈이나 프로바이더를 선언할 때
- fluo 모듈 그래프에 참여하는 프레임워크 확장이나 내부 라이브러리를 만들 때
- `Constructor<T>`, `Token<T>`, 프레임워크 공통 에러 같은 기본 타입과 계약을 직접 다뤄야 할 때

## 설치

```bash
npm install @fluojs/core
```

## 빠른 시작

모든 fluo 애플리케이션은 `@fluojs/core`가 기록하는 모듈 메타데이터에서 시작합니다. 아래는 필요한 class를 모두 선언한 모듈 구성 예제입니다. `DatabaseService`는 외부 DB를 연결하지 않는 예제 provider이며 `global: true`, provider 등록과 export visibility를 보여 줍니다. HTTP 서버 실행은 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)을 따르세요.

```ts
import { Inject, Module, Scope } from '@fluojs/core';

class DatabaseService {
  status() {
    return 'ready';
  }
}

@Inject(DatabaseService)
@Scope('singleton')
class UserService {
  constructor(private readonly db: DatabaseService) {}

  status() {
    return this.db.status();
  }
}

@Module({
  global: true,
  providers: [DatabaseService],
  exports: [DatabaseService],
})
class CoreModule {}

@Module({
  imports: [CoreModule],
  providers: [UserService],
})
class AppModule {}
```

## 핵심 API

`Module` · `Global` · `Scope` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

메타데이터는 컴파일러가 생성하는 설계 타입 대신 fluo 저장소와 `Symbol.metadata`를 사용합니다.

## 중복 사본 오류 식별

공개 fluo 오류는 버전과 패키지 소유자를 포함한 규약을 가집니다. 오류가 패키지 경계를 넘을 수 있으면 constructor identity 대신 `isFluoError(...)` 또는 소유 패키지의 더 좁은 판별 함수를 사용하세요. 브랜드가 없는 유사 객체와 호환되지 않는 규약 버전은 거부됩니다.

내부 `Symbol.for('fluo.metadata.registry.v1')` key의 non-configurable 값이 호환되는 metadata registry가 아니면, core metadata 접근은 metadata store를 조용히 분리하는 대신 `InvariantError` (`INVARIANT_ERROR`)를 던집니다. Configurable인 잘못된 값은 공유 registry로 교체하며, legacy `fluo.metadata.registry` key는 무시합니다.

## 호환되는 프레임워크 서비스 사본

내부 프레임워크 소유 서비스 호환성 메타데이터는 버전이 지정된 명시적 opt-in입니다. 이는 공개 토큰 API가 아니며 일반 애플리케이션 생성자 식별을 바꾸지 않습니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-기능"></a><a id="tc39-데코레이터를-사용하는-표준-데코레이터"></a><a id="빈-module-metadata"></a>[TC39 데코레이터를 사용하는 표준 데코레이터](./docs/guides/decorators.ko.md)
- <a id="명시적인-의존성-메타데이터"></a><a id="형제-패키지를-위한-공용-메타데이터-헬퍼"></a>[명시적인 의존성 메타데이터](./docs/guides/metadata.ko.md)
- <a id="동적-설정을-위한-asyncmoduleoptions"></a>[동적 설정을 위한 AsyncModuleOptions](./docs/guides/async-options.ko.md)
- <a id="typed-public-token"></a>[타입이 지정된 공개 토큰](./docs/guides/tokens.ko.md)
- <a id="문제-해결"></a><a id="데코레이터-메타데이터를-찾을-수-없음"></a><a id="모듈-간-순환-참조"></a><a id="추상-클래스에-대한-inject-누락"></a>[문제 해결](./docs/guides/troubleshooting.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="deterministic-internal-cloning"></a>[내부 복제 규칙](./docs/concepts/cloning.ko.md)
- <a id="scope를-이용한-생명주기-제어"></a><a id="provider-lifecycle-hook-계약"></a>[@Scope를 이용한 생명주기 제어](./docs/concepts/lifecycle.ko.md)
- [내부 복제 상세](./docs/internal-cloning.ko.md)

## 관련 패키지

- `@fluojs/di`: 여기서 선언된 토큰과 스코프를 실제 인스턴스로 해석합니다.
- `@fluojs/runtime`: `@Module` 메타데이터로 모듈 그래프를 컴파일합니다.
- `@fluojs/http`: 동일한 메타데이터 프리미티브 위에서 컨트롤러와 라우트 정보를 읽습니다.

<a id="예제-소스"></a>

## 예제

- `packages/core/src/index.ts`
- `packages/core/src/decorators.ts`
- `packages/core/src/metadata.ts`
