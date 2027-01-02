# @fluojs/testing

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo 애플리케이션을 위한 기본 request-level 테스트 헬퍼, 모듈 구성, 프로바이더 오버라이드 유틸리티입니다.

`@fluojs/testing`은 fluo 애플리케이션 테스트를 위한 공식적인 기준(Baseline)을 제공합니다. 격리된 테스트 환경을 구축하고, 의존성을 가짜(Fake)나 목(Mock)으로 교체하며, 모듈 그래프에서 직접 컴포넌트를 resolve하거나 `Test.createApp(...).request(...).send()`로 가상 HTTP 요청을 실행하여 e2e 스타일 테스트를 수행할 수 있게 합니다.

Coordinated Node 24 릴리스를 준비한다면 패키지 업그레이드 전에 [소비자 마이그레이션 가이드](../../docs/getting-started/migrate-node24.ko.md)를 따르세요.

<a id="사용-시점"></a>

## 개요

- 프로덕션 모듈 트리를 모방하는 테스트 컨테이너를 생성해야 할 때.
- 실제 서비스(데이터베이스, 메일러, 외부 API 등)를 테스트 더블로 교체하고 싶을 때.
- 라이브러리나 어댑터 패키지에서 책임별 서브패스를 통해 적합성(conformance) 및 이식성(portability) 하니스를 사용해야 할 때.
- 스타터 템플릿이나 애플리케이션 테스트에 사용할 안정적인 unit / integration / e2e 스타일 기준선이 필요할 때.

## 설치

Node.js에서 [지원하는 범위](../../docs/reference/node-support.ko.md)는 `^24.11.0 || ^26.0.0`입니다. 패키지 전체에 `engines.node` 설치 제한을 두지 않습니다.

루트 패키지와 `./module`, `./http`, `./types` 서브패스에는 Vitest나 Node.js 리스너가 필요하지 않습니다.

```bash
pnpm add -D @fluojs/testing
```

Vitest `^4.1.11 || ^5.1.2`는 선택적 peer dependency입니다. [`@fluojs/testing/mock`](./docs/guides/mocks.ko.md)을 import하려면 먼저 Vitest를 설치하세요. 아래 Vitest 예제를 실행하려면 데코레이터 도구도 함께 설치하세요.

```bash
pnpm add -D @babel/core @babel/plugin-proposal-decorators @babel/preset-typescript @fluojs/testing @fluojs/vite vitest
```

decorator는 single lazy Babel transform을 소유하는 `@fluojs/vite`로 설정하세요:

```ts
import { fluoDecoratorsPlugin } from '@fluojs/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [fluoDecoratorsPlugin({ sourceMaps: true, transformBoundary: 'test' })],
  test: { setupFiles: ['@fluojs/core/metadata-preload'] },
});
```

## 빠른 시작

아래는 기존 Vitest test 안에 넣는 fragment입니다. 테스트 대상 `AppModule`과 Vitest의 `expect`를 import하고, 해당 앱이 `POST /users/`에 201을 반환하도록 route를 등록해야 합니다. `Test.createApp`은 실제 network listener를 여는 예제가 아닙니다.

`Test`는 app과 testing module 생성을 위한 유일한 공개 entrypoint입니다. `@fluojs/testing` 또는 non-mock `@fluojs/testing/module` subpath에서 import하세요.

**Breaking migration:** `createTestApp` / `createTestingModule` free-function import를 `Test`로 바꾸고 `Test.createApp(options)` / `Test.createTestingModule(options)`를 호출하세요. Free function과 `@fluojs/testing/app` subpath는 제거되며 compatibility alias로 남지 않습니다. 명시적 `rootModule`, bootstrap option, override chain, unconditional app/container cleanup은 그대로 유지하세요.

```typescript
import { Test } from '@fluojs/testing';

const app = await Test.createApp({ rootModule: AppModule });

try {
  const response = await app
    .request('POST', '/users/')
    .header('x-request-id', 'test-request-1')
    .query('include', 'profile')
    .principal({ subject: 'user-1', roles: ['admin'] })
    .body({ name: 'Ada' })
    .send();

  expect(response.status).toBe(201);
} finally {
  await app.close();
}
```

애플리케이션 route, guard, interceptor, DTO validation, request body, query parameter, header, synthetic principal, request-scoped provider isolation, serialized response를 검증하는 기본 HTTP/e2e 스타일 경로로는 `Test.createApp({ rootModule })`을 사용하세요. 하나의 slice 안에서 module wiring, provider visibility, provider/guard/interceptor override가 계약일 때는 `Test.createTestingModule(...)`을 사용합니다.

## 핵심 API

`Test.createTestingModule` · `Test.createApp` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

사용자 지정 HTTP 메서드 이식성 검사는 실제 Node.js 리스너에서 실행하세요. 가상 요청에는 필요하지 않습니다.

## 호환되는 프레임워크 서비스 사본

`Test.createTestingModule()`은 명시적으로 지정된 프레임워크 서비스 클래스를 호환되는 동일 realm 패키지 사본을 통해 해결하며 일반 override와 named-token 격리를 유지합니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="주요-패턴"></a><a id="컴파일-전-프로바이더-오버라이드"></a><a id="overridemodule-사용-시-모듈-identity-보존"></a>[프로바이더 및 모듈 재정의](./docs/guides/providers.ko.md)
- <a id="createtestapp-기반-request-level-테스트"></a><a id="testcreateapp-기반-request-level-테스트"></a>[`Test.createApp()` 기반 request-level 테스트](./docs/guides/http.ko.md)
- <a id="명시적-서브패스의-mock-헬퍼"></a>[명시적 서브패스의 mock 헬퍼](./docs/guides/mocks.ko.md)
- <a id="적합성-및-이식성-하니스"></a>[적합성 및 이식성 하니스](./docs/guides/conformance.ko.md)
- <a id="canonical-tdd-ladder"></a>[테스트 주도 개발 순서](./docs/guides/testing-strategy.ko.md)
- <a id="react-consumer-testing-recipe"></a>[React 애플리케이션 테스트](./docs/guides/react.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/di`: 테스트 컨테이너가 사용하는 기반 DI 시스템입니다.
- `@fluojs/runtime`: 테스트 빌더가 확장하는 모듈 그래프 로직을 제공합니다.
- `@fluojs/http`: `TestApp`에서 사용하는 가상 디스패치 시스템입니다.

<a id="예제-소스"></a>

## 예제

- `packages/testing/src/module.test.ts`
- `packages/testing/src/portability/error-representation-portability.ts`
- `integration-apps/minimal/src/app.test.ts`
- `integration-apps/auth-jwt-passport/src/app.test.ts`
