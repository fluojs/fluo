# Negotiated Navigation Payload · Navigation permission

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./navigation-protocol.ko.md)

## Negotiated Navigation Payload

An HTTP-matched `@Path(...)` GET can additionally return `ReactNavigationPage.create(page,
{ module, props })`. The ordinary GET still streams the page through `renderPage`; only a GET
with `Accept: application/vnd.fluo.react-navigation+json;v=2` selects a versioned JSON result
containing the server-confirmed `url`, matched `params`, and a browser module identity plus
JSON-serializable props. HTTP runs middleware, DTO validation, guards, interceptors, URI version
selection, and request-scoped providers before selecting and writing this representation.
The application must confirm that the module is in its loaded client build manifest; browser
code supplies an explicit Vite-built `import.meta.glob(...)` map before it can be imported.
The runtime-neutral root never imports browser or Vite code.

For the official starter, the document renderer also receives an optional fourth
`ReactInitialNavigationPage` argument with the request URL, matched params, selected module,
JSON props, and HTML-escaped `json` transfer. Serialization and the 64 KiB escaped-UTF-8 limit
run before HTML response commit. Embed `json` only in an inert `application/json` script;
`loadReactInitialNavigationDestination(json, modules, buildId)` on the client validates the current URL
and importer key before hydration. The generated `./page*.tsx` importers and production manifest
check prevent unbuilt destinations from rendering. The same handler props feed both the SSR
component and browser destination; they must contain JSON data, not DI instances or secrets.
`ReactClientRouterProvider` keeps its shell while the page slot mounts a fresh destination.
The official opt-in `ReactNavigationExperience` composes pending and polite live-region status
outside that slot, a keyed destination render boundary inside it, and a separate safe view if an
application error view throws. Rendering reset retries only the already-approved component:
it does not fetch, change URL/params/head, or add history. Transport failures and fresh-HTTP
`router.retry()` / explicit `router.openDocument()` belong to the provider failure policy;
the official shell renders its recovery controls outside the slot.
The shell/root itself is not recoverable by a page boundary.
`@PageMetadata(...)` for the matched page supplies an optional bounded `metadata` field to
both the initial transfer and negotiated result. The official composition reconciles only
its page-owned title, name/property meta, and rel/href link entries, including removal.
Each title is at most 512 characters, with at most 32 descriptors of each kind and values
at most 2048 characters; initial escaped JSON remains within 64 KiB. The app retains its
global CSS, icon, and bootstrap entries. By default, pathname push/replace focuses `<main>`
without focus-induced scrolling then scrolls to top; query-only moves retain scroll,
fragment-only moves use native fragment scrolling and focus an eligible target, and back/forward
focuses `<main>` without overriding restored scroll. Override the effect in this same composition
with `onApprovedNavigation={(route, previous) => ...}`. Installing the package alone does
not change the low-level provider's focus/scroll policy.
The existing low-level renderer and explicit server entry remain supported; their provider
requires an explicit failure policy to preserve a page, unlike the generated starter.

```tsx
import { ReactNavigationPage } from '@fluojs/react';
import { Link, ReactClientRouterProvider, ReactNavigationExperience, createReactRouteSnapshot } from '@fluojs/react/client';

// Inside an HTTP-matched @Path handler:
return ReactNavigationPage.create(<ProductPage sku={input.sku} />, {
  module: './navigation-product.ts',
  props: { sku: input.sku },
}, { prefetch: 'public' }); // Only when this page is identical across all request identities.

// In the built browser entry:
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

The example's `sessionEpoch` is an application-managed string that changes with auth/session
state. For an identity-independent page only, the server handler may use the optional third argument
`ReactNavigationPage.create(page, { module, props }, { prefetch: 'public' })`. This asserts the
result is identical across users, auth, cookies, and all request identity. The ordinary browser
loader still uses `credentials: 'same-origin'`, `cache: 'no-store'`, and `redirect: 'manual'`;
each non-opt-in call makes a new request. HTTP preserves existing `Vary` and `Set-Cookie` and
applies `private, no-store` to ordinary navigation. Only a credential-free (`Cookie`- and
`Authorization`-free) status-`200` negotiated public response with no final `Set-Cookie`, no
pre-existing `Cache-Control` directive, and no pre-existing `Vary` other than `Accept` receives
`X-Fluo-Navigation-Prefetch: public`, `Cache-Control: public, max-age=15`, and `Vary: Accept`.
Existing restrictions are never overwritten to make a response eligible. The separate speculative
GET uses `credentials: 'omit'`, `cache: 'no-store'`, `redirect: 'manual'`, and the same navigation
Accept. The browser admits only an explicit grant with compatible public cache headers and a
fully validated version-`2` payload and built module; Fetch does not expose `Set-Cookie` for this
decision. The provider stores at most 32 single-use LRU entries of at most 64 KiB JSON, with at
most four concurrent requests (excess opportunities skipped). Entries expire at the earlier of
15 seconds after validation/import or remaining server freshness (`max-age` minus nonnegative
`Age`); malformed or exhausted freshness is rejected, and import does not restart server age.
An opted-in click consumes an entry or adopts pending work without a second GET; leave/exit
before adoption, invalidation, scope change, unmount, and superseding activation abort pending
work. Revisits, back/forward, and refresh never reuse entries. Redirects, 404, 401/403,
validation failures, non-page responses, malformed/unsupported payloads, and unavailable modules are not renderable and
callers fall back to a document request. External/non-HTTP(S) URLs remain ordinary anchors;
cancelled speculation never commits URL/params or starts fallback. Rejected/non-opt-in clicks use
the ordinary credentialed loader and document fallback. Ordinary direct and JavaScript-disabled
GETs continue to stream HTML and hydration assets. `Link` and `router.push/replace` are the
only official navigation controls; the helper is their lower-level HTTP validation boundary.
#3864's opt-in failure policy instead preserves a failed **mapped** import as `import-failure`
alongside transient transport errors for explicit fresh HTTP retry/document exit; an unknown
importer key (`unsupported-module`) still takes the document path. Neither case uses the
approved-component local render reset.
See the [EN](../../../../docs/contracts/react-navigation-payload.md) and
[KO](../../../../docs/contracts/react-navigation-payload.ko.md) contract and
[`react-vite-ssr`](../../../../integration-apps/react-vite-ssr/README.md) for the built example.

The same `buildId` is produced by `createReactViteAssetManifest({ manifest, base: '/assets/',
entries })` from the **complete** selected manifest, including lazy chunks. Supply it through
`ReactModule.forRoot({ navigationBuildId: buildId, controllers, renderPage })` on the server
and the provider on the client; the initial transfer and every soft request must agree before
import and history commit. A missing identity is not approved. `incompatible-build` leaves
the last approved page and shell mounted when the application chooses `preserve`; a mapped
import rejection remains `import-failure`, while an absent key remains `unsupported-module`.
The official shell offers an explicit update/document action, not automatic reload. v1
consumers should follow the [migration](../../../../docs/getting-started/migrate-react-production-assets.md)
and [deployment recipe](../../../../docs/guides/react-production-deployment.md).

## Navigation permission

Combine dirty/pending and app work in one `useNavigationGuard({ when })` inside the existing provider. Protection is opt-in; only the current intent's `stay`/`proceed` controls have authority. Destination GET, prefetch adoption and form cancellation follow permission. Managed tagged history is recoverable; untagged/cross-document history is native. Session revocation takes priority.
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

See the [permission/native/save ordering contract](../../../../docs/contracts/react-navigation-payload.md#navigation-permission) and [migration](../../../../docs/getting-started/migrate-react-navigation-guards.md).
