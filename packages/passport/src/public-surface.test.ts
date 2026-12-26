import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath } = builtPackage(import.meta.url, '@fluojs/passport');

function collectRemovedRefreshExportDiagnostics(fixtureName: string): readonly ts.Diagnostic[] {
  const consumerFixturePath = resolve(packageRootPath, 'test', fixtureName);
  const compilerOptions: ts.CompilerOptions = {
    baseUrl: packageRootPath,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    paths: {
      '@fluojs/passport': ['dist/index.d.ts'],
    },
    strict: true,
    target: ts.ScriptTarget.ES2022,
  };

  return ts.getPreEmitDiagnostics(ts.createProgram([consumerFixturePath], compilerOptions));
}

describe('@fluojs/passport removed refresh exports public surface', () => {
  it('does not restore adapter-owned refresh exports at runtime', async () => {
    const passport = await import(pathToFileURL(resolve(packageRootPath, 'dist/index.js')).href);

    expect('JwtRefreshTokenAdapter' in passport).toBe(false);
    expect('REFRESH_TOKEN_MODULE_OPTIONS' in passport).toBe(false);
  });

  it('rejects consumers of removed refresh declarations', () => {
    const fixtureNames = [
      'removed-jwt-refresh-token-adapter-consumer.fixture.ts',
      'removed-refresh-token-module-options-consumer.fixture.ts',
      'removed-refresh-token-module-options-type-consumer.fixture.ts',
      'removed-refresh-token-service-consumer.fixture.ts',
    ];
    const removedExportDiagnostics = fixtureNames.flatMap((fixtureName) => (
      collectRemovedRefreshExportDiagnostics(fixtureName).filter(
        (diagnostic) => diagnostic.code === 2305 || diagnostic.code === 2724,
      )
    ));

    expect(removedExportDiagnostics).toHaveLength(4);
  }, 30_000);
});
