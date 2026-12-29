# 문제 해결

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./troubleshooting.md)

### 데코레이터 메타데이터를 찾을 수 없음

표준 TC39 데코레이터를 사용하고 있는지 확인하세요. fluo는 `reflect-metadata`를 사용하지 않습니다. NestJS에서 전환하는 경우, `tsconfig.json`에서 `experimentalDecorators`와 `emitDecoratorMetadata` 설정을 제거하여 표준 데코레이터 동작과 충돌하지 않도록 하세요.

### 모듈 간 순환 참조

두 모듈이 서로를 import하면 모듈 그래프를 컴파일할 수 없습니다. 공통 의존성을 담은 "Common"이나 "Core" 모듈을 만들어 분리하거나, 공유 로직을 별도 패키지로 추출하세요.

### 추상 클래스에 대한 @Inject 누락

표준 데코레이터는 추상 클래스나 인터페이스의 타입을 자동으로 추론할 수 없습니다. 구체적인 클래스 생성자가 아닌 대상을 주입할 때는 반드시 `@Inject(TOKEN)`을 사용하세요.
