# Vite asset manifest

[All topics](./README.md) · [Related section](./guides/vite-integration.md#vite-asset-manifest-integration) · [한국어](./vite-asset-manifest.ko.md)

## Manifest schema

| Field | Required | Meaning |
| --- | --- | --- |
| `file` | yes | JavaScript output file for a chunk. Selected server/client entries must resolve to `.js`, `.mjs`, or `.cjs`. |
| `src` / `name` | no | Secondary lookup keys for the explicit `entries.server` and `entries.client` selectors. |
| `isEntry` / `isDynamicEntry` | no | Vite entry markers retained for diagnostics and future compatibility. |
| `imports` | no | Static imported chunk ids. Imported chunks are ordered before the client entry. |
| `css` | no | Stylesheet files emitted for a chunk. The returned `manifest.css` keeps dependency order and removes duplicates. |
| `assets` | no | Static asset files copied into the returned `assetMap`. |

## Successful result

The successful result contains:

- `manifest.hydrationOptions` — `assetMap`, `bootstrapModules`, `bootstrapScripts`, trusted
  `bootstrapScriptContent`, `identifierPrefix`, and `nonce` shaped for `createReactServerEntry(...)`.
- `manifest.css` — stylesheet URLs for the application-rendered document head before hydration
  scripts.
- `manifest.js.modules` and `manifest.js.scripts` — module scripts derived from the Vite client
  import graph and caller-provided classic scripts.
- `manifest.assetMap` — a defensive snapshot of manifest keys, source names, emitted files, CSS, and
  static assets mapped to public URLs.
- `manifest.serverEntry` and `manifest.clientEntry` — resolved React server/client entries.

## Diagnostics

Expected manifest failures return diagnostics instead of throwing. Stable diagnostic codes are:

- `react-vite-manifest-missing-server-entry`
- `react-vite-manifest-missing-client-entry`
- `react-vite-manifest-malformed`
- `react-vite-manifest-unsupported-output-shape`

See the [guide’s integration example and asset-serving boundary](./guides/vite-integration.md#vite-asset-manifest-integration).
