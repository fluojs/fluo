/// <reference lib="esnext.disposable" />

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { getModuleMetadata } from '@fluojs/core/internal';
import { Container, type Provider } from '@fluojs/di';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_RELOADER, ConfigModule, ConfigReloadManager } from './module.js';
import { ConfigService } from './service.js';
import type { ConfigDictionary, ConfigLoadOptions, ConfigReloader, ConfigSchema } from './types.js';

const watchCallbacks = vi.hoisted(() => new Set<() => void>());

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

function emitWatchChange(): void {
  for (const callback of [...watchCallbacks]) {
    callback();
  }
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

async function expectWatchReload(
  reloader: ConfigReloader,
  trigger: () => void,
  predicate: (snapshot: ConfigDictionary, reason: string) => boolean,
): Promise<void> {
  let matched = false;
  const subscription = reloader.subscribe((snapshot, reason) => {
    if (predicate(snapshot, reason)) matched = true;
  });
  try {
    trigger();
    await vi.runOnlyPendingTimersAsync();
    expect(matched, 'expected watch notification before the timer queue drained').toBe(true);
  } finally {
    subscription.unsubscribe();
  }
}

let resources: AsyncDisposableStack;

beforeEach(() => {
  resources = new AsyncDisposableStack();
  vi.useFakeTimers();
  installNodeBuiltinMock();
});

afterEach(async () => {
  try {
    await resources.disposeAsync();
    expect(watchCallbacks.size).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

function extractProviders(moduleRef: new () => unknown): Provider[] {
  return (getModuleMetadata(moduleRef)?.providers ?? []) as Provider[];
}

describe('ConfigReloadManager', () => {
  it('releases the subscription, watcher, container and temp directory after a failed watch assertion', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-failed-watch-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, 'PORT=4000\n');
    const container = new Container();
    resources.defer(() => container.dispose());
    container.register(
      ...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], processEnv: {}, watch: true })),
    );
    const manager = await container.resolve(ConfigReloadManager);
    resources.defer(() => manager.onModuleDestroy());
    const subscription = manager.subscribe(() => {});
    const unsubscribe = vi.spyOn(subscription, 'unsubscribe');
    resources.defer(() => subscription.unsubscribe());
    manager.onApplicationBootstrap();
    expect(watchCallbacks.size).toBe(1);

    await expect(async () => {
      try {
        expect(manager.current()['PORT'], 'controlled watch assertion').toBe('unreachable');
      } finally {
        await resources.disposeAsync();
      }
    }).rejects.toThrow('controlled watch assertion');

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(watchCallbacks.size).toBe(0);
    expect(() => manager.reload()).toThrow('after shutdown');
    expect(() => container.register(ConfigService)).toThrow('disposed');
    expect(existsSync(cwd)).toBe(false);
  });

  it('resolves CONFIG_RELOADER in a production-shaped module graph with ConfigModule', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-module-graph-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const container = new Container();
    resources.defer(() => container.dispose());
    container.register(...extractProviders(ConfigModule.forRoot({ envFilePaths: [envPath], processEnv: {} })));

    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    resources.defer(() => reloader.close());
    expect(await container.resolve(ConfigReloadManager)).toBe(reloader);
    const service = await container.resolve(ConfigService);

    expect(reloader.current()['PORT']).toBe('4000');

    writeFileSync(envPath, 'PORT=4100\n');
    expect(reloader.reload()['PORT']).toBe('4100');
    expect(service.get('PORT')).toBe('4100');
  });

  it('adopts the static load snapshot when creating a standalone manager', () => {
    let validationCalls = 0;
    const schema: ConfigSchema = {
      '~standard': {
        validate(value: unknown) {
          validationCalls += 1;
          return { value: value as ConfigDictionary };
        },
        vendor: 'test',
        version: 1,
      },
    };
    const manager = ConfigReloadManager.create({
      envFilePaths: [],
      processEnv: { PORT: '4000' },
      schema,
    });

    try {
      expect(manager.current()['PORT']).toBe('4000');
      expect(validationCalls).toBe(1);

      manager.reload();

      expect(validationCalls).toBe(2);
    } finally {
      manager.close();
    }
  });

  it('snapshots caller-owned options during ConfigModule registration', () => {
    const options: ConfigLoadOptions = {
      defaults: { nested: { value: 'registered' }, PORT: '4000' },
      processEnv: { PORT: '4100' },
      runtimeOverrides: { FEATURE: 'enabled' },
    };
    const moduleRef = ConfigModule.forRoot(options);

    options.defaults = { nested: { value: 'mutated' }, PORT: '5000' };
    options.processEnv = { PORT: '5100' };
    options.runtimeOverrides = { FEATURE: 'disabled' };

    const providers = getModuleMetadata(moduleRef)?.providers as
      | Array<{ provide?: unknown; useValue?: ConfigLoadOptions; useExisting?: unknown }>
      | undefined;
    const optionsProvider = providers?.find((provider) => provider.useValue !== undefined);
    const reloaderProvider = providers?.find((provider) => provider.provide === CONFIG_RELOADER);
    const snapshot = optionsProvider?.useValue;

    expect(snapshot?.defaults?.['PORT']).toBe('4000');
    expect((snapshot?.defaults?.['nested'] as { value?: unknown } | undefined)?.value).toBe('registered');
    expect(snapshot?.processEnv?.PORT).toBe('4100');
    expect(snapshot?.runtimeOverrides?.['FEATURE']).toBe('enabled');
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(reloaderProvider?.useExisting).toBe(ConfigReloadManager);
  });

  it('reloads the shared ConfigService snapshot without replacing the service identity', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-manager-reload-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const service = new ConfigService<ConfigDictionary>({ PORT: '4000' });
    const manager = new ConfigReloadManager(service, {
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      const updates: string[] = [];
      const subscription = manager.subscribe((snapshot, reason) => {
        if (reason !== 'manual') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }
      });

      try {
        writeFileSync(envPath, 'PORT=4100\n');
        const reloaded = manager.reload();

        expect(reloaded['PORT']).toBe('4100');
        expect(service.get('PORT')).toBe('4100');
        expect(updates).toEqual(['4100']);
      } finally {
        subscription.unsubscribe();
      }
    } finally {
      manager.close();
    }
  });

  it('restores the previous ConfigService snapshot when reload listeners throw', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-manager-rollback-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const service = new ConfigService<ConfigDictionary>({ PORT: '4000' });
    const manager = new ConfigReloadManager(service, {
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      manager.subscribe((_snapshot, reason) => {
        if (reason === 'manual') {
          throw new Error('manager listener failed');
        }
      });

      writeFileSync(envPath, 'PORT=4200\n');

      expect(() => manager.reload()).toThrow('manager listener failed');
      expect(service.get('PORT')).toBe('4000');
      expect(manager.current()['PORT']).toBe('4000');
    } finally {
      manager.close();
    }
  });

  it('serializes nested manager reloads without corrupting the shared service snapshot', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-manager-serialized-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const service = new ConfigService<ConfigDictionary>({ PORT: '4000' });
    const manager = new ConfigReloadManager(service, {
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
    });

    try {
      const updates: string[] = [];
      let requestedNestedReload = false;

      manager.subscribe((snapshot, reason) => {
        if (reason !== 'manual') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }

        if (!requestedNestedReload) {
          requestedNestedReload = true;
          writeFileSync(envPath, 'PORT=4300\n');
          manager.reload();
        }
      });

      writeFileSync(envPath, 'PORT=4200\n');
      const reloaded = manager.reload();

      expect(reloaded['PORT']).toBe('4300');
      expect(service.get('PORT')).toBe('4300');
      expect(manager.current()['PORT']).toBe('4300');
      expect(updates).toEqual(['4200', '4300']);
    } finally {
      manager.close();
    }
  });

  it('starts watch reloads on application bootstrap and closes watchers during module shutdown', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-module-watch-lifecycle-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const service = new ConfigService<ConfigDictionary>({ PORT: '4000' });
    const manager = new ConfigReloadManager(service, {
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    resources.defer(() => manager.close());
    try {
      const updates: string[] = [];
      manager.subscribe((snapshot, reason) => {
        if (reason !== 'watch') {
          return;
        }

        const port = snapshot['PORT'];
        if (typeof port === 'string') {
          updates.push(port);
        }
      });

      manager.onApplicationBootstrap();
      expect(watchCallbacks.size).toBe(1);

      writeFileSync(envPath, 'PORT=4100\n');
      await expectWatchReload(
        manager,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100',
      );

      expect(service.get('PORT')).toBe('4100');

      manager.onModuleDestroy();
      expect(watchCallbacks.size).toBe(0);

      writeFileSync(envPath, 'PORT=4200\n');
      emitWatchChange();

      expect(updates).toEqual(['4100']);
      expect(service.get('PORT')).toBe('4100');
    } finally {
      manager.close();
    }
  });

  it('keeps manager shutdown terminal for reload, subscription, and watcher recreation paths', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-manager-terminal-shutdown-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const service = new ConfigService<ConfigDictionary>({ PORT: '4000' });
    const manager = new ConfigReloadManager(service, {
      cwd,
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });

    let destroyed = false;
    resources.defer(() => {
      if (!destroyed) manager.close();
    });
    manager.onApplicationBootstrap();
    expect(watchCallbacks.size).toBe(1);

    manager.onModuleDestroy();
    destroyed = true;
    expect(watchCallbacks.size).toBe(0);

    writeFileSync(envPath, 'PORT=4100\n');

    expect(() => manager.reload()).toThrow('Config reload manager cannot reload after shutdown has started.');
    expect(() => manager.subscribe(() => {})).toThrow(
      'Config reload manager cannot subscribe after shutdown has started.',
    );
    expect(() => manager.subscribeError(() => {})).toThrow(
      'Config reload manager cannot subscribeError after shutdown has started.',
    );

    manager.onApplicationBootstrap();

    expect(watchCallbacks.size).toBe(0);
    expect(service.get('PORT')).toBe('4000');
    expect(manager.current()['PORT']).toBe('4000');

    expect(() => manager.close()).not.toThrow();
    expect(watchCallbacks.size).toBe(0);
  });
});
