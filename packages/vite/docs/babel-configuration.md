# Babel configuration and diagnostics

[All topics](./README.md)

<p><strong><kbd>English</kbd></strong> <a href="./babel-configuration.ko.md"><kbd>한국어</kbd></a></p>

The [package README](../README.md#decorator-transform-boundary) owns the public transform contract, prerequisites and limitations. This guide expands its `babelConfigFile` usage for workspaces that need an explicit Babel configuration.

## Selecting a configuration

The default `false` disables Babel configuration discovery. To select an existing root configuration, pass a filesystem path or a `file://` URL string. For example, in a `vite.config.ts` configuration fragment:

```ts
import { fluoDecoratorsPlugin } from '@fluojs/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    fluoDecoratorsPlugin({
      babelConfigFile: new URL('./babel.config.cjs', import.meta.url).href,
    }),
  ],
});
```

Author the referenced Babel configuration separately. Alternatively, pass a `(filePath) => string` callback when the workspace needs to select a configuration per module. The callback runs for each eligible source module with its source path after Vite query suffix removal, and can return either a filesystem path or a `file://` URL string. URL strings are converted to filesystem paths before Babel loads the configuration.

The custom configuration replaces the built-in Babel presets; it does not establish a guarantee for arbitrary configuration contents. The README's standard decorator transform and support boundaries still apply.

## Transform diagnostics

- An invalid `file://` URL that cannot be converted to a filesystem path reports the original URL and source path, with the conversion error as `cause`.
- A missing selected configuration reports `babelConfigFile not found`; a configuration loading failure reports `Failed to load babelConfigFile`. These diagnostics identify the configuration and source and retain the underlying error as `cause`, rather than suggesting that Babel peers be reinstalled.
- Genuine missing Babel peers retain the transform-time installation guidance for `@babel/core`, `@babel/plugin-proposal-decorators`, and `@babel/preset-typescript`.

See the [transform implementation](../src/decorators-plugin.ts) for the configuration selection and diagnostic boundaries.
