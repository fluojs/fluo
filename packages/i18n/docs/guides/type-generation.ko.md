# Catalog Type Generation

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./type-generation.md)

Catalog type generation은 Node-oriented `@fluojs/i18n/typegen` tooling subpath에서 제공합니다. 이 기능은 `I18nService.translate(key: string, ...)`를 좁히지 않습니다. 애플리케이션은 type-safe translation key 변수 또는 typed translation facade가 필요한 위치에서 generated helper type을 선택적으로 사용할 수 있습니다.

```ts
import { generateI18nCatalogTypesFromDirectory } from '@fluojs/i18n/typegen';

const declarations = await generateI18nCatalogTypesFromDirectory({
  rootDir: new URL('./locales', import.meta.url).pathname,
});
```

Directory helper는 `${rootDir}/${locale}/**/*.json`을 scan하고, 각 JSON 파일을 `I18nMessageTree`로 validate한 뒤 deterministic TypeScript declaration text를 생성합니다. Filesystem namespace path는 loader가 받는 형태 그대로 보존됩니다. 예를 들어 `locales/en/admin/common.json`은 namespace `admin/common`을 제공하고, nested leaf는 `admin/common.dashboard.title` 같은 fully qualified key가 됩니다. 이는 namespace를 그대로 prefix하는 `I18nService.translate('dashboard.title', { namespace: 'admin/common', ... })` lookup과 일치합니다.

Custom pipeline 또는 remote catalog에는 in-memory message tree에서 생성할 수 있습니다.

```ts
import { generateI18nCatalogTypes } from '@fluojs/i18n/typegen';

const declarations = generateI18nCatalogTypes([
  {
    locale: 'en',
    namespace: 'admin/common',
    messages: {
      dashboard: {
        title: 'Dashboard',
      },
    },
  },
]);
```

Generated declaration에는 fully qualified key union, namespace union, namespace-to-leaf-key map, opt-in typed facade type이 포함됩니다. 명시적인 facade 타입 주석은 bound `translate`를 좁히지만 `satisfies`만 사용하면 넓은 `key: string` signature를 유지합니다. Namespace 및 typed facade 예제는 [catalog type generation 상세 가이드](https://github.com/fluojs/fluo/blob/main/packages/i18n/docs/catalog-typegen.ko.md)를 참고하세요.

이 helper declaration은 type-only이며 application-owned입니다. Runtime wrapper를 추가하지 않고, framework bridge를 import하지 않으며, 넓은 runtime `I18nService.translate(key: string, options)` signature도 바꾸지 않습니다.

두 helper 모두 locale 간 key를 deduplicate하고 stable diff를 위해 output을 sort하며, invalid catalog shape는 `I18N_INVALID_CATALOG`, unsafe locale 또는 namespace path는 `I18N_INVALID_LOADER_OPTIONS`로 거부합니다. Custom output name은 유효하고 서로 다른 TypeScript identifier여야 하며, invalid 또는 충돌하는 name은 `I18N_INVALID_OPTIONS`로 거부합니다.
