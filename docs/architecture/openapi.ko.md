# OpenAPI 생성 계약

<p><a href="./openapi.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 문서는 `@fluojs/openapi`가 구현하는 현재 OpenAPI 문서 생성 계약을 정의합니다.
breaking API 교체는 짝을 이루는 [OpenAPI 3 마이그레이션 가이드](./openapi-migration.ko.md)를 참고하세요.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->

## 모듈 등록 규칙

| 규칙 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 모듈 진입점 | 애플리케이션은 `OpenApiModule.forRoot(options)` 또는 `OpenApiModule.forRootAsync(options)`로 OpenAPI를 등록합니다. | `packages/openapi/src/openapi-module.ts` |
| 필수 옵션 | 옵션 프로바이더는 반드시 `title`과 `version`을 해석해야 합니다. 둘 중 하나라도 없으면 모듈 설정이 실패합니다. `sources`와 `descriptors`는 값으로는 선택 사항이지만, 둘 다 생략하면 module이 application graph를 scan하지 않으므로 문서화된 operation이 생성되지 않습니다. | `packages/openapi/src/openapi-module.ts` |
| 핸들러 포함 경계 | 이 모듈은 `sources`와 `descriptors`에서만 HTTP 핸들러를 포함합니다. `@Module({ controllers: [...] })`만으로는 핸들러를 자동 추론하지 않습니다. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/README.md` |
| 소스 합성과 충돌 | 두 입력을 모두 제공하면 `sources`에서 발견한 descriptor를 먼저, explicit `descriptors`를 나중에 합성합니다. 같은 OpenAPI path/method operation이 중복되면 나중 descriptor가 우선하므로 explicit descriptor가 discovered source operation을 덮어씁니다. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/openapi-module.test.ts` |
| 노출 경로 | 각 runtime module은 `documentPath`(기본 `/openapi.json`)에서 JSON을 제공하고 `uiPath`(기본 `/docs`)를 예약합니다. Swagger UI는 opt-in이며, UI route는 `ui: true`일 때만 페이지를 제공하고 그 외에는 `NotFoundException`을 던집니다. | `packages/openapi/src/openapi-module.ts` |
| Async route option | `forRootAsync(...)`의 `documentPath`와 `uiPath`는 injected document-options factory가 resolve되기 전에 route가 compile되므로 outer registration에서 받습니다. | `packages/openapi/src/openapi-module.ts` |
| Runtime route 충돌 | Document/UI path는 일반 HTTP path normalization을 사용합니다. 한 registration 내부, 여러 OpenAPI registration 사이, 또는 다른 application controller와 정규화된 `GET` route가 중복되면 bootstrap이 `RouteConflictError`로 실패합니다. Runtime route에는 OpenAPI descriptor의 later-wins precedence가 적용되지 않습니다. | `packages/openapi/src/openapi-module.ts`, `packages/http/src/mapping.ts`, `packages/openapi/src/openapi-module-routes.test.ts` |

## 메타데이터 소스

| 소스 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| 기본 문서 버전 | `OpenApiDocumentBuilder.build(...)`는 항상 `openapi: '3.1.0'`을 생성합니다. | `packages/openapi/src/schema-builder.ts` |
| HTTP 라우트 메타데이터 | 경로, HTTP 메서드, 핸들러 이름, 해석된 URI 버전 경로는 fluo HTTP handler descriptor에서 옵니다. Express 스타일 `:id` 경로 세그먼트는 최종 문서에서 `{id}`로 변환됩니다. | `packages/openapi/src/schema-builder.ts` |
| Descriptor method 검증 | Descriptor operation은 fluo가 작성할 수 있는 OpenAPI Path Item method인 `GET`, `PUT`, `POST`, `DELETE`, `OPTIONS`, `HEAD`, `PATCH`, `TRACE`로 제한됩니다. Runtime 전용 `ALL` 및 향후 또는 custom unsupported method는 operation을 생성하기 전에 문서 생성을 실패시킵니다. | `packages/openapi/src/path-item.ts`, `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/path-item.test.ts` |
| 컨트롤러 태그 | `@ApiTag(...)`가 컨트롤러 태그를 정의합니다. 없으면 컨트롤러 클래스 이름이 기본 태그가 됩니다. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| 오퍼레이션 메타데이터 | `@ApiOperation(...)`는 핸들러별 `summary`, `description`, `deprecated` 플래그를 저장합니다. | `packages/openapi/src/decorators.ts` |
| 응답 메타데이터 | `@ApiResponse(...)`는 명시적 status/description/schema/type 메타데이터를 저장합니다. DTO `type` 값은 component schema reference로 변환됩니다. Handler 반환값과 TypeScript 반환 타입은 검사하지 않습니다. `@ApiResponse(...)`가 없으면 builder는 추론된 response schema가 아니라 method-derived 또는 `@HttpCode(...)` success status와 `OK` description만 생성합니다. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| 파라미터 및 body 메타데이터 | `@ApiParam(...)`, `@ApiQuery(...)`, `@ApiHeader(...)`, `@ApiCookie(...)`는 명시적 parameter metadata를 제공합니다. `@ApiBody(...)`의 description 및 required 여부(`required: false` 포함)는 DTO에서 추론한 request content에 추가되고 명시적 `content`는 추론된 content를 대체합니다. 추론하거나 명시한 content가 없으면 metadata만으로 `requestBody`를 생성하지 않습니다. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/schema-builder.ts` |
| DTO 스키마 생성 | DTO 스키마는 `getDtoBindingSchema(...)`와 `getDtoValidationSchema(...)`를 통한 바인딩/검증 메타데이터에서 파생되며, `components.schemas`로 출력됩니다. Request-body property와 required entry는 symbol 기반 필드를 포함해 명시적 `@FromBody(...)` source key를 사용하고, override가 없으면 DTO property name을 사용합니다. 같은 DTO를 request model로 쓰더라도 response 및 extra-model schema는 DTO property name을 유지합니다. `Length`/`MinLength`/`MaxLength`, array size rule, `IsIn`/`IsEnum`은 가장 강한 bound 또는 enum intersection으로 결정적으로 결합되고, `ValidateNested(..., { each: true })`는 validation traversal을 바꾸지 않고 array schema를 선택합니다. | `packages/openapi/src/schema-builder.ts`, `packages/http/src/adapters/dto-binding-plan.ts` |
| Schema 경계와 null | 수치, 길이, 크기 규칙은 해당 타입을 추론하고 가장 강한 경계를 결합합니다. 적용 가능한 `each: true` 규칙은 명확한 배열의 원소를 바깥 크기와 독립적으로 설명합니다. Null-only enum은 null 타입을 사용하고 혼합 JSON primitive enum은 값을 보존하되 runtime missing-value 동작이나 required 여부를 바꾸지 않습니다. 최종 schema는 유한한 inclusive/exclusive 수치 경계와 음이 아닌 정수 길이/크기 경계만 허용합니다. 명시적 null union/`anyOf`는 보존되며 legacy `nullable`과 boolean exclusive 형식은 `documentTransform` 뒤에도 결정적으로 실패합니다. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/schema-bounds.ts`, `packages/openapi/src/schema-builder.test.ts`, `packages/openapi/src/schema-bounds.test.ts` |
| 비본문 nested parameter 투영 | DTO에서 추론한 `query`/`header`/`path`/`cookie`의 단일·반복·합성 nested target은 scalar string으로 표현됩니다. `{ each: true }`가 scalar form보다 우선하며 `query`/`header`에서는 string item과 적용 가능한 size bound를 가진 array, `path`/`cookie`에서는 string이 됩니다. 비본문 metadata만으로 model 또는 합성 component를 등록하지 않습니다. Transport alias, optional non-path field, 항상 required인 path, 명시적 parameter override와 최종 transform 권한은 유지됩니다. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/schema-builder.test.ts`, `packages/openapi/src/openapi-module.test.ts` |
| Schema 경계와 null | `OpenApiSchemaObject`는 finite numeric exclusive bound와 명시적 null union/`anyOf`만 허용합니다. Legacy `nullable`과 boolean exclusive 형식은 `documentTransform` 뒤에도 결정적으로 실패합니다. | `packages/openapi/src/schema-bounds.ts`, `packages/openapi/src/openapi-document-builder.test.ts` |
| 보안 메타데이터 | `@ApiBearerAuth()`와 `@ApiSecurity(name, scopes?)`는 operation 수준 보안 요구사항을 추가합니다. `securitySchemes` 옵션은 `components.securitySchemes`를 채웁니다. | `packages/openapi/src/decorators.ts`, `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts` |

`ValidateNested`는 direct DTO class, DTO class를 반환하는 일반 function factory,
arrow factory를 같은 target으로 해석합니다. Factory 해석은 decorator와 module
등록 시점에서 문서 build 또는 module bootstrap까지 미루므로 forward reference를
지원합니다. Schema 생성은 factory를 `new` 없이 호출하며 DTO constructor와
initializer를 실행하지 않습니다. Factory 호출 횟수는 한 번으로 보장하지 않습니다.
세 형식이 같은 constructor를 가리키면 단일 component reference로 중복 제거합니다.
실행 근거는 `packages/openapi/src/nested-dto-resolution.test.ts`와
`packages/openapi/src/openapi-module.test.ts`에 있습니다.

구조화된 body와 model component에서 하나의 property에 서로 다른
`ValidateNested` target이 있으면 child 선언 필드를
합집합으로 합성하고 모든 target의 제약과 required entry를 유지합니다.
합성 schema는 합집합 밖의 필드를 거부합니다. 합성 전용 component variant를
사용하므로 독립 request, response 및 extra-model component는
`additionalProperties: false`를 유지하며 단일 target reference의 기존 의미도
보존합니다. 반복·공유·재귀 모델은 해석 가능한 component reference를 유지하고,
합성 문맥의 허용 필드가 독립 schema로 누출되지 않습니다. 이 projection 규칙은
validation 및 HTTP admission 계약을 보존합니다. 실행 근거는
`packages/openapi/src/schema-builder.test.ts`이며 runtime admission은
`packages/validation/src/intersection-nested-rules.test.ts`로 확인합니다.

비본문 parameter 투영은 offline builder와 두 runtime 등록 방식의
`GET documentPath`에 동일하게 적용됩니다. 같은 모델이 body, response 또는
`extraModels`에서도 사용되면 구조화된 component와 해석 가능한 참조를
유지합니다. 기본 HTTP binder의 wire input, own-property lookup, converter
순서와 validation은 바뀌지 않습니다. JSON/deep-object parsing이나 자동 nested
materialization을 추가하지 않으며, application 소유 converter 또는 binder의
기존 사용 가능성도 제한하지 않습니다.

## Request DTO Projection

최상위 request projection은 transport 누락 계약을 따릅니다. 추론한
query/header/cookie parameter와 body required entry는 `@Optional()`이 설정하는
binding의 `optional === true`를 사용합니다. `@IsOptional()`만 붙이거나 initializer가
있거나 validation rule이 없어도 transport 누락이 허용되지 않습니다. Path parameter는
계속 필수입니다. 필수 body binding이 하나라도 있으면 body는 필수이며, body binding이
없는 DTO는 body를 추론하지 않습니다. Mixed-source body component는 다른 source와
최상위 validation-only field를 제외합니다.

Nested request의 properties, required entry 및 합성 필드 합집합은 object,
each-array item, 재귀 reference까지 binding alias를 사용합니다. Validation-only
nested field와 기존 required projection은 유지합니다. Nested materialization을
최상위 HTTP binding으로 재해석하지 않으며, validation의 null/undefined skip,
`IsDefined`, `ValidateIf`, constructor default, custom validator와 schema의 일반적인
동치를 보장하지 않습니다. Response 및 `extraModels`는 property name, required 여부와
closure를 유지합니다. 의미가 같으면 기존 component 이름을 유지하며, 자손에만 차이가
있어도 의미가 다르면 이름 충돌을 방지하는 variant를 사용합니다. 명시적 parameter
metadata, `ApiBody` augmentation/content replacement, 명시적 response schema 및
`documentTransform`은 runtime binding을 바꾸지 않고 기존 우선순위를 유지합니다.
두 registration mode의 HTTP 실행 근거는
`packages/openapi/src/openapi-module.test.ts`에 있습니다.

## Empty Decorator Options

`ApiOperation()`과 `ApiBody()`는 생략 또는 `undefined` options를 `{}`로 받습니다. 정의하지
않은 operation field는 생성 문서에 없습니다. 빈 body override는 DTO 추론을 보존하고 추론한
body가 없으면 `requestBody`를 만들지 않습니다. 빈 metadata도 stacking에서 같은 key를
덮어쓰고 defensive snapshot을 유지하므로 decorator 생략과 항상 같지는 않습니다. 타입 밖
`null`은 기존 decorator 적용 시 실패를 유지합니다. Status, tag, parameter name, security
scheme name은 필수입니다. [전체 기본값 조사](../reference/decorator-defaults.ko.md)와
`packages/openapi/src/decorator-defaults.test.ts`를 참고하세요.

## 출력 표면

| 표면 | 현재 계약 | 소스 기준 |
| --- | --- | --- |
| JSON 문서 | `GET documentPath`는 생성된 `OpenApiDocument`를 반환하며, `documentPath`의 기본값은 `/openapi.json`입니다. | `packages/openapi/src/openapi-module.ts` |
| Swagger UI | `ui: true`일 때 `GET uiPath`는 runtime global prefix 아래에서도 해당 module instance의 `documentPath`를 가리키는 HTML을 렌더링합니다. `uiPath`의 기본값은 `/docs`입니다. 기본 asset은 고정된 `swagger-ui-dist` 버전 `5.32.2`를 사용하며, self-hosted 또는 CSP-controlled deployment에서는 `swaggerUiAssets.cssUrl`과 `swaggerUiAssets.jsBundleUrl`로 URL을 교체할 수 있습니다. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/swagger-ui.ts` |
| 기본 오류 응답 | `defaultErrorResponsesPolicy`의 기본값은 `'inject'`입니다. `'omit'`으로 설정하면 builder가 프레임워크 기본 오류 응답을 추가하지 않을 수 있습니다. | `packages/openapi/src/schema-builder.ts`, `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/openapi-module.test.ts` |
| 추가 모델 | `extraModels`를 사용하면 핸들러에서 직접 발견되지 않는 DTO 생성자도 포함할 수 있습니다. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/schema-builder.ts` |
| 최종 변환 | `documentTransform(document)`는 생성된 문서를 노출 전에 다시 쓸 수 있습니다. Path Item은 OpenAPI 3.1 operation(`trace` 포함), fixed field(`$ref`, `summary`, `description`, `servers`, `parameters`), `x-*` extension을 기준으로 검증되며 알 수 없는 key는 생성을 실패시킵니다. 그 뒤 검증된 transform 결과에 배타적 경계 및 nullable 정규화를 실행합니다. | `packages/openapi/src/openapi-module.ts`, `packages/openapi/src/path-item.ts`, `packages/openapi/src/schema-bounds.ts` |

Swagger UI의 문서 URL 해석은 `forRoot`와 `forRootAsync`에 동일하게 적용됩니다.
정적 `uiPath`와 full-segment `:param` UI route는 모두 해당 등록의 정적
`documentPath`를 사용합니다. 예를 들어 `/docs/:audience`의 `/docs/public`과
`/docs/admin` 요청은 동일한 문서에 연결됩니다. UI 요청의 trailing slash는 결과를
바꾸지 않으며 `uiPath: '/'`도 지원합니다. 설정의 중복 slash와 trailing slash는
기존 HTTP 규칙으로 정규화하고, 허용된 literal segment의 정규식 특수문자와
`documentPath`의 `$&`는 치환 명령이 아닌 path 데이터로 취급합니다.
`documentPath` parameter의 값은 추론하지 않습니다.

`globalPrefix` 생략 또는 `'/'`는 prefix를 추가하지 않습니다. `/api`, `/api/v1`
및 중복·trailing slash가 있는 prefix는 정규화된 공개 prefix를 정확히 한 번
보존합니다. 예를 들어 `/api/v1/docs/public/`은 `/api/v1/spec/audiences.json`에
연결되며 prefix 없는 `/spec/audiences.json`은 계속 404입니다. 여러 등록은 각자의
문서에 연결됩니다. 실행 근거는 `packages/openapi/src/swagger-ui.test.ts`의 inline
script 실행, `packages/openapi/src/openapi-module.test.ts`의 Node HTTP adapter
요청 및 JSON 응답, `packages/openapi/src/openapi-module-routes.test.ts`의 등록별
경로·snapshot·충돌 검증입니다.

## 생성 경계

- `@ApiExcludeEndpoint()`는 생성된 `paths`에서 특정 핸들러를 제거하지만, 런타임 라우트 자체를 바꾸지는 않습니다.
- OpenAPI 생성은 descriptor 기반입니다. `sources`나 `descriptors`에 표현되지 않은 컨트롤러 또는 핸들러는 생성 문서 경계 밖입니다.
- `@All(...)`은 계속 `@fluojs/http` runtime matching 기능이며 하나의 OpenAPI operation으로 표현할 수 없습니다. 문서화할 동작은 explicit standard-method handler로 나누거나 catch-all descriptor를 OpenAPI 입력에서 제외하세요.
- Response 생성은 return-value-driven 방식이 아니라 metadata-driven 방식입니다. Client가 문서에서 response content를 확인해야 하면 `@ApiResponse(...)`에 `schema` 또는 `type`을 사용합니다.
- 이 패키지는 HTTP 표면만 문서화합니다. 비HTTP 전송에 대한 계약은 생성하지 않습니다.
- Swagger UI는 선택적이며 런타임에서 제공됩니다. UI 지원이 비활성화되어도 OpenAPI JSON 문서는 계속 제공됩니다.
- Swagger UI를 비활성화해도 `uiPath` 등록은 제거되지 않습니다. 해당 route는 계속 예약되며 명시적인 disabled-UI not-found response를 반환합니다.
- 이 패키지는 fluo 패키지의 명시적 메타데이터와 DTO 스키마 리더를 사용합니다.
