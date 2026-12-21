import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  CacheAsyncModuleOptions,
  CacheEvictDecoratorValue,
  CacheEvictFactory,
  CacheKeyDecoratorValue,
  CacheKeyFactory,
  CacheKeyStrategy,
  CacheManagerPlatformStatusSnapshot,
  CacheManagerStatusAdapterInput,
  CacheManagerStoreKind,
  CacheManagerStoreOwnershipMode,
  CacheModuleOptions,
  CacheObservation,
  CacheObserver,
  CacheStore,
  CacheTtlJitterMode,
  CacheTtlJitterOptions,
  PrincipalScopeResolver,
  RedisCacheOptions,
  RedisCompatibleClient,
  RedisStoreOptions,
} from './index.js';
import * as cacheManagerPublicApi from './index.js';
import { CacheModule } from './index.js';

type ReadCacheObservation = Extract<
  CacheObservation,
  { readonly operation: 'get' | 'remember' }
>;
type WriteCacheObservation = Extract<
  CacheObservation,
  { readonly operation: 'set' | 'del' | 'reset' | 'close' }
>;

type RootCacheKeyStrategy =
  | 'route'
  | 'route+query'
  | ((context: Parameters<CacheKeyFactory>[0]) => string);

class CacheSettingsService {
  readonly ttlSeconds = 60;
}

describe('@fluojs/cache-manager public API surface', () => {
  it('keeps documented supported root-barrel exports', () => {
    expect(cacheManagerPublicApi).toHaveProperty('CacheModule');
    expect(cacheManagerPublicApi).not.toHaveProperty('createCacheProviders');
    expect(cacheManagerPublicApi).toHaveProperty('CacheService');
    expect(cacheManagerPublicApi).toHaveProperty('CacheInterceptor');
    expect(cacheManagerPublicApi).toHaveProperty('CacheKey');
    expect(cacheManagerPublicApi).toHaveProperty('CacheTTL');
    expect(cacheManagerPublicApi).toHaveProperty('CacheEvict');
    expect(cacheManagerPublicApi).toHaveProperty('MemoryStore');
    expect(cacheManagerPublicApi).toHaveProperty('RedisStore');
    expect(cacheManagerPublicApi).toHaveProperty('createCacheManagerPlatformStatusSnapshot');
    expect(cacheManagerPublicApi).toHaveProperty('createCacheManagerPlatformDiagnosticIssues');
    expect(cacheManagerPublicApi).toHaveProperty('CACHE_OPTIONS');
    expect(cacheManagerPublicApi).toHaveProperty('CACHE_STORE');
  });

  it('does not expose removed compatibility aliases', () => {
    expect(cacheManagerPublicApi).not.toHaveProperty('createCacheModule');
    expect(cacheManagerPublicApi).not.toHaveProperty('CACHE_MANAGER');
    expect(cacheManagerPublicApi).not.toHaveProperty('CACHE_INTERCEPTOR');
  });

  it('keeps documented root-barrel type exports available', () => {
    expectTypeOf<CacheStore>().toHaveProperty('get');
    expectTypeOf<CacheStore>().toHaveProperty('set');
    expectTypeOf<CacheModuleOptions>().toHaveProperty('store');
    expectTypeOf<CacheModuleOptions>().toHaveProperty('httpKeyStrategy');
    expectTypeOf<CacheModuleOptions>().toHaveProperty('ttlJitter');
    expectTypeOf<CacheModuleOptions['rememberCacheErrors']>().toEqualTypeOf<'throw' | 'bypass' | undefined>();
    expectTypeOf<CacheAsyncModuleOptions['useFactory']>().toEqualTypeOf<
      (...dependencies: never[]) => CacheModuleOptions | Promise<CacheModuleOptions>
    >();
    expectTypeOf<CacheTtlJitterOptions>().toHaveProperty('ratio');
    expectTypeOf<CacheTtlJitterMode>().toEqualTypeOf<'symmetric' | 'shorten' | 'lengthen'>();
    expectTypeOf<CacheAsyncModuleOptions>().toHaveProperty('useFactory');
    expectTypeOf<CacheAsyncModuleOptions>().toHaveProperty('inject');
    expectTypeOf<CacheAsyncModuleOptions>().toHaveProperty('global');
    expectTypeOf<CacheModuleOptions>().toHaveProperty('observer');
    expectTypeOf<CacheObserver>().toHaveProperty('onCacheOperation');
    expectTypeOf<CacheObservation>().toHaveProperty('operation');
    expectTypeOf<CacheObservation>().toHaveProperty('outcome');
    expectTypeOf<CacheObservation>().toHaveProperty('durationMs');
    expectTypeOf<ReadCacheObservation['outcome']>().toEqualTypeOf<'hit' | 'miss' | 'error'>();
    expectTypeOf<WriteCacheObservation['outcome']>().toEqualTypeOf<'success' | 'error'>();
    expectTypeOf<RedisCacheOptions>().toHaveProperty('clientName');
    expectTypeOf<RedisCompatibleClient>().toHaveProperty('scan');
    expectTypeOf<RedisStoreOptions>().toHaveProperty('keyPrefix');
    expectTypeOf<CacheKeyFactory>().toBeFunction();
    expectTypeOf<CacheEvictFactory>().toBeFunction();
    expectTypeOf<PrincipalScopeResolver>().toBeFunction();
    expectTypeOf<CacheKeyDecoratorValue>().toEqualTypeOf<string | CacheKeyFactory>();
    expectTypeOf<CacheEvictDecoratorValue>().toEqualTypeOf<
      string | readonly string[] | CacheEvictFactory
    >();
    expectTypeOf<CacheKeyStrategy>().toEqualTypeOf<RootCacheKeyStrategy>();
    expectTypeOf<CacheManagerPlatformStatusSnapshot>().toHaveProperty('readiness');
    expectTypeOf<CacheManagerStatusAdapterInput>().toHaveProperty('storeKind');
    expectTypeOf<CacheManagerStoreKind>().toEqualTypeOf<'memory' | 'redis' | 'custom'>();
    expectTypeOf<CacheManagerStoreOwnershipMode>().toEqualTypeOf<'framework' | 'external'>();
  });

  it('accepts a typed injected async factory from the public root', () => {
    const module = CacheModule.forRootAsync({
      inject: [CacheSettingsService],
      useFactory: (settings: CacheSettingsService) => ({
        store: 'memory',
        ttl: settings.ttlSeconds,
      }),
    });

    expect(module).toBeDefined();
  });

  it('accepts a prepared CacheModuleOptions value from the public root', () => {
    const preparedOptions: CacheModuleOptions = {
      store: 'memory',
      ttl: 60,
      rememberCacheErrors: 'bypass',
    };
    const module = CacheModule.forRootAsync({
      useFactory: () => preparedOptions,
    });

    expect(module).toBeDefined();
  });

  it('keeps normalized module configuration internal to module assembly', () => {
    const indexSource = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');

    expect(indexSource).not.toContain("export * from './types.js'");
    expect(indexSource).not.toContain('NormalizedCacheModuleOptions');
    expect(indexSource).not.toContain('NormalizedCacheTtlJitterOptions');
  });

  it.each([
    { internalType: 'NormalizedCacheModuleOptions', diagnosticCode: 2305 },
    { internalType: 'NormalizedCacheTtlJitterOptions', diagnosticCode: 2724 },
  ])(
    'rejects a declaration consumer importing $internalType from the package root',
    ({ internalType, diagnosticCode }) => {
      const packageRoot = fileURLToPath(new URL('..', import.meta.url));
      const declaration = join(packageRoot, 'dist/index.d.ts');
      const consumer = join(packageRoot, 'src/public-api-consumer.ts');
      const options: ts.CompilerOptions = {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        noEmit: true,
        strict: true,
        target: ts.ScriptTarget.ES2022,
        skipLibCheck: true,
      };
      const compile = (type: string, expose = false) => {
        const host = ts.createCompilerHost(options);
        const getSourceFile = host.getSourceFile.bind(host);
        host.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) => {
          if (path === consumer) {
            return ts.createSourceFile(
              path,
              `import type { ${type} } from '@fluojs/cache-manager'; export type Consumer = ${type};`,
              languageVersion,
              true,
            );
          }
          if (expose && path === declaration) {
            return ts.createSourceFile(
              path,
              `${readFileSync(declaration, 'utf8')}\nexport type { ${type} } from './types.js';`,
              languageVersion,
              true,
            );
          }
          return getSourceFile(path, languageVersion, onError, shouldCreateNewSourceFile);
        };
        const program = ts.createProgram([consumer], options, host);
        expect(program.getSourceFile(declaration)).toBeDefined();
        return ts.getPreEmitDiagnostics(program);
      };
      const expectRejectedImport = () => {
        const diagnostics = compile(internalType);
        expect(diagnostics).toHaveLength(1);
        expect(diagnostics[0]?.file?.fileName).toBe(consumer);
        expect(diagnostics[0]?.code).toBe(diagnosticCode);
        expect(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n')).toContain(internalType);
      };

      expect(compile('CacheModuleOptions')).toEqual([]);
      expectRejectedImport();
      // A virtual declaration with this exact type exposed must accept the same consumer.
      expect(compile(internalType, true)).toEqual([]);
      expectRejectedImport();
    },
  );
});
