# Core metadata 경계

[English](./core-metadata.md)

`@fluojs/core`를 import해도 전역 polyfill을 설치하지 않습니다. 데코레이터 평가 전에 `@fluojs/core/metadata-preload`를 로드하거나 dynamic import 전에 `ensureMetadataSymbol()`을 호출하세요. 공개 요청 바인딩 경계는 `@fluojs/core/request-pipeline`이고 `@fluojs/core/internal`은 프레임워크 소유 코드 전용입니다.

`path:packages/core/src/metadata/injection.ts:47-71`의 주입 스키마 reader는 저장된 키와 표준 데코레이터 metadata bag의 키를 합칩니다. 병합 구현은 다음과 같습니다.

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

각 키가 처음 나타난 위치를 보존합니다. 키의 이름에서 실제 스키마 항목을 얻는 과정은 `path:packages/core/src/metadata/injection.ts:47-71`의 값 조회 부분에서 확인할 수 있습니다.
