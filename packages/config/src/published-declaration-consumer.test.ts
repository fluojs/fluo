import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const packageRootPath = fileURLToPath(new URL('..', import.meta.url));
const repoRootPath = fileURLToPath(new URL('../../..', import.meta.url));
const buildClosureScriptPath = fileURLToPath(
  new URL('../../../tooling/scripts/run-workspace-build-closure.mjs', import.meta.url),
);
const declarationRootPath = resolve(packageRootPath, 'dist/index.d.ts');
const declarationTypesPath = resolve(packageRootPath, 'dist/types.d.ts');
const requiredArtifactPaths = [declarationRootPath, declarationTypesPath] as const;

/**
 * Typechecks the published root declaration the way a strict consumer without Node
 * ambient types does: `types: []` removes every automatically included `@types/*`
 * package, so any leaked `NodeJS.*` reference fails to resolve.
 */
function collectCleanConsumerDiagnostics(example = ''): readonly ts.Diagnostic[] {
  const consumerEntryPath = resolve(packageRootPath, 'dist/__fluo-clean-consumer__.ts');
  const consumerEntrySource = [
    "import { ConfigModule, ConfigReloadManager, ConfigService, type ConfigModuleOptions } from './index.js';",
    '',
    'export const processEnv: ConfigModuleOptions[\'processEnv\'] = { PORT: \'3000\', UNSET: undefined };',
    'export const snapshot = ConfigModule.load({ processEnv });',
    'export const reloader = ConfigReloadManager.create({ envFilePaths: [], processEnv });',
    'declare const service: ConfigService<{ db?: { port: number } }>;',
    'const port = service.get("db.port");',
    'const requiredPort = service.getOrThrow("db.port");',
    'type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;',
    'type Assert<T extends true> = T;',
    'export type OptionalPort = Assert<Equal<typeof port, number | undefined>>;',
    'export type RequiredPort = Assert<Equal<typeof requiredPort, number>>;',
    'declare const direct: ConfigService<{ db?: { port: number }; "db.port": string }>;',
    'const directPort = direct.getOrThrow("db.port");',
    'export type DirectPort = Assert<Equal<typeof directPort, string>>;',
    example,
  ].join('\n');
  const compilerOptions: ts.CompilerOptions = {
    declaration: false,
    esModuleInterop: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: false,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    // A clean consumer has no ambient Node types available.
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions, true);
  const originalGetSourceFile = host.getSourceFile.bind(host);

  host.fileExists = ((fileName: string) =>
    resolve(fileName) === consumerEntryPath || ts.sys.fileExists(fileName)) as typeof host.fileExists;
  host.readFile = ((fileName: string) =>
    resolve(fileName) === consumerEntryPath ? consumerEntrySource : ts.sys.readFile(fileName)) as typeof host.readFile;
  host.getSourceFile = ((fileName: string, languageVersionOrOptions, ...rest) =>
    resolve(fileName) === consumerEntryPath
      ? ts.createSourceFile(fileName, consumerEntrySource, languageVersionOrOptions, true, ts.ScriptKind.TS)
      : originalGetSourceFile(fileName, languageVersionOrOptions, ...rest)) as typeof host.getSourceFile;

  const program = ts.createProgram([consumerEntryPath], compilerOptions, host);

  return ts.getPreEmitDiagnostics(program);
}

function collectRemovedConsumerDiagnostics(): readonly ts.Diagnostic[] {
  const consumerEntryPath = resolve(packageRootPath, 'dist/__fluo-removed-consumer__.ts');
  const consumerEntrySource = [
    "import { ConfigModule, ConfigReloadManager, type ConfigModuleOptions, ConfigReloadModule, createConfigReloader, loadConfig } from './index.js';",
    '',
    'void ConfigReloadModule;',
    'void createConfigReloader;',
    'void loadConfig;',
    "export const legacyModuleOptions: ConfigModuleOptions = { envFile: '.env' };",
    "ConfigModule.load({ envFilePath: '.env' });",
    "ConfigReloadManager.create({ envFile: '.env' });",
    "ConfigModule.forRoot({ envFilePath: '.env' });",
    '',
  ].join('\n');
  const compilerOptions: ts.CompilerOptions = {
    declaration: false,
    esModuleInterop: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: false,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions, true);
  const originalGetSourceFile = host.getSourceFile.bind(host);

  host.fileExists = ((fileName: string) =>
    resolve(fileName) === consumerEntryPath || ts.sys.fileExists(fileName)) as typeof host.fileExists;
  host.readFile = ((fileName: string) =>
    resolve(fileName) === consumerEntryPath ? consumerEntrySource : ts.sys.readFile(fileName)) as typeof host.readFile;
  host.getSourceFile = ((fileName: string, languageVersionOrOptions, ...rest) =>
    resolve(fileName) === consumerEntryPath
      ? ts.createSourceFile(fileName, consumerEntrySource, languageVersionOrOptions, true, ts.ScriptKind.TS)
      : originalGetSourceFile(fileName, languageVersionOrOptions, ...rest)) as typeof host.getSourceFile;

  return ts.getPreEmitDiagnostics(ts.createProgram([consumerEntryPath], compilerOptions, host));
}

function formatDiagnostics(diagnostics: readonly ts.Diagnostic[]): string {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (filePath) => filePath,
    getCurrentDirectory: () => repoRootPath,
    getNewLine: () => '\n',
  });
}

describe('@fluojs/config published declaration consumer surface', () => {
  beforeAll(async () => {
    if (requiredArtifactPaths.every((artifactPath) => existsSync(artifactPath))) {
      return;
    }

    await execFileAsync(process.execPath, [buildClosureScriptPath, '@fluojs/config'], {
      cwd: repoRootPath,
      env: process.env,
    });
  }, 300_000);

  it('does not declare @types/node as a dependency or peer dependency', () => {
    // Given: the manifest publishes root declarations without any Node types contract.
    const manifest = JSON.parse(readFileSync(resolve(packageRootPath, 'package.json'), 'utf8')) as {
      readonly dependencies?: Record<string, string>;
      readonly peerDependencies?: Record<string, string>;
    };

    // Then: consumers never inherit ambient Node types from this package.
    expect(manifest.dependencies ?? {}).not.toHaveProperty('@types/node');
    expect(manifest.peerDependencies ?? {}).not.toHaveProperty('@types/node');
  });

  it('typechecks the published root declaration without ambient Node types', () => {
    // Given: a strict consumer program compiled with `types: []`.
    // When: the published root declaration is resolved through the package entry.
    const diagnostics = collectCleanConsumerDiagnostics();

    // Then: no declaration member depends on an unresolvable ambient Node namespace.
    expect(formatDiagnostics(diagnostics)).toBe('');
  }, 60_000);

  it.each([
    ['README.md', 'Upgrading: Keeping Env Files Disabled'],
    ['README.ko.md', '업그레이드: Env 파일 로드 해제 유지'],
  ])('typechecks the %s env-file opt-out migration example against published declarations', (filename, heading) => {
    const markdown = readFileSync(resolve(packageRootPath, filename), 'utf8');
    const section = markdown.split(`### ${heading}\n`)[1]?.split('\n### ')[0];
    const example = section?.match(/```(?:typescript|ts)\n([\s\S]+?)\n```/)?.[1];
    expect(example).toBeDefined();
    expect(formatDiagnostics(collectCleanConsumerDiagnostics(example))).toBe('');
  }, 60_000);

  it('rejects async validation synchronously on every load path without unhandled rejections', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'fluo-config-async-schema-'));
    try {
      const { stderr } = await execFileAsync(process.execPath, [
        '--unhandled-rejections=strict', '--input-type=module', '-e', `
          import assert from 'node:assert/strict';
          import fs from 'node:fs';
          import { join } from 'node:path';
          import { getModuleMetadata } from '@fluojs/core/internal';
          import { ConfigModule, ConfigReloadManager, ConfigService } from './dist/index.js';

          const getBuiltinModule = process.getBuiltinModule.bind(process);
          let emitFileChange;
          process.getBuiltinModule = (id) => id === 'node:fs' ? {
            ...fs,
            watch(_directory, _options, callback) {
              emitFileChange = () => callback('change', '.env');
              return { close() { emitFileChange = undefined; } };
            },
          } : getBuiltinModule(id);

          const envPath = join(process.argv[1], '.env');
          const isInvalid = (error) => error.code === 'INVALID_CONFIG'
            && /validate synchronously/.test(error.cause.message);
          for (const asyncValidate of [
            () => Promise.resolve({ value: { PORT: 'async-result' } }),
            () => Promise.reject(new Error('unowned schema rejection')),
          ]) {
            let validate = (value) => ({ value });
            const options = {
              envFilePaths: [envPath],
              watch: true,
              schema: { '~standard': { version: 1, vendor: 'test', validate: (value) => validate(value) } },
            };
            fs.writeFileSync(envPath, 'PORT=4000');
            const reloader = ConfigReloadManager.create(options);
            try {
              validate = asyncValidate;
              assert.throws(() => ConfigModule.load(options), isInvalid);
              const module = ConfigModule.forRoot(options);
              const provider = getModuleMetadata(module).providers.find(({ provide }) => provide === ConfigService);
              assert.throws(() => provider.useFactory(), isInvalid);
              fs.writeFileSync(envPath, 'PORT=4100');
              assert.throws(() => reloader.reload(), isInvalid);
              assert.equal(reloader.current().PORT, '4000');

              await new Promise((resolve, reject) => {
                reloader.subscribeError((error, reason) => {
                  try {
                    assert.equal(reason, 'watch');
                    assert.ok(isInvalid(error));
                    resolve();
                  } catch (failure) {
                    reject(failure);
                  }
                });
                emitFileChange();
              });
              assert.equal(reloader.current().PORT, '4000');
            } finally {
              reloader.close();
            }
          }
        `, directory,
      ], { cwd: packageRootPath, timeout: 10_000 });
      expect(stderr).toBe('');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 15_000);

  it('rejects all removed declarations while retaining static consumer APIs', () => {
    // Given: a built-package consumer importing each removed root name.
    const diagnostics = collectRemovedConsumerDiagnostics();
    const formattedDiagnostics = formatDiagnostics(diagnostics);

    // Then: each removed surface fails at the published root declaration boundary.
    expect(diagnostics.some((diagnostic) => diagnostic.code === 2305)).toBe(true);
    expect(formattedDiagnostics).toContain('ConfigReloadModule');
    expect(formattedDiagnostics).toContain('createConfigReloader');
    expect(formattedDiagnostics).toContain('loadConfig');
    for (const property of ['envFile', 'envFilePath']) {
      expect(diagnostics.some((diagnostic) =>
        (diagnostic.code === 2353 || diagnostic.code === 2561)
        && ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').includes(`'${property}'`),
      ), formattedDiagnostics).toBe(true);
    }
  });

  it('keeps the published process-env option structurally self-contained', () => {
    // Given: the emitted root declaration graph, ignoring documentation prose.
    const declarationSourceFile = ts.createSourceFile(
      declarationTypesPath,
      readFileSync(declarationTypesPath, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const declarationCode = ts
      .createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true })
      .printFile(declarationSourceFile);

    // Then: the option is expressed with package-owned structural types only.
    expect(declarationCode).not.toMatch(/\bNodeJS\b/);
    expect(declarationCode).toContain('processEnv?: ConfigProcessEnv;');
    expect(declarationCode).toContain('type ConfigProcessEnv = Record<string, string | undefined>;');
  });
});
