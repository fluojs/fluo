# AsyncModuleOptions for dynamic configuration

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./async-options.ko.md)

`AsyncModuleOptions<T>` is the standard contract for modules that require asynchronous initialization, such as those relying on an external `ConfigService`.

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
