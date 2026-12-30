import type { Token } from '@fluojs/core';

import { Inject } from '@fluojs/core';
import { ForwardRef, Optional } from '@fluojs/di';
import type { MiddlewareRouteConfig } from '@fluojs/http';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  defineRuntimeClassDiMetadata,
  defineRuntimeFrameworkServiceIdentity,
  defineRuntimeModuleMetadata,
  getRuntimeModuleMetadata,
} from './internal/core-metadata.js';
import {
  clearModuleGraphCompileCacheForTesting,
  compileModuleGraph,
  createModuleGraphCacheKey,
  getModuleGraphCompileCacheSizeForTesting,
  ModuleGraphCompileCache,
} from './module-graph.js';

type MutableRuntimeForwardRef = {
  __forwardRef__: true;
  forwardRef: () => Token;
};

function isMutableRuntimeForwardRef(value: unknown): value is MutableRuntimeForwardRef {
  return typeof value === 'object' && value !== null && '__forwardRef__' in value && value.__forwardRef__ === true;
}

describe('module graph cache-key prerequisites', () => {
  beforeEach(() => {
    clearModuleGraphCompileCacheForTesting();
  });

  it('returns the same key for the same root module and options inputs', () => {
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {});

    expect(createModuleGraphCacheKey(AppModule)).toBe(createModuleGraphCacheKey(AppModule));
  });

  it('changes when runtime providers change', () => {
    class Logger {}
    class Metrics {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {});

    const loggerKey = createModuleGraphCacheKey(AppModule, { providers: [Logger] });
    const metricsKey = createModuleGraphCacheKey(AppModule, { providers: [Metrics] });

    expect(metricsKey).not.toBe(loggerKey);
  });

  it('changes when validation tokens change', () => {
    const FIRST_TOKEN = Symbol('first-validation-token');
    const SECOND_TOKEN = Symbol('second-validation-token');

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {});

    const firstKey = createModuleGraphCacheKey(AppModule, { validationTokens: [FIRST_TOKEN] });
    const secondKey = createModuleGraphCacheKey(AppModule, { validationTokens: [SECOND_TOKEN] });

    expect(secondKey).not.toBe(firstKey);
  });

  it('cache key: single and multi aliases for the same target have distinct identities (#4017)', () => {
    class Plugin {}
    class AppModule {}
    const token = Symbol('plugins');
    defineRuntimeModuleMetadata(AppModule, { providers: [Plugin] });
    const singleKey = createModuleGraphCacheKey(AppModule, {
      providers: [{ provide: token, useExisting: Plugin }],
    });

    const multiKey = createModuleGraphCacheKey(AppModule, {
      providers: [{ provide: token, useExisting: Plugin, multi: true }],
    });

    expect(multiKey).not.toBe(singleKey);
  });

  it('changes when module replacements change', () => {
    class RealModule {}
    class FirstReplacementModule {}
    class SecondReplacementModule {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      imports: [RealModule],
    });
    defineRuntimeModuleMetadata(RealModule, {});
    defineRuntimeModuleMetadata(FirstReplacementModule, {});
    defineRuntimeModuleMetadata(SecondReplacementModule, {});

    const firstKey = createModuleGraphCacheKey(AppModule, {
      moduleReplacements: new Map([[RealModule, FirstReplacementModule]]),
    });
    const secondKey = createModuleGraphCacheKey(AppModule, {
      moduleReplacements: new Map([[RealModule, SecondReplacementModule]]),
    });

    expect(secondKey).not.toBe(firstKey);
  });

  it('includes the compile algorithm version in the cache key', () => {
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {});

    expect(createModuleGraphCacheKey(AppModule)).toContain('algorithm:3');
  });

  it('changes when module metadata changes', () => {
    class Logger {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {});
    const emptyKey = createModuleGraphCacheKey(AppModule);

    defineRuntimeModuleMetadata(AppModule, {
      providers: [Logger],
    });

    expect(createModuleGraphCacheKey(AppModule)).not.toBe(emptyKey);
  });

  it('changes when class-DI metadata changes', () => {
    class Logger {}

    @Inject(Logger)
    class AppService {
      constructor(readonly logger: Logger) {}
    }

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [Logger, AppService],
    });
    const initialKey = createModuleGraphCacheKey(AppModule);

    defineRuntimeClassDiMetadata(AppService, {
      scope: 'request',
    });

    expect(createModuleGraphCacheKey(AppModule)).not.toBe(initialKey);
  });

  it('keeps compatible copied service classes subject to normal module export visibility', () => {
    class OwnerService {}
    class ConsumerService {
      constructor(readonly owner: ConsumerServiceCopy) {}
    }
    class ConsumerServiceCopy {}

    defineRuntimeFrameworkServiceIdentity(OwnerService, {
      id: '@fluojs/test/module-service',
      version: 1,
    });
    defineRuntimeFrameworkServiceIdentity(ConsumerServiceCopy, {
      id: '@fluojs/test/module-service',
      version: 1,
    });
    defineRuntimeClassDiMetadata(ConsumerService, {
      inject: [ConsumerServiceCopy],
    });

    class OwnerModule {}
    class ConsumerModule {}
    class HiddenConsumerModule {}

    defineRuntimeModuleMetadata(OwnerModule, {
      exports: [OwnerService],
      providers: [OwnerService],
    });
    defineRuntimeModuleMetadata(ConsumerModule, {
      imports: [OwnerModule],
      providers: [ConsumerService],
    });
    defineRuntimeModuleMetadata(HiddenConsumerModule, {
      providers: [ConsumerService],
    });

    expect(() => compileModuleGraph(ConsumerModule)).not.toThrow();
    expect(() => compileModuleGraph(HiddenConsumerModule)).toThrow('not local, not exported by an imported module');
  });

  it('does not cache failed module graph compilation as a successful reusable result', () => {
    class MissingDependency {}

    @Inject(MissingDependency)
    class AppService {
      constructor(readonly missingDependency: MissingDependency) {}
    }

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [AppService],
    });

    const compileAndStore = () => {
      compileModuleGraph(AppModule, { moduleGraphCache: true });
    };

    expect(compileAndStore).toThrow('not local, not exported by an imported module');
    expect(getModuleGraphCompileCacheSizeForTesting()).toBe(0);
  });

  it('keeps cached module graph snapshots isolated from returned result mutations', () => {
    class Logger {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [Logger],
      exports: [Logger],
    });

    const firstCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    firstCompile[0]?.providerTokens.clear();
    firstCompile[0]?.exportedTokens.clear();
    firstCompile[0]?.definition.providers?.splice(0);

    const secondCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });

    expect(secondCompile[0]?.providerTokens.has(Logger)).toBe(true);
    expect(secondCompile[0]?.exportedTokens.has(Logger)).toBe(true);
    expect(secondCompile[0]?.definition.providers).toEqual([Logger]);
  });

  it('keeps cached provider descriptors and nested inject wrappers isolated from returned result mutations', () => {
    class Logger {}
    class Metrics {}
    class MissingDependency {}
    const SERVICE_TOKEN = Symbol('service-token');
    const POISONED_TOKEN = Symbol('poisoned-token');
    const createService = (logger: Logger) => ({ logger });

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [
        Logger,
        Metrics,
        {
          provide: SERVICE_TOKEN,
          inject: [ForwardRef.create(() => Logger), Optional.create(Metrics)],
          useFactory: createService,
        },
      ],
    });

    const firstCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const factoryProvider = firstCompile[0]?.definition.providers?.[2];
    if (
      typeof factoryProvider === 'function' ||
      factoryProvider === undefined ||
      !('useFactory' in factoryProvider) ||
      factoryProvider.inject === undefined
    ) {
      expect.unreachable('expected a factory provider with explicit inject metadata');
    }

    const poisonedReplacement = ForwardRef.create(() => MissingDependency);
    expect(Object.isFrozen(poisonedReplacement)).toBe(true);
    expect(Reflect.set(poisonedReplacement, 'forwardRef', () => Logger)).toBe(false);
    expect(poisonedReplacement.forwardRef()).toBe(MissingDependency);

    factoryProvider.provide = POISONED_TOKEN;
    factoryProvider.inject.splice(0, factoryProvider.inject.length, poisonedReplacement);
    const poisonedWrapper = factoryProvider.inject[0];
    if (isMutableRuntimeForwardRef(poisonedWrapper)) {
      expect(Object.isFrozen(poisonedWrapper)).toBe(true);
      expect(Reflect.set(poisonedWrapper, 'forwardRef', () => Logger)).toBe(false);
      expect(poisonedWrapper.forwardRef()).toBe(MissingDependency);
    }

    const secondCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const cachedFactoryProvider = secondCompile[0]?.definition.providers?.[2];
    if (
      typeof cachedFactoryProvider === 'function' ||
      cachedFactoryProvider === undefined ||
      !('useFactory' in cachedFactoryProvider) ||
      cachedFactoryProvider.inject === undefined
    ) {
      expect.unreachable('expected a cached factory provider with explicit inject metadata');
    }

    expect(cachedFactoryProvider.provide).toBe(SERVICE_TOKEN);
    expect(cachedFactoryProvider.inject).toHaveLength(2);
    const firstWrapper = cachedFactoryProvider.inject[0];
    if (typeof firstWrapper === 'object' && firstWrapper !== null && '__forwardRef__' in firstWrapper) {
      expect(firstWrapper.__forwardRef__).toBe(true);
      expect(firstWrapper.forwardRef()).toBe(Logger);
    } else {
      expect.unreachable('expected the first cached dependency to remain a forwardRef wrapper');
    }
    expect(cachedFactoryProvider.inject[1]).toEqual(Optional.create(Metrics));
  });

  it('keeps cached useValue payload snapshots isolated from returned result mutations', () => {
    const CONFIG_TOKEN = Symbol('config-token');
    const originalConfig = {
      nested: {
        flag: 'safe',
      },
      list: ['first'],
    };

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [
        {
          provide: CONFIG_TOKEN,
          useValue: originalConfig,
        },
      ],
    });

    const firstCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const configProvider = firstCompile[0]?.definition.providers?.[0];
    if (typeof configProvider === 'function' || configProvider === undefined || !('useValue' in configProvider)) {
      expect.unreachable('expected a value provider with nested configuration');
    }

    const returnedConfig = configProvider.useValue as typeof originalConfig;
    returnedConfig.nested.flag = 'poisoned';
    returnedConfig.list.push('poisoned');

    const secondCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const cachedConfigProvider = secondCompile[0]?.definition.providers?.[0];
    if (
      typeof cachedConfigProvider === 'function' ||
      cachedConfigProvider === undefined ||
      !('useValue' in cachedConfigProvider)
    ) {
      expect.unreachable('expected a cached value provider with nested configuration');
    }

    expect(cachedConfigProvider.useValue).toEqual({
      nested: {
        flag: 'safe',
      },
      list: ['first'],
    });
  });

  it('keeps cached middleware route descriptors isolated from returned result mutations', () => {
    class AuditMiddleware {
      handle() {}
    }
    const routeConfig: MiddlewareRouteConfig = {
      middleware: AuditMiddleware,
      routes: ['/safe'],
    };

    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      middleware: [routeConfig],
    });

    const firstCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const returnedRouteConfig = firstCompile[0]?.definition.middleware?.[0];
    if (typeof returnedRouteConfig !== 'object' || returnedRouteConfig === null || !('routes' in returnedRouteConfig)) {
      expect.unreachable('expected a middleware route config descriptor');
    }

    returnedRouteConfig.routes.splice(0, returnedRouteConfig.routes.length, '/poisoned');

    const secondCompile = compileModuleGraph(AppModule, { moduleGraphCache: true });
    const cachedRouteConfig = secondCompile[0]?.definition.middleware?.[0];
    if (typeof cachedRouteConfig !== 'object' || cachedRouteConfig === null || !('routes' in cachedRouteConfig)) {
      expect.unreachable('expected a cached middleware route config descriptor');
    }

    expect(cachedRouteConfig.routes).toEqual(['/safe']);
  });

  it('keeps the module graph cache opt-in', () => {
    class Logger {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, {
      providers: [Logger],
    });

    const firstCompile = compileModuleGraph(AppModule);
    firstCompile[0]?.providerTokens.clear();

    expect(getModuleGraphCompileCacheSizeForTesting()).toBe(0);

    compileModuleGraph(AppModule, { moduleGraphCache: true });

    expect(getModuleGraphCompileCacheSizeForTesting()).toBe(1);
    expect(compileModuleGraph(AppModule)[0]?.providerTokens.has(Logger)).toBe(true);
  });

  it('bounds dynamic module identities and releases an owned cache on disposal', () => {
    const cache = new ModuleGraphCompileCache(2);
    const dynamicModules = Array.from({ length: 3 }, () => {
      class DynamicModule {}
      defineRuntimeModuleMetadata(DynamicModule, {});
      return DynamicModule;
    });

    for (const dynamicModule of dynamicModules) {
      compileModuleGraph(dynamicModule, { moduleGraphCache: cache });
    }

    expect(cache.size).toBe(2);

    cache.dispose();

    expect(cache.size).toBe(0);
  });

  it('accepts a compatible query-isolated caller-owned cache without sharing snapshots', async () => {
    const copyA = await import(`${new URL('./module-graph.ts', import.meta.url).href}?cache-copy-a`);
    const copyB = await import(`${new URL('./module-graph.ts', import.meta.url).href}?cache-copy-b`);
    class Logger {}
    class AppModule {}
    defineRuntimeModuleMetadata(AppModule, { providers: [Logger] });
    const cache = new copyA.ModuleGraphCompileCache(2);

    const first = copyB.compileModuleGraph(AppModule, { moduleGraphCache: cache });
    first[0]?.providerTokens.clear();
    const second = copyB.compileModuleGraph(AppModule, { moduleGraphCache: cache });

    expect(cache).not.toBeInstanceOf(ModuleGraphCompileCache);
    expect(cache.size).toBe(1);
    expect(second[0]?.providerTokens.has(Logger)).toBe(true);

    cache.dispose();
    copyB.compileModuleGraph(AppModule, { moduleGraphCache: cache });
    expect(cache.size).toBe(0);
  });

  it('compiles replacement metadata under the original logical module identity', () => {
    class RealService {
      value() {
        return 'real';
      }
    }

    class FakeService {
      value() {
        return 'fake';
      }
    }

    class RealModule {}
    class FakeModule {}
    class FeatureModule {}
    class AppModule {}

    defineRuntimeModuleMetadata(RealModule, {
      providers: [RealService],
      exports: [RealService],
    });
    defineRuntimeModuleMetadata(FakeModule, {
      providers: [{ provide: RealService, useClass: FakeService }],
      exports: [RealService],
    });
    defineRuntimeModuleMetadata(FeatureModule, {
      imports: [RealModule],
    });
    defineRuntimeModuleMetadata(AppModule, {
      imports: [FeatureModule],
    });

    const modules = compileModuleGraph(AppModule, {
      moduleReplacements: new Map([[RealModule, FakeModule]]),
    });
    const moduleTypes = modules.map((compiledModule) => compiledModule.type);
    const featureModule = modules.find((compiledModule) => compiledModule.type === FeatureModule);
    const realModule = modules.find((compiledModule) => compiledModule.type === RealModule);

    expect(moduleTypes).toContain(RealModule);
    expect(moduleTypes).not.toContain(FakeModule);
    expect(featureModule?.definition.imports).toEqual([RealModule]);
    expect(realModule?.definition.providers).toEqual([{ provide: RealService, useClass: FakeService }]);
    expect(realModule?.providerTokens.has(RealService)).toBe(true);
  });

  it('does not mutate module metadata while applying replacements', () => {
    class RealService {}
    class FakeService {}
    class RealModule {}
    class FakeModule {}
    class FeatureModule {}
    class AppModule {}

    defineRuntimeModuleMetadata(RealModule, {
      providers: [RealService],
      exports: [RealService],
    });
    defineRuntimeModuleMetadata(FakeModule, {
      providers: [{ provide: RealService, useClass: FakeService }],
      exports: [RealService],
    });
    defineRuntimeModuleMetadata(FeatureModule, {
      imports: [RealModule],
    });
    defineRuntimeModuleMetadata(AppModule, {
      imports: [FeatureModule],
    });

    compileModuleGraph(AppModule, {
      moduleReplacements: new Map([[RealModule, FakeModule]]),
    });

    expect(getRuntimeModuleMetadata(RealModule).providers).toEqual([RealService]);
    expect(getRuntimeModuleMetadata(FeatureModule).imports).toEqual([RealModule]);
    expect(getRuntimeModuleMetadata(AppModule).imports).toEqual([FeatureModule]);
  });

  it('validates replacement cycles before compiling replacement metadata', () => {
    class FirstModule {}
    class SecondModule {}
    class AppModule {}
    defineRuntimeModuleMetadata(FirstModule, {});
    defineRuntimeModuleMetadata(SecondModule, {});
    defineRuntimeModuleMetadata(AppModule, {
      imports: [FirstModule],
    });

    expect(() =>
      compileModuleGraph(AppModule, {
        moduleReplacements: new Map([
          [FirstModule, SecondModule],
          [SecondModule, FirstModule],
        ]),
      }),
    ).toThrow('Circular module replacement detected: FirstModule -> SecondModule -> FirstModule.');
  });

  it('validates import cycles introduced by replacement metadata under logical identities', () => {
    class RealModule {}
    class FakeModule {}
    class FeatureModule {}
    class AppModule {}
    defineRuntimeModuleMetadata(RealModule, {});
    defineRuntimeModuleMetadata(FakeModule, {
      imports: [FeatureModule],
    });
    defineRuntimeModuleMetadata(FeatureModule, {
      imports: [RealModule],
    });
    defineRuntimeModuleMetadata(AppModule, {
      imports: [FeatureModule],
    });

    expect(() =>
      compileModuleGraph(AppModule, {
        moduleReplacements: new Map([[RealModule, FakeModule]]),
      }),
    ).toThrow('Circular module import detected for FeatureModule.');
  });
});
