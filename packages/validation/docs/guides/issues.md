# Validation issue shape

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./issues.ko.md)

`DtoValidationError.issues` is a stable DTO for request-pipeline error details. `isDtoValidationError(...)` validates the versioned validation owner contract and issue fields across compatible duplicate package copies instead of relying on constructor identity:

```ts
type ValidationIssue = {
  code: string;
  field?: string;
  message: string;
  source?: 'path' | 'query' | 'header' | 'cookie' | 'body' | 'files';
};
```

`source` uses the values defined by `MetadataSource`. Validation errors for uploaded files use `files`.

Nested DTOs use dot paths and collection indexes, such as `address.city` or
`items[0].name`. HTTP bindings attach `source` when the rule came from request
metadata; standalone validation and Standard Schema issues may leave it unset.

`@fluojs/validation` always emits its normal human-readable `message` values. Applications that need localized messages can opt into `@fluojs/i18n/validation` after validation fails. That integration maps `source`, `field`, and `code` to translation keys without changing validator execution or coupling this package to HTTP locale resolution.

## Mapped DTO helpers

<!-- fluo-contract: validation.mapped-defaults -->

```ts
import { IsEmail, IsString } from '@fluojs/validation';
import { PartialType, PickType } from '@fluojs/validation/mapped-types';

class UserDto {
  @IsString() name = '';
  @IsEmail() email = '';
}

class EmailOnlyDto extends PickType(UserDto, ['email']) {
  email = 'hello@example.com';
}
class UpdateUserDto extends PartialType(UserDto) {}
```

`PickType`, `OmitType`, and `IntersectionType` do not run source DTO constructors
or copy field initializer/default values. The derived class initializes retained
fields discovered through validation or binding metadata to `undefined`.
Redeclare a field in the subclass when its default is needed, as shown by
`EmailOnlyDto.email` above. `PartialType` also avoids source constructors and
defaults; it deliberately preserves `undefined` for missing patch fields rather
than restoring create defaults. Do not redeclare create defaults on
`UpdateUserDto`.

Mapped DTO helpers preserve field-level validation and binding metadata through
the documented subclassing pattern shown above. `PickType`, `OmitType`, and
`PartialType` do not carry base class-level validators onto derived DTOs because
those validators can depend on fields that were omitted or made optional.
They are publicly available only from `@fluojs/validation/mapped-types`; root
imports are removed without aliases. Migrate imports before upgrading. The
helpers retain their existing identity, generic behavior, metadata-copy,
subclassing, class-rule, and nested-collision policies.

When `IntersectionType(...)` sources declare different `@ValidateNested(...)`
targets for the same property, every nested rule is preserved and validated.
Plain values for that shared property remain plain during the initial hydration
so each nested target can materialize and validate the value independently.
