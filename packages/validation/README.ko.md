# @fluojs/validation

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

Node.js 지원 범위는 `>=24.0.0 <27`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 입력값 검증 데코레이터, Mapped DTO 헬퍼 및 검증 엔진입니다.

## 목차

- [설치](#설치)
- [사용 시점](#사용-시점)
- [빠른 시작](#빠른-시작)
- [주요 패턴](#주요-패턴)
- [공개 API](#공개-api)
- [관련 패키지](#관련-패키지)
- [예제 소스](#예제-소스)

## 설치

```bash
pnpm add @fluojs/validation
```

## 사용 시점

- raw request payload를 비즈니스 로직에 도달하기 전에 검증된 DTO 인스턴스로 바꿔야 할 때
- 컨트롤러나 서비스에서 ad hoc parsing 대신 class 기반 검증 규칙을 쓰고 싶을 때
- `PickType`, `PartialType`, `IntersectionType` 같은 metadata-preserving mapped DTO helper가 필요할 때
- `@ValidateClass(...)`로 Zod나 Valibot 같은 Standard Schema validator를 붙이고 싶을 때
- `@fluojs/i18n/validation`으로 명시적으로 localize할 수 있는 안정적인 validation issue code와 path가 필요할 때

## 빠른 시작

<!-- fluo-contract: validation.metadata-preload -->

Validation field decorator와 `@ValidateClass(...)`를 사용하는 DTO module이
평가되기 전에 `Symbol.metadata`가 있어야 합니다. `@fluojs/validation` import는
이를 설치하지 않습니다. 아래처럼 같은 module의 decorated class 선언 전에
`ensureMetadataSymbol()`을 호출하세요.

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

DTO를 별도 module에서 import한다면, application graph를 static import한 뒤
module body에서 호출하는 것은 늦습니다. 다음 preload entrypoint를 사용하고,
`bootstrap.js`에서 DTO와 application graph를 import하세요.

```ts
// preload.ts
import { ensureMetadataSymbol } from '@fluojs/core';

ensureMetadataSymbol();
await import('./bootstrap.js');
```

이는 TC39 decorator metadata를 위한 준비이며 `reflect-metadata`나
`emitDecoratorMetadata` 지원을 의미하지 않습니다.

## 주요 패턴

### `materialize()` vs `validate()`

- **`materialize<T>(value, target)`**: **입력 처리**에 가장 적합합니다. plain 객체를 받아 대상 클래스의 인스턴스를 생성하고, 값을 복사하며, 중첩된 DTO를 재귀적으로 처리한 후 모든 검증 규칙을 실행합니다.
- **`validate(instance, target)`**: **기존 루트 객체 확인**에 적합합니다. 이미 생성된 루트 값에 대해 검증 규칙을 실행하며, plain 객체인 `@ValidateNested(...)` 값은 중첩 DTO 규칙을 실행하기 위해 임시로 실체화할 수 있습니다. 이 임시 실체화는 호출자가 넘긴 속성 값을 대체하지 않습니다.

`validate()`는 문자열, 배열, `null`, `undefined` 같은 잘못된 루트 값을 field 또는
class rule이 실행되기 전에 deterministic `DtoValidationError`로 거부합니다. 이미
생성된 대상 DTO 인스턴스와 plain 루트 객체는 허용하므로 request-pipeline binder가
준비한 DTO payload를 scalar coercion 없이 검증할 수 있습니다.

`materialize()`는 plain 입력 객체의 안전한 own enumerable 속성을 복사하고,
DTO 바인딩 메타데이터를 적용한 뒤 `@ValidateNested(...)` 필드를 재귀적으로
실체화합니다. 어떤 요청 소스를 선택하고 스칼라 값을 변환할지는 transport 또는
binder가 검증 전에 담당한다는 request-pipeline 계약을 유지합니다.
Plain 입력 객체를 materialize할 때 안전한 추가 own enumerable 속성은 기본적으로 유지됩니다. `__proto__`, `constructor`,
`prototype` 같은 위험한 key와 inherited 또는 non-enumerable 속성만 제외합니다.
세 번째 `materialize()` 인자로 `{ undeclaredProperties: 'reject' }`를 전달하면
초기화된 DTO field, validation 또는 binding metadata field, binding alias로 선언되지
않은 안전한 enumerable 속성을 거부합니다. 이 정책은 plain nested DTO 값에도
재귀적으로 적용되며 입력을 조용히 제거하지 않고 `UNDECLARED_PROPERTY` issue를
보고합니다. 기존 DTO instance는 undeclared-property 경계로 검사하지 않습니다.
선언된 중첩 DTO의 인스턴스인 기존 중첩 값은 그대로 보존하고, plain 중첩 값만
해당 필드 또는 collection entry 단위로 실체화합니다.
`materialize()`에 넘기는 루트 값은 plain 객체이거나 대상 DTO 인스턴스여야 합니다.
문자열, 배열, `null` 같은 잘못된 루트 값은 대상 DTO 생성자나 필드 initializer가
실행되기 전에 거부됩니다.

### 누락 값과 validation group

일반 field validator는 `null`과 `undefined`를 모두 건너뜁니다. 두 값 중 하나라도
누락된 필수 field로 실패해야 한다면 `@IsDefined()`를 추가하세요. Optional 계약을
명시하고 해당 field의 다른 validator를 short-circuit하려면 `@IsOptional()`을
사용할 수 있습니다.

Validation group은 지원되는 실행 surface가 아닙니다. Decorator option에는
class-validator 스타일의 `groups` 또는 `always`가 없고, `validate()`와
`materialize()`도 group 선택을 받지 않습니다. Group 기반 실행을 가정하지 말고
별도 DTO, mapped DTO helper, `@ValidateIf(...)`, 명시적 class-level validation으로
workflow 차이를 모델링하세요.

### DTO 상속

Derived DTO는 base DTO의 field-level 및 class-level validation rule을 상속합니다.
Derived DTO에 validation decorator를 추가하면 derived DTO가 소유하는 metadata가
생성되며 base DTO의 검증 동작은 바뀌지 않습니다. Mapped DTO helper가 반환한 class를
확장할 때도 같은 격리가 유지됩니다.

### 검증 이슈 형태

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

### Mapped DTO 헬퍼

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

### Standard Schema 지원

`ValidateClass`에서 Standard Schema adapter는 유효하지 않은 입력을 명시적인
issue로 보고해야 합니다. Issue가 없는 결과와 기존 `issues: []` 경우는 성공으로
처리합니다. 이는 검증 전용 계약입니다. 성공한 transformed/defaulted output으로
DTO나 그 field를 교체하지 않습니다.

```ts
import { ValidateClass } from '@fluojs/validation';
import { z } from 'zod';

const UserSchema = z.object({ age: z.number().min(18) });

@ValidateClass(UserSchema)
class RestrictedUserDto {
  age = 0;
}
```

`ValidateClass(...)`는 custom class-level validator도 받을 수 있습니다. `Validate(...)`는 built-in decorator만으로 부족할 때 custom field-level validator를 붙이고, `ValidateIf(...)`는 predicate가 false를 반환하면 dependent validator를 short-circuit합니다.

### Standard Schema output parsing

**범위와 import:** 성공한 schema output 자체가 필요하면 `@fluojs/validation`의
`parseStandardSchema`, `StandardSchemaV1Like`를 사용하세요. Zod나 Valibot 같은
Standard Schema v1 구현은 application dependency로 제공합니다. 독립 parsing에는
HTTP 등록이 필요하지 않습니다.

```ts
import { parseStandardSchema } from '@fluojs/validation';
import { z } from 'zod';

const DraftSchema = z.object({
  title: z.string().trim(),
  count: z.coerce.number().int().default(1),
});

const input = await parseStandardSchema(DraftSchema, { title: '  Draft  ' });
// input: { title: string; count: number }
// value: { title: 'Draft', count: 1 }
```

**입력·기본값·출력:** `parseStandardSchema(schema, value)`는 unknown input을 받고
schema에서 추론한 `Promise<Output>`을 반환합니다. 동기 또는 비동기 검증을
await하고 transform, default, 유효한 `{ value: undefined }` 결과를 포함한
성공 `value`를 그대로 반환합니다. Class hydration, HTTP source selection,
unknown-field policy, implicit coercion을 추가하지 않습니다. 값 수준의 선택은
schema가 소유합니다.

**실패:** `issues: []`를 포함한 모든 issues array 반환은 `DtoValidationError`로
reject됩니다. Issue는 message를 유지하며 정규화된 code와 `posts[0].title` 같은
dot/index path를 사용합니다. Standard Schema issue에 HTTP `source`가 반드시
있는 것은 아닙니다. Non-object result, 배열이 아닌 issues, issues와 성공
`value`가 모두 없는 결과는 `TypeError`로 reject됩니다. Schema 구현이 던지거나
reject한 예외는 그대로 전파됩니다.

**소유권과 대안:** schema와 input은 caller가 소유하며 완료를 await해야 합니다.
이 helper는 listener나 disposable resource를 생성하지 않고, 사용자 schema
코드가 수행하는 mutation을 격리하지도 않습니다. `ValidateClass`는 기존
empty-issues 동작을 포함한 검증 전용 API로 유지됩니다.
`DefaultValidator.materialize(..., { undeclaredProperties: 'reject' })`는 별도의
class hydration/rejection 계약이며 schema output parsing이나 HTTP projection이
아닙니다. 요청 데이터에서 성공한 schema output을 HTTP handler의 입력 인자로
바인딩하려면
[`createSchemaDto`와 `StandardSchemaBinder`](../http/README.ko.md#standard-schema-output-binding)를
사용하세요. 이는 handler response/output 바인딩이 아닙니다.
HTTP는 parser의 `DtoValidationError` 실패를 400으로 바꿉니다.

**근거:** `src/standard-schema.ts`, `src/index.ts`의 export,
`src/standard-schema-output.test.ts`가 parser와 호환성 경계의 확인 위치입니다.

### Custom field 검증

`Validate(callback)`는 callback을 `(value, context)`로 호출합니다. `context.dto`는
포함하는 DTO이고, `context.propertyKey`는 decorator가 적용된 field key입니다.

`@IsObject()`는 null-prototype record를 포함한 plain object만 허용합니다. Class
instance, `Date`, `Map`, `Set` 값은 거부합니다.

### 네트워크 검증기

`@IsIP()`는 기본적으로 IPv4와 IPv6 문자열을 모두 검증합니다. 한 IP 버전으로
제한하려면 `@IsIP('4')` 또는 `@IsIP('6')`을 전달하세요.
`@IsIP('4_or_6')`은 `@IsIP()`와 같은 런타임 동작을 유지하면서 "IPv4 또는
IPv6 모두 허용" 계약을 명시하고 싶을 때 사용할 수 있습니다.

### 중첩 검증

`@ValidateNested(...)`는 객체 필드, 배열, `Set`, `Map`을 지원합니다. 중첩 DTO path는 validation issue에서 dot/index 표기법을 사용하며, cycle은 안전하게 감지되고 shared reference는 허용됩니다.
Array, `Set`, `Map` member는 자동으로 검증되고 실체화되므로 nested collection 순회를 활성화하기 위해 `each: true`를 지정할 필요가 없습니다. 기존 DTO를 위해 이 option은 계속 허용됩니다.
중첩 타입을 지연 해석해야 할 때는 DTO 클래스 자체나 `() => ChildDto`, `function resolveChildDto() { return ChildDto; }` 같은 lazy constructor factory를 전달할 수 있습니다.

### 암묵적 scalar coercion 없음

`materialize()`는 의도적으로 엄격합니다. Transport가 `'42'`를 넘기고 DTO가 `number`를 기대한다면, transport나 binding layer가 먼저 변환해야 합니다.
`@IsLatitude()`, `@IsLongitude()`를 포함한 numeric validator는 numeric string을 이미 변환된 number처럼 취급하지 않고 DTO의 numeric 값을 검증합니다.

`@IsEnum(...)`은 선언된 enum 값만 허용합니다. 숫자형 TypeScript enum에서 생성된
reverse-map 멤버 이름은 값이 아니므로 거부됩니다.

## 공개 API

- **검증 엔진**: `DefaultValidator`, `DtoValidationError`, `MaterializeOptions`, `ValidationIssue`, `Validator`
- **핵심 데코레이터**: `IsString`, `IsNumber`, `IsBoolean`, `IsDate`, `IsArray`, `IsObject`, `IsEnum`, `IsInt`, `IsDefined`, `IsOptional`, `ValidateNested`, `ValidateIf`, `Validate`, `ValidateClass`
- **존재 및 비교 데코레이터**: `IsEmpty`, `IsNotEmpty`, `Equals`, `NotEquals`, `IsIn`, `IsNotIn`
- **문자열 및 네트워크 데코레이터**: `IsEmail`, `IsUrl`, `IsUUID`, `IsIP`, `IsAlpha`, `IsAlphanumeric`, `IsAscii`, `IsBase64`, `IsBooleanString`, `IsDataURI`, `IsDateString`, `IsDecimal`, `IsFQDN`, `IsHexColor`, `IsHexadecimal`, `IsJSON`, `IsJWT`, `IsLocale`, `IsLowercase`, `IsMagnetURI`, `IsMimeType`, `IsMongoId`, `IsNumberString`, `IsPort`, `IsRFC3339`, `IsSemVer`, `IsUppercase`, `IsISO8601`, `Matches`, `Length`, `MinLength`, `MaxLength`, `Contains`, `NotContains`
- **숫자, 날짜, 지리, locale 데코레이터**: `Min`, `Max`, `IsPositive`, `IsNegative`, `IsDivisibleBy`, `MinDate`, `MaxDate`, `IsLatitude`, `IsLongitude`, `IsLatLong`, `IsISBN`, `IsISSN`, `IsMobilePhone`, `IsPostalCode`, `IsRgbColor`, `IsCurrency`
- **배열 데코레이터**: `ArrayContains`, `ArrayNotContains`, `ArrayNotEmpty`, `ArrayMinSize`, `ArrayMaxSize`, `ArrayUnique`
- **Mapped DTO 헬퍼**: `PickType`, `OmitType`, `PartialType`, `IntersectionType`은 `@fluojs/validation/mapped-types`에서만 제공합니다.
- **Standard Schema 계약**: schema 타입을 위한 `StandardSchemaV1Like`, 성공한 output parsing을 위한 `parseStandardSchema`, 검증 전용 연동을 위한 `ValidateClass(...)`
- **검증 흐름**: 실체화 및 검증을 위한 `materialize()`, 단순 검증을 위한 `validate()`

## 관련 패키지

- `@fluojs/http`: request data를 bind한 뒤 이 패키지로 검증합니다.
- `@fluojs/i18n`: opt-in localized validation issue message를 위한 `@fluojs/i18n/validation`을 제공합니다.
- `@fluojs/serialization`: response side에서 output DTO를 가공합니다.
- `@fluojs/core`: validation decorator가 사용하는 metadata primitive를 제공합니다.

## 예제 소스

- `packages/validation/src/validation.test.ts`
- `packages/validation/src/mapped-types.test.ts`
- `examples/realworld-api/src/users/create-user.dto.ts`
- `examples/auth-jwt-passport/src/auth/login.dto.ts`
