import { describe, expect, it } from 'vitest';
import {
  bindLocale,
  createCookieLocaleResolver,
  createHeaderLocalePolicyResolver,
  createQueryLocaleResolver,
  createStorageLocaleResolver,
  createWeakMapLocaleStore,
  getAdapterLocale,
  type LocaleAdapterResolver,
  resolveLocale,
  setAdapterLocale,
} from './adapters.js';
import { createAcceptLanguageLocalePolicyResolver, type HttpLocaleResolver, resolveHttpLocale } from './http.js';

type HttpRequestContext = Parameters<typeof resolveHttpLocale>[0];

interface TransportContext {
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly query?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly cookies?: Readonly<Record<string, string | undefined>>;
  readonly storage?: Readonly<Record<string, string | undefined>>;
}

function createMockHttpContext(headers: HttpRequestContext['request']['headers'] = {}): HttpRequestContext {
  const responseHeaders: Record<string, string | string[]> = {};

  return {
    container: {
      async dispose() {},
      async resolve() {
        throw new Error('No providers are registered in this test request context.');
      },
    },
    metadata: {},
    request: {
      body: undefined,
      cookies: {},
      headers,
      method: 'GET',
      params: {},
      path: '/localized',
      query: {},
      raw: {},
      url: '/localized',
    },
    requestId: 'req_locale',
    response: {
      committed: false,
      headers: responseHeaders,
      redirect() {},
      send() {},
      setHeader(name: string, value: string | string[]) {
        responseHeaders[name] = value;
      },
      setStatus(code: number) {
        this.statusCode = code;
      },
      statusCode: 200,
    },
  };
}

describe('@fluojs/i18n/adapters locale adapter surface', () => {
  it('exposes adapter helpers on the dedicated subpath', async () => {
    const adapters = await import('./adapters.js');

    expect(Object.keys(adapters).sort()).toEqual([
      'bindLocale',
      'createCookieLocaleResolver',
      'createHeaderLocalePolicyResolver',
      'createQueryLocaleResolver',
      'createStorageLocaleResolver',
      'createWeakMapLocaleStore',
      'getAdapterLocale',
      'resolveLocale',
      'setAdapterLocale',
    ]);
  });

  it('resolves header, query, cookie, and storage adapters in explicit order', () => {
    const context: TransportContext = {
      cookies: { locale: 'ko' },
      headers: { 'accept-language': 'fr;q=1, ko;q=0.9' },
      query: { locale: 'en' },
      storage: { locale: 'ja' },
    };

    const locale = resolveLocale(context, {
      defaultLocale: 'en',
      resolvers: [
        createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale }),
        createCookieLocaleResolver({ getCookieValue: (ctx) => ctx.cookies?.locale }),
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.['accept-language'],
          normalizeToSupportedLocale: false,
        }),
        createStorageLocaleResolver({ getStoredLocale: (ctx) => ctx.storage?.locale }),
      ],
      supportedLocales: ['en', 'ko', 'fr', 'ja'],
    });

    expect(locale).toEqual({ locale: 'en', source: 'query' });
  });

  it('supports Accept-Language style header fallback without HTTP imports in adapter callers', () => {
    const context: TransportContext = {
      headers: { metadata: ['invalid locale;q=1', 'fr;q=0.6, ko;q=0.9, *;q=0.8'] },
    };

    const locale = resolveLocale(context, {
      defaultLocale: 'en',
      resolvers: [
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.metadata,
          normalizeToSupportedLocale: false,
          source: 'grpc-metadata',
        }),
      ],
      supportedLocales: ['en', 'ko'],
    });

    expect(locale).toEqual({ locale: 'ko', source: 'grpc-metadata' });
  });

  it('matches adapter Accept-Language ranges case-insensitively while preserving supported locale spelling', () => {
    const context: TransportContext = {
      headers: { metadata: 'EN-us;q=1, KO;q=0.8' },
    };

    const locale = resolveLocale(context, {
      defaultLocale: 'ko-KR',
      resolvers: [
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.metadata,
          normalizeToSupportedLocale: false,
          source: 'grpc-metadata',
        }),
      ],
      supportedLocales: ['en-US', 'ko-KR'],
    });

    expect(locale).toEqual({ locale: 'en-US', source: 'grpc-metadata' });
  });

  it('keeps query, cookie, storage, and custom resolver locale validation case-sensitive', () => {
    const context: TransportContext = {
      cookies: { locale: 'KO-kr' },
      headers: { metadata: 'EN-us;q=1' },
      query: { locale: 'EN-us' },
      storage: { locale: 'ko-kr' },
    };
    const wrongCaseCustom: LocaleAdapterResolver<TransportContext> = () => ({ locale: 'en-us', source: 'custom' });

    const locale = resolveLocale(context, {
      defaultLocale: 'ko-KR',
      resolvers: [
        createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale }),
        createCookieLocaleResolver({ getCookieValue: (ctx) => ctx.cookies?.locale }),
        createStorageLocaleResolver({ getStoredLocale: (ctx) => ctx.storage?.locale }),
        wrongCaseCustom,
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.metadata,
          normalizeToSupportedLocale: false,
          source: 'grpc-metadata',
        }),
      ],
      supportedLocales: ['en-US', 'ko-KR'],
    });

    expect(locale).toEqual({ locale: 'en-US', source: 'grpc-metadata' });
  });

  it('ignores empty, invalid, and unsupported adapter output before using storage fallback', () => {
    const context: TransportContext = {
      cookies: { locale: '' },
      query: { locale: ['invalid locale', 'ko'] },
      storage: { locale: 'ko' },
    };
    const invalidObject: LocaleAdapterResolver<TransportContext> = () => ({ locale: 'en', source: 123 });

    const locale = resolveLocale(context, {
      defaultLocale: 'en',
      resolvers: [
        createCookieLocaleResolver({ getCookieValue: (ctx) => ctx.cookies?.locale }),
        createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale }),
        invalidObject,
        createStorageLocaleResolver({ getStoredLocale: (ctx) => ctx.storage?.locale, source: 'socket-data' }),
      ],
      supportedLocales: ['en', 'ko'],
    });

    expect(locale).toEqual({ locale: 'ko', source: 'socket-data' });
  });

  it('uses the configured default locale when no non-HTTP resolver matches', () => {
    const context: TransportContext = {
      headers: { 'accept-language': 'fr;q=1, *;q=0.8' },
      query: { locale: 'invalid locale' },
    };

    const locale = resolveLocale(context, {
      defaultLocale: 'en',
      resolvers: [
        createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale }),
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.['accept-language'],
          normalizeToSupportedLocale: false,
        }),
      ],
      supportedLocales: ['en', 'ko'],
    });

    expect(locale).toEqual({ locale: 'en', source: 'default' });
  });

  it('keeps adapter wildcard ranges fallback-only unless the policy resolver is selected', () => {
    const context: TransportContext = { headers: { 'accept-language': '*;q=1' } };

    expect(
      resolveLocale(context, {
        defaultLocale: 'en',
        resolvers: [
          createHeaderLocalePolicyResolver({
            getHeader: (ctx) => ctx.headers?.['accept-language'],
            normalizeToSupportedLocale: false,
          }),
        ],
        supportedLocales: ['en', 'ko'],
      }),
    ).toEqual({ locale: 'en', source: 'default' });
    expect(
      resolveLocale(context, {
        defaultLocale: 'en',
        resolvers: [
          createHeaderLocalePolicyResolver({
            getHeader: (ctx) => ctx.headers?.['accept-language'],
            wildcardLocale: 'firstSupportedLocale',
          }),
        ],
        supportedLocales: ['ko', 'en'],
      }),
    ).toEqual({ locale: 'ko', source: 'accept-language' });
  });

  it('keeps explicit adapter locale preferences ahead of wildcard policy fallbacks', () => {
    const context: TransportContext = { headers: { 'accept-language': '*;q=1, en-US;q=0.5' } };

    const locale = resolveLocale(context, {
      defaultLocale: 'ko',
      resolvers: [
        createHeaderLocalePolicyResolver({
          getHeader: (ctx) => ctx.headers?.['accept-language'],
          wildcardLocale: 'defaultLocale',
        }),
      ],
      supportedLocales: ['en', 'ko'],
    });

    expect(locale).toEqual({ locale: 'en', source: 'accept-language' });
  });

  it('rejects invalid and unsupported default locales before storing metadata', () => {
    const context: TransportContext = { query: { locale: 'ko' } };
    const store = createWeakMapLocaleStore<TransportContext>();

    expect(() =>
      bindLocale(context, {
        defaultLocale: 'invalid locale',
        resolvers: [createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale })],
        store,
        supportedLocales: ['en', 'ko'],
      }),
    ).toThrow(TypeError);
    expect(() =>
      bindLocale(context, {
        defaultLocale: 'fr',
        resolvers: [createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale })],
        store,
        supportedLocales: ['en', 'ko'],
      }),
    ).toThrow(TypeError);
    expect(getAdapterLocale(store, context)).toBeUndefined();
  });

  it('rejects default locale casing that does not exactly match supportedLocales before storing metadata', () => {
    const context: TransportContext = { headers: { metadata: 'EN-us;q=1' } };
    const store = createWeakMapLocaleStore<TransportContext>();

    expect(() =>
      bindLocale(context, {
        defaultLocale: 'ko-kr',
        resolvers: [
          createHeaderLocalePolicyResolver({
            getHeader: (ctx) => ctx.headers?.metadata,
            normalizeToSupportedLocale: false,
          }),
        ],
        store,
        supportedLocales: ['en-US', 'ko-KR'],
      }),
    ).toThrow(TypeError);

    expect(getAdapterLocale(store, context)).toBeUndefined();
  });

  it('stores metadata per non-HTTP context without leaking between contexts', () => {
    const store = createWeakMapLocaleStore<TransportContext>();
    const contextA: TransportContext = { query: { locale: 'ko' } };
    const contextB: TransportContext = { query: { locale: 'en' } };
    const contextAKeys = Object.keys(contextA);
    const contextBKeys = Object.keys(contextB);

    const resolvedA = bindLocale(contextA, {
      defaultLocale: 'en',
      resolvers: [createQueryLocaleResolver({ getQueryValue: (ctx) => ctx.query?.locale })],
      store,
      supportedLocales: ['en', 'ko'],
    });
    setAdapterLocale(store, contextB, 'en', { source: 'manual' });

    expect(resolvedA).toEqual({ locale: 'ko', source: 'query' });
    expect(getAdapterLocale(store, contextA)).toEqual({ locale: 'ko', source: 'query' });
    expect(getAdapterLocale(store, contextB)).toEqual({ locale: 'en', source: 'manual' });
    expect(Object.keys(contextA)).toEqual(contextAKeys);
    expect(Object.keys(contextB)).toEqual(contextBKeys);
    expect(contextA).toEqual({ query: { locale: 'ko' } });
    expect(contextB).toEqual({ query: { locale: 'en' } });
  });

  it('preserves current HTTP helper behavior while sharing locale validation semantics', () => {
    const adapterContext: TransportContext = { headers: { 'accept-language': 'ko;q=1' } };
    const httpContext = createMockHttpContext({ 'accept-language': 'ko;q=1' });
    const adapterResolver = createHeaderLocalePolicyResolver<TransportContext>({
      getHeader: (ctx) => ctx.headers?.['accept-language'],
      normalizeToSupportedLocale: false,
    });
    const httpResolver: HttpLocaleResolver = createAcceptLanguageLocalePolicyResolver({
      normalizeToSupportedLocale: false,
    });

    expect(
      resolveLocale(adapterContext, {
        defaultLocale: 'en',
        resolvers: [adapterResolver],
        supportedLocales: ['en', 'ko'],
      }),
    ).toEqual({ locale: 'ko', source: 'accept-language' });
    expect(
      resolveHttpLocale(httpContext, {
        defaultLocale: 'en',
        resolvers: [httpResolver],
        supportedLocales: ['en', 'ko'],
      }),
    ).toEqual({ locale: 'ko', source: 'accept-language' });
  });

  it('keeps resolver-chain provenance parity after invalid candidates', () => {
    const adapterContext: TransportContext = {};
    const httpContext = createMockHttpContext();
    const unsupportedAdapter: LocaleAdapterResolver<TransportContext> = () => ({ locale: 'fr', source: 'unsupported' });
    const selectedAdapter: LocaleAdapterResolver<TransportContext> = () => ({ locale: 'ko', source: 'selected' });
    const unsupportedHttp: HttpLocaleResolver = () => ({ locale: 'fr', source: 'unsupported' });
    const selectedHttp: HttpLocaleResolver = () => ({ locale: 'ko', source: 'selected' });

    expect(
      resolveLocale(adapterContext, {
        defaultLocale: 'en',
        resolvers: [unsupportedAdapter, selectedAdapter],
        supportedLocales: ['en', 'ko'],
      }),
    ).toEqual({ locale: 'ko', source: 'selected' });
    expect(
      resolveHttpLocale(httpContext, {
        defaultLocale: 'en',
        resolvers: [unsupportedHttp, selectedHttp],
        supportedLocales: ['en', 'ko'],
      }),
    ).toEqual({ locale: 'ko', source: 'selected' });
  });
});
