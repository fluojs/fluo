# Vite Asset Manifest Integration

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./vite-integration.md)

Vite로 빌드한 React 애플리케이션에서 이미 로드한 Vite manifest를 `createReactServerEntry(...)`가 받는 안정
hydration option으로 바꿔야 할 때 `@fluojs/react/vite`를 사용합니다.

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

`createReactViteAssetManifest(...)`는 이미 로드된 manifest 값을 받습니다. Filesystem을 읽거나, Vite를
실행하거나, client bundle을 만들거나, root package에 Vite dependency를 추가하지 않습니다. 파싱하는 manifest
schema는 Vite client manifest 형태와 호환됩니다.

Manifest는 chunk `file` 값을 요구하고 선택적 `src`, `name`, `isEntry`, `isDynamicEntry`,
`imports`, `css`, `assets`를 지원합니다. 선택된 entry는 `.js`, `.mjs`, `.cjs`로 resolve됩니다.
`ok: true` 결과는 `manifest.hydrationOptions`, dependency order의 `manifest.css`,
`manifest.js.modules`, `manifest.js.scripts`, defensive `manifest.assetMap`,
resolve된 `manifest.serverEntry` 및 `manifest.clientEntry`를 포함합니다. Imported chunk는 client entry보다
먼저 정렬되고 CSS 중복은 제거됩니다. Schema 및 output field는
[Vite asset manifest 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/react/docs/vite-asset-manifest.ko.md)를 참고하세요.

예상 가능한 manifest failure는 throw하지 않고 diagnostics를 반환합니다. Stable diagnostic code는 다음입니다.

- `react-vite-manifest-missing-server-entry`
- `react-vite-manifest-missing-client-entry`
- `react-vite-manifest-malformed`
- `react-vite-manifest-unsupported-output-shape`

`@fluojs/react/vite`는 `@fluojs/vite`와 분리됩니다. `vite.config.ts`에서 fluo 애플리케이션의 TC39 decorator
transform이 필요하면 `@fluojs/vite`를 사용하세요. React SSR code에서 React build asset을 파싱해 기존 hydration
contract에 공급해야 하면 `@fluojs/react/vite`를 사용하세요. 두 패키지 모두 file route, React-only route grammar,
Next.js route segment convention, RSC bundler behavior, URL matching을 소유하지 않습니다.
Manifest integration은 CSS/JS와 icon asset URL을 매핑하지만 해당 byte를 제공하지 않습니다. Bun 호스팅
애플리케이션은 기존 Vite client output 디렉터리를
`createStaticAssetsMiddleware({ prefix: '/assets', source: createBunFileSystemAssetSource({ root: './dist/client' }) })`
로 제공하고 Factory `middleware`에 등록하세요(각각 `@fluojs/http`, `@fluojs/platform-bun`에서 import).
URL prefix는 manifest `base`와 일치해야 하며 public icon도 해당 output 경로 아래에 배치해야 합니다.
실행 가능한 `integration-apps/react-vite-ssr/` 애플리케이션은 생성된 asset, streamed Suspense content,
직접적인 React DOM hydration, client navigation subpath를 통해 이 경계를 보여줍니다.
