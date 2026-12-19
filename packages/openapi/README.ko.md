# @fluojs/openapi

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

fluo를 위한 descriptor-driven OpenAPI 3.1.0 문서 생성 패키지입니다. 명시적 문서 metadata를 위한 standard decorator와 선택적 Swagger UI를 지원합니다.

## 목차

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [핵심 기능](#핵심-기능)
- [공개 API](#공개-api)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
pnpm add @fluojs/openapi
```

`@fluojs/openapi`는 Node.js `>=24.0.0 <27` 지원을 유지하며 `engines.node`를 생략합니다. 문서 생성과 HTTP 등록은 Node 전용 host가 아니라 공통 metadata/runtime 계약을 사용합니다. 배포 호환성은 선택한 HTTP adapter가 소유합니다. 이 metadata 변경은 모든 adapter의 Workers 지원을 보장하거나 Node 지원 버전을 확장하지 않습니다.

## 사용 시점

- **Swagger UI**를 사용하여 REST API에 대한 대화형 문서를 제공하고 싶을 때.
- 클라이언트 생성 또는 테스트를 위해 기계 읽기 가능한 **OpenAPI 3.1.0** 명세가 필요할 때.
- 표준 데코레이터를 사용하여 API 문서와 코드를 동기화된 상태로 유지하고 싶을 때.
- DTO binding/validation metadata에서 request model을 파생하고 response model을 명시적으로 선언해야 할 때.
- 하나의 application에서 여러 API version 또는 audience를 위해 JSON/UI route를 분리해야 할 때.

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

## 핵심 기능

### 빈 decorator options

`@ApiOperation()` / `@ApiOperation(undefined)`와 `@ApiBody()` / `@ApiBody(undefined)`는
기존 `{}` 의미를 사용합니다. Summary, description, deprecated, required, schema를 임의로
생성하지 않습니다. 빈 body metadata는 DTO에서 추론한 body를 유지하고, 추론한 body가 없으면
`requestBody`를 추가하지 않습니다. 빈 write도 stacking의 이전 metadata를 덮어쓸 수 있으므로
decorator 자체 생략과 항상 같지는 않습니다. 기존 적용 시 `null` 실패를 유지합니다.
`ApiTag(tag)`, object-only `ApiResponse({ status, ... })`, parameter/security name은 계속 필수이며
지원하는 OpenAPI Path Item method 집합은 바뀌지 않습니다.

breaking module-owned API 마이그레이션은
[OpenAPI 3 마이그레이션 가이드](../../docs/architecture/openapi-migration.ko.md)를 따르세요.

### 자동 명세 생성
fluo는 `sources`와 `descriptors`로 전달된 controller 및 handler descriptor만 조사하여 OpenAPI 3.1.0 문서를 작성합니다. 이 명시적 입력 집합의 경로, 메서드, 파라미터, 요청 바디가 포함되며, controller를 application module에 import하는 것만으로는 자동 추가되지 않습니다.

### OpenAPI 3.1 Path Item 검증
Builder는 표준 Path Item operation인 `get`, `put`, `post`, `delete`, `options`, `head`, `patch`, `trace`만 생성합니다. Fluo catch-all `ALL` descriptor는 runtime routing 입력이지 OpenAPI operation이 아니므로, 비표준 `all` key로 직렬화하지 않고 문서 생성을 거부합니다. 지원하지 않는 다른 descriptor method도 같은 path-specific error로 실패합니다.

`documentTransform` 이후에는 모든 Path Item을 다시 검증합니다. Transform은 OpenAPI 3.1 operation(`trace` 포함), fixed field(`$ref`, `summary`, `description`, `servers`, `parameters`), `x-*` specification extension을 사용할 수 있습니다. `all`, `query` 또는 기타 알 수 없는 key는 문서가 노출되기 전에 생성을 실패시킵니다.

### 2.0으로 마이그레이션

업그레이드하기 전에 모든 `@All()` route 또는 custom handler descriptor를 각각 지원되는 HTTP method route로 바꾸거나 OpenAPI 입력에서 제외하세요. `documentTransform`에서는 `all`, `query` 같은 비표준 Path Item key를 제거하고 표준 operation, fixed field, `x-*` extension만 유지하세요. 지원하지 않는 입력은 이제 잘못된 문서를 생성하는 대신 문서 생성 단계에서 예외를 발생시킵니다.

### 응답 미디어 타입
HTTP 핸들러가 `@fluojs/http`의 `@Produces(...)`를 선언하면, 생성된 OpenAPI 응답은 해당 미디어 타입을 response `content` 키로 사용합니다. 예를 들어 `@ApiResponse(...)` 스키마가 있는 핸들러에 `@Produces('application/json', 'application/problem+json')`를 붙이면, `application/json`만으로 되돌아가지 않고 두 미디어 타입 모두 같은 응답 스키마로 방출합니다.

### 기본 성공 응답
핸들러가 `@ApiResponse(...)` 또는 `@HttpCode(...)`를 선언하지 않으면 OpenAPI builder는 메서드만 기준으로 한 암묵적 기본값을 적용합니다. `POST` 핸들러는 기본적으로 `201`, 그 밖의 메서드는 `200`을 사용합니다. `DELETE`와 `OPTIONS`처럼 본문이 없거나 런타임 결과에 따라 달라질 수 있는 경우에는 `@HttpCode(...)` 또는 `@ApiResponse(...)`로 의도한 성공 상태를 명시하세요.

### 응답 문서화 경계
Builder는 handler 반환값이나 TypeScript 반환 타입을 검사해 response content를 추론하지 않습니다. 기본 success response에는 status와 `OK` description만 포함됩니다. OpenAPI 문서에 response body를 설명해야 하면 `@ApiResponse(...)`에 `schema` 또는 `type`을 추가하세요. 둘 중 어느 것도 없으면 명시적 response도 status와 description만 포함합니다.

### 통합 DTO 스키마
`@fluojs/validation`과 함께 DTO binding 및 validation metadata에서 request schema를 파생합니다. Response DTO는 `@ApiResponse({ status, type: ResponseDto })` 또는 `extraModels`처럼 명시적으로 참조할 때만 OpenAPI component가 됩니다.

`@ValidateNested(ChildDto)`, `@ValidateNested(function () { return ChildDto; })`,
`@ValidateNested(() => ChildDto)`는 같은 nested schema target으로 해석됩니다.
Factory는 decorator나 module 등록 시 평가하지 않고 문서 build 또는 module
bootstrap까지 해석을 미루므로 forward reference를 사용할 수 있습니다.
Schema 생성은 factory를 `new` 없이 호출하며 DTO constructor나 initializer를
실행하지 않습니다. Factory 호출 횟수를 한 번으로 보장하지는 않습니다.

DTO에서 추론한 request body는 `@FromBody('post_title')` 필드를 body source key
`post_title`로 문서화합니다. 명시적 key가 있는 symbol 기반 DTO 필드에도
동일하게 적용되며, override가 없는 필드는 일반 property name을 사용합니다.
기본 strict HTTP binder는 해당 source key를 받고 알 수 없는 body key를 거부하므로
JSON 요청에는 문서화된 key를 사용하세요. 같은 클래스를 request에도 사용하더라도
response 및 `extraModels` schema는 DTO property name을 유지합니다.

추론한 query, header, cookie parameter의 required 여부와 최상위 body의
required entry는 HTTP binding metadata를 따릅니다. `@Optional()`은 누락을
허용하지만 `@IsOptional()`만으로는 누락을 허용하지 않습니다. Initializer나
validation rule 부재도 필수 binding을 선택으로 바꾸지 않습니다. Path parameter는
항상 필수입니다. Body binding 중 필수가 하나라도 있으면 추론한 `requestBody`가
필수이며, body binding이 없으면 `requestBody` 자체를 생략합니다. Mixed-source
DTO body에는 body-bound field만 포함하고 최상위 validation-only field는 제외합니다.

중첩 request object, each-array item, 재귀 reference와 합성 target은 properties,
required entry 및 선언 필드 합집합에 외부 binding alias를 사용합니다. 중첩
validation-only field는 계속 포함합니다. Nested required 여부는 기존
validation/model projection을 유지하며 최상위 transport admission으로 재해석하지
않습니다. 이 projection은 null/undefined skip, `IsDefined`, `ValidateIf`,
constructor default, custom validator와 JSON Schema의 완전 동치를 보장하지 않습니다.
Response 및 `extraModels` projection은 property name, required 여부와 독립 closure를
유지합니다. 의미가 같은 projection은 component 이름을 재사용하고, 자손에만 alias가
있는 경우를 포함해 의미가 다르면 이름 충돌을 방지하는 variant를 생성합니다.

`@ApiBody({ description: 'Article input' })`는 추론된 JSON content를 대체하지 않고
description을 추가합니다. `@ApiBody({ required: false })`는 추론된 required 여부를
덮어씁니다. 명시적 `content`를 전달하면 추론된 content를 대체합니다.
추론된 content가 없으면 metadata만으로 `requestBody`를 만들지 않으며,
빈 `@ApiBody()`는 앞서 설명한 동작을 유지합니다.
명시적 `@ApiQuery`, `@ApiHeader`, `@ApiCookie` metadata는 계속 추론보다 우선하며,
path required 여부는 필수로 고정합니다. 이 override와 명시적 response schema,
`documentTransform`은 문서만 바꾸며 runtime binding이나 validation을 바꾸지 않습니다.

생성된 schema에서 반복된 `Min` 규칙은 `Math.max`로 가장 강한 하한
경계로, 반복된 `Max` 규칙은 `Math.min`으로 가장 강한 상한 경계로 결합됩니다.
`Length`, `MinLength`, `MaxLength`는 가장 강한 `minLength`/`maxLength` bound로
결합되고, `ArrayNotEmpty`, `ArrayMinSize`, `ArrayMaxSize`는 `minItems`/`maxItems`에
같은 방식으로 적용됩니다. `IsIn`과 `IsEnum`은 중복이 제거된 허용 값의
intersection을 내며 disjoint 제약은 불가능 스키마(`not: {}`)로 표현됩니다.
구조화된 request body와 model component에서 서로 다른 `ValidateNested` 대상은 결정론적으로 합성(예: `IntersectionType`
충돌 시 `allOf`)되며, 두 nested form이 함께 있으면
`ValidateNested(..., { each: true })`가 array schema를 우선합니다. 이는 OpenAPI
projection 규칙일 뿐이며 runtime nested collection traversal은 계속
`@fluojs/validation`이 담당합니다.

같은 property에 서로 다른 nested target이 있으면 합성 schema는 child 선언
필드의 합집합을 허용하면서 모든 target의 property 제약과 required entry를
적용합니다. 예를 들어 `name`과 `rank`를 각각 선언한 target은
`{ name: 'fluo', rank: 1 }`을 함께 허용하지만 미선언 추가 필드는 거부합니다.
합성 전용 component variant는 다른 target의 필드를 허용하고, 원래 독립
component는 자체 properties, required entry, `additionalProperties: false`를
유지합니다. 같은 child DTO를 request, response 또는 `extraModels`에서 사용해도
독립 schema는 느슨해지지 않습니다. 동일 target은 계속 단일 reference를 사용하고
중첩 재귀 참조는 component reference로 유지됩니다. 이 schema projection은
runtime validation, 누락 값 처리 또는 HTTP admission을 바꾸지 않습니다.

DTO에서 추론한 `query`, `header`, `path`, `cookie` parameter는 비본문
transport 경계를 따릅니다. 단일·반복·합성 `ValidateNested` 대상은 모두 scalar
`{ type: 'string' }`으로 표현됩니다. `{ each: true }`는 `query`와 `header`에서
string item을 가진 array로 표현하며 적용 가능한 `minItems`/`maxItems`를
유지합니다. `path`와 `cookie`에서는 기존 source 규칙에 따라 string으로
표현하고, scalar와 each metadata가 함께 있으면 each가 우선합니다.
Nested rule이 없는 `IsArray`의 `items: {}` 동작은 유지됩니다.
비본문 nested metadata만으로 model 또는 합성 component를 생성하지 않으며,
같은 model이 body, `ApiResponse` 또는 `extraModels`에서 사용되면 해당
component와 참조는 유지합니다. Parameter의 transport alias와 required 규칙
(항상 required인 path 포함), 명시적 parameter override 및
`documentTransform`의 권한도 유지됩니다.

이 문서 투영은 기본 HTTP binder에 JSON/deep-object parsing이나 자동 nested
materialization을 추가하지 않습니다. Application 소유 converter 또는 binder를
통한 변환은 기존 계약에 따라 사용할 수 있습니다.

수치, 문자열 길이, 배열 크기 규칙은 별도의 타입 데코레이터 없이도 해당
schema type을 추론합니다. DTO parameter와 명시적으로 참조된 response/extra
model에도 같은 projection을 적용합니다. 배열이 명확한 경우 적용 가능한
primitive, 수치, 길이 및 enum 규칙의 `each: true`는 바깥 배열 크기와
독립적으로 `items`를 설명합니다. enum만 있으면 혼합 JSON primitive 값을 보존하고
null만 있는 경우 `type: 'null'`을 사용합니다. 배열 원소는 다른 `each` 규칙도
충족해야 합니다. 예를 들어 `@Min(0, { each: true })`가 있으면 원소의 enum에
null이 있어도 허용하지 않습니다. 모든 DTO field를 nullable로
만들거나 required 여부를 변경하지 않으며, JavaScript 참조 동일성이나 non-JSON
값을 재현하지 않습니다. Runtime missing-value 및 collection traversal 동작은
변경하지 않습니다.

### OpenAPI 3.1 배타적 경계
`OpenApiSchemaObject`는 유한한 숫자 `minimum`, `maximum`, `exclusiveMinimum`,
`exclusiveMaximum` 값을 받습니다. `documentTransform` 이후를 포함한 최종
schema 검증은 비유한 수치 경계와 음이 아닌 정수가 아닌 길이/크기 경계를
거부합니다. 이는 추론되거나 명시된 OpenAPI schema에 대한 제한이며
runtime validator 설정을 제한하지 않습니다. Legacy boolean
`exclusiveMinimum` 및 `exclusiveMaximum` 입력은 untyped
`documentTransform`이 넣은 경우를 포함해 거부됩니다.

### OpenAPI 3.1 Nullable 스키마
`OpenApiSchemaObject`는 legacy `nullable`을 거부합니다. `['string', 'null']` 같은 `type` union 또는 `{ type: 'null' }`을 포함한 `anyOf`를 사용하세요. 이 OpenAPI 3.1 형식은 `documentTransform` 뒤에도 보존됩니다.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

### 버전 관리 지원
`@fluojs/http`의 URI 기반 버전 관리를 자동으로 처리합니다. OpenAPI 경로에 해결된 버전 경로가 올바르게 반영됩니다.

### 보안 문서화
`@ApiBearerAuth()` 및 `@ApiSecurity(name, scopes?)`를 사용하여 Bearer 토큰이나 API 키와 같은 보안 요구사항을 쉽게 문서화할 수 있습니다.

같은 scheme에 대해 여러 `@ApiSecurity(name, scopes?)` 데코레이터를 쌓으면, 해당 scheme의 scope가 하나의 누적 OpenAPI security requirement로 병합됩니다. 따라서 라우트가 `['reports:read']`와 `['reports:write', 'reports:read']`처럼 겹치는 scope를 선언해도 OAuth 스타일 요구사항은 결정적으로 유지되며, 서로 다른 scheme은 별도 requirement로 남습니다.

### 결정적인 Swagger UI 자산
`ui: true`를 활성화하면 생성되는 `/docs` 페이지는 정확한 `swagger-ui-dist` 버전의 자산을 참조하여 패키지 릴리스마다 동일한 동작을 유지합니다. 오프라인 또는 CSP 제어 환경에서 자체 호스팅 자산이 필요하면 `swaggerUiAssets.cssUrl`과 `swaggerUiAssets.jsBundleUrl`을 설정하세요. 생성된 HTML은 해당 URL을 이스케이프하며 Swagger UI 인스턴스를 `window.ui`에 노출하지 않습니다.

### 설정 가능한 문서 라우트
각 `OpenApiModule` 등록은 `documentPath`에서 JSON을 제공하고 `uiPath`에 Swagger UI route를 예약합니다. 기본값은 계속 `/openapi.json`과 `/docs`이므로 기존 application은 설정을 바꿀 필요가 없습니다. 하나의 application에서 여러 OpenAPI module을 import할 때는 두 path를 모두 지정하세요.

```typescript
@Module({
  imports: [
    OpenApiModule.forRoot({
      documentPath: '/openapi/public.json',
      sources: [{ controllerToken: PublicController }],
      title: 'Public API',
      ui: true,
      uiPath: '/docs/public',
      version: '1.0.0',
    }),
    OpenApiModule.forRoot({
      documentPath: '/openapi/admin.json',
      sources: [{ controllerToken: AdminController }],
      title: 'Admin API',
      ui: true,
      uiPath: '/docs/admin',
      version: '1.0.0',
    }),
  ],
})
class AppModule {}
```

Path는 `@fluojs/http` route grammar를 따르며 중복 slash와 trailing slash를 정규화합니다. Route collision에는 document descriptor precedence가 적용되지 않습니다. JSON/UI path끼리, 서로 다른 OpenAPI module끼리, 또는 다른 application controller와 정규화된 `GET` route가 겹치면 application bootstrap이 `RouteConflictError`로 실패합니다. `ui`가 false여도 UI route는 예약되므로, 설정한 endpoint는 문서화된 `Swagger UI is disabled.` not-found response를 반환할 수 있습니다.

정적 `uiPath`와 full-segment `:param`을 포함하는 동적 `uiPath` 모두 해당 등록의 정적 `documentPath`에 연결됩니다. 예를 들어 `uiPath: '/docs/:audience'`, `documentPath: '/spec/audiences.json'`이면 `/docs/public`과 `/docs/admin`은 같은 JSON 문서를 사용합니다. `globalPrefix: '/api/v1'` 아래에서는 `/api/v1/docs/public`과 trailing slash 변형 모두 `/api/v1/spec/audiences.json`에 연결하며, prefix는 한 번만 보존됩니다. `uiPath: '/'`도 같은 규칙을 따릅니다. Prefix가 활성화되면 prefix 없는 JSON 경로는 계속 404입니다. UI는 `documentPath` parameter의 값을 추론하지 않습니다. [OpenAPI 생성 계약](../../docs/architecture/openapi.ko.md#출력-표면)에서 검증 경계를 확인할 수 있습니다.

### 모듈 옵션 결정성
`OpenApiModule.forRoot(...)`는 등록 시점에 문서 옵션을 스냅샷하고 freeze합니다. 등록 후 원본 options 객체, `documentPath`, `uiPath`, `sources`, `descriptors`, `securitySchemes`, `extraModels`, `swaggerUiAssets`를 변경해도 제공되는 OpenAPI 문서나 UI HTML은 바뀌지 않습니다. Descriptor의 request/response 설정과 security scheme의 flows/scopes처럼 문서 생성에 소비되는 배열 및 중첩 데이터도 격리하며, 같은 입력으로 만든 등록은 독립적인 스냅샷을 가집니다. 생성된 singleton 문서도 defensive copy로 제공되므로 downstream response serialization이나 테스트가 이후 요청에 쓰이는 저장 문서를 변경할 수 없습니다. `OpenApiModule.forRootAsync(...)`는 module compile 전에 outer registration의 `documentPath`와 `uiPath`를 고정하고, async document-options factory가 resolve된 뒤 같은 스냅샷을 적용하며, factory 실패는 bootstrap 중 전파됩니다.

스냅샷은 재귀 복제 전에 source와 descriptor에서 문서 데이터를 선택합니다. Guard, interceptor, module middleware 인스턴스는 HTTP와 application이 계속 소유합니다. OpenAPI 등록, bootstrap, 문서 요청은 해당 실행 상태를 탐색·복제·freeze하거나 실행 hook을 호출하지 않습니다. 순환 상태나 무관한 getter가 있는 class 인스턴스와 plain object도 identity, receiver, 가변 상태를 유지한 채 HTTP dispatch에서 사용할 수 있습니다. Controller/DTO constructor와 `documentTransform`은 원래 함수 참조를 유지합니다. 이 경계는 문서 데이터의 순환 참조 지원을 추가하거나 HTTP의 불변 descriptor, route, metadata container를 바꾸지 않습니다.

### Async 등록과 옵션
title/version/source 설정이 DI나 async setup에서 나오는 경우 `OpenApiModule.forRootAsync(...)`를 사용합니다. 등록 시점의 `documentPath`와 `uiPath`는 `inject`, `useFactory` 옆에 두고, factory에서는 `sources`, `descriptors`, `securitySchemes`, `extraModels`, `defaultErrorResponsesPolicy`, `documentTransform`, `ui`, `swaggerUiAssets`를 반환합니다. `defaultErrorResponsesPolicy`는 기본적으로 표준 error response와 `ErrorResponse` schema를 주입하며, `documentTransform`은 문서 생성 뒤 제공되기 전에 실행됩니다.

### NestJS 마이그레이션 계약 차이
생성 문서는 NestJS Swagger와 일대일 호환 계층이 아닙니다. fluo는 기본적으로 명시적으로 선언한 응답을 대체하지 않으면서 `400`, `401`, `403`, `404`, `500` 응답과 공용 `ErrorResponse` schema를 추가합니다. 클라이언트를 다시 생성하기 전에 생성된 error contract를 검증하고, legacy 문서에 이 기본 응답이 들어가면 안 되는 경우 `defaultErrorResponsesPolicy: 'omit'`을 설정하세요.

기본 `ErrorResponse`의 `error.details[].source`는 선택 사항입니다. 값이 있으면 `MetadataSource`의 `path`, `query`, `header`, `cookie`, `body`, `files` 중 하나입니다. `files`는 업로드한 파일의 검증 오류를 나타내며, 요청 본문의 파일 스키마를 자동으로 추론한다는 뜻은 아닙니다.

fluo는 controller tag, handler name, HTTP method, normalized path에서 각 `operationId`를 결정론적으로 만듭니다. 충돌에는 숫자 suffix가 붙습니다. 생성된 client가 legacy identifier에 의존한다면 문서를 제공하기 전에 `documentTransform`에서 생성된 operation ID를 변경하고, 변환된 문서를 client generator로 검증하세요.

`forRootAsync(...)`에서는 `documentPath`와 `uiPath`의 route가 `useFactory(...)`가 resolve되기 전에 compile되므로 두 값은 바깥 registration option입니다. 이 path들은 `inject`와 `useFactory` 옆에 두고 factory에서는 document configuration만 반환하세요. factory가 반환한 path로는 이미 등록된 route를 다시 구성할 수 없습니다.

## 공개 API

- `OpenApiModule`: OpenAPI 통합을 위한 메인 엔트리 포인트.
- `ApiTag`, `ApiOperation`, `ApiResponse`: 문서화 데코레이터.
- `ApiBody`, `ApiParam`, `ApiQuery`, `ApiHeader`, `ApiCookie`: 요청 본문 및 파라미터 문서화 데코레이터입니다. `ApiBody` metadata는 추론된 content에 추가되고 명시적 body `content`는 이를 대체합니다.
- `ApiBearerAuth`, `ApiSecurity`: 보안 요구사항 데코레이터.
- `ApiExcludeEndpoint`: 특정 핸들러를 문서화에서 제외.
- `ApiOperationOptions`, `ApiResponseOptions`, `ApiParameterOptions`, `ApiBodyOptions`: `@ApiOperation(...)`, `@ApiResponse(...)`, `@ApiParam(...)`, `@ApiQuery(...)`, `@ApiHeader(...)`, `@ApiCookie(...)`, `@ApiBody(...)`가 받는 데코레이터 옵션 타입.
- `OpenApiDocumentBuilder`: 프로그래밍 방식 offline 문서 builder; `OpenApiDocumentBuilder.build(options)`를 호출합니다.
- `getControllerTags`, `getMethodApiMetadata`: 고급 테스트와 통합 tooling을 위한 metadata reader.
- `OpenApiModuleOptions`, `OpenApiAsyncModuleOptions`, `OpenApiRouteOptions`, `OpenApiSwaggerUiAssetsOptions`, `OpenApiDocumentBuilderOptions`, `DefaultErrorResponsesPolicy`: module과 builder integration을 위한 option type.
- `OpenApiDocument`, `OpenApiSecuritySchemeObject` 및 관련 OpenAPI shape type: 테스트, tooling, integration을 위한 typed document surface.
- `OpenApiSchemaObject`: 명시적 `@ApiBody(...)` 및 `@ApiResponse(...)` 스키마를 위한 타입화된 스키마 표면입니다. OpenAPI 3.1 조합(`allOf`, `oneOf`, `anyOf`), null union, finite exclusive bound, 객체/배열 제약, examples/defaults, 읽기/쓰기/Deprecated 주석을 포함합니다. Legacy `nullable`과 boolean exclusive bound는 거부됩니다.

## 관련 패키지

- `@fluojs/core`: 공유 메타데이터 유틸리티.
- `@fluojs/http`: 컨트롤러 및 라우팅 통합.
- `@fluojs/validation`: DTO를 통한 스키마 및 모델 생성.

## 예제 소스

- `packages/openapi/src/openapi-module.test.ts`: 통합 테스트 및 사용 예제.
- `packages/openapi/src/openapi-module-routes.test.ts`: 기본/custom/multi-document/route-collision 예제.
- `packages/openapi/src/schema-builder.test.ts`: 문서 builder와 schema generation 예제.

## 3.0 마이그레이션

- `buildOpenApiDocument(options)`를 `OpenApiDocumentBuilder.build(options)`로, `BuildOpenApiDocumentOptions`를 `OpenApiDocumentBuilderOptions`로 바꾸세요.
- `OpenApiHandlerRegistry`를 제거하고 builder 또는 `OpenApiModule`에 `sources`와 `descriptors`를 직접 전달하세요.
- object-only `@ApiResponse({ status, ...options })`를 사용하세요.
- `@ApiBody({ schema })`를 `@ApiBody({ content: { 'application/json': { schema } } })`로 바꾸세요.
- `nullable`은 null type union 또는 `anyOf`로, boolean exclusive bound는 finite numeric 값으로 바꾸세요.
