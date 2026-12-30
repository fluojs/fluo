import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { readGovernanceText, readRepositoryText } from './package-documentation.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const configServiceSourcePath = 'packages/config/src/service.ts';

// `ConfigService` reads resolve one key at a time. NestJS `get(key, defaultValue)` and
// `get(key, { infer: true })` overloads have no fluo counterpart, so this contract is enforced
// through the TypeScript checker rather than through source text markers or a syntax-only scan.
// String markers pin one formatting of one signature while still admitting an added overload, and
// a first-class-member scan cannot see a declaration-merged `interface ConfigService`. Resolving
// the merged symbol and classifying each effective signature covers both, and keeps return-shape
// classification semantic so `void`, aliases, and parentheses are judged by meaning, not spelling.
const singleKeyCallShapes = [
  { methodName: 'get', resolvesToOptional: true },
  { methodName: 'getOrThrow', resolvesToOptional: false },
];

const configServiceProgramOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  strict: true,
  skipLibCheck: true,
  skipDefaultLibCheck: true,
  types: [],
  noEmit: true,
};

// Default library files are identical across fixtures, so parsing them once keeps each guarded
// analysis in single-digit milliseconds instead of rebuilding a full program per invocation.
const defaultLibrarySourceCache = new Map();
const requirements = [
  [
    'packages/config/src/load.ts',
    [
      'mergeConfigEntries(targetValue, sourceValue);',
      'options.safeProcessEnv',
      'return validateConfig(options, buildMergedConfig(options));',
    ],
  ],
  [
    'packages/config/src/module.ts',
    ['static forRoot(options?: ConfigModuleOptions)', 'global: loadOptions.global ?? true'],
  ],
  ['packages/config/src/service.ts', ["const parts = key.split('.');", 'current = current[part];']],
  [
    'packages/config/src/types.ts',
    [
      'export type ConfigProcessEnv = Record<string, string | undefined>',
      'processEnv?: ConfigProcessEnv',
      'schema?: ConfigSchema',
      'global?: boolean',
    ],
  ],
  [
    'packages/config/README.md',
    [
      '# NestJS Registration Migration',
      'ConfigModule.forRootAsync(...)',
      'ConfigModule.forRoot({ watch: true })',
      'NestJS `load` factories',
      'explicit `processEnv` snapshot',
      'synchronous Standard Schema',
      '`global`, not NestJS `isGlobal`',
      '../../docs/getting-started/migrate-from-nestjs.md',
    ],
  ],
  [
    'packages/config/README.ko.md',
    [
      '# NestJS 등록 마이그레이션',
      'ConfigModule.forRootAsync(...)',
      'ConfigModule.forRoot({ watch: true })',
      'NestJS `load` factory',
      '명시적 `processEnv` snapshot',
      '동기 Standard Schema',
      'NestJS `isGlobal`이 아니라 `global`',
      '../../docs/getting-started/migrate-from-nestjs.ko.md',
    ],
  ],
  [
    'packages/runtime/src/bootstrap.ts',
    [
      'const hasHttpAdapter = effectiveOptions.adapter !== undefined;',
      'effectiveOptions.adapter ??',
      'Application cannot listen without an HTTP adapter.',
    ],
  ],
  [
    'packages/runtime/README.md',
    [
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'createNodeShutdownSignalRegistration(...)',
      'adapter.close(signal?)',
    ],
  ],
  [
    'packages/runtime/README.ko.md',
    [
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'createNodeShutdownSignalRegistration(...)',
      'adapter.close(signal?)',
    ],
  ],
  [
    'docs/getting-started/migrate-from-nestjs.md',
    [
      '@nestjs/config',
      'ConfigModule.forRoot(...)',
      "ConfigService.get('http.port')",
      'FluoFactory.createApplicationContext(AppModule)',
      'FluoFactory.create(AppModule, { adapter })',
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'adapter.close(signal?)',
    ],
  ],
  [
    'docs/getting-started/migrate-from-nestjs.ko.md',
    [
      '@nestjs/config',
      'ConfigModule.forRoot(...)',
      "ConfigService.get('http.port')",
      'FluoFactory.createApplicationContext(AppModule)',
      'FluoFactory.create(AppModule, { adapter })',
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'adapter.close(signal?)',
    ],
  ],
  ['docs/guides/config-bootstrap.md', ['FluoFactory.createApplicationContext(AppModule)', 'await app.listen();']],
  ['docs/guides/config-bootstrap.ko.md', ['FluoFactory.createApplicationContext(AppModule)', 'await app.listen();']],
  [
    'docs/CONTEXT.md',
    [
      '@nestjs/config',
      'guides/config-bootstrap.md',
      'plain-object deep merge',
      'FluoFactory.createApplicationContext(AppModule)',
      'only `listen()` requires',
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'adapter.close(signal?)',
    ],
  ],
  [
    'docs/CONTEXT.ko.md',
    [
      '@nestjs/config',
      'guides/config-bootstrap.ko.md',
      'plain-object deep merge',
      'FluoFactory.createApplicationContext(AppModule)',
      '`listen()`에만 적용',
      'app.enableShutdownHooks()',
      'shutdownRegistration',
      'adapter.close(signal?)',
    ],
  ],
];

const semanticRequirements = [
  {
    relativePath: 'packages/config/README.md',
    required: [
      {
        pattern:
          /`ConfigModule` exposes only synchronous `forRoot\(\.\.\.\)` registration and has no `ConfigModule\.forRootAsync\(\.\.\.\)` counterpart/iu,
        message: 'must state that ConfigModule exposes synchronous forRoot without forRootAsync',
      },
      {
        pattern:
          /(?:resolve|await)[^.\n]*(?:asynchronous sources|remote secrets)[^.\n]*application-owned bootstrap boundary/iu,
        message: 'must require asynchronous sources at the application-owned bootstrap boundary',
      },
    ],
    forbidden: [
      {
        pattern: /only module registration API in `@fluojs\/config`/iu,
        message: 'must scope the synchronous-only registration claim to ConfigModule',
      },
      {
        pattern: /\b(?:provides?|supports?|offers?)\s+`ConfigModule\.forRootAsync\(\.\.\.\)`/iu,
        message: 'must not claim that ConfigModule provides forRootAsync',
      },
      {
        pattern: /\b(?:use|accepts?|allows?|supports?)\b[^.\n]*(?:asynchronous|async)\s+Standard Schema\b/iu,
        message: 'must not allow asynchronous Standard Schema validation',
      },
    ],
  },
  {
    relativePath: 'packages/config/README.ko.md',
    required: [
      {
        pattern:
          /`ConfigModule`은 동기 `forRoot\(\.\.\.\)` registration만 노출하며 `ConfigModule\.forRootAsync\(\.\.\.\)`에 대응하는 API는 없습니다/u,
        message: 'must state that ConfigModule exposes synchronous forRoot without forRootAsync',
      },
      {
        pattern:
          /(?:remote secrets?|비동기 sources?)[^.\n]*application-owned bootstrap boundary[^.\n]*(?:resolve|await)/iu,
        message: 'must require asynchronous sources at the application-owned bootstrap boundary',
      },
    ],
    forbidden: [
      {
        pattern: /`@fluojs\/config`의 유일한 module registration API/u,
        message: 'must scope the synchronous-only registration claim to ConfigModule',
      },
      {
        pattern: /`ConfigModule\.forRootAsync\(\.\.\.\)`[^.\n]*(?:제공합니다|지원합니다|사용할 수 있습니다)/u,
        message: 'must not claim that ConfigModule provides forRootAsync',
      },
      {
        pattern:
          /설정\s*검증(?:에는|에)[^.\n]*비동기\s+Standard Schema[^.\n]*(?:사용합니다|사용하세요|허용합니다|지원합니다)/u,
        message: 'must not allow asynchronous Standard Schema validation',
      },
    ],
  },
];

function failConfigServiceCallShape(methodName, detail) {
  throw new Error(
    `Platform consistency governance check failed: ${configServiceSourcePath} ConfigService.${methodName} ${detail}.`,
  );
}

/**
 * Structurally proves that `ConfigService.get` and `getOrThrow` each expose exactly one call
 * signature taking exactly one required `key` parameter, independent of generic nesting and
 * formatting. Overloads, options parameters, and default-value parameters are all rejected.
 */
/**
 * Builds a single-file program for the service source. Relative specifiers are mapped directly from
 * their emitted `.js` form to the authored `.ts` file so the sibling config types resolve without a
 * package.json probe; bare specifiers stay unresolved because no guarded signature depends on them.
 */
function createConfigServiceProgram(sourceText) {
  const absoluteServicePath = resolve(repoRoot, configServiceSourcePath);
  const host = ts.createCompilerHost(configServiceProgramOptions, true);
  const readSourceFile = host.getSourceFile.bind(host);

  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    if (resolve(fileName) === absoluteServicePath) {
      return ts.createSourceFile(fileName, sourceText, languageVersion, true, ts.ScriptKind.TS);
    }

    if (fileName.endsWith('.d.ts')) {
      const cached = defaultLibrarySourceCache.get(fileName);

      if (cached !== undefined) {
        return cached;
      }

      const parsed = readSourceFile(fileName, languageVersion, onError, shouldCreate);

      if (parsed !== undefined) {
        defaultLibrarySourceCache.set(fileName, parsed);
      }

      return parsed;
    }

    return readSourceFile(fileName, languageVersion, onError, shouldCreate);
  };

  host.resolveModuleNames = (moduleNames, containingFile) =>
    moduleNames.map((moduleName) => {
      if (!moduleName.startsWith('.')) {
        return undefined;
      }

      return {
        resolvedFileName: join(dirname(containingFile), moduleName.replace(/\.js$/u, '.ts')),
        extension: ts.Extension.Ts,
        isExternalLibraryImport: false,
      };
    });

  const program = ts.createProgram([absoluteServicePath], configServiceProgramOptions, host);

  return { program, sourceFile: program.getSourceFile(absoluteServicePath) };
}

/**
 * Classifies a resolved return type as undefined-like. `void` and `undefined` both describe an
 * absent value, and union constituents are inspected so parentheses, aliases, and ordering cannot
 * change the verdict.
 */
function describeReturnType(checker, signature) {
  const returnType = checker.getReturnTypeOfSignature(signature);
  const constituents = returnType.isUnion() ? returnType.types : [returnType];
  const undefinedLike = ts.TypeFlags.Undefined | ts.TypeFlags.Void;

  return {
    text: checker.typeToString(returnType),
    // An unresolved return type collapses to `any`, which would silently read as "not optional".
    // Treat it as unusable evidence so the guard fails closed instead of passing on a widened API.
    isUnresolved: constituents.some((constituent) => (constituent.flags & ts.TypeFlags.Any) !== 0),
    isUndefinedLike: constituents.some((constituent) => (constituent.flags & undefinedLike) !== 0),
  };
}

function enforceConfigServiceSingleKeyCallShape(sourceText) {
  const { program, sourceFile } = createConfigServiceProgram(sourceText);
  const checker = program.getTypeChecker();
  const classDeclaration = sourceFile?.statements.find(
    (statement) => ts.isClassDeclaration(statement) && statement.name?.text === 'ConfigService',
  );

  if (classDeclaration === undefined) {
    throw new Error(
      `Platform consistency governance check failed: ${configServiceSourcePath} must declare the ConfigService class.`,
    );
  }

  const classSymbol = checker.getSymbolAtLocation(classDeclaration.name);

  if (classSymbol === undefined) {
    throw new Error(
      `Platform consistency governance check failed: ${configServiceSourcePath} must resolve the ConfigService symbol.`,
    );
  }

  // The declared type of the merged symbol carries every effective member, including those added by
  // a declaration-merged `interface ConfigService`, which a class-body scan would never observe.
  const instanceType = checker.getDeclaredTypeOfSymbol(classSymbol);

  for (const { methodName, resolvesToOptional } of singleKeyCallShapes) {
    const property = checker.getPropertyOfType(instanceType, methodName);

    if (property === undefined) {
      failConfigServiceCallShape(methodName, 'must remain a public member of ConfigService');
    }

    const signatures = checker.getTypeOfSymbolAtLocation(property, classDeclaration).getCallSignatures();

    if (signatures.length !== 1) {
      failConfigServiceCallShape(methodName, `must expose exactly one call signature, found ${signatures.length}`);
    }

    const [signature] = signatures;
    const parameters = signature.getParameters();

    if (parameters.length !== 1) {
      failConfigServiceCallShape(methodName, `must accept exactly one parameter, found ${parameters.length}`);
    }

    const [parameter] = parameters;
    const [parameterDeclaration] = parameter.getDeclarations() ?? [];

    if (
      parameter.getName() !== 'key' ||
      parameterDeclaration === undefined ||
      !ts.isParameter(parameterDeclaration) ||
      parameterDeclaration.questionToken !== undefined ||
      parameterDeclaration.initializer !== undefined ||
      parameterDeclaration.dotDotDotToken !== undefined
    ) {
      failConfigServiceCallShape(methodName, 'must accept exactly one required "key" parameter');
    }

    const returnType = describeReturnType(checker, signature);

    if (returnType.isUnresolved) {
      failConfigServiceCallShape(methodName, `must declare a resolvable return type, found "${returnType.text}"`);
    }

    if (returnType.isUndefinedLike !== resolvesToOptional) {
      failConfigServiceCallShape(
        methodName,
        `must ${resolvesToOptional ? 'include' : 'exclude'} an undefined-like return type, found "${returnType.text}"`,
      );
    }
  }
}

const bootstrapRecipes = [
  ['docs/getting-started/migrate-from-nestjs.md', 'moduleOptions', 'validatedConfig.http.port'],
  ['docs/getting-started/migrate-from-nestjs.ko.md', 'moduleOptions', 'validatedConfig.http.port'],
  ['docs/guides/config-bootstrap.md', 'configRegistration', 'validatedConfig.PORT'],
  ['docs/guides/config-bootstrap.ko.md', 'configRegistration', 'validatedConfig.PORT'],
];

function failRecipe(relativePath, code) {
  throw Object.assign(new Error(`${code}: ${relativePath}`), { code, relativePath });
}

function unwrapRecipeExpression(node) {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) {
    node = node.expression;
  }
  return node;
}

function recipePath(node) {
  node = unwrapRecipeExpression(node);
  if (node && ts.isIdentifier(node)) {
    return node.text;
  }
  if (node && ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
    return `${recipePath(node.expression)}.${node.name.text}`;
  }
  return undefined;
}

function recipeCall(node, name) {
  node = unwrapRecipeExpression(node);
  return node && ts.isCallExpression(node) && !node.questionDotToken && recipePath(node.expression) === name
    ? node
    : undefined;
}

function recipeNodes(source, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) {
      matches.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return matches;
}

function uniqueRecipeNode(matches, relativePath, code) {
  if (matches.length !== 1) {
    failRecipe(relativePath, code);
  }
  return matches[0];
}

function recipeVariable(source, name, relativePath, code) {
  return uniqueRecipeNode(
    source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .filter((declaration) => recipePath(declaration.name) === name),
    relativePath,
    code,
  );
}

// Spreads, computed keys and duplicate properties make first-member comparisons unsound.
function recipeProperties(node, relativePath, code) {
  node = unwrapRecipeExpression(node);
  if (!node || !ts.isObjectLiteralExpression(node)) {
    failRecipe(relativePath, code);
  }
  const properties = new Map();
  for (const property of node.properties) {
    if (
      !(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) ||
      !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
      properties.has(property.name.text)
    ) {
      failRecipe(relativePath, code);
    }
    properties.set(
      property.name.text,
      unwrapRecipeExpression(ts.isPropertyAssignment(property) ? property.initializer : property.name),
    );
  }
  return properties;
}

function enforceBootstrapRecipe(relativePath, markdown, optionsName, portPath) {
  const fences = [...markdown.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```\s*$/gmu)].map((match) =>
    ts.createSourceFile(relativePath, match[1], ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
  );
  // The preload plus AppModule distinguishes the complete recipe from schema-extension examples.
  // Neither headings nor expected code copied into comments can act as anchors.
  const source = uniqueRecipeNode(
    fences.filter(
      (fence) =>
        fence.statements.some((node) => ts.isClassDeclaration(node) && node.name?.text === 'AppModule') &&
        recipeNodes(fence, (node) => recipeCall(node, 'ConfigModule.load') !== undefined).length > 0,
    ),
    relativePath,
    'CONFIG_RECIPE_ANCHOR',
  );
  if (source.parseDiagnostics.length > 0) {
    failRecipe(relativePath, 'CONFIG_RECIPE_SYNTAX');
  }
  const preload = recipeCall(
    recipeVariable(source, 'validatedConfig', relativePath, 'CONFIG_RECIPE_PRELOAD').initializer,
    'ConfigModule.load',
  );
  if (!preload || preload.arguments.length !== 1 || recipePath(preload.arguments[0]) !== 'configSources') {
    failRecipe(relativePath, 'CONFIG_RECIPE_PRELOAD');
  }
  const inputs = recipeProperties(
    recipeVariable(source, 'configSources', relativePath, 'CONFIG_RECIPE_PRELOAD').initializer,
    relativePath,
    'CONFIG_RECIPE_PRELOAD',
  );
  if (recipePath(inputs.get('schema')) !== 'ConfigSchema') {
    failRecipe(relativePath, 'CONFIG_RECIPE_PRELOAD');
  }
  if (optionsName === 'moduleOptions') {
    const defaults = unwrapRecipeExpression(
      recipeVariable(source, 'namespacedDefaults', relativePath, 'CONFIG_RECIPE_PRELOAD').initializer,
    );
    if (
      !defaults ||
      !ts.isAwaitExpression(defaults) ||
      !recipeCall(defaults.expression, 'loadNamespacedConfig') ||
      recipePath(inputs.get('defaults')) !== 'namespacedDefaults'
    ) {
      failRecipe(relativePath, 'CONFIG_RECIPE_PRELOAD');
    }
  }

  const binding = recipeVariable(source, optionsName, relativePath, 'CONFIG_RECIPE_REGISTRATION');
  const chapterRegistration =
    optionsName === 'configRegistration' ? recipeCall(binding.initializer, 'ConfigModule.forRoot') : undefined;
  if (optionsName === 'configRegistration' && (!chapterRegistration || chapterRegistration.arguments.length !== 1)) {
    failRecipe(relativePath, 'CONFIG_RECIPE_REGISTRATION');
  }
  const options = recipeProperties(
    chapterRegistration ? chapterRegistration.arguments[0] : binding.initializer,
    relativePath,
    'CONFIG_RECIPE_REGISTRATION',
  );
  if (options.has('schema')) {
    failRecipe(relativePath, 'CONFIG_RECIPE_REVALIDATION');
  }
  if (options.has('envFile') || options.has('envFilePath')) {
    failRecipe(relativePath, 'CONFIG_RECIPE_LEGACY_ENV_INPUT');
  }
  const envFiles = options.get('envFilePaths');
  if (!envFiles || !ts.isArrayLiteralExpression(envFiles) || envFiles.elements.length !== 0) {
    failRecipe(relativePath, 'CONFIG_RECIPE_ENV_FILES');
  }
  if (
    recipePath(options.get('runtimeOverrides')) !== 'validatedConfig' ||
    options.has('defaults') ||
    options.has('processEnv')
  ) {
    failRecipe(relativePath, 'CONFIG_RECIPE_SNAPSHOT_SOURCE');
  }

  const appModule = uniqueRecipeNode(
    source.statements.filter((node) => ts.isClassDeclaration(node) && node.name?.text === 'AppModule'),
    relativePath,
    'CONFIG_RECIPE_REGISTRATION',
  );
  const decorator = uniqueRecipeNode(
    (ts.getDecorators(appModule) ?? []).map((node) => recipeCall(node.expression, 'Module')).filter(Boolean),
    relativePath,
    'CONFIG_RECIPE_REGISTRATION',
  );
  const imports = recipeProperties(decorator.arguments[0], relativePath, 'CONFIG_RECIPE_REGISTRATION').get('imports');
  if (chapterRegistration) {
    if (
      !imports ||
      !ts.isArrayLiteralExpression(imports) ||
      imports.elements.length !== 1 ||
      recipePath(imports.elements[0]) !== optionsName
    ) {
      failRecipe(relativePath, 'CONFIG_RECIPE_REGISTRATION');
    }
  } else {
    const registration = uniqueRecipeNode(
      imports && ts.isArrayLiteralExpression(imports)
        ? imports.elements.map((node) => recipeCall(node, 'ConfigModule.forRoot')).filter(Boolean)
        : [],
      relativePath,
      'CONFIG_RECIPE_REGISTRATION',
    );
    if (registration.arguments.length !== 1 || recipePath(registration.arguments[0]) !== optionsName) {
      failRecipe(relativePath, 'CONFIG_RECIPE_REGISTRATION');
    }
  }

  // Chapter HTTP bootstrap is a separate file fence importing the exported snapshot.
  const adapterSource =
    optionsName === 'moduleOptions'
      ? source
      : uniqueRecipeNode(
          fences.filter((fence) =>
            fence.statements.some(
              (node) =>
                ts.isImportDeclaration(node) &&
                ts.isStringLiteral(node.moduleSpecifier) &&
                node.moduleSpecifier.text === './app.module' &&
                node.importClause?.namedBindings &&
                ts.isNamedImports(node.importClause.namedBindings) &&
                ['AppModule', 'validatedConfig'].every((name) =>
                  node.importClause.namedBindings.elements.some(
                    (binding) => binding.name.text === name && (binding.propertyName?.text ?? name) === name,
                  ),
                ),
            ),
          ),
          relativePath,
          'CONFIG_RECIPE_ADAPTER_SNAPSHOT',
        );
  if (adapterSource.parseDiagnostics.length > 0) {
    failRecipe(relativePath, 'CONFIG_RECIPE_SYNTAX');
  }
  const application = uniqueRecipeNode(
    recipeNodes(adapterSource, (node) => recipeCall(node, 'FluoFactory.create') !== undefined),
    relativePath,
    'CONFIG_RECIPE_ADAPTER_SNAPSHOT',
  );
  const applicationOptions = recipeProperties(application.arguments[1], relativePath, 'CONFIG_RECIPE_ADAPTER_SNAPSHOT');
  let adapter = applicationOptions.get('adapter');
  if (optionsName === 'moduleOptions' && recipePath(adapter) === 'adapter') {
    adapter = recipeVariable(source, 'adapter', relativePath, 'CONFIG_RECIPE_ADAPTER_SNAPSHOT').initializer;
  }
  const adapterCall = recipeCall(adapter, 'FastifyHttpApplicationAdapter.create');
  if (recipePath(application.arguments[0]) !== 'AppModule' || !adapterCall || adapterCall.arguments.length !== 1) {
    failRecipe(relativePath, 'CONFIG_RECIPE_ADAPTER_SNAPSHOT');
  }
  const adapterOptions = recipeProperties(adapterCall.arguments[0], relativePath, 'CONFIG_RECIPE_ADAPTER_SNAPSHOT');
  if (recipePath(adapterOptions.get('port')) !== portPath) {
    failRecipe(relativePath, 'CONFIG_RECIPE_ADAPTER_SNAPSHOT');
  }
}

function enforceMigrationSemantics(relativePath, markdown) {
  const section = markdown
    .replace(/<!--[\s\S]*?-->/gu, '')
    .match(/^### NestJS Config[^\n]*\n([\s\S]*?)(?=^### |(?![\s\S]))/mu)?.[1];
  if (section === undefined) {
    failRecipe(relativePath, 'CONFIG_MIGRATION_SEMANTICS');
  }
  const prose = section
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/^```[\s\S]*?^```\s*$/gmu, '')
    .replace(/`|\*\*|__/gu, '')
    .replace(/\s+/gu, ' ');
  const sentences = prose.split(/(?<=[.!?;])\s+/u);
  const ko = relativePath.endsWith('.ko.md');
  const requirements = ko
    ? [
        [/envFilePaths/u, /명시/u, /우선/u, /낮은.*높은/u],
        [/\[\].*항상.*파일.*(?:해제|비활성)(?:한|합|화한|화합)/u],
        [
          /생략/u,
          /<cwd>\/\.env/u,
          /cwd.*(?:명시했거나|명시한 경우 또는)/u,
          /watch:\s*true(?:이거나|인 경우 또는)/u,
          /defaults.*processEnv.*runtimeOverrides.*모두.*(?:전달하지|없)/u,
          /때만/u,
        ],
        [/in-memory-only/u, /\.env/u, /(?:읽지|사용하지)/u],
        [
          /모든.*(?:source|소스).*(?:병합|merge).*(?:뒤|후).*동기.*Standard Schema/u,
          /(?:한 번|1회)/u,
          /(?:검증|validation)/u,
        ],
        [/preload/iu, /(?:한 번|1회)/u, /adapter.*(?:생성|구성).*전/iu],
        [/registration/iu, /snapshot/u, /(?:다시|재).*읽.*않/u, /schema.*(?:다시|재).*전달.*않/u],
        [/하나.*ConfigModule\.forRoot/u, /ConfigService/u, /CONFIG_RELOADER/u],
        [/standalone/iu, /ConfigReloadManager\.create/u],
        [/watch/iu, /module shutdown/u, /(?:소유|owned)/u, /manager/u],
        [/reload/u, /(?:별도|두 번째).*(?:등록|registration).*않/u, /service identity.*유지/u],
      ]
    : [
        [/explicit.*envFilePaths/iu, /precedence/iu, /lowest.*highest/iu],
        [/\[\]\s+always disables? file/iu],
        [
          /omitted/iu,
          /<cwd>\/\.env/u,
          /only/iu,
          /explicit\s+cwd(?:,\s*|\s+or\s+)watch:\s*true,?\s*or/iu,
          /no explicit.*defaults.*processEnv.*runtimeOverrides/iu,
        ],
        [/in-memory-only/iu, /\.env/u, /(?:does not|never|without).*read|not.*use/iu],
        [
          /all.*sources.*merged before.*synchronous Standard Schema|synchronous Standard Schema.*after.*all.*sources.*merged/iu,
          /once/iu,
        ],
        [/preload/iu, /once/iu, /before.*adapter.*creat/iu],
        [/registration/iu, /snapshot/iu, /without rereading files/iu],
        [/(?:without|nor).*schema/iu],
        [/single.*ConfigModule\.forRoot/u, /ConfigService/u, /CONFIG_RELOADER/u],
        [/standalone/iu, /ConfigReloadManager\.create/u],
        [/watch/iu, /module shutdown/iu, /owned manager/iu],
        [/reload/iu, /(?:no|without).*second.*registration/iu, /preserv.*service identity/iu],
      ];
  for (const patterns of requirements) {
    if (!sentences.some((sentence) => patterns.every((pattern) => pattern.test(sentence)))) {
      throw Object.assign(
        new Error(`CONFIG_MIGRATION_SEMANTICS: ${relativePath} is missing a clause for ${patterns.join(', ')}.`),
        { code: 'CONFIG_MIGRATION_SEMANTICS', relativePath },
      );
    }
  }
  // A correct clause elsewhere must not conceal a reversed selection or ownership rule.
  const deniedOwnership = ko
    ? /watch.*module shutdown.*책임이 아니/iu
    : /watch.*module shutdown.*(?:not|never).*owned manager/iu;
  const reversedFiles = ko
    ? /\[\].*파일.*(?:해제|비활성화)하지 않|cwd를 명시했고.*watch:|watch:\s*true이고/u
    : /\[\].*(?:not|never).*disable.*file|explicit cwd,? and watch:|watch:\s*true,? and no explicit/iu;
  if (sentences.some((sentence) => deniedOwnership.test(sentence) || reversedFiles.test(sentence))) {
    failRecipe(relativePath, 'CONFIG_MIGRATION_SEMANTICS');
  }
  const contradictions = ko
    ? [
        /생략.*(?:항상|무조건).*\.env.*읽/u,
        /\[\].*(?:파일.*활성|파일을 읽)/u,
        /(?:낮은.*높은.*아니|높은 우선순위에서 낮은)/u,
        /(?:schema|스키마).*(?:다시|재).*전달합니다/u,
        /(?:별도|두 번째).*reload.*(?:등록합니다|필요합니다)/u,
        /reload.*service identity.*(?:교체|변경)/u,
        /reload.*(?:검증|validation).*생략/u,
      ]
    : [
        /omitted.*(?:always|unconditionally).*\.env/iu,
        /\[\].*(?:enables? file|reads? files?)/iu,
        /highest to lowest/iu,
        /(?:pass|supply).*schema again/iu,
        /(?:register|requires?).*(?:second|separate).*reload/iu,
        /reload.*replac.*service identity/iu,
        /reload.*(?:never validates?|skips? validation)/iu,
      ];
  if (
    sentences.some(
      (sentence) =>
        contradictions.some((pattern) => pattern.test(sentence)) &&
        !(ko ? /않|아니/u : /\b(?:not|without|no)\b/iu).test(sentence),
    )
  ) {
    failRecipe(relativePath, 'CONFIG_MIGRATION_SEMANTICS');
  }
}

export function enforceConfigNestjsMigrationDocs(readText = readGovernanceText) {
  enforceConfigServiceSingleKeyCallShape(readText(configServiceSourcePath));

  for (const [relativePath, requiredMarkers] of requirements) {
    const content = readText(relativePath);
    const missingMarkers = requiredMarkers.filter((marker) => {
      const owner =
        marker.startsWith('../../') && readText === readGovernanceText ? readRepositoryText(relativePath) : content;
      return !owner.includes(marker);
    });

    if (missingMarkers.length > 0) {
      throw new Error(
        `Platform consistency governance check failed: ${relativePath} must keep the @nestjs/config migration boundary synchronized; missing: ${missingMarkers.join(', ')}.`,
      );
    }
  }

  for (const [relativePath, optionsName, portPath] of bootstrapRecipes) {
    enforceBootstrapRecipe(relativePath, readText(relativePath), optionsName, portPath);
    if (optionsName === 'moduleOptions') {
      enforceMigrationSemantics(relativePath, readText(relativePath));
    }
  }

  for (const { relativePath, required, forbidden } of semanticRequirements) {
    const content = readText(relativePath);

    for (const { pattern, message } of required) {
      if (!pattern.test(content)) {
        throw new Error(`Platform consistency governance check failed: ${relativePath} ${message}.`);
      }
    }

    for (const { pattern, message } of forbidden) {
      if (pattern.test(content)) {
        throw new Error(`Platform consistency governance check failed: ${relativePath} ${message}.`);
      }
    }
  }
}
