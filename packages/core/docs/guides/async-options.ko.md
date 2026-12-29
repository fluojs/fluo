# 동적 설정을 위한 AsyncModuleOptions

[패키지](../../README.ko.md) · [문서 목록](../README.ko.md) · [English](./async-options.md)

`AsyncModuleOptions<T>`는 외부 `ConfigService` 등에 의존하여 비동기적으로 초기화가 필요한 모듈을 위한 표준 계약입니다.

```ts
import { type AsyncModuleOptions } from '@fluojs/core';
import { defineModule, type ModuleType } from '@fluojs/runtime';

interface Config {
  apiKey: string;
}

class EmailModule {
  static forRootAsync(options: AsyncModuleOptions<Config>): ModuleType {
    class EmailRuntimeModule {}

    return defineModule(EmailRuntimeModule, {
      providers: [
        {
          provide: 'CONFIG',
          useFactory: options.useFactory,
          inject: options.inject,
        },
      ],
    });
  }
}
```
