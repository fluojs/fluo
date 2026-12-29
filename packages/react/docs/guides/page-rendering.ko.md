# Application Page Renderer

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./page-rendering.md)

모든 page가 같은 document shell, provider, hydration asset, route snapshot wiring,
recoverable-render policy를 공유해야 한다면 application-owned `renderPage` callback 하나를 등록하세요.
Callback은 `ReactPageRenderer`를 구현하고 하나의 `ReactElement`와 활성 `ReactRenderContext`를 받아
`ReactServerEntry`를 반환해야 합니다. `ReactModule.forRoot(...)`는 callback을
`REACT_PAGE_RENDERER`로 등록하고 export하므로 router는 별도 response path를 만들지 않고 callback을
inject할 수 있습니다.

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
    <html lang="ko">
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

Root package는 `@fluojs/react/client`나 `@fluojs/react/vite`를 import하지 않습니다. 애플리케이션은 위와
같이 client helper를 명시적으로 compose할 수 있고, 이미 로드한 manifest를
`createReactViteAssetManifest(...)`로 처리해 얻은 hydration option을 callback closure에서 사용할 수
있습니다. Renderer는 manifest discovery, bundle generation, route matching을 수행하지 않으며 DTO
binding, middleware, guard, interceptor, request scope, abort propagation, shell failure handling,
recoverable streaming behavior를 우회하지 않습니다.

`renderPage`가 configured 상태라면 `@Path(...)` request의 최종 값 중 React
`isValidElement(...)`가 단일 `ReactElement`로 판별한 값만 callback에 전달합니다. Plain object, string,
array, `null`, 그 밖의 일반 값은 기존 HTTP response path를 유지합니다. 명시적인 `ReactServerEntry`는
그대로 유지되고 configured callback을 통과하지 않습니다. 다른 application provider가 같은 renderer를
명시적으로 호출해야 할 때는 `REACT_PAGE_RENDERER` token을 계속 사용할 수 있습니다.

`renderPage`를 설정하지 않고 `ReactElement`를 반환하면 response commit 전에
`ReactSsrDiagnosticError`가 발생합니다. Code는 `react-ssr-missing-page-renderer`이고 해결 방법을 포함한
message를 제공합니다. `ReactModule.forRoot({ ..., renderPage })`를 설정하거나
`createReactServerEntry(...)`를 명시적으로 반환하세요.
