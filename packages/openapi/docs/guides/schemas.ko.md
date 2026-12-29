# 통합 DTO 스키마

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./schemas.md)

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

## OpenAPI 3.1 배타적 경계
`OpenApiSchemaObject`는 유한한 숫자 `minimum`, `maximum`, `exclusiveMinimum`,
`exclusiveMaximum` 값을 받습니다. `documentTransform` 이후를 포함한 최종
schema 검증은 비유한 수치 경계와 음이 아닌 정수가 아닌 길이/크기 경계를
거부합니다. 이는 추론되거나 명시된 OpenAPI schema에 대한 제한이며
runtime validator 설정을 제한하지 않습니다. Legacy boolean
`exclusiveMinimum` 및 `exclusiveMaximum` 입력은 untyped
`documentTransform`이 넣은 경우를 포함해 거부됩니다.

## OpenAPI 3.1 Nullable 스키마
`OpenApiSchemaObject`는 legacy `nullable`을 거부합니다. `['string', 'null']` 같은 `type` union 또는 `{ type: 'null' }`을 포함한 `anyOf`를 사용하세요. 이 OpenAPI 3.1 형식은 `documentTransform` 뒤에도 보존됩니다.

<!-- fluo:openapi-31-rejection: legacy-nullable-and-boolean-exclusive-bounds-rejected -->
