<!-- packages: @fluojs/core, @fluojs/http, @fluojs/platform-fastify -->
# Fastify에서 HTTPS 제공하기

[English](./fastify-tls.md)

Fastify 리스너는 Node.js `^24.11.0 || ^26.0.0`을 지원합니다. reverse proxy가 TLS를 종료하면 그 뒤에서 일반 HTTP를 사용합니다. 리스너가 TLS를 종료할 때는 앱을 만들기 전에 Fastify adapter `https` option에 인증서와 개인 키를 전달하세요.

```ts
import { readFileSync } from 'node:fs';
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { AppModule } from './app.module.js';

const adapter = FastifyHttpApplicationAdapter.create({
  https: { cert: readFileSync('/run/tls/cert.pem'), key: readFileSync('/run/tls/key.pem') },
});
const app = await FluoFactory.create(AppModule, { adapter });
await app.listen();
```
