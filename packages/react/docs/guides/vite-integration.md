# Vite Asset Manifest Integration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./vite-integration.ko.md)

Use `@fluojs/react/vite` when a Vite-built React application needs to turn a loaded Vite manifest
into the stable hydration options accepted by `createReactServerEntry(...)`.

```tsx
import { createReactViteAssetManifest } from '@fluojs/react/vite';
import { createReactServerEntry } from '@fluojs/react';

const assets = createReactViteAssetManifest({
  base: '/assets/',
  entries: {
    client: 'src/entry-client.tsx',
    server: 'src/entry-server.tsx',
  },
  manifest: viteManifest,
  nonce: cspNonce,
});

if (!assets.ok) {
  throw new Error(assets.diagnostics.map((diagnostic) => diagnostic.message).join('\n'));
}

return createReactServerEntry(<App assetMap={assets.manifest.assetMap} />, {
  ...assets.manifest.hydrationOptions,
});
```

`createReactViteAssetManifest(...)` accepts an already-loaded manifest value. It does not read the
filesystem, run Vite, create client bundles, or add a root dependency on Vite. The parsed manifest
schema is compatible with Vite's client manifest shape:

The manifest requires chunk `file` values and supports optional `src`, `name`, `isEntry`,
`isDynamicEntry`, `imports`, `css`, and `assets`. Selected entries resolve to `.js`, `.mjs`, or
`.cjs`. On `ok: true`, the result contains `manifest.hydrationOptions`, dependency-ordered
`manifest.css`, `manifest.js.modules`, `manifest.js.scripts`, defensive `manifest.assetMap`,
and resolved `manifest.serverEntry` and `manifest.clientEntry`. Imported chunks precede the
client entry; CSS is deduplicated. See the [Vite asset manifest detail guide](https://github.com/fluojs/fluo/blob/main/packages/react/docs/vite-asset-manifest.md)
for schema and output fields.

Expected manifest failures return diagnostics instead of throwing. Stable diagnostic codes are:

- `react-vite-manifest-missing-server-entry`
- `react-vite-manifest-missing-client-entry`
- `react-vite-manifest-malformed`
- `react-vite-manifest-unsupported-output-shape`

`@fluojs/react/vite` is separate from `@fluojs/vite`. Use `@fluojs/vite` in `vite.config.ts` for the
TC39 decorator transform used by fluo applications. Use `@fluojs/react/vite` in React SSR code to
parse React build assets and feed the existing hydration contract. Neither package owns file routes,
React-only route grammar, Next.js route segment conventions, RSC bundler behavior, or URL matching.
The manifest integration maps CSS/JS and icon asset URLs but does not serve their bytes. A Bun-hosted
application serves its existing Vite client output directory with
`createStaticAssetsMiddleware({ prefix: '/assets', source: createBunFileSystemAssetSource({ root: './dist/client' }) })`
registered in Factory `middleware` (imports from `@fluojs/http` and `@fluojs/platform-bun` respectively).
The URL prefix must match the manifest `base`; mount public icons under the corresponding output path.
The runnable `integration-apps/react-vite-ssr/` application shows this boundary with generated assets,
streamed Suspense content, direct React DOM hydration, and the client navigation subpath.
