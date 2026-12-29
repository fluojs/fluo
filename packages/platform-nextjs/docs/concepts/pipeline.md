# Pipeline Compatibility

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./pipeline.ko.md)

Both router bridges normalize requests into the same Fluo dispatcher used by
the other HTTP platforms. The full application pipeline remains active:

- request `Cookie` headers and DTO `@FromCookie` binding
- response headers and multiple independent `Set-Cookie` values
- application and module middleware
- guards, interceptors, exception filters, and request observers
- `RequestDto` binding, global converters, and field-level `@Convert`
- request scope, body parsing, multipart handling, and raw body preservation

Fluo does not expose Nest's `Pipe` abstraction under that name. The equivalent
input transformation contract is a global `Converter` supplied to
`FluoFactory.create()` or a field-level `@Convert` on a `RequestDto`.

Next middleware may still rewrite request or response headers before or after
the Route Handler. Fluo controllers read the cookie header that reaches their
handler through `@FromCookie` or `RequestContext`, rather than Next's
component-oriented `cookies()` helper.

App Router and Pages Router are both supported in one hybrid Next application.
Because Next emits them as separate server route bundles, enabling both
catch-alls with the default [per-closure lazy recipe](../guides/app-router.md) creates a separate
Fluo application per bundle. Sharing one application Promise requires every
shared consumer to explicitly use `defineNextApplication` with the same key
and execute within the same JS global (`globalThis`). See the
[opt-in sharing contract](../guides/application-accessor.md#process-local-application-accessor).
Different processes, workers, serverless instances, and JS globals remain isolated.
Use one catch-all during migration to avoid per-bundle bootstrap without explicit
sharing, or host Fluo separately when deterministic single-instance ownership matters.
