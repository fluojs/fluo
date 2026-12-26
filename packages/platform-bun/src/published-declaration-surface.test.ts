import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath, root: repoRootPath } = builtPackage(import.meta.url, '@fluojs/platform-bun');
const buildTsconfigPath = resolve(packageRootPath, 'tsconfig.build.json');

function normalizeAst(sourceText: string, filePath: string): string {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  return ts
    .createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true })
    .printFile(sourceFile);
}

function emitSourceDeclarations(): string {
  const config = ts.readConfigFile(buildTsconfigPath, ts.sys.readFile);

  if (config.error) {
    throw new TypeError(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  }

  const parsedConfig = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    packageRootPath,
    { declarationMap: false },
    buildTsconfigPath,
  );
  const program = ts.createProgram(parsedConfig.fileNames, parsedConfig.options);
  const adapterDeclarationPath = resolve(packageRootPath, 'dist/adapter.d.ts');
  let adapterDeclaration: string | undefined;
  const emitResult = program.emit(
    undefined,
    (filePath, contents) => {
      if (resolve(filePath) === adapterDeclarationPath) {
        adapterDeclaration = contents;
      }
    },
    undefined,
    true,
  );
  const diagnostics = [...ts.getPreEmitDiagnostics(program), ...emitResult.diagnostics];

  if (diagnostics.length > 0) {
    throw new TypeError(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (filePath) => filePath,
      getCurrentDirectory: () => repoRootPath,
      getNewLine: () => '\n',
    }));
  }

  if (adapterDeclaration === undefined) {
    throw new TypeError('TypeScript did not emit the Bun adapter declaration.');
  }

  return adapterDeclaration;
}

function readExportAllTargets(filePath: string): readonly string[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );

  return sourceFile.statements
    .filter(ts.isExportDeclaration)
    .filter((statement) => statement.exportClause === undefined)
    .flatMap((statement) =>
      statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? [statement.moduleSpecifier.text]
        : [],
    )
    .sort();
}

describe('@fluojs/platform-bun published declarations', () => {
  it('keeps declaration members and signatures structurally aligned with source', () => {
    // Given: the package manifest publishes its root declarations from dist/index.d.ts.
    const manifest: unknown = JSON.parse(readFileSync(resolve(packageRootPath, 'package.json'), 'utf8'));

    expect(manifest).toMatchObject({
      exports: {
        '.': {
          types: './dist/index.d.ts',
        },
      },
    });

    const sourceRootPath = resolve(packageRootPath, 'src/index.ts');
    const sourceAdapterPath = resolve(packageRootPath, 'src/adapter.ts');
    const declarationRootPath = resolve(packageRootPath, 'dist/index.d.ts');
    const declarationAdapterPath = resolve(packageRootPath, 'dist/adapter.d.ts');

    // When: declarations are emitted in memory from source and the published declaration is parsed.
    const emittedSourceDeclaration = emitSourceDeclarations();

    // Then: every declaration member/signature and the manifest-root export graph match source.
    expect(normalizeAst(
      readFileSync(declarationAdapterPath, 'utf8'),
      declarationAdapterPath,
    )).toEqual(normalizeAst(emittedSourceDeclaration, sourceAdapterPath));
    expect(readExportAllTargets(declarationRootPath)).toEqual(readExportAllTargets(sourceRootPath));
  }, 30_000);
});
