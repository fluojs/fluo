# Hydration Asset Contract

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./hydration.ko.md)

`createReactServerEntry(...)` accepts explicit React DOM hydration asset options and forwards them to
the Web Streams renderer:

- `bootstrapScripts` emits classic bootstrap `<script>` tags. Duplicate entries with the same `src`
  are removed before React DOM receives the option.
- `bootstrapModules` emits module bootstrap `<script type="module">` tags with the same duplicate
  removal rule.
- `bootstrapScriptContent` emits trusted inline script content exactly as provided. fluo does not
  serialize arbitrary values into this string; only use it for trusted build-time data or content that
  your application has escaped through an approved safety contract.
- `nonce` applies the CSP nonce that React DOM attaches to emitted bootstrap scripts.
- `identifierPrefix` is forwarded to React DOM so server-rendered `useId()` output and client
  hydration share the same prefix.
- `assetMap` is a defensive snapshot of trusted build-produced logical asset names to public URLs.
  fluo passes the snapshot to custom renderers and expects applications to pass the same data to the
  server root component and client `hydrateRoot(...)` call when it affects markup.

```tsx
const assetMap = {
  'main.js': '/assets/main.123.js',
  'styles.css': '/assets/styles.123.css',
} as const;

return createReactServerEntry(<App assetMap={assetMap} />, {
  assetMap,
  bootstrapModules: [assetMap['main.js']],
  bootstrapScriptContent: 'window.__FLUO_ASSET_MAP__ = {"main.js":"/assets/main.123.js"};',
  identifierPrefix: 'fluo-',
  nonce: cspNonce,
});
```

CSS/JS ordering remains caller-owned when applications pass hydration options manually.
`@fluojs/react/vite` preserves manifest stylesheet order for the app-rendered document head before
hydration scripts, then preserves manifest JavaScript order plus the caller order of
`bootstrapScripts` and `bootstrapModules` after duplicate removal. This package does not discover
Vite manifests from the filesystem, generate client bundles, or serialize untrusted user data into
inline scripts.
