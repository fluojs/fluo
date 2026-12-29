# Customizing Server Options

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./hosting.ko.md)

The adapter exposes the documented Node.js transport options: host/port binding, plain HTTP or HTTPS construction configuration, request body limits, raw-body preservation, listen retry settings, and shutdown drain bounds.

```typescript
const adapter = NodeHttpApplicationAdapter.create({
  port: 3000,
  http: {
    maxHeaderSize: 16_384,
    joinDuplicateHeaders: true,
  },
  maxBodySize: 1_048_576,
  compression: true,
  multipart: { maxTotalSize: 2_097_152 },
});
```

`http` accepts Node's `node:http` `ServerOptions` and passes them to `createServer(options, handler)` before the listener starts. Use it for construction-time settings such as `maxHeaderSize`, `insecureHTTPParser`, `joinDuplicateHeaders`, or `highWaterMark`. For TLS, provide `https` with Node's HTTPS server options instead. `http` and `https` are mutually exclusive; supplying both throws before the adapter creates a server, so no option is silently ignored.

`maxBodySize` accepts a byte count number. It is enforced while the raw Node request body is still streaming, and the same limit becomes the default total multipart payload cap unless you override `multipart.maxTotalSize` in the same adapter options object.

`NodeHttpApplicationAdapter.create()` defaults to port `3000`, ignores `process.env.PORT`, and throws when `port`, `maxBodySize`, `retryDelayMs`, `retryLimit`, or adapter-level `shutdownTimeoutMs` are invalid. The default request body cap is `1 MiB`.

Defaults are `compression: false`, `rawBody: false`, `retryDelayMs: 150`, `retryLimit: 20`, and `shutdownTimeoutMs: 10_000`. Node chooses the bind address when `host` is omitted. Multipart defaults to buffered parsing, and omitted `multipart.maxTotalSize` inherits the effective `maxBodySize` (`1_048_576` bytes when both are omitted). Explicit `0` is preserved. Even with compression enabled, range responses retain identity representation bytes and range metadata without recompression.

## Direct Application Execution
Creation neither binds the port nor registers process signals.

Create through `FluoFactory.create(AppModule, { adapter })` and start through `app.listen()`. The Node logger and shutdown callback below are explicit selections at this host boundary.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { NodeHttpApplicationAdapter, createConsoleApplicationLogger, createNodeShutdownSignalRegistration } from '@fluojs/platform-nodejs';
import { AppModule } from './app.module';

const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    port: 3000,
    shutdownTimeoutMs: 10_000,
  }),
  globalPrefix: 'api',
  logger: createConsoleApplicationLogger(),
  shutdownRegistration: createNodeShutdownSignalRegistration(['SIGINT', 'SIGTERM']),
});
await app.listen();
```

To configure before listening, create through the same Factory, finish configuration, then call `app.listen()`. Omitting the signal callback leaves `app.close()` with the host.

```typescript
import { FluoFactory } from '@fluojs/runtime';
import { createConsoleApplicationLogger, NodeHttpApplicationAdapter } from '@fluojs/platform-nodejs';
const app = await FluoFactory.create(AppModule, {
  adapter: NodeHttpApplicationAdapter.create({
    port: 3000,
  }),
  logger: createConsoleApplicationLogger(),
});
await app.listen();

// When the host requests shutdown:
await app.close();
```

Create the adapter with `NodeHttpApplicationAdapter.create(options)`, create the app with `FluoFactory.create(...)`, then call `app.listen()`. Explicitly select the Node console logger and `createNodeShutdownSignalRegistration()` callback. Signal shutdown timeout or failure is reported through logs and `process.exitCode`; the host owns final process termination. Adapter `shutdownTimeoutMs` is the separate connection-drain bound.
