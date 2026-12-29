# Deterministic internal cloning

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./cloning.md)

`@fluojs/core/internal`의 `cloneWithFallback`과 `fallbackClone`은 prototype을 보존하는
동일한 deep-clone 계약을 사용합니다. 결과는 런타임의 `structuredClone` 유무나 성공·실패,
형제 필드에 function이 있는지에 영향받지 않습니다. 사용자 class instance는 object field,
array item, Map key/value, Set entry를 포함한 모든 지원 중첩 위치에서 원래 prototype을
유지하는 분리된 instance가 됩니다. Prototype method와 getter도 유지됩니다. Plain object와
사용자 instance의 own string/symbol property 및 circular reference를 보존하며,
plain object는 `null`을 포함한 원래 prototype을 유지합니다.

Date, RegExp, Map, Set, ArrayBuffer, typed array, DataView는 내용을 복사하고 원본과 분리합니다.
감지된 private member, own accessor, `this` 또는 private name을 언급하는 own function이 있거나
class를 식별할 수 없는 instance는 reference로 반환합니다. Private member 판정은 보수적이며,
간접 접근하는 identity 기반 state는 감지하지 못할 수 있습니다. Primitive는 그대로 반환하며
function은 reference로 반환합니다. 이 계약은 process 내부 복제에 해당하며 wire serialization 형식이 아닙니다.
형태별 동작, cross-realm 복사, 판정 규칙과 한계는 [내부 복제 상세](https://github.com/fluojs/fluo/blob/main/packages/core/docs/internal-cloning.ko.md)를 참고하세요.
