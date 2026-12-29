# Client Navigation Runtime

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./client-navigation.ko.md)

Use `@fluojs/react/client` in hydrated React pages that need navigation controls and URL state without
introducing a client-owned route table. Create the initial snapshot from the active fluo HTTP request,
then pass that same snapshot to `ReactClientRouterProvider` during server rendering and hydration.
This request-scoped snapshot prevents server/client URL state drift and carries path params produced by
the existing HTTP route match; the client runtime never derives or validates route params itself.

```tsx
import {
  Link,
  ReactClientRouterProvider,
  createReactRouteSnapshot,
  useNavigation,
  usePathname,
  useRouter,
  useSearchParams,
} from '@fluojs/react/client';

function DashboardNav() {
  const navigation = useNavigation();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  return (
    <nav aria-label="Dashboard">
      <Link href="/dashboard/42/edit?tab=profile">Edit</Link>
      <button type="button" onClick={() => router.push('/dashboard/42/edit?tab=profile')}>
        Open editor
      </button>
      <output>{pathname} · {searchParams.get('tab')} · {navigation.status}</output>
    </nav>
  );
}

const initialSnapshot = createReactRouteSnapshot({
  url: requestContext.request.url,
  params: requestContext.request.params,
});

const app = (
  <ReactClientRouterProvider initialSnapshot={initialSnapshot}>
    <DashboardNav />
  </ReactClientRouterProvider>
);
```

The navigation contract is deliberately HTTP-first:

- Compatible same-realm `@fluojs/react` copies using the same React installation share the client router context identity, so a Provider from one copy can supply hooks and `Link` from another. Every `ReactClientRouterProvider` still creates and owns its own navigation store; nested and separate providers never share route snapshots or application state. Different React installations, JavaScript realms, processes, workers, and serverless instances are unsupported.
- `Link` always renders a real `<a href>` so pre-hydration clicks, disabled JavaScript, modified
  clicks, downloads, explicit targets, and cross-origin destinations keep native browser behavior.
  After hydration, an unmodified primary click to a same-origin HTTP(S) URL delegates to
  `router.push(...)`.
- With `navigationModules` supplied to the provider, `router.push/replace` load only HTTP-approved
  destinations and update history, URL hooks, and the function child's destination page without
  remounting the provider/layout. The application renders that destination in its page slot;
  its local state remounts per transition. Without an importer map, or for a rejected response,
  the browser uses `location.assign/replace` for a full document. HTTP matching, DTO validation,
  guards, redirects, and errors remain authoritative.
- A fragment-only destination that keeps the current pathname and search is a same-document
  exception. The browser does not issue a new HTTP request; it emits `hashchange`, and a matching
  event completes the requested `push` or `replace` lifecycle while updating the route snapshot URL
  and hash. Because no server request occurs, fluo HTTP route matching, `@RequestDto` binding and
  validation, guards, and interceptors do not run for that fragment change.
- If the normalized destination is an identical URL to the current route snapshot, the router does
  not call `window.location.assign(...)` or `window.location.replace(...)`. It exposes `skipped`
  with the requested navigation type and destination instead.
- `router.back()` delegates to `window.history.back()`. `router.refresh()` returns
  `Promise<ReactRevalidationResult>` and revalidates the current pathname/query through a
  fresh credentialed, no-store HTTP navigation load. Success commits validated page props
  and params without history writes or fragment loss; the shared shell and resources remain
  mounted while page-local state resets on each approved activation. Without a soft destination,
  it initiates a document reload. It does not imply RSC or a client-data cache. Use
  `window.location.reload()` when an unconditional document reload is needed;
  see the [refresh migration](../../../../docs/getting-started/migrate-react-refresh.md).
- `usePathname()`, `useSearchParams()`, `useParams()`, and `useRouterState()` read the provider's
  immutable route snapshot. `popstate`/forward request fresh HTTP approval, even for an earlier
  destination; no private payload is cached. URL and matched params update together only on approval.
  Fragment-only `hashchange` keeps the same server-owned params.
- `useNavigation()` exposes `idle`, `navigating`, `refreshing`, `complete`, `error`, and `skipped`.
  A soft transition completes only after the validated page loads; without a failure policy,
  a failed load falls back to the HTTP document. `refreshing` with type `refresh` retains the
  approved page; success publishes `complete`, preservation publishes `error` with a safe
  type-`refresh` failure, and standalone cancellation publishes `idle`. The refresh Promise
  settles as `complete` on navigation-store commit (not browser paint), `error` with safe
  failure, `cancelled`, or `document` when fallback is initiated.
  Fragment-only transitions complete in the current document after the matching `hashchange`.
- Router methods reject cross-origin or non-HTTP(S) destinations with
  `ReactClientNavigationError`. Use a normal anchor for those destinations.

For transient failures, opt into the existing provider and router path:

```tsx
<ReactClientRouterProvider
  initialSnapshot={initialSnapshot}
  navigationModules={navigationModules}
  failurePolicy={({ reason }) =>
    reason === 'network' || reason === 'server-error' || reason === 'import-failure'
      ? 'preserve' : 'document'}
>
  {(destination) => <AppShell destination={destination} />}
</ReactClientRouterProvider>
```

For non-auth failures, omitting `failurePolicy` keeps document fallback.
Fresh credentialed 401/403 always revoke old approval before policy. A provider configured
with `session`, or already activated by an explicit session outcome/notification, uses
`session.policy` instead of `failurePolicy`: defaults are signed-out for 401 and forbidden
for 403. An unconfigured legacy provider exits to the ordinary HTTP document after the
barrier, rather than retaining protected plain children. `failurePolicy` cannot preserve
revoked auth content; use session-aware composition for in-document auth UI.
With `'preserve'`, the approved URL, params, page and shell remain; `useNavigation().failure`
provides a safe `reason`, destination pathname and navigation type. Show an error with
`router.retry()` for a fresh credentialed HTTP approval and `router.openDocument()` for an
explicit ordinary document. The distinct reasons are `network`, `server-error`, `unauthorized`,
`forbidden`, `redirect`, `not-found`, `dto-rejected`, `invalid-payload`, `incompatible-build`, `unsupported-module`,
`import-failure`, `unavailable` and `unsupported-destination`; a failing application callback
settles as `application-error`. Never infer authentication from body text, preserve protected
content after logout, or expose a response body through the policy. Failed back/forward with a
known history position restores the last approved URL and view; retry requests new HTTP approval.
Refresh participates in this **low-level opt-in**; the
v1-to-v2 payload migration is a breaking 0.x change. The official generated starter explicitly
enables network/5xx, incompatible-build and recoverable mapped import-failure preservation and shell recovery
controls. To migrate a hand-assembled app, supply
`navigationModules`, pass `failurePolicy`, render `navigation.failure` controls in the persistent
shell, and leave other non-auth categories (including absent importer keys) on the
document path unless deliberately handled. Fresh 401/403 follow the mandatory
session-aware or legacy document rules above. The
production example verifies resource identity and operation/ack through network and 5xx failure
and recovery. #3879 must still test the complete product journey; see the
[product journey map](../../../../docs/contracts/react-fullstack-product.md#journey-acceptance-map).

`Link` has optional `prefetch="hover"` and `prefetch="viewport"` modes; omitted `prefetch` is off.
Both require a hydrated provider with `navigationModules`, matching `navigationBuildId` and an explicit application-managed
`prefetchScope` string for the current auth/session epoch. Hover begins on eligible pointer entry;
viewport begins on intersection and cancels on exit. Neither runs for disabled JavaScript, an
ineligible anchor, unsupported destination, or fragment-only navigation. `router.invalidate()`
cancels pending prefetches and clears the provider-local cache; canceling an in-flight soft
navigation settles `useNavigation()` to idle over the retained committed route without a
history entry or document fallback, except when an untagged back/forward entry has already
changed the browser URL: that entry reloads its ordinary document to keep URL and page
consistent. Call it and/or update `prefetchScope` **before** further
in-document navigation after mutations and auth changes.
Scope changes and unmount also clear/cancel; full-document navigation discards the cache.
There is no automatic detection of external `HttpOnly` cookie changes. Public pages must remain
identity-independent even if an application misses that notification.

Client navigation does not require a catch-all route. `Link` remains a real anchor, so hydration
gaps and disabled JavaScript fall back to ordinary full-document browser navigation. The server then
matches an explicit `@Path(...)`/HTTP route or returns its normal not-found response. An intentional
deployment-level document rewrite may be configured separately, but it does not create a React route
grammar or change server DTO validation.
