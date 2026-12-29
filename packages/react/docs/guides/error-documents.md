# HTTP Error Documents

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./error-documents.ko.md)

Use `createReactErrorRepresentationProvider(...)` when the application wants React to produce the
optional HTML bytes selected by the HTTP error representation contract:

```tsx
import { FluoFactory } from '@fluojs/runtime';
import {
  createReactErrorRepresentationProvider,
  createReactServerEntry,
} from '@fluojs/react';

const html = createReactErrorRepresentationProvider({
  renderDocument({ json }) {
    return createReactServerEntry(
      <html lang="en">
        <body><main>{json.error.status}: {json.error.message}</main></body>
      </html>,
    );
  },
});

const app = await FluoFactory.create(AppModule, {
  errorRepresentation: { html },
});
```

`@fluojs/http` performs route-miss conversion and `Accept` negotiation before this adapter runs.
The callback receives `HttpErrorRepresentationContext`, including canonical JSON and the active
request-scope container. It does not receive response mutation authority. The React entry is fully
buffered before HTTP applies status, `Content-Type`, `Vary`, `HEAD` suppression, and commit.

React escapes `json.error.message` in the example because it is a JSX text child. The application
still owns the complete trusted-HTML document contract: do not move request-derived or error-derived
content into `dangerouslySetInnerHTML` unless it has passed an application-approved sanitizer or
equivalent trusted-content boundary.

`ReactServerEntry.status` and `ReactServerEntry.headers` are ignored on this path. The helper never
calls `ReactPageRenderer`, `PageLayout`, `PageMetadata`, `SuspenseFallback`, or the page catalog, and
it never matches a URL. A render failure propagates to HTTP's one-shot canonical JSON fallback;
matched-page pre-commit shell failures remain a separate React SSR diagnostic phase and do not invoke
the provider. See the
[HTTP error representation decision](../../../../docs/architecture/http-error-representations.md).
