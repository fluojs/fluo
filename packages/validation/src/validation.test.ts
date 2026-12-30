import { type CustomFieldValidator, defineDtoFieldBindingMetadata } from '@fluojs/core/request-pipeline';
import { type } from 'arktype';
import { email, object, pipe, string } from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  ArrayContains,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayNotContains,
  ArrayNotEmpty,
  ArrayUnique,
  Contains,
  Equals,
  IsAlpha,
  IsAlphanumeric,
  IsArray,
  IsAscii,
  IsBase64,
  IsBoolean,
  IsBooleanString,
  IsCurrency,
  IsDataURI,
  IsDate,
  IsDateString,
  IsDecimal,
  IsDefined,
  IsDivisibleBy,
  IsEmail,
  IsEmpty,
  IsEnum,
  IsFQDN,
  IsHexadecimal,
  IsHexColor,
  IsIn,
  IsInt,
  IsIP,
  IsISBN,
  IsISO8601,
  IsISSN,
  IsJSON,
  IsJWT,
  IsLatitude,
  IsLatLong,
  IsLocale,
  IsLongitude,
  IsLowercase,
  IsMagnetURI,
  IsMimeType,
  IsMobilePhone,
  IsMongoId,
  IsNegative,
  IsNotEmpty,
  IsNotIn,
  IsNumber,
  IsNumberString,
  IsObject,
  IsOptional,
  IsPort,
  IsPositive,
  IsPostalCode,
  IsRFC3339,
  IsRgbColor,
  IsSemVer,
  IsString,
  IsUppercase,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxDate,
  MaxLength,
  Min,
  MinDate,
  MinLength,
  NotContains,
  NotEquals,
  Validate,
  ValidateClass,
  ValidateIf,
  ValidateNested,
} from './decorators.js';
import { DtoValidationError } from './errors.js';
import type { StandardSchemaV1Like } from './index.js';
import { DefaultValidator } from './validation.js';

describe('DefaultValidator', () => {
  it('validates basic rules without HTTP bindings', async () => {
    class CreateUserDto {
      @IsEmail({ message: 'email must be valid' })
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'bad' }), CreateUserDto),
    ).rejects.toBeInstanceOf(DtoValidationError);
  });

  it('treats IsDateString as an ISO-8601 validator', async () => {
    class CreateScheduleDto {
      @IsDateString({ message: 'scheduledAt must be a valid ISO-8601 date string' })
      scheduledAt = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new CreateScheduleDto(), { scheduledAt: '2026-03-30T10:00:00.000Z' }),
        CreateScheduleDto,
      ),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new CreateScheduleDto(), { scheduledAt: 'March 30, 2026' }), CreateScheduleDto),
    ).rejects.toMatchObject({
      issues: [{ field: 'scheduledAt', message: 'scheduledAt must be a valid ISO-8601 date string' }],
    });
  });

  it('treats IsIP 4_or_6 as the default IPv4 or IPv6 contract', async () => {
    class NetworkDto {
      @IsIP('4_or_6', { message: 'address must be IPv4 or IPv6' })
      address = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: '127.0.0.1' }), NetworkDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: '2001:db8::1' }), NetworkDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: 'not-an-ip-address' }), NetworkDto),
    ).rejects.toMatchObject({
      issues: [{ field: 'address', message: 'address must be IPv4 or IPv6' }],
    });
  });

  it('treats no-argument IsIP as the default IPv4 or IPv6 contract', async () => {
    class NetworkDto {
      @IsIP()
      address = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: '127.0.0.1' }), NetworkDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: '2001:db8::1' }), NetworkDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { address: 'not-an-ip-address' }), NetworkDto),
    ).rejects.toMatchObject({
      issues: [{ code: 'IP', field: 'address', message: 'address is invalid.' }],
    });
  });

  it('restricts IsIP validation to IPv4 or IPv6 when a version is provided', async () => {
    class NetworkDto {
      @IsIP('4', { message: 'ipv4 must be IPv4' })
      ipv4 = '';

      @IsIP('6', { message: 'ipv6 must be IPv6' })
      ipv6 = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { ipv4: '127.0.0.1', ipv6: '2001:db8::1' }), NetworkDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new NetworkDto(), { ipv4: '2001:db8::1', ipv6: '127.0.0.1' }), NetworkDto),
    ).rejects.toMatchObject({
      issues: [
        { field: 'ipv4', message: 'ipv4 must be IPv4' },
        { field: 'ipv6', message: 'ipv6 must be IPv6' },
      ],
    });
  });

  it('produces nested field paths and indexed paths', async () => {
    class AddressDto {
      @MinLength(1, { message: 'city is required' })
      city = '';
    }

    class ItemDto {
      @MinLength(2, { message: 'item name must have length at least 2' })
      name = '';
    }

    class CreateOrderDto {
      @ValidateNested(() => AddressDto)
      address = new AddressDto();

      @MinLength(2, { each: true, message: 'tag must have length at least 2' })
      tags: string[] = [];

      @ValidateNested(() => ItemDto, { each: true })
      items: ItemDto[] = [];
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new CreateOrderDto(), {
          address: { city: '' },
          items: [{ name: '' }],
          tags: ['ok', 'x'],
        }),
        CreateOrderDto,
      ),
    ).rejects.toMatchObject({
      issues: [
        { field: 'address.city', message: 'city is required' },
        { field: 'tags[1]', message: 'tag must have length at least 2' },
        { field: 'items[0].name', message: 'item name must have length at least 2' },
      ],
    });
  });

  it('materialize returns a typed DTO instance from plain object', async () => {
    class CreateUserDto {
      @IsEmail()
      email = '';
    }

    const validator = new DefaultValidator();
    const result = await validator.materialize<CreateUserDto>({ email: 'hello@example.com' }, CreateUserDto);

    expect(result).toBeInstanceOf(CreateUserDto);
    expect(result.email).toBe('hello@example.com');
  });

  it('materialize accepts an existing target DTO instance', async () => {
    class CreateUserDto {
      @IsEmail()
      email = '';
    }

    const validator = new DefaultValidator();
    const input = Object.assign(new CreateUserDto(), { email: 'hello@example.com' });
    const result = await validator.materialize<CreateUserDto>(input, CreateUserDto);

    expect(result).toBe(input);
    expect(result).toBeInstanceOf(CreateUserDto);
    expect(result.email).toBe('hello@example.com');
  });

  it('materialize hydrates fields from DTO binding metadata', async () => {
    class BoundSearchDto {
      @IsString()
      userId = '';

      @IsEmail({ message: 'email must be valid' })
      email = '';
    }

    defineDtoFieldBindingMetadata(BoundSearchDto.prototype, 'userId', {
      key: 'id',
      source: 'path',
    });
    defineDtoFieldBindingMetadata(BoundSearchDto.prototype, 'email', {
      key: 'contactEmail',
      source: 'query',
    });

    const validator = new DefaultValidator();
    const result = await validator.materialize<BoundSearchDto>(
      {
        id: 'user-123',
        userId: 'direct-user-id',
        contactEmail: 'hello@example.com',
        email: 'direct@example.com',
      },
      BoundSearchDto,
    );

    expect(result).toBeInstanceOf(BoundSearchDto);
    expect(result.userId).toBe('user-123');
    expect(result.email).toBe('hello@example.com');

    await expect(
      validator.materialize(
        {
          id: 'user-123',
          contactEmail: 'not-an-email',
        },
        BoundSearchDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'email', message: 'email must be valid', source: 'query' }],
    });
  });

  it('validates plain root objects without scalar coercion', async () => {
    class SearchDto {
      @IsNumber({ message: 'page must be numeric' })
      page = 0;
    }

    const validator = new DefaultValidator();

    await expect(validator.validate({ page: 1 }, SearchDto)).resolves.toBeUndefined();
    await expect(validator.validate({ page: '1' }, SearchDto)).rejects.toMatchObject({
      issues: [{ field: 'page', message: 'page must be numeric' }],
    });
  });

  it('propagates request binding sources into validation issues', async () => {
    class SearchDto {
      @IsEmail({ message: 'email must be valid' })
      email = '';
    }

    defineDtoFieldBindingMetadata(SearchDto.prototype, 'email', {
      key: 'email',
      source: 'query',
    });

    const validator = new DefaultValidator();

    await expect(validator.validate({ email: 'bad-email' }, SearchDto)).rejects.toMatchObject({
      issues: [{ field: 'email', message: 'email must be valid', source: 'query' }],
    });
  });

  it('covers representative documented validators with pass and fail contracts', async () => {
    enum Role {
      Admin = 'admin',
      User = 'user',
    }

    class DocumentedValidatorsDto {
      @IsBoolean({ message: 'active must be boolean' })
      active = true;

      @IsInt({ message: 'count must be integer' })
      @Min(1, { message: 'count must be at least one' })
      @Max(10, { message: 'count must be at most ten' })
      count = 1;

      @IsEnum(Role, { message: 'role must be supported' })
      role = Role.User;

      @Length(3, 8, { message: 'slug length must be bounded' })
      @Contains('-', { message: 'slug must contain a dash' })
      @Matches(/^[a-z-]+$/, { message: 'slug must be lowercase words' })
      slug = 'fluo-api';

      @IsUrl({ message: 'homepage must be a URL' })
      homepage = 'https://fluo.dev';

      @IsUUID('4', { message: 'id must be a UUID v4' })
      id = '550e8400-e29b-41d4-a716-446655440000';

      @IsNumberString({ message: 'port must be numeric text' })
      port = '3000';

      @IsArray({ message: 'tags must be an array' })
      @ArrayNotEmpty({ message: 'tags must not be empty' })
      @ArrayMinSize(2, { message: 'tags must include at least two entries' })
      tags = ['api', 'http'];
    }

    const validator = new DefaultValidator();

    await expect(validator.validate(new DocumentedValidatorsDto(), DocumentedValidatorsDto)).resolves.toBeUndefined();

    await expect(
      validator.validate(
        Object.assign(new DocumentedValidatorsDto(), {
          active: 'true',
          count: 11.5,
          homepage: 'not a url',
          id: 'not-a-uuid',
          port: 'abc',
          role: 'owner',
          slug: 'UP',
          tags: [],
        }),
        DocumentedValidatorsDto,
      ),
    ).rejects.toMatchObject({
      issues: [
        { field: 'active', message: 'active must be boolean' },
        { field: 'count', message: 'count must be at most ten' },
        { field: 'count', message: 'count must be integer' },
        { field: 'role', message: 'role must be supported' },
        { field: 'slug', message: 'slug must be lowercase words' },
        { field: 'slug', message: 'slug must contain a dash' },
        { field: 'slug', message: 'slug length must be bounded' },
        { field: 'homepage', message: 'homepage must be a URL' },
        { field: 'id', message: 'id must be a UUID v4' },
        { field: 'port', message: 'port must be numeric text' },
        { field: 'tags', message: 'tags must include at least two entries' },
        { field: 'tags', message: 'tags must not be empty' },
      ],
    });
  });

  it('covers remaining documented built-in validators with direct pass and fail contracts', async () => {
    class ExtendedValidatorsDto {
      @Equals('fluo', { message: 'equalField must equal fluo' })
      equalField = 'fluo';

      @NotEquals('legacy', { message: 'notEqualField must not equal legacy' })
      notEqualField = 'modern';

      @IsEmpty({ message: 'emptyField must be empty' })
      emptyField = '';

      @IsIn(['api', 'http'], { message: 'inField must be allowed' })
      inField = 'api';

      @IsNotIn(['legacy'], { message: 'notInField must not be forbidden' })
      notInField = 'standard';

      @IsDate({ message: 'dateField must be a Date' })
      dateField = new Date('2026-01-01T00:00:00.000Z');

      @IsObject({ message: 'objectField must be a plain object' })
      objectField = { ok: true };

      @IsDivisibleBy(5, { message: 'divisibleField must be divisible by five' })
      @IsPositive({ message: 'divisibleField must be positive' })
      divisibleField = 10;

      @IsNegative({ message: 'negativeField must be negative' })
      negativeField = -1;

      @MinDate(new Date('2026-01-01T00:00:00.000Z'), { message: 'dateRangeField must be on or after minimum' })
      @MaxDate(new Date('2026-12-31T23:59:59.999Z'), { message: 'dateRangeField must be on or before maximum' })
      dateRangeField = new Date('2026-06-01T00:00:00.000Z');

      @MaxLength(4, { message: 'shortCode must be short' })
      @NotContains('legacy', { message: 'shortCode must not contain legacy' })
      shortCode = 'api';

      @IsAscii({ message: 'asciiText must be ASCII' })
      @IsLowercase({ message: 'asciiText must be lowercase' })
      asciiText = 'fluo';

      @IsUppercase({ message: 'upperText must be uppercase' })
      upperText = 'FLUO';

      @IsBase64({ message: 'base64Text must be base64' })
      base64Text = 'Zmx1bw==';

      @IsBooleanString({ message: 'booleanText must be boolean text' })
      booleanText = 'true';

      @IsDecimal({ message: 'decimalText must be decimal text' })
      decimalText = '12.5';

      @IsFQDN({ message: 'domainText must be a FQDN' })
      domainText = 'example.com';

      @IsHexColor({ message: 'hexColorText must be a hex color' })
      hexColorText = '#ff00aa';

      @IsHexadecimal({ message: 'hexadecimalText must be hexadecimal' })
      hexadecimalText = 'ff00aa';

      @IsJSON({ message: 'jsonText must be JSON' })
      jsonText = '{"ok":true}';

      @IsJWT({ message: 'jwtText must be JWT' })
      jwtText = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmbHVvIn0.signature';

      @IsLocale({ message: 'localeText must be locale' })
      localeText = 'en-US';

      @IsMagnetURI({ message: 'magnetText must be magnet URI' })
      magnetText = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567';

      @IsMimeType({ message: 'mimeText must be MIME type' })
      mimeText = 'application/json';

      @IsMongoId({ message: 'mongoIdText must be MongoDB ObjectId' })
      mongoIdText = '507f1f77bcf86cd799439011';

      @IsPort({ message: 'portText must be port' })
      portText = '3000';

      @IsRFC3339({ message: 'rfc3339Text must be RFC3339' })
      rfc3339Text = '2026-01-01T00:00:00Z';

      @IsSemVer({ message: 'semverText must be semver' })
      semverText = '1.2.3';

      @IsISO8601({ message: 'isoText must be ISO8601' })
      isoText = '2026-01-01T00:00:00.000Z';

      @IsLatLong({ message: 'latLongText must be lat,long' })
      latLongText = '37.5665,126.9780';

      @IsPostalCode('US', { message: 'postalText must be US postal code' })
      postalText = '90210';

      @IsRgbColor(false, { message: 'rgbText must be rgb color' })
      rgbText = 'rgb(255,0,170)';

      @IsCurrency({ message: 'currencyText must be currency' })
      currencyText = '$12.50';

      @ArrayContains(['api'], { message: 'arrayValues must contain api' })
      @ArrayNotContains(['legacy'], { message: 'arrayValues must not contain legacy' })
      @ArrayMaxSize(3, { message: 'arrayValues must contain at most three entries' })
      arrayValues = ['api', 'http'];
    }

    const validator = new DefaultValidator();

    await expect(validator.validate(new ExtendedValidatorsDto(), ExtendedValidatorsDto)).resolves.toBeUndefined();

    const invalidCases = [
      ['equalField', 'other', ['EQUALS']],
      ['notEqualField', 'legacy', ['NOT_EQUALS']],
      ['emptyField', 'not empty', ['EMPTY']],
      ['inField', 'other', ['IN']],
      ['notInField', 'legacy', ['NOT_IN']],
      ['dateField', '2026-01-01', ['INVALID_DATE']],
      ['objectField', [], ['INVALID_OBJECT']],
      ['divisibleField', -7, ['POSITIVE', 'DIVISIBLE_BY']],
      ['negativeField', 1, ['NEGATIVE']],
      ['dateRangeField', new Date('2025-12-31T23:59:59.999Z'), ['MIN_DATE']],
      ['dateRangeField', new Date('2027-01-01T00:00:00.000Z'), ['MAX_DATE']],
      ['shortCode', 'legacy-code', ['NOT_CONTAINS', 'MAX_LENGTH']],
      ['asciiText', '한글', ['ASCII']],
      ['asciiText', 'FLUO', ['LOWERCASE']],
      ['upperText', 'fluo', ['UPPERCASE']],
      ['base64Text', 'not base64', ['BASE64']],
      ['booleanText', 'yes', ['BOOLEANSTRING']],
      ['decimalText', 'abc', ['DECIMAL']],
      ['domainText', 'not a domain', ['FQDN']],
      ['hexColorText', 'blue', ['HEXCOLOR']],
      ['hexadecimalText', 'xyz', ['HEXADECIMAL']],
      ['jsonText', 'not json', ['JSON']],
      ['jwtText', 'not jwt', ['JWT']],
      ['localeText', 'not-a-locale!', ['LOCALE']],
      ['magnetText', 'https://example.com', ['MAGNETURI']],
      ['mimeText', 'not mime', ['MIMETYPE']],
      ['mongoIdText', 'not mongo id', ['MONGOID']],
      ['portText', '99999', ['PORT']],
      ['rfc3339Text', '2026-01-01', ['RFC3339']],
      ['semverText', 'v1', ['SEMVER']],
      ['isoText', 'January 1', ['ISO8601']],
      ['latLongText', 'not coordinates', ['LATLONG']],
      ['postalText', 'not postal', ['POSTALCODE']],
      ['rgbText', 'not rgb', ['RGBCOLOR']],
      ['currencyText', 'not money', ['CURRENCY']],
      [
        'arrayValues',
        ['legacy', 'extra', 'overflow', 'http'],
        ['ARRAY_MAX_SIZE', 'ARRAY_NOT_CONTAINS', 'ARRAY_CONTAINS'],
      ],
    ] satisfies [keyof ExtendedValidatorsDto, unknown, string[]][];

    for (const [field, value, codes] of invalidCases) {
      const input = Object.assign(new ExtendedValidatorsDto(), { [field]: value });

      const result = validator.validate(input, ExtendedValidatorsDto);

      await expect(result, `${field}: ${codes.join(', ')}`).rejects.toMatchObject({
        issues: codes.map((code) => ({ field, code })),
      });
    }
  });

  describe('IsObject', () => {
    class ObjectFieldDto {
      @IsObject()
      objectField: unknown;
    }

    class ObjectFieldValue {
      ok = true;
    }

    const nullPrototypeRecord: Record<string, unknown> = Object.create(null);
    nullPrototypeRecord.ok = true;

    it.each([
      ['an object literal', { ok: true }],
      ['a null-prototype record', nullPrototypeRecord],
    ])('accepts %s as the field value', async (_label, objectField) => {
      const validator = new DefaultValidator();
      const input = Object.assign(new ObjectFieldDto(), { objectField });

      const result = validator.validate(input, ObjectFieldDto);

      await expect(result).resolves.toBeUndefined();
    });

    it.each([
      ['a class instance', new ObjectFieldValue()],
      ['a Date', new Date(0)],
      ['a Map', new Map([['ok', true]])],
      ['a Set', new Set([true])],
    ])('reports INVALID_OBJECT for %s as the field value', async (_label, objectField) => {
      const validator = new DefaultValidator();
      const input = Object.assign(new ObjectFieldDto(), { objectField });

      const result = validator.validate(input, ObjectFieldDto);

      await expect(result).rejects.toBeInstanceOf(DtoValidationError);
      await expect(result).rejects.toMatchObject({
        issues: [{ code: 'INVALID_OBJECT', field: 'objectField' }],
      });
    });
  });

  it('covers documented presence and identity validators with pass and fail contracts', async () => {
    class AdditionalDocumentedValidatorsDto {
      @IsDefined({ message: 'requiredField must be defined' })
      requiredField: string | undefined = 'present';

      @IsOptional()
      @IsAlpha({ message: 'optionalAlpha must contain letters only' })
      optionalAlpha?: string;

      @IsAlphanumeric({ message: 'code must be alphanumeric' })
      code = 'fluo2026';

      @IsDataURI({ message: 'dataUri must be a data URI' })
      dataUri = 'data:text/plain;base64,SGVsbG8=';

      @IsISBN(13, { message: 'isbn must be ISBN-13' })
      isbn = '978-3-16-148410-0';

      @IsISSN({ message: 'issn must be valid' })
      issn = '0378-5955';

      @IsMobilePhone('en-US', { message: 'mobilePhone must be valid' })
      mobilePhone = '+14155552671';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(new AdditionalDocumentedValidatorsDto(), AdditionalDocumentedValidatorsDto),
    ).resolves.toBeUndefined();
    await expect(
      validator.validate(
        Object.assign(new AdditionalDocumentedValidatorsDto(), {
          optionalAlpha: undefined,
        }),
        AdditionalDocumentedValidatorsDto,
      ),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(
        Object.assign(new AdditionalDocumentedValidatorsDto(), {
          code: 'fluo-2026',
          dataUri: 'not data uri',
          isbn: 'not isbn',
          issn: 'not issn',
          mobilePhone: 'not mobile phone',
          optionalAlpha: 'fluo1',
          requiredField: undefined,
        }),
        AdditionalDocumentedValidatorsDto,
      ),
    ).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({ field: 'requiredField', message: 'requiredField must be defined' }),
        expect.objectContaining({ field: 'optionalAlpha', message: 'optionalAlpha must contain letters only' }),
        expect.objectContaining({ field: 'code', message: 'code must be alphanumeric' }),
        expect.objectContaining({ field: 'dataUri', message: 'dataUri must be a data URI' }),
        expect.objectContaining({ field: 'isbn', message: 'isbn must be ISBN-13' }),
        expect.objectContaining({ field: 'issn', message: 'issn must be valid' }),
        expect.objectContaining({ field: 'mobilePhone', message: 'mobilePhone must be valid' }),
      ]),
    });
  });

  it('validate rejects malformed roots with deterministic validation issues', async () => {
    let conditionRuns = 0;

    class RootDto {
      @ValidateIf(() => {
        conditionRuns += 1;
        return true;
      })
      @IsString()
      name = '';
    }

    const validator = new DefaultValidator();
    const malformedRoots: unknown[] = [undefined, null, 'unsafe-string-input', ['unsafe-array-input']];

    for (const malformedRoot of malformedRoots) {
      await expect(validator.validate(malformedRoot, RootDto)).rejects.toMatchObject({
        issues: [{ code: 'INVALID_DTO', message: 'DTO root value must be a plain object.' }],
      });
    }

    expect(conditionRuns).toBe(0);
  });

  it('rejects malformed materialize roots before constructor and initializer side effects run', async () => {
    let constructorRuns = 0;
    let initializerRuns = 0;

    function markInitialized(): string {
      initializerRuns += 1;
      return '';
    }

    class SideEffectDto {
      @IsString()
      name = markInitialized();

      constructor() {
        constructorRuns += 1;
      }
    }

    const validator = new DefaultValidator();
    const malformedRoots: unknown[] = ['unsafe-string-input', null, ['unsafe-array-input']];

    for (const malformedRoot of malformedRoots) {
      await expect(validator.materialize(malformedRoot, SideEffectDto)).rejects.toMatchObject({
        issues: [{ code: 'INVALID_DTO', message: 'DTO root value must be a plain object.' }],
      });
    }

    expect(constructorRuns).toBe(0);
    expect(initializerRuns).toBe(0);
  });

  it('materialize recursively hydrates nested DTOs', async () => {
    class AddressDto {
      @MinLength(1)
      city = '';
    }

    class CreateOrderDto {
      @ValidateNested(() => AddressDto)
      address = new AddressDto();

      @ValidateNested(() => AddressDto, { each: true })
      previousAddresses: AddressDto[] = [];
    }

    const validator = new DefaultValidator();
    const result = await validator.materialize<CreateOrderDto>(
      {
        address: { city: 'Seoul' },
        previousAddresses: [{ city: 'Busan' }],
      },
      CreateOrderDto,
    );

    expect(result).toBeInstanceOf(CreateOrderDto);
    expect(result.address).toBeInstanceOf(AddressDto);
    expect(result.previousAddresses[0]).toBeInstanceOf(AddressDto);
  });

  it('materialize preserves nested DTO instances while hydrating plain nested values', async () => {
    class AddressDto {
      @MinLength(1)
      city = '';
    }

    class CreateOrderDto {
      @ValidateNested(() => AddressDto)
      currentAddress = new AddressDto();

      @ValidateNested(() => AddressDto, { each: true })
      previousAddresses: AddressDto[] = [];
    }

    const existingAddress = Object.assign(new AddressDto(), { city: 'Seoul' });
    const validator = new DefaultValidator();
    const result = await validator.materialize<CreateOrderDto>(
      {
        currentAddress: existingAddress,
        previousAddresses: [existingAddress, { city: 'Busan' }],
      },
      CreateOrderDto,
    );

    expect(result.currentAddress).toBe(existingAddress);
    expect(result.previousAddresses[0]).toBe(existingAddress);
    expect(result.previousAddresses[1]).toBeInstanceOf(AddressDto);
  });

  it('materialize copies only safe own enumerable payload properties', async () => {
    const traceKey = Symbol('traceKey');

    class OwnEnumerableDto {
      @IsString()
      name = '';

      hidden = 'default-hidden';

      [traceKey] = 'default-trace';
    }

    const payload: Record<PropertyKey, unknown> = {
      [traceKey]: 'copied-trace',
      name: 'fluo',
    };
    Object.defineProperty(payload, 'hidden', {
      enumerable: false,
      value: 'non-enumerable-hidden',
    });

    const validator = new DefaultValidator();
    const result = await validator.materialize<OwnEnumerableDto>(payload, OwnEnumerableDto);

    expect(result.name).toBe('fluo');
    expect(result.hidden).toBe('default-hidden');
    expect(result[traceKey]).toBe('copied-trace');
  });

  it('materialize recursively hydrates nested Set and Map DTO collections', async () => {
    class AddressDto {
      @MinLength(1)
      city = '';
    }

    class CreateOrderDto {
      @ValidateNested(() => AddressDto, { each: true })
      previousAddressMap = new Map<string, AddressDto>();

      @ValidateNested(() => AddressDto, { each: true })
      previousAddressSet = new Set<AddressDto>();
    }

    const validator = new DefaultValidator();
    const result = await validator.materialize<CreateOrderDto>(
      {
        previousAddressMap: new Map<string, { city: string }>([['home', { city: 'Seoul' }]]),
        previousAddressSet: new Set([{ city: 'Busan' }]),
      },
      CreateOrderDto,
    );

    expect(result).toBeInstanceOf(CreateOrderDto);
    expect(result.previousAddressMap).toBeInstanceOf(Map);
    expect(result.previousAddressSet).toBeInstanceOf(Set);
    expect(result.previousAddressMap.get('home')).toBeInstanceOf(AddressDto);
    expect(Array.from(result.previousAddressSet)[0]).toBeInstanceOf(AddressDto);
  });

  it('rejects non-plain nested input during materialize', async () => {
    class ChildDto {}

    class ParentDto {
      @ValidateNested(() => ChildDto)
      child = new ChildDto();
    }

    const validator = new DefaultValidator();
    await expect(
      validator.materialize<ParentDto>(
        {
          child: 'unsafe-string-input',
        },
        ParentDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NESTED', field: 'child', message: 'child contains invalid nested data.' }],
    });
  });

  it('rejects non-plain object instances for nested validation', async () => {
    class ChildDto {}

    class ParentDto {
      @ValidateNested(() => ChildDto)
      child = new ChildDto();
    }

    class UnsafeChildInput {
      city = 'Seoul';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ParentDto(), {
          child: new UnsafeChildInput(),
        }),
        ParentDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NESTED', field: 'child', message: 'child contains invalid nested data.' }],
    });
  });

  it('validates plain nested payloads through temporary DTO materialization without replacing source values', async () => {
    class ChildDto {
      @MinLength(2, { message: 'child name must have length at least 2' })
      name = '';
    }

    class ParentDto {
      @ValidateNested(() => ChildDto)
      child: ChildDto | { name: string } = new ChildDto();
    }

    const nestedPayload = { name: 'x' };
    const parent = Object.assign(new ParentDto(), { child: nestedPayload });
    const validator = new DefaultValidator();

    await expect(validator.validate(parent, ParentDto)).rejects.toMatchObject({
      issues: [{ field: 'child.name', message: 'child name must have length at least 2' }],
    });

    expect(parent.child).toBe(nestedPayload);
    expect(parent.child).not.toBeInstanceOf(ChildDto);
  });

  it('rejects non-plain nested entries across array, set, and map collections', async () => {
    class ChildDto {}

    class ParentDto {
      @ValidateNested(() => ChildDto, { each: true })
      childArray: ChildDto[] = [];

      @ValidateNested(() => ChildDto, { each: true })
      childSet = new Set<ChildDto>();

      @ValidateNested(() => ChildDto, { each: true })
      childMap = new Map<string, ChildDto>();
    }

    class UnsafeChildInput {
      city = 'Seoul';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.materialize<ParentDto>(
        {
          childArray: [new UnsafeChildInput()],
          childMap: new Map([['home', new UnsafeChildInput()]]),
          childSet: new Set([new UnsafeChildInput()]),
        },
        ParentDto,
      ),
    ).rejects.toMatchObject({
      issues: [
        { code: 'INVALID_NESTED', field: 'childArray[0]', message: 'childArray[0] contains invalid nested data.' },
        { code: 'INVALID_NESTED', field: 'childSet[0]', message: 'childSet[0] contains invalid nested data.' },
        { code: 'INVALID_NESTED', field: 'childMap[0]', message: 'childMap[0] contains invalid nested data.' },
      ],
    });
  });

  it('validates plain nested Set and Map payloads through temporary materialization without replacing source entries', async () => {
    class ChildDto {
      @MinLength(2, { message: 'child name must have length at least 2' })
      name = '';
    }

    class ParentDto {
      @ValidateNested(() => ChildDto, { each: true })
      childSet = new Set<ChildDto | { name: string }>();

      @ValidateNested(() => ChildDto, { each: true })
      childMap = new Map<string, ChildDto | { name: string }>();
    }

    const invalidSetEntry = { name: 'x' };
    const invalidMapEntry = { name: '' };
    const parent = Object.assign(new ParentDto(), {
      childMap: new Map<string, ChildDto | { name: string }>([
        ['valid', { name: 'ok' }],
        ['invalid', invalidMapEntry],
      ]),
      childSet: new Set<ChildDto | { name: string }>([{ name: 'ok' }, invalidSetEntry]),
    });
    const validator = new DefaultValidator();

    await expect(validator.validate(parent, ParentDto)).rejects.toMatchObject({
      issues: [
        { field: 'childSet[1].name', message: 'child name must have length at least 2' },
        { field: 'childMap[1].name', message: 'child name must have length at least 2' },
      ],
    });

    expect(Array.from(parent.childSet)[1]).toBe(invalidSetEntry);
    expect(parent.childMap.get('invalid')).toBe(invalidMapEntry);
    expect(parent.childMap.get('invalid')).not.toBeInstanceOf(ChildDto);
  });

  it('ignores dangerous keys when materializing nested DTO instances', async () => {
    class ChildDto {
      @MinLength(1)
      city = '';
    }

    class ParentDto {
      @ValidateNested(() => ChildDto)
      child = new ChildDto();
    }

    const validator = new DefaultValidator();
    const dangerousPayloads = [
      JSON.parse('{"child":{"city":"Seoul","__proto__":{"polluted":true}}}') as Record<string, unknown>,
      { child: { city: 'Seoul', constructor: { polluted: true } } },
      { child: { city: 'Seoul', prototype: { polluted: true } } },
    ];

    for (const payload of dangerousPayloads) {
      const result = await validator.materialize<ParentDto>(payload, ParentDto);

      expect(result.child).toBeInstanceOf(ChildDto);
      expect(result.child.city).toBe('Seoul');
      expect(Object.getPrototypeOf(result.child)).toBe(ChildDto.prototype);
      expect(Object.hasOwn(result.child, '__proto__')).toBe(false);
      expect(Object.hasOwn(result.child, 'constructor')).toBe(false);
      expect(Object.hasOwn(result.child, 'prototype')).toBe(false);
      expect('polluted' in (result.child as object)).toBe(false);
    }
  });

  it('materialize throws DtoValidationError on invalid input', async () => {
    class CreateUserDto {
      @IsEmail()
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(validator.materialize({ email: 'not-an-email' }, CreateUserDto)).rejects.toBeInstanceOf(
      DtoValidationError,
    );
  });

  it('does not coerce scalar payload values during materialize', async () => {
    class PaginationDto {
      @IsNumber()
      page = 1;
    }

    const validator = new DefaultValidator();

    await expect(validator.materialize({ page: '2' }, PaginationDto)).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NUMBER', field: 'page', message: 'page must be a number.' }],
    });
  });

  it('preserves DtoValidationError prototype identity', () => {
    const error = new DtoValidationError('Validation failed.', []);

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(DtoValidationError);
    expect(Object.getPrototypeOf(error)).toBe(DtoValidationError.prototype);
  });

  it('resolves lazy circular nested references at validation time', async () => {
    class ParentDto {
      @MinLength(1)
      name = '';

      @ValidateNested(() => ChildDto)
      child!: ChildDto;
    }

    class ChildDto {
      @ValidateNested(() => ParentDto, { each: true })
      parents: ParentDto[] = [];
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ParentDto(), {
          child: {
            parents: [{}],
          },
          name: 'ok',
        }),
        ParentDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'child.parents[0].name' }],
    });
  });

  it('resolves function-based lazy nested DTO factories at validation time', async () => {
    function resolveChildDto(): typeof ChildDto {
      return ChildDto;
    }

    class ParentDto {
      @ValidateNested(resolveChildDto)
      child!: ChildDto;
    }

    class ChildDto {
      @MinLength(2, { message: 'child name must have length at least 2' })
      name = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ParentDto(), {
          child: { name: 'x' },
        }),
        ParentDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'child.name', message: 'child name must have length at least 2' }],
    });
  });

  it('validates latitude and longitude without coercing scalar strings', async () => {
    class LocationDto {
      @IsLatitude({ message: 'latitude must be numeric and within range' })
      latitude = 0;

      @IsLongitude({ message: 'longitude must be numeric and within range' })
      longitude = 0;
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new LocationDto(), { latitude: 37.5665, longitude: 126.978 }), LocationDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new LocationDto(), { latitude: '37.5665', longitude: '126.978' }), LocationDto),
    ).rejects.toMatchObject({
      issues: [
        { field: 'latitude', message: 'latitude must be numeric and within range' },
        { field: 'longitude', message: 'longitude must be numeric and within range' },
      ],
    });
  });

  it('rejects cyclic nested payloads during validation instead of recursing indefinitely', async () => {
    class NodeDto {
      @MinLength(1)
      name = '';

      @ValidateNested(() => NodeDto)
      child?: NodeDto;
    }

    const validator = new DefaultValidator();
    const payload: { child?: unknown; name: string } = { name: 'root' };
    payload.child = payload;

    await expect(validator.validate(Object.assign(new NodeDto(), payload), NodeDto)).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NESTED', field: 'child.child', message: 'child.child contains invalid nested data.' }],
    });
  });

  it('rejects cyclic DTO instances during validation instead of recursing indefinitely', async () => {
    class NodeDto {
      @MinLength(1)
      name = '';

      @ValidateNested(() => NodeDto)
      child?: NodeDto;
    }

    const validator = new DefaultValidator();
    const root = Object.assign(new NodeDto(), { name: 'root' });
    root.child = root;

    await expect(validator.validate(root, NodeDto)).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NESTED', field: 'child', message: 'child contains invalid nested data.' }],
    });
  });

  it('rejects cyclic nested collection entries during validation instead of recursing indefinitely', async () => {
    class NodeDto {
      @MinLength(1)
      name = '';

      @ValidateNested(() => NodeDto, { each: true })
      children: NodeDto[] = [];
    }

    const validator = new DefaultValidator();
    const root = Object.assign(new NodeDto(), { name: 'root' });
    root.children = [root];

    await expect(validator.validate(root, NodeDto)).rejects.toMatchObject({
      issues: [{ code: 'INVALID_NESTED', field: 'children[0]', message: 'children[0] contains invalid nested data.' }],
    });
  });

  it('allows shared nested payload objects across sibling fields', async () => {
    class ChildDto {
      @MinLength(1)
      name = '';
    }

    class ParentDto {
      @ValidateNested(() => ChildDto)
      left = new ChildDto();

      @ValidateNested(() => ChildDto)
      right = new ChildDto();
    }

    const shared = { name: 'ok' };
    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ParentDto(), {
          left: shared,
          right: shared,
        }),
        ParentDto,
      ),
    ).resolves.toBeUndefined();
  });

  it('allows shared nested payload objects across collection entries', async () => {
    class ChildDto {
      @MinLength(1)
      name = '';
    }

    class ParentDto {
      @ValidateNested(() => ChildDto, { each: true })
      children: ChildDto[] = [];
    }

    const shared = { name: 'ok' };
    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ParentDto(), {
          children: [shared, shared],
        }),
        ParentDto,
      ),
    ).resolves.toBeUndefined();
  });

  it('reports stable field paths for deeply nested DTO validation failures', async () => {
    class Level3Dto {
      @MinLength(2, { message: 'leaf must have length at least 2' })
      leaf = '';
    }

    class Level2Dto {
      @ValidateNested(() => Level3Dto)
      level3 = new Level3Dto();
    }

    class Level1Dto {
      @ValidateNested(() => Level2Dto, { each: true })
      items: Level2Dto[] = [];
    }

    class RootDto {
      @ValidateNested(() => Level1Dto)
      level1 = new Level1Dto();
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new RootDto(), {
          level1: {
            items: [{ level3: { leaf: 'x' } }],
          },
        }),
        RootDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'level1.items[0].level3.leaf', message: 'leaf must have length at least 2' }],
    });
  });

  it('skips dependent validators when the ValidateIf condition is false', async () => {
    class ConditionalDto {
      enabled = false;

      @ValidateIf((dto) => (dto as ConditionalDto).enabled)
      @MinLength(3, { message: 'code must have length at least 3' })
      code = '';

      @ValidateIf(() => false)
      @IsNotEmpty({ message: 'note must not be empty' })
      note = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ConditionalDto(), {
          code: 'x',
          enabled: false,
          note: '',
        }),
        ConditionalDto,
      ),
    ).resolves.toBeUndefined();
  });

  it('runs dependent validators when the ValidateIf condition is true', async () => {
    class ConditionalDto {
      enabled = false;

      @ValidateIf((dto) => (dto as ConditionalDto).enabled)
      @MinLength(3, { message: 'code must have length at least 3' })
      code = '';

      @ValidateIf(() => false)
      @IsNotEmpty({ message: 'note must not be empty' })
      note = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new ConditionalDto(), {
          code: 'x',
          enabled: true,
          note: 'ok',
        }),
        ConditionalDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'code', message: 'code must have length at least 3' }],
    });
  });

  describe('asynchronous ValidateIf', () => {
    class AsyncConditionalDto {
      enabled = false;

      @ValidateIf(async (dto) => dto instanceof AsyncConditionalDto && dto.enabled)
      @MinLength(3)
      code = '';
    }

    it('skips dependent validators when the predicate resolves to false', async () => {
      const validator = new DefaultValidator();
      const dto = Object.assign(new AsyncConditionalDto(), { code: 'x', enabled: false });

      const validation = validator.validate(dto, AsyncConditionalDto);

      await expect(validation).resolves.toBeUndefined();
    });

    it('reports the dependent validator issue when the predicate resolves to true', async () => {
      const validator = new DefaultValidator();
      const dto = Object.assign(new AsyncConditionalDto(), { code: 'x', enabled: true });

      const validation = validator.validate(dto, AsyncConditionalDto);

      await expect(validation).rejects.toBeInstanceOf(DtoValidationError);
      await expect(validation).rejects.toMatchObject({
        issues: [{ code: 'MIN_LENGTH', field: 'code' }],
      });
    });
  });

  it('checks ArrayUnique selector-based comparisons', async () => {
    class UniqueItemsDto {
      @ArrayUnique((value: unknown) => (value as { id: string }).id, { message: 'items must have unique id' })
      items: Array<{ id: string }> = [];
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new UniqueItemsDto(), {
          items: [{ id: 'a' }, { id: 'a' }],
        }),
        UniqueItemsDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ field: 'items', message: 'items must have unique id' }],
    });
  });

  it('supports each validation for Set and Map values', async () => {
    class CollectionDto {
      @MinLength(2, { each: true, message: 'set value must have length at least 2' })
      tagsSet = new Set<string>();

      @MinLength(2, { each: true, message: 'map value must have length at least 2' })
      tagsMap = new Map<string, string>();
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new CollectionDto(), {
          tagsMap: new Map<string, string>([
            ['a', 'ok'],
            ['b', 'x'],
          ]),
          tagsSet: new Set<string>(['ok', 'x']),
        }),
        CollectionDto,
      ),
    ).rejects.toMatchObject({
      issues: [
        { field: 'tagsSet[1]', message: 'set value must have length at least 2' },
        { field: 'tagsMap[1]', message: 'map value must have length at least 2' },
      ],
    });
  });

  it('supports custom validators with each over Set and Map', async () => {
    class CustomEachDto {
      @Validate((value: unknown) => !!(typeof value === 'string' && value.startsWith('ok')), {
        code: 'CUSTOM_PREFIX',
        each: true,
        message: 'entry must start with ok',
      })
      entries = new Set<string>();

      @Validate((value: unknown) => !!(typeof value === 'number' && value > 0), {
        code: 'CUSTOM_POSITIVE',
        each: true,
        message: 'count must be positive',
      })
      counts = new Map<string, number>();
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new CustomEachDto(), {
          counts: new Map<string, number>([
            ['ok', 1],
            ['bad', 0],
          ]),
          entries: new Set<string>(['ok-a', 'bad']),
        }),
        CustomEachDto,
      ),
    ).rejects.toMatchObject({
      issues: [
        { code: 'CUSTOM_PREFIX', field: 'entries[1]', message: 'entry must start with ok' },
        { code: 'CUSTOM_POSITIVE', field: 'counts[1]', message: 'count must be positive' },
      ],
    });
  });

  it('supports custom validators on scalar fields', async () => {
    class CustomScalarDto {
      @Validate((value: unknown) =>
        typeof value === 'string' && value.startsWith('token_')
          ? true
          : { code: 'CUSTOM_TOKEN', message: 'token must use the token_ prefix' },
      )
      token = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CustomScalarDto(), { token: 'token_123' }), CustomScalarDto),
    ).resolves.toBeUndefined();

    await expect(
      validator.validate(Object.assign(new CustomScalarDto(), { token: 'bad' }), CustomScalarDto),
    ).rejects.toMatchObject({
      issues: [{ code: 'CUSTOM_TOKEN', field: 'token', message: 'token must use the token_ prefix' }],
    });
  });

  it('passes the original DTO and field key to custom scalar and each callbacks', async () => {
    const tokenKey = Symbol('token');
    const validateToken = vi.fn<CustomFieldValidator>(() => true);
    const validateTags = vi.fn<CustomFieldValidator>(() => true);
    const validateEntries = vi.fn<CustomFieldValidator>(() => true);
    const validateCounts = vi.fn<CustomFieldValidator>((value) => typeof value === 'number' && value > 0);

    class CustomContextDto {
      @Validate(validateToken)
      [tokenKey] = 'token_123';

      @Validate(validateTags, { each: true })
      tags = ['tag-a', 'tag-b'];

      @Validate(validateEntries, { each: true })
      entries = new Set(['ok-a', 'ok-b']);

      @Validate(validateCounts, { code: 'CUSTOM_POSITIVE', each: true, message: 'count must be positive' })
      counts = new Map([
        ['first', 1],
        ['second', 0],
      ]);
    }

    const dto = new CustomContextDto();
    const validator = new DefaultValidator();

    await expect(validator.validate(dto, CustomContextDto)).rejects.toMatchObject({
      issues: [{ code: 'CUSTOM_POSITIVE', field: 'counts[1]', message: 'count must be positive' }],
    });

    for (const [callback, propertyKey, values] of [
      [validateToken, tokenKey, ['token_123']],
      [validateTags, 'tags', ['tag-a', 'tag-b']],
      [validateEntries, 'entries', ['ok-a', 'ok-b']],
      [validateCounts, 'counts', [1, 0]],
    ] as const) {
      expect(callback.mock.calls.map(([value]) => value)).toEqual(values);
      for (const [, context] of callback.mock.calls) {
        expect(context.dto).toBe(dto);
        expect(context.propertyKey).toBe(propertyKey);
      }
    }
  });

  it('supports class-level custom validators', async () => {
    @ValidateClass((dto: unknown) => {
      const value = dto as MatchingNamesDto;
      return value.name === value.confirmName
        ? true
        : { code: 'NAMES_MISMATCH', message: 'name and confirmName must match' };
    })
    class MatchingNamesDto {
      @MinLength(1)
      name = '';

      @MinLength(1)
      confirmName = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(
        Object.assign(new MatchingNamesDto(), {
          confirmName: 'jane',
          name: 'john',
        }),
        MatchingNamesDto,
      ),
    ).rejects.toMatchObject({
      issues: [{ code: 'NAMES_MISMATCH', message: 'name and confirmName must match' }],
    });
  });

  it('supports class-level Standard Schema validators with Zod', async () => {
    @ValidateClass(
      z.object({
        email: z.email(),
      }),
    )
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'bad' }), CreateUserDto),
    ).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: 'INVALID_FORMAT', field: 'email' })],
    });
  });

  it('supports class-level Standard Schema validators with Valibot', async () => {
    @ValidateClass(
      object({
        email: pipe(string(), email()),
      }),
    )
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'hello@fluo.dev' }), CreateUserDto),
    ).resolves.toBeUndefined();
  });

  it('supports class-level Standard Schema validators with ArkType function schemas', async () => {
    @ValidateClass(
      type({
        email: 'string.email',
      }),
    )
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'bad' }), CreateUserDto),
    ).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ field: 'email' })]),
    });
  });

  it('accepts the public StandardSchemaV1Like type for class-level DTO validation', async () => {
    const schema: StandardSchemaV1Like<{ email: string }> = {
      '~standard': {
        validate: async (value) => {
          if (
            typeof value === 'object' &&
            value !== null &&
            'email' in value &&
            typeof value.email === 'string' &&
            value.email === 'hello@fluo.dev'
          ) {
            return { value: { email: value.email } };
          }

          return {
            issues: [
              {
                message: 'email must match the public schema contract',
                path: ['email'],
              },
            ],
          };
        },
        vendor: 'test',
        version: 1,
      },
    };

    @ValidateClass(schema)
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'bad' }), CreateUserDto),
    ).rejects.toMatchObject({
      issues: [{ code: 'INVALID_FIELD', field: 'email', message: 'email must match the public schema contract' }],
    });
  });

  it('treats empty Standard Schema issues as a successful validation result', async () => {
    @ValidateClass({
      '~standard': {
        validate: async () => ({ issues: [] }),
        vendor: 'test',
        version: 1,
      },
    })
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'hello@fluo.dev' }), CreateUserDto),
    ).resolves.toBeUndefined();
  });

  it('rejects malformed Standard Schema issues payloads explicitly', async () => {
    @ValidateClass({
      '~standard': {
        validate: async () => ({ issues: 'bad-result' }) as never,
        vendor: 'test',
        version: 1,
      },
    })
    class CreateUserDto {
      email = '';
    }

    const validator = new DefaultValidator();

    await expect(
      validator.validate(Object.assign(new CreateUserDto(), { email: 'hello@fluo.dev' }), CreateUserDto),
    ).rejects.toMatchObject({
      issues: [{ code: 'INVALID_SCHEMA_RESULT', message: 'Standard Schema validator returned malformed issues.' }],
    });
  });

  it('preserves distinct validator issue contracts for equivalent predicates', async () => {
    enum State {
      Draft = 'draft',
      Published = 'published',
    }

    class CompatibilityDto {
      @IsDateString()
      dateText = 'March 1';

      @IsISO8601()
      isoText = 'March 1';

      @ArrayNotEmpty()
      @ArrayMinSize(1)
      tags: string[] = [];

      @Length(2, 4)
      lengthText = '';

      @MinLength(2)
      minText = '';

      @MaxLength(1)
      maxText = 'too long';

      @IsIn([State.Draft])
      included = State.Published;

      @IsEnum(State)
      enumerated = 'archived';
    }

    const validator = new DefaultValidator();

    await expect(validator.validate(new CompatibilityDto(), CompatibilityDto)).rejects.toMatchObject({
      issues: [
        { code: 'DATESTRING', field: 'dateText', message: 'dateText is invalid.' },
        { code: 'ISO8601', field: 'isoText', message: 'isoText is invalid.' },
        { code: 'ARRAY_MIN_SIZE', field: 'tags', message: 'tags must contain at least 1 items.' },
        { code: 'ARRAY_NOT_EMPTY', field: 'tags', message: 'tags must not be an empty array.' },
        { code: 'LENGTH', field: 'lengthText', message: 'lengthText must have a valid length.' },
        { code: 'MIN_LENGTH', field: 'minText', message: 'minText must have length at least 2.' },
        { code: 'MAX_LENGTH', field: 'maxText', message: 'maxText must have length at most 1.' },
        { code: 'IN', field: 'included', message: 'included must be one of the allowed values.' },
        { code: 'INVALID_ENUM', field: 'enumerated', message: 'enumerated must be a supported enum value.' },
      ],
    });
  });
});
