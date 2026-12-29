# HTTP features and TLS

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./http.ko.md)

## Common Patterns

The caller creates an initialized app through `FluoFactory.create(...)`, then owns later activation and shutdown. Configure CORS/global-prefix middleware through Factory options and select the Node framework console logger explicitly when it is required. Middleware order is configured CORS, configured prefix, security headers, then caller middleware.

Factory cleans listen, startup-log, and signal-registration failures while preserving the initiating error. Signal unregistration is attempted once without skipping runtime teardown; its failure is retained for concurrent and later closes. See [Lifecycle & Shutdown Guarantees](../../../../docs/architecture/lifecycle-and-shutdown.md).

### Early Hints

Fastify responses expose the optional `context.response.earlyHints` capability through `reply.raw`. Await one `write(...)` per `103`; multiple informational responses precede the independently configured final response. Early fields never populate Fastify final headers or mark the Fluo facade committed. Late/native failures and client disconnects reject deterministically.

### Byte Ranges and Cache Validation

Fastify preserves the shared `@fluojs/http` single-byte-range and `If-Range` contract. After conditional-request evaluation selects cache validators, a valid `Range: bytes=` request yields the portable `206` identity-byte response; `If-Range` reuses those selected validators, while malformed or multi-range fields retain the full response and an unsatisfiable range yields bodyless `416`. `HEAD` mirrors GET metadata without consuming a stream.

### HTTPS/TLS Startup
When the Fastify process owns TLS directly, pass Node.js `https.ServerOptions` through the `https` option on `FastifyHttpApplicationAdapter.create(...)`. The adapter starts Fastify with an HTTPS listener, and startup logs report the `https://host:port` URL.

```typescript
const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    host: '0.0.0.0',
    port: 3443,
    https: {
      cert: tlsCertificate,
      key: tlsPrivateKey,
    },
  }),
});

await app.listen();
```

Load certificates from your application configuration or secret-management boundary before constructing the adapter; the package does not read certificate files, `process.env`, or `PORT` by itself. If a load balancer, ingress, or API gateway terminates TLS, leave `https` unset and run the Fastify adapter as plain HTTP behind that infrastructure.

`https`, `host`, and `port` belong to the static adapter options. Create the app with `FluoFactory.create(...)`, then call `app.listen()` to activate the listener, startup logging, and the selected host shutdown callback in order.

```typescript
import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: FastifyHttpApplicationAdapter.create({
    host: '127.0.0.1',
    https: {
      cert: tlsCertificate,
      key: tlsPrivateKey,
    },
    port: 3443,
  }),
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(),
});
await app.listen();
```
