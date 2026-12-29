# Public API

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./api.ko.md)

- `OpenApiModule`: Main entry point for OpenAPI integration.
- `ApiTag`, `ApiOperation`, `ApiResponse`: Documentation decorators.
- `ApiBody`, `ApiParam`, `ApiQuery`, `ApiHeader`, `ApiCookie`: Request-body and parameter documentation decorators; `ApiBody` metadata augments inferred content, while explicit body `content` replaces it.
- `ApiBearerAuth`, `ApiSecurity`: Security requirement decorators.
- `ApiExcludeEndpoint`: Omit specific handlers from documentation.
- `ApiOperationOptions`, `ApiResponseOptions`, `ApiParameterOptions`, `ApiBodyOptions`: Decorator option types accepted by `@ApiOperation(...)`, `@ApiResponse(...)`, `@ApiParam(...)`, `@ApiQuery(...)`, `@ApiHeader(...)`, `@ApiCookie(...)`, and `@ApiBody(...)`.
- `OpenApiDocumentBuilder`: Programmatic offline document builder; call `OpenApiDocumentBuilder.build(options)`.
- `getControllerTags`, `getMethodApiMetadata`: Metadata readers for advanced tests and integration tooling.
- `OpenApiModuleOptions`, `OpenApiAsyncModuleOptions`, `OpenApiRouteOptions`, `OpenApiSwaggerUiAssetsOptions`, `OpenApiDocumentBuilderOptions`, `DefaultErrorResponsesPolicy`: Option types for module and builder integrations.
- `OpenApiDocument`, `OpenApiSecuritySchemeObject`, and related OpenAPI shape types: Typed document surface for tests, tooling, and integrations.
- `OpenApiSchemaObject`: Typed schema surface for explicit `@ApiBody(...)` and `@ApiResponse(...)` schemas, including OpenAPI 3.1 composition (`allOf`, `oneOf`, `anyOf`), null unions, finite exclusive bounds, object/array constraints, examples/defaults, and read/write/deprecated annotations. Legacy `nullable` and boolean exclusive bounds are rejected.
