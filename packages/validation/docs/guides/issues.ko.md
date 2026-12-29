# 검증 이슈 형태

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./issues.md)

`DtoValidationError.issues`는 request-pipeline 오류 상세에 사용하는 안정적인 DTO입니다. `isDtoValidationError(...)`는 constructor identity 대신 호환되는 중복 패키지 사본의 버전이 있는 validation 소유자 규약과 issue 필드를 검증합니다.

```ts
type ValidationIssue = {
  code: string;
  field?: string;
  message: string;
  source?: 'path' | 'query' | 'header' | 'cookie' | 'body' | 'files';
};
```

`source`는 `MetadataSource`의 값을 사용합니다. 업로드한 파일의 검증 오류에는 `files`가 표시됩니다.

중첩 DTO는 `address.city`, `items[0].name` 같은 dot path와 collection index를
사용합니다. HTTP 바인딩에서 온 규칙은 `source`를 붙이며, standalone validation이나
Standard Schema 이슈에서는 값이 없을 수 있습니다.

`@fluojs/validation`은 항상 기존 human-readable `message` 값을 방출합니다. Localized message가 필요한 애플리케이션은 validation 실패 후 `@fluojs/i18n/validation`에 opt-in할 수 있습니다. 이 통합은 validator 실행을 바꾸거나 이 패키지를 HTTP locale resolution에 결합하지 않고 `source`, `field`, `code`를 translation key로 매핑합니다.

## Mapped DTO 헬퍼

<!-- fluo-contract: validation.mapped-defaults -->

```ts
import { IsString, IsEmail } from '@fluojs/validation';
import { PickType, PartialType } from '@fluojs/validation/mapped-types';

class UserDto {
  @IsString() name = '';
  @IsEmail() email = '';
}

class EmailOnlyDto extends PickType(UserDto, ['email']) {
  email = 'hello@example.com';
}
class UpdateUserDto extends PartialType(UserDto) {}
```

`PickType`, `OmitType`, `IntersectionType`은 source DTO 생성자를 실행하거나
field initializer/default 값을 복사하지 않습니다. Derived class는 validation
또는 binding metadata에서 발견한 retained field를 `undefined`로 초기화합니다.
필요한 기본값은 위의 `EmailOnlyDto.email`처럼 subclass에서 field를 다시
선언하세요. `PartialType`도 source 생성자와 기본값을 사용하지 않으며,
create 기본값을 복원하는 대신 누락된 patch field를 `undefined`로 유지하도록
의도되었습니다. `UpdateUserDto`에는 create 기본값을 다시 선언하지 않습니다.

Mapped DTO helper는 위와 같은 문서화된 subclassing 패턴에서도 field-level
validation 및 binding metadata를 보존합니다. `PickType`, `OmitType`,
`PartialType`은 생략되었거나 optional이 된 필드에 의존할 수 있는 base
class-level validator를 derived DTO로 전달하지 않습니다.
이 헬퍼의 유일한 공개 경로는 `@fluojs/validation/mapped-types`이며 root import는
alias 없이 제거됩니다. 업그레이드 전에 import를 옮기세요. helper identity,
generic behavior, metadata copy, subclassing, class-rule, nested collision policy는
그대로 유지됩니다.

`IntersectionType(...)` source가 같은 property에 서로 다른
`@ValidateNested(...)` target을 선언하면 모든 nested rule이 보존되고 검증됩니다.
공유 property의 plain value는 초기 실체화 중 plain 상태로 유지되므로 각 nested
target이 해당 value를 독립적으로 실체화하고 검증할 수 있습니다.
