# 요청 DTO 검증

[English](./validation-dto.md)

## 필수 필드

필드의 존재 여부는 타입과 길이 제약과 별개로 선언합니다. 아래 예에서 `title`과 `body`는 필수이고 Boolean 플래그는 선택 사항입니다.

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

## 부분 업데이트

Mapped DTO helper는 전용 공개 subpath에서 가져옵니다.

```typescript
import { PartialType } from '@fluojs/validation/mapped-types';
import { CreatePostDto } from './create-post.dto.js';

export class UpdatePostDto extends PartialType(CreatePostDto) {}
```
