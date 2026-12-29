# Deterministic Swagger UI Assets

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./swagger-ui.ko.md)

When `ui: true` is enabled, the generated `/docs` page references an exact `swagger-ui-dist` asset version so release behavior stays deterministic across package updates. If your deployment requires self-hosted assets for offline or CSP-controlled environments, set `swaggerUiAssets.cssUrl` and `swaggerUiAssets.jsBundleUrl`; the generated HTML escapes those URLs and does not expose the Swagger UI instance on `window.ui`.

## Configurable Document Routes
Each `OpenApiModule` registration serves JSON at `documentPath` and reserves its Swagger UI route at `uiPath`. The defaults remain `/openapi.json` and `/docs`, so existing applications do not need configuration changes. Set both paths when one application imports multiple OpenAPI modules:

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

Paths follow the `@fluojs/http` route grammar and normalize duplicate or trailing slashes. Route collisions do not use document-descriptor precedence: if two normalized `GET` routes collide—between JSON and UI paths, separate OpenAPI modules, or another application controller—application bootstrap fails with `RouteConflictError`. The UI route remains reserved when `ui` is false so the configured endpoint can return the documented `Swagger UI is disabled.` not-found response.

Both static `uiPath` routes and dynamic routes with full-segment `:param` placeholders link to that registration's static `documentPath`. For example, `uiPath: '/docs/:audience'` with `documentPath: '/spec/audiences.json'` makes `/docs/public` and `/docs/admin` use the same JSON document. Under `globalPrefix: '/api/v1'`, `/api/v1/docs/public` and its trailing-slash variant both link to `/api/v1/spec/audiences.json`, preserving the prefix exactly once. The same rule applies to `uiPath: '/'`. When a prefix is active, the unprefixed JSON path still returns 404. The UI does not infer values for `documentPath` parameters. See the [OpenAPI generation contract](../../../../docs/architecture/openapi.md#output-surface) for verification boundaries.
