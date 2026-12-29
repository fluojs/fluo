# Catalog type generation

[전체 주제](./README.ko.md) · [관련 항목](./guides/type-generation.ko.md#catalog-type-generation) · [English](./catalog-typegen.md)

## Namespace declaration

Directory helper는 `${rootDir}/${locale}/**/*.json`을 scan하고, 각 JSON 파일을 `I18nMessageTree`로 validate한 뒤 deterministic TypeScript declaration text를 생성합니다. Filesystem namespace path는 loader가 받는 형태 그대로 보존됩니다. 예를 들어 `locales/en/admin/common.json`은 namespace `admin/common`을 제공하고, nested leaf는 `admin/common.dashboard.title` 같은 fully qualified key가 됩니다. 이는 namespace를 그대로 prefix하는 `I18nService.translate('dashboard.title', { namespace: 'admin/common', ... })` lookup과 일치합니다.

Generated declaration text에는 fully qualified key union, namespace union, namespace-to-leaf-key map, opt-in typed facade type이 포함됩니다. 예를 들어 `admin/common.dashboard.title`은 fully qualified key로 사용할 수 있고, 같은 메시지는 `I18nCatalogNamespaceKey<"admin/common">`을 통해 namespace `admin/common`과 leaf key `dashboard.title` 조합으로 표현할 수 있습니다.

## Typed facade

```ts
import type { I18nCatalogTypedService } from './generated-i18n-catalog.d.ts';

const typedI18n: I18nCatalogTypedService = {
  translate: i18n.translate.bind(i18n),
  translateInNamespace: (namespace, key, options) => i18n.translate(key, { ...options, namespace }),
};

typedI18n.translate('admin/common.dashboard.title', { locale: 'en' });
typedI18n.translateInNamespace('admin/common', 'dashboard.title', { locale: 'en' });
```

명시적인 타입 주석은 bound `translate`를 generated catalog key로 좁힙니다. `satisfies`만 사용하면 객체의 호환성을 검사하지만 넓은 `key: string` signature는 유지됩니다.

이 helper declaration은 type-only이며 application-owned입니다. Runtime wrapper를 추가하지 않고, framework bridge를 import하지 않으며, 넓은 runtime `I18nService.translate(key: string, options)` signature도 바꾸지 않습니다.

- [Typegen 구현](../src/typegen.ts)
- [Typegen regression](../src/typegen.test.ts)
