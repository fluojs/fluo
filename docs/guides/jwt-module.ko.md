# JWT 모듈 연결

[English](./jwt-module.md)

`JwtModule.forRootAsync({ inject, useFactory, global? })`의 의존성은 factory 실행 전에 application module graph에 등록해야 하며 `useFactory`는 최종 `JwtVerifierOptions`를 반환합니다. 최상위 `global?`은 module 가시성을 제어하며 `useFactory`가 반환하는 `JwtVerifierOptions`와는 별개입니다. NestJS `imports`, `useClass`, `useExisting`은 지원하지 않습니다. `JwtModule.forRootAsync(...)`는 암묵적 provider discovery를 지원하지 않습니다. `JwtRuntimeModule`에서 접근 가능한 global로 visible한 module export 또는 bootstrap runtime provider가 필요합니다. ordinary sibling 또는 parent module의 export만으로는 보이지 않습니다.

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

두 언어의 예제는 동일한 [실행 모듈](./jwt-module-example.md)을 사용합니다. 비동기 JWT 등록 전에 영속성 모듈을 등록해야 factory와 앱이 같은 refresh-token store를 사용합니다. 두 저장소와 데이터베이스 트랜잭션은 앱이 소유합니다. 부트스트랩할 때 실제 저장소를 연결하세요.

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
