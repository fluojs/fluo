# HTTP-Owned React Navigation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./react-navigation.ko.md)

Only a successful opted-in `@fluojs/react` page can offer the version 2 client navigation
representation. The dispatcher selects it after matching, URI versioning, middleware, DTO
binding/validation, guards, interceptors, handler execution, and response-value finalization,
when a GET sends exactly `Accept: application/vnd.fluo.react-navigation+json;v=2`.
HTTP applies route metadata, matched URL/params, status, response validators, existing `Vary`
and `Set-Cookie`, plus `Vary: Accept` on the payload. By default, navigation JSON receives
`Cache-Control: private, no-store`; if the application already set `Cache-Control`, HTTP
preserves its directives and appends `private, no-store`. An ordinary GET without that Accept
value streams the original React HTML response.

The sole server-side reuse opt-in is
`ReactNavigationPage.create(node, destination, { prefetch: 'public' })`. Declare it only when
the page is identical across users, authentication state, cookies, IP addresses, and other
request identity. HTTP grants reuse only for the final successful `200` navigation JSON
response with no request `Cookie` or `Authorization`, no final `Set-Cookie`, no pre-existing
`Cache-Control` of any kind, and no pre-existing `Vary` except `Accept`. Only then does it
emit `X-Fluo-Navigation-Prefetch: public`, `Cache-Control: public, max-age=15`, and
`Vary: Accept`. Otherwise there is no grant; HTTP appends `private, no-store` to existing
application directives without replacing them, including pre-existing `public` directives.
The grant never applies to HTML or to unmarked pages. Authentication and mutation boundaries
require the application to invalidate or change its client prefetch scope before further
same-document navigation; see the linked navigation payload contract for limits and fallback.

Redirects and errors retain their existing HTTP response and error-representation policies:
navigation JSON is never a successful alternative for 404, 401/403, validation failure,
non-page values, or an error document. Request abort and response-commit checks remain in
the dispatcher; no extra endpoint or React URL matcher is installed. See the
[navigation payload contract](../../../../docs/contracts/react-navigation-payload.md) for the
browser module mapping, credentials, fallback, and stream cleanup rules.
The existing React `Link` and `useRouter().push/replace` may render an approved destination
without reloading; history traversal requests fresh approval, while a rejected result returns
to the ordinary document route. HTTP alone still decides whether a page qualifies.
