import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

describe('framework testing guide', () => {
  it.each(['testing-guide.md', 'testing-guide.ko.md'])('discovers both test and spec files in %s', (guide) => {
    // Exercise the configuration readers copy from the framework contract.
    const chapter = readFileSync(new URL(`../../docs/contracts/${guide}`, import.meta.url), 'utf8');
    const config = [...chapter.matchAll(/```ts\n([\s\S]*?)\n```/g)]
      .map((match) => match[1])
      .find((code) => code?.includes('defineConfig'));
    if (!config) throw new Error('Missing executable Vitest configuration');
    const source = ts.createSourceFile('vitest.config.ts', config, ts.ScriptTarget.Latest, true);
    const exported = source.statements.find(ts.isExportAssignment);
    if (!exported || !ts.isCallExpression(exported.expression)) {
      throw new Error('Expected an exported Vitest configuration call');
    }
    const options = exported.expression.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) {
      throw new Error('Expected literal Vitest options');
    }
    const property = (object: ts.ObjectLiteralExpression, name: string): ts.Expression => {
      const entry = object.properties.find(
        (candidate) => ts.isPropertyAssignment(candidate) && candidate.name.getText(source) === name,
      );
      if (!entry || !ts.isPropertyAssignment(entry)) throw new Error(`Missing ${name} option`);
      return entry.initializer;
    };
    const test = property(options, 'test');
    if (!ts.isObjectLiteralExpression(test)) throw new Error('Expected literal test options');
    const includes = property(test, 'include');
    if (!ts.isArrayLiteralExpression(includes)) throw new Error('Expected include patterns');
    const patterns = includes.elements.map((element) => {
      if (!ts.isStringLiteral(element)) throw new Error('Expected a literal include glob');
      return element.text;
    });

    // When / Then: test files are discoverable without including ordinary source.
    for (const path of [
      'src/posts/posts.test.ts',
      'src/operations/lifecycle-order.spec.ts',
      'src/pages/reading.spec.tsx',
      'test/posts.e2e.test.ts',
      'test/release-app.spec.ts',
      'test/reading.test.tsx',
    ]) {
      expect(
        patterns.some((pattern) => matchesGlob(path, pattern)),
        path,
      ).toBe(true);
    }
    expect(patterns.some((pattern) => matchesGlob('src/posts/posts.service.ts', pattern))).toBe(false);
  });
});
