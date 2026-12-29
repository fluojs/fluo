# Vite asset manifest

[전체 주제](./README.ko.md) · [관련 항목](./guides/vite-integration.ko.md#vite-asset-manifest-integration) · [English](./vite-asset-manifest.md)

## Manifest schema

| Field | Required | Meaning |
| --- | --- | --- |
| `file` | yes | chunk의 JavaScript output file입니다. 선택된 server/client entry는 `.js`, `.mjs`, `.cjs`로 끝나야 합니다. |
| `src` / `name` | no | 명시적인 `entries.server` 및 `entries.client` selector를 위한 secondary lookup key입니다. |
| `isEntry` / `isDynamicEntry` | no | diagnostics 및 future compatibility를 위해 보존되는 Vite entry marker입니다. |
| `imports` | no | static imported chunk id입니다. imported chunk는 client entry보다 먼저 정렬됩니다. |
| `css` | no | chunk가 emit한 stylesheet file입니다. 반환되는 `manifest.css`는 dependency order를 유지하고 중복을 제거합니다. |
| `assets` | no | 반환되는 `assetMap`에 복사되는 static asset file입니다. |

## 성공 결과

성공 결과는 다음을 포함합니다.

- `manifest.hydrationOptions` — `createReactServerEntry(...)`에 바로 넘길 수 있는 `assetMap`,
  `bootstrapModules`, `bootstrapScripts`, trusted `bootstrapScriptContent`, `identifierPrefix`, `nonce`입니다.
- `manifest.css` — hydration script보다 먼저 application-rendered document head에 넣을 stylesheet URL입니다.
- `manifest.js.modules` 및 `manifest.js.scripts` — Vite client import graph에서 나온 module script와 caller가
  제공한 classic script입니다.
- `manifest.assetMap` — manifest key, source name, emitted file, CSS, static asset을 public URL에 매핑한
  defensive snapshot입니다.
- `manifest.serverEntry` 및 `manifest.clientEntry` — resolve된 React server/client entry입니다.

## Diagnostics

예상 가능한 manifest failure는 throw하지 않고 diagnostics를 반환합니다. Stable diagnostic code는 다음입니다.

- `react-vite-manifest-missing-server-entry`
- `react-vite-manifest-missing-client-entry`
- `react-vite-manifest-malformed`
- `react-vite-manifest-unsupported-output-shape`

[관련 문서의 통합 예제와 asset-serving 경계](./guides/vite-integration.ko.md#vite-asset-manifest-integration)를 참고하세요.
