# Negotiated Navigation Payload · Navigation permission

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./navigation-protocol.md)

## Negotiated Navigation Payload

HTTP-matched `@Path(...)` GET handler는 `ReactNavigationPage.create(page, { module, props })`를
반환할 수 있습니다. 일반 GET은 여전히 `renderPage`로 page를 stream하고, 정확한
`Accept: application/vnd.fluo.react-navigation+json;v=2`를 보낸 GET만 server-confirmed `url`,
matched `params`, browser module identity와 JSON-serializable props를 포함한 versioned JSON을
받습니다. HTTP는 representation을 선택하기 전에 middleware, DTO validation, guard, interceptor,
URI version selection, request-scoped provider를 실행합니다. Application은 로드한 client build
manifest에 module이 있는지 확인하고 browser는 Vite-built `import.meta.glob(...)` map으로
import 가능 여부를 결정합니다. Runtime-neutral root는 browser/Vite code를 import하지 않습니다.

공식 starter에서는 document renderer가 request URL, matched params, 선택된 module, JSON props,
HTML-safe `json`을 담은 선택적 네 번째 인자 `ReactInitialNavigationPage`도 받습니다. 직렬화와
escaped UTF-8 64 KiB 상한은 HTML response commit 전에 검사합니다. `json`은 inert
`application/json` script에만 포함하고, client의
`loadReactInitialNavigationDestination(json, modules, buildId)`가 hydration 전에 현재 URL과 importer
key를 검증합니다. 생성된 `./page*.tsx` importer와 production manifest 확인으로 build되지 않은
destination을 차단합니다. 같은 handler props가 SSR component와 browser destination에 전달되며,
DI instance나 secret 대신 JSON data만 허용합니다. `ReactClientRouterProvider`의 shell은 유지되고
page slot은 새 destination으로 마운트됩니다. 공식 opt-in `ReactNavigationExperience`는
slot 바깥에 pending 및 polite live-region 상태를 두고 slot 안에 key가 지정된 destination
render boundary를 둡니다. Application 오류 view도 throw하면 별도의 안전한 view가
표시됩니다. Render reset은 이미 승인된 component만 다시 시도하며 fetch, URL/params/head
변경 또는 history entry를 만들지 않습니다. Transport 실패의 새 HTTP 승인
`router.retry()`와 명시적 `router.openDocument()`는 provider failure policy가
소유하고, 공식 복구 control은 slot 밖 shell에 나타납니다.
Page boundary는 shell/root 자체를 복구하지 못합니다.
Matched page의 `@PageMetadata(...)`는 초기 transfer와 협상된 결과에 제한된 선택적
`metadata` field를 제공합니다. 공식 조립은 page-owned title, name/property meta,
rel/href link만 추가·교체·제거하며 global CSS, icon, bootstrap entry는 유지합니다.
Title은 최대 512자, 각 descriptor 종류는 최대 32개, 값은 최대 2048자이고 초기 escaped
JSON은 여전히 64 KiB 이하입니다. 기본 동작은 pathname push/replace에서 scroll을 유발하지
않는 `<main>` focus 후 top 이동, query-only에서 scroll 유지, fragment-only에서 native
fragment scroll 및 적합한 target focus, back/forward에서 browser 복원 scroll 유지와
`<main>` focus입니다. 같은 조립의 `onApprovedNavigation={(route, previous) => ...}`로
application effect를 교체할 수 있습니다. Package 설치만으로 low-level provider의
focus/scroll policy가 달라지지 않습니다. 기존 low-level renderer 및 explicit server entry도
지원됩니다. 생성 starter와 달리 low-level provider에서 page를 보존하려면 실패 정책을
명시적으로 전달해야 합니다.

```tsx
import { ReactNavigationPage } from '@fluojs/react';
import { Link, ReactClientRouterProvider, ReactNavigationExperience, createReactRouteSnapshot } from '@fluojs/react/client';

// HTTP-matched @Path handler에서:
return ReactNavigationPage.create(<ProductPage sku={input.sku} />, {
  module: './navigation-product.ts',
  props: { sku: input.sku },
}, { prefetch: 'public' }); // 모든 request identity에서 page가 동일할 때만 사용합니다.

// Build된 browser entry에서:
const modules = import.meta.glob('./navigation-product.ts');
<ReactClientRouterProvider
  initialSnapshot={createReactRouteSnapshot({ url: requestUrl, params: matchedParams })}
  navigationModules={modules}
  navigationBuildId={buildId}
  prefetchScope={sessionEpoch}
>
  {(destination) => (
    <Shell>
      <Link href="/products/sku-84" prefetch="hover">Product</Link>
      <main tabIndex={-1}>
        <ReactNavigationExperience page={<ProductPage />} destination={destination} />
      </main>
    </Shell>
  )}
</ReactClientRouterProvider>
```

예시의 `sessionEpoch`는 auth/session 변경마다 달라지는 application-managed 문자열입니다.
Identity-independent page에 한해서 server handler는
optional 세 번째 인자 `ReactNavigationPage.create(page, { module, props }, { prefetch: 'public' })`를
사용할 수 있습니다. 이는 사용자, auth, cookie 등 모든 request identity에 대해 결과가
동일하다는 선언입니다. 일반 browser loader는 계속 `credentials: 'same-origin'`,
`cache: 'no-store'`, `redirect: 'manual'`을 사용하며 non-opt-in 호출마다 새 request를 보냅니다.
HTTP는 기존 `Vary`, `Set-Cookie`를 보존하고 일반 navigation에는 `private, no-store`를 적용합니다.
`Cookie`, `Authorization`이 없는 status-`200` negotiated public response에 최종
`Set-Cookie`가 없고 기존 `Cache-Control` directive가 없으며 기존 `Vary`에는 `Accept`
이외의 값이 없을 때에만 `X-Fluo-Navigation-Prefetch: public`,
`Cache-Control: public, max-age=15`, `Vary: Accept`가 발급됩니다. 기존 restriction을 덮어
eligibility를 만들지 않습니다. 별도 speculative GET에는 `credentials: 'omit'`,
`cache: 'no-store'`, `redirect: 'manual'` 및 같은 navigation Accept를 사용합니다. Browser는
명시적 grant, 호환되는 public cache header, 완전히 검증된 version-`2` payload와 build된
module만 허용합니다. Fetch는 `Set-Cookie`를 노출하지 않으므로 이를 판단에 사용하지 않습니다.
Provider는 최대 32개의 single-use LRU entry(각 JSON 최대 64 KiB)와 최대 4개의 concurrent
request를 소유하고 초과 opportunity를 queue하지 않습니다. Entry 만료는 validation/import
완료 후 15초와 남은 server freshness(음수 아닌 `Age`를 `max-age`에서 차감) 중 빠른
시점이며 malformed/exhausted freshness는 거부하고 import는 server age를 다시 시작하지
않습니다. Opt-in click은 entry를 소비하거나 추가 GET 없이 진행 중인 request를 adopt합니다.
Adoption 전 hover leave/viewport exit, invalidation, scope 변경, unmount, 이전 activation을
대체하는 이동은 pending work를 abort합니다. 재방문·back/forward·refresh는 entry를
재사용하지 않습니다. Redirect, 404, 401/403, validation failure, non-page response,
malformed/unsupported payload, 사용할 수 없는 module은 렌더링할 수 없으며 caller가
document request로 fallback합니다. External/non-HTTP(S) URL에는 일반 anchor를 사용하고
취소된 speculation은 URL/params를 commit하거나 fallback을 시작하지 않습니다. 거부된
prefetch 및 non-opt-in click은 일반 credential 포함 loader와 document fallback을 사용합니다.
일반 direct/JavaScript-disabled GET은 HTML과 hydration asset을 계속 stream합니다.
`Link`와 `router.push/replace`만 공식
navigation control이며 helper는 그 아래의 HTTP 검증 경계입니다. #3864의 opt-in failure
policy는 이와 달리 **매핑된** importer 로드 실패를 일시적 transport 오류와 함께
`import-failure`로 보존하여 명시적 fresh HTTP retry/document exit를 제공합니다.
알 수 없는 importer key(`unsupported-module`)는 계속 document 경로를 따릅니다.
둘 다 승인된 component의 local render reset을 사용하지 않습니다. 자세한 내용은
[EN](../../../../docs/contracts/react-navigation-payload.md) /
[KO](../../../../docs/contracts/react-navigation-payload.ko.md) contract와
[`react-vite-ssr`](../../../../integration-apps/react-vite-ssr/README.ko.md)를 참고하세요.

같은 `buildId`는 `createReactViteAssetManifest({ manifest, base: '/assets/', entries })`가
lazy chunk를 포함한 **전체** 선택 manifest에서 도출합니다. Server의
`ReactModule.forRoot({ navigationBuildId: buildId, controllers, renderPage })`와 client
provider에 전달합니다. 초기 transfer와 모든 soft 요청의 값이 import 및 history
commit 전에 일치해야 하며 누락된 식별자는 승인되지 않습니다.
`incompatible-build`를 앱이 `preserve`하면 마지막 승인 page와 shell이 유지됩니다.
매핑된 import 거부는 `import-failure`, 없는 key는 `unsupported-module`로 남습니다.
공식 셸은 자동 reload가 아니라 명시적인 update/document 선택지를 제공합니다.
v1 소비자는 [이주 가이드](../../../../docs/getting-started/migrate-react-production-assets.ko.md)와
[배포 recipe](../../../../docs/guides/react-production-deployment.ko.md)를 따르세요.

## Navigation permission

기존 provider의 `useNavigationGuard({ when })` 하나로 dirty/pending과 앱 작업을 결합합니다. 기본값은 비보호이며 반환한 현재 intent의 `stay`/`proceed`만 권한을 갖습니다. 목적지 GET·prefetch adoption·form 취소는 승인 뒤입니다. Managed tagged history만 복원하며 untagged/cross-document는 native 경계입니다. Session 철회가 결정보다 우선합니다.
```tsx
import { useForm, useNavigationGuard } from "@fluojs/react/client";

function Editor() {
  const form = useForm<{ name: string }>({
    id: "editor", action: "/save", fields: { name: "name" },
    allowDestination: (href) => new URL(href).pathname === "/edit",
  });
  const decision = useNavigationGuard({ when: form.state.dirty || form.state.pending });
  return <>
    <form {...form.formProps}><input name="name" /><button>Save</button></form>
    {decision && <section role="dialog" aria-label="Unsaved navigation">
      <button onClick={decision.stay}>Stay</button>
      <button onClick={decision.proceed}>Proceed</button>
    </section>}
  </>;
}
```

[승인·native·저장 순서 계약](../../../../docs/contracts/react-navigation-payload.ko.md#navigation-permission)과 [migration](../../../../docs/getting-started/migrate-react-navigation-guards.ko.md)을 참고하세요.
