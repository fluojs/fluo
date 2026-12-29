# SSR Diagnostic Phases

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./diagnostics.md)

Application logging이나 diagnostics tooling이 HTTP 및 React rendering boundary 전체에서 하나의 안정된 event
shape를 사용해야 한다면 `ReactModule.forRoot(...)`에 `onDiagnostic`을 등록하세요.

```tsx
ReactModule.forRoot({
  controllers: [ProductRouter],
  renderPage,
  onDiagnostic(diagnostic) {
    applicationDiagnostics.report(diagnostic);
  },
});
```

각 `ReactSsrDiagnostic`은 `code`, `phase`, 원본 `error`, 활성 `request`, optional `requestId`를
포함합니다. Callback은 observational contract입니다. Callback이 throw해도 request outcome을 대체하지
않습니다. Stable phase와 code는 다음과 같습니다.

| Phase | Code | Boundary |
| --- | --- | --- |
| `http-pipeline` | `react-ssr-http-pipeline-failure` | React shell rendering 전 DTO binding, middleware, guard, interceptor, handler 및 기타 HTTP pipeline failure입니다. |
| `http-pipeline` | `react-ssr-missing-page-renderer` | 유효한 `ReactElement`가 `renderPage` 설정 없이 `@Path(...)` response에 도달했습니다. |
| `pre-commit-shell` | `react-ssr-pre-commit-shell-failure` | Response commit 전 React shell 생성 또는 buffered stream collection이 실패했습니다. 원본 throw된 `Error` identity를 보존합니다. |
| `request-abort` | `react-ssr-request-abort` | Request signal 또는 abort probe가 React rendering을 중단했습니다. 기존 no-commit 또는 committed-stream abort behavior는 바뀌지 않습니다. |
| `post-shell-recoverable` | `react-ssr-post-shell-recoverable-error` | Shell을 쓸 수 있게 된 뒤 React가 recoverable render error를 보고했습니다. Status와 header를 다시 쓰지 않습니다. |

`REACT_SSR_DIAGNOSTIC_PHASES`와 `REACT_SSR_DIAGNOSTIC_CODES`는 비교에 사용할 수 있는 이 값을
노출합니다. 기존 entry `onRecoverableError` hook도 `ReactRecoverableErrorContext`의 `code`와 `phase`를
받습니다.
