import { describe, expect, it } from 'vitest';

import {
  defineDtoFieldBindingMetadata,
  getDtoBindingSchema,
  getDtoFieldBindingMetadata,
} from '@fluojs/core/request-pipeline';

import { IsEmail, IsString, ValidateClass } from './decorators.js';
import { IntersectionType, OmitType, PartialType, PickType } from './mapped-types.js';
import { DefaultValidator } from './validation.js';

describe('mapped DTO helpers', () => {
  it('PickType initializes only the selected keys on the derived instance', () => {
    class UserDto {
      @IsString()
      name = 'Fluo';

      @IsEmail()
      email = 'hello@example.com';
    }

    const UserEmailDto = PickType(UserDto, ['email']);
    const dto = new UserEmailDto();

    expect(UserEmailDto.name).toBe('UserDtoPickType');
    expect(Object.hasOwn(dto, 'email')).toBe(true);
    expect(dto.email).toBeUndefined();
    expect(Object.hasOwn(dto, 'name')).toBe(false);
  });

  it('OmitType removes omitted keys from the derived initializer', () => {
    class UserDto {
      @IsString()
      name = 'Fluo';

      @IsEmail()
      email = 'hello@example.com';

      @IsString()
      passwordHash = 'secret';
    }

    const PublicUserDto = OmitType(UserDto, ['passwordHash']);
    const dto = new PublicUserDto();

    expect(PublicUserDto.name).toBe('UserDtoOmitType');
    expect(Object.hasOwn(dto, 'email')).toBe(true);
    expect(dto.email).toBeUndefined();
    expect(Object.hasOwn(dto, 'name')).toBe(true);
    expect(dto.name).toBeUndefined();
    expect(Object.hasOwn(dto, 'passwordHash')).toBe(false);
  });

  it('PartialType initializes every base key as undefined for patch-style DTOs', () => {
    class CreateUserDto {
      @IsEmail()
      email = 'hello@example.com';

      @IsString()
      name = 'Fluo';
    }

    const UpdateUserDto = PartialType(CreateUserDto);
    const dto = new UpdateUserDto();

    expect(UpdateUserDto.name).toBe('CreateUserDtoPartialType');
    expect(Object.hasOwn(dto, 'email')).toBe(true);
    expect(dto.email).toBeUndefined();
    expect(Object.hasOwn(dto, 'name')).toBe(true);
    expect(dto.name).toBeUndefined();
    expect(new CreateUserDto()).toEqual({ email: 'hello@example.com', name: 'Fluo' });
  });

  it('IntersectionType merges keys from every base DTO into one derived initializer', () => {
    class PagingDto {
      @IsString()
      cursor = 'next';
    }

    class SearchDto {
      @IsString()
      query = 'fluo';
    }

    class FilterDto {
      @IsString()
      scope = 'public';
    }

    const SearchPageDto = IntersectionType(PagingDto, SearchDto, FilterDto);
    const dto = new SearchPageDto();

    expect(SearchPageDto.name).toBe('PagingDtoSearchDtoFilterDtoIntersectionType');
    expect(Object.hasOwn(dto, 'cursor')).toBe(true);
    expect(dto.cursor).toBeUndefined();
    expect(Object.hasOwn(dto, 'query')).toBe(true);
    expect(dto.query).toBeUndefined();
    expect(Object.hasOwn(dto, 'scope')).toBe(true);
    expect(dto.scope).toBeUndefined();
  });

  it('preserves selected validation metadata on mapped DTO helpers', async () => {
    class UserDto {
      @IsString()
      name = '';

      @IsEmail()
      email = '';
    }

    const UserEmailDto = PickType(UserDto, ['email']);
    const PublicUserDto = OmitType(UserDto, ['email']);
    const validator = new DefaultValidator();

    await expect(validator.materialize({ email: 'not-an-email' }, UserEmailDto)).rejects.toMatchObject({
      issues: [{ code: 'EMAIL', field: 'email', message: 'email is invalid.' }],
    });

    await expect(validator.materialize({ email: 'not-an-email', name: 'Fluo' }, PublicUserDto)).resolves.toMatchObject({
      name: 'Fluo',
    });
  });

  it('preserves field metadata when documented mapped DTO subclassing patterns are used', async () => {
    class UserDto {
      @IsString()
      name = '';

      @IsEmail()
      email = '';
    }

    class UserEmailDto extends PickType(UserDto, ['email']) {}
    class UpdateUserDto extends PartialType(UserDto) {}

    const validator = new DefaultValidator();

    await expect(validator.materialize({ email: 'not-an-email' }, UserEmailDto)).rejects.toMatchObject({
      issues: [{ code: 'EMAIL', field: 'email', message: 'email is invalid.' }],
    });

    await expect(validator.materialize({}, UpdateUserDto)).resolves.toBeInstanceOf(UpdateUserDto);
  });

  it('preserves binding metadata on mapped DTO subclasses', () => {
    class TrimConverter {
      convert(value: unknown) {
        return value;
      }
    }

    class UserDto {
      id = '';
      email = '';
      passwordHash = '';
    }

    class PagingDto {
      cursor = '';
    }

    defineDtoFieldBindingMetadata(UserDto.prototype, 'id', {
      key: 'userId',
      source: 'path',
    });
    defineDtoFieldBindingMetadata(UserDto.prototype, 'email', {
      converter: TrimConverter,
      key: 'email',
      source: 'body',
    });
    defineDtoFieldBindingMetadata(UserDto.prototype, 'passwordHash', {
      key: 'passwordHash',
      source: 'body',
    });
    defineDtoFieldBindingMetadata(PagingDto.prototype, 'cursor', {
      key: 'cursor',
      optional: true,
      source: 'query',
    });

    class UserEmailDto extends PickType(UserDto, ['email']) {}
    class PublicUserDto extends OmitType(UserDto, ['passwordHash']) {}
    class UpdateUserDto extends PartialType(UserDto) {}
    class UserPageDto extends IntersectionType(UserDto, PagingDto) {}

    expect(getDtoFieldBindingMetadata(UserEmailDto.prototype, 'email')).toEqual({
      converter: TrimConverter,
      key: 'email',
      source: 'body',
    });
    expect(getDtoBindingSchema(UserEmailDto)).toEqual([
      {
        propertyKey: 'email',
        metadata: {
          converter: TrimConverter,
          key: 'email',
          source: 'body',
        },
      },
    ]);

    expect(getDtoFieldBindingMetadata(PublicUserDto.prototype, 'id')).toEqual({
      key: 'userId',
      source: 'path',
    });
    expect(getDtoFieldBindingMetadata(PublicUserDto.prototype, 'passwordHash')).toBeUndefined();
    expect(getDtoBindingSchema(PublicUserDto)).toEqual([
      {
        propertyKey: 'id',
        metadata: {
          key: 'userId',
          source: 'path',
        },
      },
      {
        propertyKey: 'email',
        metadata: {
          converter: TrimConverter,
          key: 'email',
          source: 'body',
        },
      },
    ]);

    expect(getDtoFieldBindingMetadata(UpdateUserDto.prototype, 'id')).toEqual({
      key: 'userId',
      optional: true,
      source: 'path',
    });
    expect(getDtoBindingSchema(UpdateUserDto)).toEqual([
      {
        propertyKey: 'id',
        metadata: {
          key: 'userId',
          optional: true,
          source: 'path',
        },
      },
      {
        propertyKey: 'email',
        metadata: {
          converter: TrimConverter,
          key: 'email',
          optional: true,
          source: 'body',
        },
      },
      {
        propertyKey: 'passwordHash',
        metadata: {
          key: 'passwordHash',
          optional: true,
          source: 'body',
        },
      },
    ]);

    expect(getDtoFieldBindingMetadata(UserPageDto.prototype, 'cursor')).toEqual({
      key: 'cursor',
      optional: true,
      source: 'query',
    });
    expect(getDtoBindingSchema(UserPageDto)).toEqual([
      {
        propertyKey: 'id',
        metadata: {
          key: 'userId',
          source: 'path',
        },
      },
      {
        propertyKey: 'email',
        metadata: {
          converter: TrimConverter,
          key: 'email',
          source: 'body',
        },
      },
      {
        propertyKey: 'passwordHash',
        metadata: {
          key: 'passwordHash',
          source: 'body',
        },
      },
      {
        propertyKey: 'cursor',
        metadata: {
          key: 'cursor',
          optional: true,
          source: 'query',
        },
      },
    ]);
  });

  it('does not copy base class-level validators onto subset or partial DTO helpers', async () => {
    @ValidateClass((dto: unknown) => {
      const value = dto as { confirmEmail?: string; email?: string };
      return value.email === value.confirmEmail
        ? true
        : { code: 'EMAIL_MISMATCH', message: 'email and confirmEmail must match' };
    })
    class UserDto {
      @IsEmail()
      email = '';

      @IsEmail()
      confirmEmail = '';
    }

    class UserEmailDto extends PickType(UserDto, ['email']) {}
    class PublicUserDto extends OmitType(UserDto, ['confirmEmail']) {}
    class UpdateUserDto extends PartialType(UserDto) {}

    const validator = new DefaultValidator();

    await expect(validator.materialize({ email: 'hello@example.com' }, UserEmailDto)).resolves.toBeInstanceOf(
      UserEmailDto,
    );
    await expect(validator.materialize({ email: 'hello@example.com' }, PublicUserDto)).resolves.toBeInstanceOf(
      PublicUserDto,
    );
    await expect(validator.materialize({ email: 'hello@example.com' }, UpdateUserDto)).resolves.toBeInstanceOf(
      UpdateUserDto,
    );
  });
});
