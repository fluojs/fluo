import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { resolveCatalogMessage } from './catalog.js';
import { I18nError, I18nService, type I18nModuleOptions, type I18nTranslateOptions } from './index.js';
import { IcuI18nService } from './icu.js';
import type { I18nIcuValues } from './icu.js';
import { localizeValidationIssue } from './validation.js';

// Reproduce the previous v1 translation path for valid requests using its unchanged single-locale lookup.
class LegacyV1Core extends I18nService {
  override translate(key: string, { locale, namespace, values, defaultValue }: I18nTranslateOptions): string {
    const resolvedKey = namespace === undefined ? key : `${namespace}.${key}`;
    const attemptedLocales = this.resolveLocales(locale);
    const { catalogs, missingMessage } = this.snapshotOptions();
    const catalogMessage = attemptedLocales
      .map((candidate) => resolveCatalogMessage(catalogs?.[candidate], resolvedKey))
      .find((message) => message !== undefined);
    const message = catalogMessage ?? defaultValue ?? missingMessage?.({ attemptedLocales, key: resolvedKey, locale, values });
    if (message === undefined) {
      throw new I18nError(`Missing i18n message: ${resolvedKey}`, 'I18N_MISSING_MESSAGE');
    }

    return values === undefined ? message : message.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (placeholder, name: string) =>
      Object.hasOwn(values, name) ? String(values[name] ?? '') : placeholder,
    );
  }
}

function expectI18nCode(action: () => unknown, code: I18nError['code']): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(I18nError);
    expect((error as I18nError).code).toBe(code);
    return;
  }

  throw new Error(`Expected action to fail with ${code}.`);
}

function readPackageExports(): unknown {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
}

function hasIcuSubpathExport(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, 'exports')) {
    return false;
  }

  const packageJson = value as { readonly exports?: unknown };
  const exportsField = packageJson.exports;

  return typeof exportsField === 'object' && exportsField !== null && Object.hasOwn(exportsField, './icu');
}

describe('@fluojs/i18n/icu MessageFormat subpath', () => {
  it('exposes ICU helpers on the dedicated subpath', async () => {
    const icu = await import('./icu.js');

    expect(Object.keys(icu).sort()).toEqual(['IcuI18nService']);
    expect(hasIcuSubpathExport(readPackageExports())).toBe(true);
  });

  it('formats ICU plural messages and preserves core simple interpolation before formatting', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          inbox: 'Hello {{ name }}. {count, plural, =0 {No messages} one {One message} other {# messages}}.',
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expect(service.translate('inbox', { locale: 'en', values: { count: 0, name: 'Mina' } })).toBe('Hello Mina. No messages.');
    expect(service.translate('inbox', { locale: 'en', values: { count: 1, name: 'Mina' } })).toBe('Hello Mina. One message.');
    expect(service.translate('inbox', { locale: 'en', values: { count: 5, name: 'Mina' } })).toBe('Hello Mina. 5 messages.');
  });

  it('formats select messages with nested plural branches and nested placeholders', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          invite:
            '{gender, select, female {{host} invited {count, plural, one {one guest} other {# guests}}} male {{host} invited {count, plural, one {one guest} other {# guests}}} other {{host} invited {count, plural, one {one guest} other {# guests}}}}',
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expect(service.translate('invite', { locale: 'en', values: { count: 2, gender: 'female', host: 'Sara' } })).toBe(
      'Sara invited 2 guests',
    );
    expect(service.translate('invite', { locale: 'en', values: { count: 1, gender: 'other', host: 'Alex' } })).toBe(
      'Alex invited one guest',
    );
  });

  it('uses core fallback and default-value behavior before ICU formatting', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          cart: '{count, plural, one {One item} other {# items}} in {place}',
        },
        ko: {},
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    expect(service.translate('cart', { locale: 'ko', values: { count: 3, place: 'cart' } })).toBe('3 items in cart');
    expect(
      service.translate('missing', {
        defaultValue: '{count, plural, one {One fallback item} other {# fallback items}}',
        locale: 'ko',
        values: { count: 2 },
      }),
    ).toBe('2 fallback items');
  });

  it('formats missing-message ICU patterns with requested values and locale', () => {
    // Given
    const service = IcuI18nService.create({
      defaultLocale: 'en',
      missingMessage: ({ locale }) =>
        locale === 'ar'
          ? '{count, plural, zero {No notifications for {name}} one {One notification for {name}} other {# notifications for {name}}}'
          : undefined,
      supportedLocales: ['en', 'ar'],
    });

    // When
    const message = service.translate('notifications', {
      locale: 'ar',
      values: { count: 0, name: 'Mina' },
    });

    // Then
    expect(message).toBe('No notifications for Mina');
  });

  it('formats fallback catalog messages with the locale that supplied the message', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          ordinal: '{count, selectordinal, one {#st result} other {#th results}}',
        },
        ko: {},
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    expect(service.translate('ordinal', { locale: 'ko', values: { count: 1 } })).toBe('1st result');
  });

  it('uses the supplying locale for both legacy and nested dotted fallback messages', () => {
    const ordinal = '{count, selectordinal, one {#st result} other {#th result}}';
    const service = IcuI18nService.create({
      catalogs: {
        en: { common: { legacy: { ordinal }, 'literal.ordinal': ordinal } },
        ko: { common: { 'legacy.ordinal': 'Requested literal' } },
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
    });
    const options = { locale: 'ko', namespace: 'common', values: { count: 1 }, defaultValue: 'Missing' };

    expect(service.translate('legacy.ordinal', options)).toBe('1st result');
    expect(service.translate('literal.ordinal', options)).toBe('1st result');
  });

  it('wraps invalid ICU patterns and missing ICU values with stable i18n errors', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          invalid: '{count, plural, one {One item}}',
          missingValue: '{count, plural, one {One item} other {# items}}',
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expectI18nCode(() => service.translate('invalid', { locale: 'en', values: { count: 1 } }), 'I18N_INVALID_MESSAGE_FORMAT');
    expectI18nCode(() => service.translate('missingValue', { locale: 'en' }), 'I18N_INVALID_MESSAGE_FORMAT');
  });

  it('rejects non-string rich formatting results with the stable invalid format code', () => {
    const service = IcuI18nService.create({
      catalogs: {
        en: {
          rich: 'Click <link>here</link>',
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });
    const richValues = {
      link: (chunks: readonly string[]) => ({ chunks }),
    } as unknown as I18nIcuValues;

    expectI18nCode(() => service.translate('rich', { locale: 'en', values: richValues }), 'I18N_INVALID_MESSAGE_FORMAT');
  });

  it('can wrap an existing core service without changing core translation behavior', () => {
    const core = I18nService.create({
      catalogs: {
        en: {
          simple: 'Hello {{ name }}',
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });
    const icu = new IcuI18nService(core);

    expect(core.translate('simple', { locale: 'en', values: { name: 'fluo' } })).toBe('Hello fluo');
    expect(icu.getCoreService()).toBe(core);
    expect(icu.translate('simple', { locale: 'en', values: { name: 'fluo' } })).toBe('Hello fluo');
  });

  it('keeps fallback message provenance when wrapping an existing core service', () => {
    const core = I18nService.create({
      catalogs: {
        en: {
          ordinal: '{count, selectordinal, one {#st result} other {#th results}}',
        },
        ko: {},
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    const icu = new IcuI18nService(core);

    expect(icu.translate('ordinal', { locale: 'ko', values: { count: 1 } })).toBe('1st result');
  });

  describe('previous v1 core lookup', () => {
    const ordinal = '{count, selectordinal, one {#st result} other {#th result}}';
    const options = { locale: 'ko', namespace: 'common', values: { count: 1 } };

    function createLegacyCore() {
      const missingMessage = vi.fn<NonNullable<I18nModuleOptions['missingMessage']>>(() => ordinal);
      const core = new LegacyV1Core({
        catalogs: {
          en: {
            common: { legacy: { ordinal }, 'literal.ordinal': ordinal },
            validation: { 'body.email.EMAIL': ordinal, email: { EMAIL: 'Catalog message for {{ field }}' } },
          },
        },
        defaultLocale: 'en',
        fallbackLocales: { ko: ['en'] },
        missingMessage,
      });
      return { core, missingMessage };
    }

    it('uses the requested locale for a default identical to a legacy-missed literal', () => {
      const { core, missingMessage } = createLegacyCore();
      const icu = IcuI18nService.create(core);

      const message = icu.translate('literal.ordinal', { ...options, defaultValue: ordinal });

      expect(message).toBe('1th result');
      expect(missingMessage).not.toHaveBeenCalled();
    });

    it('uses the requested locale for a hook result identical to a legacy-missed literal', () => {
      const { core, missingMessage } = createLegacyCore();
      const icu = IcuI18nService.create(core);

      const message = icu.translate('literal.ordinal', options);

      expect(message).toBe('1th result');
      expect(missingMessage.mock.calls).toEqual([[{
        attemptedLocales: ['ko', 'en'],
        key: 'common.literal.ordinal',
        locale: 'ko',
        values: { count: 1 },
      }]]);
    });

    it('keeps the previous v1 instance and uses the supplier for a genuine catalog hit with the same pattern', () => {
      const { core, missingMessage } = createLegacyCore();
      const icu = IcuI18nService.create(core);

      const message = icu.translate('legacy.ordinal', { ...options, defaultValue: ordinal });

      expect(icu.getCoreService()).toBe(core);
      expect(message).toBe('1st result');
      expect(missingMessage).not.toHaveBeenCalled();
    });

    it('continues DTO localization past a hook result to the next legacy catalog candidate', () => {
      const { core, missingMessage } = createLegacyCore();
      const issue = { code: 'EMAIL', field: 'email', message: 'Original message', source: 'body' as const };

      const localized = localizeValidationIssue(core, issue, { locale: 'ko' });

      expect(localized.message).toBe('Catalog message for email');
      expect(missingMessage.mock.calls).toEqual([[{
        attemptedLocales: ['ko', 'en'],
        key: 'validation.body.email.EMAIL',
        locale: 'ko',
        values: issue,
      }]]);
    });
  });

  it('keeps fallback provenance when wrapping a compatible query-isolated core service', async () => {
    const copyA = await import(`${new URL('./service.ts', import.meta.url).href}?copy-a`);
    const foreign = copyA.I18nService.create({
      catalogs: {
        en: {
          common: { 'literal.ordinal': '{count, selectordinal, one {#st result} other {#th results}}' },
        },
        ko: {},
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    const icu = new IcuI18nService(foreign);

    expect(foreign).not.toBeInstanceOf(I18nService);
    expect(icu.getCoreService()).toBe(foreign);
    expect(icu.translate('literal.ordinal', { locale: 'ko', namespace: 'common', values: { count: 1 } })).toBe('1st result');
  });
});
