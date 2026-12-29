# 공통 패턴

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./registration.md)

### 커스텀 모듈 등록

custom provider/export/non-global 구성이 필요할 때도 `MicroservicesModule.forRoot({ transport, global, module: { ... } })`를 사용하세요.

```ts
import { Module } from '@fluojs/core';
import { MicroservicesModule } from '@fluojs/microservices';

const EXTRA_MICROSERVICE_EXPORT = Symbol('extra-microservice-export');

@Module({
  imports: [
    MicroservicesModule.forRoot({
      transport: customTransport,
      global: false,
      module: {
        providers: [{ provide: EXTRA_MICROSERVICE_EXPORT, useValue: 'custom-module-value' }],
        additionalExports: [EXTRA_MICROSERVICE_EXPORT],
      },
    }),
  ],
})
class FeatureModule {}
```

Behavioral contract notes:

- 이 모듈 경로는 기본 `MicroservicesModule.forRoot(...)` 호출과 동일한 `MICROSERVICE_OPTIONS`, `MicroserviceLifecycleService`, `MICROSERVICE` wiring을 그대로 설치합니다.
- Top-level `MicroservicesModule.forRoot({ global })`은 built-in module visibility를 제어합니다.
- `module.providers`는 내장 런타임 wiring 뒤에 추가 provider를 붙이고, `module.additionalExports`는 기본 export 토큰을 교체하지 않고 확장합니다.
- local registration이 필요하면 top-level `global: false`를 지정하세요.
