# Native Form Mutations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./form-mutations.ko.md)

The same `useForm` also owns non-navigation work. Inside a component under the
existing provider, bind a real GET form:

```tsx
const search = useForm<{ q: string }>({
  id: 'song-search', action: '/catalog/background/search',
  mode: 'background', method: 'get', fields: { q: 'q' },
  allowDestination: () => false,
});
// Spread search.formProps on <form>; keep named input q and a submit button.
```

The application-owned HTTP handler returns ordinary `application/json` for the
explicit read request and HTML for native GET. Background POST uses the same
`ReactModule.formResult`, without automatically following `navigate`. Stable row
ids have independent latest-wins pending/results; live shell owners survive
navigation, while actual unmount, session change and provider rebind cancel old
ownership. `read` data stays `unknown` for authored fields; generated contracts
may add `decodeRead(unknown): Data`. Acknowledgements do not alter URL/history/head.
Confirmed writes share a fresh current-page HTTP approval, not a private query
cache. `saved` remains distinct from read failure and `retryRead()` never replays
POST. Redirects fail locally except explicit existing auth-policy exits.
Omitting mode/method keeps the navigation-oriented POST and busy-skipped default.
Run the official example or generated starter at `/catalog/background`; see the
owning [background contract](../../../../docs/contracts/react-progressive-forms.md#background-http-interactions).

The canonical `ReactModule.formResult` also accepts optional JSON `data` and an
explicit nonsecret `session: { epoch, reason: 'login' | 'logout' | 'permissions' }`.
Its literal options remain inferred. The negotiated saved acknowledgement stays
v1 and native success stays 303. A generated `ReactFormContract<Input, Data>`
supplies `fields` and `decodeSaved(value: unknown): Data`; pass it as `contract`
to the existing `useForm` instead of handwritten aliases and saved-data casts.
Do not pass `fields` alongside `contract`. A decoder must throw on malformed data,
which becomes `uncertain/protocol` before any asynchronous destination policy.
This shared runtime seam does not itself generate contracts or recover erased DTOs.

Use a native HTML form when a React page needs a mutation that remains functional before hydration or
with client JavaScript disabled. Submit to an ordinary `@Post(...)` route rather than creating a
React-owned action transport. The runnable `integration-apps/react-vite-ssr/` slice uses
`multipart/form-data`, which lets the browser provide the multipart boundary while the existing
adapter and `@RequestDto(...)` body-binding path materialize the fields.

```tsx
function ProductForm({ name, sku }: { readonly name: string; readonly sku: string }) {
  return (
    <form action={`/products/${encodeURIComponent(sku)}`} encType="multipart/form-data" method="post">
      <label htmlFor="product-name">Product name</label>
      <input defaultValue={name} id="product-name" minLength={3} name="name" required />
      <button type="submit">Save product</button>
    </form>
  );
}
```

The target remains a normal HTTP handler. DTO binding and validation run once at the request
boundary; module middleware, guards, interceptors, request-scoped providers, observers, and adapter
response writing keep their ordinary ordering and ownership.

```ts
import {
  FromBody,
  FromPath,
  Post,
  RequestDto,
  type RequestContext,
  UseGuards,
  UseInterceptors,
} from '@fluojs/http';
import { Router } from '@fluojs/react';
import { IsString, MinLength } from '@fluojs/validation';

class RenameProductRequest {
  @MinLength(3, {
    code: 'PRODUCT_NAME_TOO_SHORT',
    message: 'Product name must contain at least 3 characters.',
  })
  @IsString()
  @FromBody('name')
  name = '';

  @IsString()
  @FromPath('sku')
  sku = '';
}

@Router('/products')
class ProductRouter {
  @Post('/:sku')
  @RequestDto(RenameProductRequest)
  @UseGuards(EditorGuard)
  @UseInterceptors(MutationAuditInterceptor)
  rename(input: RenameProductRequest, context: RequestContext) {
    productCatalog.rename(input.sku, input.name);
    context.response.redirect(303, `/products/${encodeURIComponent(input.sku)}?updated=true`);
  }
}
```

An invalid submission keeps the canonical HTTP `400` validation envelope. Its `details` entries
contain the safe field, source, code, and application-authored validation message; they do not expose
the submitted value, stack, or internal exception. A successful mutation uses `303 See Other` so the
browser follows with `GET`, and that destination is matched again by the ordinary HTTP dispatcher.
Authorization and CSRF policy remain application responsibilities; use the same session/cookie,
guard, and middleware policies as non-React routes.

This recipe is intentionally different from React Router actions/fetchers, Astro Actions, and
Next.js Server Actions: fluo does not compile a function reference, own route matching, revalidate a
loader/client cache, or replace the document response. It is also separate from the experimental
fluo Server Functions transport. For progressive local state, use `useForm` from
`@fluojs/react/client` through the existing provider and return
`ReactModule.formResult({ destination, followUp })` only after confirmed persistence.
Keep native action/method/encoding and HTTP DTO/auth/CSRF ownership. The
[progressive form contract](../../../../docs/contracts/react-progressive-forms.md) and
[migration guide](../../../../docs/getting-started/migrate-react-progressive-forms.md)
define safe field errors, skipped duplicates, uncertain completion and GET-only
recovery. A failed follow-up read does not turn a confirmed save into a failed save.
