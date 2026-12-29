# HTTP Error Documents

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./error-documents.md)

Application이 HTTP error representation contract가 선택한 optional HTML byte를 React로 만들고 싶다면
`createReactErrorRepresentationProvider(...)`를 사용한다.

```tsx
import { FluoFactory } from '@fluojs/runtime';
import {
  createReactErrorRepresentationProvider,
  createReactServerEntry,
} from '@fluojs/react';

const html = createReactErrorRepresentationProvider({
  renderDocument({ json }) {
    return createReactServerEntry(
      <html lang="ko">
        <body><main>{json.error.status}: {json.error.message}</main></body>
      </html>,
    );
  },
});

const app = await FluoFactory.create(AppModule, {
  errorRepresentation: { html },
});
```

`@fluojs/http`가 adapter 실행 전에 route-miss conversion과 `Accept` negotiation을 수행한다. Callback은
canonical JSON과 active request-scope container를 포함한 `HttpErrorRepresentationContext`를 받지만 response
mutation authority는 받지 않는다. React entry는 HTTP가 status, `Content-Type`, `Vary`, `HEAD` suppression,
commit을 적용하기 전에 완전히 buffer된다.

예제의 `json.error.message`는 JSX text child이므로 React가 escape한다. 그래도 complete trusted-HTML document
contract는 application이 소유한다. Request-derived 또는 error-derived content를 application이 승인한 sanitizer나
동등한 trusted-content boundary 없이 `dangerouslySetInnerHTML`로 옮기면 안 된다.

이 path에서는 `ReactServerEntry.status`와 `ReactServerEntry.headers`를 무시한다. Helper는
`ReactPageRenderer`, `PageLayout`, `PageMetadata`, `SuspenseFallback`, page catalog를 호출하지 않고 URL도
match하지 않는다. Render failure는 HTTP의 one-shot canonical JSON fallback으로 전달된다. Matched-page
pre-commit shell failure는 별도 React SSR diagnostic phase로 남으며 provider를 호출하지 않는다. 자세한 계약은
[HTTP error representation decision](../../../../docs/architecture/http-error-representations.ko.md)을 참고한다.
