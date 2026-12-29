# 주요 패턴 · 암묵적 scalar coercion 없음

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./materialization.md)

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

## 암묵적 scalar coercion 없음

`materialize()`는 의도적으로 엄격합니다. Transport가 `'42'`를 넘기고 DTO가 `number`를 기대한다면, transport나 binding layer가 먼저 변환해야 합니다.
`@IsLatitude()`, `@IsLongitude()`를 포함한 numeric validator는 numeric string을 이미 변환된 number처럼 취급하지 않고 DTO의 numeric 값을 검증합니다.

`@IsEnum(...)`은 선언된 enum 값만 허용합니다. 숫자형 TypeScript enum에서 생성된
reverse-map 멤버 이름은 값이 아니므로 거부됩니다.
