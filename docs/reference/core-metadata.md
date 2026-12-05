# Core metadata boundaries

[한국어](./core-metadata.ko.md)

Importing `@fluojs/core` does not install a global polyfill. Use `@fluojs/core/metadata-preload` before decorator evaluation, or call `ensureMetadataSymbol()` before a dynamic import. Use `@fluojs/core/request-pipeline` for the public request binding seam; `@fluojs/core/internal` is for framework-owned code.

The injection schema reader at `path:packages/core/src/metadata/injection.ts:47-71` combines stored keys with keys from the standard decorator metadata bag. Its merge implementation is:

`path:packages/core/src/metadata/shared.ts:396-417`
```typescript
export function mergeMetadataPropertyKeys<TStored, TStandard>(
  stored: ReadonlyMap<MetadataPropertyKey, TStored> | undefined,
  standard: ReadonlyMap<MetadataPropertyKey, TStandard> | undefined,
): MetadataPropertyKey[] {
  const keys: MetadataPropertyKey[] = [];
  const seen = new Set<MetadataPropertyKey>();

  for (const source of [stored, standard]) {
    if (!source) {
      continue;
    }

    for (const key of source.keys()) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }

  return keys;
}
```

The merge preserves the first occurrence of each key. To trace how a key becomes a schema entry rather than just a name, follow the value lookup in `path:packages/core/src/metadata/injection.ts:47-71`.
