import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { readGovernanceText as read, readRepositoryText } from './package-documentation.mjs';
import { enforceConfigNestjsMigrationDocs } from './config-nestjs-migration-docs.mjs';

const servicePath = 'packages/config/src/service.ts';

type SingleKeyMethod = 'get' | 'getOrThrow';

/**
 * Rewrites the single-key implementation line of `ConfigService.<methodName>` so a fixture can
 * model a widened call shape. Both the anchor match and the resulting edit are asserted so a
 * reformatted service source fails loudly instead of silently producing a vacuous fixture.
 */
function mutateServiceSource(
  methodName: SingleKeyMethod,
  buildReplacement: (implementationLine: string, indent: string) => string,
): string {
  const source = read(servicePath);
  const match = source.match(new RegExp(`^([ \\t]*)${methodName}<.*\\{$`, 'mu'));

  expect(match, `expected a single-key ${methodName} implementation line in ${servicePath}`).not.toBeNull();

  const [implementationLine, indent] = match as RegExpMatchArray;
  const mutated = source.replace(implementationLine, buildReplacement(implementationLine, indent));

  expect(mutated, `expected the ${methodName} fixture to change ${servicePath}`).not.toBe(source);

  return mutated;
}

function readWithMutatedService(mutated: string): (relativePath: string) => string {
  return (relativePath: string): string => (relativePath === servicePath ? mutated : read(relativePath));
}

/**
 * Rewrites the declared return type of `ConfigService.<methodName>` while leaving its single-key
 * parameter list untouched, so return-shape classification can be exercised on its own.
 */
function mutateServiceReturnType(methodName: SingleKeyMethod, returnType: string): string {
  return mutateServiceSource(methodName, (implementationLine) => {
    const rewritten = implementationLine.replace(/\):\s.*\{$/u, `): ${returnType} {`);

    expect(rewritten, `expected to rewrite the ${methodName} return type`).not.toBe(implementationLine);

    return rewritten;
  });
}

/**
 * Appends a declaration-merged `interface ConfigService` that widens `methodName` with a second
 * parameter. The class body is left untouched, so only an effective-signature check can see it.
 */
function appendMergedInterfaceOverload(methodName: SingleKeyMethod): string {
  const source = read(servicePath);
  const mergedInterface = [
    '',
    'export interface ConfigService<T extends Record<string, unknown> = ConfigDictionary> {',
    `  ${methodName}<K extends DotPaths<T>, D>(key: K, defaultValue: D): DotValue<T, K & string> | D;`,
    '}',
    '',
  ].join('\n');

  expect(source, `expected ${servicePath} to declare the ConfigService class`).toContain('class ConfigService');

  return `${source}${mergedInterface}`;
}

const recipePaths = [
  'docs/getting-started/migrate-from-nestjs.md',
  'docs/getting-started/migrate-from-nestjs.ko.md',
  'docs/guides/config-bootstrap.md',
  'docs/guides/config-bootstrap.ko.md',
] as const;

type RecipePart = 'registration' | 'wiring' | 'adapter';

function matchingNodes<T extends ts.Node>(source: ts.Node, predicate: (node: ts.Node) => node is T): T[] {
  const matches: T[] = [];
  function visit(node: ts.Node): void {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return matches;
}

function isCall(node: ts.Node, receiver: string, method: string): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === receiver &&
    node.expression.name.text === method
  );
}

function recipeFence(markdown: string, chapterAdapter = false): string {
  const candidates = [...markdown.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```\s*$/gmu)]
    .map((match) => match[1] ?? '')
    .filter((text) => {
      const source = ts.createSourceFile('recipe.ts', text, ts.ScriptTarget.Latest, true);
      return chapterAdapter
        ? source.statements.some(
            (node) =>
              ts.isImportDeclaration(node) &&
              ts.isStringLiteral(node.moduleSpecifier) &&
              node.moduleSpecifier.text === './app.module',
          )
        : matchingNodes(source, (node): node is ts.CallExpression => isCall(node, 'ConfigModule', 'load')).length > 0 &&
            matchingNodes(source, (node): node is ts.CallExpression => isCall(node, 'ConfigModule', 'forRoot')).length >
              0;
    });
  expect(candidates).toHaveLength(1);
  return candidates[0] as string;
}

function replaceOnce(source: string, before: string, after: string): string {
  expect(source.split(before)).toHaveLength(2);
  const result = source.replace(before, () => after);
  expect(result).not.toBe(source);
  return result;
}

function mutateRecipe(relativePath: string, part: RecipePart, replacement: (text: string) => string): string {
  const markdown = read(relativePath);
  const chapter = relativePath.startsWith('docs/guides/config-bootstrap');
  const fence = recipeFence(markdown, chapter && part === 'adapter');
  const source = ts.createSourceFile('recipe.ts', fence, ts.ScriptTarget.Latest, true);
  let targets: ts.Node[];
  if (part === 'registration') {
    const declarations = matchingNodes(
      source,
      (node): node is ts.VariableDeclaration =>
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === (chapter ? 'configRegistration' : 'moduleOptions'),
    );
    expect(declarations).toHaveLength(1);
    targets = matchingNodes(declarations[0] as ts.VariableDeclaration, ts.isObjectLiteralExpression);
  } else if (part === 'wiring') {
    targets = matchingNodes(source, (node): node is ts.CallExpression =>
      isCall(node, 'ConfigModule', 'forRoot'),
    ).flatMap((call) => [...call.arguments]);
  } else {
    const calls = matchingNodes(source, (node): node is ts.CallExpression =>
      isCall(node, 'FastifyHttpApplicationAdapter', 'create'),
    );
    expect(calls).toHaveLength(1);
    targets = matchingNodes(
      calls[0] as ts.CallExpression,
      (node): node is ts.PropertyAssignment =>
        ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'port',
    ).map((property) => property.initializer);
  }
  expect(targets).toHaveLength(1);
  const target = targets[0] as ts.Node;
  const before = target.getText(source);
  const after = replacement(before);
  expect(after).not.toBe(before);
  const mutatedFence = fence.slice(0, target.getStart(source)) + after + fence.slice(target.end);
  return replaceOnce(markdown, fence, mutatedFence);
}

// This table is deliberately independent of the guard's comparisons: deleting a comparison must
// make the corresponding isolated bad recipe pass the guard and therefore fail its pinned test.
const recipeMutations: readonly [string, RecipePart, (text: string) => string, string][] = [
  [
    'registration schema',
    'registration',
    (text) => text.replace('{', '{ schema: ConfigSchema,'),
    'CONFIG_RECIPE_REVALIDATION',
  ],
  [
    'removed envFile',
    'registration',
    (text) => text.replace('{', "{ envFile: '.env',"),
    'CONFIG_RECIPE_LEGACY_ENV_INPUT',
  ],
  [
    'removed envFilePath',
    'registration',
    (text) => text.replace('{', "{ envFilePath: '.env',"),
    'CONFIG_RECIPE_LEGACY_ENV_INPUT',
  ],
  [
    'missing envFilePaths',
    'registration',
    (text) => replaceOnce(text, 'envFilePaths: [],', ''),
    'CONFIG_RECIPE_ENV_FILES',
  ],
  [
    'nonempty envFilePaths',
    'registration',
    (text) => replaceOnce(text, 'envFilePaths: []', "envFilePaths: ['.env']"),
    'CONFIG_RECIPE_ENV_FILES',
  ],
  [
    'nonarray envFilePaths',
    'registration',
    (text) => replaceOnce(text, 'envFilePaths: []', 'envFilePaths: undefined'),
    'CONFIG_RECIPE_ENV_FILES',
  ],
  [
    'wrong runtimeOverrides',
    'registration',
    (text) => replaceOnce(text, 'runtimeOverrides: validatedConfig', 'runtimeOverrides: configSources'),
    'CONFIG_RECIPE_SNAPSHOT_SOURCE',
  ],
  [
    'missing runtimeOverrides',
    'registration',
    (text) => replaceOnce(text, 'runtimeOverrides: validatedConfig,', ''),
    'CONFIG_RECIPE_SNAPSHOT_SOURCE',
  ],
  [
    'defaults downgrade with comment decoy',
    'registration',
    (text) =>
      replaceOnce(
        text,
        'runtimeOverrides: validatedConfig',
        'defaults: validatedConfig /* runtimeOverrides: validatedConfig */',
      ),
    'CONFIG_RECIPE_SNAPSHOT_SOURCE',
  ],
  ['extra defaults', 'registration', (text) => text.replace('{', '{ defaults: {},'), 'CONFIG_RECIPE_SNAPSHOT_SOURCE'],
  [
    'extra processEnv',
    'registration',
    (text) => text.replace('{', '{ processEnv: {},'),
    'CONFIG_RECIPE_SNAPSHOT_SOURCE',
  ],
  ['forRoot input wiring', 'wiring', () => 'configSources', 'CONFIG_RECIPE_REGISTRATION'],
  ['adapter snapshot', 'adapter', () => 'Number(process.env.PORT)', 'CONFIG_RECIPE_ADAPTER_SNAPSHOT'],
  [
    'registration spread',
    'registration',
    (text) => text.replace('{', '{ ...configSources,'),
    'CONFIG_RECIPE_REGISTRATION',
  ],
  [
    'duplicate registration member',
    'registration',
    (text) => text.replace('{', '{ runtimeOverrides: configSources,'),
    'CONFIG_RECIPE_REGISTRATION',
  ],
];

const migrationClauses = [
  {
    path: 'docs/getting-started/migrate-from-nestjs.md',
    clauses: [
      ['ordered-files', /from lowest to highest precedence/u],
      ['empty-files', /`\[\]` always disables file loading/u],
      ['explicit-cwd', /an explicit `cwd`, /u],
      ['watch', /`watch: true`, or /u],
      ['no-memory-input', /no explicit `defaults`, `processEnv`, or `runtimeOverrides`/u],
      ['one-validation', /The preload validates once before adapter creation/u],
      [
        'snapshot-registration',
        /Registration receives only that snapshot, without rereading files or reapplying input transforms/u,
      ],
      [
        'single-registration',
        /The same single `ConfigModule\.forRoot\(\.\.\.\)` registration exports `ConfigService` and `CONFIG_RELOADER`/u,
      ],
      ['standalone', /standalone reloads use `ConfigReloadManager\.create\(\.\.\.\)`/u],
      ['in-memory', /In-memory-only calls[^.]*`\.env`/u],
      ['merged-validation', /All final sources are merged before synchronous Standard Schema validation runs once/u],
      ['schema-reuse', /without passing the schema again/u],
      ['reload-owner', /Watch and module shutdown belong to the owned manager lifecycle/u],
      ['reload-identity', /Reload preserves service identity with no second reload registration/u],
    ],
  },
  {
    path: 'docs/getting-started/migrate-from-nestjs.ko.md',
    clauses: [
      ['ordered-files', /낮은 우선순위에서 높은 우선순위 순으로 적용된다/u],
      ['empty-files', /`\[\]`는 항상 파일 로드를 해제한다/u],
      ['explicit-cwd', /`cwd`를 명시했거나, /u],
      ['watch', /`watch: true`이거나, /u],
      ['no-memory-input', /`defaults`, `processEnv`, `runtimeOverrides`를 모두 전달하지 않았을 때만/u],
      ['in-memory', /in-memory-only 호출은 ambient `\.env`를 읽지 않는다/u],
      ['merged-validation', /모든 최종 source를 병합한 뒤 동기 Standard Schema 검증을 한 번 수행한다/u],
      ['one-validation', /Preload는 adapter 생성 전에 한 번 검증한다/u],
      [
        'snapshot-registration',
        /Registration은 검증된 snapshot만 재사용하며 파일을 다시 읽지 않고 schema를 다시 전달하지 않는다/u,
      ],
      [
        'single-registration',
        /같은 하나의 `ConfigModule\.forRoot\(\.\.\.\)` registration이 `ConfigService`와 `CONFIG_RELOADER`를 공급한다/u,
      ],
      ['standalone', /Standalone reload에는 `ConfigReloadManager\.create\(\.\.\.\)`를 사용한다/u],
      ['reload-owner', /Watch와 module shutdown은 소유한 manager의 lifecycle 책임이다/u],
      ['reload-identity', /Reload는 별도 reload registration을 만들지 않으며 service identity를 유지한다/u],
    ],
  },
] as const;

describe('Config migration prose semantics', () => {
  it.each([
    ['docs/getting-started/migrate-from-nestjs.md', '[]` always disables', '[]` does not always disable'],
    ['docs/getting-started/migrate-from-nestjs.ko.md', '항상 파일 로드를 해제한다', '항상 파일 로드를 해제하지 않는다'],
  ])('rejects negating empty list semantics in %s', (relativePath, before, after) => {
    const original = read(relativePath);
    const mutated = original.replace(before, after);
    expect(mutated).not.toBe(original);
    expect(() => enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /CONFIG_MIGRATION_SEMANTICS/u,
    );
    const contradiction = relativePath.endsWith('.ko.md')
      ? '`[]`는 항상 파일 로드를 해제하지 않는다.'
      : '`[]` does not always disable file loading.';
    const both = original.replace(/^(### NestJS Config[^\n]*\n)/mu, `$1${contradiction}\n`);
    expect(both).not.toBe(original);
    expect(() => enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? both : read(path)))).toThrow(
      /CONFIG_MIGRATION_SEMANTICS/u,
    );
  });

  it.each([
    [
      'docs/getting-started/migrate-from-nestjs.md',
      'Watch and module shutdown belong',
      'Watch and module shutdown do not belong',
    ],
    [
      'docs/getting-started/migrate-from-nestjs.ko.md',
      'manager의 lifecycle 책임이다',
      'manager의 lifecycle 책임이 아니다',
    ],
  ])('rejects reversed lifecycle ownership in %s', (relativePath, before, after) => {
    const original = read(relativePath);
    const mutated = original.replace(before, after);
    expect(mutated).not.toBe(original);
    expect(() => enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /CONFIG_MIGRATION_SEMANTICS/u,
    );
  });

  it.each([
    ['docs/getting-started/migrate-from-nestjs.md', '`watch: true`, or no explicit', '`watch: true`, and no explicit'],
    [
      'docs/getting-started/migrate-from-nestjs.md',
      'explicit `cwd`, `watch: true`',
      'explicit `cwd` and `watch: true`',
    ],
    ['docs/getting-started/migrate-from-nestjs.ko.md', '`cwd`를 명시했거나', '`cwd`를 명시했고'],
    ['docs/getting-started/migrate-from-nestjs.ko.md', '`watch: true`이거나', '`watch: true`이고'],
  ])('rejects an AND interpretation of default file selection in %s', (relativePath, before, after) => {
    const original = read(relativePath);
    const mutated = original.replace(before, after);
    expect(mutated).not.toBe(original);

    expect(() => enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /CONFIG_MIGRATION_SEMANTICS/u,
    );
  });

  it.each(migrationClauses)('accepts reworded and wrapped $path bootstrap clauses', ({ path: relativePath }) => {
    const original = read(relativePath);
    const mutated = original
      .replace(
        'The preload validates once before adapter creation',
        'Before adapter creation,\n the preload validates exactly once',
      )
      .replace('Preload는 adapter 생성 전에 한 번 검증한다', 'Adapter 구성 전에\n preload에서 1회 검증한다');
    expect(mutated).not.toBe(original);

    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).not.toThrow();
  });

  it.each(
    migrationClauses.flatMap(
      ({ path }) =>
        [
          [
            path,
            path.endsWith('.ko.md')
              ? 'envFilePaths 목록을 생략하면 항상 <cwd>/.env를 읽는다.'
              : 'If envFilePaths is omitted, the loader always uses <cwd>/.env.',
          ],
          [path, path.endsWith('.ko.md') ? '[]는 파일 로드를 활성화한다.' : 'An explicit [] enables file loading.'],
          [
            path,
            path.endsWith('.ko.md')
              ? '목록은 높은 우선순위에서 낮은 우선순위로 적용한다.'
              : 'Files are merged from highest to lowest precedence.',
          ],
          [
            path,
            path.endsWith('.ko.md')
              ? 'Registration에서 schema를 다시 전달합니다.'
              : 'Registration must pass the schema again.',
          ],
          [
            path,
            path.endsWith('.ko.md') ? '두 번째 reload manager를 등록합니다.' : 'Register a second reload manager.',
          ],
          [
            path,
            path.endsWith('.ko.md')
              ? '향후 reload는 schema 검증을 생략한다.'
              : 'Future reload never validates the snapshot.',
          ],
        ] as const,
    ),
  )('rejects %s contradictory guidance: %s', (relativePath, contradiction) => {
    const original = read(relativePath);
    const mutated = original.replace(/^### Fastify /mu, `${contradiction}\n\n### Fastify `);
    expect(mutated).not.toBe(original);

    expect(() => enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path)))).toThrow(
      /CONFIG_MIGRATION_SEMANTICS/u,
    );
  });

  it.each(
    migrationClauses.flatMap(({ path, clauses }) => clauses.map(([name, pattern]) => [path, name, pattern] as const)),
  )('rejects an independently missing %s %s clause even with a comment decoy', (relativePath, _name, pattern) => {
    const original = read(relativePath);
    const removed = original.match(pattern)?.[0];
    expect(removed).toBeDefined();
    const mutated = original.replace(pattern, '') + `\n<!-- ${removed} -->\n`;

    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).toThrowError(/CONFIG_MIGRATION_SEMANTICS/u);
  });
});

describe('NestJS config migration documentation', () => {
  it('maps the source-backed ConfigModule registration contract in both locales', () => {
    // Given
    const loadSource = read('packages/config/src/load.ts');
    const moduleSource = read('packages/config/src/module.ts');
    const serviceSource = read('packages/config/src/service.ts');
    const typesSource = read('packages/config/src/types.ts');
    const englishReadme = read('packages/config/README.md');
    const koreanReadme = read('packages/config/README.ko.md');
    const runtimeSource = read('packages/runtime/src/bootstrap.ts');
    const englishMigration = read('docs/getting-started/migrate-from-nestjs.md');
    const koreanMigration = read('docs/getting-started/migrate-from-nestjs.ko.md');

    // When
    const migrationDocs = [englishMigration, koreanMigration] as const;

    // Then
    expect(loadSource).toContain('mergeConfigEntries(targetValue, sourceValue);');
    expect(loadSource).toContain('options.safeProcessEnv');
    expect(loadSource).toContain('return validateConfig(options, buildMergedConfig(options));');
    expect(moduleSource).toContain('static forRoot(options?: ConfigModuleOptions)');
    expect(moduleSource).toContain('global: loadOptions.global ?? true');
    expect(serviceSource).toContain("const parts = key.split('.');");
    expect(typesSource).toContain('export type ConfigProcessEnv = Record<string, string | undefined>');
    expect(typesSource).toContain('processEnv?: ConfigProcessEnv');
    expect(typesSource).toContain('schema?: ConfigSchema');
    expect(typesSource).toContain('global?: boolean');
    expect(englishReadme).toContain('# NestJS Registration Migration');
    expect(englishReadme).toContain('ConfigModule.forRootAsync(...)');
    expect(englishReadme).toContain('NestJS `load` factories');
    expect(englishReadme).toContain('explicit `processEnv` snapshot');
    expect(englishReadme).toContain('synchronous Standard Schema');
    expect(englishReadme).toContain('`global`, not NestJS `isGlobal`');
    expect(readRepositoryText('packages/config/README.md')).toContain(
      '../../docs/getting-started/migrate-from-nestjs.md',
    );
    expect(koreanReadme).toContain('# NestJS 등록 마이그레이션');
    expect(koreanReadme).toContain('ConfigModule.forRootAsync(...)');
    expect(koreanReadme).toContain('NestJS `load` factory');
    expect(koreanReadme).toContain('명시적 `processEnv` snapshot');
    expect(koreanReadme).toContain('동기 Standard Schema');
    expect(koreanReadme).toContain('NestJS `isGlobal`이 아니라 `global`');
    expect(readRepositoryText('packages/config/README.ko.md')).toContain(
      '../../docs/getting-started/migrate-from-nestjs.ko.md',
    );
    expect(runtimeSource).toContain('const hasHttpAdapter = effectiveOptions.adapter !== undefined;');
    expect(runtimeSource).toContain('Application cannot listen without an HTTP adapter.');

    for (const migrationDoc of migrationDocs) {
      expect(migrationDoc).toContain('@nestjs/config');
      expect(migrationDoc).toContain('ConfigModule.forRoot(...)');
      expect(migrationDoc).toContain('processEnv');
      expect(migrationDoc).toContain('Standard Schema');
      expect(migrationDoc).toContain('global?: boolean');
      expect(migrationDoc).toContain('FluoFactory.create(AppModule, { adapter })');
      expect(migrationDoc).toContain('FluoFactory.createApplicationContext(AppModule)');
      expect(migrationDoc).toContain("ConfigService.get('http.port')");
      expect(migrationDoc).not.toContain('flatten namespaced');
      expect(migrationDoc).not.toContain('namespaced result to flatten');
    }
  });

  it.each(recipePaths)('accepts wrapped, reordered registration properties in %s', (relativePath) => {
    const mutated = mutateRecipe(
      relativePath,
      'registration',
      () =>
        '({ "runtimeOverrides": (validatedConfig), /* schema: ConfigSchema */ "envFilePaths": ([]), global: true })',
    );
    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).not.toThrow();
  });

  it.each(
    recipePaths.flatMap((path) =>
      recipeMutations.map(([name, part, mutate, code]) => [path, name, part, mutate, code] as const),
    ),
  )('rejects %s: %s independently', (relativePath, _name, part, mutate, code) => {
    const mutated = mutateRecipe(relativePath, part, mutate);
    expect(() => enforceConfigNestjsMigrationDocs()).not.toThrow();
    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).toThrowError(expect.objectContaining({ code, relativePath }));
  });

  it.each(recipePaths)('rejects a duplicate actual recipe in %s', (relativePath) => {
    const markdown = read(relativePath);
    const mutated = `${markdown}\n\`\`\`typescript\n${recipeFence(markdown)}\`\`\`\n`;
    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).toThrowError(expect.objectContaining({ code: 'CONFIG_RECIPE_ANCHOR', relativePath }));
  });

  it.each(recipePaths)('rejects a recipe replaced by a comment decoy in %s', (relativePath) => {
    const markdown = read(relativePath);
    const fence = recipeFence(markdown);
    const mutated = replaceOnce(
      markdown,
      fence,
      fence
        .split('\n')
        .map((line) => `// ${line}`)
        .join('\n'),
    );
    expect(() =>
      enforceConfigNestjsMigrationDocs((path) => (path === relativePath ? mutated : read(path))),
    ).toThrowError(expect.objectContaining({ code: 'CONFIG_RECIPE_ANCHOR', relativePath }));
  });

  it.each(['get', 'getOrThrow'] as const)(
    'rejects an added %s overload that leaves the single-key implementation intact',
    (methodName) => {
      // Given
      const mutated = mutateServiceSource(
        methodName,
        (implementationLine, indent) =>
          `${indent}${methodName}<K extends DotPaths<T>, D>(key: K, defaultValue?: D): DotValue<T, K & string> | D;\n${implementationLine}`,
      );

      // When
      const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

      // Then
      expect(runGovernanceGuard).toThrow(servicePath);
      expect(runGovernanceGuard).toThrow(`ConfigService.${methodName}`);
    },
  );

  it.each([
    ['get', 'defaultValue: DotValue<T, K & string>'],
    ['get', 'options: { infer: true }'],
    ['getOrThrow', 'defaultValue: DotValue<T, K & string>'],
    ['getOrThrow', 'options: { infer: true }'],
  ] as const)('rejects a second %s parameter declared as %s', (methodName, secondParameter) => {
    // Given
    const mutated = mutateServiceSource(methodName, (implementationLine) =>
      implementationLine.replace('(key: K)', `(key: K, ${secondParameter})`),
    );

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

    // Then
    expect(runGovernanceGuard).toThrow(servicePath);
    expect(runGovernanceGuard).toThrow(`ConfigService.${methodName}`);
  });

  it.each(['get', 'getOrThrow'] as const)(
    'rejects a declaration-merged interface overload that widens %s',
    (methodName) => {
      // Given
      const mutated = appendMergedInterfaceOverload(methodName);

      // When
      const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

      // Then
      expect(runGovernanceGuard).toThrow(servicePath);
      expect(runGovernanceGuard).toThrow(`ConfigService.${methodName}`);
    },
  );

  it('rejects an undefined-like void result for getOrThrow', () => {
    // Given
    const mutated = mutateServiceReturnType('getOrThrow', 'void');

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

    // Then
    expect(runGovernanceGuard).toThrow(servicePath);
    expect(runGovernanceGuard).toThrow('ConfigService.getOrThrow');
  });

  it.each([
    ['a parenthesized union', '(DotValue<T, K & string> | undefined)'],
    ['a union ordered undefined first', 'undefined | DotValue<T, K & string>'],
  ] as const)('accepts %s as the optional get result', (_shape, returnType) => {
    // Given
    const mutated = mutateServiceReturnType('get', returnType);

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

    // Then
    expect(runGovernanceGuard).not.toThrow();
  });

  it('accepts an alias that resolves to an optional get result', () => {
    // Given
    const aliased = `type MaybeValue<V> = V | undefined;\n${mutateServiceReturnType(
      'get',
      'MaybeValue<DotValue<T, K & string>>',
    )}`;

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(aliased));

    // Then
    expect(runGovernanceGuard).not.toThrow();
  });

  it('rejects a get result whose type cannot be resolved', () => {
    // Given
    const unresolvable = read(servicePath).replace(
      "import type { ConfigDictionary, DotPaths, DotValue } from './types.js';",
      '',
    );

    expect(unresolvable, 'expected the type-import fixture to change the service source').not.toBe(read(servicePath));

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(unresolvable));

    // Then
    expect(runGovernanceGuard).toThrow(servicePath);
  });

  it.each(['get', 'getOrThrow'] as const)(
    'rejects a reformatted multi-line %s signature that adds a second parameter',
    (methodName) => {
      // Given
      const mutated = mutateServiceSource(methodName, (implementationLine, indent) =>
        implementationLine.replace(
          '(key: K)',
          `(\n${indent}  key: K,\n${indent}  options: { infer: true },\n${indent})`,
        ),
      );

      // When
      const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithMutatedService(mutated));

      // Then
      expect(runGovernanceGuard).toThrow(servicePath);
      expect(runGovernanceGuard).toThrow(`ConfigService.${methodName}`);
    },
  );

  it('keeps the listen-only adapter boundary explicit in the bilingual config chapter', () => {
    // Given
    const englishChapter = read('docs/guides/config-bootstrap.md');
    const koreanChapter = read('docs/guides/config-bootstrap.ko.md');

    // When
    const chapters = [englishChapter, koreanChapter] as const;

    // Then
    for (const chapter of chapters) {
      expect(chapter).toContain("import { FastifyHttpApplicationAdapter } from '@fluojs/platform-fastify';");
      expect(chapter).toContain('await app.listen();');
      expect(chapter).toContain('FluoFactory.createApplicationContext(AppModule)');
      expect(chapter).not.toContain('await app.listen(port);');
      expect(chapter).not.toContain('.parse(process.env.PORT)');
    }
  });

  it('keeps the config migration boundary discoverable from both context indexes', () => {
    // Given
    const englishContext = read('docs/CONTEXT.md');
    const koreanContext = read('docs/CONTEXT.ko.md');

    // When
    const contextDocs = [englishContext, koreanContext] as const;

    // Then
    for (const contextDoc of contextDocs) {
      expect(contextDoc).toContain('@nestjs/config');
      expect(contextDoc).toContain('guides/config-bootstrap');
      expect(contextDoc).toContain('ConfigModule.forRoot(...)');
      expect(contextDoc).toContain('processEnv');
      expect(contextDoc).toContain('FluoFactory.createApplicationContext(AppModule)');
      expect(contextDoc).toContain('plain-object deep merge');
    }
  });

  it('passes the executable platform governance guard', () => {
    // Given
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs();

    // When / Then
    expect(runGovernanceGuard).not.toThrow();
  });

  it('reports the governed file and markers when a contract surface drifts', () => {
    // Given
    const readWithoutConfigModule = (relativePath: string): string =>
      relativePath === 'packages/config/src/module.ts' ? '' : read(relativePath);

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithoutConfigModule);

    // Then
    expect(runGovernanceGuard).toThrow(/packages\/config\/src\/module\.ts.*static forRoot/);
  });

  it.each([
    ['packages/config/src/load.ts', 'mergeConfigEntries(targetValue, sourceValue);'],
    ['packages/runtime/src/bootstrap.ts', 'Application cannot listen without an HTTP adapter.'],
  ] as const)('reports source drift in %s', (driftedPath, expectedMarker) => {
    // Given
    const readWithoutSourceContract = (relativePath: string): string =>
      relativePath === driftedPath ? '' : read(relativePath);

    // When
    const runGovernanceGuard = () => enforceConfigNestjsMigrationDocs(readWithoutSourceContract);

    // Then
    expect(runGovernanceGuard).toThrow(driftedPath);
    expect(runGovernanceGuard).toThrow(expectedMarker);
  });
});
