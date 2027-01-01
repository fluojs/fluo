<!-- packages: @fluojs/core, @fluojs/http, @fluojs/platform-fastify -->
# Serving HTTPS with Fastify

[한국어](./fastify-tls.ko.md)

The Fastify listener supports Node.js `^24.11.0 || ^26.0.0`. If a reverse proxy terminates TLS, use plain HTTP behind it. When the listener terminates TLS, pass the certificate and private key to the Fastify adapter `https` option before creating the application:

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
