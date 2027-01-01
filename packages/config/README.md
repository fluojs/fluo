# @fluojs/config

<p><strong><kbd>English</kbd></strong> <a href="./README.ko.md"><kbd>한국어</kbd></a></p>

Configuration loading, merging, validation, and typed runtime access for fluo applications.

Preparing for the coordinated Node 24 release? Follow the [consumer migration guide](../../docs/getting-started/migrate-node24.md) before upgrading packages.

<a id="when-to-use"></a>

## Overview

Use this package when you need to:
- Load configuration from `.env` files plus an explicit `processEnv` snapshot.
- Merge multiple configuration sources with strict precedence rules.
- Validate your application configuration at startup.
- Access configuration values through a typed `ConfigService`.

## Installation

If the host lacks `process.cwd()`, default `.env` loading fails with `CONFIG_RUNTIME_UNAVAILABLE`. Pass `envFilePaths: []` and in-memory values to skip file loading.

```bash
npm install @fluojs/config
```

The package intentionally declares no package-wide `engines.node`. `ConfigService`, merge/validation/clone behavior, and `ConfigModule.load({ defaults, processEnv, runtimeOverrides })` are portable and never resolve `process.cwd()`, a default `.env` path, or Node filesystem/path/crypto builtins. Env-file loading, default `.env` loading, and watch mode are Node-only features: they lazily resolve builtins through `process.getBuiltinModule(...)` (supported on Node.js `^24.11.0 || ^26.0.0`) and throw `CONFIG_RUNTIME_UNAVAILABLE` with guidance to use in-memory options or run that feature on Node.js when the host cannot provide the boundary. This guard checks feature capabilities; it does not compare Node versions or reject portable root imports.

## Quick Start

This configuration/module fragment belongs in an existing app. Install `zod` separately and provide a valid URL in `.env` or `process.env.DATABASE_URL`. Register the validated snapshot with `envFilePaths: []` to disable file reloading.

Use `ConfigModule.load(...)` to create the one validated snapshot at the application boundary, then register that snapshot for injection.

```typescript
import { Module } from '@fluojs/core';
import { ConfigModule } from '@fluojs/config';
import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().default(3000),
});

const config = ConfigModule.load({
  envFilePaths: ['.env'],
  processEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
  },
  defaults: { PORT: '3000' },
  schema: EnvSchema,
});

@Module({
  imports: [ConfigModule.forRoot({
    envFilePaths: [],
    runtimeOverrides: config,
  })],
})
class AppModule {}
```

`envFilePaths` is the only file input: use a one-entry list for one file or an ordered list for layered files. Use `parse` when you need a custom flat-file parser instead of the default dotenv parser.

Once registered, you can inject `ConfigService` to access your values:

```typescript
import { Inject } from '@fluojs/core';
import { ConfigService } from '@fluojs/config';

@Inject(ConfigService)
class MyService {
  constructor(private readonly config: ConfigService) {
    const port = this.config.get('PORT');
    const dbUrl = this.config.getOrThrow('DATABASE_URL');
  }
}
```

## Core APIs

`ConfigModule.forRoot` · `ConfigService` · [API reference](./docs/reference/api.md)

## Defaults and Limitations

Registration is synchronous and global by default. Load remote values first; use `global: false` for local scope.

## Compatible service copies

`ConfigService` and `ConfigReloadManager` support ordinary class injection from compatible same-realm `@fluojs/config` copies. `CONFIG_RELOADER` remains a name-isolated symbol contract.

<a id="table-of-contents"></a>

## Documentation

[All topics](./docs/README.md)

- <a id="key-capabilities"></a><a id="nestjs-registration-migration"></a>[NestJS Registration Migration](./docs/guides/nestjs-migration.md)
- <a id="source-precedence"></a><a id="upgrading-keeping-env-files-disabled"></a><a id="ordered-multi-file-env-loading"></a>[Source Precedence](./docs/guides/environment.md)
- <a id="deep-merging"></a><a id="validation"></a>[Deep Merging](./docs/guides/merging.md)
- <a id="public-api"></a>[Public API](./docs/reference/api.md)
- <a id="runtime-access-and-reload-cost-model"></a>[Runtime Access and Reload Cost Model](./docs/concepts/reload.md)
- [Reload and watch details](./docs/reload-and-watch.md)

[NestJS → fluo Migration Map](../../docs/getting-started/migrate-from-nestjs.md)

## Related Packages

- **`@fluojs/runtime`**: Does not provide configuration loading transitively. Applications that use `ConfigModule.forRoot(...)` or inject `ConfigService` must declare `@fluojs/config` as a direct dependency.
- **Standard Schema validators**: Zod, Valibot, ArkType, and other compatible schema libraries can be passed through the `schema` option.

<a id="example-sources"></a>

## Examples

- `packages/config/src/load.ts`
- `packages/config/src/options.ts`
- `packages/config/src/module.ts`
- `packages/config/src/service.ts`
- `packages/config/src/load.test.ts`
- [Config and Environments](../../docs/architecture/config-and-environments.md)
- [Dev Reload Architecture](../../docs/architecture/dev-reload-architecture.md)
