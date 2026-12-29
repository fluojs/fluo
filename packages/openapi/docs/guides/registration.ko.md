# 모듈 옵션 결정성

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

`OpenApiModule.forRoot(...)`는 등록 시점에 문서 옵션을 스냅샷하고 freeze합니다. 등록 후 원본 options 객체, `documentPath`, `uiPath`, `sources`, `descriptors`, `securitySchemes`, `extraModels`, `swaggerUiAssets`를 변경해도 제공되는 OpenAPI 문서나 UI HTML은 바뀌지 않습니다. Descriptor의 request/response 설정과 security scheme의 flows/scopes처럼 문서 생성에 소비되는 배열 및 중첩 데이터도 격리하며, 같은 입력으로 만든 등록은 독립적인 스냅샷을 가집니다. 생성된 singleton 문서도 defensive copy로 제공되므로 downstream response serialization이나 테스트가 이후 요청에 쓰이는 저장 문서를 변경할 수 없습니다. `OpenApiModule.forRootAsync(...)`는 module compile 전에 outer registration의 `documentPath`와 `uiPath`를 고정하고, async document-options factory가 resolve된 뒤 같은 스냅샷을 적용하며, factory 실패는 bootstrap 중 전파됩니다.

스냅샷은 재귀 복제 전에 source와 descriptor에서 문서 데이터를 선택합니다. Guard, interceptor, module middleware 인스턴스는 HTTP와 application이 계속 소유합니다. OpenAPI 등록, bootstrap, 문서 요청은 해당 실행 상태를 탐색·복제·freeze하거나 실행 hook을 호출하지 않습니다. 순환 상태나 무관한 getter가 있는 class 인스턴스와 plain object도 identity, receiver, 가변 상태를 유지한 채 HTTP dispatch에서 사용할 수 있습니다. Controller/DTO constructor와 `documentTransform`은 원래 함수 참조를 유지합니다. 이 경계는 문서 데이터의 순환 참조 지원을 추가하거나 HTTP의 불변 descriptor, route, metadata container를 바꾸지 않습니다.

## Async 등록과 옵션
title/version/source 설정이 DI나 async setup에서 나오는 경우 `OpenApiModule.forRootAsync(...)`를 사용합니다. 등록 시점의 `documentPath`와 `uiPath`는 `inject`, `useFactory` 옆에 두고, factory에서는 `sources`, `descriptors`, `securitySchemes`, `extraModels`, `defaultErrorResponsesPolicy`, `documentTransform`, `ui`, `swaggerUiAssets`를 반환합니다. `defaultErrorResponsesPolicy`는 기본적으로 표준 error response와 `ErrorResponse` schema를 주입하며, `documentTransform`은 문서 생성 뒤 제공되기 전에 실행됩니다.
