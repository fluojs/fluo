import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { getModuleMetadata } from '@fluojs/core/internal';
import { Container, type Provider } from '@fluojs/di';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_RELOADER, ConfigModule, ConfigReloadManager } from './module.js';
import { ConfigService } from './service.js';
import type { ConfigDictionary, ConfigReloader } from './types.js';

const watchCallbacks = vi.hoisted(() => new Set<() => void>());
const readEnvFile = vi.fn(readFileSync);
let cwd: string;
let activeManager: ConfigReloadManager | undefined;

type ProcessWithGetBuiltinModule = typeof process & {
  getBuiltinModule?: typeof process.getBuiltinModule;
};

const processWithGetBuiltinModule = process as ProcessWithGetBuiltinModule;
const originalGetBuiltinModule = processWithGetBuiltinModule.getBuiltinModule?.bind(process);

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
        readFileSync: readEnvFile,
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

function emitWatchChange(): void {
  for (const callback of [...watchCallbacks]) {
    callback();
  }
}

function extractProviders(moduleRef: new () => unknown): Provider[] {
  return (getModuleMetadata(moduleRef)?.providers ?? []) as Provider[];
}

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
  await vi.runOnlyPendingTimersAsync();
  await signal;
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-module-watch-'));
  activeManager = undefined;
  watchCallbacks.clear();
  readEnvFile.mockClear();
  vi.useFakeTimers();
  installNodeBuiltinMock();
});

afterEach(() => {
  try {
    activeManager?.close();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    rmSync(cwd, { recursive: true, force: true });
  }
});

describe('ConfigModule watch mode', () => {
  it('creates one watcher during module bootstrap and closes it during module shutdown', async () => {
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const container = new Container();
    container.register(
      ...extractProviders(
        ConfigModule.forRoot({
          envFilePaths: [envPath],
          processEnv: {},
          watch: true,
        }),
      ),
    );

    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    const service = await container.resolve(ConfigService);

    expect(reloader).toBe(manager);
    expect(service.get('PORT')).toBe('4000');
    expect(watchCallbacks.size).toBe(0);

    try {
      writeFileSync(envPath, 'PORT=4050\n');
      expect(reloader.reload().PORT).toBe('4050');
      expect(service.get('PORT')).toBe('4050');
      expect(watchCallbacks.size).toBe(0);

      writeFileSync(envPath, 'PORT=4075\n');
      manager.onApplicationBootstrap();
      expect(service.get('PORT')).toBe('4075');

      writeFileSync(envPath, 'PORT=4100\n');
      manager.onApplicationBootstrap();
      expect(service.get('PORT')).toBe('4075');

      expect(watchCallbacks.size).toBe(1);

      await expectWatchReload(
        manager,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100',
      );

      expect(reloader.current().PORT).toBe('4100');
      expect(service.get('PORT')).toBe('4100');
      expect(watchCallbacks.size).toBe(1);

      writeFileSync(envPath, 'PORT=4150\n');
      emitWatchChange();
      expect(reloader.reload().PORT).toBe('4150');
      expect(service.get('PORT')).toBe('4150');

      writeFileSync(envPath, 'PORT=4100\n');
      const restored = vi.fn();
      const subscription = reloader.subscribe(restored);
      emitWatchChange();
      vi.runAllTimers();
      emitWatchChange();
      vi.runAllTimers();
      subscription.unsubscribe();
      expect(restored).toHaveBeenCalledExactlyOnceWith({ PORT: '4100' }, 'watch');
      expect(reloader.current().PORT).toBe('4100');
      expect(service.get('PORT')).toBe('4100');
      expect(await container.resolve(ConfigService)).toBe(service);
    } finally {
      manager.onModuleDestroy();
    }

    expect(watchCallbacks.size).toBe(0);

    writeFileSync(envPath, 'PORT=4200\n');
    emitWatchChange();

    expect(service.get('PORT')).toBe('4100');
  });

  it('reconciles a pre-watch file change when a successful manual listener bootstraps watching', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, 'PORT=1000\n');
    const container = new Container();
    container.register(...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], watch: true })));
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    const service = await container.resolve(ConfigService);
    reloader.subscribe((snapshot, reason) => {
      expect(snapshot.PORT).toBe('2500');
      expect(reason).toBe('manual');
      writeFileSync(envPath, 'PORT=3000\n');
      manager.onApplicationBootstrap();
    });
    writeFileSync(envPath, 'PORT=2500\n');

    const reloaded = reloader.reload();

    expect(service.get('PORT')).toBe('3000');
    expect(reloader.current().PORT).toBe('3000');
    expect(reloaded.PORT).toBe('3000');
    expect(watchCallbacks.size).toBe(1);
  });

  it('retries the same file bytes when a failed manual listener bootstraps watching', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, 'PORT=1000\n');
    const container = new Container();
    container.register(...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], watch: true })));
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    const service = await container.resolve(ConfigService);
    writeFileSync(envPath, 'PORT=2000\n');
    expect(reloader.reload().PORT).toBe('2000');
    expect(watchCallbacks.size).toBe(0);
    const failure = new Error('manual reload listener failed');
    const subscription = reloader.subscribe(() => {
      manager.onApplicationBootstrap();
      throw failure;
    });

    writeFileSync(envPath, 'PORT=3000\n');
    expect(() => reloader.reload()).toThrow(expect.toSatisfy((error: unknown) => error === failure));
    subscription.unsubscribe();
    expect(reloader.current().PORT).toBe('2000');
    expect(service.get('PORT')).toBe('2000');
    expect(watchCallbacks.size).toBe(1);

    const observed = vi.fn();
    reloader.subscribe(observed);
    emitWatchChange();
    vi.runAllTimers();
    expect(observed).toHaveBeenCalledExactlyOnceWith({ PORT: '3000' }, 'watch');
    expect(reloader.current().PORT).toBe('3000');
    expect(service.get('PORT')).toBe('3000');
  });

  it('reports a deferred bootstrap parser failure without failing the committed manual reload', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '1000');
    const failure = new Error('deferred bootstrap parser failed');
    const onReloadError = vi.fn();
    const container = new Container();
    container.register(
      ...extractProviders(
        ConfigModule.forRoot({
          envFilePaths: [envPath],
          watch: true,
          onReloadError,
          parse(content) {
            if (content === 'bad') {
              throw failure;
            }
            return { PORT: content };
          },
        }),
      ),
    );
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    const service = await container.resolve(ConfigService);
    const errors = vi.fn();
    reloader.subscribeError(errors);
    const subscription = reloader.subscribe(() => {
      writeFileSync(envPath, 'bad');
      manager.onApplicationBootstrap();
      emitWatchChange();
    });
    writeFileSync(envPath, '2500');

    let reloaded: ConfigDictionary | undefined;
    expect(() => {
      reloaded = reloader.reload();
    }).not.toThrow();
    subscription.unsubscribe();
    expect(reloaded?.PORT).toBe('2500');
    expect(reloader.current().PORT).toBe('2500');
    expect(service.get('PORT')).toBe('2500');
    expect(watchCallbacks.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await Promise.resolve();
    for (const report of [onReloadError, errors]) {
      expect(report).toHaveBeenCalledExactlyOnceWith(failure, 'watch');
      expect(report.mock.calls[0]?.[0]).toBe(failure);
    }

    writeFileSync(envPath, '3000');
    manager.onApplicationBootstrap();
    manager.onApplicationBootstrap();
    expect(watchCallbacks.size).toBe(1);
    expect(reloader.current().PORT).toBe('3000');
    expect(service.get('PORT')).toBe('3000');
  });

  it('keeps the initial watched bytes after the first manual reload fails during bootstrap reentry', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '1000');
    const parse = vi.fn((content: string) => {
      if (content === '1000') {
        writeFileSync(envPath, '2000');
      }
      return { PORT: content };
    });
    const container = new Container();
    container.register(...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], watch: true, parse })));
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    const service = await container.resolve(ConfigService);
    expect(readEnvFile).toHaveBeenCalledExactlyOnceWith(envPath);
    expect(parse).toHaveBeenCalledExactlyOnceWith('1000');
    const failure = new Error('first manual listener failed');
    const subscription = reloader.subscribe(() => {
      manager.onApplicationBootstrap();
      throw failure;
    });
    expect(() => reloader.reload()).toThrow(expect.toSatisfy((error: unknown) => error === failure));
    subscription.unsubscribe();
    expect(watchCallbacks.size).toBe(1);
    expect(reloader.current().PORT).toBe('1000');
    expect(service.get('PORT')).toBe('1000');
    const observed = vi.fn();
    reloader.subscribe(observed);
    parse.mockClear();

    writeFileSync(envPath, '1000');
    emitWatchChange();
    vi.runAllTimers();

    expect(parse).not.toHaveBeenCalled();
    expect(observed).not.toHaveBeenCalled();
    writeFileSync(envPath, '2000');
    emitWatchChange();
    vi.runAllTimers();
    expect(observed).toHaveBeenCalledExactlyOnceWith({ PORT: '2000' }, 'watch');
    expect(reloader.current().PORT).toBe('2000');
    expect(service.get('PORT')).toBe('2000');
  });

  it('loads and reloads injected config without hashing when watching is disabled', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, 'PORT=1000');
    const container = new Container();
    container.register(...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], watch: false })));
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    writeFileSync(envPath, 'PORT=2000');

    expect(manager.reload().PORT).toBe('2000');
    expect(readEnvFile.mock.calls).toEqual([[envPath], [envPath]]);
    expect(processWithGetBuiltinModule.getBuiltinModule).not.toHaveBeenCalledWith('node:crypto');
  });

  it('applies a parser-requested manual reload after the bootstrap snapshot', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '1000');
    const container = new Container();
    container.register(
      ...extractProviders(
        ConfigModule.forRoot({
          envFilePaths: [envPath],
          watch: true,
          parse(content) {
            if (content === '2000') {
              writeFileSync(envPath, '3000');
              activeManager?.reload();
            }
            return { PORT: content };
          },
        }),
      ),
    );
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const service = await container.resolve(ConfigService);
    const observed = vi.fn();
    manager.subscribe(observed);

    writeFileSync(envPath, '2000');
    manager.onApplicationBootstrap();

    expect(service.get('PORT')).toBe('3000');
    expect(manager.current().PORT).toBe('3000');
    expect(watchCallbacks.size).toBe(1);
    emitWatchChange();
    vi.runAllTimers();
    expect(observed).toHaveBeenCalledExactlyOnceWith({ PORT: '3000' }, 'manual');
  });

  it('reports a queued manual parser failure without failing the committed bootstrap', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '1000');
    const failure = new Error('queued manual parser failed');
    const parse = vi.fn((content: string) => {
      if (content === '2000' && activeManager) {
        writeFileSync(envPath, 'bad');
        activeManager.reload();
      }
      if (content === 'bad') {
        throw failure;
      }
      return { PORT: content };
    });
    const onReloadError = vi.fn();
    const container = new Container();
    container.register(
      ...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], watch: true, parse, onReloadError })),
    );
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const service = await container.resolve(ConfigService);
    const errors = vi.fn();
    const observed = vi.fn();
    manager.subscribeError(errors);
    manager.subscribe(observed);
    writeFileSync(envPath, '2000');

    expect(() => manager.onApplicationBootstrap()).not.toThrow();
    expect(manager.current().PORT).toBe('2000');
    expect(service.get('PORT')).toBe('2000');
    expect(watchCallbacks.size).toBe(1);
    await Promise.resolve();
    for (const report of [onReloadError, errors]) {
      expect(report).toHaveBeenCalledExactlyOnceWith(failure, 'manual');
      expect(report.mock.calls[0]?.[0]).toBe(failure);
    }

    parse.mockClear();
    writeFileSync(envPath, '2000');
    emitWatchChange();
    vi.runAllTimers();
    expect(parse).not.toHaveBeenCalled();
    expect(observed).not.toHaveBeenCalled();

    writeFileSync(envPath, '3000');
    emitWatchChange();
    vi.runAllTimers();
    expect(observed).toHaveBeenCalledExactlyOnceWith({ PORT: '3000' }, 'watch');
    expect(manager.current().PORT).toBe('3000');
    expect(service.get('PORT')).toBe('3000');
  });

  it('discards a parser-requested reload when bootstrap cannot acquire the watcher', async () => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '1000');
    const container = new Container();
    container.register(
      ...extractProviders(
        ConfigModule.forRoot({
          envFilePaths: [envPath],
          watch: true,
          parse(content) {
            if (content === '2000') {
              writeFileSync(envPath, '3000');
              activeManager?.reload();
            }
            return { PORT: content };
          },
        }),
      ),
    );
    const manager = await container.resolve(ConfigReloadManager);
    activeManager = manager;
    const service = await container.resolve(ConfigService);
    const observed = vi.fn();
    manager.subscribe(observed);
    const failure = new Error('watch acquisition failed');
    vi.mocked(watch).mockImplementationOnce(() => {
      throw failure;
    });

    writeFileSync(envPath, '2000');
    expect(() => manager.onApplicationBootstrap()).toThrow(expect.toSatisfy((error: unknown) => error === failure));
    expect(service.get('PORT')).toBe('1000');
    expect(manager.current().PORT).toBe('1000');
    expect(watchCallbacks.size).toBe(0);
    expect(observed).not.toHaveBeenCalled();

    manager.onApplicationBootstrap();
    expect(service.get('PORT')).toBe('3000');
    expect(watchCallbacks.size).toBe(1);
    expect(observed).not.toHaveBeenCalled();
  });

  it.each(['close', 'onModuleDestroy'] as const)(
    'does not activate or publish when parse calls %s during bootstrap',
    async (shutdown) => {
      const envPath = join(cwd, '.env');
      writeFileSync(envPath, '4000');
      const container = new Container();
      container.register(
        ...extractProviders(
          ConfigModule.forRoot({
            envFilePaths: [envPath],
            watch: true,
            parse(content) {
              activeManager?.[shutdown]();
              return { PORT: content };
            },
          }),
        ),
      );

      const manager = await container.resolve(ConfigReloadManager);
      const service = await container.resolve(ConfigService);
      activeManager = manager;
      writeFileSync(envPath, '4100');
      manager.onApplicationBootstrap();
      manager.onApplicationBootstrap();

      expect(watchCallbacks.size).toBe(0);
      expect(manager.current().PORT).toBe('4000');
      expect(service.get('PORT')).toBe('4000');
      expect(() => manager.reload()).toThrowError(/after shutdown/);
    },
  );
});
