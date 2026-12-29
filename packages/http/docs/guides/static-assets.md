# Static Asset Delivery

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./static-assets.ko.md)

`createStaticAssetsMiddleware(...)` serves only `GET` and `HEAD` requests through an explicit application-owned `StaticAssetSource`. The portable HTTP package never assumes filesystem access, so Web and edge applications must provide their own source instead of receiving an implicit Node fallback.

The middleware decodes each URL segment once and rejects traversal, encoded separators, backslashes, and NUL before it asks the source to resolve anything. Dotfiles use an explicit policy: `allow` resolves them, `ignore` leaves the request to later middleware/routes, and `deny` commits `403`, including a configured dotfile index. Directory indexes are disabled by default and are considered only for a trailing-slash URL.

```ts
import { createStaticAssetsMiddleware } from '@fluojs/http';
import { createNodeFileSystemAssetSource } from '@fluojs/platform-nodejs';

const assets = createStaticAssetsMiddleware({
  cacheControl: 'public, max-age=3600',
  index: ['index.html'],
  prefix: '/assets',
  source: createNodeFileSystemAssetSource({
    precompressed: true,
    root: './public',
  }),
});
```

Register `assets` in runtime bootstrap `middleware`. The selected representation owns MIME type, exact bytes and length, `ETag`, `Last-Modified`, and optional `Content-Encoding`; static writes bypass adapter dynamic compression so those values remain coherent for full `GET`, `HEAD`, conditional fields, `Range`, and `If-Range`. A source selects only request-acceptable `br`, `gzip`, or identity bytes, returns an explicit no-representation outcome for bodyless `406`, and uses `Vary: Accept-Encoding` whenever selection can vary. Byte ranges address the selected encoded representation.

On Bun, use the same middleware and register it in the application's Factory `middleware` with the Bun-supported source instead of importing the Node-only source:

```ts
import { createStaticAssetsMiddleware } from '@fluojs/http';
import { createBunFileSystemAssetSource } from '@fluojs/platform-bun';

const assets = createStaticAssetsMiddleware({
  prefix: '/assets',
  source: createBunFileSystemAssetSource({ root: './dist/client', precompressed: true }),
});
```

The `root` directory must exist. The source snapshots verified files beneath it, rejects symlink escapes, and lets missing files fall through; middleware retains dotfile, index, conditional, range, cache, and cancellation policy.
