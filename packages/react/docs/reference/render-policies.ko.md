# Render Policy Decorators

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./render-policies.md)

React router class 또는 `@Path(...)` method 하나에 route-local composition이 필요하지만 application은
하나의 `renderPage` callback을 유지해야 할 때 `@PageLayout(...)`, `@SuspenseFallback(...)`,
`@PageMetadata(...)`를 사용하세요. Layout과 fallback decorator는 미리 생성한 JSX element가 아니라
component reference를 받고, `PageMetadata`는 synchronous request-aware factory를 받습니다. Metadata는 HTTP
matching 이후 resolve되어 application page renderer에만 전달되며 path, matching precedence, param, error,
not-found behavior를 변경하지 않습니다.

```tsx
import { Suspense, createElement, type ReactElement } from 'react';
import {
  PageLayout,
  PageMetadata,
  Path,
  ReactModule,
  Router,
  SuspenseFallback,
  createReactPageMetadataElements,
  createReactServerEntry,
  resolveReactPageMetadata,
  type ReactPageLayoutProps,
  type ReactPageRenderer,
  type ReactSuspenseFallbackProps,
} from '@fluojs/react';

function ShopLayout({ children, context }: ReactPageLayoutProps) {
  return <section data-request-path={context.request.path}>{children}</section>;
}

function ProductFallback({ context }: ReactSuspenseFallbackProps) {
  return <p>Loading {context.request.params.id}…</p>;
}

const renderPage: ReactPageRenderer = (page, context, policies) => {
  const metadata = resolveReactPageMetadata(policies, context);
  const pageBoundary = policies.suspenseFallback === undefined
    ? page
    : createElement(Suspense, {
        fallback: createElement(policies.suspenseFallback, { context }),
      }, page);
  const composedPage = policies.layouts.reduceRight<ReactElement>(
    (children, Layout) => createElement(Layout, { children, context }),
    pageBoundary,
  );

  return createReactServerEntry(
    <html lang="ko">
      <head>{createReactPageMetadataElements(metadata)}</head>
      <body>{composedPage}</body>
    </html>,
  );
};

@PageLayout(ShopLayout)
@Router('/products')
class ProductRouter {
  @PageMetadata(({ request }) => ({
    meta: [{ content: `Product ${request.params.id}`, name: 'description' }],
    title: `Product ${request.params.id}`,
  }))
  @SuspenseFallback(ProductFallback)
  @Path('/:id')
  show() {
    return <ProductPage />;
  }
}

ReactModule.forRoot({ controllers: [ProductRouter], renderPage });
```

Resolved layout은 outermost에서 innermost 순서로 base class, derived class, base method, derived method를
따릅니다. Layout은 inheritance 전체에서 compose됩니다. 가장 가까운 fallback이 우선하므로 method
fallback은 class fallback을 대체하고 derived declaration은 base declaration을 대체합니다. Class 또는
method site는 각 policy kind를 한 번만 선언할 수 있으며 같은 site의 duplicate는 bootstrap 중 실패합니다.

Metadata factory는 같은 broad-to-specific class/method order를 사용합니다. 가장 가까운 defined title이
우선합니다. Later `<meta>` descriptor는 같은 `name` 또는 `property` identity의 earlier descriptor를
대체하고, later `<link>` descriptor는 정확히 같은 `rel`과 `href` pair를 대체합니다. 관련 없는 descriptor는
declaration order를 유지합니다. `resolveReactPageMetadata(...)`는 freeze된 bounded snapshot을 반환하고,
`createReactPageMetadataElements(...)`는 ordinary React title, meta, link element를 만들어 text와 attribute
escaping을 React에 맡깁니다. 두 helper 모두 Vite asset을 discover하거나 script tag를 만들거나 raw HTML을
허용하거나 임의 inline data를 serialize하지 않습니다.

`ReactRenderContext`는 활성 request-scope `container`를 포함합니다. Policy component는 이 context를
명시적인 prop으로 받지만 fluo가 React component를 DI로 instantiate하거나 token을 대신 resolve하지는
않습니다. `renderPage` 없는 policy, `@Router(...)` 밖의 class policy, `@Path(...)` 밖의 method policy는
`ReactRenderPolicyConfigurationError`와 `REACT_RENDER_POLICY_DIAGNOSTIC_CODES`의 stable value로
bootstrap을 실패시킵니다.

Metadata factory는 active `request`, optional `requestId`, handler 및 renderer와 같은 request-scope
`container` identity를 가진 `ReactPageMetadataContext`를 받습니다. 이 context는 의도적으로 `response`를
제외하므로 metadata가 status, header, commit timing을 바꿀 수 없습니다. fluo는 factory를 DI로
instantiate하거나 token을 대신 resolve하지 않습니다. Async data는 page composition 전에 matched HTTP
handler에서 load해야 하며 metadata factory는 synchronous로 유지됩니다.

`@SuspenseFallback(...)`은 SSR 중 suspend하는 descendant를 위한 ordinary React Suspense fallback을
제공합니다. Handler `await`, effect, event handler, native form submission, full-document/client navigation
pending state는 관찰하지 않습니다. HTTP pipeline error, not-found/404 response, pre-commit shell failure,
request abort, post-shell recoverable error는 기존의 별도 phase를 유지합니다. 전체 ordering, inheritance,
duplicate, phase 결정은 [React render policy decorator decision](../../../../docs/architecture/react-render-policy-decorators.ko.md)에
기록되어 있습니다. 후속 [React page render policy decision](../../../../docs/architecture/react-page-render-policies.ko.md)은
metadata를 채택하지만 generic error-presentation decorator와 page-local not-found presentation은 거부합니다.
HTTP pipeline failure, shell failure, post-shell recoverable error, request abort, client React error, unmatched
route, handler-thrown `NotFoundException` outcome은 기존 owner를 유지합니다. Placeholder error 또는
not-found export는 제공하지 않습니다.
