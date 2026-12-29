# React starter session composition · Progressive native HTTP forms

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./react-starter.ko.md)

## React starter session composition

`fluo new my-react-app --starter react-vite-ssr` creates a React app with SSR/hydration and Vite development tooling. Sign-in at `/catalog/session`, authenticated CRUD at `/catalog/session/products`, and native `useForm` operations at `/catalog/background` demonstrate HTTP/typegen/`Link`/`useForm` composition. Queue, persistence, and idempotency belong to the application; demo sessions and process-local products are not production authentication or durable storage.

Actual execution receipts and correctness/stability/cleanup requirements, original numeric FAIL/INCONCLUSIVE, the one-hour acceptance soak and scheduled two-hour default, and physical-device deferral (#3906, not PASS) are recorded in the [product acceptance guide](../../../../docs/guides/react-product-acceptance.md). Numeric verdicts are disclosed nonblocking diagnostics; evidence quality failures and Fluo measured/warmup errors still block acceptance. Generated `tests/background-interactions.spec.ts` listener started/release/cleaned barriers are enabled only in the `FLUO_REACT_FORM_TEST_SERVER=1` test entry; normal startup installs no fault routes. Existing applications should follow the [form migration](../../../../docs/getting-started/migrate-react-progressive-forms.md).

The generated React Vite starter's `/catalog/session` fixture uses ordinary
HTTP-origin/CSRF-protected login/logout/permissions handlers and the existing
provider/router session barrier. It remains a demo, not an authentication SDK.
Explicit `ReactModule.formResult({ ..., session })` does not depend on browser
`Set-Cookie` access. `router.sessionChanged` is the one notification path;
prefetch-scope-only switching is not a session boundary.
The app owns real MessageChannel operation and effect cleanup under its existing
session-aware resource subtree. Native POST/303/GET remains available without
JavaScript. `tests/session-transition.spec.ts` exercises shipped runtime behavior
in dev and production; [migration](../../../../docs/getting-started/migrate-react-session-composition.md)
describes existing consumer changes and the limited saved JSON boundary.

## Progressive native HTTP forms

The [progressive form contract](../../../../docs/contracts/react-progressive-forms.md) connects `useForm` in the existing
provider with root `ReactModule.formResult` through one native HTTP path. HTTP
still owns DTO/guard/interceptor, request scope, status and errors; native
POST/303/GET remains. Distinguish confirmed `saved` from a failed follow-up read,
and validation/auth from uncertain persistence. `retryRead()` repeats only GET.
Busy activation is skipped; no POST is automatically retried or replayed.
Automatic form refresh retains unrelated form input/errors/focus and the shell;
existing explicit `useRouter().refresh()` still resets page state after approval.

## Navigation permission

Enable **Protect edits** on the catalog editor, then edit or submit the existing `useForm`. One `useNavigationGuard` decision offers **Stay here** or **Proceed with navigation**. Stay retains drafts without destination HTTP or form cancellation; after permission fresh HTTP approves the page. Cancelling a pending POST is not server rollback. Logout/401/403 revoke an open decision. JS-disabled/native submission remains unchanged.

See [guard migration](../../../../docs/getting-started/migrate-react-navigation-guards.md) and the [owning contract](../../../../docs/contracts/react-navigation-payload.md#navigation-permission).
