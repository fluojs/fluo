import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

import { DefaultJwtVerifier } from './signing/verifier.js';

const { directory: packageRootPath } = builtPackage(import.meta.url, '@fluojs/jwt');

function collectRemovedAliasDiagnostics(): readonly ts.Diagnostic[] {
  const consumerFixturePath = resolve(packageRootPath, 'test/removed-verifier-alias-consumer.fixture.ts');
  const compilerOptions: ts.CompilerOptions = {
    baseUrl: packageRootPath,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    paths: {
      '@fluojs/jwt': ['dist/index.d.ts'],
    },
    strict: true,
    target: ts.ScriptTarget.ES2022,
  };

  return ts.getPreEmitDiagnostics(ts.createProgram([consumerFixturePath], compilerOptions));
}

describe('@fluojs/jwt removed verifier alias public surface', () => {
  it('does not restore verifyAccessTokenWithOverrides at runtime', () => {
    const verifier = new DefaultJwtVerifier({ algorithms: ['HS256'], secret: 'secret' });

    expect('verifyAccessTokenWithOverrides' in verifier).toBe(false);
  });

  it('rejects a consumer that calls the removed alias from published declarations', () => {
    const aliasDiagnostics = collectRemovedAliasDiagnostics().filter((diagnostic) => diagnostic.code === 2339);

    expect(aliasDiagnostics).toHaveLength(1);
  }, 30_000);
});
