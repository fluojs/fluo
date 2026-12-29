# Bootstrap-Resolved Page Catalog

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./page-catalog.md)

Tooling에서 React page의 read-only 목록이 필요하면 HTTP handler compilation 이후
`createReactPageCatalog(...)`를 사용합니다. `createHandlerMapping(...)` 또는
`app.dispatcher.describeRoutes()`가 제공하는 authoritative `HandlerDescriptor[]`를 넘기세요. 결과에는
`@Router(...)`와 `@Path(...)` marker를 모두 가진 handler만 descriptor registration order로 포함됩니다.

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

`getReactRouterMetadata(...)`와 `getReactPathMetadata(...)`는 router base path, relative page path,
React option처럼 decorator site에 작성된 static 값을 노출합니다. Catalog는 다릅니다. Method, path,
version, params, module, router, handler field는 bootstrap-resolved HTTP descriptor에서 project되므로
controller composition과 URI versioning이 이미 반영되어 있습니다. 반환 array, entry, `params` array는
모두 freeze된 defensive snapshot입니다.

Catalog 생성은 관찰 전용입니다. HTTP matcher를 호출하거나 대체하지 않으며 route conflict detection,
request dispatch, not-found behavior, non-React handler에 관여하지 않습니다. Route tree, client manifest,
relative-route model, prefetch layer, cache도 만들지 않습니다.
