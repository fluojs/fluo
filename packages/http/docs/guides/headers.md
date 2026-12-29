# CORS origin variance

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./headers.ko.md)

`createCorsMiddleware({ allowOrigin })` emits `Vary: Origin` for array and function policies
on every request, including rejected or missing `Origin` values and functions returning
`undefined` or `"*"`. This also applies before recognized `OPTIONS` preflight responses are
sent as bodyless `204` responses without calling `next`. Other requests, including rejected
origins and non-preflight `OPTIONS`, continue through `next`; variance does not grant access.
Rejected array origins and function results of `undefined` do not emit
`Access-Control-Allow-Origin`. Functions receive the request origin, including `undefined`
when it is absent, and their result still selects the allow-origin header.

Static non-wildcard string policies also emit `Vary: Origin`; explicit `"*"` and omitted
`allowOrigin` retain wildcard allow-origin behavior without adding Origin variance.
Existing `Vary` fields and lowercase header names are preserved, `Origin` is deduplicated
case-insensitively, and an existing `Vary: *` remains a wildcard. Credentials with wildcard
origins remain invalid. Regression evidence lives in [`src/middleware/cors.test.ts`](../../src/middleware/cors.test.ts) and the
real-listener CORS cases in [`packages/runtime/src/application.test.ts`](../../../runtime/src/application.test.ts).

## Portable header helpers

Use `getRequestHeader(request, name)` when middleware, versioning, DTO binding, or controller code
needs a case-insensitive lookup without flattening adapter-provided `string | string[] | undefined`
header values.

Use `appendVaryHeader(response, ...fields)` when response negotiation or caching logic needs to add
`Vary` fields without duplicating case variants, re-parsing comma lists by hand, or accidentally
expanding an existing wildcard `Vary: *` contract.

Use `getResponseHeader(response, name)` and `hasResponseHeader(response, name)` for the same
case-insensitive lookup over adapter-provided response headers. They preserve the original
`string | string[]` shape and do not write headers, body, status, or commit state.

Use `buildContentDisposition(disposition, filename)` to create an `attachment` or `inline`
Content-Disposition field value. It emits an escaped printable-ASCII `filename` fallback and a
deterministic RFC 8187 UTF-8 `filename*` value. Carriage return and line feed filenames reject
before a header value is returned.

```ts
import {
  appendVaryHeader,
  buildContentDisposition,
  getRequestHeader,
  getResponseHeader,
  hasResponseHeader,
  type RequestContext,
} from '@fluojs/http';

export function readLanguage(context: RequestContext): string | undefined {
  const acceptLanguage = getRequestHeader(context.request, 'accept-language');
  return Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage;
}

export function markLanguageVariance(context: RequestContext): void {
  appendVaryHeader(context.response, 'Accept-Language', 'Origin');
  context.response.setHeader(
    'Content-Disposition',
    buildContentDisposition('attachment', 'résumé.pdf'),
  );
}

export function readResponseEtag(
  context: RequestContext,
): string | string[] | undefined {
  return getResponseHeader(context.response, 'etag');
}

export function shouldSetResponseEtag(context: RequestContext): boolean {
  return !hasResponseHeader(context.response, 'etag');
}
```
