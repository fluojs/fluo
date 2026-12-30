/// <reference lib="esnext.disposable" />

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Constructor } from '@fluojs/core';
import { getModuleMetadata } from '@fluojs/core/internal';
import { Container, type Provider } from '@fluojs/di';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_RELOADER, ConfigModule } from './module.js';
import { ConfigService } from './service.js';
import type { ConfigDictionary, ConfigModuleOptions, ConfigReloader, ConfigReloadReason } from './types.js';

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

function emitWatchChange(): void {
  for (const callback of [...watchCallbacks]) {
    callback();
  }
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

type ConfigProvider = { provide?: unknown; useFactory?: () => unknown; useValue?: unknown };
type WatchManagerConstructor = new (
  config: ConfigService,
  options: ConfigModuleOptions,
) => ConfigReloader & { onApplicationBootstrap(): void; onModuleDestroy(): void };

function moduleProviders(moduleType: Constructor): Provider[] {
  const metadata = getModuleMetadata(moduleType);

  if (!metadata || !Array.isArray(metadata.providers)) {
    throw new Error('ConfigModule did not register providers metadata.');
  }

  return metadata.providers as Provider[];
}

describe('ConfigModule registration', () => {
  it('resolves a compatible copied ConfigService class through the owner module registration', async () => {
    const ownerModule = await import('./module.js');
    const ownerService = await import('./service.js');
    const moduleRef = ownerModule.ConfigModule.forRoot({
      defaults: { PORT: '4100' },
      processEnv: {},
    });

    vi.resetModules();

    const consumerService = await import('./service.js');
    const { Container: ConsumerContainer } = await import('@fluojs/di');
    const container = new ConsumerContainer();
    resources.defer(() => container.dispose());
    container.register(...moduleProviders(moduleRef));

    const owner = await container.resolve(ownerService.ConfigService);
    const injected = await container.resolve(consumerService.ConfigService);

    expect(owner.get('PORT')).toBe('4100');
    expect(injected).toBe(owner);
  });

  it('resolves a compatible copied ConfigService through Test.createTestingModule', async () => {
    const ownerModule = await import('./module.js');
    const ownerService = await import('./service.js');
    const { defineModuleMetadata } = await import('@fluojs/core/internal');
    const configModule = ownerModule.ConfigModule.forRoot({
      defaults: { PORT: '4200' },
      processEnv: {},
    });
    class AppModule {}
    defineModuleMetadata(AppModule, { imports: [configModule] });

    vi.resetModules();

    const consumerService = await import('./service.js');
    const { Test } = await import('@fluojs/testing');
    const testingModule = await Test.createTestingModule({ rootModule: AppModule }).compile();

    try {
      const owner = testingModule.get(ownerService.ConfigService);
      const injected = testingModule.get(consumerService.ConfigService);

      expect(owner.get('PORT')).toBe('4200');
      expect(injected).toBe(owner);
    } finally {
      await testingModule.container.dispose();
    }
  });

  it('applies the registration-time runtime overrides snapshot above lower-precedence sources', async () => {
    const runtimeOverrides = { PORT: '4100' };
    const moduleRef = ConfigModule.forRoot({
      defaults: { PORT: '3000' },
      processEnv: { PORT: '4000' },
      runtimeOverrides,
    });
    const container = new Container();
    resources.defer(() => container.dispose());

    runtimeOverrides.PORT = '4200';
    container.register(...moduleProviders(moduleRef));

    const service = await container.resolve(ConfigService);

    expect(service.get('PORT')).toBe('4100');
  });

  it('owns the injectable manual reload contract without ConfigReloadModule', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-reload-owner-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const moduleRef = ConfigModule.forRoot({
      envFilePaths: [envPath],
      processEnv: {},
    });
    const container = new Container();
    resources.defer(() => container.dispose());

    container.register(...moduleProviders(moduleRef));

    const service = await container.resolve(ConfigService);
    const reloader = await container.resolve<ConfigReloader>(CONFIG_RELOADER);
    resources.defer(() => reloader.close());
    const updates: string[] = [];
    const subscription = reloader.subscribe((snapshot: ConfigDictionary, reason: ConfigReloadReason) => {
      if (reason === 'manual' && typeof snapshot['PORT'] === 'string') {
        updates.push(snapshot['PORT']);
      }
    });
    resources.defer(() => subscription.unsubscribe());

    writeFileSync(envPath, 'PORT=4100\n');

    expect(reloader.reload()['PORT']).toBe('4100');
    expect(service.get('PORT')).toBe('4100');
    expect(updates).toEqual(['4100']);
  });
});

describe('ConfigModule watch mode', () => {
  it('activates watch reloads from ConfigModule.forRoot without replacing ConfigService identity', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fluo-config-module-watch-'));
    resources.defer(() => rmSync(cwd, { recursive: true, force: true }));
    const envPath = join(cwd, '.env.dev');

    writeFileSync(envPath, 'PORT=4000\n');

    const moduleRef = ConfigModule.forRoot({
      envFilePaths: [envPath],
      processEnv: {},
      watch: true,
    });
    const providers = moduleProviders(moduleRef) as Array<ConfigProvider | WatchManagerConstructor>;
    const watchManagerProvider = providers?.find(
      (provider): provider is WatchManagerConstructor =>
        typeof provider === 'function' && provider.name === 'ConfigReloadManager',
    );
    const container = new Container();
    resources.defer(() => container.dispose());

    container.register(...moduleProviders(moduleRef));

    const service = await container.resolve(ConfigService);
    const manager = watchManagerProvider ? await container.resolve(watchManagerProvider) : undefined;

    expect(manager).toBeDefined();
    if (manager === undefined) {
      throw new Error('Expected ConfigReloadManager to be registered.');
    }

    let destroyed = false;
    resources.defer(() => {
      if (!destroyed) manager.onModuleDestroy();
    });
    try {
      expect(service.get('PORT')).toBe('4000');
      expect(await container.resolve(CONFIG_RELOADER)).toBe(manager);
      manager.onApplicationBootstrap();
      manager.onApplicationBootstrap();

      expect(watchCallbacks.size).toBe(1);

      writeFileSync(envPath, 'PORT=4100\n');
      await expectWatchReload(
        manager,
        emitWatchChange,
        (snapshot, reason) => reason === 'watch' && snapshot['PORT'] === '4100',
      );

      expect(service.get('PORT')).toBe('4100');
      expect(watchCallbacks.size).toBe(1);
    } finally {
      manager.onModuleDestroy();
      destroyed = true;
    }

    expect(watchCallbacks.size).toBe(0);
  });
});
