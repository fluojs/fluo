# 결정적인 Swagger UI 자산

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./swagger-ui.md)

`ui: true`를 활성화하면 생성되는 `/docs` 페이지는 정확한 `swagger-ui-dist` 버전의 자산을 참조하여 패키지 릴리스마다 동일한 동작을 유지합니다. 오프라인 또는 CSP 제어 환경에서 자체 호스팅 자산이 필요하면 `swaggerUiAssets.cssUrl`과 `swaggerUiAssets.jsBundleUrl`을 설정하세요. 생성된 HTML은 해당 URL을 이스케이프하며 Swagger UI 인스턴스를 `window.ui`에 노출하지 않습니다.

## 설정 가능한 문서 라우트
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

정적 `uiPath`와 full-segment `:param`을 포함하는 동적 `uiPath` 모두 해당 등록의 정적 `documentPath`에 연결됩니다. 예를 들어 `uiPath: '/docs/:audience'`, `documentPath: '/spec/audiences.json'`이면 `/docs/public`과 `/docs/admin`은 같은 JSON 문서를 사용합니다. `globalPrefix: '/api/v1'` 아래에서는 `/api/v1/docs/public`과 trailing slash 변형 모두 `/api/v1/spec/audiences.json`에 연결하며, prefix는 한 번만 보존됩니다. `uiPath: '/'`도 같은 규칙을 따릅니다. Prefix가 활성화되면 prefix 없는 JSON 경로는 계속 404입니다. UI는 `documentPath` parameter의 값을 추론하지 않습니다. [OpenAPI 생성 계약](../../../../docs/architecture/openapi.ko.md#출력-표면)에서 검증 경계를 확인할 수 있습니다.
