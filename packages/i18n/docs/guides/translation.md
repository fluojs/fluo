# Core Translation

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./translation.ko.md)

The `I18nService` provides deterministic translation lookup.

```ts
import { I18nService } from '@fluojs/i18n';

const i18n = I18nService.create({
  defaultLocale: 'en',
  supportedLocales: ['en', 'ko'],
  fallbackLocales: { ko: ['en'] },
  catalogs: {
    en: { app: { title: 'Hello {{ name }}' } },
    ko: { app: { title: '안녕하세요 {{ name }}' } },
  },
});

// Translation with interpolation
const title = i18n.translate('app.title', {
  locale: 'ko',
  values: { name: 'fluo' },
});
```

### Fallback Behavior

Both catalog lookup passes use the same deduplicated order: the requested locale, configured `fallbackLocales` (a per-locale map or a global array), then `defaultLocale`.

1. In each locale, first look for the full key directly at the catalog root. If the root has no such key, follow the nested path split on dots. If the full key exists at the root but points to an object, this pass treats that locale as a miss.
2. Only if the first pass misses across all locales, retry in the same locale order. Follow nested path segments and look for the remaining dotted suffix as a single key at each child object. For example, `{ common: { 'action.save': 'Save' } }` can be read with `common.action.save` or with `action.save` and `namespace: 'common'`. An existing fallback message from the first pass still beats a dotted literal in the requested locale.
3. If both passes miss, use the per-call `defaultValue`, then the `missingMessage` hook.

Only own string properties are messages. An empty string counts as a match; objects and inherited properties do not.

If no message is found, an `I18nError` is thrown with code `I18N_MISSING_MESSAGE`.
