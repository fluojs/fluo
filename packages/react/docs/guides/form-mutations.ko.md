# Native Form Mutations

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./form-mutations.md)

같은 `useForm`이 non-navigation 작업도 소유합니다. 기존 provider 아래 component에서
실제 GET form을 연결합니다.

```tsx
const search = useForm<{ q: string }>({
  id: 'song-search', action: '/catalog/background/search',
  mode: 'background', method: 'get', fields: { q: 'q' },
  allowDestination: () => false,
});
// Spread search.formProps on <form>; keep named input q and a submit button.
```

앱 소유 HTTP handler는 명시적 read 요청에 일반 `application/json`, native GET에
HTML을 반환합니다. Background POST는 같은 `ReactModule.formResult`를 사용하되
`navigate`를 자동 실행하지 않습니다. Stable row id마다 독립 latest-wins pending/result를
소유하고 살아 있는 shell owner는 navigation을 견디며 실제 unmount, session 변경,
provider rebind가 이전 ownership을 취소합니다. Authored fields의 `read` data는 `unknown`,
generated contract는 `decodeRead(unknown): Data`를 추가할 수 있습니다. acknowledgement는
URL/history/head를 변경하지 않습니다. confirmed write는 private query cache 대신 fresh
current-page HTTP approval을 공유합니다. `saved`와 read 실패는 별개이며 `retryRead()`는
POST를 재전송하지 않습니다. 기존 명시적 auth-policy exit 외 redirect는 작업별로 실패합니다.
mode/method를 생략하면 navigation-oriented POST와 busy-skipped 기본값을 유지합니다.
공식 example 또는 생성 starter의 `/catalog/background`에서 실행하고
[background 소유 계약](../../../../docs/contracts/react-progressive-forms.ko.md#background-http-interactions)을 보세요.

Canonical `ReactModule.formResult`는 선택적 JSON `data`와 명시적인 비밀이 아닌
`session: { epoch, reason: 'login' | 'logout' | 'permissions' }`도 받으며 option literal
추론을 유지합니다. 협상한 saved acknowledgement는 v1, native 성공은 303으로 유지합니다.
Generated `ReactFormContract<Input, Data>`는 `fields`와
`decodeSaved(value: unknown): Data`를 제공합니다. Alias를 직접 복사하거나 saved data를
cast하지 말고 기존 `useForm`의 `contract`에 전달하세요. `fields`와 함께 전달하지 않습니다.
Decoder는 잘못된 data에 throw해야 하며 async destination policy 전에
`uncertain/protocol`로 처리됩니다. 이 shared runtime seam 자체가 contract를 생성하거나
erased DTO를 복원하는 것은 아닙니다.

React page mutation이 hydration 전이나 client JavaScript disabled 환경에서도 동작해야 한다면 native HTML
form을 사용하세요. React-owned action transport를 만들지 말고 일반 `@Post(...)` route로 제출합니다. 실행 가능한
`integration-apps/react-vite-ssr/` slice는 `multipart/form-data`를 사용합니다. Browser가 multipart boundary를
제공하면 기존 adapter와 `@RequestDto(...)` body-binding path가 field를 materialize합니다.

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

Target은 일반 HTTP handler로 남습니다. DTO binding과 validation은 request boundary에서 한 번 실행되고,
module middleware, guard, interceptor, request-scoped provider, observer, adapter response writing은 일반
HTTP pipeline의 ordering과 ownership을 그대로 유지합니다.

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

잘못된 제출은 canonical HTTP `400` validation envelope를 유지합니다. `details` entry에는 안전한 field,
source, code, application-authored validation message만 포함하고 제출 값, stack, internal exception은 노출하지
않습니다. 성공한 mutation은 `303 See Other`를 사용하므로 browser가 `GET`으로 후속 요청을 보내고, destination은
일반 HTTP dispatcher를 통해 다시 match됩니다. Authorization과 CSRF policy는 애플리케이션 책임입니다.
Non-React route와 같은 session/cookie, guard, middleware policy를 사용하세요.

이 recipe는 React Router action/fetcher, Astro Actions, Next.js Server Actions와 의도적으로 다릅니다. fluo는
function reference를 compile하거나, route matching을 소유하거나, loader/client cache를 revalidate하거나,
document response를 교체하지 않습니다. Experimental fluo Server Functions transport와도 별개입니다. Native
form의 fallback을 그대로 유지하면서 기존 provider의 `@fluojs/react/client` `useForm`으로
progressive local state를 제공합니다. 저장 확인 뒤에만
`ReactModule.formResult({ destination, followUp })`를 반환합니다. 실제 action/method/encoding과
HTTP DTO/auth/CSRF ownership을 유지합니다.
[Progressive form 계약](../../../../docs/contracts/react-progressive-forms.ko.md)과
[migration guide](../../../../docs/getting-started/migrate-react-progressive-forms.ko.md)가 safe field error,
duplicate skip, uncertain completion, GET-only recovery를 정의합니다.
follow-up read 실패가 확인된 저장을 저장 실패로 바꾸지 않습니다.
