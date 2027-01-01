import { spawnSync } from 'node:child_process';
import { readGovernanceText } from './package-documentation.mjs';
import { verifiedSourceFixture } from './verified-source-fixture.js';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isReturnStatement,
  isThrowStatement,
  ScriptKind,
  ScriptTarget,
} from 'typescript';
import { describe, expect, it } from 'vitest';
import { readVerificationManifest } from '../ci/local-verification.mjs';

import { enforceEmailNestjsMigrationDocs } from './email-nestjs-migration-docs.mjs';
import { behavioralChangedFiles } from './docs-navigation-changes.mjs';
import { enforceExpressApplicationOwnershipDocs } from './express-application-ownership-docs.mjs';
import {
  collectDirectProcessEnvViolations,
  collectNodeGlobalBufferViolations,
  enforceCacheManagerNestjsMigrationDocs,
  enforceCanonicalRuntimeMatrixReferences,
  enforceCliMigrationTransformDocs,
  enforceCloudflareWorkersLifecycleDocsSync,
  enforceContractCompanionUpdates as enforceContractCompanionUpdatesFromSources,
  enforceEmailMigrationCompanions,
  enforceTerminusRuntimeHealthContractCompanions,
  enforceExpressRuntimeMigrationDocsSync,
  enforceGraphqlRuntimeBoundaryDiscoverability,
  enforceHttpAdapterPortabilityDocumentationContract,
  enforceHttpCustomMethodContract,
  enforceHttpRuntimeCancellationAndContextIsolation,
  enforceMandatoryFirstPartyDependencyEngineAlignment,
  enforceNoDirectProcessEnvInOrdinaryPackageSource,
  enforceNoNodeGlobalBufferInCloudflareWorkerServices,
  enforceOpenApiNullableNormalizationContract,
  enforcePassportJsBridgeNestjsMigration,
  enforcePersistenceTransactionInterceptorCompatibility,
  enforcePlatformShellLifecycleContract,
  enforceQueueWorkerOwnershipContract,
  enforceQueueWorkerOwnershipContractFromSources,
  enforceReactClientSubpathContract,
  enforceReactPageCatalogContract,
  enforceReactPageMetadataIdentityContract,
  enforceReactServerFunctionContract,
  enforceStudioPublicContractOwnership,
  enforceStudioStaticGraphLimitsContract,
  isGovernedPackageSourcePath,
  isSupportedNodeListenerVersion,
  mandatoryProductionImporterPackageNamesForLockfileChange,
  migrationGuideSnapshotsFromGit,
  navigationSnapshotsFromGit,
  parsePackageNamesFromFamilyTable,
} from './verify-platform-consistency-governance.mjs';

describe('Express middleware documentation semantics', () => {
  const documents = [
    'packages/platform-express/README',
    'docs/reference/package-surface',
    'docs/getting-started/migrate-from-nestjs',
  ].flatMap((base) => ['.md', '.ko.md'].map((suffix) => `${base}${suffix}`));
  const readText = (path: string): string => readGovernanceText(path);

  it.each([
    ['.md', 'Do not pass an Express/Connect function', 'Pass an Express/Connect function'],
    ['.ko.md', '직접 전달하지 마세요', '직접 전달하세요'],
  ])('rejects an imperative to pass a native function in %s', (suffix, denial, instruction) => {
    const relativePath = `packages/platform-express/README${suffix}`;
    const original = readText(relativePath);
    const mutated = original.replace(denial, instruction);
    expect(mutated).not.toBe(original);
    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_NATIVE_COMPATIBILITY/u);
  });

  it.each(documents)('rejects direct native compatibility beside healthy clauses in %s', (relativePath) => {
    const contradiction = relativePath.endsWith('.ko.md')
      ? 'Native Express/Connect middleware를 fluo middleware로 직접 전달할 수 있습니다.'
      : 'Native Express/Connect middleware can be passed directly as fluo middleware.';
    const mutated = `${readText(relativePath)}\n${contradiction}\n`;

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_NATIVE_COMPATIBILITY/u);
  });

  it.each(documents)('rejects reversed native router ordering in %s', (relativePath) => {
    const contradictory = relativePath.endsWith('.ko.md')
      ? 'nativeMiddleware 옵션은 Express routing 이후 실행됩니다.'
      : 'The nativeMiddleware option runs after Express routing.';
    const mutated = `${readText(relativePath)}\n${contradictory}\n`;

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_NATIVE_ORDER/u);
  });

  it.each(documents)('accepts whitespace and emphasis changes in %s', (relativePath) => {
    const mutated = readText(relativePath)
      .replaceAll('`nativeMiddleware`', '**nativeMiddleware**')
      .replaceAll('construction-time', 'construction-time\n')
      .replaceAll('at construction time', 'during adapter construction');

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).not.toThrow();
  });

  it.each(documents)('requires construction-time registration in %s itself', (relativePath) => {
    const original = readText(relativePath);
    const mutated = original
      .replaceAll('construction-time', 'anytime')
      .replaceAll('at construction time', 'at any time');
    expect(mutated).not.toBe(original);

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_NATIVE_CONSTRUCTION/u);
  });

  it.each(documents.filter((path) => !path.startsWith('docs/reference')))(
    'requires declared array order in %s itself',
    (relativePath) => {
      const original = readText(relativePath);
      const mutated = original.replaceAll('array order', 'some order').replaceAll('배열 순서', '임의 순서');
      expect(mutated).not.toBe(original);

      expect(() =>
        enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
      ).toThrow(/EXPRESS_NATIVE_ORDER/u);
    },
  );

  it.each(['.md', '.ko.md'])('rejects getServer ownership drift in %s beside the healthy API description', (suffix) => {
    const relativePath = `packages/platform-express/README${suffix}`;
    const contradiction =
      suffix === '.ko.md'
        ? 'getServer()는 Express application을 반환합니다.'
        : 'getServer() returns an Express application.';
    const mutated = `${readText(relativePath)}\n${contradiction}\n`;

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_SERVER_BOUNDARY/u);
  });

  it.each(documents)('requires direct-compatibility denial in the owned region of %s', (relativePath) => {
    const original = readText(relativePath);
    const mutated = original
      .replace(
        /^(?:Express compatibility|Express 호환성|Do not pass an Express\/Connect|`compression\(\)` 같은 Express\/Connect)[^\n]+\n/gmu,
        '',
      )
      .replaceAll(
        'fluo does not reinterpret native Express/Connect middleware as fluo middleware',
        'native handlers have their own contract',
      )
      .replaceAll(
        'fluo는 native Express/Connect middleware를 fluo middleware로 재해석하지 않습니다',
        'native handler는 별도 계약을 사용합니다',
      )
      .replaceAll('functions are not portable fluo middleware', 'functions have a native contract')
      .replaceAll('function은 portable fluo middleware가 아닙니다', 'function은 별도 계약을 사용합니다')
      .replaceAll('is not an implicit middleware translation layer', 'hosts the request pipeline')
      .replaceAll('implicit middleware translation layer로 동작하지 않는다', 'request pipeline을 호스팅한다');
    expect(mutated).not.toBe(original);

    expect(() =>
      enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
    ).toThrow(/EXPRESS_NATIVE_COMPATIBILITY/u);
  });

  it.each(documents.filter((path) => path.startsWith('docs/')))(
    'rejects %s missing construction guidance despite a healthy unrelated paragraph',
    (relativePath) => {
      const original = readText(relativePath);
      const mutated =
        original.replaceAll('construction-time', 'anytime').replaceAll('at construction time', 'at any time') +
        '\nUnrelated example: nativeMiddleware is supplied at construction time.\n';

      expect(() =>
        enforceExpressApplicationOwnershipDocs((path) => (path === relativePath ? mutated : readText(path))),
      ).toThrow(/EXPRESS_NATIVE_CONSTRUCTION/u);
    },
  );
});

describe('navigation snapshots for retired example guides', () => {
  const chapter = 'integration-apps/retired/README.md';
  const context = 'docs/CONTEXT.md';
  const env = { GITHUB_BASE_REF: 'main' };

  function fixture(check: (root: string, git: RunCommand) => void) {
    const root = mkdtempSync(join(repoRoot, 'node_modules', 'navigation-snapshot-'));
    const git: RunCommand = (command, args) => {
      const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
      return { status: result.status ?? 1, stdout: result.stdout };
    };
    const execute = (...args: string[]) => {
      expect(git('git', args).status).toBe(0);
    };
    try {
      execute('init', '-q');
      for (const path of [chapter, context]) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), '# Original\n');
      }
      execute('add', '.');
      execute('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base');
      execute('update-ref', 'refs/remotes/origin/main', 'HEAD');
      check(root, git);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it.each(['unstaged', 'staged', 'committed'])('keeps %s deletions behavioral', (mode) => {
    fixture((root, git) => {
      rmSync(join(root, chapter));
      if (mode !== 'unstaged') expect(git('git', ['add', '-u']).status).toBe(0);
      if (mode === 'committed') {
        expect(
          git('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'retire'])
            .status,
        ).toBe(0);
      }
      const snapshots = navigationSnapshotsFromGit([chapter], git, env, root);
      expect(snapshots?.[chapter]).toEqual({ base: '# Original\n', head: undefined });
      expect(behavioralChangedFiles([chapter], snapshots)).toEqual([chapter]);
      const ownerChanges = behavioralChangedFiles([chapter, context], snapshots);
      expect(() =>
        enforceTerminusRuntimeHealthContractCompanions(
          ownerChanges,
          () =>
            '- <!-- fluo-terminus-contract: unhealthy-status=503 -->\n+ <!-- fluo-terminus-contract: unhealthy-status=200 -->',
        ),
      ).toThrow('docs/contracts/health-and-readiness.md');
    });
  });

  it('uses the actual retained page and rejects missing required Docs', () => {
    fixture((root, git) => {
      writeFileSync(join(root, chapter), '# Compatibility\n');
      expect(navigationSnapshotsFromGit([chapter], git, env, root)?.[chapter]).toEqual({
        base: '# Original\n',
        head: '# Compatibility\n',
      });
      rmSync(join(root, context));
      expect(() => navigationSnapshotsFromGit([context], git, env, root)).toThrow('ENOENT');
    });
  });

  it('does not trust failed or unrelated Git deletion evidence', () => {
    fixture((root, git) => {
      rmSync(join(root, chapter));
      for (const result of [
        { status: 1, stdout: `${chapter}\0` },
        { status: 0, stdout: `${context}\0` },
      ]) {
        const untrusted: RunCommand = (command, args) =>
          args.includes('--diff-filter=D') ? result : git(command, args);
        expect(() => navigationSnapshotsFromGit([chapter], untrusted, env, root)).toThrow('ENOENT');
      }
      expect(navigationSnapshotsFromGit([chapter], git, { GITHUB_BASE_REF: 'missing' }, root)).toBeUndefined();
    });
  });

  it('does not hide directory or dangling-symlink read failures', () => {
    fixture((root, git) => {
      const path = join(root, chapter);
      rmSync(path);
      mkdirSync(path);
      expect(() => navigationSnapshotsFromGit([chapter], git, env, root)).toThrow('EISDIR');
      rmSync(path, { recursive: true });
      symlinkSync('missing.md', path);
      expect(() => navigationSnapshotsFromGit([chapter], git, env, root)).toThrow('ENOENT');
    });
  });
});

describe('declared production-input runner enforcement', () => {
  it('fails the actual governance command when the shared declaration guard rejects evidence', () => {
    const guard = new URL('./package-production-inputs.mjs', import.meta.url).href;
    const runner = fileURLToPath(new URL('./verify-platform-consistency-governance.mjs', import.meta.url));
    const driver = `
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
registerHooks({
  load(url, context, nextLoad) {
    if (url === ${JSON.stringify(guard)}) return {
      format: 'module', shortCircuit: true,
      source: "export function enforcePackageProductionInputs() { throw new TypeError('DECLARED_PRODUCTION_INPUT_REJECTED'); }",
    };
    return nextLoad(url, context);
  },
});
process.argv[1] = ${JSON.stringify(runner)};
await import(pathToFileURL(process.argv[1]).href);
`;

    const result = spawnSync(process.execPath, ['--input-type=module', '-e', driver], {
      cwd: repoRoot,
      env: process.env,
      encoding: 'utf8',
      timeout: 30_000,
    });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.signal).toBeNull();
    expect(result.stderr).toContain('DECLARED_PRODUCTION_INPUT_REJECTED');
    expect(result.stdout).not.toContain('Platform consistency governance checks passed.');
  });
});

describe('HTTP byte-range contract governance', () => {
  it.each([
    [
      'GET-only selection',
      'packages/http/src/byte-range-response.ts',
      "return method.toUpperCase() === 'GET';",
      "return ['GET', 'HEAD'].includes(method.toUpperCase());",
      /GET-only and effective-200-only/u,
    ],
    [
      'effective-200-only selection',
      'packages/http/src/byte-range-response.ts',
      'isByteRangeRequestMethod(request.method) && response.statusCode === 200',
      'isByteRangeRequestMethod(request.method)',
      /GET-only and effective-200-only/u,
    ],
    [
      'full HEAD byte length',
      'packages/http/src/dispatch/dispatch-response-policy.ts',
      "response.setHeader('Content-Length', String(headRepresentation.byteLength));",
      "response.setHeader('Content-Length', '0');",
      /HEAD full-length/u,
    ],
  ])('rejects byte-range contract drift in %s', (_label, path, original, replacement, expectedError) => {
    // Given: a runtime source that regresses one corrected byte-range guarantee.
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === path ? content.replace(original, replacement) : content;
    };

    // When: the central HTTP runtime content guard checks that source.
    const enforceContract = () => enforceHttpRuntimeCancellationAndContextIsolation(readText);

    // Then: it rejects the regression rather than accepting the old contract.
    expect(enforceContract).toThrow(expectedError);
  });
});

describe('cache-manager direct Redis client documentation guard', () => {
  it('accepts the direct ioredis contract and consumer evidence in both locales', () => {
    expect(() => enforceCacheManagerNestjsMigrationDocs()).not.toThrow();
  });

  const contractSections = [
    ['packages/cache-manager/README.md', '# Redis Storage'],
    ['packages/cache-manager/README.ko.md', '# Redis 저장소 사용'],
    [
      'docs/getting-started/migrate-from-nestjs.md',
      '### Cache-Manager TTL, Key, Visibility, and Store Ownership Migration',
    ],
    [
      'docs/getting-started/migrate-from-nestjs.ko.md',
      '### Cache-Manager TTL, Key, Visibility, Store Ownership 마이그레이션',
    ],
    ['docs/architecture/caching.md', '### Application-owned Redis client'],
    ['docs/architecture/caching.ko.md', '### 앱 소유 Redis 클라이언트'],
  ];
  const documents = contractSections.map(([document]) => document);

  it.each(documents)('rejects an inverted compatibility guarantee in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content
            .replace('instance satisfies the public', 'instance does not satisfy the public')
            .replace('계약을 직접 만족합니다.', '계약을 직접 만족하지 않습니다.')
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must describe direct ioredis RedisCompatibleClient compatibility`,
    );
  });

  it.each(documents)('rejects an HTML-commented compatibility paragraph in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content.replace(/^(?:An )?ioredis `Redis`[^\n]+$/gmu, (paragraph) => `<!--\n${paragraph}\n-->`)
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must describe direct ioredis RedisCompatibleClient compatibility`,
    );
  });

  it.each(contractSections)('rejects a duplicated contract section in %s', (document, heading) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document ? `${content}\n${heading}\n` : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must contain exactly one direct ioredis contract section`,
    );
  });

  it.each(contractSections)('rejects a missing line-anchored contract section in %s', (document, heading) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document ? content.replace(heading, `Quoted heading: ${heading}`) : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must contain exactly one direct ioredis contract section`,
    );
  });

  it.each(contractSections)('rejects an HTML-commented contract heading in %s', (document, heading) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document ? content.replace(heading, `<!--\n${heading}\n-->`) : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must contain exactly one direct ioredis contract section`,
    );
  });

  it.each(documents)('rejects a compatibility guarantee moved outside its section in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      if (path !== document) {
        return content;
      }
      const paragraph = content.match(/^(?:An )?ioredis `Redis`[^\n]+$/mu)?.[0];
      expect(paragraph).toBeDefined();
      return `${content.replace(paragraph ?? '', '')}\n## Unrelated section\n\n${paragraph}\n`;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must describe direct ioredis RedisCompatibleClient compatibility`,
    );
  });

  it.each(contractSections)('accepts reflow and unrelated prose changes in %s', (document, heading) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content
            .replace(heading, `${heading}\n\nAdditional guidance.\n<!-- ${heading} -->`)
            .replace('instance satisfies', 'instance\nsatisfies')
            .replace('계약을 직접', '계약을\n직접')
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).not.toThrow();
  });

  it.each(documents)('rejects a removed assertion-free compatibility guarantee in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content.replace(/without an adapter or type assertion|adapter나 type assertion 없이/gu, '')
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must describe direct ioredis RedisCompatibleClient compatibility`,
    );
  });

  it.each(documents)('rejects replacing the direct-client example with DI in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content.replace('redis: { client: cacheClient }', "redis: { clientName: 'cache' }")
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must retain a direct ioredis redis.client example`,
    );
  });

  it.each(['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'])('rejects missing consumer evidence in %s', (document) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document
        ? content.replace('../packages/cache-manager/src/redis-client.consumer.test.ts', '')
        : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must link the direct Redis client contract and evidence`,
    );
  });

  it.each([
    ['packages/cache-manager/README.md', 'not a claim that a raw ioredis instance is structurally assignable'],
    [
      'packages/cache-manager/README.ko.md',
      'raw ioredis 인스턴스 전체가 기존 RedisCompatibleClient 타입에 할당 가능하다는 뜻은 아닙니다',
    ],
  ])('rejects the obsolete compatibility denial in %s', (document, denial) => {
    const readText = (path: string): string => {
      const content = readGovernanceText(path);
      return path === document ? `${content}\n${denial}` : content;
    };

    expect(() => enforceCacheManagerNestjsMigrationDocs(readText)).toThrow(
      `${document} must not contradict direct ioredis compatibility`,
    );
  });
});

describe('OpenAPI documentation migration guard', () => {
  it('rejects a positional ApiResponse signature', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'packages/openapi/README.md'
        ? content.replace('@ApiResponse({ status, type: ResponseDto })', '@ApiResponse(200, { type: ResponseDto })')
        : content;
    };

    expect(() => enforceOpenApiNullableNormalizationContract(readText)).toThrow(
      /removed positional ApiResponse signature/u,
    );
  });
});

describe('canonical Vite decorator runtime matrix', () => {
  it('accepts the canonical Vite transform and metadata preload recipe', () => {
    // Given: the checked-in EN/KO runtime matrix documentation.
    // When: the canonical Vite decorator discoverability guard runs.
    // Then: the documented public recipe is accepted.
    expect(() => enforceCanonicalRuntimeMatrixReferences()).not.toThrow();
  });

  it('rejects a missing canonical metadata preload import', () => {
    // Given: the English docs hub without the public metadata-preload subpath.
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/CONTEXT.md' ? content.replace('@fluojs/core/metadata-preload', '') : content;
    };

    // When: the runtime matrix guard evaluates the missing public import.
    // Then: the canonical recipe is rejected.
    expect(() => enforceCanonicalRuntimeMatrixReferences(readText)).toThrow(/@fluojs\/core\/metadata-preload/u);
  });

  it('rejects the removed testing Vitest subpath', () => {
    // Given: the English docs hub reintroduces the retired testing subpath.
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/CONTEXT.md' ? `${content}\n@fluojs/testing/vitest` : content;
    };

    // When: the runtime matrix guard evaluates the retired public import.
    // Then: it rejects the unsupported subpath.
    expect(() => enforceCanonicalRuntimeMatrixReferences(readText)).toThrow(/@fluojs\/testing\/vitest/u);
  });
});

type GitResult = { status: number; stdout: string };
type RunCommand = (command: string, args: string[], options?: { allowFailure?: boolean }) => GitResult;

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const nodeListenerEngineRange = '^24.11.0 || ^26.0.0';
const staticAssetContractCompanions = [
  'docs/architecture/http-runtime.md',
  'docs/architecture/http-runtime.ko.md',
  'docs/CONTEXT.md',
  'docs/CONTEXT.ko.md',
  'tooling/governance/verify-platform-consistency-governance.mjs',
  'tooling/governance/verify-platform-consistency-governance.test.ts',
  'packages/http/src/static-assets.ts',
  'packages/http/src/static-assets.test.ts',
  'packages/platform-nodejs/src/node/node-static-assets.ts',
  'packages/platform-nodejs/src/node/node-static-assets.test.ts',
];
const nestjsShutdownMigrationCompanions = [
  'docs/getting-started/migrate-from-nestjs.md',
  'docs/getting-started/migrate-from-nestjs.ko.md',
  'packages/runtime/README.md',
  'packages/runtime/README.ko.md',
  'docs/CONTEXT.md',
  'docs/CONTEXT.ko.md',
  'tooling/governance/config-nestjs-migration-docs.mjs',
  'tooling/governance/verify-platform-consistency-governance.test.ts',
] as const;
const fastifyRawContextCompanions = [
  'packages/platform-fastify/README.md',
  'packages/platform-fastify/README.ko.md',
  'packages/platform-fastify/src/adapter.test.ts',
];
const unchangedEmailMigrationGuideSnapshots = {
  'packages/email/README.md': {
    base: readGovernanceText('packages/email/README.md'),
    head: readGovernanceText('packages/email/README.md'),
  },
  'packages/email/README.ko.md': {
    base: readGovernanceText('packages/email/README.ko.md'),
    head: readGovernanceText('packages/email/README.ko.md'),
  },
  'docs/getting-started/migrate-from-nestjs.md': {
    base: readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8'),
    head: readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8'),
  },
  'docs/getting-started/migrate-from-nestjs.ko.md': {
    base: readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8'),
    head: readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8'),
  },
};
const emailMigrationSectionFixture = [
  '## Email migration',
  '',
  '<!-- fluo-email-nestjs-migration: async=injected-factory->supported;delivery=direct->pre-rendered,template->rendered -->',
  '',
  'Use `EmailService.send(...)` for direct delivery.',
].join('\n');

function withUnchangedEmailMigrationSections(
  migrationGuideSnapshots: Readonly<Record<string, { base: string; head: string }>>,
): Readonly<Record<string, { base: string; head: string }>> {
  const snapshots: Record<string, { base: string; head: string }> = {
    ...unchangedEmailMigrationGuideSnapshots,
    ...migrationGuideSnapshots,
  };

  for (const path of [
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
  ]) {
    const snapshot = snapshots[path];
    if (
      typeof snapshot.base === 'string' &&
      typeof snapshot.head === 'string' &&
      !snapshot.base.includes('fluo-email-nestjs-migration:') &&
      !snapshot.head.includes('fluo-email-nestjs-migration:')
    ) {
      snapshots[path] = {
        base: `${snapshot.base}\n${emailMigrationSectionFixture}`,
        head: `${snapshot.head}\n${emailMigrationSectionFixture}`,
      };
    }
  }

  return snapshots;
}

function enforceContractCompanionUpdates(
  changedFiles: string[],
  migrationGuideSnapshots: Readonly<
    Record<string, { base: string; head: string }>
  > = unchangedEmailMigrationGuideSnapshots,
): void {
  enforceContractCompanionUpdatesFromSources(
    changedFiles,
    withUnchangedEmailMigrationSections(migrationGuideSnapshots),
  );
}

describe('Next Pages Router SSE header flush contract companions (#4421)', () => {
  const candidate = [
    '.changeset/nextjs-pages-sse-flush.md',
    'packages/platform-nextjs/README.md',
    'packages/platform-nextjs/README.ko.md',
    'packages/platform-nextjs/src/pages-bridge.test.ts',
    'packages/platform-nextjs/src/pages-bridge.ts',
  ];
  const discoverability = ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
  const enforcement = 'tooling/governance/verify-platform-consistency-governance.test.ts';
  const complete = [...candidate, ...discoverability, enforcement];

  it.each([
    ['both CONTEXT files and the tooling companion', candidate],
    ...discoverability.map((missing) => [missing, complete.filter((path) => path !== missing)] as const),
  ] as const)('rejects missing %s for discoverability', (_missing, changedFiles) => {
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/discoverability updates/u);
  });

  it('rejects missing tooling enforcement even with bilingual discoverability and the transport regression', () => {
    const changedFiles = [...candidate, ...discoverability];

    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/CI\/tooling enforcement updates/u);
  });

  it('accepts the Pages SSE change with all three contract companions', () => {
    expect(() => enforceContractCompanionUpdates(complete)).not.toThrow();
  });
});

describe('Next adapter option and lifecycle contract companions (#4426)', () => {
  const contract = [
    '.changeset/next-adapter-option-validation.md',
    'packages/platform-nextjs/README.md',
    'packages/platform-nextjs/README.ko.md',
    'packages/platform-nextjs/src/adapter.ts',
  ];
  const regression = [
    'packages/platform-nextjs/src/public-api.test.ts',
    'packages/platform-nextjs/src/pages-bridge-backpressure.test.ts',
    'packages/platform-nextjs/src/head-routing.test.ts',
    'packages/platform-nextjs/src/body-parser.test.ts',
  ];
  const discoverability = ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
  const enforcement = 'tooling/governance/verify-platform-consistency-governance.test.ts';
  const complete = [...contract, ...regression, ...discoverability, enforcement];

  it.each([
    { missing: 'both CONTEXT files', changed: [...contract, ...regression, enforcement] },
    ...discoverability.map((missing) => ({
      missing,
      changed: complete.filter((path) => path !== missing),
    })),
  ])('rejects missing $missing even with enforcement and product regressions', ({ changed }) => {
    expect(() => enforceContractCompanionUpdates(changed)).toThrow(/discoverability updates/u);
  });

  it('rejects missing CI/tooling enforcement with both CONTEXT files and product regressions', () => {
    expect(() => enforceContractCompanionUpdates([...contract, ...regression, ...discoverability])).toThrow(
      /CI\/tooling enforcement updates/u,
    );
  });

  it('rejects missing regressions when discoverability and non-test tooling enforcement are present', () => {
    const changed = [...contract, ...discoverability, 'tooling/governance/verify-platform-consistency-governance.mjs'];

    expect(() => enforceContractCompanionUpdates(changed)).toThrow(/regression test updates/u);
  });

  it('accepts the complete #4426 changed-path set', () => {
    expect(() => enforceContractCompanionUpdates(complete)).not.toThrow();
  });
});

describe('Next HEAD routing contract companions', () => {
  const companions = [
    'docs/architecture/http-runtime.md',
    'docs/architecture/http-runtime.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'tooling/governance/verify-platform-consistency-governance.mjs',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
    'packages/http/src/mapping.ts',
    'packages/platform-nextjs/src/adapter.ts',
    'packages/http/src/head-routing.test.ts',
    'packages/platform-nextjs/src/head-routing.test.ts',
    'packages/platform-nextjs/src/head-routing-public-types.test.ts',
    'packages/platform-nextjs/e2e/next.test.mjs',
    'packages/http/README.md',
    'packages/http/README.ko.md',
    'packages/platform-nextjs/README.md',
    'packages/platform-nextjs/README.ko.md',
  ];

  function expectHeadFailure(run: () => void): void {
    expect(run).toThrow(/Next HEAD routing contract changes must include/u);
  }

  it('accepts HEAD selection with its matcher, transport, declarations, native and bilingual evidence', () => {
    // Given the complete HEAD-specific changed-file evidence.
    // When the HTTP contract companion gate classifies the change.
    // Then it uses the focused HEAD regressions rather than unrelated lifecycle tests.
    expect(() => enforceContractCompanionUpdates(companions)).not.toThrow();
  });

  it.each(companions.slice(8))('rejects missing HEAD evidence %s', (missing) => {
    // Given an otherwise complete HEAD contract change.
    const incomplete = companions.filter((path) => path !== missing);
    // When one required evidence file is absent.
    // Then the changed-file gate rejects the incomplete contract.
    expectHeadFailure(() => enforceContractCompanionUpdates(incomplete));
  });

  it.each([
    ['comparison', 'nextHeadRoutingRegressionEvidence.every((path) => hasChanged(changedFiles, path))', 'true'],
    ['branch', "hasChanged(changedFiles, 'packages/platform-nextjs/src/adapter.ts')", 'false'],
  ])(
    'rejects a disabled HEAD %s even with generic lifecycle enforcement intact',
    async (label, target, replacement) => {
      // Given the real verifier with only the HEAD comparison or branch disabled.
      const sourceUrl = new URL('./verify-platform-consistency-governance.mjs', import.meta.url);
      const source = readFileSync(sourceUrl, 'utf8');
      expect(source.split(target)).toHaveLength(2);
      const mutated = source
        .replace(target, replacement)
        .replace("import ts from 'typescript';", `import ts from '${import.meta.resolve('typescript')}';`)
        .replace(/from '(\.[^']+)'/gu, (_match, specifier: string) => `from '${new URL(specifier, sourceUrl).href}'`)
        .replaceAll('import.meta.url', JSON.stringify(sourceUrl.href));
      const governance: Pick<
        typeof import('./verify-platform-consistency-governance.mjs'),
        'enforceContractCompanionUpdates'
      > = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);

      // When each missing-companion regression evaluates the mutated verifier.
      // Then the same negative assertion must fail, not accept another guard's error.
      for (const missing of companions.slice(8)) {
        const incomplete = companions.filter((path) => path !== missing);
        const run = () =>
          governance.enforceContractCompanionUpdates(
            incomplete,
            withUnchangedEmailMigrationSections(unchangedEmailMigrationGuideSnapshots),
          );
        if (label === 'branch') {
          expect(run).toThrow(/http-runtime-isolation\.test\.ts/u);
        } else {
          expect(run).not.toThrow();
        }
        expect(() => expectHeadFailure(run)).toThrowError(expect.objectContaining({ name: 'AssertionError' }));
      }
    },
  );

  it('does not replace generic HTTP lifecycle evidence without both HEAD source seams', () => {
    // Given HEAD evidence without the Next adapter change.
    const incomplete = companions.filter((path) => path !== 'packages/platform-nextjs/src/adapter.ts');
    // When classifying an ordinary HTTP contract change.
    // Then the existing lifecycle companion requirement still applies.
    expect(() => enforceContractCompanionUpdates(incomplete)).toThrow(/http-runtime-isolation\.test\.ts/);
  });
});

describe('Bounded body parser contract companions', () => {
  const sources = [
    'packages/http/src/types.ts',
    'packages/runtime/src/web.ts',
    'packages/platform-nextjs/src/adapter.ts',
  ];
  const evidence = [
    'packages/runtime/src/web-body-parser.test.ts',
    'packages/platform-nextjs/src/body-parser.test.ts',
    'packages/platform-cloudflare-workers/src/body-parser.test.ts',
    'packages/platform-nextjs/src/head-routing-public-types.test.ts',
    'packages/platform-nextjs/e2e/next.test.mjs',
    'tooling/testing/body-parser-cases.json',
    'packages/http/README.md',
    'packages/http/README.ko.md',
    'packages/runtime/README.md',
    'packages/runtime/README.ko.md',
    'packages/platform-nextjs/README.md',
    'packages/platform-nextjs/README.ko.md',
    'packages/platform-cloudflare-workers/README.md',
    'packages/platform-cloudflare-workers/README.ko.md',
  ];
  const companions = [
    'docs/architecture/http-runtime.md',
    'docs/architecture/http-runtime.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'tooling/governance/verify-platform-consistency-governance.mjs',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
    ...sources,
    ...evidence,
  ];

  function expectParserFailure(run: () => void): void {
    expect(run).toThrow(/Bounded body parser contract changes must include/u);
  }

  it('accepts complete parser-specific runtime, adapter, declaration, and bilingual evidence', () => {
    expect(() => enforceContractCompanionUpdates(companions)).not.toThrow();
  });

  it.each(evidence)('rejects missing parser evidence %s', (missing) => {
    const incomplete = companions.filter((path) => path !== missing);
    expectParserFailure(() => enforceContractCompanionUpdates(incomplete));
  });

  it.each(sources)('retains generic lifecycle enforcement without source seam %s', (missing) => {
    const incomplete = companions.filter((path) => path !== missing);
    expect(() => enforceContractCompanionUpdates(incomplete)).toThrow(/http-runtime-isolation\.test\.ts/u);
  });

  it.each([
    ['comparison', 'bodyParserRegressionEvidence.every((path) => hasChanged(changedFiles, path))', 'true'],
    ['branch', 'bodyParserRuntimeSourcePaths.every((path) => hasChanged(changedFiles, path))', 'false'],
  ])('detects disabled parser %s enforcement', async (label, target, replacement) => {
    const sourceUrl = new URL('./verify-platform-consistency-governance.mjs', import.meta.url);
    const source = readFileSync(sourceUrl, 'utf8');
    expect(source.split(target)).toHaveLength(2);
    const mutated = source
      .replace(target, replacement)
      .replace("import ts from 'typescript';", `import ts from '${import.meta.resolve('typescript')}';`)
      .replace(/from '(\.[^']+)'/gu, (_match, specifier: string) => `from '${new URL(specifier, sourceUrl).href}'`)
      .replaceAll('import.meta.url', JSON.stringify(sourceUrl.href));
    const governance: Pick<
      typeof import('./verify-platform-consistency-governance.mjs'),
      'enforceContractCompanionUpdates'
    > = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);

    for (const missing of evidence) {
      const incomplete = companions.filter((path) => path !== missing);
      const run = () =>
        governance.enforceContractCompanionUpdates(
          incomplete,
          withUnchangedEmailMigrationSections(unchangedEmailMigrationGuideSnapshots),
        );
      if (label === 'branch') {
        expect(run).toThrow(/http-runtime-isolation\.test\.ts/u);
      } else {
        expect(run).not.toThrow();
      }
      expect(() => expectParserFailure(run)).toThrowError(expect.objectContaining({ name: 'AssertionError' }));
    }
  });
});

describe('Fastify raw-context README companion classification', () => {
  const readmePaths = ['packages/platform-fastify/README.md', 'packages/platform-fastify/README.ko.md'];
  const migrationPaths = [
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
  ];
  const documentationPaths = [...readmePaths, ...migrationPaths];
  const adapterRegression = 'packages/platform-fastify/src/adapter.test.ts';
  const genericCompanions = [
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
  ];
  const changedFiles = [...documentationPaths, ...genericCompanions];
  const rawContextSection = [
    '### Raw context',
    '`context.request.raw`: `IncomingMessage`; excluded=`FastifyRequest`',
    '`context.response.raw`: `FastifyReply`; excluded=`ServerResponse`',
    'native-accessor=unsupported',
  ].join('\n');
  const readme = ['## Bootstrap', '`createFastifyAdapter`', rawContextSection, '### Next', 'next=unchanged'].join('\n');
  const bootstrapHead = readme.replace('`createFastifyAdapter`', '`runFastifyApplication`');

  function unrelatedSnapshots() {
    return withUnchangedEmailMigrationSections({
      ...Object.fromEntries(readmePaths.map((path) => [path, { base: readme, head: bootstrapHead }])),
      ...Object.fromEntries(
        migrationPaths.map((path) => [
          path,
          {
            base: `${rawContextSection}\n## Terminus\n[owner](../../packages/terminus/README.md)`,
            head: `${rawContextSection}\n## Terminus\n[owner](../contracts/health-and-readiness.md)`,
          },
        ]),
      ),
    });
  }

  it('allows bootstrap README and Terminus owner-link edits without an adapter change', () => {
    // Given: both doc pairs change, but their raw request/reply contract is identical.
    const snapshots = unrelatedSnapshots();

    // When / Then: the unrelated edits do not demand a meaningless adapter test edit.
    expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).not.toThrow();
  });

  it.each(readmePaths)('allows an isolated bootstrap edit in %s', (path) => {
    // Given: the other README and migration guides are not changed.
    const snapshots = unrelatedSnapshots();

    // When / Then: fresh unchanged raw-context evidence suffices for the touched README.
    expect(() => enforceContractCompanionUpdatesFromSources([path, ...genericCompanions], snapshots)).not.toThrow();
  });

  const promoted = readme.replace('### Raw context', '## Raw context');
  const relocated = promoted.replace('### Next', '## Next');
  it.each(readmePaths)('allows a heading-level move with identical raw-context scope in %s', (path) => {
    const snapshots = { ...unrelatedSnapshots(), [path]: { base: readme, head: relocated } };

    expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).not.toThrow();
  });

  const relevantHeads = [
    ['expanded scope after promotion', promoted],
    ['renamed heading after promotion', relocated.replace('Raw context', 'Optional raw context')],
    ['changed guidance after promotion', relocated.replace('native-accessor=unsupported', 'native-accessor=supported')],
    ['request type', bootstrapHead.replace('`IncomingMessage`', '`FastifyRequest`')],
    ['reply type', bootstrapHead.replace('`FastifyReply`', '`ServerResponse`')],
    ['token-free contract line', bootstrapHead.replace('native-accessor=unsupported', 'native-accessor=supported')],
    ['section deletion', bootstrapHead.replace(rawContextSection, '')],
    ['section duplication', `${bootstrapHead}\n${rawContextSection}`],
    ['new external raw claim', `${bootstrapHead}\n## Additional\n\`context.response.raw\`: \`ServerResponse\``],
    [
      'new token-free subsection',
      bootstrapHead.replace('### Next', '#### Native accessor\nnative-accessor=supported\n### Next'),
    ],
    [
      'contract line order',
      bootstrapHead.replace(rawContextSection, rawContextSection.split('\n').reverse().join('\n')),
    ],
  ];

  for (const path of readmePaths) {
    it.each(relevantHeads)(`requires the adapter for mixed bootstrap and %s drift in ${path}`, (_label, head) => {
      // Given: unrelated edits coexist with a relevant raw-context change in one locale.
      const snapshots = { ...unrelatedSnapshots(), [path]: { base: readme, head } };

      // When / Then: complete docs alone do not waive the runtime regression.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).toThrow(
        /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
      );
    });

    it.each(relevantHeads)(`accepts complete companions for %s drift in ${path}`, (_label, head) => {
      // Given: even deleted or ambiguous raw-context sections retain the full companion gate.
      const snapshots = { ...unrelatedSnapshots(), [path]: { base: readme, head } };

      // When / Then: all four docs and the adapter regression satisfy that gate.
      expect(() =>
        enforceContractCompanionUpdatesFromSources([...changedFiles, adapterRegression], snapshots),
      ).not.toThrow();
    });
  }

  for (const path of readmePaths) {
    const nestedReadme = readme.replace('### Next', '#### Native accessor\naccessor-ownership=adapter\n### Next');

    it(`requires the adapter for token-free guidance drift below a subordinate heading in ${path}`, () => {
      // Given: all six raw tokens stay unchanged above an existing child heading.
      const snapshots = {
        ...unrelatedSnapshots(),
        [path]: {
          base: nestedReadme,
          head: nestedReadme.replace('accessor-ownership=adapter', 'accessor-ownership=application'),
        },
      };

      // When / Then: the child guidance belongs to the raw-context contract.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).toThrow(
        /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
      );
    });

    it(`allows unrelated edits after the peer heading of a nested raw contract in ${path}`, () => {
      // Given: the complete raw contract, including its child heading, is unchanged.
      const snapshots = {
        ...unrelatedSnapshots(),
        [path]: {
          base: nestedReadme,
          head: nestedReadme.replace('next=unchanged', 'next=updated'),
        },
      };

      // When / Then: the next peer heading bounds the contract rather than the whole README.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).not.toThrow();
    });

    it.each(['```', '~~~'])(`requires the adapter past a heading-shaped line inside a %s fence in ${path}`, (fence) => {
      // Given: a code example contains a peer-shaped heading before token-free contract guidance.
      const base = readme.replace(
        '### Next',
        [`${fence}text`, '### Example', 'example=unchanged', fence, 'accessor-ownership=adapter', '### Next'].join(
          '\n',
        ),
      );
      const snapshots = {
        ...unrelatedSnapshots(),
        [path]: {
          base,
          head: base.replace('accessor-ownership=adapter', 'accessor-ownership=application'),
        },
      };

      // When / Then: code cannot terminate the surrounding raw-context contract.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).toThrow(
        /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
      );
    });
  }

  it.each(documentationPaths)('rejects relevant drift when the %s companion is missing', (missingPath) => {
    // Given: both README contracts change, but one of the four governed docs is absent.
    const snapshots = {
      ...unrelatedSnapshots(),
      ...Object.fromEntries(
        readmePaths.map((path) => [
          path,
          { base: readme, head: bootstrapHead.replace('native-accessor=unsupported', 'native-accessor=supported') },
        ]),
      ),
    };

    // When / Then: the adapter alone cannot replace the missing bilingual document.
    expect(() =>
      enforceContractCompanionUpdatesFromSources(
        [...changedFiles.filter((path) => path !== missingPath), adapterRegression],
        snapshots,
      ),
    ).toThrow(/all governed Fastify documentation/u);
  });

  const invalidSnapshots = [
    ['missing base', { base: undefined, head: bootstrapHead }],
    ['missing head', { base: readme, head: undefined }],
    ['non-string base', { base: 0, head: bootstrapHead }],
    ['non-string head', { base: readme, head: {} }],
    ['empty documents', { base: '', head: '' }],
    ['missing contract anchor', { base: '## Bootstrap', head: '## Bootstrap\n`runFastifyApplication`' }],
    [
      'ambiguous contract sections',
      {
        base: `${readme}\n${rawContextSection}`,
        head: `${bootstrapHead}\n${rawContextSection}`,
      },
    ],
  ] as const;

  for (const path of readmePaths) {
    it.each(invalidSnapshots)(`fails closed for %s in ${path}`, (_label, snapshot) => {
      // Given: the supplied README evidence cannot prove a single unchanged raw contract.
      const snapshots = { ...unrelatedSnapshots(), [path]: snapshot };

      // When / Then: uncertain evidence never grants the unrelated-edit exemption.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).toThrow(
        /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
      );
    });

    it(`fails closed when the snapshot entry is missing for ${path}`, () => {
      // Given: one touched README lacks a snapshot, despite valid evidence for its peer.
      const snapshots = Object.fromEntries(Object.entries(unrelatedSnapshots()).filter(([key]) => key !== path));

      // When / Then: the missing snapshot preserves the adapter requirement.
      expect(() => enforceContractCompanionUpdatesFromSources(changedFiles, snapshots)).toThrow(
        /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
      );
    });
  }

  it.each(migrationPaths)('preserves migration-guide raw drift detection in %s', (path) => {
    // Given: README edits are unrelated, but a migration guide changes the raw response type.
    const snapshots = {
      ...unrelatedSnapshots(),
      [path]: { base: rawContextSection, head: rawContextSection.replace('`FastifyReply`', '`ServerResponse`') },
    };

    // When / Then: narrowing the README trigger must not narrow migration-guide enforcement.
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).toThrow(
      /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
    );
  });

  it('collects both README bases from git and heads from the current worktree', () => {
    // Given: git base content differs from the on-disk heads, and the base branch is explicit.
    const calls: string[][] = [];
    const runCommand: RunCommand = (_command, args) => {
      calls.push(args);
      return { status: 0, stdout: args[0] === 'merge-base' ? 'base-sha\n' : `base:${args[1]}` };
    };

    // When: the actual CLI snapshot acquisition seam runs.
    const snapshots = migrationGuideSnapshotsFromGit(runCommand, { GITHUB_BASE_REF: 'main' });

    // Then: neither locale can silently reuse HEAD or omit the README evidence.
    expect(calls[0]).toEqual(['merge-base', 'HEAD', 'origin/main']);
    for (const path of readmePaths) {
      expect(calls).toContainEqual(['show', `base-sha:${path}`]);
      expect(snapshots?.[path]).toEqual({
        base: `base:base-sha:${path}`,
        head: readGovernanceText(path),
      });
    }
  });

  it.each(readmePaths)('does not return partial snapshots when git cannot read %s', (path) => {
    // Given: a requested README base cannot be acquired.
    const runCommand: RunCommand = (_command, args) => ({
      status: args[1] === `base-sha:${path}` ? 1 : 0,
      stdout: args[0] === 'merge-base' ? 'base-sha\n' : '',
    });

    // When / Then: callers receive no evidence rather than a misleading partial snapshot.
    expect(migrationGuideSnapshotsFromGit(runCommand, {})).toBeUndefined();
  });
});

describe('static asset contract companions', () => {
  it('requires focused portable, Node, and real-listener regressions', () => {
    expect(() => enforceContractCompanionUpdates(staticAssetContractCompanions)).toThrow(
      'HTTP static asset contract changes must include',
    );
    expect(() =>
      enforceContractCompanionUpdates([
        ...staticAssetContractCompanions,
        'packages/testing/src/static-assets-portability.test.ts',
      ]),
    ).not.toThrow();
  });
});

describe('NestJS shutdown migration contract companions', () => {
  it('requires governance enforcement beside documented migration guidance', () => {
    expect(() => enforceContractCompanionUpdates([...nestjsShutdownMigrationCompanions])).not.toThrow();
  });
});

describe('advanced runtime branching source excerpts', () => {
  type RuntimeSourceFenceLanguage = 'typescript' | 'json';

  type RuntimeSourceExcerpt = {
    sourcePath: string;
    startLine: number;
    endLine: number;
    fenceLanguage: RuntimeSourceFenceLanguage;
    dedent?: number;
  };

  const documentationPaths = [
    'docs/reference/toolchain-contract-matrix.md',
    'docs/reference/toolchain-contract-matrix.ko.md',
  ] as const;
  const excerpts: readonly RuntimeSourceExcerpt[] = [
    {
      sourcePath: 'packages/runtime/src/bootstrap.ts',
      startLine: 532,
      endLine: 556,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/runtime/src/exports.test.ts',
      startLine: 18,
      endLine: 47,
      fenceLanguage: 'typescript',
      dedent: 2,
    },
    {
      sourcePath: 'packages/runtime/src/index.ts',
      startLine: 1,
      endLine: 47,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/runtime/package.json',
      startLine: 23,
      endLine: 50,
      fenceLanguage: 'json',
      dedent: 2,
    },
    {
      sourcePath: 'packages/runtime/src/exports.test.ts',
      startLine: 89,
      endLine: 108,
      fenceLanguage: 'typescript',
      dedent: 2,
    },
    {
      sourcePath: 'packages/platform-nodejs/src/index.ts',
      startLine: 1,
      endLine: 15,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/internal-node.ts',
      startLine: 124,
      endLine: 146,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/internal-node.ts',
      startLine: 147,
      endLine: 173,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/internal-node-listen.ts',
      startLine: 23,
      endLine: 107,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/internal-node.ts',
      startLine: 86,
      endLine: 122,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/internal-node-shutdown.ts',
      startLine: 26,
      endLine: 35,
      fenceLanguage: 'typescript',
    },
    {
      sourcePath: 'packages/platform-nodejs/src/node/node.test.ts',
      startLine: 16,
      endLine: 32,
      fenceLanguage: 'typescript',
    },
  ] as const;

  function sourceReference({ sourcePath, startLine, endLine }: RuntimeSourceExcerpt): string {
    return `${sourcePath}:${startLine}-${endLine}`;
  }

  function extractCodeBlock(markdown: string, excerpt: RuntimeSourceExcerpt): string {
    const reference = sourceReference(excerpt);
    const marker = `\`path:${reference}\``;
    const blockMarker = `${marker}\n\`\`\`${excerpt.fenceLanguage}\n`;
    const markerIndex = markdown.indexOf(blockMarker);
    expect(markerIndex, `missing source block marker ${marker}`).toBeGreaterThanOrEqual(0);
    expect(
      markdown.indexOf(blockMarker, markerIndex + blockMarker.length),
      `duplicate source block marker ${marker}`,
    ).toBe(-1);

    const codeStart = markerIndex + blockMarker.length;
    const closingFenceIndex = markdown.indexOf('\n```', codeStart);
    expect(closingFenceIndex, `missing code block for ${marker}`).toBeGreaterThan(codeStart);

    return markdown.slice(codeStart, closingFenceIndex);
  }

  function sourceBlockReferences(
    markdown: string,
  ): Array<{ reference: string; fenceLanguage: RuntimeSourceFenceLanguage }> {
    return [...markdown.matchAll(/`path:([^`]+:\d+-\d+)`\n```(typescript|json)\n/gu)].map((match) => ({
      reference: match[1],
      fenceLanguage: match[2] as RuntimeSourceFenceLanguage,
    }));
  }

  function assertExcerptCompleteness(markdown: string, documentationPath: string): void {
    expect(
      sourceBlockReferences(markdown),
      `${documentationPath} source blocks must match the complete excerpt list`,
    ).toEqual(
      excerpts.map((excerpt) => ({
        reference: sourceReference(excerpt),
        fenceLanguage: excerpt.fenceLanguage,
      })),
    );
  }

  function assertExcerptMatchesSource(excerpt: RuntimeSourceExcerpt, markdown: string, sourceText: string): void {
    const source = sourceText
      .split('\n')
      .slice(excerpt.startLine - 1, excerpt.endLine)
      .map((line) => line.slice(excerpt.dedent ?? 0))
      .join('\n');

    expect(extractCodeBlock(markdown, excerpt)).toBe(source);
  }

  it('keeps the canonical EN and KO excerpts identical to their cited runtime source ranges', () => {
    for (const excerpt of excerpts) {
      const source = readFileSync(join(repoRoot, excerpt.sourcePath), 'utf8');
      const documents = documentationPaths.map((documentationPath) => ({
        documentationPath,
        markdown: verifiedSourceFixture(documentationPath, 'runtime'),
      }));

      for (const document of documents) {
        assertExcerptCompleteness(document.markdown, document.documentationPath);
        assertExcerptMatchesSource(excerpt, document.markdown, source);
      }

      expect(extractCodeBlock(documents[1].markdown, excerpt)).toBe(extractCodeBlock(documents[0].markdown, excerpt));
    }
  });

  it('rejects a deleted or mutated advanced runtime source excerpt', () => {
    const bootstrapExcerpt = excerpts[0];
    const bootstrapReference = sourceReference(bootstrapExcerpt);
    const bootstrapSource = readFileSync(join(repoRoot, bootstrapExcerpt.sourcePath), 'utf8');
    const markdown = verifiedSourceFixture(documentationPaths[0], 'runtime');

    expect(() =>
      assertExcerptCompleteness(
        markdown.replace(`\`path:${bootstrapReference}\`\n\`\`\`${bootstrapExcerpt.fenceLanguage}\n`, ''),
        documentationPaths[0],
      ),
    ).toThrow(/source blocks must match the complete excerpt list/u);
    expect(() =>
      assertExcerptMatchesSource(
        bootstrapExcerpt,
        markdown.replace(
          'const logger = effectiveOptions.logger ?? createDefaultApplicationLogger();',
          'const logger = undefined;',
        ),
        bootstrapSource,
      ),
    ).toThrow();
  });

  it('rejects a missing or changed JSON fence for the runtime package excerpt', () => {
    const packageExcerpt = excerpts[3];
    const packageReference = sourceReference(packageExcerpt);
    const packageSource = readFileSync(join(repoRoot, packageExcerpt.sourcePath), 'utf8');
    const markdown = verifiedSourceFixture(documentationPaths[0], 'runtime');
    const jsonBlockMarker = `\`path:${packageReference}\`\n\`\`\`json\n`;

    expect(() =>
      assertExcerptCompleteness(
        markdown.replace(jsonBlockMarker, `\`path:${packageReference}\`\n`),
        documentationPaths[0],
      ),
    ).toThrow(/source blocks must match the complete excerpt list/u);
    expect(() =>
      assertExcerptCompleteness(
        markdown.replace(jsonBlockMarker, `\`path:${packageReference}\`\n\`\`\`typescript\n`),
        documentationPaths[0],
      ),
    ).toThrow(/source blocks must match the complete excerpt list/u);
    expect(() =>
      assertExcerptMatchesSource(
        packageExcerpt,
        markdown.replace(jsonBlockMarker, `\`path:${packageReference}\`\n\`\`\`typescript\n`),
        packageSource,
      ),
    ).toThrow();
  });
});

const removedRuntimeModuleFactoryNames = [
  'createMicroservicesModule',
  'createCqrsModule',
  'createEventBusModule',
  'createRedisModule',
] as const;

describe('enforceCliMigrationTransformDocs', () => {
  it('accepts documented migration transform selections', () => {
    expect(() => enforceCliMigrationTransformDocs()).not.toThrow();
  });

  it('rejects a documented transform that the CLI does not support', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/getting-started/migrate-from-nestjs.md'
        ? content.replace('--only imports,injectable', '--only imports,unsupported')
        : content;
    };

    expect(() => enforceCliMigrationTransformDocs(readText)).toThrow(/unsupported/u);
  });
});

function collectMarkdownFiles(relativeRoot: string): string[] {
  const absoluteRoot = resolve(repoRoot, relativeRoot);
  if (!existsSync(absoluteRoot)) {
    return [];
  }

  const stack = [absoluteRoot];
  const markdownFiles: string[] = [];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = resolve(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }

      if (entry.name.endsWith('.md')) {
        markdownFiles.push(fullPath);
      }
    }
  }

  return markdownFiles;
}

function requireWorkflowStepIndex(workflow: string, stepName: string): number {
  const index = workflow.indexOf(`- name: ${stepName}`);

  expect(index, `Expected workflow step "${stepName}" to exist`).toBeGreaterThanOrEqual(0);

  return index;
}

async function loadGovernanceInternals() {
  const governance = (await import('./verify-platform-consistency-governance.mjs')) as unknown as {
    changedFilesFromGit: (runCommand?: RunCommand, env?: { GITHUB_BASE_REF?: string }) => string[];
    enforceCoreReferenceBoundaryCompanions: (changedFiles: string[], readText?: (path: string) => string) => void;
    enforceContractCompanionUpdates: (
      changedFiles: string[],
      migrationGuideSnapshots?: Readonly<Record<string, { base: string; head: string }>>,
    ) => void;
    enforceHttpRequestGuideContracts: (readText?: (relativePath: string) => string) => void;
    enforceOpenApiMigrationDocumentStructure: (readText?: (relativePath: string) => string) => void;
    enforcePlatformFastifyEngineDocumentation: (readText?: (relativePath: string) => string) => void;
    enforcePlatformNodejsEngineDocumentation: (readText?: (relativePath: string) => string) => void;
    enforceNotificationsStatusDocumentationContract: (readText?: (relativePath: string) => string) => void;
    enforceSocketIoNodeEngineAlignment: (readText?: (relativePath: string) => string) => void;
    enforceStudioRuntimeBridgeDiscoverability: (readText?: (relativePath: string) => string) => void;
    enforceStudioReportBootstrapFailureCompanions: (
      changedFiles: string[],
      documentSnapshots?: Readonly<Record<string, { base: unknown; head: unknown }>>,
    ) => void;
    enforceStudioStaticGraphLimitsContract: (readText?: (relativePath: string) => string) => void;
  };

  return {
    ...governance,
    enforceContractCompanionUpdates(
      changedFiles: string[],
      migrationGuideSnapshots: Readonly<
        Record<string, { base: string; head: string }>
      > = unchangedEmailMigrationGuideSnapshots,
    ): void {
      governance.enforceContractCompanionUpdates(
        changedFiles,
        withUnchangedEmailMigrationSections(migrationGuideSnapshots),
      );
    },
  };
}

function hasDirectMainCall(sourceText: string, calleeName: string): boolean {
  const source = createSourceFile(
    'verify-platform-consistency-governance.mjs',
    sourceText,
    ScriptTarget.Latest,
    true,
    ScriptKind.JS,
  );

  return source.statements.some(
    (statement) =>
      isFunctionDeclaration(statement) &&
      statement.name?.text === 'main' &&
      statement.body?.statements.some(
        (mainStatement, index, mainStatements) =>
          !mainStatements
            .slice(0, index)
            .some((previousStatement) => isReturnStatement(previousStatement) || isThrowStatement(previousStatement)) &&
          isExpressionStatement(mainStatement) &&
          isCallExpression(mainStatement.expression) &&
          isIdentifier(mainStatement.expression.expression) &&
          mainStatement.expression.expression.text === calleeName,
      ),
  );
}

describe('isGovernedPackageSourcePath', () => {
  it('includes ordinary package source files', () => {
    expect(isGovernedPackageSourcePath('packages/core/src/module.ts')).toBe(true);
  });

  it('ignores installed fixture dependencies without exempting authored fixture source', () => {
    const dependencies = [
      'packages/prisma/node_modules/mongodb/src/client.ts',
      'packages/prisma/fixtures/after-commit/node_modules/.pnpm/mongodb@7/node_modules/mongodb/src/client.ts',
    ];
    const authored = [
      'packages/prisma/src/service.ts',
      'packages/prisma/fixtures/after-commit/src/bootstrap.ts',
      'packages/prisma/src/node_modules-helper.ts',
    ];
    const inspected: string[] = [];

    const violations = collectDirectProcessEnvViolations([...dependencies, ...authored], (path) => {
      inspected.push(path);
      return 'export const value = process.env.VALUE;';
    });

    expect(inspected).toEqual(authored);
    expect(violations.map((violation) => violation.path)).toEqual(authored);
  });

  it('excludes documented exceptions and non-governed paths', () => {
    expect(isGovernedPackageSourcePath('packages/cli/src/cli.ts')).toBe(false);
    expect(isGovernedPackageSourcePath('packages/cli/src/new/scaffold.ts')).toBe(false);
    expect(isGovernedPackageSourcePath('packages/core/src/module.test.ts')).toBe(false);
    expect(isGovernedPackageSourcePath('packages/core/src/module.spec.ts')).toBe(false);
    expect(isGovernedPackageSourcePath('packages/cli/scripts/local-test-env.mjs')).toBe(false);
    expect(isGovernedPackageSourcePath('integration-apps/realworld-api/src/app.ts')).toBe(false);
  });
});

describe('enforcePersistenceTransactionInterceptorCompatibility', () => {
  function readWithMutation(path: string, mutate: (source: string) => string): (relativePath: string) => string {
    return (relativePath) => {
      const source = readGovernanceText(relativePath);

      return relativePath === path ? mutate(source) : source;
    };
  }

  it.each([
    [
      'English Nest migration table claim that Drizzle retains an interceptor export',
      'docs/getting-started/migrate-from-nestjs.md',
      (source: string) =>
        source.replace(
          'Drizzle has no compatibility interceptor export.',
          '`DrizzleTransactionInterceptor` remains a deprecated 1.x compatibility bridge for existing imports.',
        ),
    ],
    [
      'Korean Nest migration table claim that Drizzle retains an interceptor export',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      (source: string) =>
        source.replace(
          'Drizzle은 호환성 interceptor export를 제공하지 않는다.',
          '`DrizzleTransactionInterceptor`는 기존 import를 위한 deprecated 1.x 호환성 bridge로 유지된다.',
        ),
    ],
    [
      'English Mongoose package-surface removal claim',
      'docs/reference/package-surface.md',
      (source: string) =>
        source.replace(
          '`@fluojs/mongoose` exports neither `createMongooseProviders(...)` nor\n`MongooseTransactionInterceptor`.',
          '`@fluojs/mongoose` exports `createMongooseProviders(...)` and\n`MongooseTransactionInterceptor`.',
        ),
    ],
    [
      'Korean Mongoose package-surface removal claim',
      'docs/reference/package-surface.ko.md',
      (source: string) =>
        source.replace(
          '`@fluojs/mongoose`는 `createMongooseProviders(...)`와\n`MongooseTransactionInterceptor`를 export하지 않습니다.',
          '`@fluojs/mongoose`는 `createMongooseProviders(...)`와\n`MongooseTransactionInterceptor`를 export합니다.',
        ),
    ],
    [
      'removed Drizzle interceptor reference',
      'packages/drizzle/README.md',
      (source: string) => `${source}\nDrizzleTransactionInterceptor`,
    ],
    [
      'removed facade constructor reference',
      'packages/drizzle/README.ko.md',
      (source: string) => `${source}\nDrizzleDatabase.createFacade`,
    ],
  ])('rejects a malformed canonical Drizzle %s', (_label, path, mutate) => {
    // Given: the canonical documentation with one obsolete or missing public path.
    const readText = readWithMutation(path, mutate);

    // When: the governance contract evaluates the mutated documentation.
    // Then: obsolete public paths and missing canonical request boundaries fail.
    expect(() => enforcePersistenceTransactionInterceptorCompatibility(readText)).toThrow();
  });
});

describe('enforceContractCompanionUpdates', () => {
  it('requires bilingual navigation contract, discoverability, and machine regression companions', async () => {
    // Given: a change to the HTTP-owned React navigation contract in either locale.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const complete = [
      'docs/contracts/react-navigation-payload.md',
      'docs/contracts/react-navigation-payload.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/react-navigation-payload-contract.mjs',
      'tooling/governance/react-navigation-payload-contract.d.mts',
      'tooling/governance/react-navigation-payload-contract.test.ts',
      'packages/react/src/client-navigation-payload.test.ts',
    ];

    // When / Then: each contract change needs the complete specific companion set.
    expect(() => enforceContractCompanionUpdates(complete)).not.toThrow();
    for (const missing of complete.slice(1)) {
      expect(() => enforceContractCompanionUpdates(complete.filter((path) => path !== missing))).toThrow(
        /React navigation payload contract updates must include/u,
      );
    }
    expect(() =>
      enforceContractCompanionUpdates(complete.filter((path) => path !== 'docs/contracts/react-navigation-payload.md')),
    ).toThrow(/React navigation payload contract updates must include/u);
    expect(() => enforceContractCompanionUpdates([...complete, 'packages/react/src/page-result.ts'])).toThrow(
      /packages\/react\/src\/navigation-payload\.test\.ts/u,
    );
    expect(() =>
      enforceContractCompanionUpdates([
        ...complete,
        'packages/react/src/page-result.ts',
        'packages/react/src/navigation-payload.test.ts',
      ]),
    ).not.toThrow();
  });

  it('requires final HTTP prefetch grant coverage and both package owners when the server seam changes', async () => {
    // Given: a navigation contract change accompanied by the React and HTTP implementation seams.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const complete = [
      'docs/contracts/react-navigation-payload.md',
      'docs/contracts/react-navigation-payload.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'docs/guides/react-user-concepts.md',
      'docs/guides/react-user-concepts.ko.md',
      'packages/react/README.md',
      'packages/react/README.ko.md',
      'packages/http/README.md',
      'packages/http/README.ko.md',
      'packages/react/src/client/navigation-payload.ts',
      'packages/react/src/client/store.ts',
      'packages/react/src/client/link.ts',
      'packages/react/src/client/provider.ts',
      'packages/react/src/page-result.ts',
      'packages/react/src/client-navigation-payload.test.ts',
      'packages/react/src/navigation-payload.test.ts',
      'packages/react/src/client.test.ts',
      'packages/http/src/dispatch/dispatch-response-policy.ts',
      'packages/http/src/dispatch/response-integration.ts',
      'packages/http/src/dispatch/dispatch-response-policy.test.ts',
      'packages/http/src/dispatch/dispatcher.test.ts',
      'tooling/governance/react-navigation-payload-contract.mjs',
      'tooling/governance/react-navigation-payload-contract.d.mts',
      'tooling/governance/react-navigation-payload-contract.test.ts',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      '.changeset/react-safe-prefetch-navigation-cache.md',
    ];

    // When / Then: every independently consumed public contract and HTTP grant regression is required.
    expect(() => enforceContractCompanionUpdates(complete)).not.toThrow();
    for (const missing of [
      'docs/guides/react-user-concepts.md',
      'docs/guides/react-user-concepts.ko.md',
      'packages/react/README.md',
      'packages/react/README.ko.md',
      'packages/http/README.md',
      'packages/http/README.ko.md',
      'packages/http/src/dispatch/dispatch-response-policy.test.ts',
      'packages/http/src/dispatch/dispatcher.test.ts',
      'packages/react/src/client.test.ts',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      '.changeset/react-safe-prefetch-navigation-cache.md',
    ]) {
      expect(() => enforceContractCompanionUpdates(complete.filter((path) => path !== missing))).toThrow(
        /React navigation prefetch contract updates must include/u,
      );
    }
    expect(() =>
      enforceContractCompanionUpdates(
        complete.filter((path) => path !== 'tooling/governance/react-navigation-payload-contract.d.mts'),
      ),
    ).toThrow(/React navigation payload contract updates must include/u);
  });

  it('does not confuse a v2-only media type update with a changed HTTP prefetch grant', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const protocol = "const NAVIGATION_CONTENT_TYPE = 'application/vnd.fluo.react-navigation+json;v=1';";
    const changedFiles = [
      'docs/contracts/react-navigation-payload.md',
      'docs/contracts/react-navigation-payload.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/react-navigation-payload-contract.mjs',
      'tooling/governance/react-navigation-payload-contract.d.mts',
      'tooling/governance/react-navigation-payload-contract.test.ts',
      'packages/react/src/client-navigation-payload.test.ts',
      'packages/react/src/page-result.ts',
      'packages/react/src/navigation-payload.test.ts',
      'packages/http/src/dispatch/dispatch-response-policy.ts',
    ];
    const httpPath = 'packages/http/src/dispatch/dispatch-response-policy.ts';
    const snapshots = {
      [httpPath]: {
        base: protocol,
        head: protocol.replace('v=1', 'v=2'),
      },
    };

    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).not.toThrow();
    expect(() =>
      enforceContractCompanionUpdates(changedFiles, {
        [httpPath]: { ...snapshots[httpPath], head: `${snapshots[httpPath].head}\n// prefetch policy changed` },
      }),
    ).toThrow(/React navigation prefetch contract updates must include/u);
  });

  it('requires bilingual context discoverability companions for release-contract changes', async () => {
    // Given: a release-governing contract update with its tooling and regression companion.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/contracts/release-governance.md',
      'tooling/release/verify-changeset-release-lane.mjs',
      'tooling/release/verify-changeset-release-lane.test.ts',
    ];

    // When: bilingual context companions are absent or present.
    // Then: platform governance requires them for discoverability.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/docs\/CONTEXT\.md/u);
    expect(() =>
      enforceContractCompanionUpdates([...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md']),
    ).not.toThrow();
  });

  it('requires context and tooling companions for package-surface contract changes', async () => {
    // Given: a bilingual package-surface contract update with its package regression.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/reference/package-surface.md',
      'docs/reference/package-surface.ko.md',
      'packages/redis/src/duplicate-registration.test.ts',
    ];

    // When: required discoverability and tooling companions are added incrementally.
    // Then: governance accepts only the complete contract change.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u);
    expect(() => enforceContractCompanionUpdates([...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md'])).toThrow(
      /CI\/tooling enforcement updates/u,
    );
    expect(() =>
      enforceContractCompanionUpdates([
        ...changedFiles,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/email-delivery.md',
        'docs/guides/email-delivery.ko.md',
        'tooling/governance/verify-platform-consistency-governance.mjs',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('requires discoverability and tooling companions for Next Pages request body framing (#4423)', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      '.changeset/nextjs-pages-request-body-framing.md',
      'packages/platform-nextjs/README.md',
      'packages/platform-nextjs/README.ko.md',
      'packages/platform-nextjs/src/pages-bridge.ts',
      'packages/platform-nextjs/src/pages-bridge.test.ts',
      'packages/platform-nextjs/src/pages-router.test.ts',
    ];
    const withContext = [...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
    const complete = [...withContext, 'tooling/governance/verify-platform-consistency-governance.test.ts'];
    const discoverabilityError = /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md discoverability updates/u;

    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(discoverabilityError);
    for (const missing of ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md']) {
      const incomplete = complete.filter((path) => path !== missing);
      expect(() => enforceContractCompanionUpdates(incomplete)).toThrow(discoverabilityError);
    }
    expect(() => enforceContractCompanionUpdates(withContext)).toThrow(/CI\/tooling enforcement updates/u);
    expect(() => enforceContractCompanionUpdates(complete)).not.toThrow();
  });

  it('requires context and governance regression companions for CQRS status contract updates', async () => {
    // Given: a bilingual CQRS status contract update with runtime-field regression evidence.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/architecture/cqrs.md',
      'docs/architecture/cqrs.ko.md',
      'docs/reference/package-surface.md',
      'docs/reference/package-surface.ko.md',
      'packages/cqrs/src/status.test.ts',
    ];

    // When: discoverability and governance companions are added.
    // Then: platform governance accepts only the complete change.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u);
    expect(() => enforceContractCompanionUpdates([...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md'])).toThrow(
      /CI\/tooling enforcement updates/u,
    );
    expect(() =>
      enforceContractCompanionUpdates([
        ...changedFiles,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
        'packages/queue/src/public-surface.test.ts',
        'packages/queue/src/public-surface.test.ts',
      ]),
    ).not.toThrow();
  });

  it('requires generic context companions for migration updates without bootstrap-only evidence', async () => {
    // Given: a bilingual NestJS HTTP migration update with complete Fastify raw-object coverage.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    // When: no bootstrap-only content proof is supplied.
    // Then: the generic contract companions remain mandatory.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
      /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
  });

  it('requires generic contract companions for Queue producer idempotency documentation', async () => {
    // Given: paired Queue producer documentation that exposes a public deduplication contract.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = ['packages/queue/README.md', 'packages/queue/README.ko.md'];

    // When / Then: discoverability and tooling evidence remain mandatory.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
      /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
    expect(() => enforceContractCompanionUpdates([...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md'])).toThrow(
      /CI\/tooling enforcement updates/u,
    );
    expect(() =>
      enforceContractCompanionUpdates([
        ...changedFiles,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
        'packages/queue/src/public-surface.test.ts',
      ]),
    ).not.toThrow();
  });

  it('does not classify a WebSocket IncomingMessage migration as a Fastify raw-context change', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const guides = ['docs/getting-started/migrate-from-nestjs.md', 'docs/getting-started/migrate-from-nestjs.ko.md'];
    const changedFiles = [
      ...guides,
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];
    const snapshots = Object.fromEntries(
      guides.map((path) => [
        path,
        {
          base: '- WebSocket migration: WebSocketModule uses IncomingMessage.',
          head: '- WebSocket migration: NodeWebSocketModule uses IncomingMessage.',
        },
      ]),
    );
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).not.toThrow();

    for (const token of ['context.request.raw', 'context.response.raw', 'FastifyRequest', 'FastifyReply']) {
      const explicitFastify = Object.fromEntries(
        guides.map((path) => [
          path,
          {
            ...snapshots[path],
            head: `${snapshots[path].head} ${token}`,
          },
        ]),
      );
      expect(() => enforceContractCompanionUpdates(changedFiles, explicitFastify)).toThrow(
        /Fastify raw request and response migration docs/u,
      );
    }
  });

  it('requires Fastify raw-object regression coverage for its migration documentation', async () => {
    // Given: Fastify raw-object migration and package documentation updates with their discoverability and tooling companions.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/platform-fastify/README.md',
      'packages/platform-fastify/README.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    // When: the Fastify adapter regression is absent or present.
    // Then: only the concrete runtime regression completes the documentation contract.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
      /packages\/platform-fastify\/src\/adapter\.test\.ts/u,
    );
    expect(() =>
      enforceContractCompanionUpdates([...changedFiles, 'packages/platform-fastify/src/adapter.test.ts']),
    ).not.toThrow();
  });

  it.each([
    ['Fastify package README', 'packages/platform-fastify/README.md'],
    ['Korean Fastify package README', 'packages/platform-fastify/README.ko.md'],
  ])(
    'rejects partial Fastify raw-object documentation updates for the %s',
    async (_label, partialDocumentationPath) => {
      // Given: one governed Fastify raw-object document and the ordinary contract companions.
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [
        partialDocumentationPath,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.mjs',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ];

      // When: the other governed Fastify raw-object documents are absent.
      // Then: no individual document can bypass the complete bilingual documentation contract.
      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
        /Fastify raw request and response migration docs must include all governed Fastify documentation/u,
      );
    },
  );

  it('fails closed when Nest bootstrap migration evidence lacks content snapshots', async () => {
    // Given: a Nest bootstrap migration update with its focused CLI regression.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/transforms/nestjs-migrate.ts',
      'packages/cli/src/transforms/nestjs-migrate.test.ts',
      'packages/cli/src/commands/migrate.ts',
      'packages/cli/src/commands/migrate.test.ts',
    ];

    // When: Fastify package documentation is unchanged but the migration diff is unavailable.
    // Then: governance cannot infer a bootstrap-only change and keeps the generic gate closed.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
      /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
  });

  it('allows only an explicit-adapter bootstrap table-row update without generic companions', async () => {
    // Given: bilingual migration guides change only their NestFactory bootstrap mapping.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/transforms/nestjs-migrate.ts',
      'packages/cli/src/transforms/nestjs-migrate.test.ts',
      'packages/cli/src/commands/migrate.ts',
      'packages/cli/src/commands/migrate.test.ts',
    ];
    const snapshots = {
      'docs/getting-started/migrate-from-nestjs.md': {
        base: [
          '# NestJS → fluo Migration Map',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` requires an adapter. |',
        ].join('\n'),
        head: [
          '# NestJS → fluo Migration Map',
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` preserves the bootstrap unless `--platform express` is selected. |',
        ].join('\n'),
      },
      'docs/getting-started/migrate-from-nestjs.ko.md': {
        base: [
          '# NestJS → fluo Migration Map',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()`에는 adapter가 필요하다. |',
        ].join('\n'),
        head: [
          '# NestJS → fluo Migration Map',
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` bootstrap은 `--platform express`를 선택할 때만 변환한다. |',
        ].join('\n'),
      },
    };

    // When: no Fastify or generic-contract region changed.
    // Then: the dedicated bootstrap exception permits only this content delta.
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).not.toThrow();
  });

  it('rejects a Fastify raw-object mutation in the Nest migration guide', async () => {
    // Given: the same bootstrap implementation evidence plus a Fastify raw-object contract mutation.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/transforms/nestjs-migrate.ts',
      'packages/cli/src/transforms/nestjs-migrate.test.ts',
      'packages/cli/src/commands/migrate.ts',
      'packages/cli/src/commands/migrate.test.ts',
    ];
    const snapshots = {
      'docs/getting-started/migrate-from-nestjs.md': {
        base: '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` requires an adapter. |',
        head: [
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` preserves the bootstrap unless `--platform express` is selected. |',
          'Fastify raw request access uses `context.request.raw` and `IncomingMessage`.',
        ].join('\n'),
      },
      'docs/getting-started/migrate-from-nestjs.ko.md': {
        base: '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()`에는 adapter가 필요하다. |',
        head: [
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` bootstrap은 `--platform express`를 선택할 때만 변환한다. |',
          'Fastify raw request는 `context.request.raw`와 `IncomingMessage`를 사용한다.',
        ].join('\n'),
      },
    };

    // When: Fastify runtime documentation changes without its governed companions.
    // Then: the Fastify runtime regression remains mandatory.
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).toThrow(
      /Fastify raw request and response migration docs must include all governed Fastify documentation/u,
    );
  });

  it('keeps generic companions mandatory when bootstrap-only migration evidence accompanies release governance', async () => {
    // Given: a valid bootstrap-only migration update and an independent governed contract change.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/transforms/nestjs-migrate.ts',
      'packages/cli/src/transforms/nestjs-migrate.test.ts',
      'packages/cli/src/commands/migrate.ts',
      'packages/cli/src/commands/migrate.test.ts',
      'docs/contracts/release-governance.md',
    ];
    const snapshots = {
      'docs/getting-started/migrate-from-nestjs.md': {
        base: [
          '# NestJS → fluo Migration Map',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` requires an adapter. |',
        ].join('\n'),
        head: [
          '# NestJS → fluo Migration Map',
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` preserves the bootstrap unless `--platform express` is selected. |',
        ].join('\n'),
      },
      'docs/getting-started/migrate-from-nestjs.ko.md': {
        base: [
          '# NestJS → fluo Migration Map',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()`에는 adapter가 필요하다. |',
        ].join('\n'),
        head: [
          '# NestJS → fluo Migration Map',
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `--platform express`를 선택하지 않으면 `listen()` bootstrap을 보존한다. |',
        ].join('\n'),
      },
    };

    // When / Then: the guide exception cannot suppress another contract trigger.
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).toThrow(
      /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
  });

  it('rejects a general cookie contract mutation in the Nest migration guide', async () => {
    // Given: a bootstrap row update also changes the cookie migration contract.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/transforms/nestjs-migrate.ts',
      'packages/cli/src/transforms/nestjs-migrate.test.ts',
      'packages/cli/src/commands/migrate.ts',
      'packages/cli/src/commands/migrate.test.ts',
    ];
    const snapshots = {
      'docs/getting-started/migrate-from-nestjs.md': {
        base: '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` requires an adapter. |',
        head: [
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` preserves the bootstrap unless `--platform express` is selected. |',
          'Use `setCookie` with `maxAgeSeconds` for cookie migration.',
        ].join('\n'),
      },
      'docs/getting-started/migrate-from-nestjs.ko.md': {
        base: '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()`에는 adapter가 필요하다. |',
        head: [
          '<!-- fluo-cli-bootstrap-automation-boundary: explicit-platform-express, numeric-literal-single-argument-listen, manual-host-callback-string-env-multiple-listen -->',
          '| `NestFactory.create(AppModule)` | `FluoFactory.create(AppModule, { adapter })` | `listen()` bootstrap은 `--platform express`를 선택할 때만 변환한다. |',
          '`setCookie`와 `maxAgeSeconds`로 cookie를 migration한다.',
        ].join('\n'),
      },
    };

    // When: a general contract region changes without the generic companions.
    // Then: governance fails closed instead of treating it as bootstrap-only.
    expect(() => enforceContractCompanionUpdates(changedFiles, snapshots)).toThrow(
      /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
  });

  describe('Queue producer migration contract companions', () => {
    const queueProducerMigrationChangedFiles = [
      'packages/queue/README.md',
      'packages/queue/README.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
    ];
    const contextCompanions = ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
    const toolingCompanion = 'tooling/governance/verify-platform-consistency-governance.mjs';
    const regressionCompanion = 'packages/queue/src/public-surface.test.ts';

    it('rejects a Queue producer migration missing only the English context companion', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [
        ...queueProducerMigrationChangedFiles,
        contextCompanions[1],
        toolingCompanion,
        regressionCompanion,
      ];

      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
        /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
      );
    });

    it('rejects a Queue producer migration missing only the Korean context companion', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [
        ...queueProducerMigrationChangedFiles,
        contextCompanions[0],
        toolingCompanion,
        regressionCompanion,
      ];

      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(
        /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
      );
    });

    it('accepts a Queue producer migration when the shared Fastify regression completes the companion set', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [
        ...queueProducerMigrationChangedFiles,
        ...contextCompanions,
        toolingCompanion,
        regressionCompanion,
      ];

      expect(() => enforceContractCompanionUpdates(changedFiles)).not.toThrow();
    });

    it('rejects a Queue producer migration with regression evidence but no tooling companion', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [...queueProducerMigrationChangedFiles, ...contextCompanions, regressionCompanion];

      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/CI\/tooling enforcement updates/u);
    });

    it('accepts independent tooling and regression companions for a Queue producer migration', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [
        ...queueProducerMigrationChangedFiles,
        ...contextCompanions,
        toolingCompanion,
        regressionCompanion,
      ];

      expect(() => enforceContractCompanionUpdates(changedFiles)).not.toThrow();
    });
  });

  describe('Lifecycle multi-provider contract companions', () => {
    const lifecycleChangedFiles = [
      'docs/architecture/lifecycle-and-shutdown.md',
      'docs/architecture/lifecycle-and-shutdown.ko.md',
      'packages/di/README.md',
      'packages/di/README.ko.md',
      'packages/runtime/README.md',
      'packages/runtime/README.ko.md',
    ];
    const contextCompanions = ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
    const regressionCompanion = 'packages/testing/src/module.test.ts';
    const toolingCompanion = 'tooling/governance/verify-platform-consistency-governance.test.ts';

    it('requires CI tooling enforcement for lifecycle multi-provider contract updates', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [...lifecycleChangedFiles, ...contextCompanions, regressionCompanion];

      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/CI\/tooling enforcement updates/u);
      expect(() => enforceContractCompanionUpdates([...changedFiles, toolingCompanion])).not.toThrow();
    });
  });

  describe('Lifecycle shutdown contract companions', () => {
    const lifecycleChangedFiles = [
      'docs/architecture/di-and-modules.md',
      'docs/architecture/di-and-modules.ko.md',
      'docs/architecture/lifecycle-and-shutdown.md',
      'docs/architecture/lifecycle-and-shutdown.ko.md',
      'packages/runtime/README.md',
      'packages/runtime/README.ko.md',
    ];
    const contextCompanions = ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'];
    const regressionCompanions = ['packages/runtime/src/application.test.ts', 'packages/runtime/src/bootstrap.test.ts'];
    const toolingCompanion = 'tooling/governance/verify-platform-consistency-governance.test.ts';

    it('requires context, regression, and tooling companions for shutdown contract updates', async () => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const changedFiles = [...lifecycleChangedFiles, ...regressionCompanions];

      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/docs\/CONTEXT\.md/u);
      expect(() => enforceContractCompanionUpdates([...changedFiles, ...contextCompanions])).toThrow(
        /CI\/tooling enforcement updates/u,
      );
      expect(() =>
        enforceContractCompanionUpdates([...changedFiles, ...contextCompanions, toolingCompanion]),
      ).not.toThrow();
    });
  });

  it.each([
    ['English Queue README', 'packages/queue/README.md'],
    ['Korean Queue README', 'packages/queue/README.ko.md'],
  ])('requires context companions for %s contract updates', async (_label, queueReadmePath) => {
    // Given: one Queue contract README and the governance regression that changes with it.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      queueReadmePath,
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      'packages/queue/src/public-surface.test.ts',
    ];

    // When: bilingual documentation-hub companions are absent or present.
    // Then: either Queue contract surface requires both discoverability updates.
    expect(() => enforceContractCompanionUpdates(changedFiles)).toThrow(/docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u);
    expect(() =>
      enforceContractCompanionUpdates([...changedFiles, 'docs/CONTEXT.md', 'docs/CONTEXT.ko.md']),
    ).not.toThrow();
  });

  it('accepts the connection identity regression for its HTTP runtime contract update', async () => {
    // Given: a bilingual HTTP runtime update backed by its focused connection regression.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/architecture/http-runtime.md',
      'docs/architecture/http-runtime.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      'packages/http/src/connection.test.ts',
    ];

    // When: the connection contract and its regression change together.
    // Then: unrelated isolation and manual-SSE regressions are not required.
    expect(() => enforceContractCompanionUpdates(changedFiles)).not.toThrow();
  });

  it('accepts the access log observer regression for its HTTP runtime contract update', async () => {
    // Given: a bilingual HTTP runtime update backed by the access log lifecycle regression.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const changedFiles = [
      'docs/architecture/http-runtime.md',
      'docs/architecture/http-runtime.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      'packages/http/src/access-log-observer.test.ts',
    ];

    // When: the access log contract and its focused lifecycle regression change together.
    // Then: unrelated isolation and manual-SSE regressions are not required.
    expect(() => enforceContractCompanionUpdates(changedFiles)).not.toThrow();
  });
});

describe('collectDirectProcessEnvViolations', () => {
  it('reports only ordinary package-source process.env access', () => {
    const files = [
      'packages/core/src/module.ts',
      'packages/cli/src/cli.ts',
      'packages/cli/src/new/scaffold.ts',
      'packages/core/src/module.test.ts',
      'packages/cli/scripts/local-test-env.mjs',
    ];

    const sources = new Map([
      ['packages/core/src/module.ts', 'export const port = process.env.PORT;\n'],
      ['packages/cli/src/cli.ts', 'process.env.npm_config_user_agent;\n'],
      ['packages/cli/src/new/scaffold.ts', 'return `process.env.PORT`;\n'],
      ['packages/core/src/module.test.ts', 'process.env.PORT = "3000";\n'],
      ['packages/cli/scripts/local-test-env.mjs', 'resolveSandboxRoot(process.env);\n'],
    ]);

    expect(collectDirectProcessEnvViolations(files, (path: string) => sources.get(path) ?? '')).toEqual([
      {
        excerpt: 'export const port = process.env.PORT;',
        line: 1,
        path: 'packages/core/src/module.ts',
      },
    ]);
  });
});

describe('enforceReactClientSubpathContract', () => {
  it('keeps client navigation isolated, exported, and documented', () => {
    expect(() => enforceReactClientSubpathContract()).not.toThrow();
  });
});

describe('enforceReactPageCatalogContract', () => {
  it('keeps compiled React page diagnostics aligned across source and bilingual docs', () => {
    expect(() => enforceReactPageCatalogContract()).not.toThrow();
  });

  it.each([
    "kind !== undefined && typeof kind !== 'string'",
    "kind: kind ?? 'http'",
    'params: params === undefined ? []',
  ])('rejects a removed canonical route validation marker: %s', (marker) => {
    const path = 'packages/diagnostics/src/studio-contracts.ts';
    const readText = (relativePath: string) => readGovernanceText(relativePath);
    const original = readText(path);
    const variant = original.replace(marker, '');
    expect(variant).not.toBe(original);

    const enforce = () =>
      enforceReactPageCatalogContract((relativePath: string) =>
        relativePath === path ? variant : readText(relativePath),
      );

    expect(enforce).toThrow(/packages\/diagnostics\/src\/studio-contracts\.ts/u);
  });
});

describe('enforceReactPageMetadataIdentityContract', () => {
  it('keeps metadata replacement identity aligned across source, evidence, and bilingual docs', () => {
    expect(() => enforceReactPageMetadataIdentityContract()).not.toThrow();
  });
});

describe('enforcePlatformShellLifecycleContract', () => {
  it('keeps strict lifecycle conflicts synchronized across bilingual public contracts', () => {
    expect(() => enforcePlatformShellLifecycleContract()).not.toThrow();
  });
});

describe('enforcePassportJsBridgeNestjsMigration', () => {
  it('keeps the current Passport.js bridge migration contract valid', () => {
    expect(() => enforcePassportJsBridgeNestjsMigration()).not.toThrow();
  });

  it('is called by the central platform consistency governance main path', () => {
    // Given
    const source = createSourceFile(
      'verify-platform-consistency-governance.mjs',
      readFileSync(join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'), 'utf8'),
      ScriptTarget.Latest,
      true,
      ScriptKind.JS,
    );
    let mainCallsPassportGuard = false;

    // When
    for (const statement of source.statements) {
      if (!isFunctionDeclaration(statement) || statement.name?.text !== 'main' || statement.body === undefined) {
        continue;
      }
      forEachChild(statement.body, function visit(node): void {
        if (
          isCallExpression(node) &&
          isIdentifier(node.expression) &&
          node.expression.text === 'enforcePassportJsBridgeNestjsMigration'
        ) {
          mainCallsPassportGuard = true;
        }
        forEachChild(node, visit);
      });
    }

    // Then
    expect(mainCallsPassportGuard).toBe(true);
  });
});

describe('enforceSocketIoNodeEngineAlignment', () => {
  it('accepts Socket.IO without a package-wide Node installation gate', async () => {
    const { enforceSocketIoNodeEngineAlignment } = await loadGovernanceInternals();

    expect(() => enforceSocketIoNodeEngineAlignment()).not.toThrow();
  });

  it.each(['>=22.0.0', '>=24.0.0 <27', nodeListenerEngineRange])(
    'rejects a Socket.IO Node installation gate %s and remains wired into central governance',
    async (nodeRange) => {
      const { enforceSocketIoNodeEngineAlignment } = await loadGovernanceInternals();
      const readText = (relativePath: string) => {
        if (relativePath === 'packages/socket.io/package.json') {
          return JSON.stringify({ engines: { node: nodeRange } });
        }

        return readGovernanceText(relativePath);
      };
      const governanceSource = readFileSync(
        join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
        'utf8',
      );

      expect(() => enforceSocketIoNodeEngineAlignment(readText)).toThrow(
        /@fluojs\/socket\.io must omit engines\.node/u,
      );
      expect(governanceSource).toContain('enforceSocketIoNodeEngineAlignment();');
    },
  );
});

describe('enforceMandatoryFirstPartyDependencyEngineAlignment', () => {
  it('selects only mandatory production importers when a lockfile-only resolution changes', () => {
    const previousLockfile = [
      'lockfileVersion: "9.0"',
      '',
      'importers:',
      '',
      '  packages/cli:',
      '    dependencies:',
      "      '@clack/prompts':",
      '        specifier: 1.3.0',
      '        version: 1.3.0',
      '    devDependencies:',
      '      vitest:',
      '        specifier: 3.2.4',
      '        version: 3.2.4',
      '',
      'packages:',
      '',
      "  '@clack/prompts@1.3.0':",
      "    engines: {node: '>=20.0.0'}",
      '',
      'snapshots:',
      '',
    ].join('\n');
    const manager =
      '---\nlockfileVersion: "9.0"\nimporters:\n  .:\n    packageManagerDependencies: {}\npackages: {}\n---\n';
    const lockfileOnlyMutation = previousLockfile
      .replace('version: 1.3.0', 'version: 1.4.0')
      .replace("'@clack/prompts@1.3.0'", "'@clack/prompts@1.4.0'")
      .replace("engines: {node: '>=20.0.0'}", "engines: {node: '>=20.12.0'}");
    const devDependencyOnlyMutation = previousLockfile.replace('version: 3.2.4', 'version: 3.2.5');
    const readText = (relativePath: string): string => {
      if (relativePath === 'pnpm-lock.yaml') {
        return lockfileOnlyMutation;
      }

      const content = readGovernanceText(relativePath);
      if (relativePath !== 'packages/cli/package.json') {
        return content;
      }

      const manifest = JSON.parse(content);
      return JSON.stringify({
        ...manifest,
        dependencies: { '@clack/prompts': '1.3.0' },
        engines: { node: '>=20.0.0' },
      });
    };

    const affectedPackageNames = mandatoryProductionImporterPackageNamesForLockfileChange(
      previousLockfile,
      lockfileOnlyMutation,
    );

    expect(affectedPackageNames).toEqual(new Set(['@fluojs/cli']));
    expect(
      mandatoryProductionImporterPackageNamesForLockfileChange(previousLockfile, manager + previousLockfile),
    ).toEqual(new Set());
    expect(
      mandatoryProductionImporterPackageNamesForLockfileChange(
        manager + previousLockfile,
        manager + lockfileOnlyMutation,
      ),
    ).toEqual(affectedPackageNames);
    expect(
      mandatoryProductionImporterPackageNamesForLockfileChange(previousLockfile, devDependencyOnlyMutation),
    ).toEqual(new Set());
    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, affectedPackageNames)).toThrow(
      /@fluojs\/cli engines\.node >=20\.0\.0 permits Node 20\.0\.0.*@clack\/prompts locked/u,
    );
  });

  it('rejects a direct third-party production dependency that excludes an advertised Node version', () => {
    const readText = (relativePath: string): string => {
      if (relativePath === 'pnpm-lock.yaml') {
        return [
          'lockfileVersion: "9.0"',
          '',
          'importers:',
          '',
          '  packages/cli:',
          '    dependencies:',
          "      '@clack/prompts':",
          '        specifier: 1.3.0',
          '        version: 1.3.0',
          '',
          'packages:',
          '',
          "  '@clack/prompts@1.3.0':",
          "    engines: {node: '>=20.12.0'}",
          '',
          'snapshots:',
          '',
        ].join('\n');
      }

      const content = readGovernanceText(relativePath);
      if (relativePath !== 'packages/cli/package.json') {
        return content;
      }

      const manifest = JSON.parse(content);
      return JSON.stringify({
        ...manifest,
        dependencies: { '@clack/prompts': '1.3.0' },
        engines: { node: '>=20.0.0' },
      });
    };

    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, new Set(['@fluojs/cli']))).toThrow(
      /@fluojs\/cli engines\.node >=20\.0\.0 permits Node 20\.0\.0.*@clack\/prompts/u,
    );
  });

  function readTextWithEngineRanges(packageRange: string, dependencyRange: string): (relativePath: string) => string {
    return (relativePath) => {
      const content = readGovernanceText(relativePath);

      if (relativePath === 'packages/prisma/package.json') {
        const manifest = JSON.parse(content) as Record<string, unknown>;

        return JSON.stringify({
          ...manifest,
          dependencies: { '@fluojs/core': 'workspace:*' },
          engines: { node: packageRange },
        });
      }

      if (relativePath === 'packages/core/package.json') {
        const manifest = JSON.parse(content) as Record<string, unknown>;

        return JSON.stringify({
          ...manifest,
          engines: { node: dependencyRange },
        });
      }

      return content;
    };
  }

  it('rejects a bare-major package range that exceeds a mandatory dependency cap', () => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        readTextWithEngineRanges('20', '<=20.0.0'),
        new Set(['@fluojs/prisma']),
      ),
    ).toThrow(/permits Node 20\.0\.1/u);
  });

  it('accepts compatible bare-major package and dependency ranges', () => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        readTextWithEngineRanges('20', '20'),
        new Set(['@fluojs/prisma']),
      ),
    ).not.toThrow();
  });

  it('rejects an explicit partial equality package range that exceeds a full-version dependency', () => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        readTextWithEngineRanges('=20', '20.0.0'),
        new Set(['@fluojs/prisma']),
      ),
    ).toThrow(/permits Node 20\.0\.1/u);
  });

  it.each([
    ['>=20.1', '>=20.1.0'],
    ['<20.2', '<20.2.0'],
    ['>20', '>=21.0.0'],
    ['20.0.0', '=20'],
  ])('accepts npm-equivalent partial comparator ranges %s and %s', (packageRange, dependencyRange) => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        readTextWithEngineRanges(packageRange, dependencyRange),
        new Set(['@fluojs/prisma']),
      ),
    ).not.toThrow();
  });

  it('rejects a partial less-than-or-equal package range that exceeds a full-version dependency', () => {
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        readTextWithEngineRanges('<=20', '<=20.0.0'),
        new Set(['@fluojs/prisma']),
      ),
    ).toThrow(/permits Node 20\.999\.999/u);
  });
});

describe('enforcePlatformFastifyEngineDocumentation', () => {
  const fastifyGuidePaths = ['packages/platform-fastify/README.md'] as const;

  it('pins the Fastify guide engine range to the platform manifest', async () => {
    const { enforcePlatformFastifyEngineDocumentation } = await loadGovernanceInternals();

    expect(() => enforcePlatformFastifyEngineDocumentation()).not.toThrow();
  });

  it('rejects Fastify guide engine drift and remains wired into central governance', async () => {
    const { enforcePlatformFastifyEngineDocumentation } = await loadGovernanceInternals();
    const readText = (relativePath: string) => {
      const content = readFileSync(join(repoRoot, relativePath), 'utf8');

      return relativePath === 'packages/platform-fastify/README.md'
        ? content.replace(nodeListenerEngineRange, '>=24.0.0 <28')
        : content;
    };
    const governanceSource = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );

    expect(() => enforcePlatformFastifyEngineDocumentation(readText)).toThrow(
      /README\.md ## Runtime Requirements section/u,
    );
    expect(governanceSource).toContain('enforcePlatformFastifyEngineDocumentation();');
  });

  it.each(fastifyGuidePaths)('rejects a level-three Fastify heading in %s', async (targetPath) => {
    const { enforcePlatformFastifyEngineDocumentation } = await loadGovernanceInternals();

    expect(() => enforcePlatformFastifyEngineDocumentation()).not.toThrow();
    expect(() =>
      enforcePlatformFastifyEngineDocumentation((relativePath) => {
        const content = readFileSync(join(repoRoot, relativePath), 'utf8');
        return relativePath === targetPath
          ? content.replace('## Runtime Requirements', '### Runtime Requirements')
          : content;
      }),
    ).toThrowError(/exactly one ## Runtime Requirements heading; found 0/u);
  });

  it.each(fastifyGuidePaths)('rejects an earlier duplicate Fastify heading in %s', async (targetPath) => {
    const { enforcePlatformFastifyEngineDocumentation } = await loadGovernanceInternals();

    expect(() => enforcePlatformFastifyEngineDocumentation()).not.toThrow();
    expect(() =>
      enforcePlatformFastifyEngineDocumentation((relativePath) => {
        const content = readFileSync(join(repoRoot, relativePath), 'utf8');
        return relativePath === targetPath
          ? content.replace(
              '## Runtime Requirements',
              `## Runtime Requirements\n\n\`engines.node ${nodeListenerEngineRange}\`\n\n## Runtime Requirements`,
            )
          : content;
      }),
    ).toThrowError(/exactly one ## Runtime Requirements heading; found 2/u);
  });

  it('rejects Fastify manifest engine drift from the guide section', async () => {
    const { enforcePlatformFastifyEngineDocumentation } = await loadGovernanceInternals();
    const readText = (relativePath: string) => {
      const content = readFileSync(join(repoRoot, relativePath), 'utf8');

      return relativePath === 'packages/platform-fastify/package.json'
        ? content.replace(nodeListenerEngineRange, '>=24.0.0 <28')
        : content;
    };

    expect(() => enforcePlatformFastifyEngineDocumentation(readText)).toThrow(
      /README\.md ## Runtime Requirements section/u,
    );
  });
});

describe('enforcePlatformNodejsEngineDocumentation', () => {
  it('pins both Raw Node.js guide engine ranges to the platform manifest', async () => {
    const { enforcePlatformNodejsEngineDocumentation } = await loadGovernanceInternals();

    expect(() => enforcePlatformNodejsEngineDocumentation()).not.toThrow();
  });

  it('rejects Raw Node.js guide engine drift and remains wired into central governance', async () => {
    const { enforcePlatformNodejsEngineDocumentation } = await loadGovernanceInternals();
    const readText = (relativePath: string) => {
      const content = readFileSync(join(repoRoot, relativePath), 'utf8');

      return relativePath === 'packages/platform-nodejs/README.md'
        ? content.replace(/(## Installation[\s\S]*?)\^24\.11\.0 \|\| \^26\.0\.0/u, '$1>=24.0.0 <28')
        : content;
    };
    const governanceSource = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );

    expect(() => enforcePlatformNodejsEngineDocumentation(readText)).toThrow(/README\.md ## Installation section/u);
    expect(governanceSource).toContain('enforcePlatformNodejsEngineDocumentation();');
  });

  it('rejects platform Node.js manifest engine drift', async () => {
    const { enforcePlatformNodejsEngineDocumentation } = await loadGovernanceInternals();
    const readText = (relativePath: string) => {
      const content = readFileSync(join(repoRoot, relativePath), 'utf8');

      return relativePath === 'packages/platform-nodejs/package.json'
        ? content.replace(nodeListenerEngineRange, '>=24.0.0 <28')
        : content;
    };

    expect(() => enforcePlatformNodejsEngineDocumentation(readText)).toThrow(
      /README\.md ## Installation section must state @fluojs\/platform-nodejs engines\.node >=24\.0\.0 <28\./u,
    );
    expect(() => enforcePlatformNodejsEngineDocumentation()).not.toThrow();
  });

  it.each(['packages/platform-nodejs/README.md'])(
    'rejects a level-three installation heading in %s',
    async (targetPath) => {
      const { enforcePlatformNodejsEngineDocumentation } = await loadGovernanceInternals();
      const readText = (relativePath: string) => {
        const content = readFileSync(join(repoRoot, relativePath), 'utf8');

        return relativePath === targetPath ? content.replace('## Installation', '### Installation') : content;
      };

      expect(() => enforcePlatformNodejsEngineDocumentation(readText)).toThrowError(
        /must include exactly one ## Installation heading; found 0\./u,
      );
      expect(() => enforcePlatformNodejsEngineDocumentation()).not.toThrow();
    },
  );

  it.each(['packages/platform-nodejs/README.md'])(
    'rejects a duplicate installation heading in %s',
    async (targetPath) => {
      const { enforcePlatformNodejsEngineDocumentation } = await loadGovernanceInternals();
      const readText = (relativePath: string) => {
        const content = readFileSync(join(repoRoot, relativePath), 'utf8');

        return relativePath === targetPath
          ? content.replace('## Installation', `## Installation\n\n\`${nodeListenerEngineRange}\`\n\n## Installation`)
          : content;
      };

      expect(() => enforcePlatformNodejsEngineDocumentation(readText)).toThrowError(
        /must include exactly one ## Installation heading; found 2\./u,
      );
      expect(() => enforcePlatformNodejsEngineDocumentation()).not.toThrow();
    },
  );
});

describe('enforceHttpCustomMethodContract', () => {
  it('keeps custom method authoring, adapter fallback, and portability evidence synchronized', () => {
    expect(() => enforceHttpCustomMethodContract()).not.toThrow();
  });

  it('admits only stable Node 24 from 24.11 and stable Node 26', () => {
    for (const version of ['24.11.0', '24.20.0', '26.0.0', '26.8.1']) {
      expect(isSupportedNodeListenerVersion(version)).toBe(true);
    }

    for (const version of [
      '20.19.2',
      '20.19.3',
      '20.20.0',
      '21.7.3',
      '22.0.0',
      '22.1.0',
      '22.2.0',
      '22.21.0',
      '23.0.0',
      '24.0.0',
      '24.10.99',
      '24.11.0-rc.1',
      '25.0.0',
      '25.99.99',
      '26.1.0-pre',
      '27.0.0',
    ]) {
      expect(isSupportedNodeListenerVersion(version)).toBe(false);
    }
  });
});

describe('enforceHttpAdapterPortabilityDocumentationContract', () => {
  it('keeps the complete HTTP portability suite and companion contract discoverable', () => {
    expect(() => enforceHttpAdapterPortabilityDocumentationContract()).not.toThrow();
  });

  it('rejects a discoverability document missing a required suite identifier', () => {
    const readText = (relativePath: string) => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/CONTEXT.md' ? content.replace('assertReportsHttpsStartupUrl(...)', '') : content;
    };

    expect(() => enforceHttpAdapterPortabilityDocumentationContract(readText)).toThrow(
      /docs\/CONTEXT\.md must keep assertReportsHttpsStartupUrl discoverable/u,
    );
  });

  it('rejects a companion checklist missing portable response cookie coverage', () => {
    const readText = (relativePath: string) => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/contracts/platform-conformance-authoring-checklist.md'
        ? content.replace('assertSupportsPortableResponseCookies()', '')
        : content;
    };

    expect(() => enforceHttpAdapterPortabilityDocumentationContract(readText)).toThrow(
      /platform-conformance-authoring-checklist\.md must keep the HTTP portability companion contract marker assertSupportsPortableResponseCookies/u,
    );
  });

  it('rejects removal of the canonical single-byte-range assertion', () => {
    const readText = (relativePath: string) => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/CONTEXT.md' ? content.replace('assertSupportsSingleByteRanges()', '') : content;
    };

    expect(() => enforceHttpAdapterPortabilityDocumentationContract(readText)).toThrow(
      /docs\/CONTEXT\.md must keep assertSupportsSingleByteRanges\(\) discoverable/u,
    );
  });
});

describe('enforceReactServerFunctionContract', () => {
  it('keeps signed action transport, HTTP lifecycle, security limits, and bilingual docs aligned', () => {
    expect(() => enforceReactServerFunctionContract()).not.toThrow();
  });
});

describe('enforceNoDirectProcessEnvInOrdinaryPackageSource', () => {
  it('throws with actionable context when violations exist', () => {
    expect(() =>
      enforceNoDirectProcessEnvInOrdinaryPackageSource(
        ['packages/http/src/bad.ts'],
        () => 'const secret = process.env.JWT_SECRET;\n',
      ),
    ).toThrowError(/packages\/http\/src\/bad.ts:1/);
  });

  it('passes when only approved exceptions and tests use process.env', () => {
    expect(() =>
      enforceNoDirectProcessEnvInOrdinaryPackageSource(
        ['packages/cli/src/cli.ts', 'packages/cli/src/new/scaffold.ts', 'packages/runtime/src/node.test.ts'],
        (path: string) => {
          if (path === 'packages/cli/src/cli.ts') {
            return 'process.env.npm_config_user_agent;\n';
          }

          if (path === 'packages/cli/src/new/scaffold.ts') {
            return 'return `process.env.PORT`;\n';
          }

          return 'process.env.PORT = "4321";\n';
        },
      ),
    ).not.toThrow();
  });
});

describe('collectNodeGlobalBufferViolations', () => {
  it('reports Buffer usage only in the cloudflare-workers service source file', () => {
    const files = [
      'packages/websockets/src/cloudflare-workers/cloudflare-workers-service.ts',
      'packages/core/src/module.ts',
    ];

    const sources = new Map([
      [
        'packages/websockets/src/cloudflare-workers/cloudflare-workers-service.ts',
        'export const size = Buffer.byteLength(payload);\n',
      ],
      ['packages/core/src/module.ts', 'const buf = Buffer.from("ignored");\n'],
    ]);

    expect(collectNodeGlobalBufferViolations(files, (path: string) => sources.get(path) ?? '')).toEqual([
      {
        excerpt: 'export const size = Buffer.byteLength(payload);',
        line: 1,
        path: 'packages/websockets/src/cloudflare-workers/cloudflare-workers-service.ts',
      },
    ]);
  });
});

describe('enforceNoNodeGlobalBufferInCloudflareWorkerServices', () => {
  it('throws with actionable context when Buffer is used in a service file', () => {
    expect(() =>
      enforceNoNodeGlobalBufferInCloudflareWorkerServices(
        ['packages/websockets/src/cloudflare-workers/cloudflare-workers-service.ts'],
        () => 'const data = Buffer.from(payload);\n',
      ),
    ).toThrowError(/packages\/websockets\/src\/cloudflare-workers\/cloudflare-workers-service\.ts:1/);
  });

  it('passes when service files use Web-standard alternatives instead of Buffer', () => {
    expect(() =>
      enforceNoNodeGlobalBufferInCloudflareWorkerServices(
        ['packages/websockets/src/cloudflare-workers/cloudflare-workers-service.ts'],
        () => 'const encoded = new TextEncoder().encode(payload);\n',
      ),
    ).not.toThrow();
  });
});

describe('enforceHttpRequestGuideContracts', () => {
  const guardRegressionCases = ['docs/guides/http-request.md', 'docs/guides/http-request.ko.md'] as const;
  const bunRegressionCases = ['docs/guides/bun-host.md', 'docs/guides/bun-host.ko.md'] as const;

  it('accepts the current bilingual Guard and Bun request-binding examples', async () => {
    const { enforceHttpRequestGuideContracts } = await loadGovernanceInternals();

    expect(() => enforceHttpRequestGuideContracts()).not.toThrow();
  });

  it.each(guardRegressionCases)('rejects an additional two-argument Guard signature in %s', async (targetPath) => {
    const { enforceHttpRequestGuideContracts } = await loadGovernanceInternals();

    expect(() =>
      enforceHttpRequestGuideContracts((relativePath) => {
        const content = readGovernanceText(relativePath);
        return relativePath === targetPath
          ? `${content}\n\n\`\`\`typescript\ncanActivate(input, ctx) {\n  return ctx.requestContext.request.headers['x-role'];\n}\n\`\`\`\n`
          : content;
      }),
    ).toThrowError(/one-argument GuardContext signature/u);
  });

  it.each(bunRegressionCases)(
    'rejects decoy RequestContext text when second controller argument guidance is removed from %s',
    async (targetPath) => {
      const { enforceHttpRequestGuideContracts } = await loadGovernanceInternals();

      expect(() =>
        enforceHttpRequestGuideContracts((relativePath) => {
          const content = readGovernanceText(relativePath);
          return relativePath === targetPath
            ? content
                .split(/\n\s*\n/gu)
                .map((paragraph) =>
                  paragraph.includes('`@RequestDto(...)`') &&
                  paragraph.includes('`@FromBody(...)`') &&
                  paragraph.includes('`@FromHeader(...)`')
                    ? '`@RequestDto(...)`, `@FromBody(...)`, and `@FromHeader(...)` stay portable. `RequestContext` is public.'
                    : paragraph,
                )
                .join('\n\n')
            : content;
        }),
      ).toThrowError(/second controller argument/u);
    },
  );
});

describe('enforceCloudflareWorkersLifecycleDocsSync', () => {
  const additiveWorkerEnvContradictions = [
    [
      'packages/platform-cloudflare-workers/README.md',
      'Fetch-time Worker env can be mapped into `ConfigModule.forRoot(...)` during bootstrap.',
    ],
    [
      'packages/platform-cloudflare-workers/README.ko.md',
      'Fetch-time Worker env binding은 bootstrap 중 `ConfigModule.forRoot(...)`로 매핑할 수 있습니다.',
    ],
    ['docs/guides/worker-host.md', 'Map request-bound Worker env into `@fluojs/config` during bootstrap.'],
    [
      'docs/guides/worker-host.ko.md',
      'Worker env binding은 매핑해야 하며 `ConfigModule.forRoot(...)` bootstrap provider에서 사용합니다.',
    ],
    [
      'docs/getting-started/migrate-from-nestjs.md',
      'Fetch-time Worker env can be mapped into `ConfigModule.forRoot(...)` during bootstrap.',
    ],
    [
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'Fetch-time Worker env binding은 bootstrap 중 `ConfigModule.forRoot(...)`로 매핑할 수 있습니다.',
    ],
    [
      'packages/platform-cloudflare-workers/README.md',
      'Map request-bound Worker env into `@fluojs/config` during bootstrap.',
    ],
    ['docs/CONTEXT.md', 'Fetch-time Worker env can be mapped into `ConfigModule.forRoot(...)` during bootstrap.'],
    [
      'docs/CONTEXT.ko.md',
      'Fetch-time Worker env binding은 bootstrap 중 `ConfigModule.forRoot(...)`로 매핑할 수 있습니다.',
    ],
  ] as const;

  it('reports the governed surface when Workers lifecycle guidance drifts', () => {
    expect(() => enforceCloudflareWorkersLifecycleDocsSync(() => '')).toThrowError(
      /packages\/platform-cloudflare-workers\/README\.md/,
    );
  });

  it('rejects bootstrap-provider guidance for request-bound Worker env', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath !== 'packages/platform-cloudflare-workers/README.md') {
        return content;
      }

      const mutated = content.replace(
        /cannot\s+supply `ConfigModule\.forRoot\(\.\.\.\)` or singleton bootstrap providers/u,
        'Map fetch-time bindings into `ConfigModule.forRoot(...)` or singleton bootstrap providers',
      );
      expect(mutated).not.toBe(content);
      return mutated;
    };

    expect(() => enforceCloudflareWorkersLifecycleDocsSync(readText)).toThrowError(
      /packages\/platform-cloudflare-workers\/README\.md.*cannot supply/u,
    );
  });

  it.each(additiveWorkerEnvContradictions)(
    'rejects additive contradictory Worker env guidance in %s',
    (targetPath, contradictoryClaim) => {
      const readText = (relativePath: string): string => {
        const content = readGovernanceText(relativePath);
        return relativePath === targetPath ? `${content}\n${contradictoryClaim}\n` : content;
      };

      expect(() => enforceCloudflareWorkersLifecycleDocsSync(readText)).toThrowError(targetPath);
    },
  );

  it.each(['.md', '.ko.md'])('rejects an inactive Workers environment guide link in CONTEXT%s', (suffix) => {
    const target = `docs/CONTEXT${suffix}`;
    const guide = `../packages/platform-cloudflare-workers/docs/guides/environment${suffix}`;
    const context = readGovernanceText(target);
    const stale = context.replaceAll(guide, `../packages/platform-cloudflare-workers/README${suffix}`);
    expect(stale).not.toBe(context);

    const readWithStaleLink = (path: string) =>
      path === target ? `${stale}\n<!-- [Environment](${guide}) -->\n` : readGovernanceText(path);

    expect(() => enforceCloudflareWorkersLifecycleDocsSync(readWithStaleLink)).toThrowError(guide);
  });

  it('accepts synchronized fetch-time Worker env guidance', () => {
    expect(() => enforceCloudflareWorkersLifecycleDocsSync()).not.toThrow();
  });

  it('accepts equivalent soft wrapping of the Worker binding contract', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      if (relativePath !== 'packages/platform-cloudflare-workers/README.md') return content;
      const wrapped = content
        .replace(
          /cannot\s+supply `ConfigModule\.forRoot\(\.\.\.\)` or singleton bootstrap providers/u,
          'cannot\nsupply `ConfigModule.forRoot(...)` or singleton bootstrap providers',
        )
        .replace(/application-shaped\s+values/u, 'application-shaped\nvalues');
      return wrapped;
    };
    expect(() => enforceCloudflareWorkersLifecycleDocsSync(readText)).not.toThrow();
  });
});

describe('enforceExpressRuntimeMigrationDocsSync', () => {
  it('reports the governed surface when Express runtime or migration guidance drifts', () => {
    expect(() => enforceExpressRuntimeMigrationDocsSync(() => '')).toThrowError(
      /packages\/platform-express\/README\.md/,
    );
  });

  it('rejects drift between the Express factory public type and concrete adapter construction', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath !== 'packages/platform-express/src/adapter.ts') {
        return content;
      }

      return content.replace('): ExpressHttpApplicationAdapter {', '): HttpApplicationAdapter {');
    };

    expect(() => enforceExpressRuntimeMigrationDocsSync(readText)).toThrowError(
      /packages\/platform-express\/src\/adapter\.ts/,
    );
  });

  it('rejects getListenTarget examples without concrete static creation', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath !== 'docs/guides/express-listener.md') {
        return content;
      }

      const invalidExample = content.replaceAll(
        'const adapter = ExpressHttpApplicationAdapter.create(',
        'const adapter = unknownAdapter(',
      );

      return `${invalidExample}\n<!-- ExpressHttpApplicationAdapter.create(); adapter.getListenTarget() -->\n`;
    };

    expect(() => enforceExpressRuntimeMigrationDocsSync(readText)).toThrowError(/docs\/guides\/express-listener\.md/);
  });

  it('accepts the synchronized Express runtime and migration guidance', () => {
    expect(() => enforceExpressRuntimeMigrationDocsSync()).not.toThrow();
  });
});

describe('officialTransportDocsPackages', () => {
  it('includes platform-socket.io for docs-hub transport discoverability enforcement', async () => {
    const governanceModule = (await import('./verify-platform-consistency-governance.mjs')) as unknown as {
      getOfficialTransportDocsPackages: () => string[];
    };

    expect(governanceModule.getOfficialTransportDocsPackages()).toContain('@fluojs/socket.io');
  });
});

describe('changedFilesFromGit', () => {
  it('fails closed when merge-base cannot be computed', async () => {
    const { changedFilesFromGit } = await loadGovernanceInternals();
    const runCommand = () => ({ status: 1, stdout: '' });

    expect(() => changedFilesFromGit(runCommand, { GITHUB_BASE_REF: 'main' })).toThrowError(
      /unable to compute merge-base with origin\/main/,
    );
  });

  it('fails closed when diff cannot be computed after merge-base resolves', async () => {
    const { changedFilesFromGit } = await loadGovernanceInternals();
    const results: GitResult[] = [
      { status: 0, stdout: 'abc123\n' },
      { status: 1, stdout: '' },
    ];
    const runCommand = () => results.shift() ?? { status: 1, stdout: '' };

    expect(() => changedFilesFromGit(runCommand, { GITHUB_BASE_REF: 'main' })).toThrowError(
      /unable to compute changed files from git diff/,
    );
  });

  it('returns changed files from the merge-base diff', async () => {
    const { changedFilesFromGit } = await loadGovernanceInternals();
    const calls: string[][] = [];
    const results: GitResult[] = [
      { status: 0, stdout: 'abc123\n' },
      { status: 0, stdout: 'docs/CONTEXT.md\n.github/workflows/ci.yml\n' },
      { status: 0, stdout: 'tooling/governance/verify-platform-consistency-governance.mjs\n' },
      { status: 0, stdout: 'tooling/governance/verify-platform-consistency-governance.test.ts\n' },
      { status: 0, stdout: 'packages/testing/src/conformance/platform-consistency-governance-docs.test.ts\n' },
    ];
    const runCommand = (_command: string, args: string[]) => {
      calls.push(args);
      return results.shift() ?? { status: 1, stdout: '' };
    };

    expect(changedFilesFromGit(runCommand, { GITHUB_BASE_REF: 'main' })).toEqual([
      '.github/workflows/ci.yml',
      'docs/CONTEXT.md',
      'packages/testing/src/conformance/platform-consistency-governance-docs.test.ts',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ]);
    expect(calls).toEqual([
      ['merge-base', 'HEAD', 'origin/main'],
      ['diff', '--name-only', 'abc123...HEAD'],
      ['diff', '--name-only'],
      ['diff', '--name-only', '--cached'],
      ['ls-files', '--others', '--exclude-standard'],
    ]);
  });
});

describe('enforceCoreReferenceBoundaryCompanions', () => {
  it.each([
    ['docs/reference/core-metadata.md', 'ensureMetadataSymbol()'],
    ['docs/reference/core-metadata.ko.md', '@fluojs/core/request-pipeline'],
    ['docs/reference/decorator-defaults.md', '@fluojs/core/internal'],
    ['docs/reference/decorator-defaults.ko.md', 'context.metadata'],
  ])('rejects a missing boundary in %s without a chapter change', async (owner, token) => {
    const { enforceCoreReferenceBoundaryCompanions } = await loadGovernanceInternals();
    expect(() =>
      enforceCoreReferenceBoundaryCompanions([], (path: string) => {
        const content = readGovernanceText(path);
        return path === owner ? content.replaceAll(token, '') : content;
      }),
    ).toThrow(`${owner} must keep ${token}`);
  });
  it.each([
    ['docs/reference/core-metadata.md', 'getInjectionSchema', 2],
    ['docs/reference/core-metadata.ko.md', 'getInjectionSchema', 2],
    ['docs/reference/decorator-defaults.md', 'defineInjectionMetadata', 1],
    ['docs/reference/decorator-defaults.ko.md', 'defineInjectionMetadata', 1],
  ] as const)(
    'resolves injection source citations to the complete declaration in %s',
    (chapterPath, declarationName, citationCount) => {
      // Given: the real injection declarations and the chapter's path:line references.
      const source = createSourceFile(
        'injection.ts',
        readFileSync(join(repoRoot, 'packages/core/src/metadata/injection.ts'), 'utf8'),
        ScriptTarget.Latest,
        true,
      );
      const declaration = source.statements
        .filter(isFunctionDeclaration)
        .find((statement) => statement.name?.text === declarationName);
      if (declaration === undefined) {
        throw new TypeError(`Expected injection declaration ${declarationName}.`);
      }
      const chapter = readFileSync(join(repoRoot, chapterPath), 'utf8');

      // When: every citation is resolved to its inclusive source range.
      const ranges = [...chapter.matchAll(/`path:packages\/core\/src\/metadata\/injection\.ts:(\d+)-(\d+)`/gu)].map(
        (match) => [Number(match[1]), Number(match[2])],
      );

      // Then: citations start at the export and end at the declaration's closing brace.
      expect(ranges).toHaveLength(citationCount);
      for (const range of ranges) {
        expect(range).toEqual([
          source.getLineAndCharacterOfPosition(declaration.getStart(source)).line + 1,
          source.getLineAndCharacterOfPosition(declaration.getEnd() - 1).line + 1,
        ]);
      }
    },
  );

  it('keeps the advanced metadata key-merge examples synchronized with core source', () => {
    // Given: the authoritative core implementation and both localized chapter mirrors.
    const source = readFileSync(join(repoRoot, 'packages/core/src/metadata/shared.ts'), 'utf8');
    const english = readFileSync(join(repoRoot, 'docs/reference/core-metadata.md'), 'utf8');
    const korean = readFileSync(join(repoRoot, 'docs/reference/core-metadata.ko.md'), 'utf8');

    // When: the implementation and path-anchored documentation examples are extracted.
    const implementationMatch = /export function mergeMetadataPropertyKeys[\s\S]*?\n\}\n/u.exec(source);
    const documentedExamplePattern =
      /`path:packages\/core\/src\/metadata\/shared\.ts:396-417`\n```typescript\n([\s\S]*?)\n```/u;
    const englishMatch = documentedExamplePattern.exec(english);
    const koreanMatch = documentedExamplePattern.exec(korean);

    if (!implementationMatch || !englishMatch || !koreanMatch) {
      throw new TypeError('Expected the core metadata key-merge implementation and both documented examples.');
    }

    const implementation = implementationMatch[0].trimEnd();

    // Then: each mirror presents the exact ordered Map-key merge implemented by core.
    expect([englishMatch[1], koreanMatch[1]]).toEqual([implementation, implementation]);
  });

  it('requires advanced metadata chapter EN/KO companions to change together', async () => {
    const { enforceCoreReferenceBoundaryCompanions } = await loadGovernanceInternals();

    expect(() => enforceCoreReferenceBoundaryCompanions(['docs/reference/core-metadata.md'])).toThrowError(
      /docs\/reference\/core-metadata\.md and docs\/reference\/core-metadata\.ko\.md/,
    );
  });

  it('requires executable regression evidence for core reference boundary guidance', async () => {
    const { enforceCoreReferenceBoundaryCompanions } = await loadGovernanceInternals();

    expect(() =>
      enforceCoreReferenceBoundaryCompanions([
        'docs/reference/core-metadata.md',
        'docs/reference/core-metadata.ko.md',
        'docs/reference/decorator-defaults.md',
        'docs/reference/decorator-defaults.ko.md',
      ]),
    ).toThrowError(/executable regression evidence/);
  });

  it('accepts the core reference boundary range when package or governance regression tests change', async () => {
    const { enforceCoreReferenceBoundaryCompanions } = await loadGovernanceInternals();

    expect(() =>
      enforceCoreReferenceBoundaryCompanions([
        'docs/reference/core-metadata.md',
        'docs/reference/core-metadata.ko.md',
        'docs/reference/decorator-defaults.md',
        'docs/reference/decorator-defaults.ko.md',
        'packages/core/src/public-api.test.ts',
        'packages/core/src/request-pipeline-public-api.test.ts',
      ]),
    ).not.toThrow();
  });
});

describe('enforceContractCompanionUpdates', () => {
  const httpRuntimeContractChangedFiles = [
    'docs/architecture/http-runtime.md',
    'docs/architecture/http-runtime.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'tooling/governance/verify-platform-consistency-governance.mjs',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
    'tooling/governance/http-runtime-isolation.test.ts',
    'packages/http/src/dispatch/dispatcher-manual-sse-lifecycle.test.ts',
  ] as const;

  it.each([
    [
      'English architecture contract',
      'docs/architecture/http-runtime.md',
      /http-runtime\.md and docs\/architecture\/http-runtime\.ko\.md/u,
    ],
    [
      'Korean architecture contract',
      'docs/architecture/http-runtime.ko.md',
      /http-runtime\.md and docs\/architecture\/http-runtime\.ko\.md/u,
    ],
    ['English context companion', 'docs/CONTEXT.md', /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u],
    ['Korean context companion', 'docs/CONTEXT.ko.md', /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u],
    [
      'governance implementation',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      /verify-platform-consistency-governance\.mjs/u,
    ],
    [
      'changed-path regression',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
      /verify-platform-consistency-governance\.test\.ts/u,
    ],
    [
      'canonical HTTP isolation regression',
      'tooling/governance/http-runtime-isolation.test.ts',
      /http-runtime-isolation\.test\.ts/u,
    ],
    [
      'manual SSE lifecycle regression',
      'packages/http/src/dispatch/dispatcher-manual-sse-lifecycle.test.ts',
      /dispatcher-manual-sse-lifecycle\.test\.ts/u,
    ],
  ] as const)(
    'rejects removal of the required %s from an HTTP runtime contract change',
    async (_companion, removedPath, expectedError) => {
      // Given: an HTTP runtime contract update with every exact companion present.
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

      // When: exactly one enforcement companion is absent.
      const changedFiles = httpRuntimeContractChangedFiles.filter((path) => path !== removedPath);

      // Then: its own enforcement category rejects the incomplete change.
      expect(() => enforceContractCompanionUpdates(changedFiles)).toThrowError(expectedError);
    },
  );

  it('accepts a complete HTTP runtime contract changed-file fixture', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() => enforceContractCompanionUpdates([...httpRuntimeContractChangedFiles])).not.toThrow();
  });

  it('requires byte-range and canonical listener-harness evidence for byte-range runtime changes', async () => {
    // Given
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const byteRangeRuntimeChange = [...httpRuntimeContractChangedFiles];

    // When / Then
    for (const runtimeSourcePath of [
      'packages/http/src/byte-range-response.ts',
      'packages/http/src/dispatch/byte-range-response.ts',
    ]) {
      expect(() => enforceContractCompanionUpdates([...byteRangeRuntimeChange, runtimeSourcePath])).toThrow(
        /byte-range runtime contract changes/u,
      );
    }
    expect(() =>
      enforceContractCompanionUpdates([
        ...byteRangeRuntimeChange,
        'packages/http/src/byte-range-response.ts',
        'packages/http/src/dispatch/conditional-request-policy.test.ts',
        'packages/http/src/dispatch/byte-range-response.test.ts',
        'packages/testing/src/portability/http-adapter-portability.ts',
        'packages/testing/src/portability/http-adapter-portability.test.ts',
      ]),
    ).not.toThrow();
  });

  it('invokes HTTP lifecycle routing and content enforcement from central governance', () => {
    // Given
    const source = createSourceFile(
      'verify-platform-consistency-governance.mjs',
      readFileSync(join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'), 'utf8'),
      ScriptTarget.Latest,
      true,
      ScriptKind.JS,
    );
    const mainGateCalls = new Set<string>();

    // When
    for (const statement of source.statements) {
      if (!isFunctionDeclaration(statement) || statement.name?.text !== 'main' || statement.body === undefined) {
        continue;
      }
      forEachChild(statement.body, function visit(node): void {
        if (isCallExpression(node) && isIdentifier(node.expression)) {
          mainGateCalls.add(node.expression.text);
        }
        forEachChild(node, visit);
      });
    }

    // Then
    expect([...mainGateCalls]).toEqual(
      expect.arrayContaining(['enforceContractCompanionUpdates', 'enforceHttpRuntimeCancellationAndContextIsolation']),
    );
  });

  it('accepts generic companions for validation migration prose without topic-specific guide coupling', async () => {
    // Given
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const genericContractCompanions = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
      'docs/contracts/nestjs-parity-gaps.md',
      'docs/contracts/nestjs-parity-gaps.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    // When
    const enforceGenericCompanions = () => enforceContractCompanionUpdates(genericContractCompanions);

    // Then
    expect(enforceGenericCompanions).not.toThrow();
  });

  it('accepts strict validation materialization with bilingual contract companions', async () => {
    // Given
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const contractFiles = [
      'packages/validation/README.md',
      'packages/validation/README.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
      'docs/contracts/nestjs-parity-gaps.md',
      'docs/contracts/nestjs-parity-gaps.ko.md',
      'docs/guides/validation-dto.md',
      'docs/guides/validation-dto.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    // When
    const enforceCompanions = () => enforceContractCompanionUpdates(contractFiles);

    // Then
    expect(enforceCompanions).not.toThrow();
  });

  it('requires generic companions for metadata preload migration guidance', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const guidanceFiles = [
      'packages/core/README.md',
      'packages/core/README.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
      'docs/architecture/di-and-modules.md',
      'docs/architecture/di-and-modules.ko.md',
    ];

    expect(() => enforceContractCompanionUpdates(guidanceFiles)).toThrow(
      /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/u,
    );
  });

  it('accepts i18n catalog migration guidance with required governance companions', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const guidanceFiles = [
      'packages/i18n/README.md',
      'packages/i18n/README.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      ...fastifyRawContextCompanions,
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    expect(() => enforceContractCompanionUpdates(guidanceFiles)).not.toThrow();
  });

  it('requires companions for additive edits inside the bounded #3338 contract region', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';
    const region =
      '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\\ncontract section\\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->';
    const changedRegion =
      '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\\ncontract section\\nadjacent addition\\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->';

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions([path], {
        [path]: { base: region, head: changedRegion },
      }),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
  });

  it('ignores unrelated NestJS migration guide edits for #3338 companions', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const migrationPaths = [
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
    ];
    const snapshots = Object.fromEntries(
      migrationPaths.map((path) => [
        path,
        {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
          head: 'unrelated migration edit\n<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
        },
      ]),
    );

    expect(() => enforceStudioReportBootstrapFailureCompanions(migrationPaths, snapshots)).not.toThrow();
  });

  it('requires exact #3338 companions when the sentinel is introduced', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const exactCompanions = [
      'docs/reference/toolchain-contract-matrix.md',
      'docs/reference/toolchain-contract-matrix.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/public-api.test.ts',
      'docs/README.md',
      'docs/README.ko.md',
    ];
    const snapshots = Object.fromEntries(
      exactCompanions.slice(0, 4).map((path) => [
        path,
        {
          base:
            path === 'docs/reference/toolchain-contract-matrix.md'
              ? ''
              : '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
          head: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
        },
      ]),
    );

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions(
        exactCompanions.filter((path) => path !== 'packages/cli/src/public-api.test.ts'),
        snapshots,
      ),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
    expect(() => enforceStudioReportBootstrapFailureCompanions(exactCompanions, snapshots)).not.toThrow();
  });

  it('fails closed when a changed #3338 contract path removes the sentinel', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions([path], {
        [path]: {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
          head: '',
        },
      }),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
  });

  it('fails closed when HEAD mixes a canonical pair with a legacy sentinel', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';
    const canonicalPair =
      '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->';

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions([path], {
        [path]: {
          base: canonicalPair,
          head: `${canonicalPair}\n<!-- fluo-studio-report-bootstrap-failure-contract -->`,
        },
      }),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
  });

  it('fails closed when BASE mixes a canonical pair with legacy sentinels', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';
    const canonicalPair =
      '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->';

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions([path], {
        [path]: {
          base: `${canonicalPair}\n<!-- fluo-studio-report-bootstrap-failure-contract -->\n<!-- fluo-studio-report-bootstrap-failure-contract -->`,
          head: canonicalPair,
        },
      }),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
  });

  it('fails closed when a changed #3338 contract path has duplicate sentinel decoys', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';

    expect(() =>
      enforceStudioReportBootstrapFailureCompanions([path], {
        [path]: {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
          head: [
            '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
            '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
          ].join('\n'),
        },
      }),
    ).toThrowError(/Studio bootstrap-failure guidance/u);
  });

  it('fails closed when a changed #3338 contract path has unavailable or malformed snapshots', async () => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const path = 'docs/reference/toolchain-contract-matrix.md';

    for (const snapshots of [
      undefined,
      {
        [path]: {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
          head: undefined,
        },
      },
    ]) {
      expect(() => enforceStudioReportBootstrapFailureCompanions([path], snapshots)).toThrowError(
        /Studio bootstrap-failure guidance/u,
      );
    }
  });

  it.each([
    ['removes', ''],
    [
      'duplicates',
      [
        '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
        '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->',
      ].join('\n'),
    ],
  ])('fails closed when a later changed #3338 contract path %s its sentinel', async (_action, invalidHead) => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const exactCompanions = [
      'docs/reference/toolchain-contract-matrix.md',
      'docs/reference/toolchain-contract-matrix.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/public-api.test.ts',
      'docs/README.md',
      'docs/README.ko.md',
    ];
    const snapshots = Object.fromEntries(
      exactCompanions.slice(0, 4).map((path) => [
        path,
        {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
          head:
            path === 'docs/reference/toolchain-contract-matrix.md'
              ? '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\nchanged contract section\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->'
              : path === 'docs/reference/toolchain-contract-matrix.ko.md'
                ? invalidHead
                : '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
        },
      ]),
    );

    expect(() => enforceStudioReportBootstrapFailureCompanions(exactCompanions, snapshots)).toThrowError(
      /Studio bootstrap-failure guidance/u,
    );
  });

  it.each([
    'docs/reference/toolchain-contract-matrix.md',
    'docs/reference/toolchain-contract-matrix.ko.md',
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
  ])('requires exact #3338 companions for a contract edit in %s', async (triggerPath) => {
    const { enforceStudioReportBootstrapFailureCompanions } = await loadGovernanceInternals();
    const exactCompanions = [
      'docs/reference/toolchain-contract-matrix.md',
      'docs/reference/toolchain-contract-matrix.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'packages/cli/src/public-api.test.ts',
      'docs/README.md',
      'docs/README.ko.md',
    ];
    const snapshots = Object.fromEntries(
      exactCompanions.slice(0, 4).map((path) => [
        path,
        {
          base: '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
          head:
            path === triggerPath
              ? '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\nchanged contract section\n<!-- fluo-studio-report-bootstrap-failure-contract: end -->'
              : '<!-- fluo-studio-report-bootstrap-failure-contract: begin -->\n<!-- fluo-studio-report-bootstrap-failure-contract: end --> contract section',
        },
      ]),
    );

    expect(() => enforceStudioReportBootstrapFailureCompanions([triggerPath], snapshots)).toThrowError(
      /Studio bootstrap-failure guidance/,
    );
    for (const missingCompanion of exactCompanions) {
      if (missingCompanion === triggerPath) {
        continue;
      }

      expect(() =>
        enforceStudioReportBootstrapFailureCompanions(
          exactCompanions.filter((companion) => companion !== missingCompanion),
          snapshots,
        ),
      ).toThrowError(/Studio bootstrap-failure guidance/);
    }
    expect(() => enforceStudioReportBootstrapFailureCompanions(exactCompanions, snapshots)).not.toThrow();
  });

  it('registers the #3338 companion gate in the central governance path', () => {
    const source = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );

    expect(hasDirectMainCall(source, 'enforceStudioReportBootstrapFailureCompanions')).toBe(true);
  });

  it.each([
    'export function main() { /* enforceStudioReportBootstrapFailureCompanions([]); */ }',
    'export function main() { if (false) { enforceStudioReportBootstrapFailureCompanions([]); } }',
    'export function main() { const deferred = () => enforceStudioReportBootstrapFailureCompanions([]); }',
    'export function main() { function deferred() { enforceStudioReportBootstrapFailureCompanions([]); } }',
    'export function main() { switch (kind) { default: enforceStudioReportBootstrapFailureCompanions([]); } }',
    'export function main() { for (;;) { enforceStudioReportBootstrapFailureCompanions([]); break; } }',
    'export function main() { while (true) { enforceStudioReportBootstrapFailureCompanions([]); break; } }',
    'export function main() { try { enforceStudioReportBootstrapFailureCompanions([]); } catch {} }',
    'export function main() { try {} finally { enforceStudioReportBootstrapFailureCompanions([]); } }',
    'export function main() { return; enforceStudioReportBootstrapFailureCompanions([]); }',
    'export function main() { throw new Error(); enforceStudioReportBootstrapFailureCompanions([]); }',
  ])('rejects a nested or unreachable #3338 companion-call decoy', (source) => {
    expect(hasDirectMainCall(source, 'enforceStudioReportBootstrapFailureCompanions')).toBe(false);
  });

  it('accepts mongoose package-surface guidance when context discoverability and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/mongoose/README.md',
        'packages/mongoose/README.ko.md',
        'docs/architecture/transactions.md',
        'docs/architecture/transactions.ko.md',
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/getting-started/migrate-persistence-contracts.md',
        'docs/getting-started/migrate-persistence-contracts.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts OpenAPI contract guidance when bilingual surfaces and regression enforcement change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/openapi/README.md',
        'packages/openapi/README.ko.md',
        'docs/architecture/openapi.md',
        'docs/architecture/openapi.ko.md',
        'docs/contracts/nestjs-parity-gaps.md',
        'docs/contracts/nestjs-parity-gaps.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/architecture/openapi-migration.md',
        'docs/architecture/openapi-migration.ko.md',
        'packages/openapi/src/openapi-module.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('rejects duplicate OpenAPI migration and learning-path sections', async () => {
    // Given: the bilingual OpenAPI migration and learning-path documentation.
    const { enforceOpenApiMigrationDocumentStructure } = await loadGovernanceInternals();

    // When: either contract section is repeated consecutively.
    // Then: governance rejects the duplicate heading before it can render twice.
    expect(() => enforceOpenApiMigrationDocumentStructure()).not.toThrow();
    expect(() =>
      enforceOpenApiMigrationDocumentStructure((relativePath) => {
        const content = readGovernanceText(relativePath);

        return relativePath === 'docs/getting-started/migrate-from-nestjs.md'
          ? content.replace(
              '## OpenAPI Contract Differences',
              '## OpenAPI Contract Differences\n\n## OpenAPI Contract Differences',
            )
          : content;
      }),
    ).toThrow(/migrate-from-nestjs\.md must contain exactly one OpenAPI Contract Differences heading/u);
    expect(() =>
      enforceOpenApiMigrationDocumentStructure((relativePath) => {
        const content = readGovernanceText(relativePath);

        return relativePath === 'docs/architecture/openapi-migration.ko.md'
          ? content.replace('### 기본 오류 계약', '### 기본 오류 계약\n\n### 기본 오류 계약')
          : content;
      }),
    ).toThrow(/openapi-migration\.ko\.md must contain exactly one 기본 오류 계약 heading/u);
  });

  it.each([
    ['default error responses', 'defaultErrorResponsesPolicy'],
    ['operation identifiers', 'operationId'],
    ['document transforms', 'documentTransform'],
  ])('requires the %s migration difference', async (_name, marker) => {
    // Given: the English migration reference and its three machine-governed facts.
    const { enforceOpenApiMigrationDocumentStructure } = await loadGovernanceInternals();

    // When: a migration difference marker is removed.
    // Then: governance rejects the incomplete contract.
    expect(() =>
      enforceOpenApiMigrationDocumentStructure((relativePath) => {
        const content = readGovernanceText(relativePath);

        return relativePath === 'docs/getting-started/migrate-from-nestjs.md' ? content.replace(marker, '') : content;
      }),
    ).toThrow(/must retain migration marker/u);
  });

  it('accepts GraphQL contract guidance when bilingual surfaces and regression enforcement change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/graphql/README.md',
        'packages/graphql/README.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/graphql-registration.md',
        'docs/guides/graphql-registration.ko.md',
        'docs/contracts/deployment.md',
        'docs/contracts/deployment.ko.md',
        'packages/graphql/package.json',
        'packages/graphql/src/runtime-support.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Queue dead-letter inspection guidance with bilingual docs and package regression coverage', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/queue/README.md',
        'packages/queue/README.ko.md',
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/scheduling.md',
        'docs/guides/scheduling.ko.md',
        'packages/queue/src/dead-letter-manager.test.ts',
        'packages/queue/src/module.test.ts',
        'packages/queue/src/public-surface.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts JWT package-surface guidance when context and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/jwt/README.md',
        'packages/jwt/README.ko.md',
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/jwt-module.md',
        'docs/guides/jwt-module.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts cron package-surface guidance when context discoverability and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/cron/src/status.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Cron interval cadence package-surface guidance with package regression coverage', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/cron/src/module.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Redis migration guidance when context discoverability and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts NestJS import migration guidance with context and executable evidence updates', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/cli/src/transforms/nestjs-migrate.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Microservices handler migration guidance when bilingual contract surfaces and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/microservices/README.md',
        'packages/microservices/README.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/microservice-ingress.md',
        'docs/guides/microservice-ingress.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('keeps HTTP DTO binding migration guidance present in governed docs', () => {
    const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');

    for (const document of [englishMigration, koreanMigration, englishContext, koreanContext]) {
      expect(document).toContain('RequestDto');
      expect(document).toContain('ValidationPipe');
      expect(document).toContain('Convert');
      expect(document).toContain('DTO');
    }
  });

  it('keeps HTTP request lifecycle limitations aligned across the HTTP guide and context docs', () => {
    const englishChapter = readFileSync(join(repoRoot, 'docs/guides/http-request.md'), 'utf8');
    const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/http-request.ko.md'), 'utf8');
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');

    for (const chapter of [englishChapter, koreanChapter]) {
      expect(chapter).toContain('synchronous-only fallback');
      expect(chapter).toContain('FrameworkRequest.isAborted()');
      expect(chapter).toContain('application-owned');
      expect(chapter).toContain('request scope');
    }
    expect(englishContext).toContain('guides/http-request.md');
    expect(koreanContext).toContain('guides/http-request.ko.md');
  });

  it('keeps custom adapter examples on the complete request and response contracts', () => {
    const englishChapter = readFileSync(join(repoRoot, 'docs/guides/custom-http-adapter.md'), 'utf8');
    const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/custom-http-adapter.ko.md'), 'utf8');

    for (const chapter of [englishChapter, koreanChapter]) {
      expect(chapter).toContain('path: url.pathname');
      expect(chapter).toContain('cookies: {}');
      expect(chapter).toContain('raw: req');
      expect(chapter).toContain('statusSet: false');
      expect(chapter).toContain('setStatus(code)');
      expect(chapter).toContain('redirect(status, location)');
      expect(chapter).not.toContain('status(code) {');
    }
  });

  it('keeps route hierarchy and NestJS parameter migration limits explicit in both locales', () => {
    const englishRouting = readFileSync(join(repoRoot, 'docs/guides/http-request.md'), 'utf8');
    const koreanRouting = readFileSync(join(repoRoot, 'docs/guides/http-request.ko.md'), 'utf8');
    const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');

    expect(englishRouting).toContain("@Controller('/posts/:postId/comments')");
    expect(englishRouting).toContain('does not provide a parent/child Controller nesting API');
    expect(koreanRouting).toContain("@Controller('/posts/:postId/comments')");
    expect(koreanRouting).toContain('부모/자식 Controller를 중첩하는 API를 제공하지 않습니다');
    for (const migration of [englishMigration, koreanMigration]) {
      expect(migration).toContain('@Param()');
      expect(migration).toContain('@Query()');
      expect(migration).toContain('@Body()');
      expect(migration).toContain('@Req()');
      expect(migration).toContain('@Res()');
      expect(migration).toContain('RequestContext');
    }
  });

  it('accepts Email migration contract guidance when context, contract, package, and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/email/README.md',
        'packages/email/README.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        'docs/contracts/nestjs-parity-gaps.md',
        'docs/contracts/nestjs-parity-gaps.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/email-delivery.md',
        'docs/guides/email-delivery.ko.md',
        'tooling/governance/verify-platform-consistency-governance.mjs',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts NestJS throttler migration guidance when context and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/throttler/README.md',
        'packages/throttler/README.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Notifications package-surface and delivery guidance when context and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/guides/email-delivery.md',
        'docs/guides/email-delivery.ko.md',
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.mjs',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Notifications migration boundary guidance when context and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/notifications/README.md',
        'packages/notifications/README.ko.md',
        'docs/guides/email-delivery.md',
        'docs/guides/email-delivery.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('enforces Email migration guidance in marker-bounded sections and navigation rows', () => {
    expect(() => enforceEmailNestjsMigrationDocs()).not.toThrow();
  });

  it('rejects reversed Email transport ownership semantics', () => {
    const readText = (relativePath: string) => {
      const source = readGovernanceText(relativePath);
      return relativePath === 'packages/email/README.md'
        ? source.replace(
            'ownership=portable->application,node-factory->email-module,nodemailer->caller',
            'ownership=portable->email-module,node-factory->application,nodemailer->caller',
          )
        : source;
    };

    expect(() => enforceEmailNestjsMigrationDocs(readText)).toThrow(/ownership/u);
  });

  it('rejects Email async-factory guidance that denies the supported form', () => {
    const readText = (relativePath: string) => {
      const source = readGovernanceText(relativePath);
      return relativePath === 'packages/email/README.md'
        ? source.replace('async=injected-factory->supported', 'async=injected-factory->unsupported')
        : source;
    };

    expect(() => enforceEmailNestjsMigrationDocs(readText)).toThrow(/async/u);
  });

  it('rejects Email migration guidance with an incomplete delivery marker', () => {
    const readText = (relativePath: string) => {
      const source = readGovernanceText(relativePath);
      return relativePath === 'packages/email/README.md'
        ? source.replace('delivery=direct->pre-rendered,template->rendered', 'delivery=direct->pre-rendered')
        : source;
    };

    expect(() => enforceEmailNestjsMigrationDocs(readText)).toThrow(/delivery/u);
  });

  it('rejects Email migration guidance with incomplete delivery precedence', () => {
    const readText = (relativePath: string) => {
      const source = readGovernanceText(relativePath);
      return relativePath === 'packages/email/README.md'
        ? source.replace(
            'precedence=notification.subject->rendered.subject,payload.text->rendered.text,payload.html->rendered.html,payload.to->notification.recipients',
            'precedence=notification.subject->rendered.subject,payload.text->rendered.text,payload.to->notification.recipients',
          )
        : source;
    };

    expect(() => enforceEmailNestjsMigrationDocs(readText)).toThrow(/precedence/u);
  });

  it('rejects an Email API identifier that appears only in its marker', () => {
    const readText = (relativePath: string) => {
      const source = readGovernanceText(relativePath);
      return relativePath === 'docs/getting-started/migrate-from-nestjs.md'
        ? source.replace(
            '`EmailService.send(...)` replaces a direct `MailerService.sendMail(...)` call',
            '`direct delivery` replaces a direct `MailerService.sendMail(...)` call',
          )
        : source;
    };

    expect(() => enforceEmailNestjsMigrationDocs(readText)).toThrow(/EmailService\.send/u);
  });

  const emailMigrationMarker =
    '<!-- fluo-email-nestjs-migration: async=injected-factory->supported;delivery=direct->pre-rendered,template->rendered -->';
  const emailReadmeWithMigrationSection = [
    '# Email',
    '',
    '## Installation',
    '',
    'Unrelated prose.',
    '',
    '## NestJS migration',
    '',
    emailMigrationMarker,
    '',
    'Use `EmailService.send(...)` for direct delivery.',
    '',
    '## Reference',
    '',
    'See the API reference.',
  ].join('\n');
  const emailMigrationGuideWithMigrationSection = [
    '# Migration map',
    '',
    '## General migration',
    '',
    'Unrelated prose.',
    '',
    '## Email migration',
    '',
    emailMigrationMarker,
    '',
    'Use `EmailService.send(...)` for direct delivery.',
    '',
    '## Reference',
    '',
    'See the API reference.',
  ].join('\n');
  const emailMigrationDocuments = {
    'packages/email/README.md': emailReadmeWithMigrationSection,
    'packages/email/README.ko.md': emailReadmeWithMigrationSection,
    'docs/getting-started/migrate-from-nestjs.md': emailMigrationGuideWithMigrationSection,
    'docs/getting-started/migrate-from-nestjs.ko.md': emailMigrationGuideWithMigrationSection,
  };
  type EmailMigrationDocumentPath = keyof typeof emailMigrationDocuments;
  const emailMigrationDocumentPaths: EmailMigrationDocumentPath[] = [
    'packages/email/README.md',
    'packages/email/README.ko.md',
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
  ];
  const emailMigrationSnapshots = (heads: Readonly<Partial<Record<EmailMigrationDocumentPath, string>>> = {}) => ({
    'packages/email/README.md': {
      base: emailReadmeWithMigrationSection,
      head: heads['packages/email/README.md'] ?? emailReadmeWithMigrationSection,
    },
    'packages/email/README.ko.md': {
      base: emailReadmeWithMigrationSection,
      head: heads['packages/email/README.ko.md'] ?? emailReadmeWithMigrationSection,
    },
    'docs/getting-started/migrate-from-nestjs.md': {
      base: emailMigrationGuideWithMigrationSection,
      head: heads['docs/getting-started/migrate-from-nestjs.md'] ?? emailMigrationGuideWithMigrationSection,
    },
    'docs/getting-started/migrate-from-nestjs.ko.md': {
      base: emailMigrationGuideWithMigrationSection,
      head: heads['docs/getting-started/migrate-from-nestjs.ko.md'] ?? emailMigrationGuideWithMigrationSection,
    },
  });
  const completeEmailMigrationCompanions = [
    'packages/email/README.md',
    'packages/email/README.ko.md',
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
    'docs/contracts/nestjs-parity-gaps.md',
    'docs/contracts/nestjs-parity-gaps.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'docs/guides/email-delivery.md',
    'docs/guides/email-delivery.ko.md',
    'tooling/governance/verify-platform-consistency-governance.mjs',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
  ];
  const changedFilesForUnrelatedEmailDocumentEdit = (path: EmailMigrationDocumentPath) =>
    path.startsWith('docs/')
      ? [
          path,
          'docs/CONTEXT.md',
          'docs/CONTEXT.ko.md',
          'tooling/governance/verify-platform-consistency-governance.test.ts',
        ]
      : [path];

  it.each(emailMigrationDocumentPaths)(
    'does not require Email migration companions for an unrelated %s section edit',
    async (path) => {
      // Given: only an unrelated section in one governed Email document changes.
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const snapshots = emailMigrationSnapshots({
        [path]: emailMigrationDocuments[path].replace(
          'Unrelated prose.',
          'Install Nodemailer before configuring the Email module.',
        ),
      });

      // When / Then: the unchanged marker-bounded migration section does not trigger migration companions.
      expect(() =>
        enforceContractCompanionUpdates(changedFilesForUnrelatedEmailDocumentEdit(path), snapshots),
      ).not.toThrow();
    },
  );

  it.each(emailMigrationDocumentPaths)(
    'requires all Email migration companions when the %s marker section changes',
    async (path) => {
      // Given: a marker-bounded migration section mutation with only one document declared.
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
      const snapshots = emailMigrationSnapshots({
        [path]: emailMigrationDocuments[path].replace(
          'delivery=direct->pre-rendered,template->rendered',
          'delivery=direct->pre-rendered',
        ),
      });

      // When / Then: every migration companion remains mandatory, and the complete set is accepted.
      expect(() => enforceContractCompanionUpdates([path], snapshots)).toThrow(/Email NestJS migration documentation/u);
      expect(() => enforceContractCompanionUpdates(completeEmailMigrationCompanions, snapshots)).not.toThrow();
    },
  );

  it.each(emailMigrationDocumentPaths)('requires Email companions even for a link-only edit in %s', (path) => {
    const base = emailMigrationDocuments[path];
    const head = base.replace('Use `EmailService.send(...)`', 'Use [the delivery API](../guides/email-delivery.md)');
    expect(() =>
      enforceContractCompanionUpdatesFromSources(changedFilesForUnrelatedEmailDocumentEdit(path), {
        ...emailMigrationSnapshots(),
        [path]: { base, head },
      }),
    ).toThrow('Email NestJS migration documentation');
  });

  it.each(emailMigrationDocumentPaths)('fails closed for a governed %s edit without snapshots', async (path) => {
    // Given: a governed Email document path without Git content snapshots.

    // When / Then: governance cannot prove the migration section is unchanged.
    expect(() => enforceContractCompanionUpdatesFromSources([path])).toThrow(/Email NestJS migration documentation/u);
  });

  it.each(emailMigrationDocumentPaths)('fails closed for malformed %s snapshots', async (path) => {
    // Given: a changed governed Email document with a malformed sibling snapshot.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const snapshots = emailMigrationSnapshots();
    Reflect.deleteProperty(snapshots[path], 'head');

    // When / Then: governance cannot infer a section-safe edit from malformed evidence.
    expect(() => enforceContractCompanionUpdates([path], snapshots)).toThrow(/Email NestJS migration documentation/u);
  });

  it('requires all Email migration companions when the enforcement tool changes', async () => {
    // Given: a semantic change to the Email migration validator.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const snapshots = {
      ...emailMigrationSnapshots(),
      'tooling/governance/email-nestjs-migration-docs.mjs': {
        base: 'function enforceEmailNestjsMigrationDocs() {}',
        head: 'function enforceEmailNestjsMigrationDocs() { return undefined; }',
      },
    };

    // When / Then: its companion set remains non-bypassable with complete snapshots.
    expect(() =>
      enforceContractCompanionUpdates(['tooling/governance/email-nestjs-migration-docs.mjs'], snapshots),
    ).toThrow(/Email NestJS migration documentation/u);
  });

  it('does not treat a shared parser export as an Email migration semantic change', async () => {
    // Given: the validator exports its existing parser without changing its implementation.
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const snapshots = {
      ...emailMigrationSnapshots(),
      'tooling/governance/email-nestjs-migration-docs.mjs': {
        base: [
          "const emailMigrationMarkerPrefix = '<!-- fluo-email-nestjs-migration:';",
          'function headingBoundedSection(markdown, markerPrefix, relativePath) {}',
        ].join('\n'),
        head: [
          "const emailMigrationMarkerPrefix = '<!-- fluo-email-nestjs-migration:';",
          'export const emailNestjsMigrationMarkerPrefix = emailMigrationMarkerPrefix;',
          'export function headingBoundedSection(markdown, markerPrefix, relativePath) {}',
        ].join('\n'),
      },
    };

    // When / Then: sharing the parser cannot impose documentation companions by itself.
    expect(() =>
      enforceContractCompanionUpdates(['tooling/governance/email-nestjs-migration-docs.mjs'], snapshots),
    ).not.toThrow();
  });

  it.each([
    'packages/email/README.md',
    'packages/email/README.ko.md',
    'docs/getting-started/migrate-from-nestjs.md',
    'docs/getting-started/migrate-from-nestjs.ko.md',
    'docs/contracts/nestjs-parity-gaps.md',
    'docs/contracts/nestjs-parity-gaps.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
    'docs/guides/email-delivery.md',
    'docs/guides/email-delivery.ko.md',
    'tooling/governance/verify-platform-consistency-governance.mjs',
    'tooling/governance/verify-platform-consistency-governance.test.ts',
  ])('rejects an Email migration update missing %s', (missingCompanion) => {
    const completeCompanions = [
      'packages/email/README.md',
      'packages/email/README.ko.md',
      'docs/getting-started/migrate-from-nestjs.md',
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'docs/contracts/nestjs-parity-gaps.md',
      'docs/contracts/nestjs-parity-gaps.ko.md',
      'docs/CONTEXT.md',
      'docs/CONTEXT.ko.md',
      'docs/guides/email-delivery.md',
      'docs/guides/email-delivery.ko.md',
      'tooling/governance/verify-platform-consistency-governance.mjs',
      'tooling/governance/verify-platform-consistency-governance.test.ts',
    ];

    expect(() =>
      enforceEmailMigrationCompanions(completeCompanions.filter((path) => path !== missingCompanion)),
    ).toThrow(/Email NestJS migration documentation/u);
  });

  it('keeps Slack injected-factory migration limits discoverable across package, migration, context, and guides', () => {
    const slackReadme = readGovernanceText('packages/slack/README.md');
    const slackReadmeKo = readGovernanceText('packages/slack/README.ko.md');
    const nestjsMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const nestjsMigrationKo = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
    const docsContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const slackGuide = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.md'), 'utf8');
    const slackGuideKo = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.ko.md'), 'utf8');

    const asyncRegistrationParagraphs = [
      slackReadme.split('\n\n').find((paragraph) => paragraph.startsWith('Async registration supports')) ?? '',
      slackReadmeKo.split('\n\n').find((paragraph) => paragraph.startsWith('Async registration은')) ?? '',
      slackGuide.split('\n\n').find((paragraph) => paragraph.startsWith('Async registration supports')) ?? '',
      slackGuideKo.split('\n\n').find((paragraph) => paragraph.startsWith('Async registration은')) ?? '',
    ];
    const migrationRows = [
      nestjsMigration.split('\n').find((line) => line.includes('NestJS Slack modules')) ?? '',
      nestjsMigrationKo.split('\n').find((line) => line.includes('NestJS Slack module')) ?? '',
    ];
    const contextParagraphs = [
      docsContext.split('\n\n').find((paragraph) => paragraph.startsWith('Slack discoverability')) ?? '',
      docsContextKo.split('\n\n').find((paragraph) => paragraph.startsWith('Slack discoverability')) ?? '',
    ];

    for (const section of [...asyncRegistrationParagraphs, ...migrationRows]) {
      expect(section).toContain('SlackModule.forRootAsync({ inject, useFactory, global? })');
      expect(section).toContain('imports');
      expect(section).toContain('useClass');
      expect(section).toContain('useExisting');
    }

    for (const section of contextParagraphs) {
      expect(section).toContain('SlackModule.forRoot(...)` / `forRootAsync(...)');
      expect(section).toContain('inject');
      expect(section).toContain('useFactory');
      expect(section).toContain('imports');
      expect(section).toContain('useClass');
      expect(section).toContain('useExisting');
    }
  });

  it('accepts Cron lifecycle and NestJS migration guidance when context and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/architecture/lifecycle-and-shutdown.md',
        'docs/architecture/lifecycle-and-shutdown.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/contracts/nestjs-parity-gaps.md',
        'docs/contracts/nestjs-parity-gaps.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Cron NestJS option migration guidance when bilingual docs and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/cron/README.md',
        'packages/cron/README.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/scheduling.md',
        'docs/guides/scheduling.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('treats Cron lifecycle contract surfaces as contract-governing updates', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const cronLifecycleTriggers = [
      'docs/architecture/lifecycle-and-shutdown.md',
      'docs/architecture/lifecycle-and-shutdown.ko.md',
      'docs/contracts/nestjs-parity-gaps.md',
      'docs/contracts/nestjs-parity-gaps.ko.md',
    ];

    for (const trigger of cronLifecycleTriggers) {
      expect(() => enforceContractCompanionUpdates([trigger])).toThrowError(
        /contract-governing doc updates must include docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/,
      );
    }
  });

  it('accepts serialization migration contracts with metadata regressions and governance coverage', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/serialization/README.md',
        'packages/serialization/README.ko.md',
        'packages/serialization/src/serialize.test.ts',
        'packages/runtime/src/application.test.ts',
        'docs/contracts/nestjs-parity-gaps.md',
        'docs/contracts/nestjs-parity-gaps.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'docs/guides/http-request.md',
        'docs/guides/http-request.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('treats the React render policy decision pairs as contract-governing updates', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const renderPolicyDecisionTriggers = [
      'docs/architecture/react-render-policy-decorators.md',
      'docs/architecture/react-render-policy-decorators.ko.md',
      'docs/architecture/react-page-render-policies.md',
      'docs/architecture/react-page-render-policies.ko.md',
    ];

    for (const trigger of renderPolicyDecisionTriggers) {
      expect(() => enforceContractCompanionUpdates([trigger])).toThrowError(
        /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/,
      );
    }

    expect(() =>
      enforceContractCompanionUpdates([
        ...renderPolicyDecisionTriggers,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/react/src/page-metadata.test.ts',
        'packages/react/src/render-policy.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Studio package-surface privacy and artifact guidance when paired with package tests', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/studio/src/contracts.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('treats observability and deployment docs as contract-governing updates', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();
    const observabilityAndDeploymentTriggers = [
      'docs/architecture/observability.md',
      'docs/architecture/observability.ko.md',
      'docs/contracts/deployment.md',
      'docs/contracts/deployment.ko.md',
    ];

    for (const trigger of observabilityAndDeploymentTriggers) {
      expect(() => enforceContractCompanionUpdates([trigger])).toThrowError(
        /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/,
      );

      expect(() =>
        enforceContractCompanionUpdates([
          trigger,
          'docs/CONTEXT.md',
          'docs/CONTEXT.ko.md',
          'packages/metrics/src/metrics-module.test.ts',
          'tooling/governance/verify-platform-consistency-governance.test.ts',
        ]),
      ).not.toThrow();
    }
  });

  it('accepts Vite package-chooser guidance when context discoverability and transform regression tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-chooser.md',
        'docs/reference/package-chooser.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/vite/src/index.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts CLI migration transform guidance when context and token regression evidence change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/cli/README.md',
        'packages/cli/README.ko.md',
        'docs/getting-started/migrate-from-nestjs.md',
        'docs/getting-started/migrate-from-nestjs.ko.md',
        ...fastifyRawContextCompanions,
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/cli/src/commands/migration-transform-tokens.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts testing-guide and package-surface guidance when context, testing regressions, and governance tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/contracts/testing-guide.md',
        'docs/contracts/testing-guide.ko.md',
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/testing/src/module.test.ts',
        'packages/testing/src/portability/http-adapter-portability.test.ts',
        'packages/testing/src/conformance/platform-conformance.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('accepts Studio live package-surface guidance when context discoverability and live contract tests change together', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'docs/reference/package-surface.md',
        'docs/reference/package-surface.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'packages/studio/src/live-contracts.test.ts',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).not.toThrow();
  });

  it('treats release governance publish-surface edits as contract-governing updates', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() => enforceContractCompanionUpdates(['docs/contracts/release-governance.md'])).toThrowError(
      /docs\/CONTEXT\.md and docs\/CONTEXT\.ko\.md/,
    );
  });
});

describe('repository governance contracts', () => {
  it('accepts runtime documentation when external guide URLs change', () => {
    const readText = (path: string) => {
      const source = readGovernanceText(path);
      return path.startsWith('docs/CONTEXT') ? source.replaceAll(/https:\/\/[^)\s]+/gu, 'https://example.org') : source;
    };

    expect(() => enforceCanonicalRuntimeMatrixReferences(readText)).not.toThrow();
  });

  it.each(['', '.ko'])('rejects a broken Fastify package link in CONTEXT%s.md', (locale) => {
    const readText = (path: string) => {
      const source = readGovernanceText(path);
      return path === `docs/CONTEXT${locale}.md`
        ? source.replace(`../packages/platform-fastify/docs/README${locale}.md`, './missing.md')
        : source;
    };

    expect(() => enforceCanonicalRuntimeMatrixReferences(readText)).toThrow(/Fastify README/u);
  });

  it('keeps Fastify runtime floor and HTTPS startup docs discoverable across governed docs', () => {
    const docsContext = readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const packageSurface = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const packageSurfaceKo = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const packageChooser = readFileSync(resolve(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const packageChooserKo = readFileSync(resolve(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');
    const beginnerIntro = readFileSync(resolve(repoRoot, 'docs/reference/node-support.md'), 'utf8');
    const beginnerIntroKo = readFileSync(resolve(repoRoot, 'docs/reference/node-support.ko.md'), 'utf8');
    const beginnerCliSetup = readFileSync(resolve(repoRoot, 'docs/getting-started/quick-start.md'), 'utf8');
    const beginnerCliSetupKo = readFileSync(resolve(repoRoot, 'docs/getting-started/quick-start.ko.md'), 'utf8');
    const beginnerProduction = readFileSync(resolve(repoRoot, 'docs/guides/fastify-tls.md'), 'utf8');
    const beginnerProductionKo = readFileSync(resolve(repoRoot, 'docs/guides/fastify-tls.ko.md'), 'utf8');
    const customAdapter = readFileSync(resolve(repoRoot, 'docs/guides/custom-http-adapter.md'), 'utf8');
    const customAdapterKo = readFileSync(resolve(repoRoot, 'docs/guides/custom-http-adapter.ko.md'), 'utf8');
    const fastifyAdapterSource = readFileSync(resolve(repoRoot, 'packages/platform-fastify/src/adapter.ts'), 'utf8');
    const fastifyReadme = readGovernanceText('packages/platform-fastify/README.md');
    const fastifyReadmeKo = readGovernanceText('packages/platform-fastify/README.ko.md');

    for (const source of [
      docsContext,
      packageSurface,
      packageChooser,
      beginnerIntro,
      beginnerCliSetup,
      beginnerProduction,
      fastifyReadme,
    ]) {
      expect(source.replaceAll('\\|\\|', '||')).toContain(nodeListenerEngineRange);
    }

    for (const source of [
      docsContextKo,
      packageSurfaceKo,
      packageChooserKo,
      beginnerIntroKo,
      beginnerCliSetupKo,
      beginnerProductionKo,
      fastifyReadmeKo,
    ]) {
      expect(source.replaceAll('\\|\\|', '||')).toContain(nodeListenerEngineRange);
    }

    for (const source of [
      docsContext,
      packageSurface,
      packageChooser,
      beginnerCliSetup,
      beginnerProduction,
      fastifyReadme,
    ]) {
      expect(source).toContain('https');
      expect(source).toMatch(/TLS|plain HTTP/u);
    }

    for (const source of [
      docsContextKo,
      packageSurfaceKo,
      packageChooserKo,
      beginnerCliSetupKo,
      beginnerProductionKo,
      fastifyReadmeKo,
    ]) {
      expect(source).toContain('https');
      expect(source).toMatch(/TLS|일반 HTTP/u);
    }

    for (const source of [
      docsContext,
      beginnerProduction,
      fastifyReadme,
      docsContextKo,
      beginnerProductionKo,
      fastifyReadmeKo,
    ]) {
      expect(source).toContain('FastifyHttpApplicationAdapter.create');
      expect(source).not.toContain('bootstrapFastifyApplication(...)');
      expect(source).not.toContain('runFastifyApplication(...)');
    }

    for (const source of [beginnerProduction, beginnerProductionKo, customAdapter, customAdapterKo]) {
      expect(source).toMatch(/^<!-- packages: .*@fluojs\/platform-fastify.* -->/u);
    }

    expect(fastifyReadme).toContain('`shutdownTimeoutMs: 0` starts Fastify close immediately');
    expect(fastifyReadme).toContain('the wait may time out on the next timer turn');
    expect(fastifyReadme).toContain('the underlying Fastify close and cleanup continue');
    for (const readme of [fastifyReadme, fastifyReadmeKo]) {
      expect(readme).toContain('const app = await FluoFactory.create(AppModule, {');
      expect(readme).toContain('shutdownRegistration: createNodeShutdownSignalRegistration(),');
      expect(readme).toContain('await app.listen();');
    }
    expect(fastifyAdapterSource).toContain('static create(');
    expect(fastifyAdapterSource).toContain('return new FastifyHttpApplicationAdapter(');
    expect(fastifyAdapterSource).not.toMatch(/export\s+(?:async\s+)?function\s+(?:run|bootstrap)FastifyApplication/);

    expect(fastifyReadmeKo).toContain('`shutdownTimeoutMs: 0`은 Fastify close를 즉시 시작');
    expect(fastifyReadmeKo).toContain('대기는 다음 timer turn에 timeout될 수 있지만');
    expect(fastifyReadmeKo).toContain('기반 Fastify close와 cleanup은 계속 진행');
  });

  it('keeps Throttler guard activation and backing-store clock docs discoverable across governed docs', () => {
    const docsContext = readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const packageSurface = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const packageSurfaceKo = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const throttlerReadme = readGovernanceText('packages/throttler/README.md');
    const throttlerReadmeKo = readGovernanceText('packages/throttler/README.ko.md');

    for (const source of [docsContext, packageSurface]) {
      expect(source).toContain('explicit `ThrottlerGuard` activation');
      expect(source).toContain('proxy-aware client identity controls');
      expect(source).toContain('shared route/client bucket semantics');
      expect(source).toContain('custom-store `retryAfterMs` support');
      expect(source).toContain('backing-store clocks');
    }

    expect(throttlerReadme).toContain('Activate `ThrottlerGuard`');
    expect(throttlerReadme).toContain('trusted reverse proxy');
    expect(throttlerReadme).toContain('route identity and client identity');
    expect(throttlerReadme).toContain('optional `retryAfterMs`');
    expect(throttlerReadme).toContain('authoritative clock');

    for (const source of [docsContextKo, packageSurfaceKo]) {
      expect(source).toContain('명시적 `ThrottlerGuard` 활성화');
      expect(source).toContain('proxy-aware client identity control');
      expect(source).toContain('공유 route/client bucket semantic');
      expect(source).toContain('custom-store `retryAfterMs` 지원');
      expect(source).toContain('backing-store clock');
    }

    expect(throttlerReadmeKo).toContain('`ThrottlerGuard`를 활성화');
    expect(throttlerReadmeKo).toContain('신뢰 가능한 리버스 프록시');
    expect(throttlerReadmeKo).toContain('route identity와 client identity');
    expect(throttlerReadmeKo).toContain('선택적 `retryAfterMs`');
    expect(throttlerReadmeKo).toContain('authoritative');
  });

  it('keeps Drizzle runtime, facade, and transaction migration docs discoverable across governed docs', () => {
    const docsContext = readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const transactionsDoc = readFileSync(resolve(repoRoot, 'docs/architecture/transactions.md'), 'utf8');
    const transactionsDocKo = readFileSync(resolve(repoRoot, 'docs/architecture/transactions.ko.md'), 'utf8');
    const nestMigrationDoc = readFileSync(resolve(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const nestMigrationDocKo = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'),
      'utf8',
    );
    const drizzleGuide = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-persistence-contracts.md'),
      'utf8',
    );
    const drizzleGuideKo = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-persistence-contracts.ko.md'),
      'utf8',
    );
    const packageSurface = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const packageSurfaceKo = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const packageChooser = readFileSync(resolve(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const packageChooserKo = readFileSync(resolve(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');
    const drizzleReadme = readGovernanceText('packages/drizzle/README.md');
    const drizzleReadmeKo = readGovernanceText('packages/drizzle/README.ko.md');

    for (const source of [docsContext, packageSurface, packageChooser, drizzleReadme]) {
      expect(source.replaceAll('\\|\\|', '||')).toContain(nodeListenerEngineRange);
      expect(source).toContain('node:async_hooks');
    }

    for (const source of [docsContextKo, packageSurfaceKo, packageChooserKo, drizzleReadmeKo]) {
      expect(source.replaceAll('\\|\\|', '||')).toContain(nodeListenerEngineRange);
      expect(source).toContain('node:async_hooks');
    }

    for (const source of [docsContext, packageSurface, drizzleReadme]) {
      expect(source).not.toContain('DrizzleDatabase.createFacade(...)');
      expect(source).toContain('DrizzleDatabase.requestTransaction(...)');
      expect(source).toContain('DrizzleModule.forRoot(...)');
    }

    for (const source of [docsContextKo, packageSurfaceKo, drizzleReadmeKo]) {
      expect(source).not.toContain('DrizzleDatabase.createFacade(...)');
      expect(source).toContain('DrizzleDatabase.requestTransaction(...)');
      expect(source).toContain('DrizzleModule.forRoot(...)');
    }

    expect(packageChooser).toContain('drizzle-orm/bun-sqlite');
    expect(packageChooserKo).toContain('drizzle-orm/bun-sqlite');

    for (const source of [docsContext, packageSurface, packageChooser, drizzleGuide, drizzleReadme]) {
      expect(source).toMatch(/raw Drizzle (?:driver handle|provider guidance|handle)/u);
      expect(source).toMatch(/Bun|Cloudflare/u);
    }

    for (const source of [docsContextKo, packageSurfaceKo, packageChooserKo, drizzleGuideKo, drizzleReadmeKo]) {
      expect(source).toMatch(/raw Drizzle (?:driver handle|provider guidance|handle)/u);
      expect(source).toMatch(/Bun|Cloudflare/u);
    }

    expect(drizzleReadme).toContain('{ provide, useFactory }');
    expect(drizzleReadmeKo).toContain('{ provide, useFactory }');
    expect(drizzleGuide).toContain('`DATABASE` token examples');
    expect(drizzleGuideKo).toContain('`DATABASE` token 예시');

    for (const source of [docsContext, transactionsDoc, nestMigrationDoc, drizzleGuide, drizzleReadme]) {
      expect(source).toContain('strictTransactions');
      expect(source).toContain('fail-open');
      expect(source).toContain('requestTransaction(...)');
      expect(source).toContain('@Transaction((self) => self.');
    }

    for (const source of [docsContextKo, transactionsDocKo, nestMigrationDocKo, drizzleGuideKo, drizzleReadmeKo]) {
      expect(source).toContain('strictTransactions');
      expect(source).toContain('fail-open');
      expect(source).toContain('requestTransaction(...)');
      expect(source).toContain('@Transaction((self) => self.');
    }

    for (const source of [transactionsDoc, nestMigrationDoc, drizzleGuide, drizzleReadme]) {
      expect(source).not.toContain('DrizzleTransactionInterceptor');
      expect(source).toContain('DrizzleDatabase.requestTransaction(...)');
      expect(source).toContain('controller');
    }

    for (const source of [transactionsDocKo, nestMigrationDocKo, drizzleGuideKo, drizzleReadmeKo]) {
      expect(source).not.toContain('DrizzleTransactionInterceptor');
      expect(source).toContain('DrizzleDatabase.requestTransaction(...)');
      expect(source).toMatch(/controller|컨트롤러/u);
    }
  });

  it.each([
    ['docs/CONTEXT.md', 'drizzle-orm/libsql'],
    ['docs/CONTEXT.ko.md', 'drizzle-orm/libsql'],
    ['docs/reference/package-surface.md', 'drizzle-orm/libsql'],
    ['docs/reference/package-surface.ko.md', 'drizzle-orm/libsql'],
    ['docs/reference/package-chooser.md', 'drizzle-orm/libsql'],
    ['docs/reference/package-chooser.ko.md', 'drizzle-orm/libsql'],
    ['packages/drizzle/README.md', 'drizzle-orm/libsql'],
    ['packages/drizzle/README.ko.md', 'drizzle-orm/libsql'],
    ['docs/CONTEXT.md', 'drizzle-orm/bun-sqlite'],
    ['docs/CONTEXT.ko.md', 'drizzle-orm/bun-sqlite'],
    ['docs/reference/package-surface.md', 'drizzle-orm/bun-sqlite'],
    ['docs/reference/package-surface.ko.md', 'drizzle-orm/bun-sqlite'],
    ['docs/reference/package-surface.md', 'DrizzleDatabase.requestTransaction(...)'],
    ['docs/reference/package-surface.ko.md', 'DrizzleDatabase.requestTransaction(...)'],
  ])('rejects missing Drizzle contract identifier %s: %s', (path, identifier) => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === path ? content.replaceAll(identifier, '') : content;
    };

    expect(() => enforceCanonicalRuntimeMatrixReferences(readText)).toThrow(/conditional Bun async-driver boundary/u);
  });

  it('keeps compatible-copy transaction capability provenance synchronized across transaction docs', () => {
    // Given: the AI context and normative transaction contract in both supported locales.
    const sources = [
      readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8'),
      readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8'),
      readFileSync(resolve(repoRoot, 'docs/architecture/transactions.md'), 'utf8'),
      readFileSync(resolve(repoRoot, 'docs/architecture/transactions.ko.md'), 'utf8'),
    ];

    // When: governance verifies the machine-consumed duplicate-copy contract sentinel.
    const compatibleCopyTransactionContract =
      '<!-- fluo:transaction-compatible-copy: same-realm-owner-version, complete-consumed-surface, original-receiver, separate-rollback-after-commit-cleanup-result-identity -->';

    // Then: every governed discoverability document publishes the same ownership boundary.
    for (const source of sources) {
      expect(source).toContain(compatibleCopyTransactionContract);
    }
  });

  it('keeps Mongoose ambient-session facade scope discoverable across governed docs', () => {
    const docsContext = readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const transactionsDoc = readFileSync(resolve(repoRoot, 'docs/architecture/transactions.md'), 'utf8');
    const transactionsDocKo = readFileSync(resolve(repoRoot, 'docs/architecture/transactions.ko.md'), 'utf8');
    const nestMigrationDoc = readFileSync(resolve(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const nestMigrationDocKo = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'),
      'utf8',
    );
    const mongooseGuide = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-persistence-contracts.md'),
      'utf8',
    );
    const mongooseGuideKo = readFileSync(
      resolve(repoRoot, 'docs/getting-started/migrate-persistence-contracts.ko.md'),
      'utf8',
    );
    const packageSurface = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const packageSurfaceKo = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const mongooseReadme = readGovernanceText('packages/mongoose/README.md');
    const mongooseReadmeKo = readGovernanceText('packages/mongoose/README.ko.md');

    for (const source of [
      docsContext,
      transactionsDoc,
      nestMigrationDoc,
      mongooseGuide,
      packageSurface,
      mongooseReadme,
    ]) {
      expect(source).toContain('create`');
      expect(source).toContain('findOne`');
      expect(source).toContain('aggregate`');
      expect(source).toContain('bulkWrite`');
    }

    for (const source of [
      docsContextKo,
      transactionsDocKo,
      nestMigrationDocKo,
      mongooseGuideKo,
      packageSurfaceKo,
      mongooseReadmeKo,
    ]) {
      expect(source).toContain('create`');
      expect(source).toContain('findOne`');
      expect(source).toContain('aggregate`');
      expect(source).toContain('bulkWrite`');
    }

    expect(transactionsDoc).toContain('Unsupported model methods, `doc.save()`');
    expect(transactionsDocKo).toContain('지원되지 않는 model 메서드, `doc.save()`');
    expect(nestMigrationDoc).toContain(
      'Mongoose transaction migration is not an interceptor-for-interceptor replacement',
    );
    expect(nestMigrationDocKo).toContain('Mongoose transaction migration은 interceptor-for-interceptor 치환이 아니다');
    for (const source of [
      docsContext,
      transactionsDoc,
      nestMigrationDoc,
      mongooseGuide,
      packageSurface,
      mongooseReadme,
    ]) {
      expect(source).toMatch(/concrete (?:Mongoose )?connection/u);
      expect(source).toContain('fail-open');
      expect(source).toContain('strictTransactions');
    }
    for (const source of [
      docsContextKo,
      transactionsDocKo,
      nestMigrationDocKo,
      mongooseGuideKo,
      packageSurfaceKo,
      mongooseReadmeKo,
    ]) {
      expect(source).toMatch(/concrete (?:Mongoose )?connection/u);
      expect(source).toContain('fail-open');
      expect(source).toContain('strictTransactions');
    }
    for (const source of [docsContext, transactionsDoc, mongooseGuide, mongooseReadme]) {
      expect(source).toContain('MongooseConnection.createPlatformStatusSnapshot()');
      expect(source).toContain('createMongoosePlatformStatusSnapshot(...)');
    }
    for (const source of [docsContextKo, transactionsDocKo, mongooseGuideKo, mongooseReadmeKo]) {
      expect(source).toContain('MongooseConnection.createPlatformStatusSnapshot()');
      expect(source).toContain('createMongoosePlatformStatusSnapshot(...)');
    }
    expect(mongooseReadme).toContain('only merges the ambient `{ session }` into the correct options argument');
    expect(mongooseReadmeKo).toContain('올바른 options 인자에 ambient `{ session }`만 병합');
  });

  it('keeps Redis status helpers and Queue global scope controls discoverable across governed docs', () => {
    const docsContext = readFileSync(resolve(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const docsContextKo = readFileSync(resolve(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const packageSurface = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const packageSurfaceKo = readFileSync(resolve(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const queueReadme = readGovernanceText('packages/queue/README.md');
    const queueReadmeKo = readGovernanceText('packages/queue/README.ko.md');

    expect(packageSurface).toContain('platform health/readiness status snapshot helpers');
    expect(packageSurfaceKo).toContain('platform health/readiness status snapshot helper');
    expect(docsContext).toContain('platform health/readiness status snapshot helper responsibility');
    expect(docsContextKo).toContain('platform health/readiness status snapshot helper 책임');

    expect(queueReadme).toContain('`global`: whether the queue module registration is global');
    expect(queueReadmeKo).toContain('`global`: queue module 등록을 global로 만들지 여부');
    expect(docsContext).toContain('`QueueModuleOptions.global` module-scope control');
    expect(docsContextKo).toContain('`QueueModuleOptions.global` module-scope control');
  });

  it('keeps the websockets README shutdown contract scoped to fetch-style runtimes with linked regression evidence', () => {
    const websocketsReadme = readGovernanceText('packages/websockets/README.md');
    const websocketsReadmeKo = readGovernanceText('packages/websockets/README.ko.md');

    expect(websocketsReadme).toContain('@fluojs/websockets/bun');
    expect(websocketsReadme).toContain('@fluojs/websockets/cloudflare-workers');
    expect(websocketsReadme).toContain('close tracked websocket clients during application shutdown');
    expect(websocketsReadme).toContain('bounded chance to finish within `shutdown.timeoutMs`');
    expect(websocketsReadme).not.toContain('Across Node.js, Bun, Deno, and Cloudflare Workers');
    expect(websocketsReadme).toContain('packages/websockets/src/bun/bun.test.ts');
    expect(websocketsReadme).toContain('packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts');

    expect(websocketsReadmeKo).toContain('@fluojs/websockets/bun');
    expect(websocketsReadmeKo).toContain('@fluojs/websockets/cloudflare-workers');
    expect(websocketsReadmeKo).toContain('애플리케이션 shutdown 시 추적 중인 websocket 클라이언트를 닫고');
    expect(websocketsReadmeKo).toContain('`shutdown.timeoutMs` 범위 안에서 `@OnDisconnect()` cleanup');
    expect(websocketsReadmeKo).not.toContain('Node.js, Bun, Deno, Cloudflare Workers 전반에서');
    expect(websocketsReadmeKo).toContain('packages/websockets/src/bun/bun.test.ts');
    expect(websocketsReadmeKo).toContain('packages/websockets/src/cloudflare-workers/cloudflare-workers.test.ts');
  });

  it('keeps PR CI governance-gated', () => {
    // Given
    const ciWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const nodeWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/node-verification.yml'), 'utf8');
    const catalog = readVerificationManifest();

    // When
    const commands = catalog.tasks.flatMap(({ commands }) => commands);
    const args = commands.map(({ argv }) => argv.join(' '));
    const capabilities = catalog.tasks.flatMap(({ capabilities }) => capabilities);

    // Then
    expect(ciWorkflow).toContain('needs: [plan, host, build, verification, compatibility]');
    expect(ciWorkflow).toContain('if: $' + '{{ always() }}');
    expect(ciWorkflow).toContain('--aggregate');
    expect(nodeWorkflow).toContain('verification-runner.mjs --plan');
    expect(nodeWorkflow).toContain('fetch-depth: 0');
    expect(capabilities).toEqual(
      expect.arrayContaining([
        'platform-governance',
        'studio-browser',
        'packages-1',
        'packages-2',
        'packages-3',
        'packages-4',
        'tooling-1',
        'tooling-2',
        'apps',
        'examples',
        'runtime-floor',
      ]),
    );
    expect(args).toContain('verify:platform-consistency-governance');
    expect(args).toContain('typecheck');
    expect(args).toContain('lint');
    expect(args).toContain('--filter @fluojs/studio test:browser');
    for (const project of ['apps', 'examples']) {
      expect(args).toContain(`vitest run --project ${project} --maxWorkers=1`);
    }
    expect(catalog.tasks.find(({ id }) => id === 'studio')?.dependencies).toContain('build');
    expect(catalog.tasks.find(({ id }) => id === 'static')?.dependencies).toContain('build');
  });

  it('runs canonical docs verification once in the required primary task', () => {
    // Given
    const catalog = readVerificationManifest();

    // When
    const docsTasks = catalog.tasks.filter(({ commands }) =>
      commands.some(({ executable, argv }) => executable === 'pnpm' && argv.join(' ') === 'verify:docs'),
    );

    // Then
    expect(docsTasks.map(({ id }) => id)).toEqual(['static']);
    expect(docsTasks[0]?.runtime).toBe('primary');
    expect(docsTasks[0]?.capabilities).toContain('docs');
  });

  it('keeps Changesets release automation bound to main pushes and token-backed npm publish', () => {
    const releaseWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');
    const rootPackage = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));

    expect(releaseWorkflow).toContain('name: Changesets Release');
    expect(releaseWorkflow).toContain('push:');
    expect(releaseWorkflow).toContain('- main');
    expect(releaseWorkflow).toContain('id-token: write');
    expect(releaseWorkflow).toContain('registry-url: https://registry.npmjs.org');
    expect(releaseWorkflow).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v5/u);
    expect(releaseWorkflow).toMatch(/uses: pnpm\/action-setup@[0-9a-f]{40} # v5/u);
    expect(releaseWorkflow).toMatch(/uses: actions\/setup-node@[0-9a-f]{40} # v5/u);
    expect(releaseWorkflow).toMatch(/uses: changesets\/action@[0-9a-f]{40} # v1/u);
    expect(releaseWorkflow).toContain('version: pnpm version-packages');
    expect(rootPackage.scripts['version-packages']).toBe('node tooling/release/version-packages.mjs');
    expect(releaseWorkflow).toContain('publish: pnpm publish-packages');
    expect(releaseWorkflow).toContain('createGithubReleases: true');
    expect(releaseWorkflow).toContain('NPM_CONFIG_PROVENANCE: true');
    expect(releaseWorkflow).toContain(`NPM_TOKEN: \${{ secrets.NPM_TOKEN }}`);
    expect(releaseWorkflow).toContain(`NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}`);
  });

  it('keeps Changesets release safety gates before versioning or publish', () => {
    const releaseWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');

    const checkout = requireWorkflowStepIndex(releaseWorkflow, 'Checkout');
    const installPnpm = requireWorkflowStepIndex(releaseWorkflow, 'Install pnpm');
    const setupNode = requireWorkflowStepIndex(releaseWorkflow, 'Setup Node.js');
    const installDependencies = requireWorkflowStepIndex(releaseWorkflow, 'Install dependencies');
    const buildPackages = requireWorkflowStepIndex(releaseWorkflow, 'Build packages');
    const releaseStep = requireWorkflowStepIndex(releaseWorkflow, 'Create Release Pull Request or Publish to npm');

    expect(releaseWorkflow).toContain('fetch-depth: 0');
    expect(releaseWorkflow).toContain('pnpm install --frozen-lockfile');
    expect(releaseWorkflow).toContain('run: pnpm build');

    expect(checkout).toBeLessThan(installPnpm);
    expect(installPnpm).toBeLessThan(setupNode);
    expect(setupNode).toBeLessThan(installDependencies);
    expect(installDependencies).toBeLessThan(buildPackages);
    expect(buildPackages).toBeLessThan(releaseStep);
  });

  it('keeps the legacy single-package workflow disabled for publish authority', () => {
    const legacyReleaseWorkflow = readFileSync(
      resolve(repoRoot, '.github/workflows/release-single-package.yml'),
      'utf8',
    );

    expect(legacyReleaseWorkflow).toContain('name: Deprecated single-package release');
    expect(legacyReleaseWorkflow).toContain('This workflow is deprecated and cannot publish packages');
    expect(legacyReleaseWorkflow).toContain('exit 1');
    expect(legacyReleaseWorkflow).not.toContain('pnpm publish');
    expect(legacyReleaseWorkflow).not.toContain('gh release create');
  });

  it('blocks removed runtime module factory names from docs/prose surfaces', () => {
    const markdownFiles = [
      ...collectMarkdownFiles('docs'),
      ...collectMarkdownFiles('packages'),
      ...collectMarkdownFiles('integration-apps'),
    ];

    for (const markdownFile of markdownFiles) {
      const content = readFileSync(markdownFile, 'utf8');
      for (const removedName of removedRuntimeModuleFactoryNames) {
        expect(content).not.toContain(removedName);
      }
    }
  });
});

describe('parsePackageNamesFromFamilyTable', () => {
  it('collects all public package names from the family table', () => {
    const markdown = [
      '## public package families',
      '',
      '| family | description | packages |',
      '| --- | --- | --- |',
      '| **HTTP** | Web API execution and routing. | `@fluojs/http`, `@fluojs/graphql` |',
      '| **Auth** | Authentication and authorization. | `@fluojs/jwt`, `@fluojs/passport` |',
      '',
      '## next section',
    ].join('\n');

    expect(parsePackageNamesFromFamilyTable(markdown, 'public package families')).toEqual([
      '@fluojs/graphql',
      '@fluojs/http',
      '@fluojs/jwt',
      '@fluojs/passport',
    ]);
  });

  it('stops collecting once the next section begins', () => {
    const markdown = [
      '## public package families',
      '',
      '| family | description | packages |',
      '| --- | --- | --- |',
      '| **Patterns** | Messaging and architecture. | `@fluojs/notifications`, `@fluojs/email` |',
      '',
      '## package responsibilities',
      '- `@fluojs/email/node`: Node-only subpath',
    ].join('\n');

    expect(parsePackageNamesFromFamilyTable(markdown, 'public package families')).toEqual([
      '@fluojs/email',
      '@fluojs/notifications',
    ]);
  });
});

describe('package surface persistence responsibilities', () => {
  it('documents Mongoose ALS and session transaction ownership in both locales', () => {
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

    expect(englishSurface).toContain('**`@fluojs/mongoose`**');
    expect(englishSurface).toContain('ALS/session-aware transaction boundaries');
    expect(englishSurface).toContain('explicit `currentSession()` access');
    expect(koreanSurface).toContain('**`@fluojs/mongoose`**');
    expect(koreanSurface).toContain('ALS/session 인지형 transaction boundary');
    expect(koreanSurface).toContain('명시적 `currentSession()` 접근');
  });

  it('documents cache-manager configuration and helper responsibility in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/cache-manager');
      expect(markdown).toContain('CacheModule.forRoot(options)');
      expect(markdown).toContain('metadata helper');
      expect(markdown).toContain('status/diagnostic helper');
    }
  });
});

describe('package surface throttler responsibility discoverability', () => {
  it('documents throttler status types and operation responsibility in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/throttler/README.md');
    const koreanReadme = readGovernanceText('packages/throttler/README.ko.md');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/throttler');
      expect(markdown).toContain('backing-store readiness');
      expect(markdown).toContain('ownership');
    }

    for (const markdown of [englishReadme, koreanReadme]) {
      expect(markdown).toContain('ThrottlerStatusAdapterInput');
      expect(markdown).toContain('ThrottlerPlatformStatusSnapshot');
      expect(markdown).toContain('ThrottlerOperationMode');
    }
  });
});

describe('package surface microservices transport discoverability', () => {
  it('keeps standard handler discovery and explicit registration guidance aligned across bilingual contract surfaces', () => {
    const englishReadme = readGovernanceText('packages/microservices/README.md');
    const koreanReadme = readGovernanceText('packages/microservices/README.ko.md');
    const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishChapter = readFileSync(join(repoRoot, 'docs/guides/microservice-ingress.md'), 'utf8');
    const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/microservice-ingress.ko.md'), 'utf8');

    for (const markdown of [
      englishReadme,
      koreanReadme,
      englishMigration,
      koreanMigration,
      englishContext,
      koreanContext,
      englishChapter,
      koreanChapter,
    ]) {
      expect(markdown).toContain('@MessagePattern');
      expect(markdown).toContain('@EventPattern');
      expect(markdown).toContain('TC39');
      expect(markdown).toContain('providers');
      expect(markdown).toContain('controllers');
      expect(markdown).toContain('public instance');
      expect(markdown).toContain('reflect-metadata');
      expect(markdown).toContain('experimentalDecorators');
      expect(markdown).toContain('emitDecoratorMetadata');
    }

    for (const chapter of [englishChapter, koreanChapter]) {
      expect(chapter).toContain('providers: [OrderHandler]');
    }

    for (const migration of [englishMigration, koreanMigration]) {
      expect(migration).toContain('providers: [OrdersHandler]');
    }
  });

  it('documents Redis Pub/Sub and Redis Streams in both package surface and AI context locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/microservices');
      expect(markdown).toContain('Redis Pub/Sub');
      expect(markdown).toContain('Redis Streams');
    }
  });

  it('keeps facade completion and caller-owned shutdown boundaries aligned across governed docs and transport chapters', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/microservices/README.md');
    const koreanReadme = readGovernanceText('packages/microservices/README.ko.md');
    const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
    const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
    const transportChapters = [
      ['docs/guides/microservice-ingress.md', '@fluojs/microservices/rabbitmq'],
      ['docs/guides/microservice-ingress.ko.md', '@fluojs/microservices/rabbitmq'],
      ['docs/guides/microservice-ingress.md', '@fluojs/microservices/kafka'],
      ['docs/guides/microservice-ingress.ko.md', '@fluojs/microservices/kafka'],
      ['docs/guides/microservice-ingress.md', '@fluojs/microservices/nats'],
      ['docs/guides/microservice-ingress.ko.md', '@fluojs/microservices/nats'],
    ] as const;

    for (const markdown of [
      englishContext,
      koreanContext,
      englishSurface,
      koreanSurface,
      englishReadme,
      koreanReadme,
      englishMigration,
      koreanMigration,
    ]) {
      expect(markdown).toContain('MICROSERVICE');
      expect(markdown).toContain('Microservice');
      expect(markdown).toContain('send()');
      expect(markdown).toContain('emit()');
      expect(markdown).toContain('close()');
      expect(markdown).toContain('caller-owned');
    }

    for (const markdown of [englishMigration, koreanMigration]) {
      expect(markdown).toContain('MicroservicesModule.forRoot({ transport })');
      expect(markdown).toContain('@fluojs/microservices/nats');
      expect(markdown).toContain('@fluojs/microservices/kafka');
      expect(markdown).toContain('@fluojs/microservices/rabbitmq');
      expect(markdown).toContain('producer-side `emit()`');
    }

    for (const [chapterPath, transportSubpath] of transportChapters) {
      const markdown = readFileSync(join(repoRoot, chapterPath), 'utf8');

      expect(markdown).toContain("from '@fluojs/microservices'");
      expect(markdown).toContain(`from '${transportSubpath}'`);
      expect(markdown).toContain('MICROSERVICE');
      expect(markdown).toContain('await microservice.send(...)');
      expect(markdown).toContain('await microservice.emit(...)');
      expect(markdown).toContain('await microservice.close()');
      expect(markdown).toContain('caller-owned');
    }
  });

  it('keeps byte-safe TCP framing discoverable and backed by split-codepoint regression evidence', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/microservices/README.md');
    const koreanReadme = readGovernanceText('packages/microservices/README.ko.md');
    const englishChapter = readFileSync(join(repoRoot, 'docs/guides/microservice-ingress.md'), 'utf8');
    const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/microservice-ingress.ko.md'), 'utf8');
    const regression = readFileSync(
      join(repoRoot, 'packages/microservices/src/transports/tcp-transport.utf8-framing.test.ts'),
      'utf8',
    );

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('UTF-8');
      expect(markdown).toContain('byte');
    }

    for (const context of [englishContext, koreanContext]) {
      expect(context).toContain('tcp-transport.utf8-framing.test.ts');
    }

    for (const markdown of [englishReadme, koreanReadme, englishChapter, koreanChapter]) {
      expect(markdown).toContain('UTF-8');
      expect(markdown).toContain('byte');
      expect(markdown).toContain('multibyte');
    }

    expect(regression).toContain("it('preserves a request payload");
    expect(regression).toContain("it('preserves a response payload");
    expect(regression).toContain("it('preserves an event payload");
  });
});

describe('package surface CQRS responsibility discoverability', () => {
  it('documents CQRS buses, handler discovery, sagas, and event-bus delegation in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishArchitecture = readFileSync(join(repoRoot, 'docs/architecture/cqrs.md'), 'utf8');
    const koreanArchitecture = readFileSync(join(repoRoot, 'docs/architecture/cqrs.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/cqrs/README.md');
    const koreanReadme = readGovernanceText('packages/cqrs/README.ko.md');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/cqrs');
      expect(markdown).toContain('handler discovery');
      expect(markdown).toContain('saga');
      expect(markdown).toContain('event-bus');
    }

    for (const markdown of [
      englishContext,
      koreanContext,
      englishSurface,
      koreanSurface,
      englishArchitecture,
      koreanArchitecture,
      englishReadme,
      koreanReadme,
    ]) {
      expect(markdown).toContain('CqrsDispatchContext');
      expect(markdown).toContain('opaque');
      expect(markdown).toContain('CqrsModule.forRoot(...)');
      expect(markdown).toContain('SagaTopologyError');
      expect(markdown).toContain('provider token');
      expect(markdown.toLowerCase()).toContain('continuation');
      expect(markdown.toLowerCase()).toContain('nested');
    }

    for (const markdown of [englishArchitecture, koreanArchitecture]) {
      expect(markdown).not.toContain('AsyncLocalStorage');
      expect(markdown).toContain('frozen fieldless');
      expect(markdown).toContain('private state');
      expect(markdown).toContain('provider token');
    }
  });
});

describe('package surface event-bus responsibility discoverability', () => {
  it('documents event-bus visibility defaults and Redis transport subpath in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/event-bus/README.md');
    const koreanReadme = readGovernanceText('packages/event-bus/README.ko.md');

    for (const markdown of [
      englishContext,
      koreanContext,
      englishSurface,
      koreanSurface,
      englishReadme,
      koreanReadme,
    ]) {
      expect(markdown).toContain('@fluojs/event-bus');
      expect(markdown).toContain('EventBusModule.forRoot({ global?');
      expect(markdown).toContain('@fluojs/event-bus/redis');
    }

    for (const markdown of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(markdown).toContain('global: false');
    }
  });
});

describe('runtime subpath surface discoverability', () => {
  it('distinguishes application-facing helpers from internal package-integration seams in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/platform-nodejs');
      expect(markdown).toContain('@fluojs/runtime/web');
      expect(markdown).toContain('@fluojs/runtime/internal*');
      expect(markdown).toContain('package-integration seam');
    }
  });
});

describe('Vite decorator tooling discoverability', () => {
  it('keeps the canonical Vite transform and metadata preload recipe discoverable in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const englishToolchainMatrix = readFileSync(join(repoRoot, 'docs/reference/toolchain-contract-matrix.md'), 'utf8');
    const englishViteReadme = readGovernanceText('packages/vite/README.md');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');
    const koreanToolchainMatrix = readFileSync(
      join(repoRoot, 'docs/reference/toolchain-contract-matrix.ko.md'),
      'utf8',
    );
    const koreanViteReadme = readGovernanceText('packages/vite/README.ko.md');
    const englishDocs = [
      englishContext,
      englishChooser,
      englishToolchainMatrix,
      readFileSync(join(repoRoot, 'docs/getting-started/quick-start.md'), 'utf8'),
      readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8'),
      englishViteReadme,
    ];
    const koreanDocs = [
      koreanContext,
      koreanChooser,
      koreanToolchainMatrix,
      readFileSync(join(repoRoot, 'docs/getting-started/quick-start.ko.md'), 'utf8'),
      readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8'),
      koreanViteReadme,
    ];

    for (const markdown of [...englishDocs, ...koreanDocs]) {
      expect(markdown).toContain('@fluojs/vite');
      expect(markdown).toContain('@fluojs/core/metadata-preload');
      expect(markdown).toContain('vite.config.ts');
      expect(markdown).toContain('vitest.config.ts');
      expect(markdown).not.toContain('@fluojs/testing/vitest');
    }

    for (const markdown of [
      englishContext,
      englishChooser,
      englishToolchainMatrix,
      englishViteReadme,
      koreanContext,
      koreanChooser,
      koreanToolchainMatrix,
      koreanViteReadme,
    ]) {
      expect(markdown).toContain('@babel/preset-typescript');
    }

    for (const markdown of [englishContext, englishChooser, englishToolchainMatrix, englishViteReadme]) {
      expect(markdown).toMatch(/lazy|lazily/u);
    }
    for (const markdown of [koreanContext, koreanChooser, koreanToolchainMatrix, koreanViteReadme]) {
      expect(markdown).toContain('lazy');
    }
  });
});

describe('event-bus transport discoverability', () => {
  it('documents event-bus transport fan-out and drain guidance from the AI context and package references in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');

    for (const markdown of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(markdown).toContain('@fluojs/event-bus');
      expect(markdown).toContain('Redis Pub/Sub');
      expect(markdown).toContain('inherited event channel fan-out');
      expect(markdown).toContain('inbound transport callback');
    }

    for (const markdown of [englishContext, koreanContext, englishChooser, koreanChooser]) {
      expect(markdown).toContain('@fluojs/event-bus/redis');
      expect(markdown).toContain('@fluojs/redis');
      expect(markdown).toContain('cross-process');
    }
  });
});

describe('i18n subpath discoverability', () => {
  it('documents governed @fluojs/i18n subpaths from the AI context and package references in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');

    for (const markdown of [
      englishContext,
      koreanContext,
      englishSurface,
      koreanSurface,
      englishChooser,
      koreanChooser,
    ]) {
      expect(markdown).toContain('@fluojs/i18n/icu');
      expect(markdown).toContain('@fluojs/i18n/http');
      expect(markdown).toContain('@fluojs/i18n/adapters');
      expect(markdown).toContain('@fluojs/i18n/validation');
      expect(markdown).toContain('@fluojs/i18n/loaders/fs');
      expect(markdown).toContain('@fluojs/i18n/loaders/remote');
      expect(markdown).toContain('@fluojs/i18n/typegen');
    }
  });

  it('links the i18n ecosystem bridge decision record from the AI context in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');

    expect(englishContext).toContain('docs/reference/i18n-ecosystem-bridges.md');
    expect(englishContext).toContain('i18n ecosystem bridge compatibility');
    expect(koreanContext).toContain('docs/reference/i18n-ecosystem-bridges.ko.md');
    expect(koreanContext).toContain('i18n ecosystem bridge compatibility');
  });

  it('keeps the i18n root runtime boundary and provider visibility contract discoverable', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishReadme = readGovernanceText('packages/i18n/README.md');
    const koreanReadme = readGovernanceText('packages/i18n/README.ko.md');

    expect(englishReadme).toContain('does not declare a Node.js engine floor');
    expect(englishReadme).toContain('global provider by default');
    expect(englishSurface).toContain('does not declare a Node.js engine floor');
    expect(englishSurface).toContain('exposes `I18nService` globally by default');
    expect(englishContext).toContain('has no Node.js engine floor');
    expect(englishContext).toContain('registers `I18nService` globally by default');

    expect(koreanReadme).toContain('Node.js engine floor를 선언하지 않으며');
    expect(koreanReadme).toContain('기본적으로 `I18nService`를 global provider로 export');
    expect(koreanSurface).toContain('Node.js engine floor를 선언하지 않는');
    expect(koreanSurface).toContain('기본적으로 `I18nService`를 global로 노출');
    expect(koreanContext).toContain('Node.js engine floor가 없으며');
    expect(koreanContext).toContain('`I18nService`를 기본 global provider로 등록');
  });
});

describe('serialization package discoverability', () => {
  it('documents response serialization responsibility from the AI context and package references in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
    const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
    const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');

    for (const markdown of [
      englishContext,
      koreanContext,
      englishSurface,
      koreanSurface,
      englishChooser,
      koreanChooser,
    ]) {
      expect(markdown).toContain('@fluojs/serialization');
      expect(markdown).toContain('response');
      expect(markdown).toContain('DTO');
    }
  });
});

describe('Terminus chooser discoverability', () => {
  it('documents Terminus subpaths and timeout guardrails from the AI context and package chooser in both locales', () => {
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
    const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');

    for (const markdown of [englishContext, koreanContext, englishChooser, koreanChooser]) {
      expect(markdown).toContain('@fluojs/terminus/node');
      expect(markdown).toContain('@fluojs/terminus/redis');
      expect(markdown).toContain('execution.indicatorTimeoutMs');
    }
  });
});

describe('GraphQL runtime boundary discoverability', () => {
  it('keeps the GraphQL Node support window visible without a package-wide installation gate', () => {
    expect(() => enforceGraphqlRuntimeBoundaryDiscoverability()).not.toThrow();
  });

  it('keeps unsupported non-Node GraphQL targets explicit across bilingual contract surfaces', () => {
    const englishReadme = readGovernanceText('packages/graphql/README.md');
    const koreanReadme = readGovernanceText('packages/graphql/README.ko.md');
    const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
    const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
    const englishChapter = readFileSync(join(repoRoot, 'docs/guides/graphql-registration.md'), 'utf8');
    const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/graphql-registration.ko.md'), 'utf8');
    const englishFinalChapter = readFileSync(join(repoRoot, 'docs/contracts/deployment.md'), 'utf8');
    const koreanFinalChapter = readFileSync(join(repoRoot, 'docs/contracts/deployment.ko.md'), 'utf8');

    for (const content of [englishReadme, englishContext, englishChapter]) {
      expect(content).toContain(`Node.js \`${nodeListenerEngineRange}\``);
      expect(content).toContain('Bun');
      expect(content).toContain('Deno');
    }
    for (const content of [koreanReadme, koreanContext, koreanChapter]) {
      expect(content).toContain(`Node.js \`${nodeListenerEngineRange}\``);
      expect(content).toContain('Bun');
      expect(content).toContain('Deno');
    }

    expect(englishReadme).toContain('remain unsupported');
    expect(koreanReadme).toContain('지원하지 않습니다');
    expect(englishFinalChapter).toContain('does not host `@fluojs/graphql`');
    expect(koreanFinalChapter).toContain('`@fluojs/graphql`을 호스팅하지 않습니다');
  });
});

describe('Queue lifecycle and migration discoverability', () => {
  function extractNodeEngineRange(manifest: string): string {
    const range = /"engines"\s*:\s*\{\s*"node"\s*:\s*"([^"]+)"/u.exec(manifest)?.[1];
    if (range === undefined) {
      throw new TypeError('Expected the Queue package manifest to declare engines.node.');
    }

    return range;
  }

  function extractMarkdownLine(markdown: string, marker: string): string {
    const line = markdown.split('\n').find((candidate) => candidate.includes(marker));
    if (line === undefined) {
      throw new TypeError(`Expected Queue documentation line containing "${marker}".`);
    }

    return line;
  }

  function extractMarkdownSection(markdown: string, heading: string): string {
    const sectionStart = markdown.indexOf(`${heading}\n`);
    const headingLevel = /^#+/u.exec(heading)?.[0].length;
    if (sectionStart === -1 || headingLevel === undefined) {
      throw new TypeError(`Expected Queue documentation section "${heading}".`);
    }

    const sectionBodyStart = sectionStart + heading.length + 1;
    const remainingMarkdown = markdown.slice(sectionBodyStart);
    const nextHeading = new RegExp(`^#{1,${headingLevel}}\\s`, 'mu').exec(remainingMarkdown);
    const sectionBodyEnd = sectionBodyStart + (nextHeading?.index ?? remainingMarkdown.length);

    return markdown.slice(sectionStart, sectionBodyEnd);
  }

  function extractMarkdownLines(markdown: string, markers: readonly string[]): string {
    return markers.map((marker) => extractMarkdownLine(markdown, marker)).join('\n');
  }

  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/queue/README.md');
  const koreanReadme = readGovernanceText('packages/queue/README.ko.md');
  const englishChapter = readFileSync(join(repoRoot, 'docs/guides/scheduling.md'), 'utf8');
  const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/scheduling.ko.md'), 'utf8');
  const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
  const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
  const governanceSource = readFileSync(
    join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
    'utf8',
  );
  const packageManifest = readFileSync(join(repoRoot, 'packages/queue/package.json'), 'utf8');
  const queueWorkerOwnershipContractSources = {
    'packages/queue/README.md': englishReadme,
    'packages/queue/README.ko.md': koreanReadme,
    'docs/CONTEXT.md': englishContext,
    'docs/CONTEXT.ko.md': koreanContext,
    'docs/getting-started/migrate-from-nestjs.md': englishMigration,
    'docs/getting-started/migrate-from-nestjs.ko.md': koreanMigration,
    'docs/reference/package-surface.md': englishSurface,
    'docs/reference/package-surface.ko.md': koreanSurface,
    'docs/guides/scheduling.md': englishChapter,
    'docs/guides/scheduling.ko.md': koreanChapter,
    'packages/queue/src/worker-ownership.ts': readFileSync(
      join(repoRoot, 'packages/queue/src/worker-ownership.ts'),
      'utf8',
    ),
    'packages/queue/src/module.ts': readFileSync(join(repoRoot, 'packages/queue/src/module.ts'), 'utf8'),
    'packages/queue/src/worker-ownership.test.ts': readFileSync(
      join(repoRoot, 'packages/queue/src/worker-ownership.test.ts'),
      'utf8',
    ),
  };

  function withQueueWorkerOwnershipSourceMutation(
    path: keyof typeof queueWorkerOwnershipContractSources,
    mutate: (source: string) => string,
  ): typeof queueWorkerOwnershipContractSources {
    const original = queueWorkerOwnershipContractSources[path];
    const mutated = mutate(original);
    expect(mutated).not.toBe(original);

    return { ...queueWorkerOwnershipContractSources, [path]: mutated };
  }

  it('keeps the package manifest Node.js runtime floor discoverable across governed Queue docs', () => {
    const nodeEngineRange = extractNodeEngineRange(packageManifest);

    for (const queueRuntimeEntry of [
      extractMarkdownLine(englishContext, 'Queue lifecycle'),
      extractMarkdownLine(koreanContext, 'Queue lifecycle'),
      extractMarkdownLine(englishSurface, '- **`@fluojs/queue`**:'),
      extractMarkdownLine(koreanSurface, '- **`@fluojs/queue`**:'),
      extractMarkdownLine(englishReadme, '`@fluojs/queue` requires Node.js'),
      extractMarkdownLine(koreanReadme, '`@fluojs/queue`는 필수'),
      extractMarkdownLine(englishChapter, '`@fluojs/queue` declares'),
      extractMarkdownLine(koreanChapter, '`@fluojs/queue`는 필수'),
    ]) {
      expect(queueRuntimeEntry).toContain('Node.js');
      expect(queueRuntimeEntry).toContain(nodeEngineRange);
    }
  });

  it('keeps bootstrap-ready and bounded-shutdown lifecycle docs discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('bootstrap-ready');
      expect(content).toContain('workerShutdownTimeoutMs');
    }
  });

  it('keeps cross-scope ownership namespace and jobName rejection aligned across source, regressions, and docs', () => {
    expect(() => enforceQueueWorkerOwnershipContract()).not.toThrow();
  });

  it('rejects a source mutation that stops preferring compatible reject owners', () => {
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.ts', (source) =>
      source.replace(
        [
          'const existingOwner =',
          "        compatibleOwners.find((owner) => owner.ownershipEnforcement === 'reject') ??",
          '        compatibleOwners[0];',
        ].join('\n'),
        'const existingOwner = compatibleOwners[0];',
      ),
    );

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership validation must prefer a compatible owner that enforces rejection before falling back to the first compatible owner.',
    );
  });

  it('rejects a source mutation that removes the missing-namespace logger warning', () => {
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.ts', (source) =>
      source.replace(
        [
          '    if (ownershipNamespace === undefined) {',
          '      logger.warn(',
          '        `Queue ownership namespace is unconfigured for scope "${moduleContext.scope}". Set QueueModule.forRoot({ ownershipNamespace }) to a stable identity shared only by registrations that use the same BullMQ backend.`,',
          "        'QueueLifecycleService',",
          '      );',
          '    }',
          '',
        ].join('\n'),
        '',
      ),
    );

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership validation must emit exactly one actionable unconfigured-namespace diagnostic through logger.warn before worker descriptor iteration.',
    );
  });

  it('rejects a source mutation that moves the missing-namespace logger warning into descriptor iteration', () => {
    const diagnosticBlock = [
      '    if (ownershipNamespace === undefined) {',
      '      logger.warn(',
      '        `Queue ownership namespace is unconfigured for scope "${moduleContext.scope}". Set QueueModule.forRoot({ ownershipNamespace }) to a stable identity shared only by registrations that use the same BullMQ backend.`,',
      "        'QueueLifecycleService',",
      '      );',
      '    }',
    ].join('\n');
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.ts', (source) =>
      source
        .replace(`${diagnosticBlock}\n\n`, '')
        .replace(
          '    for (const descriptor of descriptors.values()) {\n',
          `    for (const descriptor of descriptors.values()) {\n${diagnosticBlock}\n`,
        ),
    );

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership validation must emit exactly one actionable unconfigured-namespace diagnostic through logger.warn before worker descriptor iteration.',
    );
  });

  it('rejects a source mutation that derives ownership identity from DI clientName', () => {
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.ts', (source) =>
      source.replace(
        'const ownershipNamespace = moduleContext.options.ownershipNamespace;',
        'const ownershipNamespace = moduleContext.options.clientName;',
      ),
    );

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership identity must use application-supplied ownershipNamespace, treating an absent namespace as compatible and only explicitly different namespaces as isolated.',
    );
  });

  it('rejects a source mutation that removes the later-owner pre-resource assertion', () => {
    const laterOwnerTitle = 'rejects when an unconfigured registration collides with a later reject owner';
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.test.ts', (source) => {
      const testStart = source.indexOf(`it('${laterOwnerTitle}',`);
      const nextTestStart = source.indexOf("\n  it('", testStart + 1);
      const testSource = source.slice(testStart, nextTestStart === -1 ? undefined : nextTestStart);

      return `${source.slice(0, testStart)}${testSource.replace(
        '      expect(bullmqState.queueNames).toEqual([]);\n',
        '',
      )}${source.slice(nextTestStart === -1 ? source.length : nextTestStart)}`;
    });

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership regression "rejects when an unconfigured registration collides with a later reject owner" must assert no BullMQ queues are created before rejection.',
    );
  });

  it('rejects a source mutation that strips Queue ownership meaning from the English package-surface bullet', () => {
    const sources = withQueueWorkerOwnershipSourceMutation('docs/reference/package-surface.md', (source) =>
      source.replace('2.x compatibility diagnostics by default, ', ''),
    );

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'docs/reference/package-surface.md Queue package-surface bullet must document application ownershipNamespace identity independent of DI clientName, pre-resource collision validation, default 2.x diagnostics, and opt-in reject failure.',
    );
  });

  it('rejects a duplicate English Queue package-surface bullet even when the first decoy is compliant', () => {
    const anchor = '- **`@fluojs/queue`**:';
    const sources = withQueueWorkerOwnershipSourceMutation('docs/reference/package-surface.md', (source) => {
      const queueBullet = source.split('\n').find((line) => line.startsWith(anchor));
      if (queueBullet === undefined) {
        throw new TypeError('Expected the English Queue package-surface bullet.');
      }

      return source.replace(
        queueBullet,
        `${queueBullet}\n${queueBullet.replace('2.x compatibility diagnostics by default, ', '')}`,
      );
    });

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'docs/reference/package-surface.md Queue package-surface bullet anchor must occur exactly once; observed 2.',
    );
  });

  it('rejects a duplicate Korean Queue package-surface bullet even when the first decoy is compliant', () => {
    const anchor = '- **`@fluojs/queue`**:';
    const sources = withQueueWorkerOwnershipSourceMutation('docs/reference/package-surface.ko.md', (source) => {
      const queueBullet = source.split('\n').find((line) => line.startsWith(anchor));
      if (queueBullet === undefined) {
        throw new TypeError('Expected the Korean Queue package-surface bullet.');
      }

      return source.replace(
        queueBullet,
        `${queueBullet}\n${queueBullet.replace('기본 2.x compatibility diagnostic, ', '')}`,
      );
    });

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'docs/reference/package-surface.ko.md Queue package-surface bullet anchor must occur exactly once; observed 2.',
    );
  });

  it('rejects a duplicate regression declaration even when the first decoy keeps the pre-resource assertion', () => {
    const regressionTitle = 'rejects when an unconfigured registration collides with a later reject owner';
    const sources = withQueueWorkerOwnershipSourceMutation('packages/queue/src/worker-ownership.test.ts', (source) => {
      const testStart = source.indexOf(`it('${regressionTitle}',`);
      const nextTestStart = source.indexOf("\n  it('", testStart + 1);
      const testSource = source.slice(testStart, nextTestStart === -1 ? undefined : nextTestStart);

      return `${source.slice(0, testStart)}${testSource}\n  ${testSource.replace(
        '      expect(bullmqState.queueNames).toEqual([]);\n',
        '',
      )}${source.slice(nextTestStart === -1 ? source.length : nextTestStart)}`;
    });

    expect(() => enforceQueueWorkerOwnershipContractFromSources(sources)).toThrow(
      'Queue ownership regression "rejects when an unconfigured registration collides with a later reject owner" test declaration must occur exactly once; observed 2.',
    );
  });

  it('keeps explicit NestJS worker migration and persisted-job cutover limits in Queue-specific regions', () => {
    const englishQueueMigrationRegions = [
      extractMarkdownLine(englishContext, 'Queue lifecycle'),
      extractMarkdownSection(englishReadme, '# Migrating from NestJS Queue Workers'),
      extractMarkdownSection(englishChapter, '## Migrating queue workers'),
      extractMarkdownLines(englishMigration, [
        '| `@nestjs/bull`',
        '- Queue migration',
        '- Queue owns processor lifecycle',
      ]),
    ];
    const koreanQueueMigrationRegions = [
      extractMarkdownLine(koreanContext, 'Queue lifecycle'),
      extractMarkdownSection(koreanReadme, '# NestJS Queue Worker에서 마이그레이션'),
      extractMarkdownSection(koreanChapter, '## Queue worker 이전'),
      extractMarkdownLines(koreanMigration, [
        '| `@Processor(...)`',
        '- Queue migration',
        '- Queue는 processor lifecycle',
      ]),
    ];

    for (const queueRegion of [...englishQueueMigrationRegions, ...koreanQueueMigrationRegions]) {
      expect(queueRegion).toContain('QueueModule.forRoot');
      expect(queueRegion).toContain('@QueueWorker(JobClass');
      expect(queueRegion).toContain('singleton');
      expect(queueRegion).toContain('global: false');
      expect(queueRegion).toContain('bootstrap-ready');
      expect(queueRegion).toContain('workerShutdownTimeoutMs');
      expect(queueRegion).toContain('queueName');
      expect(queueRegion).toContain('jobName');
      expect(queueRegion).toContain('named job');
      expect(queueRegion).toContain('payload');
      expect(queueRegion).toContain('metadata');
      expect(queueRegion).toMatch(/Bull(?:MQ)?/u);
      expect(queueRegion).toMatch(/persisted|영속/u);
      expect(queueRegion).toMatch(/drain|re-enqueue|다시 enqueue|별도 queue/u);
    }

    for (const queueRegion of englishQueueMigrationRegions) {
      expect(queueRegion).toMatch(/reachab/u);
      expect(queueRegion).toContain('Redis');
      expect(queueRegion).toMatch(
        /does not (?:read|consume|interpret)[^.]*NestJS[^.]*metadata|cannot[^.]*metadata compatible/u,
      );
    }

    for (const queueRegion of koreanQueueMigrationRegions) {
      expect(queueRegion).toMatch(/reachab|도달/u);
      expect(queueRegion).toContain('Redis');
      expect(queueRegion).toMatch(/NestJS[^.]*metadata[^.]*(?:읽|소비|해석)[^.]*않|metadata[^.]*보존할 수 없/u);
    }

    expect(governanceSource).toContain('Queue migration from NestJS/Bull processor metadata');
  });
});

describe('Notifications discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/notifications/README.md');
  const koreanReadme = readGovernanceText('packages/notifications/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishChapter = readFileSync(join(repoRoot, 'docs/guides/email-delivery.md'), 'utf8');
  const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/email-delivery.ko.md'), 'utf8');
  const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
  const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');

  it('keeps async registration, batch dispatch, queue, lifecycle, and status APIs discoverable across governed docs', () => {
    for (const content of [
      englishSurface,
      koreanSurface,
      englishContext,
      koreanContext,
      englishReadme,
      koreanReadme,
      englishChapter,
      koreanChapter,
    ]) {
      expect(content).toContain('NotificationsModule.forRoot');
      expect(content).toContain('forRootAsync');
      expect(content).toContain('global: false');
      expect(content).toContain('dispatchMany(...)');
      expect(content).toContain('createNotificationsPlatformStatusSnapshot(...)');
    }

    for (const content of [
      englishSurface,
      koreanSurface,
      englishContext,
      koreanContext,
      englishChapter,
      koreanChapter,
    ]) {
      expect(content).toContain('NotificationsService.createPlatformStatusSnapshot()');
      expect(content).toMatch(/queue.*event-bus|event-bus.*queue/u);
    }

    for (const content of [englishChapter, koreanChapter]) {
      expect(content).toContain('NotificationDispatchBatchResult');
      expect(content).toContain('NotificationQueueNotConfiguredError');
    }
  });

  it('keeps explicit channel registration and externally managed resource boundaries discoverable for NestJS migrations', () => {
    for (const content of [englishContext, englishReadme, englishChapter, englishMigration]) {
      expect(content).toContain('NotificationChannel');
      expect(content).toContain('channels');
      expect(content).toContain('global: false');
      expect(content).toMatch(
        /provider[- ]discovery|provider metadata|decorator[- ]metadata|emitted metadata|emitDecoratorMetadata/u,
      );
      expect(content).toMatch(/application-owned|externally managed|outside the foundation package/u);
    }

    for (const content of [koreanContext, koreanReadme, koreanChapter, koreanMigration]) {
      expect(content).toContain('NotificationChannel');
      expect(content).toContain('channels');
      expect(content).toContain('global: false');
      expect(content).toContain('metadata');
      expect(content).toMatch(/애플리케이션 소유|foundation 패키지 밖|externally managed/u);
    }
  });
});

describe('Cron scheduling discoverability', () => {
  function extractMarkdownSection(markdown: string, heading: string): string {
    const sectionStart = markdown.indexOf(`${heading}\n`);
    const headingLevel = /^#+/u.exec(heading)?.[0].length;
    if (sectionStart === -1 || headingLevel === undefined) {
      throw new TypeError(`Expected Cron documentation section "${heading}".`);
    }

    const sectionBodyStart = sectionStart + heading.length + 1;
    const remainingMarkdown = markdown.slice(sectionBodyStart);
    const nextHeading = new RegExp(`^#{1,${headingLevel}}\\s`, 'mu').exec(remainingMarkdown);
    const sectionBodyEnd = sectionBodyStart + (nextHeading?.index ?? remainingMarkdown.length);

    return markdown.slice(sectionStart, sectionBodyEnd);
  }

  function extractMarkdownLines(markdown: string, markers: readonly string[]): string {
    return markers
      .map((marker) => {
        const line = markdown.split('\n').find((candidate) => candidate.includes(marker));
        if (line === undefined) {
          throw new TypeError(`Expected Cron documentation line containing "${marker}".`);
        }

        return line;
      })
      .join('\n');
  }

  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishPackageSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanPackageSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/cron/README.md');
  const koreanReadme = readGovernanceText('packages/cron/README.ko.md');
  const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
  const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');
  const englishChapter = readFileSync(join(repoRoot, 'docs/guides/scheduling.md'), 'utf8');
  const koreanChapter = readFileSync(join(repoRoot, 'docs/guides/scheduling.ko.md'), 'utf8');
  const englishLifecycle = readFileSync(join(repoRoot, 'docs/architecture/lifecycle-and-shutdown.md'), 'utf8');
  const koreanLifecycle = readFileSync(join(repoRoot, 'docs/architecture/lifecycle-and-shutdown.ko.md'), 'utf8');

  it('keeps cron lifecycle, public API, and package-surface guidance discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext]) {
      expect(content).toContain('packages/cron/README');
      expect(content).toContain('docs/reference/package-surface');
      expect(content).toContain('guides/scheduling');
      expect(content).toContain('dynamic-start lifecycle guarantee');
    }

    for (const content of [englishPackageSurface, koreanPackageSurface, englishReadme, koreanReadme]) {
      expect(content).toContain('@fluojs/cron');
      expect(content).toContain('distributed');
      expect(content).toContain('status snapshot');
    }

    for (const content of [englishChapter, koreanChapter]) {
      expect(content).toMatch(/five|다섯/);
      expect(content).toMatch(/six|여섯/);
      expect(content).toContain('dynamic');
    }
  });

  it('keeps the Cron Redis peer boundary discoverable across context, references, package docs, and guides', () => {
    for (const content of [englishContext, koreanContext]) {
      expect(content).toContain('distributed-only');
      expect(content).toContain('distributed.enabled');
    }

    for (const content of [englishPackageSurface, koreanPackageSurface, englishReadme, koreanReadme]) {
      expect(content).toContain('Redis peer');
      expect(content).toContain('distributed.enabled');
    }

    for (const content of [englishChapter, koreanChapter]) {
      expect(content).toContain('Redis peer');
      expect(content).toContain('distributed-lock');
    }
  });

  it('keeps Cron race-safety contracts aligned across bilingual lifecycle surfaces', () => {
    for (const content of [englishContext, koreanContext]) {
      expect(content).toContain('committed scheduler handle token');
      expect(content).toContain('lease token');
    }

    for (const content of [englishPackageSurface, koreanPackageSurface]) {
      expect(content).toContain('late queued tick');
      expect(content).toContain('per-acquisition lease token');
    }

    for (const content of [englishReadme, koreanReadme, englishChapter, koreanChapter]) {
      expect(content).toContain('provisional replacement');
      expect(content).toContain('lease token');
    }

    for (const content of [englishLifecycle, koreanLifecycle]) {
      expect(content).toContain('tick admission');
      expect(content).toContain('Redis lease token');
    }
  });

  it('keeps Cron NestJS option and overlap migration boundaries discoverable across bilingual surfaces', () => {
    const englishCronRegions = [
      extractMarkdownSection(englishContext, '## Cron Migration Option Boundary'),
      [
        extractMarkdownSection(englishReadme, '# Migrating NestJS Cron Options'),
        extractMarkdownSection(englishReadme, '# Distributed Locking'),
      ].join('\n'),
      extractMarkdownLines(englishMigration, ['| `@nestjs/schedule`', '- NestJS cron options']),
      [
        extractMarkdownSection(englishChapter, '## Migrating NestJS cron options'),
        extractMarkdownSection(englishChapter, '## Distributed locking'),
      ].join('\n'),
    ];
    const koreanCronRegions = [
      extractMarkdownSection(koreanContext, '## Cron Migration Option Boundary'),
      [
        extractMarkdownSection(koreanReadme, '# NestJS Cron 옵션 마이그레이션'),
        extractMarkdownSection(koreanReadme, '# 분산 락 사용하기'),
      ].join('\n'),
      extractMarkdownLines(koreanMigration, ['| `@nestjs/schedule`', '- NestJS cron option']),
      [
        extractMarkdownSection(koreanChapter, '## NestJS cron 옵션 이전'),
        extractMarkdownSection(koreanChapter, '## 분산 락'),
      ].join('\n'),
    ];

    for (const cronRegion of englishCronRegions) {
      expect(cronRegion).toContain('timeZone');
      expect(cronRegion).toContain('timezone');
      expect(cronRegion).toContain('waitForCompletion');
      expect(cronRegion).toMatch(/does not expose|has no .*option|no direct fluo option/u);
      expect(cronRegion).toMatch(/skip(?:s|ped)?[^.]*?(?:not queued|rather than queue(?:d|ing)|instead of queueing)/u);
      expect(cronRegion).toMatch(/application-owned queue|application-owned.*worker/u);
      expect(cronRegion).toContain('Redis');
      expect(cronRegion).toMatch(/distributed lock/u);
    }

    for (const cronRegion of koreanCronRegions) {
      expect(cronRegion).toContain('timeZone');
      expect(cronRegion).toContain('timezone');
      expect(cronRegion).toContain('waitForCompletion');
      expect(cronRegion).toMatch(/옵션이 없|option이 없|옵션을 .*노출하지 않/u);
      expect(cronRegion).toMatch(/(?:queue하지 않고|queue되지 않고).*건너/u);
      expect(cronRegion).toMatch(/application-owned queue|application-owned.*worker/u);
      expect(cronRegion).toContain('Redis');
      expect(cronRegion).toMatch(/distributed lock/u);
    }
  });
});

describe('HTTP adapter raw-body portability discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/testing/README.md');
  const koreanReadme = readGovernanceText('packages/testing/README.ko.md');

  it('keeps byte-sensitive raw-body portability docs discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('assertPreservesExactRawBodyBytesForByteSensitivePayloads');
      expect(content).toContain('byte-sensitive');
      expect(content).toContain('rawBody');
    }
  });
});

describe('Testing request-scope and surface discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/testing/README.md');
  const koreanReadme = readGovernanceText('packages/testing/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

  it('keeps request-scoped DI isolation and public helper subpaths discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('@fluojs/testing/http');
      expect(content).toContain('app.request(...).send()');
      expect(content).toContain('request-scoped');
      expect(content).toContain('ShallowMocked<T>');
    }

    for (const content of [englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/testing/http');
      expect(content).toContain('request-scoped DI isolation');
    }
  });
});

describe('Socket.IO runtime limitation discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/socket.io/README.md');
  const koreanReadme = readGovernanceText('packages/socket.io/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

  it('keeps runtime limits, guard request typing, and shutdown retry docs discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('@fluojs/socket.io');
      expect(content).toContain('SocketIoHandshakeRequest');
      expect(content).toContain('force-disconnect');
    }

    for (const content of [englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/socket.io');
      expect(content).toContain('Bun');
      expect(content).toMatch(/runtime limit|runtime limitation|런타임 제한/);
    }
  });
});

describe('WebSockets runtime subpath discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/websockets/README.md');
  const koreanReadme = readGovernanceText('packages/websockets/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.md'), 'utf8');
  const koreanChooser = readFileSync(join(repoRoot, 'docs/reference/package-chooser.ko.md'), 'utf8');

  const regions = [
    ['docs/CONTEXT.md', englishContext],
    ['docs/CONTEXT.ko.md', koreanContext],
    ['docs/reference/package-surface.md', englishSurface],
    ['docs/reference/package-surface.ko.md', koreanSurface],
  ].map(([path, content]) => {
    const pattern = path.includes('CONTEXT')
      ? /^Realtime WebSockets discoverability[^\r\n]*$/gm
      : /^- \*\*`@fluojs\/websockets`\*\*:[^\r\n]*$/gm;
    const matches = content.match(pattern) ?? [];
    expect(matches).toHaveLength(1);
    const paragraph = matches[0];
    if (paragraph === undefined) throw new Error(`Missing WebSocket contract paragraph in ${path}.`);
    const locale = path.includes('.ko.') ? '.ko' : '';
    return {
      path,
      content,
      paragraph,
      failure: `Platform consistency governance check failed: docs/CONTEXT${locale}.md must keep WebSockets runtime subpaths, shared authoring primitives, guard rejection modes, ignored returns, token-only lifecycle service, terminal upgrade admission, and retained disconnect drain state discoverable when package-surface${locale}.md documents them.`,
    };
  });

  function readWithMutation(path: string, content: string): (relativePath: string) => string {
    return (relativePath) => (relativePath === path ? content : readGovernanceText(relativePath));
  }

  it('enforces the current bilingual WebSocket contract through the real guard', () => {
    expect(() => enforceCanonicalRuntimeMatrixReferences()).not.toThrow();
  });

  for (const region of regions) {
    it.each([
      ['token', 'token-only `NodeWebSocketGatewayLifecycleService`', 'token-only `WebSocketGatewayLifecycleService`'],
      ['authoring', 'metadata authoring primitive', 'retired metadata surface'],
    ])(`rejects a mutated %s contract in ${region.path}`, (_name, from, to) => {
      expect(region.paragraph).toContain(from);
      const content = region.content.replace(region.paragraph, region.paragraph.replace(from, to));
      expect(() => enforceCanonicalRuntimeMatrixReferences(readWithMutation(region.path, content))).toThrowError(
        region.failure,
      );
    });

    it(`rejects duplicate WebSocket contract anchors in ${region.path}`, () => {
      const content = `${region.content}\n${region.paragraph}\n`;
      expect(() => enforceCanonicalRuntimeMatrixReferences(readWithMutation(region.path, content))).toThrowError(
        `Platform consistency governance check failed: ${region.path} must contain exactly one WebSocket contract paragraph; found 2.`,
      );
    });

    it(`rejects a missing WebSocket contract anchor in ${region.path}`, () => {
      const content = region.content.replace(region.paragraph, `> ${region.paragraph}`);
      expect(() => enforceCanonicalRuntimeMatrixReferences(readWithMutation(region.path, content))).toThrowError(
        `Platform consistency governance check failed: ${region.path} must contain exactly one WebSocket contract paragraph; found 0.`,
      );
    });

    it(`does not accept a quoted decoy token outside the contract in ${region.path}`, () => {
      const content = `${region.content.replace(
        region.paragraph,
        region.paragraph.replace(
          'token-only `NodeWebSocketGatewayLifecycleService`',
          'token-only `WebSocketGatewayLifecycleService`',
        ),
      )}\n> token-only \`NodeWebSocketGatewayLifecycleService\`\n`;
      expect(() => enforceCanonicalRuntimeMatrixReferences(readWithMutation(region.path, content))).toThrowError(
        region.failure,
      );
    });
  }

  function hasDirectMatrixRegistration(text: string): boolean {
    const source = createSourceFile('governance.mjs', text, ScriptTarget.Latest, true, ScriptKind.JS);
    const mains = source.statements
      .filter(isFunctionDeclaration)
      .filter((statement) => statement.name?.text === 'main');
    if (mains.length !== 1 || !mains[0].body) return false;
    return (
      mains[0].body.statements.filter(
        (statement) =>
          isExpressionStatement(statement) &&
          isCallExpression(statement.expression) &&
          isIdentifier(statement.expression.expression) &&
          statement.expression.expression.text === 'enforceCanonicalRuntimeMatrixReferences',
      ).length === 1
    );
  }

  it('registers the matrix guard directly and exactly once in main', () => {
    const source = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );
    expect(hasDirectMatrixRegistration(source)).toBe(true);
  });

  it.each([
    '// enforceCanonicalRuntimeMatrixReferences();',
    'const unused = () => { enforceCanonicalRuntimeMatrixReferences(); };',
    'if (false) { enforceCanonicalRuntimeMatrixReferences(); }',
    'enforceCanonicalRuntimeMatrixReferences(); enforceCanonicalRuntimeMatrixReferences();',
  ])('rejects inactive or duplicate registration: %s', (replacement) => {
    const source = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );
    const changed = source.replace('  enforceCanonicalRuntimeMatrixReferences();', `  ${replacement}`);
    expect(changed).not.toBe(source);
    expect(hasDirectMatrixRegistration(changed)).toBe(false);
  });

  it('keeps fetch-style authoring primitives discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('@fluojs/websockets/bun');
      expect(content).toContain('@fluojs/websockets/cloudflare-workers');
      expect(content).toMatch(/metadata authoring primitive|metadata helper|Metadata helper/);
    }

    for (const content of [englishSurface, koreanSurface, englishChooser, koreanChooser]) {
      expect(content).toContain('@fluojs/websockets/node');
      expect(content).toContain('@fluojs/websockets/cloudflare-workers');
      expect(content).toMatch(/shared .*metadata|공유 .*metadata/);
    }
  });
});

describe('Passport auth discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/passport/README.md');
  const koreanReadme = readGovernanceText('packages/passport/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');

  it('keeps public helper and readiness docs discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('@fluojs/passport');
      expect(content).toContain('PassportModule.forRoot');
      expect(content).toContain('AuthGuard');
      expect(content).toContain('createPassportPlatformStatusSnapshot');
    }

    for (const content of [englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/passport');
      expect(content).toContain('PassportModule');
      expect(content).toMatch(/authentication guards|인증 가드/);
      expect(content).toContain('platform status/diagnostic');
    }
  });
});

describe('Slack delivery discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/slack/README.md');
  const koreanReadme = readGovernanceText('packages/slack/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishGuide = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.md'), 'utf8');
  const koreanGuide = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.ko.md'), 'utf8');
  const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
  const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');

  it('keeps helper, abort, lifecycle, status, verification, and template guidance discoverable', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme, englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/slack');
      expect(content).toContain('SlackService');
      expect(content).toContain('verifyOnModuleInit');
      expect(content).toContain('SlackTemplateRenderer');
    }

    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme]) {
      expect(content).toContain('SlackModule.forRoot');
      expect(content).toContain('abort');
      expect(content).toContain('lifecycle');
      expect(content).toMatch(/status|Status/);
    }

    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme, englishGuide, koreanGuide]) {
      expect(content).toContain('SlackModule.forRoot');
      expect(content).toContain('verifyOnModuleInit');
      expect(content).toContain('SlackTemplateRenderer');
      expect(content).toContain('template');
      expect(content).toContain('payload');
    }
  });

  it('keeps singleton and global module migration boundaries discoverable', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme, englishSurface, koreanSurface]) {
      expect(content).toContain('SLACK_CHANNEL');
      expect(content).toContain('global: false');
      expect(content).toContain('singleton');
    }

    for (const content of [englishReadme, koreanReadme, englishGuide, koreanGuide, englishMigration, koreanMigration]) {
      expect(content).toContain('global?: boolean');
      expect(content).toContain('isGlobal');
      expect(content).toContain('multi-client registry');
    }
  });
});

describe('Discord delivery discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/discord/README.md');
  const koreanReadme = readGovernanceText('packages/discord/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const englishGuide = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.md'), 'utf8');
  const koreanGuide = readFileSync(join(repoRoot, 'docs/guides/chat-delivery.ko.md'), 'utf8');
  const englishMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.md'), 'utf8');
  const koreanMigration = readFileSync(join(repoRoot, 'docs/getting-started/migrate-from-nestjs.ko.md'), 'utf8');

  it('keeps service status, standalone usage, and hub paths discoverable', () => {
    for (const content of [englishReadme, koreanReadme]) {
      expect(content).toContain('DiscordService.createPlatformStatusSnapshot()');
      expect(content).toContain('createDiscordPlatformStatusSnapshot(...)');
      expect(content).toContain('transport');
      expect(content).toContain('notifications');
    }

    for (const content of [englishContext, koreanContext, englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/discord');
      expect(content).toContain('DiscordService.createPlatformStatusSnapshot()');
      expect(content).toContain('createDiscordPlatformStatusSnapshot(...)');
    }

    for (const content of [englishContext, koreanContext]) {
      expect(content).toContain('packages/discord/README');
      expect(content).toContain('docs/reference/package-surface');
      expect(content).toContain('guides/chat-delivery');
    }

    for (const content of [englishGuide, koreanGuide]) {
      expect(content).toContain('DiscordService');
      expect(content).toContain('DiscordService.createPlatformStatusSnapshot()');
      expect(content).toContain('notifications.discord.offline');
      expect(content).toContain('await this.discord.send');
    }
  });

  it('keeps async, global, and internal-provider migration boundaries discoverable', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme, englishSurface, koreanSurface]) {
      expect(content).toContain('DISCORD_CHANNEL');
      expect(content).toContain('global: false');
      expect(content).toContain('private');
    }

    for (const content of [englishReadme, koreanReadme, englishGuide, koreanGuide, englishMigration, koreanMigration]) {
      expect(content).toContain('global?: boolean');
      expect(content).toContain('isGlobal');
      expect(content).toContain('useClass');
      expect(content).toContain('useExisting');
      expect(content).toContain('createDiscordProviders(...)');
      expect(content).toContain('DISCORD_OPTIONS');
      expect(content).toContain('NormalizedDiscordModuleOptions');
    }
  });
});

describe('CLI inspect artifact discoverability', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');

  it('keeps inspect timing and default JSON output docs discoverable from the context hub', () => {
    for (const content of [englishContext, koreanContext]) {
      expect(content).toContain('docs/reference/toolchain-contract-matrix');
      expect(content).toContain('packages/cli/README');
      expect(content).toContain('--timing');
      expect(content).toContain('JSON');
      expect(content).toContain('@fluojs/studio');
    }
  });
});

describe('Studio public docs and migration expectations', () => {
  const englishContext = readFileSync(join(repoRoot, 'docs/CONTEXT.md'), 'utf8');
  const koreanContext = readFileSync(join(repoRoot, 'docs/CONTEXT.ko.md'), 'utf8');
  const englishReadme = readGovernanceText('packages/studio/README.md');
  const koreanReadme = readGovernanceText('packages/studio/README.ko.md');
  const englishSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.md'), 'utf8');
  const koreanSurface = readFileSync(join(repoRoot, 'docs/reference/package-surface.ko.md'), 'utf8');
  const staticLiveSentinel =
    '<!-- studio-static-live-contract: static=inspect-successful-bootstrap-no-compiled-di-graph; live=node-compiled-di-graph -->';
  const swappedStaticLiveSentinel =
    '<!-- studio-static-live-contract: static=node-compiled-di-graph; live=inspect-successful-bootstrap-no-compiled-di-graph -->';
  const staticLiveCompanionPairs = [
    ['docs/CONTEXT.md', 'docs/CONTEXT.ko.md'],
    ['packages/studio/README.md', 'packages/studio/README.ko.md'],
    ['docs/reference/toolchain-contract-matrix.md', 'docs/reference/toolchain-contract-matrix.ko.md'],
    ['docs/getting-started/migrate-from-nestjs.md', 'docs/getting-started/migrate-from-nestjs.ko.md'],
  ] as const;

  function mainHasDirectStudioStaticGraphContractRegistration(source: ReturnType<typeof createSourceFile>): boolean {
    for (const statement of source.statements) {
      if (!isFunctionDeclaration(statement) || statement.name?.text !== 'main' || statement.body === undefined) {
        continue;
      }

      return statement.body.statements.some(
        (bodyStatement) =>
          isExpressionStatement(bodyStatement) &&
          isCallExpression(bodyStatement.expression) &&
          isIdentifier(bodyStatement.expression.expression) &&
          bodyStatement.expression.expression.text === 'enforceStudioStaticGraphLimitsContract',
      );
    }

    return false;
  }

  it('keeps Studio sidecar, fallback, dependency, and exported type docs discoverable', () => {
    for (const content of [englishContext, koreanContext, englishReadme, koreanReadme, englishSurface, koreanSurface]) {
      expect(content).toContain('@fluojs/studio');
      expect(content).toContain('Node dev-runner');
      expect(content).toContain('Bun');
      expect(content).toContain('Deno');
      expect(content).toContain('Cloudflare Workers');
      expect(content).toContain('StudioLiveEvent');
      expect(content).toContain('StudioLiveSnapshot');
      expect(content).toContain('StudioRequestTrace');
    }

    for (const content of [englishReadme, koreanReadme]) {
      expect(content).toContain('pnpm add -D @fluojs/studio');
      expect(content).toContain('pnpm add @fluojs/studio');
      expect(content).toContain('Root type export');
    }

    for (const content of [englishSurface, koreanSurface]) {
      expect(content).toContain('parseStudioPayload(...)');
      expect(content).toContain('applyFilters(...)');
      expect(content).toContain('renderMermaid(snapshot)');
    }
  });

  it('enforces host-owned runtime bridge discoverability from the central governance path', async () => {
    // Given: the central platform-governance entrypoint and a missing Studio bridge path.
    const { enforceStudioRuntimeBridgeDiscoverability } = await loadGovernanceInternals();
    const source = createSourceFile(
      'verify-platform-consistency-governance.mjs',
      readFileSync(join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'), 'utf8'),
      ScriptTarget.Latest,
      true,
      ScriptKind.JS,
    );
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'docs/CONTEXT.ko.md' ? content.replace('@fluojs/runtime/devtools', '') : content;
    };
    let mainCallsStudioBridgeGuard = false;

    // When: the central path is inspected and the discoverability guard reads the affected hub.
    for (const statement of source.statements) {
      if (!isFunctionDeclaration(statement) || statement.name?.text !== 'main' || statement.body === undefined) {
        continue;
      }
      forEachChild(statement.body, function visit(node): void {
        if (
          isCallExpression(node) &&
          isIdentifier(node.expression) &&
          node.expression.text === 'enforceStudioRuntimeBridgeDiscoverability'
        ) {
          mainCallsStudioBridgeGuard = true;
        }
        forEachChild(node, visit);
      });
    }

    // Then: main invokes the guard and missing bridge guidance names the affected document.
    expect(mainCallsStudioBridgeGuard).toBe(true);
    expect(() => enforceStudioRuntimeBridgeDiscoverability(readText)).toThrow(
      /docs\/CONTEXT\.ko\.md must document the host-owned @fluojs\/runtime\/devtools bridge/u,
    );
  });

  it('keeps static graph limits synchronized across Studio entrypoints', async () => {
    const { enforceStudioStaticGraphLimitsContract } = await loadGovernanceInternals();

    expect(() => enforceStudioStaticGraphLimitsContract()).not.toThrow();
  });

  it('requires diagnostics runtime declarations and rejects Studio imports', () => {
    // Given: the real governed source reader.
    const readText = (relativePath: string) => readGovernanceText(relativePath);

    // When / Then: the portable declaration seam is accepted.
    expect(() => enforceStudioPublicContractOwnership(readText)).not.toThrow();
    expect(() =>
      enforceStudioPublicContractOwnership((relativePath) => {
        const content = readText(relativePath);
        return relativePath === 'packages/studio/package.json'
          ? content.replace(
              '"./viewer": "./dist/index.html"',
              '"./contracts": "./dist/contracts.js",\n    "./viewer": "./dist/index.html"',
            )
          : content;
      }),
    ).toThrow(/contracts subpath/u);

    // When / Then: a Studio root import is rejected from Runtime declarations.
    expect(() =>
      enforceStudioPublicContractOwnership((relativePath) => {
        const content = readText(relativePath);
        return relativePath === 'packages/runtime/src/devtools/contracts.ts'
          ? content.replace("from '@fluojs/diagnostics';", "from '@fluojs/studio';")
          : content;
      }),
    ).toThrow(/@fluojs\/studio/u);

    // When / Then: removing the diagnostics ownership seam is rejected.
    expect(() =>
      enforceStudioPublicContractOwnership((relativePath) => {
        const content = readText(relativePath);
        return relativePath === 'packages/runtime/src/devtools/contracts.ts'
          ? content.replace("from '@fluojs/diagnostics';", "from '@fluojs/core';")
          : content;
      }),
    ).toThrow(/@fluojs\/diagnostics/u);
  });

  it.each(staticLiveCompanionPairs)(
    'rejects missing English and swapped Korean static/live contract sentinels in %s and %s',
    (englishPath, koreanPath) => {
      expect(() =>
        enforceStudioStaticGraphLimitsContract((relativePath) => {
          const content = readGovernanceText(relativePath);
          return relativePath === englishPath ? content.replace(staticLiveSentinel, '') : content;
        }),
      ).toThrowError(englishPath);

      expect(() =>
        enforceStudioStaticGraphLimitsContract((relativePath) => {
          const content = readGovernanceText(relativePath);
          return relativePath === koreanPath ? content.replace(staticLiveSentinel, swappedStaticLiveSentinel) : content;
        }),
      ).toThrowError(koreanPath);
    },
  );

  it('keeps the Studio static graph contract registered from main', () => {
    // Given
    const source = createSourceFile(
      'verify-platform-consistency-governance.mjs',
      readFileSync(join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'), 'utf8'),
      ScriptTarget.Latest,
      true,
      ScriptKind.JS,
    );
    // When
    const mainCallsStudioGuard = mainHasDirectStudioStaticGraphContractRegistration(source);

    // Then
    expect(mainCallsStudioGuard).toBe(true);
  });

  it.each([
    ['a comment', '// enforceStudioStaticGraphLimitsContract();'],
    [
      'an uncalled nested closure',
      'const registerStudioContract = () => {\n    enforceStudioStaticGraphLimitsContract();\n  };',
    ],
    ['an unreachable branch', 'if (false) {\n    enforceStudioStaticGraphLimitsContract();\n  }'],
    [
      'an uncalled nested function',
      'function registerStudioContract() {\n    enforceStudioStaticGraphLimitsContract();\n  }',
    ],
  ])('rejects %s as Studio static graph contract registration', (_description, replacement) => {
    // Given
    const source = createSourceFile(
      'verify-platform-consistency-governance.mjs',
      readFileSync(join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'), 'utf8').replace(
        '  enforceStudioStaticGraphLimitsContract();',
        `  ${replacement}`,
      ),
      ScriptTarget.Latest,
      true,
      ScriptKind.JS,
    );
    // When
    const mainCallsStudioGuard = mainHasDirectStudioStaticGraphContractRegistration(source);

    // Then
    expect(mainCallsStudioGuard).toBe(false);
  });
});

describe('Notifications configured-disabled status contract', () => {
  const documentationPaths = [
    'packages/notifications/README.md',
    'packages/notifications/README.ko.md',
    'docs/reference/package-surface.md',
    'docs/reference/package-surface.ko.md',
    'docs/CONTEXT.md',
    'docs/CONTEXT.ko.md',
  ] as const;

  it('keeps configuration, enablement, and configured-disabled health semantics machine-readable', async () => {
    const { enforceNotificationsStatusDocumentationContract } = await loadGovernanceInternals();

    expect(() => enforceNotificationsStatusDocumentationContract()).not.toThrow();
  });

  it('rejects configured-but-disabled health semantic drift in every governed documentation surface', async () => {
    const { enforceNotificationsStatusDocumentationContract } = await loadGovernanceInternals();

    for (const targetPath of documentationPaths) {
      const readText = (relativePath: string): string => {
        const content = readGovernanceText(relativePath);
        return relativePath === targetPath
          ? content.replace(
              'configured-but-disabled-no-channels=degraded',
              'configured-but-disabled-no-channels=unhealthy',
            )
          : content;
      };

      expect(() => enforceNotificationsStatusDocumentationContract(readText)).toThrow(targetPath);
    }
  });

  it('runs the documentation contract from the central governance path', () => {
    const governanceSource = readFileSync(
      join(repoRoot, 'tooling/governance/verify-platform-consistency-governance.mjs'),
      'utf8',
    );

    expect(governanceSource).toContain('enforceNotificationsStatusDocumentationContract();');
  });
});

describe('Auth & JWT contract gate triggers', () => {
  it.each(['docs/architecture/auth-and-jwt.md', 'docs/architecture/auth-and-jwt.ko.md'])(
    'requires context companions when %s changes',
    async (changedPath) => {
      const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

      expect(() => enforceContractCompanionUpdates([changedPath])).toThrow(
        'contract-governing doc updates must include docs/CONTEXT.md and docs/CONTEXT.ko.md discoverability updates.',
      );
    },
  );
});

describe('Queue producer documentation companion gate', () => {
  it('requires Queue public-surface coverage when Queue README contracts change', async () => {
    const { enforceContractCompanionUpdates } = await loadGovernanceInternals();

    expect(() =>
      enforceContractCompanionUpdates([
        'packages/queue/README.md',
        'packages/queue/README.ko.md',
        'docs/CONTEXT.md',
        'docs/CONTEXT.ko.md',
        'tooling/governance/verify-platform-consistency-governance.test.ts',
      ]),
    ).toThrow('Queue producer documentation updates must include packages/queue/src/public-surface.test.ts.');
  });
});

describe('mandatory first-party dependency Node engine alignment', () => {
  it('rejects a public package that advertises Node versions its required dependency excludes', () => {
    // Given: Prisma's Node 24 contract and a required Node platform fixture with a higher floor.
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath === 'packages/platform-nodejs/package.json') {
        return JSON.stringify({ ...JSON.parse(content), engines: { node: '>=26.0.0 <27' } });
      }

      if (relativePath === 'packages/prisma/package.json') {
        const manifest = JSON.parse(content);

        return JSON.stringify({
          ...manifest,
          engines: { node: nodeListenerEngineRange },
          dependencies: {
            ...manifest.dependencies,
            '@fluojs/platform-nodejs': 'workspace:^',
          },
        });
      }

      return content;
    };

    // When: release governance evaluates the mandatory first-party graph.
    // Then: it rejects the false Node 24 compatibility claim before release.
    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, new Set(['@fluojs/prisma']))).toThrow(
      /@fluojs\/prisma engines\.node \^24\.11\.0 \|\| \^26\.0\.0 permits Node 24\.11\.0.*@fluojs\/platform-nodejs/u,
    );
  });

  it('accepts the current mandatory first-party dependency Node engine graph', () => {
    // Given: the checked-in public package manifests.
    // When: release governance evaluates their mandatory first-party dependency graph.
    // Then: every advertised Node version is executable through the required first-party packages.
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        (relativePath) => readGovernanceText(relativePath),
        new Set(['@fluojs/prisma']),
      ),
    ).not.toThrow();
  });

  it('accepts the checked-in runtime reverse-dependent Node engine closure', () => {
    // Given: runtime has public reverse dependents with mandatory runtime dependencies.
    // When: a runtime change selects its full public reverse-dependent closure.
    // Then: every selected package advertises only executable Node versions.
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        (relativePath) => readGovernanceText(relativePath),
        new Set(['@fluojs/runtime']),
      ),
    ).not.toThrow();
  });

  it('accepts the CLI Node contract when runtime remains an optional peer', () => {
    // Given: CLI resolves runtime only for inspect and does not require it for other commands.
    // When: a runtime change selects its public reverse-dependent closure.
    // Then: CLI's independently declared Node contract remains valid.
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        (relativePath) => readGovernanceText(relativePath),
        new Set(['@fluojs/runtime']),
      ),
    ).not.toThrow();
  });

  it('rejects a transitive runtime reverse dependent that over-advertises Node support', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath !== 'packages/queue/package.json') {
        return content;
      }

      const manifest = JSON.parse(content);
      return JSON.stringify({
        ...manifest,
        engines: { ...manifest.engines, node: '>=20.0.0' },
      });
    };

    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, new Set(['@fluojs/runtime']))).toThrow(
      /@fluojs\/queue engines\.node >=20\.0\.0 permits Node 20\.0\.0/u,
    );
  });

  it('accepts a selected public package without an advertised Node engine floor', () => {
    // Given: the documented runtime-neutral i18n package with no engines.node declaration.
    // When: release governance evaluates its mandatory first-party dependency graph.
    // Then: its mandatory dependencies still support the runtime window.
    expect(() =>
      enforceMandatoryFirstPartyDependencyEngineAlignment(
        (relativePath) => readGovernanceText(relativePath),
        new Set(['@fluojs/i18n']),
      ),
    ).not.toThrow();
  });

  it('checks mandatory dependency floors even without a package-wide engine', () => {
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);
      return relativePath === 'packages/di/package.json'
        ? JSON.stringify({ ...JSON.parse(content), engines: { node: '>=26.0.0 <27' } })
        : content;
    };

    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, new Set(['@fluojs/testing']))).toThrow(
      /@fluojs\/testing Node support \^24\.11\.0 \|\| \^26\.0\.0 permits Node 24\.11\.0.*@fluojs\/di/u,
    );
  });

  it('rejects an unchanged public dependent after its mandatory dependency narrows Node support', () => {
    // Given: core narrows its advertised Node floor while only core's manifest is selected.
    const readText = (relativePath: string): string => {
      const content = readGovernanceText(relativePath);

      if (relativePath !== 'packages/core/package.json') {
        return content;
      }

      const manifest = JSON.parse(content);
      return JSON.stringify({
        ...manifest,
        engines: { ...manifest.engines, node: '>=26.0.0 <27' },
      });
    };

    // When: release governance evaluates the changed package's public reverse dependencies.
    // Then: an unchanged public dependent's Node 24 advertisement is rejected.
    expect(() => enforceMandatoryFirstPartyDependencyEngineAlignment(readText, new Set(['@fluojs/core']))).toThrow(
      /@fluojs\/auth-http engines\.node .*permits Node 24\.11\.0.*@fluojs\/core/u,
    );
  });
});
