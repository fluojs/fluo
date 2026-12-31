# HTTP Error Representations

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./error-responses.ko.md)

Canonical JSON remains the default error response. Register an optional application-owned HTML
provider at runtime bootstrap when browser requests should receive complete error or not-found
documents without changing API clients:

```ts
import type { HttpErrorRepresentationOptions } from '@fluojs/http';
import { FluoFactory } from '@fluojs/runtime';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const errorRepresentation = {
  html: {
    canRender({ request }) {
      return request.method === 'GET' || request.method === 'HEAD';
    },
    render({ json }) {
      return `<!doctype html><main>${json.error.status}: ${escapeHtml(json.error.message)}</main>`;
    },
  },
} satisfies HttpErrorRepresentationOptions;

const app = await FluoFactory.create(AppModule, {
  errorRepresentation,
});
```

HTTP classifies the outcome before representation selection. `isHttpException(...)` validates the versioned HTTP owner contract plus status, details, and common error fields, so compatible same-realm duplicate package copies retain their status and JSON/HTML representation. Plain lookalikes and incompatible contract versions remain unhandled server errors. Route misses become the existing 404
outcome, and uncommitted `HttpException` values from middleware, DTO binding/validation, guards,
interceptors, and handlers use the same seam. The provider receives the classified exception,
canonical `ErrorResponse`, request, optional matched handler, request id, and active request-scope
container. It receives no `FrameworkResponse`, so status, headers, `HEAD`, abort, and commit ownership
remain in the dispatcher.

The provider return value is trusted application HTML. fluo does not escape or sanitize it. Escape
every request-derived or error-derived value before interpolation, as the example does for
`json.error.message`, or render through a framework whose text-node contract performs that escaping.

`Accept` negotiation is deterministic: absent `Accept` and wildcard/tie cases select JSON; quality
and specificity select between `application/json` and available `text/html`; unsupported ranges
produce canonical JSON 406. `canRender(...)` may constrain HTML per application or matched handler.
If the request aborts or another path commits the response while `canRender(...)` is pending,
HTTP skips both `render(...)` and `send(...)` when the check completes.
Success and error negotiation share [Accept field parsing](./content-negotiation.md). Malformed ranges
(such as `text/html/garbage` or `*/html`) and malformed qualities (such as `q=0x1`,
`q=0.1234`, `q=1.0000`, a missing value, or duplicate `q` even with equal values) are ignored
individually; valid alternatives in the same field still participate. Quality values use RFC
qvalues from `0` to `1` with at most three fractional digits, including valid `q=0.` and `q=1.`.
If no valid acceptable offer remains, HTTP returns canonical JSON `406 NOT_ACCEPTABLE` with
`Vary: Accept`; invalid-only HTML input never invokes `canRender(...)` or `render(...)`.
An exact GET `Accept: application/vnd.fluo.react-navigation+json;v=2` error instead retains
the original HTTP status (including 401/403/404) in canonical JSON without consulting HTML.
It is not a successful navigation payload or public prefetch grant. Other methods, versions
and rejected quality ranges retain normal negotiation and its 406 behavior.
A provider failure falls back once to the original canonical JSON outcome, and committed or aborted
requests are never rewritten. Response writer `send(...)` or stream/write failures propagate
unchanged and do not trigger a second canonical JSON write. Existing native `Vary` values are
preserved when HTTP adds `Accept`. Successful-route `@Produces(...)` metadata does not control error
representations. See the
[HTTP error representation decision](../../../../docs/architecture/http-error-representations.md) for the
complete phase and fallback contract.

For progressive forms, only a POST with exactly
`Accept: application/vnd.fluo.form+json;v=1` selects the independent form v1 protocol.
Throw `HttpFormRejection.create({ fieldErrors, formErrors })` for a deliberate domain
validation rejection: it creates a status-400 exception with explicit, bounded safe messages.
`HttpFormErrors` contains readonly `fieldErrors: Readonly<Record<string, readonly string[]>>`
and `formErrors: readonly string[]`.

For actual DTO validation failures, configure `errorRepresentation.form.project` with a
`HttpFormRepresentationProvider`. Its `project(context: HttpErrorRepresentationContext)`
returns `HttpFormErrors | undefined` or `Promise<HttpFormErrors | undefined>`, synchronously
or asynchronously. The HTTP-owned context includes the classified error, canonical JSON,
request, active request-scope container and optional handler/request id; it exposes no
response writer. `HttpErrorRepresentationOptions` still requires `html`, so add `form`
alongside the HTML provider shown above rather than supplying a form-only options object.

HTTP retains the original status for negotiated validation. An arbitrary 400/422 is not
automatically typed validation; generic errors and missing, undefined, malformed, oversized
or throwing projections retain canonical JSON. Author only allowlisted nonsecret field/form
messages: submitted values, exception bodies, credentials and stacks must not be disclosed.
The projection allows at most 32 field keys, 8 messages per field/form and 256 characters per
message. Applications remain responsible for the messages they author. See the
[progressive forms contract](../../../../docs/contracts/react-progressive-forms.md) for native
submission, negotiation and safe disclosure.
