# Env-Aware Lazy Host

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./environment.ko.md)

Use the `{ fromEnv }` overload of the same `CloudflareWorkerApplicationHost.create`
method when the first Worker `env` must select the root module or bootstrap
options. The factory runs before module registration until it returns a
configuration, which every generation of that host reuses.

```typescript
import { CloudflareWorkerApplicationHost } from '@fluojs/platform-cloudflare-workers';
import { createAppModule } from './app.module';

interface WorkerEnv {
  API_PREFIX: string;
  DB: D1Database;
}

const worker = CloudflareWorkerApplicationHost.create<WorkerEnv>({
  fromEnv: (env) => ({
    rootModule: createAppModule({ database: env.DB }),
    options: {
      globalPrefix: env.API_PREFIX,
    },
  }),
});

export default {
  fetch: worker.fetch,
};
```

`worker.ready(env)` requires an explicit `env` for the same reason. The first
environment for which the factory returns determines the bootstrap configuration.
Later request environments still attach to `request.cloudflare.env`, but do not
reconfigure it. A successful `worker.close()` releases only the current
application generation: the next `ready(env)` or `fetch(...)` creates a fresh
application from the retained module and options without
calling the factory again. Use `CloudflareWorkerApplicationHost.create(AppModule,
options)` when bootstrap configuration is already available before the first
Worker request.

For the fixed-module host's request-bound `env` path, fetch-time bindings cannot
supply `ConfigModule.forRoot(...)` or singleton bootstrap providers. Read,
validate, and narrow request-varying bindings, then pass application-shaped
values to provider methods. Choose the `{ fromEnv }` overload only when the first
environment must configure the application before module registration.

If the factory itself throws, no configuration is cached and a later call can
retry with another environment. Once the factory returns, the host retains
that configuration even if application creation or `app.listen()` fails.
Separate host instances do not share configuration or generations.
