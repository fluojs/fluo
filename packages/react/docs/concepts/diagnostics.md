# SSR Diagnostic Phases

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./diagnostics.ko.md)

Register `onDiagnostic` on `ReactModule.forRoot(...)` when application logging or diagnostics tooling
needs one stable event shape across HTTP and React rendering boundaries:

```tsx
ReactModule.forRoot({
  controllers: [ProductRouter],
  renderPage,
  onDiagnostic(diagnostic) {
    applicationDiagnostics.report(diagnostic);
  },
});
```

Each `ReactSsrDiagnostic` contains `code`, `phase`, the original `error`, the active `request`, and an
optional `requestId`. The callback is observational: an exception thrown by it does not replace the
request outcome. Stable phases and codes are:

| Phase | Code | Boundary |
| --- | --- | --- |
| `http-pipeline` | `react-ssr-http-pipeline-failure` | DTO binding, middleware, guards, interceptors, handlers, and other failures before React shell rendering. |
| `http-pipeline` | `react-ssr-missing-page-renderer` | A valid `ReactElement` reached an `@Path(...)` response without `renderPage` configuration. |
| `pre-commit-shell` | `react-ssr-pre-commit-shell-failure` | React shell creation or buffered stream collection failed before response commit. The original thrown `Error` identity is preserved. |
| `request-abort` | `react-ssr-request-abort` | The request signal or abort probe stopped React rendering; existing no-commit or committed-stream abort behavior remains unchanged. |
| `post-shell-recoverable` | `react-ssr-post-shell-recoverable-error` | React reported a recoverable render error after a shell could be written; status and headers are not rewritten. |

`REACT_SSR_DIAGNOSTIC_PHASES` and `REACT_SSR_DIAGNOSTIC_CODES` expose these values for comparisons.
The existing `onRecoverableError` entry hook also receives `code` and `phase` in
`ReactRecoverableErrorContext`.
