import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { builtPackage } from '../../../tooling/testing/emitted-package.mjs';

const { directory: packageRootPath, consume } = builtPackage(import.meta.url, '@fluojs/http');
const consumerFixturePath = resolve(packageRootPath, 'src/byte-range-response-consumer.test-fixture.ts');

describe('@fluojs/http published byte range declarations', () => {
  it('type-checks a consumer fixture against the manifest-published root and portable declarations', () => {
    consume(() => {
      const options: ts.CompilerOptions = {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        noEmit: true,
        strict: true,
        target: ts.ScriptTarget.ESNext,
      };
      const host = ts.createCompilerHost(options);
      for (const [specifier, declaration] of [
        ['@fluojs/http', 'dist/index.d.ts'],
        ['@fluojs/http/portable', 'dist/index.portable.d.ts'],
      ]) {
        const resolved = ts.resolveModuleName(
          specifier,
          consumerFixturePath,
          options,
          host,
          undefined,
          undefined,
          ts.ModuleKind.ESNext,
        ).resolvedModule;
        expect(resolved?.resolvedFileName).toBe(realpathSync(resolve(packageRootPath, declaration)));
      }
      const program = ts.createProgram([consumerFixturePath], options, host);
      const diagnostics = ts.getPreEmitDiagnostics(program);
      expect(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual(
        [],
      );

      const invalid = [
        { text: "createByteRangeResponse('not bytes', options);", token: "'not bytes'", code: 2345 },
        { text: "createPortableByteRangeResponse(bytes, { size: '3' });", token: 'size', code: 2322 },
        {
          text: "const invalidEncoding: StaticAssetContentEncoding = 'unsupported';",
          token: 'invalidEncoding',
          code: 2322,
        },
        { text: "import { isByteRangeByteSource } from '@fluojs/http';", token: 'isByteRangeByteSource', code: 2305 },
        {
          text: "import type { ByteRangeResponseEntry } from '@fluojs/http/portable';",
          token: 'ByteRangeResponseEntry',
          code: 2305,
        },
      ];
      const positiveSource = readFileSync(consumerFixturePath, 'utf8');
      const negativeSource = `${positiveSource}\n${invalid.map(({ text }) => text).join('\n')}\n`;
      const original = host.getSourceFile;
      host.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
        path === consumerFixturePath
          ? ts.createSourceFile(path, negativeSource, languageVersion, true)
          : original(path, languageVersion, onError, shouldCreateNewSourceFile);
      const negativeDiagnostics = ts.getPreEmitDiagnostics(ts.createProgram([consumerFixturePath], options, host));
      expect(
        negativeDiagnostics.map((diagnostic) => ({
          file: diagnostic.file?.fileName,
          start: diagnostic.start,
          code: diagnostic.code,
        })),
      ).toEqual(
        invalid.map(({ text, token, code }) => ({
          file: consumerFixturePath,
          start: negativeSource.indexOf(text) + text.indexOf(token),
          code,
        })),
      );
    });
  }, 300_000);
});
