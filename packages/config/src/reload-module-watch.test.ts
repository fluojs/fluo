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

  vi.spyOn(processWithGetBuiltinModule as typeof process & { getBuiltinModule: typeof process.getBuiltinModule }, 'getBuiltinModule').mockImplementation(implementation);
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

function emitWatchChange(): void {
  for (const callback of [...watchCallbacks]) {
    callback();
  }
}

function extractProviders(moduleRef: new () => unknown): Provider[] {
  return (getModuleMetadata(moduleRef)?.providers ?? []) as Provider[];
}

async function expectWatchReload(reloader: ConfigReloader, trigger: () => void, predicate: (snapshot: ConfigDictionary, reason: string) => boolean): Promise<void> {
  const signal = new Promise<void>((resolve) => {
    const subscription = reloader.subscribe((snapshot, reason) => { if (predicate(snapshot, reason)) { subscription.unsubscribe(); resolve(); } });
  });
  trigger();
  await vi.runOnlyPendingTimersAsync();
  await signal;
}


beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'fluo-config-reload-module-watch-'));
  activeManager = undefined;
  watchCallbacks.clear();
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
    container.register(...extractProviders(ConfigModule.forRoot({
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    })));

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

      await expectWatchReload(manager, emitWatchChange, (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100');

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

  it.each(['close', 'onModuleDestroy'] as const)('does not activate or publish when parse calls %s during bootstrap', async (shutdown) => {
    const envPath = join(cwd, '.env');
    writeFileSync(envPath, '4000');
    const container = new Container();
    container.register(...extractProviders(ConfigModule.forRoot({
      envFilePaths: [envPath],
      watch: true,
      parse(content) {
        activeManager?.[shutdown]();
        return { PORT: content };
      },
    })));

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
  });
});
