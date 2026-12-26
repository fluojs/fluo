import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath, consume } = builtPackage(import.meta.url, '@fluojs/testing');
const consumerFixturePath = resolve(packageRootPath, 'src/byte-range-portability-consumer.test-fixture.ts');

describe('@fluojs/testing published byte-range portability declarations', () => {
  it('type-checks byte-range helpers and both portability harnesses against published declarations', () => {
    consume(
      () => {
        const program = ts.createProgram([consumerFixturePath], {
          baseUrl: packageRootPath,
          ignoreDeprecations: '6.0',
          module: ts.ModuleKind.NodeNext,
          moduleResolution: ts.ModuleResolutionKind.NodeNext,
          noEmit: true,
          paths: {
            '@fluojs/http': ['../http/dist/index.d.ts'],
            '@fluojs/testing/http-adapter-portability': ['dist/portability/http-adapter-portability.d.ts'],
            '@fluojs/testing/web-runtime-adapter-portability': ['dist/portability/web-runtime-adapter-portability.d.ts'],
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
