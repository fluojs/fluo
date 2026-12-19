import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { runWorkspaceBuildClosure } from '../../../tooling/scripts/run-workspace-build-closure.mjs';

const packageRootPath = fileURLToPath(new URL('..', import.meta.url));
const repoRootPath = fileURLToPath(new URL('../../..', import.meta.url));
const consumerFixturePath = resolve(packageRootPath, 'src/override-factory-consumer.test-fixture.ts');

describe('@fluojs/testing published override factory declarations', () => {
  it('accepts typed injected factories against published declarations', () => {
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
    });

    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
  }, 330_000);
});
