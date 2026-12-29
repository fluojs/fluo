# Custom field 검증

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./validators.md)

`Validate(callback)`는 callback을 `(value, context)`로 호출합니다. `context.dto`는
포함하는 DTO이고, `context.propertyKey`는 decorator가 적용된 field key입니다.

`@IsObject()`는 null-prototype record를 포함한 plain object만 허용합니다. Class
instance, `Date`, `Map`, `Set` 값은 거부합니다.

## 네트워크 검증기

`@IsIP()`는 기본적으로 IPv4와 IPv6 문자열을 모두 검증합니다. 한 IP 버전으로
제한하려면 `@IsIP('4')` 또는 `@IsIP('6')`을 전달하세요.
`@IsIP('4_or_6')`은 `@IsIP()`와 같은 런타임 동작을 유지하면서 "IPv4 또는
IPv6 모두 허용" 계약을 명시하고 싶을 때 사용할 수 있습니다.

## 중첩 검증

`@ValidateNested(...)`는 객체 필드, 배열, `Set`, `Map`을 지원합니다. 중첩 DTO path는 validation issue에서 dot/index 표기법을 사용하며, cycle은 안전하게 감지되고 shared reference는 허용됩니다.
Array, `Set`, `Map` member는 자동으로 검증되고 실체화되므로 nested collection 순회를 활성화하기 위해 `each: true`를 지정할 필요가 없습니다. 기존 DTO를 위해 이 option은 계속 허용됩니다.
중첩 타입을 지연 해석해야 할 때는 DTO 클래스 자체나 `() => ChildDto`, `function resolveChildDto() { return ChildDto; }` 같은 lazy constructor factory를 전달할 수 있습니다.
