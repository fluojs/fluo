import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
const builtEntryPointPath = resolve(packageRootPath, 'dist/index.js');
const declarationEntryPointPath = resolve(packageRootPath, 'dist/index.d.ts');
const packageManifestPath = resolve(packageRootPath, 'package.json');
const lockfilePath = resolve(repoRootPath, 'pnpm-lock.yaml');
const removedPublicSurfaces = [
  'DrizzleTransactionInterceptor',
  'createDrizzleDatabaseFacade',
  'createDrizzleProviders',
  'createDrizzleProvidersAsync',
  'DRIZZLE_NORMALIZED_OPTIONS',
  'normalizeDrizzleModuleOptions',
] as const;

function parsePnpmImporterDependencySection(
  lockfile: string,
  importerPath: string,
  section: 'dependencies' | 'devDependencies',
): ReadonlySet<string> {
  const lines = lockfile.split('\n');
  const importerIndex = lines.indexOf(`  ${importerPath}:`);

  if (importerIndex === -1) {
    throw new Error(`Missing ${importerPath} importer in pnpm-lock.yaml.`);
  }

  const dependencies = new Set<string>();
  let inDependencies = false;

  for (const line of lines.slice(importerIndex + 1)) {
    if (/^[ ]{2}\S/.test(line)) break;

    if (line === `    ${section}:`) {
      inDependencies = true;
      continue;
    }

    if (/^[ ]{4}\S/.test(line)) {
      inDependencies = false;
      continue;
    }

    if (!inDependencies) continue;

    const match = /^[ ]{6}(?:(?<quoted>'[^']+')|(?<plain>[^:]+)):$/.exec(line);
    const dependencyName = match?.groups?.quoted ?? match?.groups?.plain;

    if (dependencyName) {
      dependencies.add(dependencyName.replace(/^'|'$/g, ''));
    }
  }

  return dependencies;
}

type DeclarationProgramFactory = (
  rootNames: readonly string[],
  options: ts.CompilerOptions,
  host?: ts.CompilerHost,
  oldProgram?: ts.Program,
  configFileParsingDiagnostics?: readonly ts.Diagnostic[],
) => ts.Program;

function createDeclarationConsumerProgram(
  sources: Readonly<Record<string, string>>,
  options: { readonly skipLibCheck?: boolean; readonly createProgram?: DeclarationProgramFactory } = {},
): ts.Program {
  const entries = new Map(Object.entries(sources).map(([name, source]) => [resolve(packageRootPath, 'dist', name), source]));
  const compilerOptions: ts.CompilerOptions = {
    declaration: false,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: options.skipLibCheck ?? false,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  };
  const host = ts.createCompilerHost(compilerOptions, true);
  const originalGetSourceFile = host.getSourceFile.bind(host);

  host.fileExists = (fileName) => entries.has(resolve(fileName)) || ts.sys.fileExists(fileName);
  host.readFile = (fileName) => entries.get(resolve(fileName)) ?? ts.sys.readFile(fileName);
  host.getSourceFile = (fileName, languageVersionOrOptions, ...rest) => {
    const source = entries.get(resolve(fileName));
    return source === undefined
      ? originalGetSourceFile(fileName, languageVersionOrOptions, ...rest)
      : ts.createSourceFile(fileName, source, languageVersionOrOptions, true, ts.ScriptKind.TS);
  };

  return (options.createProgram ?? ts.createProgram)([...entries.keys()], compilerOptions, host);
}

function collectRemovedDeclarationImportDiagnostics(createProgram?: DeclarationProgramFactory): readonly ts.Diagnostic[] {
  const program = createDeclarationConsumerProgram({
    '__fluo-removed-public-consumer__.ts': removedPublicSurfaces
      .map((surface) => `import { ${surface} } from './index.js';`)
      .join('\n'),
  }, { createProgram });

  return ts.getPreEmitDiagnostics(program);
}

const libsqlConsumer = `
import type { DrizzleDatabaseFacade } from '@fluojs/drizzle';
import type { drizzle } from 'drizzle-orm/libsql';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

type Root = ReturnType<typeof drizzle>;
type NativeTransaction = Parameters<Parameters<Root['transaction']>[0]>[0];
type NativeOptions = Parameters<Root['transaction']>[1];
declare const facade: DrizzleDatabaseFacade<Root, NativeTransaction, NativeOptions>;
const entries = sqliteTable('entries', {
  id: integer().primaryKey(),
  name: text(),
});
`;

const delegatesConsumer = `
import type { DrizzleDatabaseFacade } from '@fluojs/drizzle';

interface Transaction {
  lookup(mode: 'shared' | 'tx-only'): number;
  rollback(): never;
}
interface Root {
  lookup(mode: 'shared' | 'root-only'): string;
  transaction<T>(callback: (tx: Transaction) => Promise<T>): Promise<T>;
}
declare const facade: DrizzleDatabaseFacade<Root, Transaction>;
`;

describe('@fluojs/drizzle published artifact surface', () => {
  beforeAll(async () => {
    await execFileAsync(process.execPath, [buildClosureScriptPath, '@fluojs/drizzle'], {
      cwd: repoRootPath,
      env: process.env,
    });
  }, 300_000);

  it('does not emit removed or internal public surfaces from a cold build', () => {
    const builtJavaScript = readFileSync(builtEntryPointPath, 'utf8');
    const declarationEntryPoint = readFileSync(declarationEntryPointPath, 'utf8');

    for (const surface of removedPublicSurfaces) {
      expect(builtJavaScript).not.toContain(surface);
      expect(declarationEntryPoint).not.toContain(surface);
    }
  });

  it('rejects declaration imports of removed and internal public surfaces', () => {
    const diagnostics = collectRemovedDeclarationImportDiagnostics();

    for (const surface of removedPublicSurfaces) {
      expect(
        diagnostics.some(
          (diagnostic) =>
            (diagnostic.code === 2305 || diagnostic.code === 2724) &&
            ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').includes(`'${surface}'`),
        ),
      ).toBe(true);
    }
  });

  it('creates one TypeScript program for the complete removed-surface declaration check', () => {
    // Given
    let programs = 0;
    const createProgram: DeclarationProgramFactory = (...args) => {
      programs += 1;
      return ts.createProgram(...args);
    };

    // When
    const diagnostics = collectRemovedDeclarationImportDiagnostics(createProgram);

    // Then
    expect(programs).toBe(1);
    expect(diagnostics).not.toHaveLength(0);
  });

  it('publishes a facade that rejects libSQL batch but preserves select, raw batch, and wrapper types', () => {
    const program = createDeclarationConsumerProgram({
      'facade-invalid.ts': `${libsqlConsumer}
facade.batch([facade.select().from(entries)]);
`,
      'delegates-invalid.ts': `${delegatesConsumer}
facade.lookup('root-only');
facade.rollback();
`,
      'facade-valid.ts': `${libsqlConsumer}
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function exact<T extends true>(): void;
declare const root: Root;

const rows = facade.select({ label: entries.name }).from(entries);
exact<Equal<Awaited<typeof rows>, { label: string | null }[]>>();
const batch = root.batch([root.select().from(entries)]);
exact<Equal<Awaited<typeof batch>[0], { id: number; name: string | null }[]>>();

const transaction = facade.transaction(async () => 42, { behavior: 'immediate' }, { requireAfterCommit: true });
const request = facade.requestTransaction(async () => 'ok', undefined, { behavior: 'deferred' });
exact<Equal<Parameters<typeof facade.transaction>[1], NativeOptions>>();
exact<Equal<Parameters<typeof facade.requestTransaction>[2], NativeOptions>>();
exact<Equal<ReturnType<typeof facade.current>, Root | NativeTransaction>>();
exact<Equal<typeof transaction, Promise<number>>>();
exact<Equal<typeof request, Promise<string>>>();
`,
      'delegates-valid.ts': `${delegatesConsumer}
const result: number | string = facade.lookup('shared');
declare const fake: DrizzleDatabaseFacade<{ ping(): 'ready' }>;
const status: 'ready' = fake.ping();
`,
    // Match the workspace consumer policy: Drizzle ORM also loads declarations for optional dialects.
    }, { skipLibCheck: true });

    const diagnostics = ts.getPreEmitDiagnostics(program);
    expect(diagnostics.map(({ code, file, start, length, messageText }) => ({
      code,
      file: file && resolve(file.fileName),
      token: file && start !== undefined && length !== undefined ? file.text.slice(start, start + length) : undefined,
      message: ts.flattenDiagnosticMessageText(messageText, '\n'),
    }))).toEqual([
      {
        code: 2345,
        file: resolve(packageRootPath, 'dist/delegates-invalid.ts'),
        token: "'root-only'",
        message: expect.stringContaining('not assignable'),
      },
      {
        code: 2339,
        file: resolve(packageRootPath, 'dist/delegates-invalid.ts'),
        token: 'rollback',
        message: expect.stringContaining("Property 'rollback' does not exist"),
      },
      {
        code: 2339,
        file: resolve(packageRootPath, 'dist/facade-invalid.ts'),
        token: 'batch',
        message: expect.stringContaining("Property 'batch' does not exist"),
      },
    ]);
  });

  it('declares @fluojs/http only as a test-only Drizzle dependency', () => {
    const packageManifest = JSON.parse(readFileSync(packageManifestPath, 'utf8')) as {
      dependencies?: Readonly<Record<string, string>>;
      devDependencies?: Readonly<Record<string, string>>;
    };
    const importerDependencies = parsePnpmImporterDependencySection(
      readFileSync(lockfilePath, 'utf8'),
      'packages/drizzle',
      'dependencies',
    );
    const importerDevDependencies = parsePnpmImporterDependencySection(
      readFileSync(lockfilePath, 'utf8'),
      'packages/drizzle',
      'devDependencies',
    );

    expect(packageManifest.dependencies).not.toHaveProperty('@fluojs/http');
    expect(importerDependencies).not.toContain('@fluojs/http');
    expect(packageManifest.devDependencies).toHaveProperty('@fluojs/http', 'workspace:^');
    expect(importerDevDependencies).toContain('@fluojs/http');
  });
});
