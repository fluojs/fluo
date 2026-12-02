# 한 번 검증한 설정을 함께 사용하기

[English](./config-bootstrap.md)

`app.module.ts`에서 입력을 한 번 검증하고 결과를 DI와 진입점이 함께 사용하도록 내보냅니다. `forRoot`에 원본 입력을 넘기면 파일을 다시 읽고 중복 검증하므로 주의하세요.

```ts
import { ConfigModule } from '@fluojs/config';
import { Module } from '@fluojs/core';
import { z } from 'zod';

const ConfigSchema = z.object({ PORT: z.coerce.number().int().min(1).max(65535) });
const configSources = {
  envFilePaths: ['.env'],
  processEnv: { PORT: process.env.PORT },
  defaults: { PORT: 3000 },
  schema: ConfigSchema,
};
export const validatedConfig = ConfigModule.load(configSources) as z.infer<typeof ConfigSchema>;
const configRegistration = ConfigModule.forRoot({
  envFilePaths: [],
  runtimeOverrides: validatedConfig,
});

@Module({ imports: [configRegistration] })
export class AppModule {}
```

DI만 필요하면 `FluoFactory.createApplicationContext(AppModule)`을 사용하세요. HTTP 어댑터는 `listen()`에만 필요합니다. 환경 변수를 다시 읽지 말고 내보낸 설정으로 포트를 지정합니다.

```ts
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule, validatedConfig } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({ port: validatedConfig.PORT }),
});
await app.listen();
```
