# Source Precedence

[Package](../../README.md) · [Documentation](../README.md) · [한국어](./environment.ko.md)

Configuration is merged in the following order (highest precedence wins):
1. **Runtime Overrides**: Values passed explicitly via `runtimeOverrides`.
2. **Process Environment Snapshot**: Values passed via the `processEnv` option.
3. **Environment File**: Values from the `.env` file (or custom path).
4. **Defaults**: Values provided in the `defaults` option.

`@fluojs/config` does not scan ambient environment variables automatically. Pass an explicit `processEnv` snapshot at the bootstrap boundary when process-backed values should participate in precedence.

An explicit `envFilePaths` list takes precedence: use one entry for one file or an ordered list for layered files. Relative entries resolve from `cwd`. If the list is omitted, the loader uses `<cwd>/.env` only when `cwd` is explicit, `watch: true`, or none of `defaults`, `processEnv`, and `runtimeOverrides` are supplied. `envFilePaths: []` always disables file loading. `envFile` and `envFilePath` are removed and fail with `INVALID_CONFIG` so JavaScript consumers receive the same migration guidance as TypeScript consumers. `parse` lets callers replace dotenv parsing with a custom parser for flat key/value files. Missing env files are treated as empty input during load; watch mode also observes the parent directory so creating the file later can trigger a reload.

## Upgrading: Keeping Env Files Disabled

Review calls that omit `envFilePaths` because the previous README said an explicit `defaults`, `processEnv`, or `runtimeOverrides` source alone was enough to suppress file loading. With an explicit `cwd` or `watch: true`, omitting the list uses `<cwd>/.env` even when you supply one of those in-memory sources. If the call should use only in-memory input, pass `envFilePaths: []` explicitly:

```typescript
ConfigModule.forRoot({
  watch: true,
  defaults: { PORT: '3000' },
  envFilePaths: [],
});

ConfigModule.load({
  cwd: '/path/to/app',
  defaults: { PORT: '3000' },
  envFilePaths: [],
});
```

This opt-out also applies to `ConfigModule.load(...)` and `ConfigReloadManager.create(...)`. If file input is intentional, keep your explicit list or continue using the documented default selection.

## Ordered Multi-File Env Loading

`envFilePaths` accepts one explicit, ordered list of env files. The list is merged from lowest to highest precedence into the single env-file tier, so it still sits above `defaults` and below `processEnv` and `runtimeOverrides`.

```typescript
const config = ConfigModule.load({
  envFilePaths: ['.env', '.env.production', '.env.production.local'],
  processEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
  },
  schema: EnvSchema,
});
```

Contract:

- Later entries win over earlier entries; plain objects still deep-merge and arrays still replace.
- Relative entries resolve against `cwd` (defaulting to `process.cwd()`); absolute entries are used as-is.
- Missing files contribute nothing and never fail the load.
- `envFilePaths: []` explicitly opts out of env-file loading, including the default `<cwd>/.env` fallback.
- `envFilePaths` is the only file-input option. Migrate `envFile: '.env.local'` or `envFilePath: '.env.local'` to `envFilePaths: ['.env.local']`; duplicate resolved paths and blank entries still fail with `INVALID_CONFIG`.
- The schema validates the fully merged result once, not each file individually.
- In watch mode every distinct parent directory is watched once, any listed-file change recomputes the entire list, and deleting a higher-precedence file falls back to the remaining files. Validation failures keep the last valid snapshot.
- Automatic profile discovery stays outside the package: the caller decides the exact list and order.

The package does not derive env-file names from `NODE_ENV`. Build the list at the bootstrap boundary when a deployment needs environment-specific layering.

For standalone reloads, create one manager with the same explicit file list:

```typescript
import { ConfigReloadManager } from '@fluojs/config';

const reloader = ConfigReloadManager.create({
  envFilePaths: ['.env', '.env.local'],
  watch: true,
  schema: EnvSchema,
});
```

`ConfigModule.forRoot({ watch: true })` is the module-registration path for automatic injected-service reloads. That registration exposes one `CONFIG_RELOADER` instance with manual `reload()`, success/error subscriptions, rollback on listener failure, and terminal `close()` behavior; do not register a second reload manager for the same files.

Importing the root `@fluojs/config` package is safe for in-memory consumers that only need `ConfigService`, option types, or `ConfigModule.load(...)` with explicit in-memory inputs. Non-Node runtimes are supported for those portable paths. Env-file, default `.env`, and watch execution remain Node-only and require a host with `process.getBuiltinModule(...)`; unsupported hosts receive the documented `CONFIG_RUNTIME_UNAVAILABLE` error instead of an eager import failure.
