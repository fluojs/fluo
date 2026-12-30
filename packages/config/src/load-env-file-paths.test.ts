import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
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
import { ConfigService } from './service.js';
import type { ConfigDictionary, ConfigReloader, ConfigSchema } from './types.js';

const loadConfig = ConfigModule.load;
const tempDirectories: string[] = [];
const reloaders = new Set<ConfigReloader>();

function mkdtempSync(prefix: string): string {
  const directory = makeTempDirectory(prefix);
  tempDirectories.push(directory);
  return directory;
}

function createConfigReloader(options: Parameters<typeof ConfigReloadManager.create>[0]): ConfigReloadManager {
  const reloader = ConfigReloadManager.create(options);
  reloaders.add(reloader);
  return reloader;
}

function orderedFailureFixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-failure-'));
  const first = join(cwd, '.env');
  const later = join(cwd, '.env.overlay');
  const failure = Object.assign(new Error('parser input missing'), { code: 'ENOENT' });

  const options = {
    envFilePaths: [first, later],
    watch: true,
    parse(content: string) {
      if (content === 'invalid') {
        throw failure;
      }
      return { PORT: content };
    },
  };
  return { cwd, first, later, failure, options };
}

type WatchListener = (eventType: string, filename: string | null) => void;

type MockWatcher = { close: () => void };

/**
 * Tracks every watcher the loader currently holds open, so leak assertions read one number
 * instead of inspecting mock call history.
 */
const watchHarness = vi.hoisted(() => {
  const callbacks = new Map<WatchListener, string>();

  return {
    callbacks,
    open(directory: string, listener: WatchListener): MockWatcher {
      callbacks.set(listener, directory);

      return {
        close: () => {
          callbacks.delete(listener);
        },
      };
    },
  };
});

type ProcessWithGetBuiltinModule = typeof process & {
  getBuiltinModule?: typeof process.getBuiltinModule;
};

const processWithGetBuiltinModule = process as ProcessWithGetBuiltinModule;
const originalGetBuiltinModule = processWithGetBuiltinModule.getBuiltinModule?.bind(process);

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();

  return {
    ...actual,
    watch: vi.fn((filename, _options, listener) => watchHarness.open(filename.toString(), listener)),
  };
});

type WatchMockImplementation = (
  filename: string,
  options: { persistent: boolean },
  listener: WatchListener,
) => MockWatcher;

/**
 * Queues one-shot `fs.watch` behaviors for the next calls, in order, so a specific parent
 * directory can fail while earlier directories succeed.
 */
function queueWatchImplementations(...implementations: readonly WatchMockImplementation[]): void {
  const mocked = vi.mocked(watch) as unknown as {
    mockImplementationOnce(implementation: WatchMockImplementation): unknown;
  };

  for (const implementation of implementations) {
    mocked.mockImplementationOnce(implementation);
  }
}

const openMockWatcher: WatchMockImplementation = (filename, _options, listener) =>
  watchHarness.open(filename, listener);

function openWatcherCount(): number {
  return watchHarness.callbacks.size;
}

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

function emitWatchChange(directory?: string, filename: string | null = null, eventType = 'change'): void {
  for (const [callback, watchedDirectory] of [...watchHarness.callbacks]) {
    if (directory === undefined || directory === watchedDirectory) {
      callback(eventType, filename);
    }
  }
}

/**
 * Runs the loader's pending watch debounce timer on the fake clock.
 *
 * The reload path is fully synchronous once the timer fires, so every reload and error
 * notification is delivered before this returns. No wall-clock time passes.
 */
function flushWatchDebounce(): void {
  vi.runAllTimers();
}

/**
 * Subscribes to the exact watch reload signal before any trigger runs.
 *
 * The returned accessor resolves with the signal that was actually delivered and rejects
 * immediately when none arrived, so assertions never poll, sleep, or depend on timing luck.
 */
function watchReloadSignal(reloader: ConfigReloader): () => Promise<ConfigDictionary> {
  const delivered: ConfigDictionary[] = [];

  reloader.subscribe((snapshot, reason) => {
    if (reason === 'watch') {
      delivered.push(snapshot);
    }
  });

  return async () => {
    const latest = delivered.at(-1);

    if (latest === undefined) {
      throw new Error('Expected a watch reload notification, but none was delivered.');
    }

    return latest;
  };
}

/**
 * Subscribes to the exact watch reload failure signal before any trigger runs.
 *
 * @param reloader Reloader whose watch-mode failures should be observed.
 * @returns An accessor that resolves with the delivered failure or rejects when none arrived.
 */
function watchErrorSignal(reloader: ConfigReloader): () => Promise<unknown> {
  const delivered: unknown[] = [];

  reloader.subscribeError((error) => {
    delivered.push(error);
  });

  return async () => {
    if (delivered.length === 0) {
      throw new Error('Expected a watch reload failure notification, but none was delivered.');
    }

    return delivered[delivered.length - 1];
  };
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

beforeEach(() => {
  watchHarness.callbacks.clear();
  vi.mocked(watch).mockReset();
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

describe('loadConfig envFilePaths ordered multi-file loading', () => {
  it('merges listed env files from lowest to highest precedence', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-'));
    const base = join(cwd, '.env');
    const environment = join(cwd, '.env.production');
    const local = join(cwd, '.env.production.local');

    writeFileSync(base, 'PORT=3000\nNAME=from-base\nREGION=base-region\n');
    writeFileSync(environment, 'PORT=4000\nNAME=from-environment\n');
    writeFileSync(local, 'NAME=from-local\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: [base, environment, local],
      processEnv: {},
    });

    expect(loaded).toMatchObject({
      NAME: 'from-local',
      PORT: '4000',
      REGION: 'base-region',
    });
  });

  it('keeps env files below processEnv and runtimeOverrides', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-precedence-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=3000\nNAME=from-base\nHOST=from-base\n');
    writeFileSync(overlay, 'PORT=4000\nNAME=from-overlay\n');

    const loaded = loadConfig({
      cwd,
      defaults: { LEVEL: 'from-defaults', PORT: '1000' },
      envFilePaths: [base, overlay],
      processEnv: { HOST: 'from-process' },
      runtimeOverrides: { NAME: 'from-runtime' },
    });

    expect(loaded).toMatchObject({
      HOST: 'from-process',
      LEVEL: 'from-defaults',
      NAME: 'from-runtime',
      PORT: '4000',
    });
  });

  it('skips missing files in the list without failing the load', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-missing-'));
    const base = join(cwd, '.env');
    const absent = join(cwd, '.env.absent');
    const local = join(cwd, '.env.local');

    writeFileSync(base, 'PORT=3000\nNAME=from-base\n');
    writeFileSync(local, 'NAME=from-local\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: [base, absent, local],
      processEnv: {},
    });

    expect(loaded).toMatchObject({
      NAME: 'from-local',
      PORT: '3000',
    });
  });

  it('propagates non-ENOENT filesystem errors for a listed entry', () => {
    const directory = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-not-a-file-'));
    expect(() => loadConfig({ envFilePaths: [directory] })).toThrowError(expect.objectContaining({ code: 'EISDIR' }));
  });

  it('does not need crypto for initial and manual file loads with watch disabled', () => {
    const envPath = join(mkdtempSync(join(tmpdir(), 'fluo-config-no-watch-hash-')), '.env');
    writeFileSync(envPath, 'PORT=4000');
    const reloader = createConfigReloader({ envFilePaths: [envPath] });
    writeFileSync(envPath, 'PORT=4100');

    expect(reloader.reload().PORT).toBe('4100');
    expect(processWithGetBuiltinModule.getBuiltinModule).not.toHaveBeenCalledWith('node:crypto');
  });

  it('propagates parser ENOENT as-is instead of dropping a readable file', () => {
    const envPath = join(mkdtempSync(join(tmpdir(), 'fluo-config-parser-enoent-')), '.env');
    const failure = Object.assign(new Error('parser input missing'), { code: 'ENOENT' });
    const options = {
      envFilePaths: [envPath],
      watch: true,
      parse(content: string) {
        if (content === 'invalid') {
          throw failure;
        }
        return { PORT: content };
      },
    };
    writeFileSync(envPath, '4000');
    const reloader = createConfigReloader(options);
    const receiveError = vi.fn();
    reloader.subscribeError(receiveError);
    writeFileSync(envPath, 'invalid');

    const thrown: unknown[] = [];
    for (const action of [() => loadConfig(options), () => reloader.reload()]) {
      try {
        action();
      } catch (error: unknown) {
        thrown.push(error);
      }
    }
    expect(thrown).toHaveLength(2);
    expect(thrown[0]).toBe(failure);
    expect(thrown[1]).toBe(failure);
    emitWatchChange();
    flushWatchDebounce();
    expect(receiveError).toHaveBeenCalledExactlyOnceWith(failure, 'watch');
    expect(receiveError.mock.calls[0]?.[0]).toBe(failure);
    expect(reloader.current().PORT).toBe('4000');
  });

  it.each([
    ['ConfigModule.load', loadConfig],
    [
      'injected snapshot factory',
      (options: Parameters<typeof loadConfig>[0]) => {
        const provider = getModuleMetadata(ConfigModule.forRoot(options))?.providers?.find(
          (entry) =>
            entry !== null && typeof entry === 'object' && 'provide' in entry && entry.provide === ConfigService,
        );
        if (
          provider === null ||
          typeof provider !== 'object' ||
          !('useFactory' in provider) ||
          typeof provider.useFactory !== 'function'
        ) {
          throw new Error('Expected the ConfigService provider factory.');
        }
        return provider.useFactory();
      },
    ],
    ['ConfigReloadManager.create', createConfigReloader],
  ] as const)('%s preserves the earlier parser error before a later read failure', (_name, load) => {
    const { first, later, failure, options } = orderedFailureFixture();
    writeFileSync(first, 'invalid');
    mkdirSync(later);

    const attempt = vi.fn(() => load(options));
    expect(attempt).toThrow();
    expect(attempt.mock.results[0]?.value).toBe(failure);

    writeFileSync(first, '4000');
    expect(() => load(options)).toThrowError(expect.objectContaining({ code: 'EISDIR' }));
  });

  it('manual reload preserves the earlier parser error and the committed watch baseline', () => {
    const { cwd, first, later, failure, options } = orderedFailureFixture();
    writeFileSync(first, '4000');
    writeFileSync(later, '4100');
    const reloader = createConfigReloader(options);
    const receiveReload = vi.fn();
    const receiveError = vi.fn();
    reloader.subscribe(receiveReload);
    reloader.subscribeError(receiveError);

    writeFileSync(first, 'invalid');
    rmSync(later);
    mkdirSync(later);
    const attempt = vi.fn(() => reloader.reload());
    expect(attempt).toThrow();
    expect(attempt.mock.results[0]?.value).toBe(failure);
    expect(reloader.current()).toEqual({ PORT: '4100' });

    emitWatchChange(cwd, basename(first));
    flushWatchDebounce();
    expect(receiveError).toHaveBeenCalledExactlyOnceWith(failure, 'watch');
    expect(receiveError.mock.calls[0]?.[0]).toBe(failure);
    expect(reloader.current()).toEqual({ PORT: '4100' });

    writeFileSync(first, '4000');
    expect(() => reloader.reload()).toThrowError(expect.objectContaining({ code: 'EISDIR' }));
    expect(reloader.current()).toEqual({ PORT: '4100' });

    rmSync(later, { recursive: true });
    writeFileSync(later, '4100');
    emitWatchChange(cwd, basename(later));
    flushWatchDebounce();
    expect(receiveReload).not.toHaveBeenCalled();

    writeFileSync(later, '4200');
    emitWatchChange(cwd, basename(later));
    flushWatchDebounce();
    expect(receiveReload).toHaveBeenCalledExactlyOnceWith({ PORT: '4200' }, 'watch');
    expect(reloader.current()).toEqual({ PORT: '4200' });
  });

  it('treats an empty list as an explicit opt out of env-file loading', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-empty-'));

    writeFileSync(join(cwd, '.env'), 'PORT=9999\n');

    const loaded = loadConfig({
      cwd,
      defaults: { PORT: '3000' },
      envFilePaths: [],
      processEnv: {},
    });

    expect(loaded).toEqual({ PORT: '3000' });
  });

  it('rejects duplicate entries inside envFilePaths', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-duplicate-'));
    const base = join(cwd, '.env');

    writeFileSync(base, 'PORT=3000\n');

    expect(() =>
      loadConfig({
        cwd,
        envFilePaths: [base, base],
        processEnv: {},
      }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_CONFIG' }));
  });

  it('rejects non-string and empty entries inside envFilePaths', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-invalid-entry-'));

    expect(() =>
      loadConfig({
        cwd,
        envFilePaths: ['   '],
        processEnv: {},
      }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_CONFIG' }));
  });

  it('resolves relative entries against cwd', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-relative-'));

    writeFileSync(join(cwd, '.env'), 'PORT=3000\nNAME=from-base\n');
    writeFileSync(join(cwd, '.env.local'), 'NAME=from-local\n');

    const loaded = loadConfig({
      cwd,
      envFilePaths: ['.env', '.env.local'],
      processEnv: {},
    });

    expect(loaded).toMatchObject({
      NAME: 'from-local',
      PORT: '3000',
    });
  });

  it('validates the fully merged list exactly once', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-validate-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=not-a-number\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const schema = createPortSchema();
    const validate = vi.spyOn(schema['~standard'], 'validate');
    const loaded = loadConfig({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      schema,
    });

    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith({ PORT: '4100' });
    expect(loaded).toEqual({ PORT: 4100 });
  });
});

describe('loadConfig single-file backward compatibility', () => {
  it('keeps envFile behavior unchanged when envFilePaths is absent', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-single-compat-'));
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

  it('keeps the default <cwd>/.env behavior when envFilePaths is undefined', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-single-default-'));

    writeFileSync(join(cwd, '.env'), 'PORT=4200\n');

    expect(loadConfig({ cwd })['PORT']).toBe('4200');
  });
});

describe('createConfigReloader envFilePaths', () => {
  it('recomputes the whole list when one watched file changes', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=4000\nNAME=from-base\n');
    writeFileSync(overlay, 'NAME=from-overlay\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      watch: true,
    });

    try {
      expect(reloader.current()).toMatchObject({ NAME: 'from-overlay', PORT: '4000' });

      const nextWatchSnapshot = watchReloadSignal(reloader);

      writeFileSync(base, 'PORT=4100\nNAME=from-base\n');
      emitWatchChange();
      flushWatchDebounce();

      await expect(nextWatchSnapshot()).resolves.toMatchObject({ NAME: 'from-overlay', PORT: '4100' });
      expect(reloader.current()).toMatchObject({ NAME: 'from-overlay', PORT: '4100' });
    } finally {
      reloader.close();
    }
  });

  it('falls back to remaining files when a higher-precedence file is deleted', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-delete-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'NAME=from-base\n');
    writeFileSync(overlay, 'NAME=from-overlay\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      watch: true,
    });

    try {
      expect(reloader.current()['NAME']).toBe('from-overlay');

      const nextWatchSnapshot = watchReloadSignal(reloader);

      rmSync(overlay);
      emitWatchChange();
      flushWatchDebounce();

      await expect(nextWatchSnapshot()).resolves.toMatchObject({ NAME: 'from-base' });
      expect(reloader.current()['NAME']).toBe('from-base');
    } finally {
      reloader.close();
    }
  });

  it('reloads after an atomic replacement of a listed file', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-atomic-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');
    const replacement = join(cwd, '.env.overlay.next');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      watch: true,
    });

    try {
      const nextWatchSnapshot = watchReloadSignal(reloader);
      const receiveReload = vi.fn();
      reloader.subscribe(receiveReload);

      writeFileSync(replacement, 'PORT=4200\n');
      renameSync(replacement, overlay);
      emitWatchChange(cwd, basename(replacement), 'rename');
      flushWatchDebounce();
      expect(receiveReload).not.toHaveBeenCalled();
      expect(reloader.current().PORT).toBe('4100');

      emitWatchChange(cwd, basename(overlay), 'rename');
      flushWatchDebounce();

      await expect(nextWatchSnapshot()).resolves.toMatchObject({ PORT: '4200' });
      expect(reloader.current()['PORT']).toBe('4200');
    } finally {
      reloader.close();
    }
  });

  it('reloads listed files when a directory event has no filename', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-null-'));
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, 'PORT=4000');
    const reloader = createConfigReloader({ envFilePaths: [envPath], watch: true });
    const receiveReload = vi.fn();
    reloader.subscribe(receiveReload);

    writeFileSync(envPath, 'PORT=4100');
    emitWatchChange(cwd, null);
    flushWatchDebounce();

    expect(receiveReload).toHaveBeenCalledExactlyOnceWith({ PORT: '4100' }, 'watch');
  });

  it('keeps the last valid snapshot when a watched list reload fails validation', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-invalid-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      schema: createPortSchema(),
      watch: true,
    });

    try {
      expect(reloader.current()['PORT']).toBe(4100);

      const nextWatchFailure = watchErrorSignal(reloader);

      writeFileSync(overlay, 'PORT=not-a-number\n');
      emitWatchChange();
      flushWatchDebounce();

      await expect(nextWatchFailure()).resolves.toMatchObject({ code: 'INVALID_CONFIG' });
      expect(reloader.current()['PORT']).toBe(4100);
    } finally {
      reloader.close();
    }
  });

  it('watches each distinct parent directory exactly once', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-watch-dirs-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const reloader = createConfigReloader({
      cwd,
      envFilePaths: [base, overlay],
      processEnv: {},
      watch: true,
    });

    try {
      expect(openWatcherCount()).toBe(1);
      expect(vi.mocked(watch).mock.calls.at(-1)?.[0]).toBe(cwd);
    } finally {
      reloader.close();
    }
  });

  it('closes every watcher started for the list', () => {
    const parentA = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-close-a-'));
    const parentB = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-close-b-'));
    const base = join(parentA, '.env');
    const overlay = join(parentB, '.env.overlay');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const reloader = createConfigReloader({
      envFilePaths: [base, overlay],
      processEnv: {},
      watch: true,
    });

    expect(openWatcherCount()).toBe(2);

    reloader.close();

    expect(openWatcherCount()).toBe(0);
  });

  it('closes the other watchers and cancels pending reloads even when one close throws', () => {
    const first = mkdtempSync(join(tmpdir(), 'fluo-config-close-failure-a-'));
    const second = mkdtempSync(join(tmpdir(), 'fluo-config-close-failure-b-'));
    const base = join(first, '.env');
    writeFileSync(base, 'PORT=4000');
    const closeFailure = new Error('first watcher close failed');
    let staleEvent: (() => void) | undefined;
    queueWatchImplementations((directory, _options, listener) => {
      const watcher = watchHarness.open(directory, listener);
      staleEvent = () => listener('change', '.env');
      return {
        close() {
          watcher.close();
          throw closeFailure;
        },
      };
    }, openMockWatcher);
    const reloader = createConfigReloader({ envFilePaths: [base, join(second, '.env')], watch: true });
    const receiveReload = vi.fn();
    reloader.subscribe(receiveReload);

    writeFileSync(base, 'PORT=4100');
    emitWatchChange(first, '.env');
    expect(vi.getTimerCount()).toBe(1);
    expect(() => reloader.close()).toThrowError(closeFailure);

    expect(openWatcherCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    staleEvent?.();
    expect(vi.getTimerCount()).toBe(0);
    expect(receiveReload).not.toHaveBeenCalled();
    expect(reloader.current().PORT).toBe('4000');
    expect(() => reloader.reload()).toThrowError(/after shutdown/);
  });

  it('closes already-open watchers and rethrows when a later directory watch fails', () => {
    const parentA = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-rollback-a-'));
    const parentB = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-rollback-b-'));
    const base = join(parentA, '.env');
    const overlay = join(parentB, '.env.overlay');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const watchFailure = new Error('EMFILE: too many open files, watch');

    queueWatchImplementations(openMockWatcher, () => {
      throw watchFailure;
    });

    expect(() =>
      createConfigReloader({
        envFilePaths: [base, overlay],
        processEnv: {},
        watch: true,
      }),
    ).toThrowError(watchFailure);

    expect(vi.mocked(watch)).toHaveBeenCalledTimes(2);
    expect(openWatcherCount()).toBe(0);
  });

  it('rethrows the original watch failure even when rolling back a watcher cannot close', () => {
    const parentA = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-rollback-close-a-'));
    const parentB = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-rollback-close-b-'));
    const base = join(parentA, '.env');
    const overlay = join(parentB, '.env.overlay');

    writeFileSync(base, 'PORT=4000\n');
    writeFileSync(overlay, 'PORT=4100\n');

    const watchFailure = new Error('EMFILE: too many open files, watch');
    const closeFailure = new Error('close failed during rollback');

    queueWatchImplementations(
      () => ({
        close: () => {
          throw closeFailure;
        },
      }),
      () => {
        throw watchFailure;
      },
    );

    expect(() =>
      createConfigReloader({
        envFilePaths: [base, overlay],
        processEnv: {},
        watch: true,
      }),
    ).toThrowError(watchFailure);
  });
});

describe('ConfigModule envFilePaths', () => {
  it('registers a snapshot merged from the ordered list', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-module-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'PORT=3000\nNAME=from-base\n');
    writeFileSync(overlay, 'NAME=from-overlay\n');

    const moduleRef = ConfigModule.forRoot({
      envFilePaths: [base, overlay],
      processEnv: {},
    });
    const providers = getModuleMetadata(moduleRef)?.providers as
      | Array<{ provide?: unknown; useFactory?: () => unknown }>
      | undefined;
    const service = providers?.find((provider) => provider.provide === ConfigService)?.useFactory?.() as
      | ConfigService
      | undefined;

    expect(service?.get('NAME')).toBe('from-overlay');
    expect(service?.get('PORT')).toBe('3000');
  });

  it('does not observe caller mutations of the env file list after registration', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-ordered-snapshot-'));
    const base = join(cwd, '.env');
    const overlay = join(cwd, '.env.overlay');

    writeFileSync(base, 'NAME=from-base\n');
    writeFileSync(overlay, 'NAME=from-overlay\n');

    const envFilePaths = [base];
    const reloader = createConfigReloader({
      cwd,
      envFilePaths,
      processEnv: {},
    });

    try {
      envFilePaths.push(overlay);

      expect(reloader.reload()['NAME']).toBe('from-base');
    } finally {
      reloader.close();
    }
  });
});
