# @fluojs/validation

<p><a href="./README.md"><kbd>English</kbd></a> <strong><kbd>한국어</kbd></strong></p>

이 공통 런타임 패키지는 Bun/Workers consumer에 Node 설치 제약을 전파하지 않도록 `engines.node`를 생략합니다. 기능별 지원과 Node 버전 범위는 [런타임 정책](../../docs/reference/node-support.ko.md#portable-package-boundaries)을 따릅니다.

Node.js 지원 범위는 `^24.11.0 || ^26.0.0`입니다. 업그레이드 절차는 [Node.js 지원 및 마이그레이션](../../docs/reference/node-support.ko.md)을 참조하세요.

fluo를 위한 입력값 검증 데코레이터, Mapped DTO 헬퍼 및 검증 엔진입니다.

<a id="사용-시점"></a>

## 개요

- raw request payload를 비즈니스 로직에 도달하기 전에 검증된 DTO 인스턴스로 바꿔야 할 때
- 컨트롤러나 서비스에서 ad hoc parsing 대신 class 기반 검증 규칙을 쓰고 싶을 때
- `PickType`, `PartialType`, `IntersectionType` 같은 metadata-preserving mapped DTO helper가 필요할 때
- `@ValidateClass(...)`로 Zod나 Valibot 같은 Standard Schema validator를 붙이고 싶을 때
- `@fluojs/i18n/validation`으로 명시적으로 localize할 수 있는 안정적인 validation issue code와 path가 필요할 때

## 설치

```bash
pnpm add @fluojs/validation
```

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

## 핵심 API

`DefaultValidator` · `DtoValidationError` · `ValidationIssue` · [API 레퍼런스](./docs/reference/api.ko.md)

## 기본값과 제약 사항

스칼라 값은 암묵적으로 변환되지 않습니다. 객체를 생성할 때 안전한 자체 열거 가능 추가 속성은 기본적으로 유지됩니다.

<a id="목차"></a>

## 문서

[전체 주제](./docs/README.ko.md)

- <a id="검증-이슈-형태"></a><a id="mapped-dto-헬퍼"></a>[검증 이슈 형태](./docs/guides/issues.ko.md)
- <a id="standard-schema-지원"></a><a id="standard-schema-output-parsing"></a>[Standard Schema 지원](./docs/guides/standard-schema.ko.md)
- <a id="custom-field-검증"></a><a id="네트워크-검증기"></a><a id="중첩-검증"></a>[Custom field 검증](./docs/guides/validators.ko.md)
- <a id="공개-api"></a>[공개 API](./docs/reference/api.ko.md)
- <a id="주요-패턴"></a><a id="materialize-vs-validate"></a><a id="누락-값과-validation-group"></a><a id="dto-상속"></a><a id="암묵적-scalar-coercion-없음"></a>[객체 생성과 검증](./docs/concepts/materialization.ko.md)

## 관련 패키지

- `@fluojs/http`: request data를 bind한 뒤 이 패키지로 검증합니다.
- `@fluojs/i18n`: opt-in localized validation issue message를 위한 `@fluojs/i18n/validation`을 제공합니다.
- `@fluojs/serialization`: response side에서 output DTO를 가공합니다.
- `@fluojs/core`: validation decorator가 사용하는 metadata primitive를 제공합니다.

<a id="예제-소스"></a>

## 예제

- `packages/validation/src/validation.test.ts`
- `packages/validation/src/mapped-types.test.ts`
- `integration-apps/realworld-api/src/users/create-user.dto.ts`
- `integration-apps/auth-jwt-passport/src/auth/login.dto.ts`
