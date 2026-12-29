import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ts from 'typescript';
import { expect, it } from 'vitest';
import { createConsumerCompiler } from './consumer-compiler.mjs';

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-consumer-resolution-')));
  const file = join(root, 'consumer.mts');
  const entry = join(root, 'entry.mts');
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: [],
    lib: ['lib.es5.d.ts'],
    paths: { owner: [entry] },
  };
  const source = 'import { value } from "owner"; const n: number = value;';
  const describe = (diagnostics: readonly ts.Diagnostic[]) =>
    diagnostics.map((d) => ({
      file: d.file?.fileName,
      start: d.start,
      length: d.length,
      code: d.code,
      category: d.category,
      message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    }));
  return {
    root,
    entry,
    start() {
      writeFileSync(file, source);
      const check = createConsumerCompiler(file, options);
      return (codes: number[]) => {
        const fresh = ts.getPreEmitDiagnostics(ts.createProgram([file], options));
        expect(fresh.map((d) => d.code)).toEqual(codes);
        expect(describe(check(source))).toEqual(describe(fresh));
      };
    },
  };
}

it('re-resolves a transitive package export even when both declarations are unchanged', ({ onTestFinished }) => {
  const { root, entry, start } = fixture();
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dep = join(root, 'node_modules/dep');
  mkdirSync(dep, { recursive: true });
  const redirect = (first: string, second: string) =>
    writeFileSync(
      join(dep, 'package.json'),
      JSON.stringify({
        name: 'dep',
        type: 'module',
        exports: { '.': { types: first }, './other': { types: second } },
      }),
    );
  // The set of referenced files stays identical. Both the importing module
  // and its consumer must report the changed type.
  writeFileSync(entry, 'import { value } from "dep"; import "dep/other"; const n: number = value; export { value };');
  writeFileSync(join(dep, 'a.d.ts'), 'export declare const value: number;');
  writeFileSync(join(dep, 'b.d.ts'), 'export declare const value: string;');
  redirect('./a.d.ts', './b.d.ts');
  const compare = start();

  compare([]);
  redirect('./b.d.ts', './a.d.ts');
  compare([2322, 2322]);
  redirect('./a.d.ts', './b.d.ts');
  compare([]);
});

it('reports the nested dependency type when identical package IDs stop redirecting', ({ onTestFinished }) => {
  const { root, entry, start } = fixture();
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const manifest = (types: string) =>
    JSON.stringify({ name: 'dep', version: '1.0.0', type: 'module', exports: { types } });
  for (const [base, type] of [
    [root, 'number'],
    [join(root, 'nested'), 'string'],
  ] as const) {
    const dep = join(base, 'node_modules/dep');
    mkdirSync(dep, { recursive: true });
    writeFileSync(join(dep, 'package.json'), manifest('./index.d.ts'));
    writeFileSync(join(dep, 'index.d.ts'), 'export { value } from "./inner.js";');
    writeFileSync(join(dep, 'inner.d.ts'), `export declare const value: ${type};`);
  }
  writeFileSync(entry, 'import "dep"; export { value } from "./nested/entry.mjs";');
  writeFileSync(join(root, 'nested/entry.mts'), 'export { value } from "dep";');
  writeFileSync(join(root, 'node_modules/dep/alternate.d.ts'), 'export declare const value: number;');
  const outer = join(root, 'node_modules/dep/package.json');
  const compare = start();

  compare([]);
  writeFileSync(outer, manifest('./alternate.d.ts'));
  compare([2322]);
  writeFileSync(outer, manifest('./index.d.ts'));
  compare([]);
});

it('uses the newly preferred source and falls back to the current declaration after removal', ({ onTestFinished }) => {
  const { root, entry, start } = fixture();
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const declaration = join(root, 'types.d.ts');
  const preferred = join(root, 'types.ts');
  writeFileSync(entry, 'export { value } from "./types.js";');
  writeFileSync(declaration, 'export declare const value: string;');
  const compare = start();

  compare([2322]);
  writeFileSync(preferred, 'export const value = 1;');
  compare([]);
  rmSync(preferred);
  compare([2322]);
  writeFileSync(declaration, 'export declare const value: number;');
  compare([]);
  rmSync(declaration);
  compare([2307]);
});
