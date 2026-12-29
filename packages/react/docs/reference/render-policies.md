# Render Policy Decorators

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./render-policies.ko.md)

Use `@PageLayout(...)`, `@SuspenseFallback(...)`, and `@PageMetadata(...)` when one React router
class or `@Path(...)` method needs route-local composition while the application keeps one
`renderPage` callback. Layout and fallback decorators accept component references, not pre-created
JSX elements. `PageMetadata` accepts a synchronous request-aware factory. Their metadata is resolved
after HTTP matching and passed only to the application page renderer; it never changes paths,
matching precedence, params, errors, or not-found behavior.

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
    <html lang="en">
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

Resolved layouts are ordered outermost to innermost: base class, derived class, base method, then
derived method. Layouts compose across inheritance. The nearest fallback wins, so a method fallback
overrides a class fallback and a derived declaration overrides a base declaration. A class or method
site may declare each policy kind once; same-site duplicates fail during bootstrap.

Metadata factories use the same broad-to-specific class and method order. The nearest defined title
wins. Later `<meta>` descriptors replace earlier descriptors with the same `name` or `property`
identity, and later `<link>` descriptors replace the same exact `rel` plus `href` pair. Unrelated
descriptors preserve declaration order. `resolveReactPageMetadata(...)` returns a frozen bounded
snapshot, and `createReactPageMetadataElements(...)` creates ordinary React title, meta, and link
elements so React owns text and attribute escaping. Neither helper discovers Vite assets, creates
script tags, accepts raw HTML, or serializes arbitrary inline data.

`ReactRenderContext` includes the active request-scope `container`. Policy components receive that
context as an explicit prop, but fluo does not instantiate React components through DI or resolve
tokens on their behalf. A policy without `renderPage`, a class policy outside `@Router(...)`, or a
method policy outside `@Path(...)` fails bootstrap with `ReactRenderPolicyConfigurationError` and a
stable value from `REACT_RENDER_POLICY_DIAGNOSTIC_CODES`.

Metadata factories receive `ReactPageMetadataContext`: the active `request`, optional `requestId`,
and the same request-scope `container` identity as the handler and renderer. The context intentionally
omits `response`, so metadata cannot change status, headers, or commit timing. fluo does not instantiate
factories through DI or resolve tokens for them. Load asynchronous data through the matched HTTP
handler before page composition; metadata factories remain synchronous.

`@SuspenseFallback(...)` supplies an ordinary React Suspense fallback for descendants that suspend
during SSR. It does not observe handler `await`, effects, event handlers, native form submission, or
full-document/client navigation pending state. HTTP pipeline errors, not-found/404 responses,
pre-commit shell failures, request aborts, and post-shell recoverable errors keep their separate
existing phases. The complete ordering, inheritance, duplicate, and phase decision is recorded in
the [React render policy decorator decision](../../../../docs/architecture/react-render-policy-decorators.md).
The follow-up [React page render policy decision](../../../../docs/architecture/react-page-render-policies.md)
accepts metadata but rejects a generic error-presentation decorator and page-local not-found
presentation. HTTP pipeline failures, shell failures, post-shell recoverable errors, request aborts,
client React errors, unmatched routes, and handler-thrown `NotFoundException` outcomes retain their
existing owners. No placeholder error or not-found export is provided.
