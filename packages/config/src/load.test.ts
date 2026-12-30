import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync as makeTempDirectory,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { getModuleMetadata } from '@fluojs/core/internal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigModule, ConfigReloadManager } from './module.js';
import { ConfigService, replaceConfigServiceSnapshot } from './service.js';
import type {
  ConfigDictionary,
  ConfigLoadOptions,
  ConfigModuleOptions,
  ConfigReloader,
  ConfigSchema,
} from './types.js';

const loadConfig = ConfigModule.load;
const tempDirectories: string[] = [];
const reloaders = new Set<ConfigReloader>();

function mkdtempSync(prefix: string): string {
  const directory = makeTempDirectory(prefix);
  tempDirectories.push(directory);
  return directory;
}

function createConfigReloader(options: ConfigLoadOptions): ConfigReloadManager {
  const reloader = ConfigReloadManager.create(options);
  reloaders.add(reloader);
  return reloader;
}

const watchCallbacks = vi.hoisted(() => new Set<() => void>());

type ProcessWithGetBuiltinModule = typeof process & {
  getBuiltinModule?: typeof process.getBuiltinModule;
};

const processWithGetBuiltinModule = process as ProcessWithGetBuiltinModule;
const originalGetBuiltinModule = processWithGetBuiltinModule.getBuiltinModule?.bind(process);

function spyOnGetBuiltinModule(implementation: typeof process.getBuiltinModule): void {
  if (!processWithGetBuiltinModule.getBuiltinModule) {
    Object.defineProperty(processWithGetBuiltinModule, 'getBuiltinModule', {
      configurable: true,
      value: implementation,
      writable: true,
    });
  }

  vi.spyOn(
    processWithGetBuiltinModule as typeof process & { getBuiltinModule: typeof process.getBuiltinModule },
    'getBuiltinModule',
  ).mockImplementation(implementation);
}

function installNodeBuiltinMock(): void {
  spyOnGetBuiltinModule(((id: string) => {
    if (id === 'node:crypto') {
      return { createHash };
    }

    if (id === 'node:fs') {
      return {
        existsSync,
        readFileSync,
        watch,
      };
    }

    if (id === 'node:path') {
      return {
        basename,
        dirname,
        join,
        resolve,
      };
    }

    return originalGetBuiltinModule?.(id as Parameters<typeof process.getBuiltinModule>[0]);
  }) as typeof process.getBuiltinModule);
}

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();

  return {
    ...actual,
    watch: vi.fn((_filename, _options, listener) => {
      const callback = () => listener('change', null);
      watchCallbacks.add(callback);

      return {
        close: vi.fn(() => {
          watchCallbacks.delete(callback);
        }),
      };
    }),
  };
});

function emitWatchChange(): void {
  for (const callback of [...watchCallbacks]) {
    callback();
  }
}

function isConfigDictionary(value: unknown): value is ConfigDictionary {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createPortSchema(): ConfigSchema {
  return {
    '~standard': {
      validate: (value: unknown) => {
        if (!isConfigDictionary(value)) {
          return { issues: [{ message: 'config must be an object' }] };
        }

        const port = value.PORT;

        if (typeof port !== 'string' || !/^\d+$/.test(port)) {
          return { issues: [{ message: 'PORT must be numeric', path: ['PORT'] }] };
        }

        return { value: { ...value, PORT: Number(port) } };
      },
      vendor: 'test',
      version: 1,
    },
  };
}

function expectInvalidConfigFailure(action: () => void): unknown {
  try {
    action();
  } catch (error: unknown) {
    expect(error).toMatchObject({
      code: 'INVALID_CONFIG',
      message: 'Invalid configuration.',
    });
    return error;
  }

  throw new Error('Expected action to fail with INVALID_CONFIG.');
}

function getErrorCause(error: unknown): unknown {
  if (typeof error === 'object' && error !== null && 'cause' in error) {
    return error.cause;
  }

  return undefined;
}

type WatchManagerInstance = ConfigReloader & {
  onApplicationBootstrap(): void;
  onModuleDestroy(): void;
};

type WatchManagerConstructor = new (config: ConfigService, options: ConfigModuleOptions) => WatchManagerInstance;

function createConfigModuleWatchHarness(moduleRef: new () => ConfigModule): {
  manager: WatchManagerInstance;
  service: ConfigService;
} {
  const providers = getModuleMetadata(moduleRef)?.providers as
    | Array<WatchManagerConstructor | { provide?: unknown; useFactory?: () => unknown; useValue?: ConfigModuleOptions }>
    | undefined;
  const configProvider = providers?.find(
    (provider): provider is { provide: typeof ConfigService; useFactory: () => ConfigService } =>
      typeof provider === 'object' && provider.provide === ConfigService && typeof provider.useFactory === 'function',
  );
  const optionsProvider = providers?.find(
    (provider): provider is { useValue: ConfigModuleOptions } =>
      typeof provider === 'object' && provider.useValue !== undefined,
  );
  const managerClass = providers?.find(
    (provider): provider is WatchManagerConstructor => typeof provider === 'function',
  );

  if (!configProvider || !optionsProvider || !managerClass) {
    throw new Error('Expected ConfigModule watch providers to be registered.');
  }

  const service = configProvider.useFactory();
  const manager = new managerClass(service, optionsProvider.useValue);
  reloaders.add(manager);

  return { manager, service };
}

beforeEach(() => {
  watchCallbacks.clear();
  vi.useFakeTimers();
  installNodeBuiltinMock();
});

afterEach(() => {
  try {
    for (const reloader of reloaders) {
      reloader.close();
    }
  } finally {
    reloaders.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const directory of tempDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

async function expectWatchReload(
  reloader: ConfigReloader,
  trigger: () => void,
  predicate: (snapshot: ConfigDictionary, reason: string) => boolean,
): Promise<void> {
  const signal = new Promise<void>((resolve) => {
    const subscription = reloader.subscribe((snapshot, reason) => {
      if (predicate(snapshot, reason)) {
        subscription.unsubscribe();
        resolve();
      }
    });
  });
  trigger();
  await vi.runAllTimersAsync();
  await signal;
}

async function expectWatchError(
  reloader: ConfigReloader,
  trigger: () => void,
  predicate: (reason: string) => boolean,
): Promise<void> {
  const signal = new Promise<void>((resolve) => {
    const subscription = reloader.subscribeError((_error, reason) => {
      if (predicate(reason)) {
        subscription.unsubscribe();
        resolve();
      }
    });
  });
  trigger();
  await vi.runAllTimersAsync();
  await signal;
}

describe('loadConfig', () => {
  it('merges defaults, env file, process env, and runtime overrides in order', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\nNAME=from-file\n');

    const loaded = loadConfig({
      cwd,
      defaults: { NAME: 'from-default', PORT: '3000' },
      envFilePaths: [envPath],
      processEnv: { NAME: 'from-process' },
      runtimeOverrides: { NAME: 'from-runtime' },
    });

    expect(loaded).toMatchObject({
      NAME: 'from-runtime',
      PORT: '4000',
    });
  });

  it('does not read live process.env unless it is passed explicitly', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-live-process-env-'));
    const previousValue = process.env.FLUO_CONFIG_TEST_ONLY;
    process.env.FLUO_CONFIG_TEST_ONLY = 'from-live-process-env';

    try {
      const implicit = loadConfig({ cwd });
      const explicit = loadConfig({ cwd, processEnv: process.env });

      expect(implicit['FLUO_CONFIG_TEST_ONLY']).toBeUndefined();
      expect(explicit['FLUO_CONFIG_TEST_ONLY']).toBe('from-live-process-env');
    } finally {
      if (previousValue === undefined) {
        delete process.env.FLUO_CONFIG_TEST_ONLY;
      } else {
        process.env.FLUO_CONFIG_TEST_ONLY = previousValue;
      }
    }
  });

  it('loads the default .env file for empty load options', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-default-env-'));

    writeFileSync(join(cwd, '.env'), 'DEFAULT_ENV_FILE=loaded\n');
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);

    expect(loadConfig({})).toMatchObject({ DEFAULT_ENV_FILE: 'loaded' });
  });

  it('loads the default .env file for ConfigModule.forRoot() with no options', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-default-env-'));

    writeFileSync(join(cwd, '.env'), 'MODULE_DEFAULT_ENV=loaded\n');
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);

    const providers = getModuleMetadata(ConfigModule.forRoot())?.providers as
      | Array<{ provide?: unknown; useFactory?: () => unknown }>
      | undefined;
    const configProvider = providers?.find(
      (provider): provider is { provide: typeof ConfigService; useFactory: () => ConfigService } =>
        typeof provider === 'object' && provider.provide === ConfigService && typeof provider.useFactory === 'function',
    );

    expect(configProvider?.useFactory().get('MODULE_DEFAULT_ENV')).toBe('loaded');
  });

  it('loads a single explicitly ordered env file', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-envpath-'));
    const envPath = join(cwd, '.env.custom');

    writeFileSync(envPath, 'API_KEY=test-key-123\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    expect(loaded['API_KEY']).toBe('test-key-123');
  });

  it('uses the later entry in an ordered env file list', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-envpath-pref-'));
    const envFilePrimary = join(cwd, '.env.primary');
    const envFileAlias = join(cwd, '.env.alias');

    writeFileSync(envFilePrimary, 'KEY=from-primary\n');
    writeFileSync(envFileAlias, 'KEY=from-alias\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: [envFilePrimary, envFileAlias],
      processEnv: {},
    });

    expect(loaded['KEY']).toBe('from-alias');
  });

  it('does not let undefined process env values overwrite file/default values', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-undefined-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const loaded = loadConfig({
      cwd,
      defaults: { PORT: '3000' },
      envFilePaths: [envPath],
      processEnv: { PORT: undefined },
    });

    expect(loaded).toMatchObject({ PORT: '4000' });
  });

  it('deep merges nested objects instead of replacing subtrees', () => {
    const loaded = loadConfig({
      defaults: {
        db: {
          host: 'localhost',
          port: 5432,
          credentials: {
            user: 'app',
            password: 'default-secret',
          },
        },
      },
      processEnv: {},
      runtimeOverrides: {
        db: {
          host: 'db.internal',
          credentials: {
            password: 'runtime-secret',
          },
        },
      },
    });

    expect(loaded).toEqual({
      db: {
        host: 'db.internal',
        port: 5432,
        credentials: {
          user: 'app',
          password: 'runtime-secret',
        },
      },
    });
  });

  it('replaces arrays from higher-precedence sources instead of merging them', () => {
    const loaded = loadConfig({
      defaults: {
        featureFlags: ['default-alpha', 'default-beta'],
        nested: {
          endpoints: ['https://default.example.test'],
        },
      },
      processEnv: {},
      runtimeOverrides: {
        featureFlags: ['runtime-only'],
        nested: {
          endpoints: ['https://runtime.example.test'],
        },
      },
    });

    expect(loaded).toEqual({
      featureFlags: ['runtime-only'],
      nested: {
        endpoints: ['https://runtime.example.test'],
      },
    });
  });

  it('uses a Standard Schema value as the final config snapshot', () => {
    const loaded = loadConfig({
      defaults: { PORT: '3000' },
      schema: createPortSchema(),
    });

    expect(loaded.PORT).toBe(3000);
  });

  it('detaches Standard Schema values before storing reloader snapshots', () => {
    const schemaValue = { nested: { value: 'validated' } };
    const schema: ConfigSchema = {
      '~standard': {
        validate: () => ({ value: schemaValue }),
        vendor: 'test',
        version: 1,
      },
    };

    const reloader = createConfigReloader({ schema });
    schemaValue.nested.value = 'mutated-after-validation';

    try {
      expect(reloader.current()).toEqual({ nested: { value: 'validated' } });
    } finally {
      reloader.close();
    }
  });

  it('fails with INVALID_CONFIG when Standard Schema reports issues', () => {
    const error = expectInvalidConfigFailure(() =>
      loadConfig({
        defaults: { PORT: 'not-a-number' },
        schema: createPortSchema(),
      }),
    );

    expect(error).toMatchObject({ meta: { issues: ['PORT: PORT must be numeric'] } });
  });

  it('preserves Standard Schema object path key segments in INVALID_CONFIG issues', () => {
    const schema: ConfigSchema = {
      '~standard': {
        validate: () => ({
          issues: [
            {
              message: 'DATABASE_URL must be a URL',
              path: [{ key: 'database' }, { key: 'url' }],
            },
          ],
        }),
        vendor: 'test',
        version: 1,
      },
    };

    const error = expectInvalidConfigFailure(() =>
      loadConfig({
        schema,
      }),
    );

    expect(error).toMatchObject({ meta: { issues: ['database.url: DATABASE_URL must be a URL'] } });
  });

  it('rejects malformed Standard Schema config results', () => {
    const malformedSchema = createPortSchema();
    Object.defineProperty(malformedSchema['~standard'], 'validate', {
      value: () => ({ issues: 'bad-result' }),
    });

    const error = expectInvalidConfigFailure(() =>
      loadConfig({
        schema: malformedSchema,
      }),
    );

    expect(getErrorCause(error)).toMatchObject({
      message: 'Standard Schema config validator returned a malformed result.',
    });
  });

  it('rejects async Standard Schema config results', () => {
    const asyncSchema: ConfigSchema = {
      '~standard': {
        validate: async () => ({ value: { PORT: 3000 } }),
        vendor: 'test',
        version: 1,
      },
    };

    const error = expectInvalidConfigFailure(() =>
      loadConfig({
        schema: asyncSchema,
      }),
    );

    expect(getErrorCause(error)).toMatchObject({
      message:
        'Config schemas must validate synchronously. Async Standard Schema validation is not supported by the synchronous config API.',
    });
  });

  it('rejects legacy function-based validate options instead of silently ignoring them', () => {
    const legacyOptions: ConfigLoadOptions & { validate: (raw: ConfigDictionary) => ConfigDictionary } = {
      validate: (raw) => raw,
    };

    const error = expectInvalidConfigFailure(() => loadConfig(legacyOptions));

    expect(getErrorCause(error)).toMatchObject({
      message:
        'The legacy `validate` option was removed. Use `schema` with a synchronous Standard Schema validator instead.',
    });
  });

  it('parses multiline values from env files using dotenv', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-multiline-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(
      envPath,
      'PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\\nMIIEowIBAAKCAQ\\n-----END RSA PRIVATE KEY-----"\n',
    );

    const loaded = loadConfig({ cwd, envFilePaths: [envPath], processEnv: {} });

    expect(loaded['PRIVATE_KEY']).toContain('BEGIN RSA PRIVATE KEY');
    expect(loaded['PRIVATE_KEY']).toContain('\n');
  });

  it('preserves dotenv-compatible env file parsing semantics without eager dotenv imports', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-dotenv-parse-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(
      envPath,
      [
        '# comments and empty lines are ignored',
        'SIMPLE=value',
        'WITH_SPACES=  trimmed value  ',
        'EMPTY=',
        'INLINE_COMMENT=value # removed',
        'HASH_IN_DOUBLE="value#kept" # removed',
        "HASH_IN_SINGLE='value#kept' # removed",
        'BACKTICK=`allows "double" and \'single\' quotes` # removed',
        'export EXPORTED_VAR=from-export',
        'COLON_ASSIGNMENT: from-colon',
        'my.dotted-key=from-dotted-key',
        'ACTUAL_NEWLINE="first line',
        'second line"',
      ].join('\n'),
    );

    const loaded = loadConfig({ cwd, envFilePaths: [envPath], processEnv: {} });

    expect(loaded).toMatchObject({
      ACTUAL_NEWLINE: 'first line\nsecond line',
      BACKTICK: 'allows "double" and \'single\' quotes',
      COLON_ASSIGNMENT: 'from-colon',
      EMPTY: '',
      EXPORTED_VAR: 'from-export',
      HASH_IN_DOUBLE: 'value#kept',
      HASH_IN_SINGLE: 'value#kept',
      INLINE_COMMENT: 'value',
      SIMPLE: 'value',
      WITH_SPACES: 'trimmed value',
      'my.dotted-key': 'from-dotted-key',
    });
  });

  it('strips unquoted inline comments that are not preceded by whitespace', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-adjacent-comment-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(
      envPath,
      [
        'ADJACENT=value#comment',
        'ADJACENT_EMPTY=#comment',
        'ADJACENT_MULTIPLE=value#first#second',
        'SPACED=value #comment',
        'QUOTED_DOUBLE="value#kept"#comment',
        "QUOTED_SINGLE='value#kept'#comment",
        'QUOTED_BACKTICK=`value#kept`#comment',
        'ESCAPED_IN_DOUBLE="value\\#kept"',
      ].join('\n'),
    );

    const loaded = loadConfig({ cwd, envFilePaths: [envPath], processEnv: {} });

    expect(loaded).toMatchObject({
      ADJACENT: 'value',
      ADJACENT_EMPTY: '',
      ADJACENT_MULTIPLE: 'value',
      ESCAPED_IN_DOUBLE: 'value\\#kept',
      QUOTED_BACKTICK: 'value#kept',
      QUOTED_DOUBLE: 'value#kept',
      QUOTED_SINGLE: 'value#kept',
      SPACED: 'value',
    });
  });

  it('applies adjacent inline comment stripping to manual reloads', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-adjacent-comment-reload-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'TOKEN=initial#comment\n');

    const reloader = createConfigReloader({ cwd, envFilePaths: [envPath], processEnv: {} });

    try {
      expect(reloader.current()).toMatchObject({ TOKEN: 'initial' });

      writeFileSync(envPath, 'TOKEN="reloaded#kept"#comment\n');

      expect(reloader.reload()).toMatchObject({ TOKEN: 'reloaded#kept' });
    } finally {
      reloader.close();
    }
  });

  it('expands variable interpolation in env files', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-expand-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'DB_HOST=localhost\nDB_PORT=5432\nDATABASE_URL=${DB_HOST}:${DB_PORT}/mydb\n');

    const loaded = loadConfig({ cwd, envFilePaths: [envPath], processEnv: {} });

    expect(loaded['DATABASE_URL']).toBe('localhost:5432/mydb');
  });

  it('preserves dotenv-expand-compatible variable interpolation semantics', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-expand-contract-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(
      envPath,
      [
        'LOCAL_HOST=localhost',
        'LOCAL_URL=postgres://${LOCAL_HOST}:5432/app',
        'PROCESS_URL=https://$PUBLIC_HOST/api',
        'PROCESS_PRECEDENCE=from-file',
        'USES_PROCESS_PRECEDENCE=$PROCESS_PRECEDENCE',
        'FORWARD_REF=$LATER_VALUE',
        'LATER_VALUE=available-later',
        'ESCAPED=\\$LOCAL_HOST',
        'UNKNOWN=${MISSING_VALUE}',
        'MISSING_COLON_FALLBACK=${MISSING_VALUE:-from-colon-fallback}',
        'MISSING_DASH_FALLBACK=${MISSING_VALUE-from-dash-fallback}',
        'EMPTY_VALUE=',
        'EMPTY_COLON_FALLBACK=${EMPTY_VALUE:-from-empty-colon-fallback}',
        'EMPTY_DASH_FALLBACK=${EMPTY_VALUE-from-empty-dash-fallback}',
        `ADJACENT=\${LOCAL_HOST}\${LATER_VALUE}`,
        `ADJACENT_ESCAPED=\\\${LOCAL_HOST}\${LATER_VALUE}`,
        'EARLY=from-file',
        `EARLY_COLON=\${EARLY:-early-fallback}`,
        `EARLY_DASH=\${EARLY-early-fallback}`,
        `LATE_COLON=\${LATE:-late-fallback}`,
        `LATE_DASH=\${LATE-late-fallback}`,
        'LATE=from-file',
      ].join('\n'),
    );

    const loaded = loadConfig({
      cwd,
      envFilePaths: [envPath],
      processEnv: { EARLY: '', LATE: '', PROCESS_PRECEDENCE: 'from-process', PUBLIC_HOST: 'example.com' },
    });

    expect(loaded).toMatchObject({
      ADJACENT: 'localhostavailable-later',
      ADJACENT_ESCAPED: `\${LOCAL_HOST}available-later`,
      EARLY_COLON: 'early-fallback',
      EARLY_DASH: '',
      LATE_COLON: 'late-fallback',
      LATE_DASH: '',
      ESCAPED: '$LOCAL_HOST',
      FORWARD_REF: 'available-later',
      LOCAL_URL: 'postgres://localhost:5432/app',
      MISSING_COLON_FALLBACK: 'from-colon-fallback',
      MISSING_DASH_FALLBACK: 'from-dash-fallback',
      EMPTY_COLON_FALLBACK: 'from-empty-colon-fallback',
      EMPTY_DASH_FALLBACK: '',
      PROCESS_PRECEDENCE: 'from-process',
      PROCESS_URL: 'https://example.com/api',
      UNKNOWN: '',
      USES_PROCESS_PRECEDENCE: 'from-process',
    });
  });

  it.each(['load', 'reload'] as const)(
    'bypasses built-in parsing and expansion for custom parser output during %s',
    (mode) => {
      // Given
      const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-custom-boundary-'));
      const envPath = join(cwd, '.env');
      const content = 'VALUE="$BASE#literal"\n';
      writeFileSync(envPath, content);
      const parse = vi.fn((text: string) => ({ VALUE: text.trim() }));
      const options = {
        envFilePaths: [envPath],
        processEnv: { BASE: 'expanded' },
        parse,
      };

      if (mode === 'load') {
        // When / Then
        expect(loadConfig(options).VALUE).toBe('VALUE="$BASE#literal"');
      } else {
        const reloader = createConfigReloader(options);
        try {
          writeFileSync(envPath, `VALUE=\${BASE:-fallback}#reload\n`);

          // When / Then
          expect(reloader.reload().VALUE).toBe(`VALUE=\${BASE:-fallback}#reload`);
        } finally {
          reloader.close();
        }
      }
      expect(parse).toHaveBeenCalledWith(content);
    },
  );

  it('uses a custom parse function when provided', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-custom-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'KEY: value\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      parse: (content) => {
        const result: Record<string, string> = {};
        for (const line of content.split('\n')) {
          const colonIdx = line.indexOf(':');
          if (colonIdx !== -1) {
            result[line.slice(0, colonIdx).trim()] = line.slice(colonIdx + 1).trim();
          }
        }
        return result;
      },
    });

    expect(loaded['KEY']).toBe('value');
  });

  it('snapshots standalone reloader options for current, manual reload, and watch reload inputs', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reloader-option-snapshot-'));
    const envPath = join(cwd, '.env.dev');
    const schema = createPortSchema();
    const parse = (content: string): Record<string, string> => {
      const result: Record<string, string> = {};

      for (const line of content.trim().split('\n')) {
        const [key, value] = line.split(':');
        if (key && value) {
          result[key] = value;
        }
      }

      return result;
    };
    const options: ConfigLoadOptions = {
      cwd,
      defaults: { PORT: '3000' },
      envFilePaths: [envPath],
      parse,
      processEnv: { PORT: '4100' },
      runtimeOverrides: { FEATURE: 'registered' },
      schema,
      watch: true,
    };

    writeFileSync(envPath, 'PORT:4000\n');

    const reloader = createConfigReloader(options);

    options.defaults = { PORT: '9000' };
    options.parse = () => ({ PORT: '9100' });
    options.processEnv = { PORT: '9200' };
    options.runtimeOverrides = { FEATURE: 'mutated' };
    options.schema = {
      '~standard': {
        validate: () => ({ value: { PORT: 9300, FEATURE: 'schema-mutated' } }),
        vendor: 'test',
        version: 1,
      },
    };
    Object.defineProperty(schema['~standard'], 'validate', {
      configurable: true,
      value: () => ({ value: { FEATURE: 'nested-schema-mutated', PORT: 9400 } }),
    });

    try {
      const updates: Array<{ feature: unknown; port: unknown; reason: string }> = [];

      reloader.subscribe((snapshot, reason) => {
        updates.push({ feature: snapshot['FEATURE'], port: snapshot['PORT'], reason });
      });

      expect(Object.isFrozen(schema)).toBe(false);
      expect(Object.isFrozen(parse)).toBe(false);
      expect(reloader.current()).toMatchObject({ FEATURE: 'registered', PORT: 4100 });

      writeFileSync(envPath, 'PORT:4200\n');
      expect(reloader.reload()).toMatchObject({ FEATURE: 'registered', PORT: 4100 });

      writeFileSync(envPath, 'PORT:4300\n');
      await expectWatchReload(reloader, emitWatchChange, (_snapshot, reason) => reason === 'watch');

      expect(updates).toContainEqual({ feature: 'registered', port: 4100, reason: 'manual' });
      expect(updates).toContainEqual({ feature: 'registered', port: 4100, reason: 'watch' });
      expect(reloader.current()).toMatchObject({ FEATURE: 'registered', PORT: 4100 });
    } finally {
      reloader.close();
    }
  });

  it('emits reload notifications through explicit subscriptions', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-subscribe-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      const updates: Array<{ port: string; reason: string }> = [];
      const subscription = reloader.subscribe((snapshot, reason) => {
        const port = snapshot.PORT;
        if (typeof port === 'string') {
          updates.push({ port, reason });
        }
      });

      writeFileSync(envPath, 'PORT=4100\n');
      const reloaded = reloader.reload();
      expect(reloaded['PORT']).toBe('4100');
      expect(updates).toHaveLength(1);
      expect(updates[0]?.reason).toBe('manual');
      expect(updates[0]?.port).toBe('4100');

      subscription.unsubscribe();
      writeFileSync(envPath, 'PORT=4200\n');
      reloader.reload();
      expect(updates).toHaveLength(1);
    } finally {
      reloader.close();
    }
  });

  it('isolates manual reload snapshots across listeners', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-isolation-manual-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      let observedBySecondListener: string | undefined;

      reloader.subscribe((snapshot) => {
        snapshot['PORT'] = '9999';
      });

      reloader.subscribe((snapshot) => {
        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          observedBySecondListener = port;
        }
      });

      writeFileSync(envPath, 'PORT=4100\n');
      reloader.reload();

      expect(observedBySecondListener).toBe('4100');
    } finally {
      reloader.close();
    }
  });

  it('updates current() before notifying manual reload listeners', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-current-visibility-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      const observed: Array<{ callbackPort: string; currentPort: string | undefined }> = [];

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'manual') {
          return;
        }

        const callbackPort = snapshot['PORT'];
        const currentPort = reloader.current()['PORT'];

        if (typeof callbackPort === 'string') {
          observed.push({ callbackPort, currentPort: typeof currentPort === 'string' ? currentPort : undefined });
        }
      });

      writeFileSync(envPath, 'PORT=4100\n');
      reloader.reload();

      expect(observed).toEqual([{ callbackPort: '4100', currentPort: '4100' }]);
    } finally {
      reloader.close();
    }
  });

  it('keeps last valid snapshot and reports validation failures in watch mode', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-validation-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      schema: createPortSchema(),
      watch: true,
    });

    try {
      const updates: number[] = [];
      const errors: string[] = [];
      const updateSubscription = reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'number') {
          updates.push(port);
        }
      });
      const errorSubscription = reloader.subscribeError((error, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
      });

      writeFileSync(envPath, 'PORT=oops\n');
      await expectWatchError(reloader, emitWatchChange, (reason) => reason === 'watch');
      expect(reloader.current().PORT).toBe(4000);

      writeFileSync(envPath, 'PORT=4300\n');
      await expectWatchReload(
        reloader,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === 4300,
      );
      expect(reloader.current().PORT).toBe(4300);

      updateSubscription.unsubscribe();
      errorSubscription.unsubscribe();
    } finally {
      reloader.close();
    }
  });

  it('dedupes watch reloads when env file content returns to the committed baseline', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-dedupe-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      const updates: string[] = [];
      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }
      });

      writeFileSync(envPath, 'PORT=4000\n');
      emitWatchChange();
      expect(updates).toEqual([]);

      writeFileSync(envPath, 'PORT=4100\n');
      writeFileSync(envPath, 'PORT=4000\n');
      emitWatchChange();
      expect(updates).toEqual([]);

      writeFileSync(envPath, 'PORT=4200\n');
      await expectWatchReload(
        reloader,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4200',
      );

      expect(reloader.current()['PORT']).toBe('4200');
    } finally {
      reloader.close();
    }
  });

  it('keeps the committed snapshot when a watch burst changes and reverts the env file', async () => {
    vi.useFakeTimers();
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-reverted-burst-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      // Given: a subscriber observing the committed watch snapshot.
      const updates: string[] = [];
      reloader.subscribe((snapshot, reason) => {
        if (reason === 'watch') {
          updates.push(String(snapshot['PORT']));
        }
      });

      // When: separate watch events report an intermediate change and its immediate revert.
      writeFileSync(envPath, 'PORT=4100\n');
      emitWatchChange();
      writeFileSync(envPath, 'PORT=4000\n');
      emitWatchChange();
      await vi.runAllTimersAsync();

      // Then: only the burst's final content is considered, so the committed state stays untouched.
      expect(updates).toEqual([]);
      expect(reloader.current()['PORT']).toBe('4000');
    } finally {
      reloader.close();
      vi.useRealTimers();
    }
  });

  it('starts watch mode even when the env file is created after startup', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-missing-startup-'));
    const envPath = join(cwd, '.env.dev');

    const reloader = createConfigReloader({
      cwd,
      defaults: { PORT: '4000' },
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      const updates: string[] = [];

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }
      });

      expect(reloader.current()['PORT']).toBe('4000');
      expect(watchCallbacks.size).toBe(1);

      writeFileSync(envPath, 'PORT=4100\n');
      await expectWatchReload(
        reloader,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100',
      );
      expect(reloader.current().PORT).toBe('4100');
    } finally {
      reloader.close();
    }
  });

  it('watches the parent directory when the env file exists so atomic replacements trigger reloads', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-existing-parent-'));
    const envPath = join(cwd, '.env.dev');
    const replacementPath = join(cwd, '.env.dev.next');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      expect(vi.mocked(watch).mock.calls.at(-1)?.[0]).toBe(cwd);

      const updates: string[] = [];
      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }
      });

      writeFileSync(replacementPath, 'PORT=4100\n');
      renameSync(replacementPath, envPath);
      await expectWatchReload(
        reloader,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100',
      );
      expect(reloader.current()['PORT']).toBe('4100');
    } finally {
      reloader.close();
    }
  });

  it('starts watch mode through the getBuiltinModule fallback when direct filesystem builtin lookup is unavailable', () => {
    vi.stubGlobal('require', () => {
      throw new Error('Node ESM fallback must not depend on global require.');
    });
    spyOnGetBuiltinModule(((id: string) =>
      id === 'node:module'
        ? originalGetBuiltinModule?.(id as Parameters<typeof process.getBuiltinModule>[0])
        : undefined) as typeof process.getBuiltinModule);

    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-node-fallback-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      expect(reloader.current()['PORT']).toBe('4000');
    } finally {
      reloader.close();
    }
  });

  it('keeps the previous snapshot when manual reload listeners throw', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-ordering-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      reloader.subscribe((_snapshot, reason) => {
        if (reason === 'manual') {
          throw new Error('listener failed');
        }
      });

      writeFileSync(envPath, 'PORT=4700\n');

      expect(() => reloader.reload()).toThrow('listener failed');
      expect(reloader.current()['PORT']).toBe('4000');
    } finally {
      reloader.close();
    }
  });

  it('serializes reentrant reload calls until the active notification finishes', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-serialized-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      const updates: string[] = [];
      let requestedNestedReload = false;

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'manual') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }

        if (!requestedNestedReload) {
          requestedNestedReload = true;
          writeFileSync(envPath, 'PORT=4200\n');
          reloader.reload();
        }
      });

      writeFileSync(envPath, 'PORT=4100\n');
      const reloaded = reloader.reload();

      expect(reloaded['PORT']).toBe('4200');
      expect(reloader.current()['PORT']).toBe('4200');
      expect(updates).toEqual(['4100', '4200']);
    } finally {
      reloader.close();
    }
  });

  it('restores the previous snapshot, reports the error, and drops queued reloads when a watch listener fails', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-serialized-rollback-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      const errors: string[] = [];
      const updates: string[] = [];

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        updates.push(`${reason}:${String(snapshot['PORT'])}`);
        writeFileSync(envPath, 'PORT=4300\n');
        reloader.reload();
        throw new Error('listener failed after nested reload');
      });
      reloader.subscribeError((error, reason) => {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${reason}:${message}`);
      });

      writeFileSync(envPath, 'PORT=4100\n');
      await expectWatchError(reloader, emitWatchChange, (reason) => reason === 'watch');

      expect(errors).toEqual(['watch:listener failed after nested reload']);
      expect(updates).toEqual(['watch:4100']);
      expect(reloader.current()['PORT']).toBe('4000');
    } finally {
      reloader.close();
    }
  });

  it.each([new Error('queued manual listener failed'), 'queued manual listener failed'])(
    'reports a queued manual failure (%s) and preserves the successful watch commit',
    (failure) => {
      const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-manual-error-reason-'));
      const envPath = join(cwd, '.env.dev');

      writeFileSync(envPath, 'PORT=4000\n');

      const onReloadError = vi.fn();
      const reloader = createConfigReloader({
        cwd,
        envFilePaths: [envPath],
        processEnv: {},
        watch: true,
        onReloadError,
      });

      try {
        const receiveError = vi.fn();
        const receiveReload = vi.fn();
        let queuedManualReload = false;

        reloader.subscribe((_snapshot, reason) => {
          if (reason === 'watch' && !queuedManualReload) {
            queuedManualReload = true;
            writeFileSync(envPath, 'PORT=4200\n');
            reloader.reload();
            return;
          }

          if (reason === 'manual') {
            throw failure;
          }
        });
        reloader.subscribe(receiveReload);
        reloader.subscribeError(receiveError);

        writeFileSync(envPath, 'PORT=4100\n');
        emitWatchChange();
        vi.runAllTimers();

        expect(onReloadError.mock.calls).toEqual([[failure, 'manual']]);
        expect(receiveError.mock.calls).toEqual([[failure, 'manual']]);
        expect(reloader.current()['PORT']).toBe('4100');

        writeFileSync(envPath, 'PORT=4100\n');
        emitWatchChange();
        vi.runAllTimers();
        expect(receiveReload.mock.calls).toEqual([[{ PORT: '4100' }, 'watch']]);

        writeFileSync(envPath, 'PORT=4200\n');
        emitWatchChange();
        vi.runAllTimers();
        expect(receiveReload.mock.calls.at(-1)).toEqual([{ PORT: '4200' }, 'watch']);
        expect(reloader.current().PORT).toBe('4200');
      } finally {
        reloader.close();
      }
    },
  );

  it('watches a return to the original bytes after a manual commit, then deduplicates those bytes', () => {
    const envPath = join(mkdtempSync(join(tmpdir(), 'fluo-config-watch-manual-baseline-')), '.env');
    writeFileSync(envPath, 'PORT=4000');
    const reloader = createConfigReloader({ envFilePaths: [envPath], watch: true });
    const receiveReload = vi.fn();
    reloader.subscribe(receiveReload);

    writeFileSync(envPath, 'PORT=4100');
    emitWatchChange();
    expect(reloader.reload().PORT).toBe('4100');
    vi.runAllTimers();
    expect(receiveReload.mock.calls).toEqual([[{ PORT: '4100' }, 'manual']]);

    writeFileSync(envPath, 'PORT=4000');
    emitWatchChange();
    vi.runAllTimers();
    emitWatchChange();
    vi.runAllTimers();

    expect(receiveReload.mock.calls).toEqual([
      [{ PORT: '4100' }, 'manual'],
      [{ PORT: '4000' }, 'watch'],
    ]);
    expect(reloader.current().PORT).toBe('4000');
  });

  it('compares the exact bytes parsed during standalone initialization even when the parser replaces the file', () => {
    const envPath = join(mkdtempSync(join(tmpdir(), 'fluo-config-watch-exact-bytes-')), '.env');
    writeFileSync(envPath, Buffer.from([0xff]));
    const reloader = createConfigReloader({
      envFilePaths: [envPath],
      watch: true,
      parse(content) {
        writeFileSync(envPath, Buffer.from([0xfe]));
        return { VALUE: content };
      },
    });
    const receiveReload = vi.fn();
    reloader.subscribe(receiveReload);

    emitWatchChange();
    vi.runAllTimers();
    emitWatchChange();
    vi.runAllTimers();

    // Both byte sequences decode to U+FFFD, but the first event still carries different input bytes.
    expect(receiveReload.mock.calls).toEqual([[{ VALUE: '\ufffd' }, 'watch']]);
  });

  it('stops watch notifications after close', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-watch-close-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    const updates: string[] = [];
    reloader.subscribe((snapshot, reason) => {
      if (reason !== 'watch') {
        return;
      }

      const port = snapshot['PORT'];
      if (typeof port === 'string') {
        updates.push(port);
      }
    });

    reloader.close();

    writeFileSync(envPath, 'PORT=4400\n');
    emitWatchChange();

    expect(updates).toHaveLength(0);
  });

  it('isolates watch reload snapshots across listeners', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-isolation-watch-'));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    try {
      let observedBySecondListener: string | undefined;

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        snapshot['PORT'] = '9999';
      });

      reloader.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          observedBySecondListener = port;
        }
      });

      writeFileSync(envPath, 'PORT=4500\n');
      await expectWatchReload(
        reloader,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4500',
      );

      expect(observedBySecondListener).toBe('4500');
    } finally {
      reloader.close();
    }
  });
});

describe('ConfigService', () => {
  it('reads keys with get returning undefined for missing', () => {
    const service = new ConfigService({ PORT: '3000' });

    expect(service.get('PORT')).toBe('3000');
    expect(service.get('MISSING' as never)).toBeUndefined();
  });

  it('resolves nested dot-path keys', () => {
    const service = new ConfigService({ db: { host: 'localhost', port: 5432 } });

    expect(service.get('db.host')).toBe('localhost');
    expect(service.get('db.port')).toBe(5432);
  });

  it('throws on missing required key with getOrThrow', () => {
    const service = new ConfigService({ PORT: '3000' });

    expect(() => service.getOrThrow('MISSING' as never)).toThrow('Missing config key');
    expect(() => service.getOrThrow('MISSING' as never)).toThrow(
      expect.objectContaining({ code: 'CONFIG_KEY_MISSING' }),
    );
  });

  it('returns value with getOrThrow for existing key', () => {
    const service = new ConfigService({ PORT: '3000' });

    expect(service.getOrThrow('PORT')).toBe('3000');
  });

  it('returns undefined for missing nested key with get', () => {
    const service = new ConfigService({ db: { host: 'localhost' } });

    expect(service.get('db.missing' as never)).toBeUndefined();
  });

  it('does not resolve inherited top-level keys', () => {
    const values = Object.create({ PORT: '3000' }) as Record<string, unknown>;
    const service = new ConfigService(values);

    expect(service.get('PORT' as never)).toBeUndefined();
    expect(() => service.getOrThrow('PORT' as never)).toThrow('Missing config key');
  });

  it('does not resolve inherited nested keys', () => {
    const db = Object.create({ host: 'localhost' }) as Record<string, unknown>;
    const service = new ConfigService({ db });

    expect(service.get('db.host' as never)).toBeUndefined();
    expect(() => service.getOrThrow('db.host' as never)).toThrow('Missing config key');
  });

  it('provides typed get for generic ConfigService', () => {
    type AppConfig = { PORT: string; DB_URL: string };
    const service = new ConfigService<AppConfig>({ PORT: '3000', DB_URL: 'postgres://localhost' });

    const port = service.get('PORT');
    const dbUrl = service.get('DB_URL');

    expect(port).toBe('3000');
    expect(dbUrl).toBe('postgres://localhost');
  });

  it('returns deep-cloned snapshots', () => {
    const service = new ConfigService({
      db: { host: 'localhost' },
      features: { flags: ['alpha'] },
    });

    const snapshot = service.snapshot() as {
      db: { host: string };
      features: { flags: string[] };
    };

    snapshot.db.host = 'remote';
    snapshot.features.flags.push('beta');

    const latest = service.snapshot() as {
      db: { host: string };
      features: { flags: string[] };
    };

    expect(latest.db.host).toBe('localhost');
    expect(latest.features.flags).toEqual(['alpha']);
  });

  it('isolates internal state from caller mutations', () => {
    const source = {
      db: { host: 'localhost' },
    };

    const service = new ConfigService(source);
    source.db.host = 'mutated';

    expect(service.get('db.host')).toBe('localhost');
  });

  it('replaces the active snapshot without changing service identity', () => {
    const service = new ConfigService({ PORT: '3000', nested: { host: 'localhost' } });

    replaceConfigServiceSnapshot(service, { PORT: '3100', nested: { host: 'remote' } });

    expect(service.get('PORT')).toBe('3100');
    expect(service.get('nested.host')).toBe('remote');
  });
});

describe('ConfigModule', () => {
  it('keeps the injected service aligned with the watch reloader baseline at application bootstrap', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-watch-baseline-'));
    const envPath = join(cwd, '.env.dev');
    let parseCalls = 0;

    writeFileSync(envPath, 'PORT=4000\n');

    const ConfigFeatureModule = ConfigModule.forRoot({
      envFilePaths: [envPath],
      parse: (content) => {
        parseCalls += 1;
        if (parseCalls === 1) {
          writeFileSync(envPath, 'PORT=4100\n');
        }

        const [key, value] = content.trim().split('=');
        return key && value ? { [key]: value } : {};
      },
      processEnv: {},
      watch: true,
    });

    const { manager, service } = createConfigModuleWatchHarness(ConfigFeatureModule);

    try {
      manager.onApplicationBootstrap();

      expect(service.get('PORT')).toBe('4100');
      expect(parseCalls).toBe(2);
    } finally {
      manager.onModuleDestroy();
    }
  });

  it('forwards ConfigModule watch reload failures to the configured owner', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-watch-errors-'));
    const envPath = join(cwd, '.env.dev');
    const errors: string[] = [];

    writeFileSync(envPath, 'PORT=4000\n');

    const ConfigFeatureModule = ConfigModule.forRoot({
      envFilePaths: [envPath],
      onReloadError: (error, reason) => {
        errors.push(`${reason}:${error instanceof Error ? error.message : String(error)}`);
      },
      processEnv: {},
      schema: createPortSchema(),
      watch: true,
    });

    const { manager, service } = createConfigModuleWatchHarness(ConfigFeatureModule);

    try {
      manager.onApplicationBootstrap();

      writeFileSync(envPath, 'PORT=oops\n');
      await expectWatchError(manager, emitWatchChange, (reason) => reason === 'watch');
      expect(errors[0]).toContain('watch:Invalid configuration.');
      expect(service.get('PORT')).toBe(4000);
    } finally {
      manager.onModuleDestroy();
    }
  });

  it('loads configuration once during provider creation and reuses the service snapshot', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-bootstrap-once-'));
    const envPath = join(cwd, '.env.dev');
    let parseCalls = 0;

    writeFileSync(envPath, 'PORT=4000\n');

    const moduleRef = ConfigModule.forRoot({
      envFilePaths: [envPath],
      parse: (content) => {
        parseCalls += 1;
        const result: Record<string, string> = {};

        for (const line of content.trim().split('\n')) {
          const [key, value] = line.split('=');
          if (key && value) {
            result[key] = value;
          }
        }

        return result;
      },
      processEnv: {},
    });
    const providers = getModuleMetadata(moduleRef)?.providers as
      | Array<{ provide?: unknown; useFactory?: () => unknown }>
      | undefined;
    const configProvider = providers?.find((provider) => provider.provide === ConfigService);
    const service = configProvider?.useFactory?.() as ConfigService | undefined;

    expect(service?.get('PORT')).toBe('4000');
    expect(service?.getOrThrow('PORT')).toBe('4000');
    expect(service?.snapshot()['PORT']).toBe('4000');
    expect(parseCalls).toBe(1);
  });

  it('snapshots caller-owned options during ConfigModule registration', () => {
    const schema = createPortSchema();
    const options: ConfigModuleOptions = {
      defaults: { nested: { value: 'registered' }, PORT: '4000' },
      processEnv: { PORT: '4100' },
      schema,
    };
    const moduleRef = ConfigModule.forRoot(options);

    options.defaults = { nested: { value: 'mutated' }, PORT: '5000' };
    options.processEnv = { PORT: '5100' };
    options.schema = {
      '~standard': {
        validate: () => ({ value: { nested: { value: 'replaced-schema' }, PORT: 5200 } }),
        vendor: 'test',
        version: 1,
      },
    };
    Object.defineProperty(schema['~standard'], 'validate', {
      configurable: true,
      value: () => ({ value: { nested: { value: 'nested-schema-mutated' }, PORT: 5300 } }),
    });

    const providers = getModuleMetadata(moduleRef)?.providers as
      | Array<{ provide?: unknown; useFactory?: () => unknown }>
      | undefined;
    const configProvider = providers?.find((provider) => provider.provide === ConfigService);
    const service = configProvider?.useFactory?.() as ConfigService | undefined;

    expect(service?.get('PORT')).toBe(4100);
    expect(service?.get('nested.value' as never)).toBe('registered');
  });

  it('uses Standard Schema validation through ConfigModule.forRoot', () => {
    const moduleRef = ConfigModule.forRoot({
      defaults: { PORT: '4000' },
      schema: createPortSchema(),
    });
    const providers = getModuleMetadata(moduleRef)?.providers as
      | Array<{ provide?: unknown; useFactory?: () => unknown }>
      | undefined;
    const configProvider = providers?.find((provider) => provider.provide === ConfigService);
    const service = configProvider?.useFactory?.() as ConfigService | undefined;

    expect(service?.get('PORT')).toBe(4000);
  });

  it('uses the provided processEnv snapshot through ConfigService registration', () => {
    const previousValue = process.env.FLUO_CONFIG_MODULE_TEST_ONLY;
    process.env.FLUO_CONFIG_MODULE_TEST_ONLY = 'from-module-process-env';

    try {
      const moduleRef = ConfigModule.forRoot({ processEnv: process.env });
      const providers = getModuleMetadata(moduleRef)?.providers as
        | Array<{ provide?: unknown; useFactory?: () => unknown }>
        | undefined;
      const configProvider = providers?.find((provider) => provider.provide === ConfigService);
      const service = configProvider?.useFactory?.() as ConfigService | undefined;

      expect(service?.get('FLUO_CONFIG_MODULE_TEST_ONLY')).toBe('from-module-process-env');
    } finally {
      if (previousValue === undefined) {
        delete process.env.FLUO_CONFIG_MODULE_TEST_ONLY;
      } else {
        process.env.FLUO_CONFIG_MODULE_TEST_ONLY = previousValue;
      }
    }
  });

  it('does not read live process.env when ConfigModule callers omit processEnv', () => {
    const previousValue = process.env.FLUO_CONFIG_MODULE_TEST_ONLY;
    process.env.FLUO_CONFIG_MODULE_TEST_ONLY = 'from-module-process-env';

    try {
      const moduleRef = ConfigModule.forRoot();
      const providers = getModuleMetadata(moduleRef)?.providers as
        | Array<{ provide?: unknown; useFactory?: () => unknown }>
        | undefined;
      const configProvider = providers?.find((provider) => provider.provide === ConfigService);
      const service = configProvider?.useFactory?.() as ConfigService | undefined;

      expect(service?.get('FLUO_CONFIG_MODULE_TEST_ONLY')).toBeUndefined();
    } finally {
      if (previousValue === undefined) {
        delete process.env.FLUO_CONFIG_MODULE_TEST_ONLY;
      } else {
        process.env.FLUO_CONFIG_MODULE_TEST_ONLY = previousValue;
      }
    }
  });

  it('registers as global by default', () => {
    const moduleRef = ConfigModule.forRoot();

    expect(getModuleMetadata(moduleRef)?.global).toBe(true);
  });

  it('honors global=false', () => {
    const moduleRef = ConfigModule.forRoot({ global: false });

    expect(getModuleMetadata(moduleRef)?.global).toBe(false);
  });

  it('honors global=true', () => {
    const moduleRef = ConfigModule.forRoot({ global: true });

    expect(getModuleMetadata(moduleRef)?.global).toBe(true);
  });
});
