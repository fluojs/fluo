# @fluojs/di

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

모든 fluo 애플리케이션을 구동하는 최소 토큰 기반 의존성 주입 컨테이너입니다.

<a id="사용-시점"></a>

## 개요

- 런타임에 클래스와 의존성을 실제 인스턴스로 해석해야 할 때
- singleton, request, transient 같은 수명 주기를 관리해야 할 때
- 테스트나 환경별 설정에서 구현체를 명시적으로 교체해야 할 때
- HTTP 요청이나 백그라운드 작업마다 격리된 request scope가 필요할 때

## 설치

```bash
npm install @fluojs/di
```

## 빠른 시작

컨테이너는 등록된 provider를 기준으로 토큰을 인스턴스로 해석합니다. 아래는 필요한 class를 모두 선언한 standalone container 예제입니다. `@fluojs/core`도 직접 설치하고 [decorator 설정](../../docs/architecture/decorators-and-metadata.ko.md)을 적용하세요. Container를 생성한 caller가 `finally`에서 dispose합니다.

```ts
import { Container } from '@fluojs/di';
import { Inject, Scope } from '@fluojs/core';

class Logger {
  log(message: string) {
    console.log(message);
  }
}

@Inject(Logger)
@Scope('singleton')
class UserService {
  constructor(private readonly logger: Logger) {}

  async getStatus() {
    this.logger.log('상태 확인 중...');
    return { status: 'active' };
  }
}

const container = new Container();
container.register(Logger, UserService);

try {
  const service = await container.resolve(UserService);
  const result = await service.getStatus();
  console.log(result); // { status: 'active' }
} finally {
  await container.dispose();
}
```

## 핵심 API

`Container` · `ForwardRef.create` · `Optional.create` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

객체 프로바이더에는 `provide` 토큰과 정확히 하나의 등록 전략이 필요합니다.

## 호환되는 프레임워크 서비스 사본

명시적으로 지정된 프레임워크 서비스 클래스는 일반 class injection으로 호환되는 동일 realm 패키지 사본 사이에서 해결됩니다. 표식 없는 클래스, named token, scope, override 및 module visibility는 기존 의미를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-기능"></a><a id="다양한-provider-형태-지원"></a><a id="typed-public-token-resolve"></a>[다양한 provider 형태 지원](./docs/guides/providers.ko.md)
- <a id="provider-override"></a><a id="테스트-및-모킹"></a>[provider override · 테스트 및 모킹](./docs/guides/testing.ko.md)
- <a id="컨테이너-생성-경계"></a><a id="2x에서-3x로-컨테이너-생성-마이그레이션"></a>[컨테이너 생성 경계](./docs/guides/container.ko.md)
- <a id="nestjs-scope-및-optional-의존성-마이그레이션"></a>[NestJS scope 및 optional 의존성 마이그레이션](./docs/guides/nestjs-migration.ko.md)
- <a id="순환-의존성-처리"></a><a id="문제-해결"></a><a id="circulardependencyerror"></a><a id="토큰을-찾을-수-없음-token-not-found"></a>[순환 의존성 처리 · 문제 해결](./docs/guides/circular-dependencies.ko.md)
- <a id="내부-패키지-통합"></a>[내부 패키지 통합](./docs/reference/integrations.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="scope-aware-수명-주기-관리"></a><a id="disposal-재시도-ownership"></a><a id="2x에서-3x로-disposal-마이그레이션"></a><a id="request-scope-분리"></a>[scope-aware 수명 주기 관리 · 2.x에서 3.x로 disposal 마이그레이션](./docs/concepts/scopes.ko.md)

## 관련 패키지

- `@fluojs/core`: `@Inject()`와 `@Scope()` 데코레이터를 정의합니다.
- `@fluojs/runtime`: 부트스트랩 중 provider 등록과 모듈 그래프 조립을 담당합니다.
- `@fluojs/http`: 들어오는 요청마다 request scope를 생성합니다.

<a id="예제-소스"></a>

## 예제

- `packages/di/src/container.ts`
- `packages/di/src/container.test.ts`
- `integration-apps/minimal/src/app.ts`
