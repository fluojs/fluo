import { readFileSync } from 'node:fs';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const tutorialPaths = [
  '../../../docs/guides/http-request.md',
  '../../../docs/guides/http-request.ko.md',
  '../../../docs/guides/bun-host.md',
  '../../../docs/guides/bun-host.ko.md',
  '../../../docs/guides/worker-host.md',
  '../../../docs/guides/worker-host.ko.md',
] as const;

function readTutorial(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

describe('@fluojs/websockets tutorial API alignment', () => {
  it('does not document stale Nest-style lifecycle APIs', () => {
    for (const relativePath of tutorialPaths) {
      const content = readTutorial(relativePath);

      expect(content, relativePath).not.toContain('OnGatewayConnection');
      expect(content, relativePath).not.toContain('SubscribeMessage');
    }
  });

  it('keeps fetch-style runtime tutorials wired to their runtime modules', () => {
    const cases = [
      {
        chapter: 'bun-host',
        module: 'BunWebSocketModule',
        subpath: 'bun',
        decorators: ['OnConnect', 'WebSocketGateway'],
      },
      {
        chapter: 'worker-host',
        module: 'CloudflareWorkersWebSocketModule',
        subpath: 'cloudflare-workers',
        decorators: ['WebSocketGateway'],
      },
    ];
    for (const testCase of cases) {
      for (const locale of ['', '.ko']) {
        const content = readTutorial(`../../../docs/guides/${testCase.chapter}${locale}.md`);
        const code = [...content.matchAll(/^```(?:ts|typescript)[^\n]*\n([\s\S]*?)^```/gm)]
          .map((match) => match[1])
          .join('\n');
        const source = ts.createSourceFile('tutorial.ts', code, ts.ScriptTarget.Latest, true);
        const imports: { name: string; local: string; source: string }[] = [];
        const registrations: string[] = [];
        const visit = (node: ts.Node): void => {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const bindings = node.importClause?.namedBindings;
            if (bindings && ts.isNamedImports(bindings)) {
              for (const element of bindings.elements) {
                imports.push({
                  name: element.propertyName?.text ?? element.name.text,
                  local: element.name.text,
                  source: node.moduleSpecifier.text,
                });
              }
            }
          }
          if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'forRoot' &&
            ts.isIdentifier(node.expression.expression)
          ) {
            registrations.push(node.expression.expression.text);
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
        const modules = imports.filter((entry) => entry.name === testCase.module);
        expect(modules.length).toBeGreaterThan(0);
        for (const entry of modules) {
          expect(entry.source).toBe(`@fluojs/websockets/${testCase.subpath}`);
          expect(registrations).toContain(entry.local);
        }
        for (const decorator of testCase.decorators) {
          const declarations = imports.filter((entry) => entry.name === decorator);
          expect(declarations.length).toBeGreaterThan(0);
          for (const entry of declarations) expect(entry.source).toBe('@fluojs/websockets');
        }
      }
    }
  });

  it('documents root and fetch-style pre-upgrade guards at their runtime import boundaries', () => {
    const chapter = readTutorial('../../../docs/guides/http-request.md');
    const chapterKo = readTutorial('../../../docs/guides/http-request.ko.md');

    expect(chapter).not.toContain('request instanceof Request');
    expect(chapter).toContain('request.headers.authorization');
    expect(chapter).toContain("request.headers.get('authorization')");

    expect(chapterKo).not.toContain('request instanceof Request');
    expect(chapterKo).toContain('request.headers.authorization');
    expect(chapterKo).toContain("request.headers.get('authorization')");
  });

  it('keeps the API reference aligned with the room service export', () => {
    const reference = readTutorial('../docs/reference/api.md');
    const referenceKo = readTutorial('../docs/reference/api.ko.md');

    expect(reference).toContain('`WebSocketRoomService`: Room management contract');
    expect(referenceKo).toContain('`WebSocketRoomService`: websocket room join');
  });
});
