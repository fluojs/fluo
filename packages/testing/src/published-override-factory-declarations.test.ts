import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath, consume } = builtPackage(import.meta.url, '@fluojs/testing');
const consumerFixturePath = resolve(packageRootPath, 'src/override-factory-consumer.test-fixture.ts');

describe('@fluojs/testing published override factory declarations', () => {
  it('accepts typed injected factories against published declarations', () => {
    consume(
      () => {
        const program = ts.createProgram([consumerFixturePath], {
          baseUrl: packageRootPath,
          ignoreDeprecations: '6.0',
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          noEmit: true,
          paths: {
            '@fluojs/testing': ['dist/index.d.ts'],
          },
          strict: true,
          target: ts.ScriptTarget.ESNext,
        });
        const diagnostics = ts.getPreEmitDiagnostics(program);

        expect(diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
        )).toEqual([]);
      },
    );
  }, 330_000);
});
