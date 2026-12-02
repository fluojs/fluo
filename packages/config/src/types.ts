import type { StandardSchemaV1 } from '@standard-schema/spec';

/**
 * Plain JSON-like object used as the normalized configuration snapshot shape.
 */
export type ConfigDictionary = Record<string, unknown>;

/**
 * Structural process-environment snapshot accepted by `@fluojs/config`.
 *
 * Declared by this package instead of the ambient `NodeJS.ProcessEnv` namespace so the
 * published declarations resolve for strict consumers without Node ambient types. A
 * `NodeJS.ProcessEnv` value remains assignable because it has the same structure.
 */
export type ConfigProcessEnv = Record<string, string | undefined>;

/**
 * Standard Schema v1-compatible config validator accepted by `@fluojs/config` loaders.
 *
 * @typeParam Input Raw merged config shape consumed by the schema validator.
 * @typeParam Output Normalized config shape produced by the schema validator.
 */
export type ConfigSchema<Input = unknown, Output extends ConfigDictionary = ConfigDictionary> = StandardSchemaV1<Input, Output>;

/**
 * Nested dot-path key helper.
 * Produces "a" | "a.b" | "a.b.c" keys from a Record type.
 */
export type DotPaths<T, Prefix extends string = ''> = T extends Record<string, unknown>
  ? {
      [K in keyof T & string]:
        | `${Prefix}${K}`
        | DotPaths<T[K], `${Prefix}${K}.`>;
    }[keyof T & string]
  : never;

/**
 * Resolves a dot-path key to its leaf value type.
 */
export type DotValue<T, K extends string> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : K extends `${infer Head}.${infer Tail}`
      ? Head extends keyof T
        ? DotValue<T[Head], Tail>
        : never
      : never
  : never;

/**
 * Module-level configuration options for loading and validating application config.
 */
export interface ConfigModuleOptions {
  /**
   * Explicit ordered env-file list merged from lowest to highest precedence.
   *
   * Entries are resolved against `cwd` when relative, missing files contribute nothing,
   * and the merged result stays below `processEnv` and `runtimeOverrides`. Repeating a
   * resolved path or passing a blank entry fails with `INVALID_CONFIG`. An empty list opts
   * out of env-file loading entirely. Omitting the option loads the default `<cwd>/.env`
   * only for a file-capable load (no explicit in-memory source, an explicit `cwd`, or watch mode).
   */
  envFilePaths?: readonly string[];
  processEnv?: ConfigProcessEnv;
  schema?: ConfigSchema;
  defaults?: ConfigDictionary;
  /** Highest-precedence values applied after defaults, env files, and `processEnv`. */
  runtimeOverrides?: ConfigDictionary;
  /** Supply a custom file parser (e.g. for YAML or TOML). Receives raw file content,
   *  returns a flat key-value record. Defaults to dotenv parsing. */
  parse?: (content: string) => Record<string, string>;
  watch?: boolean;
  /** Receives automatic watch and queued reload failures. */
  onReloadError?: ConfigReloadErrorListener;
  /** Whether the module should expose `ConfigService` globally. Defaults to `true`. */
  global?: boolean;
}

/**
 * Extended load options for one-off config loads and reloaders outside `ConfigModule.forRoot(...)`.
 */
export interface ConfigLoadOptions extends ConfigModuleOptions {
  cwd?: string;
}

/**
 * Reason attached to config reload notifications.
 */
export type ConfigReloadReason = 'manual' | 'watch';

/**
 * Listener invoked after a config reload succeeds.
 */
export type ConfigReloadListener = (snapshot: ConfigDictionary, reason: ConfigReloadReason) => void;

/**
 * Listener invoked when an automatic watch or queued reload attempt fails.
 */
export type ConfigReloadErrorListener = (error: unknown, reason: ConfigReloadReason) => void;

/**
 * Disposable subscription handle returned from reloader listener registration.
 */
export interface ConfigReloadSubscription {
  unsubscribe(): void;
}

/**
 * Stateful config reloader contract exposed by `CONFIG_RELOADER` or {@link ConfigReloadManager.create}.
 */
export interface ConfigReloader {
  current(): ConfigDictionary;
  reload(): ConfigDictionary;
  subscribe(listener: ConfigReloadListener): ConfigReloadSubscription;
  subscribeError(listener: ConfigReloadErrorListener): ConfigReloadSubscription;
  close(): void;
}
