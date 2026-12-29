# React Page Type Generation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./react-typegen.ko.md)

Generate application-owned React path/query helpers, module props and form contracts from
the bootstrap-resolved HTTP catalog and the same frozen application compiler graph:

```bash
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts
fluo typegen ./src/admin.ts --export AdminModule --output ./src/generated/admin-pages.ts
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts --check
fluo typegen ./src/app.ts --output ./src/generated/react-pages.ts --watch
fluo typegen ./src/app.ts --tsconfig ./tsconfig.json --options applicationOptions --output ./src/generated/react-pages.ts
```

`--export` defaults to `AppModule`. The command loads TypeScript source through the CLI loader,
bootstraps the application, reads `app.dispatcher.describeRoutes()`, calls
`createReactPageCatalog(...)` and `generateReactPageTypes(...)`, then closes the application. Output
paths are resolved from the current working directory. A missing file is reported as `CREATE`, stale
content as `UPDATE`, and byte-identical content as `UNCHANGED`. Writes publish one complete temporary
file with an atomic rename, and `UNCHANGED` never rewrites the target.

TypeScript projection requires the actual application tsconfig (discovered from the module
when `--tsconfig` is omitted). `--options` selects a shared options export; omission uses
bootstrap defaults. The runtime still calls `FluoFactory.create(AppModule, applicationOptions)`
then `app.listen()`. Typegen creates and closes the graph without listening; never select
an entry that listens as an import side effect. Runtime metadata alone cannot recover erased types.

Default generation evaluates the application and matching tooling namespaces in one short-lived
child process, waits for that process to exit, and only then checks or publishes the result. Repeated
watch generations therefore do not retain application module graphs or TypeScript loader resources
in the watcher process. Programmatic callers that provide
`TypegenCommandRuntimeOptions.loadReactTypegenModules` intentionally keep generation in the caller
process; the returned namespaces remain authoritative for TypeScript, `.js`, and `.mjs` inputs.

`--check` performs the same authoritative bootstrap and generation but never writes the target. It
compares exact bytes and reports one stable status. `UNCHANGED` goes to stdout with exit code `0`;
`MISSING`, `STALE`, `MALFORMED`, and `UNSUPPORTED_VERSION` go to stderr with exit codes `2`, `3`, `4`,
and `5`. A current-version target must be one complete canonical generated body: syntax or structural
corruption is `MALFORMED`, while a complete artifact from an older catalog is `STALE`. Argument,
bootstrap, generation, filesystem, and other command failures use exit code `1`. The root package
exports `TYPEGEN_EXIT_CODES` for programmatic callers.

`--watch` installs the recursive watcher before startup generation and reports `WATCHING <directory>`
after successful initial generation and any coalesced rerun. It serializes generations, coalesces
filesystem bursts for 100 ms, ignores its own output/temp-file events and invalidates active work
on source changes before publication. Regeneration errors print `ERROR <output>: <message>` and
preserve the last valid artifact; watcher failures exit `1` after cleanup. `SIGINT` and `SIGTERM`
close the watcher and cancel owned generation and artifact commit; caller-process cancellation
awaits bootstrap and application close before exit `0`. Current module, source/type-only and
compiler configuration inputs participate in freshness; artifact version 2 fingerprints compiler
options/version. See the [typegen verification detail guide](https://github.com/fluojs/fluo/blob/main/packages/cli/docs/typegen-verification.md)
for watcher ordering, cancellation and atomic publication details.

The generated `reactPageRoutes` object keys routes by stable catalog `id`. Its dynamic `href(...)`,
`link(...)`, `push(...)`, and `replace(...)` methods require all path params and URI-encode each value;
static methods accept no path params. Query bindings add a typed query argument. Spread `route.link(params)` into the existing real-anchor `Link`, or
pass the existing `ReactRouter` to `route.push(router, params)` / `route.replace(router, params)`:

```tsx
const productRoute = reactPageRoutes['GET /products/:productId ProductRouter show'];

<Link {...productRoute.link({ productId })}>Product</Link>;
productRoute.push(router, { productId });
productRoute.replace(router, { productId });
```

These generated methods resolve to ordinary absolute href strings before the existing HTTP-first
client APIs run. They do not add a runtime route table, matcher, relative-route model, or SPA
navigation. Existing `href(...)`, `Link href`, and router string/`URL` calls remain supported.
Unversioned and provenance-backed URI routes use the compiled effective path. Versioned
header/media/custom routes and missing provenance fail explicitly.
`--tsconfig <path>` selects the actual application compiler configuration; `--options <name>`
selects the actual exported bootstrap options from the module namespace. Query wire aliases,
module props and native form contracts share this generation/check/watch lifecycle, including
type-only/configuration freshness in artifact version 2. Regenerate older artifacts explicitly.
Ordinary typecheck/build must run the existing `--check` first and fail on invalid output,
never silently regenerate it. See the [React end-to-end types contract](../../../../docs/contracts/react-end-to-end-types.md)
and [migration](../../../../docs/getting-started/migrate-react-typegen.md).
