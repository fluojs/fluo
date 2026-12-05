# Validating a request DTO

[한국어](./validation-dto.ko.md)

## Required fields

Declare presence separately from the field type and its length. Here `title` and `body` are required; the Boolean flag is optional.

```typescript
import { IsBoolean, IsDefined, IsOptional, IsString, MinLength } from '@fluojs/validation';

export class CreatePostDto {
  @IsDefined()
  @IsString()
  @MinLength(3)
  title = '';

  @IsDefined()
  @IsString()
  @MinLength(10)
  body = '';

  @IsOptional()
  @IsBoolean()
  published?: boolean;
}
```

## Partial updates

Import mapped DTO helpers from their public subpath:

```typescript
import { PartialType } from '@fluojs/validation/mapped-types';
import { CreatePostDto } from './create-post.dto.js';

export class UpdatePostDto extends PartialType(CreatePostDto) {}
```
