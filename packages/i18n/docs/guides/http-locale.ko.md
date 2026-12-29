# HTTP Locale Context Adapter

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./http-locale.md)

HTTP request locale helper는 `@fluojs/i18n/http` subpath에서만 제공됩니다. 따라서 root `@fluojs/i18n` entry point는 프레임워크 비종속으로 유지되며 `@fluojs/http`를 import하지 않습니다.

```ts
import { I18nService } from '@fluojs/i18n';
import { createAcceptLanguageLocalePolicyResolver, getHttpLocale, resolveHttpLocale } from '@fluojs/i18n/http';
import type { RequestContext } from '@fluojs/http';

const i18n = I18nService.create({
  defaultLocale: 'en',
  supportedLocales: ['en', 'ko'],
  catalogs: {
    en: { app: { title: 'Welcome' } },
  },
});

const acceptLanguage = createAcceptLanguageLocalePolicyResolver({ normalizeToSupportedLocale: false });

async function bindRequestLocale(ctx: RequestContext) {
  return resolveHttpLocale(ctx, {
    defaultLocale: 'en',
    supportedLocales: ['en', 'ko'],
    resolvers: [acceptLanguage],
  });
}

function handler(ctx: RequestContext) {
  const locale = getHttpLocale(ctx)?.locale ?? 'en';
  // resolve된 로케일로 서비스 사용
  return i18n.translate('app.title', { locale, defaultValue: 'Welcome' });
}
```

Adapter는 의도적으로 explicit합니다:

- `setHttpLocale(ctx, locale, metadata)`는 `createContextKey(...)`를 사용해 현재 `RequestContext`에 locale metadata를 저장합니다.
- `getHttpLocale(ctx)`는 global fallback 없이 metadata를 읽습니다.
- `parseAcceptLanguage(header)`는 q-value 순서로 valid `Accept-Language` range를 parse하고 invalid 또는 q=0 entry를 무시합니다.
- `createAcceptLanguageLocalePolicyResolver(...)`는 `Accept-Language` 헤더에서 명시적 정규화(`normalizeToSupportedLocale`, 기본값 `true`) 및 선택적 와일드카드 정책(`wildcardLocale`)을 통해 지원 로케일을 선택합니다.
- `resolveHttpLocale(ctx, options)`는 application-provided resolver를 배열 순서대로 실행하고 invalid 또는 unsupported resolver output을 무시하며, 아무 resolver도 match하지 않으면 `defaultLocale`을 source `default`로 저장합니다.

Wildcard `*` range는 parse되지만 자동으로 locale을 선택하지는 않습니다. Wildcard별 동작이 필요한 애플리케이션은 제공된 `Accept-Language` resolver 앞이나 뒤에 resolver를 추가할 수 있습니다.

예를 들어 이 resolver는 explicit user range를 먼저 유지하고, `*`는 fallback-only로 취급하며, explicit range가 match하지 않을 때만 첫 번째 configured supported locale을 선택합니다.

```ts
const acceptLanguagePolicy = createAcceptLanguageLocalePolicyResolver({
  wildcardLocale: 'firstSupportedLocale',
});
```
