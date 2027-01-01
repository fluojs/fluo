# @fluojs/validation

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

This shared runtime package omits `engines.node` to avoid imposing a Node installation gate on Bun/Workers consumers. Feature and Node version support remain governed by the [runtime policy](../../docs/reference/node-support.md#portable-package-boundaries).

Node.js support is `^24.11.0 || ^26.0.0`. See [Node.js support and migration](../../docs/reference/node-support.md) before upgrading.

Input-side validation decorators, mapped DTO helpers, and the validation engine for fluo.

<a id="when-to-use"></a>

## Overview

- when raw request payloads need to become validated DTO instances before reaching business logic
- when you want class-based validation rules instead of ad hoc parsing in controllers and services
- when you need metadata-preserving mapped DTO helpers such as `PickType`, `PartialType`, and `IntersectionType`
- when you want to attach Standard Schema validators such as Zod or Valibot through `@ValidateClass(...)`
- when you want stable validation issue codes and paths that can be localized explicitly through `@fluojs/i18n/validation`

## Installation

```bash
pnpm add @fluojs/validation
```

## Quick Start

<!-- fluo-contract: validation.metadata-preload -->

`Symbol.metadata` must exist before any DTO module using validation field
decorators or `@ValidateClass(...)` evaluates. Importing `@fluojs/validation`
does not install it. Call `ensureMetadataSymbol()` before decorated class
declarations in the same module, as below.

```ts
import { ensureMetadataSymbol } from '@fluojs/core';
import { DefaultValidator, isDtoValidationError, IsEmail, IsString, MinLength } from '@fluojs/validation';

ensureMetadataSymbol();

class CreateUserDto {
  @IsEmail()
  email = '';

  @IsString()
  @MinLength(2)
  name = '';
}

const validator = new DefaultValidator();

try {
  const dto = await validator.materialize(
    { email: 'hello@example.com', name: 'fluo' },
    CreateUserDto,
  );

  console.log(dto instanceof CreateUserDto);
} catch (error) {
  if (isDtoValidationError(error)) {
    console.log(error.issues);
  }
}
```

For DTOs imported from separate modules, calling it in the module body after a
static import of the application graph is too late. Use this preload entrypoint,
and import DTOs and the application graph from `bootstrap.js`:

```ts
// preload.ts
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

This prepares TC39 decorator metadata; it does not imply support for
`reflect-metadata` or `emitDecoratorMetadata`.

## Core APIs

`DefaultValidator` · `DtoValidationError` · `ValidationIssue` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Scalar values are not implicitly coerced. Safe extra enumerable own properties are retained by default during materialization.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="validation-issue-shape"></a><a id="mapped-dto-helpers"></a>[Validation issue shape](./docs/guides/issues.md)
- <a id="standard-schema-support"></a><a id="standard-schema-output-parsing"></a>[Standard Schema support](./docs/guides/standard-schema.md)
- <a id="custom-field-validation"></a><a id="network-validators"></a><a id="nested-validation"></a>[Custom field validation](./docs/guides/validators.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="common-patterns"></a><a id="materialize-vs-validate"></a><a id="missing-values-and-validation-groups"></a><a id="dto-inheritance"></a><a id="no-implicit-scalar-coercion"></a>[Materialization and validation](./docs/concepts/materialization.md)

## Related Packages

- `@fluojs/http`: binds request data, then uses this package to validate it
- `@fluojs/i18n`: exposes `@fluojs/i18n/validation` for opt-in localized validation issue messages
- `@fluojs/serialization`: shapes output DTOs on the response side
- `@fluojs/core`: provides the metadata primitives used by validation decorators

<a id="example-sources"></a>

## Examples

- `packages/validation/src/validation.test.ts`
- `packages/validation/src/mapped-types.test.ts`
- `integration-apps/realworld-api/src/users/create-user.dto.ts`
- `integration-apps/auth-jwt-passport/src/auth/login.dto.ts`
