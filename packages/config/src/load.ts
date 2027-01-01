import { FluoError } from '@fluojs/core';

import { cloneConfigDictionary } from './clone.js';
import { expandEnvVariables } from './env-expansion.js';
import { parseDotenvContent } from './env-parser.js';
import { snapshotConfigLoadOptions } from './options.js';
import type {
  ConfigDictionary,
  ConfigLoadOptions,
  ConfigProcessEnv,
  ConfigReloadErrorListener,
  ConfigReloader,
  ConfigReloadListener,
  ConfigReloadReason,
  ConfigReloadSubscription,
  ConfigSchema,
} from './types.js';

type ConfigFileWatcher = {
  close(): void;
};

type NodeCryptoModule = {
  createHash(algorithm: string): {
    update(data: string | Uint8Array): { digest(encoding: 'hex'): string };
    digest(encoding: 'hex'): string;
  };
};

type NodeFsError = {
  code?: string;
};

type NodeFsModule = {
  existsSync(path: string): boolean;
  readFileSync(path: string): Buffer;
  watch(
    filename: string,
    options: { persistent: boolean },
    listener: (eventType: string, filename: string | Buffer | null) => void,
  ): ConfigFileWatcher;
};

type NodePathModule = {
  basename(path: string): string;
  dirname(path: string): string;
  join(...paths: string[]): string;
  resolve(...paths: string[]): string;
};

type NodeModuleModule = {
  createRequire(url: string | URL): NodeBuiltinRequire;
};

type NodeGetBuiltinModule = {
  (id: 'node:crypto'): NodeCryptoModule;
  (id: 'node:fs'): NodeFsModule;
  (id: 'node:path'): NodePathModule;
  (id: 'node:module'): NodeModuleModule;
};

type NodeBuiltinModuleHost = typeof globalThis & {
  process?: {
    cwd?(): string;
    getBuiltinModule?: NodeGetBuiltinModule;
  };
};

type NodeBuiltinRequire = (
  id: 'node:crypto' | 'node:fs' | 'node:path',
) => NodeCryptoModule | NodeFsModule | NodePathModule;

interface NormalizedLoadOptions {
  /** Ordered env files merged from lowest to highest precedence. */
  envFiles: readonly string[];
  defaults: ConfigDictionary;
  safeProcessEnv: Record<string, string>;
  runtimeOverrides: ConfigDictionary;
  parse?: (content: string) => Record<string, string>;
  schema?: ConfigSchema;
}

type ConfigSchemaIssue = {
  readonly message: string;
  readonly path?: readonly unknown[];
};

type ConfigSchemaPathKeySegment = {
  readonly key: string | number | symbol;
};

type ConfigSchemaFailureResult = {
  readonly issues: readonly ConfigSchemaIssue[];
};

type ConfigSchemaSuccessResult = {
  readonly value: ConfigDictionary;
};

const nodeBuiltinRuntimeRequirement =
  'Supported env-file loading and watch mode in @fluojs/config require Node.js ^24.11.0 || ^26.0.0.';
const watchEventDebounceMs = 100;
let requireNodeBuiltin: NodeBuiltinRequire | undefined;

function resolveRequireNodeBuiltin(): NodeBuiltinRequire {
  if (requireNodeBuiltin) {
    return requireNodeBuiltin;
  }

  const nodeModule = (globalThis as NodeBuiltinModuleHost).process?.getBuiltinModule?.('node:module');

  if (!nodeModule?.createRequire) {
    throw new FluoError('Node.js configuration loading is unavailable in this runtime.', {
      code: 'CONFIG_RUNTIME_UNAVAILABLE',
      cause: new Error(
        `${nodeBuiltinRuntimeRequirement} The host runtime did not expose a synchronous node:module loader. Use in-memory config options or run env-file loading on Node.js.`,
      ),
    });
  }

  requireNodeBuiltin = nodeModule.createRequire(import.meta.url);
  return requireNodeBuiltin;
}

function requireNodeBuiltinFallback<TModule>(id: 'node:crypto' | 'node:fs' | 'node:path'): TModule {
  try {
    return resolveRequireNodeBuiltin()(id) as TModule;
  } catch (error: unknown) {
    if (error instanceof FluoError) {
      throw error;
    }

    throw new FluoError('Node.js configuration loading is unavailable in this runtime.', {
      code: 'CONFIG_RUNTIME_UNAVAILABLE',
      cause: new Error(
        `${nodeBuiltinRuntimeRequirement} The host runtime could not load ${id}. Use in-memory config options or run env-file loading on Node.js.`,
        { cause: error },
      ),
    });
  }
}

function resolveNodeBuiltin<TModule>(id: 'node:crypto' | 'node:fs' | 'node:path'): TModule {
  const getBuiltinModule = (globalThis as NodeBuiltinModuleHost).process?.getBuiltinModule;

  if (!getBuiltinModule) {
    return requireNodeBuiltinFallback<TModule>(id);
  }

  const module = getBuiltinModule(id);

  if (!module) {
    return requireNodeBuiltinFallback<TModule>(id);
  }

  return module as TModule;
}

function nodeCrypto(): NodeCryptoModule {
  return resolveNodeBuiltin<NodeCryptoModule>('node:crypto');
}

function nodeFs(): NodeFsModule {
  return resolveNodeBuiltin<NodeFsModule>('node:fs');
}

function nodePath(): NodePathModule {
  return resolveNodeBuiltin<NodePathModule>('node:path');
}

function resolveCurrentWorkingDirectory(): string {
  const cwd = (globalThis as NodeBuiltinModuleHost).process?.cwd;

  if (!cwd) {
    throw new FluoError('Node.js configuration loading is unavailable in this runtime.', {
      code: 'CONFIG_RUNTIME_UNAVAILABLE',
      cause: new Error(
        `${nodeBuiltinRuntimeRequirement} The host runtime did not expose process.cwd(). Pass envFilePaths: [] to skip env-file loading and use in-memory config.`,
      ),
    });
  }

  return cwd();
}

function isNodeFsError(error: unknown): error is NodeFsError {
  return typeof error === 'object' && error !== null && 'code' in error;
}

function parseEnvContent(
  content: string,
  safeProcessEnv: Record<string, string>,
  customParser?: (content: string) => Record<string, string>,
): Record<string, string> {
  if (customParser) {
    return customParser(content);
  }

  return expandEnvVariables(parseDotenvContent(content), safeProcessEnv);
}

function sanitizeProcessEnv(processEnv: ConfigProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(processEnv).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

function rejectLegacyValidateOption(options: ConfigLoadOptions): void {
  if ('validate' in options) {
    throw new FluoError('Invalid configuration.', {
      code: 'INVALID_CONFIG',
      cause: new Error(
        'The legacy `validate` option was removed. Use `schema` with a synchronous Standard Schema validator instead.',
      ),
    });
  }
}

function rejectLegacyEnvFileOptions(options: ConfigLoadOptions): void {
  if ('envFile' in options || 'envFilePath' in options) {
    throw new FluoError('Invalid configuration.', {
      code: 'INVALID_CONFIG',
      cause: new Error('`envFile` and `envFilePath` were removed. Use the ordered `envFilePaths` list instead.'),
    });
  }
}

function resolveEnvFilePaths(envFilePaths: readonly string[], cwd: string | undefined): readonly string[] {
  if (envFilePaths.length === 0) {
    return [];
  }

  const path = nodePath();
  const baseDirectory = cwd ?? resolveCurrentWorkingDirectory();
  const resolved: string[] = [];
  const seen = new Set<string>();

  for (const entry of envFilePaths) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      throw new FluoError('Invalid configuration.', {
        code: 'INVALID_CONFIG',
        cause: new Error('`envFilePaths` entries must be non-empty file path strings.'),
      });
    }

    const resolvedEntry = path.resolve(baseDirectory, entry);

    if (seen.has(resolvedEntry)) {
      throw new FluoError('Invalid configuration.', {
        code: 'INVALID_CONFIG',
        cause: new Error(`\`envFilePaths\` must not repeat the same resolved file. Duplicate entry: ${resolvedEntry}.`),
      });
    }

    seen.add(resolvedEntry);
    resolved.push(resolvedEntry);
  }

  return resolved;
}

/**
 * Normalizes source options at the shared configuration input boundary.
 *
 * @internal
 * @param options Source selection, parsing, validation, and watch options.
 * @returns Normalized options shared by static loading and reload ownership.
 */
export function normalizeConfigLoadOptions(options: ConfigLoadOptions): NormalizedLoadOptions {
  rejectLegacyValidateOption(options);
  rejectLegacyEnvFileOptions(options);

  const hasExplicitInMemorySource =
    options.defaults !== undefined || options.processEnv !== undefined || options.runtimeOverrides !== undefined;
  const shouldUseDefaultEnvFile =
    options.envFilePaths === undefined &&
    (options.cwd !== undefined || options.watch === true || !hasExplicitInMemorySource);
  const cwd = shouldUseDefaultEnvFile ? (options.cwd ?? resolveCurrentWorkingDirectory()) : options.cwd;
  const envFiles =
    options.envFilePaths === undefined
      ? shouldUseDefaultEnvFile && cwd
        ? [nodePath().join(cwd, '.env')]
        : []
      : resolveEnvFilePaths(options.envFilePaths, options.cwd);
  const defaults = options.defaults ?? {};
  const processEnv = options.processEnv ?? {};
  const safeProcessEnv = sanitizeProcessEnv(processEnv);
  const runtimeOverrides = options.runtimeOverrides ?? {};

  return {
    defaults,
    envFiles,
    parse: options.parse,
    runtimeOverrides,
    safeProcessEnv,
    schema: options.schema,
  };
}

type EnvFileRead = { readonly bytes: Buffer | undefined } | { readonly error: unknown };

function* readEnvFiles(envFiles: readonly string[]): Iterable<EnvFileRead> {
  if (envFiles.length === 0) {
    return;
  }

  const fs = nodeFs();
  for (const envFile of envFiles) {
    let bytes: Buffer | undefined;
    try {
      bytes = fs.readFileSync(envFile);
    } catch (error: unknown) {
      if (!isNodeFsError(error) || error.code !== 'ENOENT') {
        yield { error };
        return;
      }
    }
    yield { bytes };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergeConfigEntries(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  for (const [key, sourceValue] of Object.entries(source)) {
    const targetValue = target[key];

    if (isPlainObject(targetValue) && isPlainObject(sourceValue)) {
      mergeConfigEntries(targetValue, sourceValue);
      continue;
    }

    if (isPlainObject(sourceValue)) {
      target[key] = mergeConfigEntries({}, sourceValue);
      continue;
    }

    target[key] = cloneConfigDictionary(sourceValue);
  }

  return target;
}

function mergeConfigSources(...sources: ConfigDictionary[]): ConfigDictionary {
  let merged: Record<string, unknown> = {};

  for (const source of sources) {
    merged = mergeConfigEntries(merged, source);
  }

  return merged;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function isConfigSchemaIssue(value: unknown): value is ConfigSchemaIssue {
  return typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string';
}

function isConfigSchemaFailureResult(value: unknown): value is ConfigSchemaFailureResult {
  if (typeof value !== 'object' || value === null || !('issues' in value)) {
    return false;
  }

  return Array.isArray(value.issues) && value.issues.every(isConfigSchemaIssue);
}

function isConfigSchemaSuccessResult(value: unknown): value is ConfigSchemaSuccessResult {
  return typeof value === 'object' && value !== null && 'value' in value && isPlainObject(value.value);
}

function isConfigSchemaPathKeySegment(value: unknown): value is ConfigSchemaPathKeySegment {
  if (typeof value !== 'object' || value === null || !('key' in value)) {
    return false;
  }

  return typeof value.key === 'string' || typeof value.key === 'number' || typeof value.key === 'symbol';
}

function formatConfigSchemaPathSegment(segment: unknown): string | undefined {
  if (typeof segment === 'string' || typeof segment === 'number') {
    return String(segment);
  }

  if (isConfigSchemaPathKeySegment(segment)) {
    return String(segment.key);
  }

  return undefined;
}

function formatConfigSchemaIssue(issue: ConfigSchemaIssue): string {
  const path = issue.path
    ?.map(formatConfigSchemaPathSegment)
    .filter((segment): segment is string => segment !== undefined)
    .join('.');

  return path && path.length > 0 ? `${path}: ${issue.message}` : issue.message;
}

function createInvalidConfigError(cause: unknown, issues?: readonly ConfigSchemaIssue[]): FluoError {
  return new FluoError('Invalid configuration.', {
    code: 'INVALID_CONFIG',
    cause,
    meta: issues ? { issues: issues.map(formatConfigSchemaIssue) } : undefined,
  });
}

function isInvalidConfigError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'INVALID_CONFIG';
}

function readConfigSchemaResult(result: unknown): ConfigDictionary {
  if (isConfigSchemaFailureResult(result)) {
    throw createInvalidConfigError(new Error('Standard Schema config validation failed.'), result.issues);
  }

  if (!isConfigSchemaSuccessResult(result)) {
    throw createInvalidConfigError(new Error('Standard Schema config validator returned a malformed result.'));
  }

  return cloneConfigDictionary(result.value);
}

function validateConfig(options: NormalizedLoadOptions, merged: ConfigDictionary): ConfigDictionary {
  if (!options.schema) {
    return merged;
  }

  try {
    const result = options.schema['~standard'].validate(merged);

    if (isPromiseLike(result)) {
      // Reject the async result synchronously while owning any later rejection.
      void Promise.resolve(result).catch(() => undefined);
      throw new Error(
        'Config schemas must validate synchronously. Async Standard Schema validation is not supported by the synchronous config API.',
      );
    }

    return readConfigSchemaResult(result);
  } catch (error: unknown) {
    if (isInvalidConfigError(error)) {
      throw error;
    }

    throw createInvalidConfigError(error);
  }
}

type SnapshotInputs = NormalizedLoadOptions & {
  readonly contents?: Iterable<EnvFileRead>;
  readonly captureBytes?: (Buffer | undefined)[];
};

function buildMergedConfig(options: SnapshotInputs): ConfigDictionary {
  const layers: ConfigDictionary[] = [];
  for (const input of options.contents ?? readEnvFiles(options.envFiles)) {
    if ('error' in input) {
      throw input.error;
    }
    options.captureBytes?.push(input.bytes);
    if (input.bytes !== undefined) {
      layers.push(parseEnvContent(input.bytes.toString('utf8'), options.safeProcessEnv, options.parse));
    }
  }
  return mergeConfigSources(options.defaults, ...layers, options.safeProcessEnv, options.runtimeOverrides);
}

/**
 * Merges and validates a detached configuration snapshot.
 *
 * @internal
 * @param options Normalized sources, optionally reusing or capturing the reads for a watch baseline.
 * @returns The validated configuration dictionary.
 */
export function resolveConfigSnapshot(options: SnapshotInputs): ConfigDictionary {
  return validateConfig(options, buildMergedConfig(options));
}

function createSubscription<T>(listeners: Set<T>, listener: T): ConfigReloadSubscription {
  listeners.add(listener);

  return {
    unsubscribe(): void {
      listeners.delete(listener);
    },
  };
}

type ReloadCommit = {
  readonly snapshot: ConfigDictionary;
  readonly hash: string | undefined;
};

type ReloaderState = {
  readonly normalized: NormalizedLoadOptions;
  readonly watch: boolean;
  readonly listeners: Set<ConfigReloadListener>;
  readonly errorListeners: Set<ConfigReloadErrorListener>;
  closed: boolean;
  committed: ReloadCommit;
  preview: ConfigDictionary | undefined;
  pendingReloadReason: ConfigReloadReason | undefined;
  pendingWatchRefresh: (() => void) | undefined;
  reloading: boolean;
  startingOrWatching: boolean;
  watchReloadTimer: ReturnType<typeof setTimeout> | undefined;
  watchers: ConfigFileWatcher[];
};

function hashEnvFileListContent(contents: readonly (Buffer | undefined)[]): string | undefined {
  if (!contents.some((bytes) => bytes !== undefined)) {
    return undefined;
  }

  const crypto = nodeCrypto();
  const digest = crypto.createHash('sha256');
  for (const bytes of contents) {
    // Paths are fixed in this reloader; include each slot, even when its file is missing.
    digest.update(bytes === undefined ? '-' : crypto.createHash('sha256').update(bytes).digest('hex'));
  }

  return digest.digest('hex');
}

/**
 * Reads and validates a snapshot with its comparison baseline when watching.
 *
 * @internal
 * @param normalized The normalized sources to load.
 * @param watch Whether to hash the same ordered bytes used to build the snapshot.
 * @returns A candidate snapshot and its comparison baseline.
 */
export function readReloadCommit(normalized: NormalizedLoadOptions, watch: boolean): ReloadCommit {
  const captureBytes: (Buffer | undefined)[] | undefined = watch ? [] : undefined;
  const snapshot = resolveConfigSnapshot({ ...normalized, captureBytes });
  return { snapshot, hash: captureBytes === undefined ? undefined : hashEnvFileListContent(captureBytes) };
}

function readWatchReloadCommit(state: ReloaderState): ReloadCommit | undefined {
  // Compare bytes before invoking the parser on duplicate watch events. Retain any read failure
  // in its original slot so parsing an earlier file can still fail first.
  const contents = [...readEnvFiles(state.normalized.envFiles)];
  const comparison = contents.every((input) => 'bytes' in input)
    ? { hash: hashEnvFileListContent(contents.map(({ bytes }) => bytes)) }
    : undefined;
  if (comparison && comparison.hash === state.committed.hash) {
    return undefined;
  }
  return {
    snapshot: resolveConfigSnapshot({ ...state.normalized, contents }),
    hash: comparison?.hash,
  };
}

function applyReloadNow(state: ReloaderState, reason: ConfigReloadReason): void {
  const commit = reason === 'watch' ? readWatchReloadCommit(state) : readReloadCommit(state.normalized, state.watch);
  if (commit === undefined || state.closed) {
    return;
  }

  state.preview = commit.snapshot;
  for (const listener of state.listeners) {
    listener(cloneConfigDictionary(commit.snapshot), reason);
  }
  if (!state.closed) {
    state.committed = commit;
  }
}

function currentSnapshot(state: ReloaderState): ConfigDictionary {
  return cloneConfigDictionary(state.preview ?? state.committed.snapshot);
}

type ReloadOperation = ConfigReloadReason | (() => void);

function applyReload(state: ReloaderState, operation: ReloadOperation): void {
  if (state.reloading) {
    if (typeof operation === 'function') {
      // Acquire watchers synchronously; only the refresh must wait for the active commit.
      operation();
    } else {
      state.pendingReloadReason = operation;
    }
    return;
  }

  state.reloading = true;
  let active: ReloadOperation | undefined = operation;
  let queued = false;
  let failure: { error: unknown; reason: ConfigReloadReason } | undefined;

  try {
    while (active !== undefined && !state.closed) {
      try {
        if (typeof active === 'function') {
          active();
        } else {
          applyReloadNow(state, active);
        }
      } catch (error: unknown) {
        if (!queued && active !== 'watch') {
          throw error;
        }
        failure = { error, reason: typeof active === 'function' ? 'watch' : active };
        break;
      } finally {
        state.preview = undefined;
      }
      // Compare against the successful reload's commit before draining queued reloads.
      if (state.pendingWatchRefresh) {
        active = state.pendingWatchRefresh;
        state.pendingWatchRefresh = undefined;
      } else {
        active = state.pendingReloadReason;
        state.pendingReloadReason = undefined;
      }
      queued = true;
    }
  } finally {
    state.pendingReloadReason = undefined;
    state.pendingWatchRefresh = undefined;
    state.reloading = false;
  }

  if (failure) {
    const { error, reason } = failure;
    const report = (): void => {
      for (const listener of state.errorListeners) {
        listener(error, reason);
      }
    };
    if (operation === 'watch') {
      report();
    } else {
      // Neither the queued error nor a reporting callback can throw from the successful caller.
      queueMicrotask(report);
    }
  }
}

function startReloaderWatcher(state: ReloaderState): ConfigFileWatcher[] {
  if (state.normalized.envFiles.length === 0) {
    return [];
  }

  const path = nodePath();
  const fs = nodeFs();
  const watchedNamesByDirectory = new Map<string, Set<string>>();

  for (const envFile of state.normalized.envFiles) {
    const directory = path.dirname(envFile);
    const watchedNames = watchedNamesByDirectory.get(directory);

    if (watchedNames) {
      watchedNames.add(path.basename(envFile));
      continue;
    }

    watchedNamesByDirectory.set(directory, new Set([path.basename(envFile)]));
  }

  const scheduleWatchReload = (): void => {
    if (state.closed) {
      return;
    }

    clearWatchReloadTimer(state);
    state.watchReloadTimer = setTimeout(() => {
      state.watchReloadTimer = undefined;
      applyReload(state, 'watch');
    }, watchEventDebounceMs);
  };

  const watchers: ConfigFileWatcher[] = [];

  try {
    for (const [directory, watchedNames] of watchedNamesByDirectory) {
      if (state.closed) {
        break;
      }
      if (!fs.existsSync(directory)) {
        continue;
      }

      watchers.push(
        fs.watch(directory, { persistent: false }, (_eventType, filename) => {
          if (filename !== null && !watchedNames.has(filename.toString())) {
            return;
          }

          scheduleWatchReload();
        }),
      );
    }
  } catch (error: unknown) {
    clearWatchReloadTimer(state);
    // Keep acquisition failure primary, regardless of cleanup failures.
    closeWatchers(watchers);
    throw error;
  }

  return watchers;
}

function closeWatchers(watchers: readonly ConfigFileWatcher[]): unknown[] {
  const failures: unknown[] = [];
  for (const watcher of watchers) {
    try {
      watcher.close();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  return failures;
}

function clearWatchReloadTimer(state: ReloaderState): void {
  if (state.watchReloadTimer !== undefined) {
    clearTimeout(state.watchReloadTimer);
    state.watchReloadTimer = undefined;
  }
}

function releaseWatchers(watchers: readonly ConfigFileWatcher[]): void {
  const failures = closeWatchers(watchers);
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Failed to close config file watchers.');
  }
}

function activateWatch(state: ReloaderState, publishSnapshot?: (snapshot: ConfigDictionary) => void): void {
  if (!state.watch || state.closed || state.startingOrWatching) {
    return;
  }

  const reentrant = state.reloading;
  state.startingOrWatching = true;
  applyReload(state, () => {
    try {
      const commit = !reentrant && publishSnapshot && readReloadCommit(state.normalized, true);
      if (state.closed) {
        return;
      }
      const watchers = startReloaderWatcher(state);
      if (state.closed) {
        releaseWatchers(watchers);
        return;
      }
      state.watchers = watchers;
      if (!publishSnapshot) {
        return;
      }
      if (commit) {
        publishSnapshot(commit.snapshot);
        state.committed = commit;
      } else if (reentrant) {
        // Open the watchers now, but do not publish over the active reload's preview.
        state.pendingWatchRefresh = () => {
          try {
            const latest = readWatchReloadCommit(state);
            if (latest && !state.closed) {
              publishSnapshot(latest.snapshot);
              state.committed = latest;
            }
          } catch (error: unknown) {
            clearWatchReloadTimer(state);
            // Preserve the bootstrap failure even if releasing its watchers also fails.
            closeWatchers(state.watchers.splice(0));
            state.startingOrWatching = false;
            throw error;
          }
        };
      }
    } catch (error: unknown) {
      state.startingOrWatching = false;
      throw error;
    }
  });
}

type ReloadCore = ConfigReloader & {
  activateWatch(publishSnapshot?: (snapshot: ConfigDictionary) => void): void;
};

/**
 * Builds the state shared by standalone and injected config reload managers.
 *
 * @internal
 */
export class ConfigReloadCore {
  static create(options: ConfigLoadOptions, initialCommit?: ReloadCommit): ReloadCore {
    const loadOptions = snapshotConfigLoadOptions(options);
    const normalized = normalizeConfigLoadOptions(loadOptions);
    const watch = loadOptions.watch === true;
    const state: ReloaderState = {
      normalized,
      watch,
      listeners: new Set(),
      errorListeners: new Set(),
      closed: false,
      committed: initialCommit ?? readReloadCommit(normalized, watch),
      preview: undefined,
      pendingReloadReason: undefined,
      pendingWatchRefresh: undefined,
      reloading: false,
      startingOrWatching: false,
      watchReloadTimer: undefined,
      watchers: [],
    };

    return {
      activateWatch(publishSnapshot): void {
        activateWatch(state, publishSnapshot);
      },
      close(): void {
        state.closed = true;
        state.preview = undefined;
        state.pendingReloadReason = undefined;
        state.pendingWatchRefresh = undefined;
        clearWatchReloadTimer(state);
        state.listeners.clear();
        state.errorListeners.clear();
        releaseWatchers(state.watchers.splice(0));
      },
      current(): ConfigDictionary {
        return currentSnapshot(state);
      },
      reload(): ConfigDictionary {
        applyReload(state, 'manual');
        return currentSnapshot(state);
      },
      subscribe(listener: ConfigReloadListener): ConfigReloadSubscription {
        return createSubscription(state.listeners, listener);
      },
      subscribeError(listener: ConfigReloadErrorListener): ConfigReloadSubscription {
        return createSubscription(state.errorListeners, listener);
      },
    };
  }
}
