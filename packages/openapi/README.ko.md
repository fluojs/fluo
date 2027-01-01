# @fluojs/openapi

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 descriptor-driven OpenAPI 3.1.0 문서 생성 패키지입니다. 명시적 문서 metadata를 위한 standard decorator와 선택적 Swagger UI를 지원합니다.

<a id="사용-시점"></a>

## 개요

- **Swagger UI**를 사용하여 REST API에 대한 대화형 문서를 제공하고 싶을 때.
- 클라이언트 생성 또는 테스트를 위해 기계 읽기 가능한 **OpenAPI 3.1.0** 명세가 필요할 때.
- 표준 데코레이터를 사용하여 API 문서와 코드를 동기화된 상태로 유지하고 싶을 때.
- DTO binding/validation metadata에서 request model을 파생하고 response model을 명시적으로 선언해야 할 때.
- 하나의 application에서 여러 API version 또는 audience를 위해 JSON/UI route를 분리해야 할 때.

## 설치

```bash
pnpm add @fluojs/openapi
```

`@fluojs/openapi`는 Node.js `^24.11.0 || ^26.0.0`을 지원하며 `engines.node`를 생략합니다. 문서 생성과 HTTP 등록은 Node 전용 host가 아니라 공통 metadata/runtime 계약을 사용합니다. 배포 호환성은 선택한 HTTP adapter가 소유합니다. 이 metadata 변경은 모든 adapter의 Workers 지원을 보장하거나 Node 지원 버전을 확장하지 않습니다.

## 빠른 시작

아래는 controller, module과 listener를 함께 선언하는 HTTP 예제입니다. `@fluojs/core`, `@fluojs/http`, `@fluojs/runtime`, `@fluojs/platform-nodejs`도 앱 dependency로 설치하고 [Application Bootstrap Protocol](../../docs/getting-started/bootstrap-paths.ko.md)의 decorator 설정을 적용하세요.

`OpenApiModule`을 등록하고 `sources`, 미리 만든 `descriptors`, 또는 둘 다를 전달해 문서에 포함할 HTTP 핸들러를 명시합니다. 두 입력을 모두 제공하면 병합됩니다.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { Controller, Get } from '@fluojs/http';
import { Module } from '@fluojs/core';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger } from '@fluojs/platform-nodejs';
import { OpenApiDocumentBuilder, OpenApiModule, ApiOperation, ApiResponse, ApiTag } from '@fluojs/openapi';

@ApiTag('Users')
@Controller('/users')
class UsersController {
  @ApiOperation({ summary: '전체 사용자 목록 조회' })
  @ApiResponse({ status: 200, description: '성공' })
  @Get('/')
  list() {
    return [];
  }
}

@Module({
  imports: [
    OpenApiModule.forRoot({
      sources: [{ controllerToken: UsersController }],
      title: 'My API',
      version: '1.0.0',
      ui: true, // /docs에서 Swagger UI 활성화
    })
  ],
  controllers: [UsersController]
})
class AppModule { }

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({ port: 3000 }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();
// OpenAPI JSON: http://localhost:3000/openapi.json
// Swagger UI: http://localhost:3000/docs
```

컨트롤러 탐색을 직접 건너뛰고 싶다면 `@fluojs/http`의 `createHandlerMapping(...)`으로 handler descriptor를 만들고 `descriptors`로 전달하세요. `OpenApiModule`은 `@Module({ controllers: [...] })`만으로 핸들러를 자동 추론하지 않습니다.

미리 만든 descriptor와 탐색된 source가 같은 OpenAPI path 및 HTTP method로 해석되면 나중 descriptor가 우선합니다. `OpenApiModule`은 탐색된 `sources`를 먼저, 명시적 `descriptors`를 나중에 합성하므로 명시적 descriptor가 중복 operation을 만들거나 오래된 source metadata를 문서에 남기지 않고 우선합니다.

## 핵심 API

`OpenApiModule` · `ApiOperation` · `ApiResponse` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

문서 생성과 HTTP 등록에는 공통 메타데이터를 사용합니다. 패키지 전체에 Node 엔진 설치 제한을 두지 않습니다.

## 3.0 마이그레이션

- `buildOpenApiDocument(options)`를 `OpenApiDocumentBuilder.build(options)`로, `BuildOpenApiDocumentOptions`를 `OpenApiDocumentBuilderOptions`로 바꾸세요.
- `OpenApiHandlerRegistry`를 제거하고 builder 또는 `OpenApiModule`에 `sources`와 `descriptors`를 직접 전달하세요.
- object-only `@ApiResponse({ status, ...options })`를 사용하세요.
- `@ApiBody({ schema })`를 `@ApiBody({ content: { 'application/json': { schema } } })`로 바꾸세요.
- `nullable`은 null type union 또는 `anyOf`로, boolean exclusive bound는 finite numeric 값으로 바꾸세요.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="핵심-기능"></a><a id="빈-decorator-options"></a><a id="자동-명세-생성"></a><a id="openapi-31-path-item-검증"></a><a id="20으로-마이그레이션"></a>[명세 생성과 검증](./docs/guides/generation.ko.md)
- <a id="응답-미디어-타입"></a><a id="기본-성공-응답"></a><a id="응답-문서화-경계"></a>[응답 미디어 타입](./docs/guides/responses.ko.md)
- <a id="통합-dto-스키마"></a><a id="openapi-31-배타적-경계"></a><a id="openapi-31-nullable-스키마"></a>[통합 DTO 스키마](./docs/guides/schemas.ko.md)
- <a id="버전-관리-지원"></a><a id="보안-문서화"></a>[버전 관리 지원](./docs/guides/versioning.ko.md)
- <a id="결정적인-swagger-ui-자산"></a><a id="설정-가능한-문서-라우트"></a>[결정적인 Swagger UI 자산](./docs/guides/swagger-ui.ko.md)
- <a id="모듈-옵션-결정성"></a><a id="async-등록과-옵션"></a>[모듈 옵션 결정성](./docs/guides/registration.ko.md)
- <a id="nestjs-마이그레이션-계약-차이"></a>[NestJS 마이그레이션 계약 차이](./docs/guides/nestjs-migration.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)

## 관련 패키지

- `@fluojs/core`: 공유 메타데이터 유틸리티.
- `@fluojs/http`: 컨트롤러 및 라우팅 통합.
- `@fluojs/validation`: DTO를 통한 스키마 및 모델 생성.

<a id="예제-소스"></a>

## 예제

- `packages/openapi/src/openapi-module.test.ts`: 통합 테스트 및 사용 예제.
- `packages/openapi/src/openapi-module-routes.test.ts`: 기본/custom/multi-document/route-collision 예제.
- `packages/openapi/src/schema-builder.test.ts`: 문서 builder와 schema generation 예제.
