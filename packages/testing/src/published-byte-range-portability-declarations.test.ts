import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { runWorkspaceBuildClosure } from '../../../tooling/scripts/run-workspace-build-closure.mjs';

const packageRootPath = fileURLToPath(new URL('..', import.meta.url));
const repoRootPath = fileURLToPath(new URL('../../..', import.meta.url));
const consumerFixturePath = resolve(packageRootPath, 'src/byte-range-portability-consumer.test-fixture.ts');

describe('@fluojs/testing published byte-range portability declarations', () => {
  it('type-checks byte-range helpers and both portability harnesses against published declarations', () => {
    const build = runWorkspaceBuildClosure('@fluojs/testing', repoRootPath, {
      timeoutMs: 300_000,
      consume: () => {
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
    });

    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
  }, 330_000);
});
