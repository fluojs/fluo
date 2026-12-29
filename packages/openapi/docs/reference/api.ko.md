# 공개 API

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./api.md)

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
