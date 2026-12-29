# Bootstrap-Resolved Page Catalog

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./page-catalog.ko.md)

Use `createReactPageCatalog(...)` after HTTP handler compilation when tooling needs a read-only list
of React pages. Pass the authoritative `HandlerDescriptor[]` from `createHandlerMapping(...)` or
`app.dispatcher.describeRoutes()`. The result contains only handlers marked by both `@Router(...)`
and `@Path(...)`, in descriptor registration order.

```ts
import { createHandlerMapping } from '@fluojs/http';
import { createReactPageCatalog } from '@fluojs/react';

const mapping = createHandlerMapping([{ controllerToken: ProductRouter }]);
const pages = createReactPageCatalog(mapping.descriptors);

console.log(pages[0]);
// {
//   kind: 'react-page', method: 'GET', path: '/v2/products/:productId',
//   version: '2', params: ['productId'], router: 'ProductRouter', handler: 'show'
// }
```

`getReactRouterMetadata(...)` and `getReactPathMetadata(...)` expose static values authored at the
decorator sites, such as the router base path, relative page path, and React options. The catalog is
different: its method, path, version, params, module, router, and handler fields are projected from
bootstrap-resolved HTTP descriptors, so controller composition and URI versioning are already
reflected. The returned array, entries, and `params` arrays are frozen defensive snapshots.

Catalog construction is observational only. It never calls or replaces the HTTP matcher and has no
role in route conflict detection, request dispatch, not-found behavior, or non-React handlers. It
does not create a route tree, client manifest, relative-route model, prefetch layer, or cache.
