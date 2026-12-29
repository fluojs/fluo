# Application Page Renderer

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./page-rendering.ko.md)

Register one application-owned `renderPage` callback when every page should share the same document
shell, providers, hydration assets, route snapshot wiring, and recoverable-render policy. The callback
implements `ReactPageRenderer`, receives one `ReactElement` plus the active `ReactRenderContext`, and
must return `ReactServerEntry`. `ReactModule.forRoot(...)` registers and exports it through
`REACT_PAGE_RENDERER`, so routers can inject the callback without creating a second response path.

```tsx
import { Module } from '@fluojs/core';
import {
  Path,
  ReactModule,
  Router,
  createReactServerEntry,
  type ReactPageRenderer,
  type ReactRenderContext,
} from '@fluojs/react';
import {
  ReactClientRouterProvider,
  createReactRouteSnapshot,
} from '@fluojs/react/client';

const hydrationOptions = {
  assetMap: { 'client.js': '/assets/client.123.js' },
  bootstrapModules: ['/assets/client.123.js'],
} as const;

const renderPage: ReactPageRenderer = (page, context) => {
  const initialSnapshot = createReactRouteSnapshot({
    params: context.request.params,
    url: context.request.url,
  });

  return createReactServerEntry(
    <html lang="en">
      <body>
        <ReactClientRouterProvider initialSnapshot={initialSnapshot}>
          {page}
        </ReactClientRouterProvider>
      </body>
    </html>,
    hydrationOptions,
  );
};

@Router('/products')
class ProductRouter {
  @Path('/:id')
  show(_input: undefined, context: ReactRenderContext) {
    return <main>Product {context.request.params.id}</main>;
  }
}

@Module({
  imports: [ReactModule.forRoot({ controllers: [ProductRouter], renderPage })],
})
class AppModule {}
```

The root package does not import `@fluojs/react/client` or `@fluojs/react/vite`. Applications may
compose client helpers explicitly as above and may close over hydration options produced from an
already-loaded manifest by `createReactViteAssetManifest(...)`. The renderer does not discover
manifests, generate bundles, match routes, or bypass DTO binding, middleware, guards, interceptors,
request scopes, abort propagation, shell failure handling, or recoverable streaming behavior.

When `renderPage` is configured, the final value from an `@Path(...)` request is passed to that
callback only when React `isValidElement(...)` recognizes it as one `ReactElement`. Plain objects,
strings, arrays, `null`, and other ordinary values keep the normal HTTP response path. Explicit
`ReactServerEntry` values remain unchanged and do not pass through the configured callback. The
`REACT_PAGE_RENDERER` token remains available when another application provider needs to invoke the
same renderer explicitly.

Returning a `ReactElement` without configuring `renderPage` fails before response commit with
`ReactSsrDiagnosticError`, code `react-ssr-missing-page-renderer`, and an actionable message. Configure
`ReactModule.forRoot({ ..., renderPage })` or return `createReactServerEntry(...)` explicitly.
