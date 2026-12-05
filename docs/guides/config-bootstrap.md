# Share one validated configuration snapshot

[한국어](./config-bootstrap.ko.md)

In `app.module.ts`, validate the inputs once and expose the result to both DI and the entry point. Do not pass the original sources to `forRoot`: that would read the files and validate them a second time.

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

For DI alone, use `FluoFactory.createApplicationContext(AppModule)`. Only `listen()` needs an HTTP adapter. Configure its port with the exported snapshot rather than reading the environment again:

```ts
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule, validatedConfig } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({ port: validatedConfig.PORT }),
});
await app.listen();
```
