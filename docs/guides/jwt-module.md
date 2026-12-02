# JWT module wiring

[한국어](./jwt-module.ko.md)

`JwtModule.forRootAsync({ inject, useFactory, global? })` requires dependencies registered in the application module graph before the factory runs; `useFactory` returns the final `JwtVerifierOptions`. The top-level `global?` controls module visibility, not the `JwtVerifierOptions` returned by `useFactory`. NestJS `imports`, `useClass`, and `useExisting` are not accepted typed options. `JwtModule.forRootAsync(...)` performs no implicit provider discovery. Supply a globally visible module export or bootstrap runtime provider that `JwtRuntimeModule` can resolve. An ordinary sibling or parent module export alone is not visible.

```ts
import { ConfigService } from '@fluojs/config';
import { JwtModule, type JwtVerifierOptions } from '@fluojs/jwt';

export const registration = JwtModule.forRootAsync({
  inject: [ConfigService],
  useFactory: async (...deps: unknown[]): Promise<JwtVerifierOptions> => {
    const [config] = deps;
    if (!(config instanceof ConfigService)) throw new TypeError('Missing ConfigService');
    const secret = config.snapshot()['JWT_SECRET'];
    if (typeof secret !== 'string') throw new TypeError('Missing JWT_SECRET');
    return { algorithms: ['HS256'], secret, issuer: 'fluoblog-api', audience: 'fluoblog-client' };
  },
});
```

Both guides use the [executable module](./jwt-module-example.md). Register the persistence module before asynchronous JWT registration so the factory receives the same refresh-token store used by the application. The application owns the two durable repositories and their database transactions. Bind them at bootstrap:

```ts
import { FluoFactory } from '@fluojs/runtime';
import { AuthModule } from './auth/auth.module.js';
import {
  CREDENTIALS_REPOSITORY, REFRESH_TOKEN_REPOSITORY,
  type CredentialsRepository, type RefreshTokenRepository,
} from './auth/auth.persistence.js';
import { credentialsRepository, refreshTokenRepository } from './database/auth.repositories.js';

const context = await FluoFactory.createApplicationContext(AuthModule, {
  providers: [
    {
      provide: REFRESH_TOKEN_REPOSITORY,
      useValue: refreshTokenRepository satisfies RefreshTokenRepository,
    },
    {
      provide: CREDENTIALS_REPOSITORY,
      useValue: credentialsRepository satisfies CredentialsRepository,
    },
  ],
});
```
