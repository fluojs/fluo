import { DefaultValidator, DtoValidationError, IsEmail, IsString, MinLength } from '@fluojs/validation';
import { describe, expect, it } from 'vitest';

import { I18nError } from './errors.js';
import { IcuI18nService } from './icu.js';
import { I18nService } from './index.js';
import type { LocalizeValidationIssuesOptions, ValidationIssueTranslationKeyBuilder } from './validation.js';
import {
  createValidationIssueTranslationKeys,
  localizeDtoValidationError,
  localizeValidationIssue,
  localizeValidationIssues,
} from './validation.js';

class CreateUserDto {
  @IsEmail()
  email = '';

  @IsString()
  @MinLength(3)
  name = '';
}

async function collectValidationError(): Promise<DtoValidationError> {
  const validator = new DefaultValidator();

  try {
    await validator.materialize({ email: 'bad-email', name: 'x' }, CreateUserDto);
  } catch (error) {
    if (error instanceof DtoValidationError) {
      return error;
    }
  }

  throw new Error('Expected validation to fail.');
}

describe('transparent i18n service receivers', () => {
  it('translates a catalog message through a transparent Proxy', () => {
    const i18n = new Proxy(I18nService.create({ catalogs: { en: { hello: 'Hello' } }, defaultLocale: 'en' }), {});
    let message: string | undefined;

    expect(() => {
      message = i18n.translate('hello', { locale: 'en' });
    }).not.toThrow();
    expect(message).toBe('Hello');
  });

  it('uses a compatible transparent Proxy and its catalog locale for ICU formatting', () => {
    const i18n = new Proxy(
      I18nService.create({
        catalogs: { fr: { items: '{count, plural, one {un article} other {# articles}}' } },
        defaultLocale: 'fr',
      }),
      {},
    );
    const icu = IcuI18nService.create(i18n);

    expect(icu.getCoreService()).toBe(i18n);
    expect(icu.translate('items', { locale: 'en', values: { count: 0 } })).toBe('un article');
  });
});

describe('@fluojs/i18n/validation localized validation errors', () => {
  it('keeps validation messages unchanged until applications explicitly localize them', async () => {
    const error = await collectValidationError();

    expect(error.issues).toHaveLength(2);
    expect(error.issues.map(({ code, field, source }) => ({ code, field, source }))).toEqual([
      { code: 'EMAIL', field: 'email', source: undefined },
      { code: 'MIN_LENGTH', field: 'name', source: undefined },
    ]);
    expect(error.issues.every((issue) => issue.message.length > 0)).toBe(true);
  });

  it('localizes validation issues through field/code translation keys', async () => {
    const error = await collectValidationError();
    const originalEmailMessage = error.issues[0]?.message;
    const i18n = I18nService.create({
      catalogs: {
        en: {
          validation: {
            email: {
              EMAIL: '{{ field }} must be a deliverable email address.',
            },
            name: {
              MIN_LENGTH: '{{ field }} is too short.',
            },
          },
        },
        ko: {
          validation: {
            email: {
              EMAIL: '{{ field }}에는 올바른 이메일 주소가 필요합니다.',
            },
            name: {
              MIN_LENGTH: '{{ field }}의 길이가 너무 짧습니다.',
            },
          },
        },
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    const localized = localizeDtoValidationError(i18n, error, { locale: 'ko' });

    expect(localized).toBeInstanceOf(DtoValidationError);
    expect(localized).not.toBe(error);
    expect(localized.message).toBe('Validation failed.');
    expect(localized.issues).toEqual([
      { code: 'EMAIL', field: 'email', message: 'email에는 올바른 이메일 주소가 필요합니다.', source: undefined },
      { code: 'MIN_LENGTH', field: 'name', message: 'name의 길이가 너무 짧습니다.', source: undefined },
    ]);
    expect(error.issues[0]?.message).toBe(originalEmailMessage);
  });

  it('passes code, field, source, and original message values to validation translations', () => {
    const i18n = I18nService.create({
      catalogs: {
        en: {
          validation: {
            body: {
              email: {
                EMAIL: '{{ source }}.{{ field }} failed {{ code }} with "{{ message }}".',
              },
            },
          },
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expect(
      localizeValidationIssues(
        i18n,
        [{ code: 'EMAIL', field: 'email', message: 'email is invalid.', source: 'body' }],
        { locale: 'en' },
      ),
    ).toEqual([
      {
        code: 'EMAIL',
        field: 'email',
        message: 'body.email failed EMAIL with "email is invalid.".',
        source: 'body',
      },
    ]);
  });

  it('falls back through i18n catalogs and then preserves original messages for missing translations', async () => {
    const issues = [
      { code: 'EMAIL', field: 'email', message: 'original email provider message', source: undefined },
      { code: 'MIN_LENGTH', field: 'name', message: 'original name provider message', source: undefined },
    ] as const;
    const i18n = I18nService.create({
      catalogs: {
        en: {
          validation: {
            name: {
              MIN_LENGTH: 'Default {{ field }} length message.',
            },
          },
        },
        ko: {
          validation: {},
        },
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['en'] },
      supportedLocales: ['en', 'ko'],
    });

    expect(localizeValidationIssues(i18n, issues, { locale: 'ko' })).toEqual([
      { code: 'EMAIL', field: 'email', message: 'original email provider message', source: undefined },
      { code: 'MIN_LENGTH', field: 'name', message: 'Default name length message.', source: undefined },
    ]);
  });

  it('can make missing validation translations fail explicitly', async () => {
    const error = await collectValidationError();
    const i18n = I18nService.create({
      catalogs: { en: { validation: {} } },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expect(() => localizeValidationIssues(i18n, error.issues, { fallbackToIssueMessage: false, locale: 'en' })).toThrow(
      I18nError,
    );
  });

  describe('with a string-returning missing-message hook', () => {
    const i18n = I18nService.create({
      catalogs: {
        en: { validation: { email: { EMAIL: 'Default locale', EMPTY: 'Not empty' } } },
        fr: { validation: { email: { EMAIL: '{{ source }}.{{ field }}: {{ code }} ({{ message }})', EMPTY: '' } } },
        ko: { validation: { EMAIL: 'Less specific requested-locale message' } },
      },
      defaultLocale: 'en',
      fallbackLocales: { ko: ['fr'] },
      missingMessage: ({ key }) => `Hook for ${key}: {{ field }}`,
    });
    const issue = Object.freeze({ code: 'EMAIL', field: 'email', message: 'original', source: 'body' });

    it('selects the later catalog candidate in the fallback locale before less specific candidates', () => {
      const localized = localizeValidationIssue(i18n, issue, { locale: 'ko' });

      expect(localized.message).toBe('body.email: EMAIL (original)');
    });

    it('selects an empty catalog message instead of the hook or another locale', () => {
      const localized = localizeValidationIssue(i18n, { ...issue, code: 'EMPTY' }, { locale: 'ko' });

      expect(localized.message).toBe('');
    });

    it('preserves the original issue in a new snapshot when all candidates miss', () => {
      const missing = { ...issue, code: 'UNKNOWN' };

      const localized = localizeValidationIssue(i18n, missing, { locale: 'ko' });

      expect(localized).toEqual(missing);
      expect(localized).not.toBe(missing);
    });

    it('throws a missing-message I18nError in strict mode when all candidates miss', () => {
      const missing = { ...issue, code: 'UNKNOWN' };

      expect(() => localizeValidationIssue(i18n, missing, { fallbackToIssueMessage: false, locale: 'ko' })).toThrow(
        expect.objectContaining({ code: 'I18N_MISSING_MESSAGE', constructor: I18nError }),
      );
    });

    it('still interpolates the hook result for ordinary translations of a missing key', () => {
      const message = i18n.translate('body.email.EMAIL', {
        locale: 'ko',
        namespace: 'validation',
        values: { field: 'email' },
      });

      expect(message).toBe('Hook for validation.body.email.EMAIL: email');
    });
  });

  it.each([
    new I18nError('hook failed', 'I18N_INVALID_OPTIONS'),
    Object.assign(new Error('unbranded hook error'), { code: 'I18N_MISSING_MESSAGE' }),
  ])('propagates a hook failure unchanged: %s', (failure) => {
    const i18n = I18nService.create({
      catalogs: { en: { validation: { EMAIL: 'The remaining candidate' } } },
      defaultLocale: 'en',
      missingMessage: () => {
        throw failure;
      },
    });
    const issue = { code: 'EMAIL', field: 'email', message: 'original' };

    expect(() => localizeValidationIssue(i18n, issue, { locale: 'en' })).toThrow(
      expect.toSatisfy((error: unknown) => error === failure),
    );
  });

  it('continues after hook text and a compatible-copy missing error in custom key order', async () => {
    const { I18nService: ForeignService } = await import(
      `${new URL('./service.ts', import.meta.url).href}?validation-copy`
    );
    const { I18nError: ForeignError } = await import(`${new URL('./errors.ts', import.meta.url).href}?validation-copy`);
    const i18n = ForeignService.create({
      catalogs: { en: { validation: { later: 'Later candidate', last: 'Last candidate' } } },
      defaultLocale: 'en',
      missingMessage: ({ key }: { key: string }) => {
        if (key === 'validation.throw') {
          throw new ForeignError('Missing message', 'I18N_MISSING_MESSAGE');
        }
        return 'Hook text';
      },
    });
    const issue = { code: 'EMAIL', field: 'email', message: 'original' };

    const localized = localizeValidationIssue(i18n, issue, {
      keyBuilder: () => ['hook', 'throw', 'later', 'last'],
      locale: 'en',
    });

    expect(localized.message).toBe('Later candidate');
  });

  it('supports source/path-specific keys, key prefixes, namespaces, and custom key builders', () => {
    const i18n = I18nService.create({
      catalogs: {
        en: {
          errors: {
            request: {
              body: {
                'items[0]': {
                  name: {
                    MIN_LENGTH: 'First item name is too short.',
                  },
                },
              },
            },
            custom: {
              CUSTOM_CODE: 'Custom message for {{ field }}.',
            },
          },
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });
    const keyBuilder: ValidationIssueTranslationKeyBuilder = ({ issue }) => [`custom.${issue.code}`];

    expect(
      createValidationIssueTranslationKeys(
        { code: 'MIN_LENGTH', field: 'items[0].name', message: 'fallback', source: 'body' },
        'request',
      ),
    ).toEqual([
      'request.body.items[0].name.MIN_LENGTH',
      'request.items[0].name.MIN_LENGTH',
      'request.body.MIN_LENGTH',
      'request.MIN_LENGTH',
    ]);
    expect(
      localizeValidationIssues(
        i18n,
        [{ code: 'MIN_LENGTH', field: 'items[0].name', message: 'fallback', source: 'body' }],
        { keyPrefix: 'request', locale: 'en', namespace: 'errors' },
      ),
    ).toEqual([
      { code: 'MIN_LENGTH', field: 'items[0].name', message: 'First item name is too short.', source: 'body' },
    ]);
    expect(
      localizeValidationIssues(i18n, [{ code: 'CUSTOM_CODE', field: 'profile', message: 'fallback' }], {
        keyBuilder,
        locale: 'en',
        namespace: 'errors',
      }),
    ).toEqual([{ code: 'CUSTOM_CODE', field: 'profile', message: 'Custom message for profile.' }]);
  });

  it('preserves distinct validation issue keys, count, and order during localization', () => {
    const issues = [
      { code: 'DATESTRING', field: 'dateText', message: 'dateText is invalid.' },
      { code: 'ISO8601', field: 'isoText', message: 'isoText is invalid.' },
      { code: 'ARRAY_MIN_SIZE', field: 'tags', message: 'tags must contain at least 1 items.' },
      { code: 'ARRAY_NOT_EMPTY', field: 'tags', message: 'tags must not be an empty array.' },
    ] as const;
    const i18n = I18nService.create({
      catalogs: {
        en: {
          validation: {
            ISO8601: 'ISO date is invalid.',
            dateText: { DATESTRING: 'Date string is invalid.' },
            tags: {
              ARRAY_MIN_SIZE: 'Tags need one item.',
              ARRAY_NOT_EMPTY: 'Tags cannot be empty.',
            },
          },
        },
      },
      defaultLocale: 'en',
      supportedLocales: ['en'],
    });

    expect(createValidationIssueTranslationKeys(issues[0], 'validation')).toEqual([
      'validation.dateText.DATESTRING',
      'validation.DATESTRING',
    ]);
    expect(localizeValidationIssues(i18n, issues, { locale: 'en' })).toEqual([
      { code: 'DATESTRING', field: 'dateText', message: 'Date string is invalid.' },
      { code: 'ISO8601', field: 'isoText', message: 'ISO date is invalid.' },
      { code: 'ARRAY_MIN_SIZE', field: 'tags', message: 'Tags need one item.' },
      { code: 'ARRAY_NOT_EMPTY', field: 'tags', message: 'Tags cannot be empty.' },
    ]);
  });

  it('exposes the validation helpers on the dedicated subpath', async () => {
    const validation = await import('./validation.js');
    const options: LocalizeValidationIssuesOptions = { locale: 'en' };

    expect(options.locale).toBe('en');
    expect(Object.keys(validation).sort()).toEqual([
      'createValidationIssueTranslationKeys',
      'localizeDtoValidationError',
      'localizeValidationIssue',
      'localizeValidationIssues',
    ]);
  });
});
