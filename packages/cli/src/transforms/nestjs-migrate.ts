import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, posix, resolve } from 'node:path';

import ts from 'typescript';

/**
 * Provides the migration transforms value.
 */
export const MIGRATION_TRANSFORMS = ['imports', 'injectable', 'scope', 'bootstrap', 'testing', 'tsconfig'] as const;

/**
 * Defines the migration transform kind type.
 */
export type MigrationTransformKind = (typeof MIGRATION_TRANSFORMS)[number];

type BootstrapPlatform = 'express';

type ImportBinding = {
  imported: string;
  isTypeOnly: boolean;
  local: string;
};

/**
 * Provides the warning categories value.
 */
export const WARNING_CATEGORIES = [
  'inject-token',
  'inject-token-unsupported',
  'request-dto',
  'pipe-converter',
  'bootstrap-unsupported',
  'testing-unsupported',
  'import-unsupported',
  'injectable-options',
  'tsconfig-parse',
  'bootstrap-port',
] as const;

/**
 * Defines the warning category type.
 */
export type WarningCategory = (typeof WARNING_CATEGORIES)[number];

/**
 * Defines the migration warning type.
 */
export type MigrationWarning = {
  category: WarningCategory;
  filePath: string;
  line: number;
  message: string;
};

const WARNING_CATEGORY_LABEL: Record<WarningCategory, string> = {
  'inject-token': 'DI token migration (@Inject)',
  'inject-token-unsupported': 'Unsupported constructor injection',
  'request-dto': 'Request DTO migration (handler parameter decorators)',
  'pipe-converter': 'Pipe/converter migration',
  'bootstrap-unsupported': 'Unsupported bootstrap variant',
  'testing-unsupported': 'Unsupported testing pattern',
  'import-unsupported': 'Unsupported import form',
  'injectable-options': '@Injectable options removed',
  'tsconfig-parse': 'tsconfig parse failure',
  'bootstrap-port': 'Bootstrap port folding issue',
};

/**
 * Get warning category label.
 *
 * @param category The category.
 * @returns The get warning category label result.
 */
export function getWarningCategoryLabel(category: WarningCategory): string {
  return WARNING_CATEGORY_LABEL[category];
}

/**
 * Group warnings by category.
 *
 * @param warnings The warnings.
 * @returns The group warnings by category result.
 */
export function groupWarningsByCategory(warnings: MigrationWarning[]): Map<WarningCategory, MigrationWarning[]> {
  const groups = new Map<WarningCategory, MigrationWarning[]>();
  for (const warning of warnings) {
    const existing = groups.get(warning.category) ?? [];
    existing.push(warning);
    groups.set(warning.category, existing);
  }

  return groups;
}

/**
 * Defines the file migration result type.
 */
export type FileMigrationResult = {
  appliedTransforms: MigrationTransformKind[];
  changed: boolean;
  filePath: string;
  warnings: MigrationWarning[];
};

/**
 * Defines the migration report type.
 */
export type MigrationReport = {
  apply: boolean;
  changedFiles: number;
  scannedFiles: number;
  warningCount: number;
  fileResults: FileMigrationResult[];
};

/**
 * Defines the run nest js migration options type.
 */
export type RunNestJsMigrationOptions = {
  apply: boolean;
  bootstrapPlatform?: BootstrapPlatform;
  enabledTransforms: ReadonlySet<MigrationTransformKind>;
  targetPath: string;
};

const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

const NEST_COMMON_TO_FLUO: Record<string, '@fluojs/core' | '@fluojs/http'> = {
  Body: '@fluojs/http',
  ConflictException: '@fluojs/http',
  Controller: '@fluojs/http',
  Delete: '@fluojs/http',
  ForbiddenException: '@fluojs/http',
  Get: '@fluojs/http',
  Header: '@fluojs/http',
  Headers: '@fluojs/http',
  HttpCode: '@fluojs/http',
  HttpException: '@fluojs/http',
  Inject: '@fluojs/core',
  Module: '@fluojs/core',
  NotFoundException: '@fluojs/http',
  Param: '@fluojs/http',
  Patch: '@fluojs/http',
  Post: '@fluojs/http',
  Put: '@fluojs/http',
  Query: '@fluojs/http',
  Req: '@fluojs/http',
  Res: '@fluojs/http',
  Scope: '@fluojs/core',
  UnauthorizedException: '@fluojs/http',
  UseGuards: '@fluojs/http',
  UseInterceptors: '@fluojs/http',
};

const MAPPED_TYPE_HELPERS = new Set(['IntersectionType', 'OmitType', 'PartialType', 'PickType']);
const NEST_MAPPED_TYPES_SPECIFIER = '@nestjs/mapped-types';
const NEST_SWAGGER_SPECIFIER = '@nestjs/swagger';
const FLUO_MAPPED_TYPES_SPECIFIER = '@fluojs/validation/mapped-types';

const REQUEST_DTO_DECORATORS = new Set(['Body', 'Param', 'Query']);

const TRANSFORM_KIND_LABEL: Record<MigrationTransformKind, string> = {
  bootstrap: 'bootstrap rewrite',
  injectable: '@Injectable removal',
  imports: 'import rewriting',
  scope: 'scope mapping',
  testing: 'testing rewrite',
  tsconfig: 'tsconfig rewrite',
};

function parseSource(source: string, filePath: string): ts.SourceFile {
  return ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function buildWarning(
  filePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  category: WarningCategory,
  message: string,
): MigrationWarning {
  const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  return { category, filePath, line, message };
}

function getImportBindings(importDeclaration: ts.ImportDeclaration): ImportBinding[] {
  const importClause = importDeclaration.importClause;
  if (!importClause?.namedBindings || !ts.isNamedImports(importClause.namedBindings)) {
    return [];
  }

  return importClause.namedBindings.elements.map((element) => ({
    imported: (element.propertyName ?? element.name).text,
    isTypeOnly: importClause.isTypeOnly || element.isTypeOnly,
    local: element.name.text,
  }));
}

function createImportSpecifier(binding: ImportBinding): ts.ImportSpecifier {
  if (binding.imported === binding.local) {
    return ts.factory.createImportSpecifier(binding.isTypeOnly, undefined, ts.factory.createIdentifier(binding.local));
  }

  return ts.factory.createImportSpecifier(
    binding.isTypeOnly,
    ts.factory.createIdentifier(binding.imported),
    ts.factory.createIdentifier(binding.local),
  );
}

function toBindingKey(binding: ImportBinding): string {
  return `${binding.imported}::${binding.local}`;
}

function updateNamedImports(
  importDeclaration: ts.ImportDeclaration,
  bindings: ImportBinding[],
): ts.ImportDeclaration | undefined {
  const importClause = importDeclaration.importClause;
  if (!importClause?.namedBindings || !ts.isNamedImports(importClause.namedBindings)) {
    return importDeclaration;
  }

  if (bindings.length === 0 && !importClause.name) {
    return undefined;
  }

  const isTypeOnlyClause = !importClause.name && bindings.length > 0 && bindings.every((binding) => binding.isTypeOnly);
  const updatedClause = ts.factory.updateImportClause(
    importClause,
    isTypeOnlyClause,
    importClause.name,
    bindings.length > 0
      ? ts.factory.createNamedImports(
          bindings.map((binding) =>
            createImportSpecifier({ ...binding, isTypeOnly: isTypeOnlyClause ? false : binding.isTypeOnly }),
          ),
        )
      : undefined,
  );

  return ts.factory.updateImportDeclaration(
    importDeclaration,
    importDeclaration.modifiers,
    updatedClause,
    importDeclaration.moduleSpecifier,
    importDeclaration.attributes,
  );
}

function mergeNamedImport(
  statements: ts.Statement[],
  moduleSpecifier: string,
  newBindings: ImportBinding[],
  preserveTypeOnlyImport = false,
): ts.Statement[] {
  if (newBindings.length === 0) {
    return statements;
  }

  let merged = false;
  const updated = statements.map((statement) => {
    if (
      merged ||
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== moduleSpecifier ||
      (preserveTypeOnlyImport && statement.importClause?.isTypeOnly)
    ) {
      return statement;
    }

    if (!statement.importClause?.namedBindings || !ts.isNamedImports(statement.importClause.namedBindings)) {
      return statement;
    }

    const bindings = new Map<string, ImportBinding>();
    for (const binding of getImportBindings(statement)) {
      bindings.set(toBindingKey(binding), binding);
    }

    for (const binding of newBindings) {
      const existing = bindings.get(toBindingKey(binding));
      if (!existing || !binding.isTypeOnly) {
        bindings.set(toBindingKey(binding), binding);
      }
    }

    merged = true;
    const mergedBindings = [...bindings.values()].sort((left, right) => left.local.localeCompare(right.local));
    return updateNamedImports(statement, mergedBindings) ?? statement;
  });

  if (merged) {
    return updated;
  }

  const bindings = [...newBindings].sort((left, right) => left.local.localeCompare(right.local));
  const isTypeOnlyClause = bindings.every((binding) => binding.isTypeOnly);
  const importDeclaration = ts.factory.createImportDeclaration(
    undefined,
    ts.factory.createImportClause(
      isTypeOnlyClause,
      undefined,
      ts.factory.createNamedImports(
        bindings.map((binding) =>
          createImportSpecifier({ ...binding, isTypeOnly: isTypeOnlyClause ? false : binding.isTypeOnly }),
        ),
      ),
    ),
    ts.factory.createStringLiteral(moduleSpecifier),
  );

  const importIndexes = updated
    .map((statement, index) => ({ index, isImport: ts.isImportDeclaration(statement) }))
    .filter((entry) => entry.isImport)
    .map((entry) => entry.index);

  if (importIndexes.length === 0) {
    return [importDeclaration, ...updated];
  }

  const insertIndex = importIndexes[importIndexes.length - 1] + 1;
  return [...updated.slice(0, insertIndex), importDeclaration, ...updated.slice(insertIndex)];
}

function printSourceFile(sourceFile: ts.SourceFile, statements: ts.Statement[]): string {
  const updated = ts.factory.updateSourceFile(sourceFile, statements);
  return printer.printFile(updated);
}

function removeImportBinding(
  source: string,
  sourceFilePath: string,
  moduleSpecifier: string,
  importedName: string,
): { changed: boolean; source: string } {
  const sourceFile = parseSource(source, sourceFilePath);
  let changed = false;
  const statements: ts.Statement[] = [];

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== moduleSpecifier
    ) {
      statements.push(statement);
      continue;
    }

    const bindings = getImportBindings(statement);
    if (bindings.length === 0) {
      statements.push(statement);
      continue;
    }

    const filtered = bindings.filter((binding) => binding.imported !== importedName);
    if (filtered.length !== bindings.length) {
      changed = true;
    }

    const updated = updateNamedImports(statement, filtered);
    if (updated) {
      statements.push(updated);
    }
  }

  if (!changed) {
    return { changed: false, source };
  }

  return {
    changed: true,
    source: printSourceFile(sourceFile, statements),
  };
}

function removeNestFactoryValueImports(source: string, sourceFilePath: string): { changed: boolean; source: string } {
  const sourceFile = parseSource(source, sourceFilePath);
  let changed = false;
  const statements: ts.Statement[] = [];

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@nestjs/core'
    ) {
      statements.push(statement);
      continue;
    }

    const bindings = getImportBindings(statement);
    const filtered = bindings.filter((binding) => binding.imported !== 'NestFactory' || binding.isTypeOnly);
    if (filtered.length !== bindings.length) {
      changed = true;
    }

    const updated = updateNamedImports(statement, filtered);
    if (updated) {
      statements.push(updated);
    }
  }

  if (!changed) {
    return { changed: false, source };
  }

  return {
    changed: true,
    source: printSourceFile(sourceFile, statements),
  };
}

function rewriteImports(
  source: string,
  filePath: string,
  allowedNestImports?: ReadonlySet<string>,
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  const sourceFile = parseSource(source, filePath);
  const warnings: MigrationWarning[] = [];
  const additions = new Map<string, ImportBinding[]>();
  const statements: ts.Statement[] = [];
  const hasNestInjectParameter = hasNestInjectParameterDecorator(sourceFile, getNestInjectLocalNames(sourceFile));
  let touched = false;

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      statements.push(statement);
      continue;
    }

    const moduleSpecifier = statement.moduleSpecifier.text;
    const isNestCommonImport = moduleSpecifier === '@nestjs/common';
    const isNestMappedTypesImport = moduleSpecifier === NEST_MAPPED_TYPES_SPECIFIER;
    const isNestSwaggerImport = moduleSpecifier === NEST_SWAGGER_SPECIFIER;

    if (!isNestCommonImport && !isNestMappedTypesImport && !isNestSwaggerImport) {
      statements.push(statement);
      continue;
    }

    const importClause = statement.importClause;
    if (!importClause?.namedBindings || !ts.isNamedImports(importClause.namedBindings)) {
      warnings.push(
        buildWarning(
          filePath,
          sourceFile,
          statement,
          'import-unsupported',
          'Unsupported Nest import form detected. Review this import manually.',
        ),
      );
      statements.push(statement);
      continue;
    }

    const remaining: ImportBinding[] = [];

    for (const binding of getImportBindings(statement)) {
      if (isNestMappedTypesImport || isNestSwaggerImport) {
        if (!MAPPED_TYPE_HELPERS.has(binding.imported)) {
          remaining.push(binding);
          continue;
        }

        touched = true;
        const moduleBindings = additions.get(FLUO_MAPPED_TYPES_SPECIFIER) ?? [];
        moduleBindings.push(binding);
        additions.set(FLUO_MAPPED_TYPES_SPECIFIER, moduleBindings);
        continue;
      }

      if (binding.isTypeOnly && allowedNestImports) {
        remaining.push(binding);
        continue;
      }

      if (allowedNestImports && !allowedNestImports.has(binding.imported)) {
        remaining.push(binding);
        continue;
      }

      if (binding.imported === 'Inject' && hasNestInjectParameter) {
        remaining.push(binding);
        continue;
      }

      const targetModule = NEST_COMMON_TO_FLUO[binding.imported];
      if (!targetModule) {
        remaining.push(binding);
        continue;
      }

      touched = true;
      const moduleBindings = additions.get(targetModule) ?? [];
      moduleBindings.push({ imported: binding.imported, isTypeOnly: binding.isTypeOnly, local: binding.local });
      additions.set(targetModule, moduleBindings);
    }

    const updated = updateNamedImports(statement, remaining);
    if (updated) {
      statements.push(updated);
    }
  }

  if (!touched) {
    return {
      changed: false,
      source,
      warnings,
    };
  }

  let nextStatements = statements;
  for (const [moduleSpecifier, bindings] of additions.entries()) {
    nextStatements = mergeNamedImport(
      nextStatements,
      moduleSpecifier,
      bindings,
      moduleSpecifier !== FLUO_MAPPED_TYPES_SPECIFIER && !!allowedNestImports,
    );
  }

  const nextSource = printSourceFile(sourceFile, nextStatements);
  return {
    changed: nextSource !== source,
    source: nextSource,
    warnings,
  };
}

function isDecoratorNamed(decorator: ts.Decorator, name: string): boolean {
  if (!ts.isCallExpression(decorator.expression)) {
    return false;
  }

  return ts.isIdentifier(decorator.expression.expression) && decorator.expression.expression.text === name;
}

function hasScopeDecorator(modifiers: readonly ts.ModifierLike[] | undefined): boolean {
  if (!modifiers) {
    return false;
  }

  return modifiers.some((modifier) => ts.isDecorator(modifier) && isDecoratorNamed(modifier, 'Scope'));
}

function hasDecoratorNamed(modifiers: readonly ts.ModifierLike[] | undefined, name: string): boolean {
  if (!modifiers) {
    return false;
  }

  return modifiers.some((modifier) => ts.isDecorator(modifier) && isDecoratorNamed(modifier, name));
}

function getNestInjectLocalNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const localNames = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@nestjs/common' ||
      statement.importClause?.isTypeOnly ||
      !statement.importClause?.namedBindings ||
      !ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      continue;
    }

    for (const element of statement.importClause.namedBindings.elements) {
      if (!element.isTypeOnly && (element.propertyName ?? element.name).text === 'Inject') {
        localNames.add(element.name.text);
      }
    }
  }

  return localNames;
}

function getFluoInjectLocalNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const localNames = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@fluojs/core' ||
      statement.importClause?.isTypeOnly ||
      !statement.importClause?.namedBindings ||
      !ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      continue;
    }

    for (const element of statement.importClause.namedBindings.elements) {
      if (!element.isTypeOnly && (element.propertyName ?? element.name).text === 'Inject') {
        localNames.add(element.name.text);
      }
    }
  }

  return localNames;
}

function getFluoInjectNamespaceLocalNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const localNames = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@fluojs/core' ||
      statement.importClause?.isTypeOnly ||
      !statement.importClause?.namedBindings ||
      !ts.isNamespaceImport(statement.importClause.namedBindings)
    ) {
      continue;
    }

    localNames.add(statement.importClause.namedBindings.name.text);
  }

  return localNames;
}

function getNestInjectDecoratorLocalName(decorator: ts.Decorator, localNames: ReadonlySet<string>): string | undefined {
  if (!ts.isCallExpression(decorator.expression) || !ts.isIdentifier(decorator.expression.expression)) {
    return undefined;
  }

  const localName = decorator.expression.expression.text;
  return localNames.has(localName) ? localName : undefined;
}

function hasNestInjectDecorator(
  modifiers: readonly ts.ModifierLike[] | undefined,
  localNames: ReadonlySet<string>,
): boolean {
  if (!modifiers) {
    return false;
  }

  return modifiers.some(
    (modifier) => ts.isDecorator(modifier) && !!getNestInjectDecoratorLocalName(modifier, localNames),
  );
}

function getFluoInjectClassDecorator(
  modifiers: readonly ts.ModifierLike[] | undefined,
  localNames: ReadonlySet<string>,
  namespaceLocalNames: ReadonlySet<string>,
): { decorator: ts.Decorator; expression: ts.CallExpression } | undefined {
  if (!modifiers) {
    return undefined;
  }

  for (const modifier of modifiers) {
    if (!ts.isDecorator(modifier) || !ts.isCallExpression(modifier.expression)) {
      continue;
    }

    const decoratorTarget = modifier.expression.expression;
    if (
      (ts.isIdentifier(decoratorTarget) && localNames.has(decoratorTarget.text)) ||
      (ts.isPropertyAccessExpression(decoratorTarget) &&
        ts.isIdentifier(decoratorTarget.expression) &&
        namespaceLocalNames.has(decoratorTarget.expression.text) &&
        decoratorTarget.name.text === 'Inject')
    ) {
      return { decorator: modifier, expression: modifier.expression };
    }
  }

  return undefined;
}

function hasNestInjectParameterDecorator(sourceFile: ts.SourceFile, localNames: ReadonlySet<string>): boolean {
  let found = false;

  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }

    if (ts.isParameter(node) && hasNestInjectDecorator(node.modifiers, localNames)) {
      found = true;
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return found;
}

function getRuntimeValueNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      (ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isFunctionDeclaration(statement)) &&
      statement.name
    ) {
      names.add(statement.name.text);
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          names.add(declaration.name.text);
        }
      }
    }
  }

  return names;
}

function getCollidingTypeValueNames(
  sourceFile: ts.SourceFile,
  runtimeValueNames: ReadonlySet<string>,
): ReadonlySet<string> {
  const names = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      runtimeValueNames.has(statement.name.text)
    ) {
      names.add(statement.name.text);
    }
  }

  return names;
}

function getTypeOnlyImportNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) {
      continue;
    }

    if (statement.importClause.name && statement.importClause.isTypeOnly) {
      names.add(statement.importClause.name.text);
    }

    if (!statement.importClause.namedBindings || !ts.isNamedImports(statement.importClause.namedBindings)) {
      continue;
    }

    for (const element of statement.importClause.namedBindings.elements) {
      if (statement.importClause.isTypeOnly || element.isTypeOnly) {
        names.add(element.name.text);
      }
    }
  }

  return names;
}

function getInScopeTypeParameterNames(node: ts.Node): ReadonlySet<string> {
  const names = new Set<string>();

  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (!ts.isClassDeclaration(current) && !ts.isFunctionLike(current)) {
      continue;
    }

    for (const typeParameter of current.typeParameters ?? []) {
      names.add(typeParameter.name.text);
    }
  }

  return names;
}

function createInjectionTokenFromType(
  type: ts.TypeNode | undefined,
  runtimeValueNames: ReadonlySet<string>,
  collidingTypeValueNames: ReadonlySet<string>,
  typeOnlyImportNames: ReadonlySet<string>,
  inScopeTypeParameterNames: ReadonlySet<string>,
): ts.Expression | undefined {
  if (
    !type ||
    !ts.isTypeReferenceNode(type) ||
    !ts.isIdentifier(type.typeName) ||
    !runtimeValueNames.has(type.typeName.text) ||
    collidingTypeValueNames.has(type.typeName.text) ||
    typeOnlyImportNames.has(type.typeName.text) ||
    inScopeTypeParameterNames.has(type.typeName.text)
  ) {
    return undefined;
  }

  return ts.factory.createIdentifier(type.typeName.text);
}

function getExistingInjectTokens(expression: ts.CallExpression): readonly ts.Expression[] | undefined {
  if (expression.arguments.length !== 1 || !ts.isArrayLiteralExpression(expression.arguments[0])) {
    return expression.arguments;
  }

  if (expression.arguments[0].elements.some((element) => !ts.isExpression(element))) {
    return undefined;
  }

  return expression.arguments[0].elements.filter(ts.isExpression);
}

function getConstructorInjectionTokens(
  classDeclaration: ts.ClassDeclaration,
  nestInjectLocalNames: ReadonlySet<string>,
  runtimeValueNames: ReadonlySet<string>,
  collidingTypeValueNames: ReadonlySet<string>,
  typeOnlyImportNames: ReadonlySet<string>,
  existingInjectTokens: readonly ts.Expression[] | undefined,
  hasExistingInjectDecorator: boolean,
):
  | { kind: 'none' }
  | { decoratorLocalName: string; kind: 'safe'; tokens: readonly ts.Expression[] }
  | { kind: 'unsafe'; node: ts.Node } {
  const constructorDeclaration = classDeclaration.members.find(
    (member): member is ts.ConstructorDeclaration => ts.isConstructorDeclaration(member) && member.body !== undefined,
  );
  if (!constructorDeclaration) {
    return { kind: 'none' };
  }

  const parameters = constructorDeclaration.parameters;
  const hasInjectParameter = parameters.some((parameter) =>
    hasNestInjectDecorator(parameter.modifiers, nestInjectLocalNames),
  );
  if (!hasInjectParameter) {
    return { kind: 'none' };
  }

  if (hasNestInjectDecorator(classDeclaration.modifiers, nestInjectLocalNames)) {
    return { kind: 'unsafe', node: classDeclaration };
  }

  if (hasExistingInjectDecorator && !existingInjectTokens) {
    return { kind: 'unsafe', node: classDeclaration };
  }

  const tokens: ts.Expression[] = [];
  const inScopeTypeParameterNames = getInScopeTypeParameterNames(classDeclaration);
  let decoratorLocalName: string | undefined;
  for (const [index, parameter] of parameters.entries()) {
    if (
      parameter.dotDotDotToken ||
      parameter.questionToken ||
      parameter.initializer ||
      !ts.isIdentifier(parameter.name)
    ) {
      return { kind: 'unsafe', node: parameter };
    }

    const decorators = parameter.modifiers?.filter(ts.isDecorator) ?? [];
    const injectDecorators = decorators
      .map((decorator) => ({ decorator, localName: getNestInjectDecoratorLocalName(decorator, nestInjectLocalNames) }))
      .filter((entry): entry is { decorator: ts.Decorator; localName: string } => !!entry.localName);
    if (decorators.length !== injectDecorators.length || injectDecorators.length > 1) {
      return { kind: 'unsafe', node: parameter };
    }

    const [injectDecorator] = injectDecorators;
    if (injectDecorator) {
      const expression = injectDecorator.decorator.expression;
      if (!ts.isCallExpression(expression) || expression.arguments.length !== 1) {
        return { kind: 'unsafe', node: parameter };
      }

      const [token] = expression.arguments;
      if (!token) {
        return { kind: 'unsafe', node: parameter };
      }

      tokens.push(token);
      decoratorLocalName ??= injectDecorator.localName;
      continue;
    }

    const existingToken = existingInjectTokens?.[index];
    if (existingToken) {
      tokens.push(existingToken);
      continue;
    }

    const token = createInjectionTokenFromType(
      parameter.type,
      runtimeValueNames,
      collidingTypeValueNames,
      typeOnlyImportNames,
      inScopeTypeParameterNames,
    );
    if (!token) {
      return { kind: 'unsafe', node: parameter };
    }

    tokens.push(token);
  }

  if (!decoratorLocalName) {
    return { kind: 'unsafe', node: constructorDeclaration };
  }

  return { decoratorLocalName, kind: 'safe', tokens };
}

function rewriteConstructorInjectTokens(
  source: string,
  filePath: string,
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  const sourceFile = parseSource(source, filePath);
  const warnings: MigrationWarning[] = [];
  const nestInjectLocalNames = getNestInjectLocalNames(sourceFile);
  const fluoInjectLocalNames = getFluoInjectLocalNames(sourceFile);
  const fluoInjectNamespaceLocalNames = getFluoInjectNamespaceLocalNames(sourceFile);
  const runtimeValueNames = getRuntimeValueNames(sourceFile);
  const collidingTypeValueNames = getCollidingTypeValueNames(sourceFile, runtimeValueNames);
  const typeOnlyImportNames = getTypeOnlyImportNames(sourceFile);
  const safeClasses = new Map<ts.ClassDeclaration, { decoratorLocalName: string; tokens: readonly ts.Expression[] }>();
  let hasUnsafeConstructor = false;

  const inspect = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node)) {
      const existingInjectDecorator = getFluoInjectClassDecorator(
        node.modifiers,
        fluoInjectLocalNames,
        fluoInjectNamespaceLocalNames,
      );
      const existingInjectTokens = existingInjectDecorator
        ? getExistingInjectTokens(existingInjectDecorator.expression)
        : undefined;
      const result = getConstructorInjectionTokens(
        node,
        nestInjectLocalNames,
        runtimeValueNames,
        collidingTypeValueNames,
        typeOnlyImportNames,
        existingInjectTokens,
        !!existingInjectDecorator,
      );
      if (result.kind === 'safe') {
        safeClasses.set(node, result);
      }

      if (result.kind === 'unsafe') {
        hasUnsafeConstructor = true;
        warnings.push(
          buildWarning(
            filePath,
            sourceFile,
            result.node,
            'inject-token-unsupported',
            'Unable to safely convert constructor injection. Keep the NestJS constructor unchanged and manually add class-level @Inject(...) tokens in constructor parameter order.',
          ),
        );
      }
    }

    ts.forEachChild(node, inspect);
  };

  inspect(sourceFile);
  if (safeClasses.size === 0) {
    return { changed: false, source, warnings };
  }

  const generatedFluoInjectLocalName = hasUnsafeConstructor
    ? ([...fluoInjectLocalNames][0] ?? 'FluoInject')
    : undefined;
  const transformer = <T extends ts.Node>(context: ts.TransformationContext) => {
    const visit = (node: ts.Node): ts.Node => {
      if (ts.isClassDeclaration(node)) {
        const injection = safeClasses.get(node);
        if (injection) {
          const members = node.members.map((member) => {
            if (!ts.isConstructorDeclaration(member)) {
              return member;
            }

            const parameters = member.parameters.map((parameter) => {
              const modifiers = parameter.modifiers?.filter(
                (modifier) =>
                  !ts.isDecorator(modifier) || !getNestInjectDecoratorLocalName(modifier, nestInjectLocalNames),
              );
              return ts.factory.updateParameterDeclaration(
                parameter,
                modifiers,
                parameter.dotDotDotToken,
                parameter.name,
                parameter.questionToken,
                parameter.type,
                parameter.initializer,
              );
            });
            return ts.factory.updateConstructorDeclaration(member, member.modifiers, parameters, member.body);
          });
          const existingInjectDecorator = getFluoInjectClassDecorator(
            node.modifiers,
            fluoInjectLocalNames,
            fluoInjectNamespaceLocalNames,
          );
          const modifiers = existingInjectDecorator
            ? node.modifiers?.map((modifier) =>
                modifier === existingInjectDecorator.decorator
                  ? ts.factory.updateDecorator(
                      existingInjectDecorator.decorator,
                      ts.factory.updateCallExpression(
                        existingInjectDecorator.expression,
                        existingInjectDecorator.expression.expression,
                        existingInjectDecorator.expression.typeArguments,
                        injection.tokens,
                      ),
                    )
                  : modifier,
              )
            : [
                ts.factory.createDecorator(
                  ts.factory.createCallExpression(
                    ts.factory.createIdentifier(generatedFluoInjectLocalName ?? injection.decoratorLocalName),
                    undefined,
                    injection.tokens,
                  ),
                ),
                ...(node.modifiers ?? []),
              ];

          return ts.factory.updateClassDeclaration(
            node,
            modifiers,
            node.name,
            node.typeParameters,
            node.heritageClauses,
            members,
          );
        }
      }

      return ts.visitEachChild(node, visit, context);
    };

    return (node: T) => ts.visitNode(node, visit);
  };

  const transformed = ts.transform(sourceFile, [transformer]).transformed[0] as ts.SourceFile;
  let nextSource = printer.printFile(transformed);
  if (generatedFluoInjectLocalName && fluoInjectLocalNames.size === 0) {
    const nextSourceFile = parseSource(nextSource, filePath);
    nextSource = printSourceFile(
      nextSourceFile,
      mergeNamedImport(
        [...nextSourceFile.statements],
        '@fluojs/core',
        [{ imported: 'Inject', isTypeOnly: false, local: generatedFluoInjectLocalName }],
        true,
      ),
    );
  }

  return {
    changed: true,
    source: nextSource,
    warnings,
  };
}

function hasConflictingScopeImport(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !statement.importClause?.namedBindings ||
      !ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      continue;
    }

    if (!ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text === '@fluojs/core') {
      continue;
    }

    if (statement.importClause.namedBindings.elements.some((element) => element.name.text === 'Scope')) {
      return true;
    }
  }

  return false;
}

function readInjectableScope(argument: ts.Expression | undefined): 'singleton' | 'request' | 'transient' | undefined {
  if (!argument || !ts.isObjectLiteralExpression(argument)) {
    return undefined;
  }

  for (const property of argument.properties) {
    if (!ts.isPropertyAssignment(property)) {
      continue;
    }

    if (!ts.isIdentifier(property.name) || property.name.text !== 'scope') {
      continue;
    }

    const value = property.initializer.getText();
    if (value === 'Scope.REQUEST') {
      return 'request';
    }

    if (value === 'Scope.TRANSIENT') {
      return 'transient';
    }

    if (value === 'Scope.DEFAULT') {
      return 'singleton';
    }
  }

  return undefined;
}

function rewriteInjectableAndScope(
  source: string,
  filePath: string,
  options: { removeInjectable: boolean; rewriteScope: boolean },
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  if ((!options.removeInjectable && !options.rewriteScope) || !source.includes('@Injectable')) {
    return {
      changed: false,
      source,
      warnings: [],
    };
  }

  const sourceFile = parseSource(source, filePath);
  const warnings: MigrationWarning[] = [];
  let hasStructuralChange = false;
  let addedScopeDecorator = false;
  const scopeDecoratorName = hasConflictingScopeImport(sourceFile) ? 'FluoScope' : 'Scope';

  const transformer = <T extends ts.Node>(context: ts.TransformationContext) => {
    const visit = (node: ts.Node): ts.Node => {
      if (!ts.isClassDeclaration(node) || !node.modifiers) {
        return ts.visitEachChild(node, visit, context);
      }

      let classUpdated = false;
      let sawInjectableDecorator = false;
      let mappedScope: 'singleton' | 'request' | 'transient' | undefined;
      const nextModifiers: ts.ModifierLike[] = [];

      for (const modifier of node.modifiers) {
        if (!ts.isDecorator(modifier) || !ts.isCallExpression(modifier.expression)) {
          nextModifiers.push(modifier);
          continue;
        }

        if (!ts.isIdentifier(modifier.expression.expression) || modifier.expression.expression.text !== 'Injectable') {
          nextModifiers.push(modifier);
          continue;
        }

        sawInjectableDecorator = true;
        const [firstArgument] = modifier.expression.arguments;

        if (options.rewriteScope) {
          mappedScope = readInjectableScope(firstArgument);
        }

        if (!options.removeInjectable) {
          nextModifiers.push(modifier);
          continue;
        }

        classUpdated = true;
        hasStructuralChange = true;

        if (firstArgument && ts.isObjectLiteralExpression(firstArgument)) {
          const unsupportedProperties = firstArgument.properties.filter(
            (property) =>
              !ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name) || property.name.text !== 'scope',
          );
          if (unsupportedProperties.length > 0) {
            warnings.push(
              buildWarning(
                filePath,
                sourceFile,
                modifier,
                'injectable-options',
                '@Injectable options other than scope were removed. Verify behavior manually.',
              ),
            );
          }
        }
      }

      if (!sawInjectableDecorator) {
        return ts.visitEachChild(node, visit, context);
      }

      if (
        options.rewriteScope &&
        mappedScope &&
        !hasScopeDecorator(nextModifiers) &&
        !hasDecoratorNamed(nextModifiers, scopeDecoratorName)
      ) {
        classUpdated = true;
        hasStructuralChange = true;
        addedScopeDecorator = true;
        nextModifiers.unshift(
          ts.factory.createDecorator(
            ts.factory.createCallExpression(ts.factory.createIdentifier(scopeDecoratorName), undefined, [
              ts.factory.createStringLiteral(mappedScope),
            ]),
          ),
        );
      }

      if (!classUpdated) {
        return ts.visitEachChild(node, visit, context);
      }

      return ts.factory.updateClassDeclaration(
        node,
        nextModifiers.length > 0 ? nextModifiers : undefined,
        node.name,
        node.typeParameters,
        node.heritageClauses,
        node.members,
      );
    };

    return (node: T) => ts.visitNode(node, visit);
  };

  const transformed = ts.transform(sourceFile, [transformer]).transformed[0] as ts.SourceFile;
  if (!hasStructuralChange) {
    return {
      changed: false,
      source,
      warnings,
    };
  }

  let nextSource = printer.printFile(transformed);

  if (options.rewriteScope && addedScopeDecorator) {
    const nextSourceFile = parseSource(nextSource, filePath);
    nextSource = printSourceFile(
      nextSourceFile,
      mergeNamedImport([...nextSourceFile.statements], '@fluojs/core', [
        { imported: 'Scope', isTypeOnly: false, local: scopeDecoratorName },
      ]),
    );
  }

  if (options.removeInjectable) {
    const withoutInjectableImport = removeImportBinding(nextSource, filePath, '@nestjs/common', 'Injectable');
    nextSource = withoutInjectableImport.source;
  }

  return {
    changed: nextSource !== source,
    source: nextSource,
    warnings,
  };
}

function rewriteBootstrap(
  source: string,
  filePath: string,
  bootstrapPlatform: BootstrapPlatform | undefined,
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  const compilerOptions: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext,
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.ES2022,
  };
  const compilerHost = ts.createCompilerHost(compilerOptions, true);
  const getSourceFile = compilerHost.getSourceFile.bind(compilerHost);
  compilerHost.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
    path === filePath
      ? parseSource(source, filePath)
      : getSourceFile(path, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([filePath], compilerOptions, compilerHost);
  const sourceFile = program.getSourceFile(filePath) ?? parseSource(source, filePath);
  const checker = program.getTypeChecker();
  const warnings: MigrationWarning[] = [];
  const bootstrapBindings = new Map<
    string,
    {
      declaration: ts.VariableDeclaration;
      functionOwner: ts.SignatureDeclaration;
      listenCalls: ts.CallExpression[];
      name: string;
      symbol: ts.Symbol;
    }
  >();
  const portFoldedListenCallKeys = new Set<string>();
  const rewrittenCreateCallKeys = new Set<string>();
  const warnedCreateCallKeys = new Set<string>();
  let usesExpressAdapter = false;

  function toCallKey(callExpression: ts.CallExpression): string {
    return `${callExpression.pos}:${callExpression.end}`;
  }

  function warnUnsupportedCreate(callExpression: ts.CallExpression, reason: string): void {
    const key = toCallKey(callExpression);
    if (warnedCreateCallKeys.has(key)) {
      return;
    }

    warnedCreateCallKeys.add(key);
    warnings.push(
      buildWarning(
        filePath,
        sourceFile,
        callExpression,
        'bootstrap-unsupported',
        `${reason} Keep this Nest bootstrap path and migrate manually.`,
      ),
    );
  }

  function getSupportedListenCall(
    binding: {
      declaration: ts.VariableDeclaration;
      functionOwner: ts.SignatureDeclaration;
      listenCalls: ts.CallExpression[];
      name: string;
      symbol: ts.Symbol;
    },
    createCall: ts.CallExpression,
  ):
    | { listenCall: ts.CallExpression; portExpression: ts.NumericLiteral }
    | { category: 'bootstrap-port' | 'bootstrap-unsupported'; node: ts.Node; reason: string } {
    const appListenCalls = binding.listenCalls;
    if (appListenCalls.length === 0) {
      return {
        category: 'bootstrap-unsupported',
        node: createCall,
        reason: 'Unable to find an app.listen(...) call for this NestFactory.create result.',
      };
    }

    const [listenCall] = appListenCalls;
    if (!listenCall) {
      return {
        category: 'bootstrap-unsupported',
        node: createCall,
        reason: 'Unable to resolve an app.listen(...) call for this NestFactory.create result.',
      };
    }

    if (appListenCalls.length > 1) {
      return {
        category: 'bootstrap-unsupported',
        node: listenCall,
        reason: 'Multiple app.listen(...) calls are associated with this NestFactory.create result.',
      };
    }

    if (hasEscapedBindingUse(binding)) {
      return {
        category: 'bootstrap-unsupported',
        node: createCall,
        reason: 'Unable to prove that this NestFactory.create result owns the app.listen(...) call.',
      };
    }

    const [portExpression] = listenCall.arguments;
    if (listenCall.arguments.length !== 1 || !portExpression || !ts.isNumericLiteral(portExpression)) {
      return {
        category: 'bootstrap-port',
        node: listenCall,
        reason: 'Expected exactly one numeric port argument for app.listen(...).',
      };
    }

    return { listenCall, portExpression };
  }

  function enclosingFunction(node: ts.Node): ts.SignatureDeclaration | undefined {
    let current: ts.Node | undefined = node.parent;
    while (current) {
      if (ts.isFunctionLike(current)) {
        return current;
      }

      current = current.parent;
    }

    return undefined;
  }

  function hasEscapedBindingUse(binding: {
    declaration: ts.VariableDeclaration;
    functionOwner: ts.SignatureDeclaration;
    listenCalls: ts.CallExpression[];
    name: string;
    symbol: ts.Symbol;
  }): boolean {
    let escaped = false;
    const [listenCall] = binding.listenCalls;
    const listenReceiver =
      listenCall && ts.isPropertyAccessExpression(listenCall.expression) ? listenCall.expression.expression : undefined;

    const inspectBindingUse = (node: ts.Node): void => {
      if (
        ts.isIdentifier(node) &&
        checker.getSymbolAtLocation(node) === binding.symbol &&
        node !== binding.declaration.name &&
        node !== listenReceiver
      ) {
        escaped = true;
        return;
      }

      ts.forEachChild(node, inspectBindingUse);
    };

    inspectBindingUse(binding.functionOwner);
    return escaped;
  }

  function warnUnsupportedListen(
    node: ts.Node,
    category: 'bootstrap-port' | 'bootstrap-unsupported',
    reason: string,
  ): void {
    warnings.push(
      buildWarning(
        filePath,
        sourceFile,
        node,
        category,
        `${reason} Keep this Nest bootstrap path and migrate manually.`,
      ),
    );
  }

  function isSupportedCreateCall(
    callExpression: ts.CallExpression,
  ): { supported: true } | { supported: false; reason: string } {
    if (callExpression.typeArguments && callExpression.typeArguments.length > 0) {
      return {
        reason: 'Unsupported NestFactory.create type-argument usage.',
        supported: false,
      };
    }

    if (callExpression.arguments.length === 0 || callExpression.arguments.length > 2) {
      return {
        reason: 'Unsupported NestFactory.create argument shape.',
        supported: false,
      };
    }

    if (callExpression.arguments.length === 2) {
      if (ts.isObjectLiteralExpression(callExpression.arguments[1])) {
        return {
          reason: 'NestFactory.create options object has no documented Fluo mapping.',
          supported: false,
        };
      }

      return {
        reason:
          'NestFactory.create uses an adapter-specific startup form. Run adapter-independent transforms with --skip bootstrap, then replace the NestJS adapter with a Fluo platform adapter passed to FluoFactory.create(..., { adapter }) before calling listen().',
        supported: false,
      };
    }

    if (bootstrapPlatform !== 'express') {
      return {
        reason:
          'Select a Fluo platform adapter before rewriting this bootstrap. For Express, rerun with --platform express.',
        supported: false,
      };
    }

    return { supported: true };
  }

  function createExpressAdapterExpression(options?: ts.ObjectLiteralExpression): ts.CallExpression {
    usesExpressAdapter = true;
    return ts.factory.createCallExpression(
      ts.factory.createPropertyAccessExpression(ts.factory.createIdentifier('ExpressHttpApplicationAdapter'), 'create'),
      undefined,
      options ? [options] : [],
    );
  }

  function isNestFactoryValueImportReference(identifier: ts.Identifier): boolean {
    const symbol = checker.getSymbolAtLocation(identifier);
    return Boolean(
      symbol?.declarations?.some((declaration) => {
        if (!ts.isImportSpecifier(declaration) || declaration.isTypeOnly) {
          return false;
        }

        const importClause = declaration.parent.parent;
        const importDeclaration = importClause.parent;
        return (
          !importClause.isTypeOnly &&
          ts.isImportDeclaration(importDeclaration) &&
          ts.isStringLiteral(importDeclaration.moduleSpecifier) &&
          importDeclaration.moduleSpecifier.text === '@nestjs/core' &&
          (declaration.propertyName ?? declaration.name).text === 'NestFactory'
        );
      }),
    );
  }

  function nestFactoryCreateCall(node: ts.Node): { call: ts.CallExpression; receiver: ts.Identifier } | undefined {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      !ts.isIdentifier(node.expression.expression) ||
      node.expression.name.text !== 'create'
    ) {
      return undefined;
    }

    return {
      call: node,
      receiver: node.expression.expression,
    };
  }

  function hasUnconvertedNestFactoryValueReference(): boolean {
    let found = false;

    const inspect = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && isNestFactoryValueImportReference(node) && !ts.isImportSpecifier(node.parent)) {
        const createCall = nestFactoryCreateCall(node.parent.parent);
        const isRewrittenCreateReceiver =
          createCall && createCall.receiver === node && rewrittenCreateCallKeys.has(toCallKey(createCall.call));
        if (!isRewrittenCreateReceiver) {
          found = true;
          return;
        }
      }

      ts.forEachChild(node, inspect);
    };

    inspect(sourceFile);
    return found;
  }

  const inspectCreates = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initializer = ts.isAwaitExpression(node.initializer) ? node.initializer.expression : node.initializer;
      const createCall = nestFactoryCreateCall(initializer);
      if (
        ts.isIdentifier(node.name) &&
        createCall &&
        isNestFactoryValueImportReference(createCall.receiver) &&
        ts.isVariableDeclarationList(node.parent) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0
      ) {
        const functionOwner = enclosingFunction(node);
        const symbol = checker.getSymbolAtLocation(node.name);
        if (functionOwner && symbol) {
          bootstrapBindings.set(toCallKey(createCall.call), {
            declaration: node,
            functionOwner,
            listenCalls: [],
            name: node.name.text,
            symbol,
          });
        }
      }
    }

    ts.forEachChild(node, inspectCreates);
  };

  const inspectListens = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.name.text === 'listen'
    ) {
      const functionOwner = enclosingFunction(node);
      const symbol = checker.getSymbolAtLocation(node.expression.expression);
      for (const binding of bootstrapBindings.values()) {
        if (binding.symbol === symbol && binding.functionOwner === functionOwner) {
          binding.listenCalls.push(node);
        }
      }
    }

    ts.forEachChild(node, inspectListens);
  };

  inspectCreates(sourceFile);
  inspectListens(sourceFile);

  const transformer = <T extends ts.Node>(context: ts.TransformationContext) => {
    const visit = (node: ts.Node): ts.Node => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const createCall = nestFactoryCreateCall(node);
        if (createCall) {
          if (!isNestFactoryValueImportReference(createCall.receiver)) {
            return node;
          }

          const support = isSupportedCreateCall(node);
          if (!support.supported) {
            warnUnsupportedCreate(node, support.reason);
            return node;
          }

          const binding = bootstrapBindings.get(toCallKey(node));
          if (!binding) {
            warnUnsupportedCreate(
              node,
              'Unable to associate this NestFactory.create call with a named application variable and app.listen(...) call.',
            );
            return node;
          }

          const supportedListenCall = getSupportedListenCall(binding, node);
          if ('reason' in supportedListenCall) {
            warnUnsupportedListen(supportedListenCall.node, supportedListenCall.category, supportedListenCall.reason);
            return node;
          }

          const [rootModule] = node.arguments;
          if (!rootModule) {
            warnUnsupportedCreate(node, 'NestFactory.create requires a root module argument.');
            return node;
          }

          const nextArgs = [
            rootModule,
            ts.factory.createObjectLiteralExpression(
              [
                ts.factory.createPropertyAssignment(
                  'adapter',
                  createExpressAdapterExpression(
                    ts.factory.createObjectLiteralExpression(
                      [ts.factory.createPropertyAssignment('port', supportedListenCall.portExpression)],
                      true,
                    ),
                  ),
                ),
              ],
              true,
            ),
          ];
          portFoldedListenCallKeys.add(toCallKey(supportedListenCall.listenCall));
          rewrittenCreateCallKeys.add(toCallKey(node));

          return ts.factory.updateCallExpression(
            node,
            ts.factory.createPropertyAccessExpression(
              ts.factory.createIdentifier('FluoFactory'),
              ts.factory.createIdentifier('create'),
            ),
            undefined,
            nextArgs,
          );
        }

        if (ts.isIdentifier(node.expression.expression) && node.expression.name.text === 'listen') {
          if (node.arguments.length > 0 && portFoldedListenCallKeys.has(toCallKey(node))) {
            return ts.factory.updateCallExpression(node, node.expression, node.typeArguments, []);
          }
        }
      }

      return ts.visitEachChild(node, visit, context);
    };

    return (node: T) => ts.visitNode(node, visit);
  };

  const transformed = ts.transform(sourceFile, [transformer]).transformed[0] as ts.SourceFile;

  if (rewrittenCreateCallKeys.size === 0) {
    return {
      changed: false,
      source,
      warnings,
    };
  }

  let nextSource = printer.printFile(transformed);

  if (!hasUnconvertedNestFactoryValueReference()) {
    const removed = removeNestFactoryValueImports(nextSource, filePath);
    nextSource = removed.source;
  }

  const nextSourceFile = parseSource(nextSource, filePath);
  const withRuntimeImport = printSourceFile(
    nextSourceFile,
    mergeNamedImport([...nextSourceFile.statements], '@fluojs/runtime', [
      { imported: 'FluoFactory', isTypeOnly: false, local: 'FluoFactory' },
    ]),
  );
  const withPlatformImport = usesExpressAdapter
    ? printSourceFile(
        parseSource(withRuntimeImport, filePath),
        mergeNamedImport([...parseSource(withRuntimeImport, filePath).statements], '@fluojs/platform-express', [
          { imported: 'ExpressHttpApplicationAdapter', isTypeOnly: false, local: 'ExpressHttpApplicationAdapter' },
        ]),
      )
    : withRuntimeImport;

  return {
    changed: withPlatformImport !== source,
    source: withPlatformImport,
    warnings,
  };
}

function rewriteTesting(
  source: string,
  filePath: string,
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  const compilerOptions: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext,
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.ES2022,
  };
  const compilerHost = ts.createCompilerHost(compilerOptions, true);
  const getSourceFile = compilerHost.getSourceFile.bind(compilerHost);
  compilerHost.getSourceFile = (path, languageVersion, onError, shouldCreateNewSourceFile) =>
    path === filePath
      ? parseSource(source, filePath)
      : getSourceFile(path, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([filePath], compilerOptions, compilerHost);
  const sourceFile = program.getSourceFile(filePath) ?? parseSource(source, filePath);
  const checker = program.getTypeChecker();
  const warnings: MigrationWarning[] = [];
  const supportedBuilderMethods = new Set([
    'compile',
    'overrideProvider',
    'overrideGuard',
    'overrideInterceptor',
    'overrideFilter',
    'overrideModule',
    'useValue',
    'useClass',
    'useFactory',
    'useExisting',
  ]);
  const specializedBuilderMethods = new Set(['overrideGuard', 'overrideInterceptor', 'overrideFilter']);

  const isTransparentExpression = (
    expression: ts.Node,
  ): expression is
    | ts.ParenthesizedExpression
    | ts.NonNullExpression
    | ts.AsExpression
    | ts.TypeAssertion
    | ts.SatisfiesExpression =>
    ts.isParenthesizedExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isSatisfiesExpression(expression);

  const unwrapTransparentExpression = (expression: ts.Expression): ts.Expression => {
    let current = expression;
    while (isTransparentExpression(current)) {
      current = current.expression;
    }

    return current;
  };

  const skipOuterTransparentExpressions = (expression: ts.Expression): ts.Expression => {
    let current = expression;
    while (isTransparentExpression(current.parent) && current.parent.expression === current) {
      current = current.parent;
    }

    return current;
  };

  const replaceTransparentExpression = (expression: ts.Expression, replacement: ts.Expression): ts.Expression => {
    if (ts.isParenthesizedExpression(expression)) {
      return ts.factory.updateParenthesizedExpression(
        expression,
        replaceTransparentExpression(expression.expression, replacement),
      );
    }

    if (ts.isNonNullExpression(expression)) {
      return ts.factory.updateNonNullExpression(
        expression,
        replaceTransparentExpression(expression.expression, replacement),
      );
    }

    if (ts.isAsExpression(expression)) {
      return ts.factory.updateAsExpression(
        expression,
        replaceTransparentExpression(expression.expression, replacement),
        expression.type,
      );
    }

    if (ts.isTypeAssertionExpression(expression)) {
      return ts.factory.updateTypeAssertion(
        expression,
        expression.type,
        replaceTransparentExpression(expression.expression, replacement),
      );
    }

    if (ts.isSatisfiesExpression(expression)) {
      return ts.factory.updateSatisfiesExpression(
        expression,
        replaceTransparentExpression(expression.expression, replacement),
        expression.type,
      );
    }

    return replacement;
  };

  const isNestTestImportSpecifier = (declaration: ts.Declaration): declaration is ts.ImportSpecifier => {
    if (!ts.isImportSpecifier(declaration) || declaration.isTypeOnly || !ts.isNamedImports(declaration.parent)) {
      return false;
    }

    const importClause = declaration.parent.parent;
    const importDeclaration = importClause.parent;
    return (
      !importClause.isTypeOnly &&
      ts.isImportDeclaration(importDeclaration) &&
      ts.isStringLiteral(importDeclaration.moduleSpecifier) &&
      importDeclaration.moduleSpecifier.text === '@nestjs/testing' &&
      (declaration.propertyName ?? declaration.name).text === 'Test'
    );
  };

  const getNestTestSymbol = (identifier: ts.Identifier): ts.Symbol | undefined => {
    if (ts.isShorthandPropertyAssignment(identifier.parent) && identifier.parent.name === identifier) {
      return checker.getShorthandAssignmentValueSymbol(identifier.parent) ?? checker.getSymbolAtLocation(identifier);
    }

    if (ts.isExportSpecifier(identifier.parent)) {
      return checker.getExportSpecifierLocalTargetSymbol(identifier.parent) ?? checker.getSymbolAtLocation(identifier);
    }

    return checker.getSymbolAtLocation(identifier);
  };

  const isNestTestValueReference = (identifier: ts.Identifier): ts.Symbol | undefined => {
    const symbol = getNestTestSymbol(identifier);
    return symbol?.declarations?.some(isNestTestImportSpecifier) ? symbol : undefined;
  };

  const getNestTestingModuleCall = (
    callExpression: ts.CallExpression,
  ): { receiver: ts.Identifier; symbol: ts.Symbol } | undefined => {
    if (callExpression.questionDotToken) {
      return undefined;
    }

    const callee = unwrapTransparentExpression(callExpression.expression);
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.questionDotToken ||
      callee.name.text !== 'createTestingModule'
    ) {
      return undefined;
    }

    const receiver = unwrapTransparentExpression(callee.expression);
    if (!ts.isIdentifier(receiver)) {
      return undefined;
    }

    const symbol = isNestTestValueReference(receiver);
    return symbol ? { receiver, symbol } : undefined;
  };

  const convertTestingMetadata = (
    callExpression: ts.CallExpression,
  ): { convertedArgument: ts.ObjectLiteralExpression } | { warning: string } => {
    if (callExpression.arguments.length !== 1) {
      return {
        warning: 'Unsupported Test.createTestingModule call shape. Expected exactly one metadata object argument.',
      };
    }

    const [metadataArgument] = callExpression.arguments;
    if (!metadataArgument || !ts.isObjectLiteralExpression(metadataArgument)) {
      return {
        warning: 'Unsupported Test.createTestingModule metadata shape. Expected an object literal.',
      };
    }

    const properties = metadataArgument.properties;
    const propertyAssignments = properties.filter(ts.isPropertyAssignment);
    const unsupportedPropertyKinds = properties.some((property) => !ts.isPropertyAssignment(property));
    if (unsupportedPropertyKinds) {
      return {
        warning: 'Unsupported Test.createTestingModule metadata shape. Manual migration required.',
      };
    }

    const getProperty = (name: string): ts.PropertyAssignment | undefined => {
      for (const property of propertyAssignments) {
        if (ts.isIdentifier(property.name) && property.name.text === name) {
          return property;
        }
      }

      return undefined;
    };

    const rootModuleProperty = getProperty('rootModule');
    if (rootModuleProperty) {
      if (propertyAssignments.length !== 1) {
        return {
          warning: 'Unsupported Test.createTestingModule metadata shape. Keep only rootModule for automatic rewrite.',
        };
      }

      return {
        convertedArgument: ts.factory.createObjectLiteralExpression(
          [ts.factory.createPropertyAssignment('rootModule', rootModuleProperty.initializer)],
          true,
        ),
      };
    }

    const importsProperty = getProperty('imports');
    if (
      !importsProperty ||
      propertyAssignments.length !== 1 ||
      !ts.isArrayLiteralExpression(importsProperty.initializer) ||
      importsProperty.initializer.elements.length !== 1
    ) {
      return {
        warning:
          'Unsupported Test.createTestingModule metadata shape. Expected { imports: [RootModule] } or { rootModule: RootModule }.',
      };
    }

    const [rootModuleExpression] = importsProperty.initializer.elements;
    if (!rootModuleExpression || ts.isSpreadElement(rootModuleExpression) || !ts.isExpression(rootModuleExpression)) {
      return {
        warning: 'Unsupported Test.createTestingModule metadata shape. Expected exactly one root module expression.',
      };
    }

    return {
      convertedArgument: ts.factory.createObjectLiteralExpression(
        [ts.factory.createPropertyAssignment('rootModule', rootModuleExpression)],
        true,
      ),
    };
  };

  type FactoryConversion =
    | { kind: 'canonical' }
    | { arguments: readonly ts.Expression[]; kind: 'converted' }
    | { kind: 'unsupported'; warning: string };

  const analyzeUseFactory = (callExpression: ts.CallExpression): FactoryConversion => {
    const [firstArgument] = callExpression.arguments;
    if (!firstArgument) {
      return {
        kind: 'unsupported',
        warning: 'Unsupported useFactory call shape. Expected a factory function or a Nest factory options object.',
      };
    }

    const options = unwrapTransparentExpression(firstArgument);
    if (!ts.isObjectLiteralExpression(options)) {
      return callExpression.arguments.length === 1 || callExpression.arguments.length === 2
        ? { kind: 'canonical' }
        : {
            kind: 'unsupported',
            warning:
              'Unsupported useFactory call shape. Expected one factory argument and an optional inject argument.',
          };
    }

    if (callExpression.arguments.length !== 1) {
      return {
        kind: 'unsupported',
        warning: 'Unsupported Nest useFactory options shape. Options objects cannot have additional call arguments.',
      };
    }

    let factory: ts.Expression | undefined;
    let factoryIndex = -1;
    let inject: ts.Expression | undefined;
    let injectIndex = -1;
    for (const [index, property] of options.properties.entries()) {
      if (
        !ts.isPropertyAssignment(property) ||
        ts.isComputedPropertyName(property.name) ||
        (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))
      ) {
        return {
          kind: 'unsupported',
          warning:
            'Unsupported Nest useFactory options shape. Use only static factory and inject property assignments.',
        };
      }

      const name = property.name.text;
      if (name === 'factory') {
        if (factory) {
          return {
            kind: 'unsupported',
            warning: 'Unsupported Nest useFactory options shape. factory may be specified only once.',
          };
        }

        factory = property.initializer;
        factoryIndex = index;
        continue;
      }

      if (name === 'inject') {
        if (inject) {
          return {
            kind: 'unsupported',
            warning: 'Unsupported Nest useFactory options shape. inject may be specified only once.',
          };
        }

        inject = property.initializer;
        injectIndex = index;
        continue;
      }

      return {
        kind: 'unsupported',
        warning: 'Unsupported Nest useFactory options shape. Only factory and inject are supported.',
      };
    }

    if (!factory) {
      return {
        kind: 'unsupported',
        warning: 'Unsupported Nest useFactory options shape. factory is required.',
      };
    }

    if (inject && injectIndex < factoryIndex) {
      return {
        kind: 'unsupported',
        warning: 'Unsupported Nest useFactory options shape. inject must follow factory to preserve evaluation order.',
      };
    }

    return {
      arguments: inject ? [factory, inject] : [factory],
      kind: 'converted',
    };
  };

  const convertedCalls = new Map<
    ts.CallExpression,
    { metadata: ts.ObjectLiteralExpression; receiver: ts.Identifier; symbol: ts.Symbol }
  >();
  const specializedCalls = new Set<ts.CallExpression>();
  const factoryCalls = new Map<ts.CallExpression, readonly ts.Expression[]>();

  const inspectBuilderChain = (
    root: ts.CallExpression,
  ):
    | { factoryCalls: Map<ts.CallExpression, readonly ts.Expression[]>; specializedCalls: Set<ts.CallExpression> }
    | { node: ts.Node; warning: string } => {
    const chainFactoryCalls = new Map<ts.CallExpression, readonly ts.Expression[]>();
    const chainSpecializedCalls = new Set<ts.CallExpression>();
    let cursor: ts.Expression = root;
    let reachesCompile = false;

    while (true) {
      const chainExpression = skipOuterTransparentExpressions(cursor);
      const parent = chainExpression.parent;
      if (ts.isElementAccessExpression(parent) && parent.expression === chainExpression) {
        return {
          node: parent,
          warning: 'Unsupported testing builder element access. Keep Nest testing chain and migrate manually.',
        };
      }

      if (!ts.isPropertyAccessExpression(parent) || parent.expression !== chainExpression) {
        return reachesCompile
          ? { factoryCalls: chainFactoryCalls, specializedCalls: chainSpecializedCalls }
          : {
              node: root,
              warning:
                'Unsupported testing builder ownership. Automatic migration requires a directly inspectable builder chain ending in .compile(). Keep Nest testing chain and migrate manually.',
            };
      }

      if (parent.questionDotToken) {
        return {
          node: parent,
          warning: 'Unsupported optional testing builder access. Keep Nest testing chain and migrate manually.',
        };
      }

      const callee = skipOuterTransparentExpressions(parent);
      const call = callee.parent;
      if (!ts.isCallExpression(call) || call.expression !== callee || call.questionDotToken) {
        return {
          node: parent,
          warning: 'Unsupported testing builder property access. Keep Nest testing chain and migrate manually.',
        };
      }

      if (reachesCompile) {
        return {
          node: parent,
          warning: 'Unsupported testing builder use after .compile(). Keep Nest testing chain and migrate manually.',
        };
      }

      const methodName = parent.name.text;
      if (!supportedBuilderMethods.has(methodName)) {
        return {
          node: parent,
          warning: `Unsupported testing builder method "${methodName}" after Test.createTestingModule. Keep Nest testing chain and migrate manually.`,
        };
      }

      if (specializedBuilderMethods.has(methodName)) {
        chainSpecializedCalls.add(call);
      }

      if (methodName === 'useFactory') {
        const factoryConversion = analyzeUseFactory(call);
        if (factoryConversion.kind === 'unsupported') {
          return { node: call, warning: `${factoryConversion.warning} Keep Nest testing chain and migrate manually.` };
        }

        if (factoryConversion.kind === 'converted') {
          chainFactoryCalls.set(call, factoryConversion.arguments);
        }
      }

      if (methodName === 'compile') {
        if ((call.typeArguments?.length ?? 0) > 0 || call.arguments.length > 0) {
          return {
            node: call,
            warning:
              'Unsupported testing compile call. Fluo compile() accepts no type arguments or runtime arguments. Keep Nest testing chain and migrate manually.',
          };
        }

        reachesCompile = true;
      }

      cursor = call;
    }
  };

  const inspectTestingCalls = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const root = getNestTestingModuleCall(node);
      if (root) {
        const metadataConversion = convertTestingMetadata(node);
        if ('warning' in metadataConversion) {
          warnings.push(
            buildWarning(
              filePath,
              sourceFile,
              node,
              'testing-unsupported',
              `${metadataConversion.warning} Keep Nest testing metadata and migrate this test manually.`,
            ),
          );
        } else {
          const chain = inspectBuilderChain(node);
          if ('warning' in chain) {
            warnings.push(buildWarning(filePath, sourceFile, chain.node, 'testing-unsupported', chain.warning));
          } else {
            convertedCalls.set(node, { metadata: metadataConversion.convertedArgument, ...root });
            for (const specializedCall of chain.specializedCalls) {
              specializedCalls.add(specializedCall);
            }
            for (const [factoryCall, factoryArguments] of chain.factoryCalls) {
              factoryCalls.set(factoryCall, factoryArguments);
            }
          }
        }
      }
    }

    ts.forEachChild(node, inspectTestingCalls);
  };

  inspectTestingCalls(sourceFile);
  if (convertedCalls.size === 0) {
    return {
      changed: false,
      source,
      warnings,
    };
  }

  const convertedReceivers = new Set<ts.Identifier>([...convertedCalls.values()].map(({ receiver }) => receiver));
  const retainedNestTestSymbols = new Set<ts.Symbol>();
  const inspectNestTestReferences = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      return;
    }

    if (ts.isIdentifier(node)) {
      const symbol = isNestTestValueReference(node);
      if (symbol && !convertedReceivers.has(node)) {
        retainedNestTestSymbols.add(symbol);
      }
    }

    ts.forEachChild(node, inspectNestTestReferences);
  };
  inspectNestTestReferences(sourceFile);

  const [firstConvertedCall] = convertedCalls.values();
  if (!firstConvertedCall) {
    return { changed: false, source, warnings };
  }

  const convertedNestTestSymbols = new Set<ts.Symbol>([...convertedCalls.values()].map(({ symbol }) => symbol));
  let fluoTestName = firstConvertedCall.receiver.text;
  if (retainedNestTestSymbols.size > 0 || convertedNestTestSymbols.size > 1) {
    const identifiers = new Set<string>();
    const collectIdentifiers = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) identifiers.add(node.text);
      ts.forEachChild(node, collectIdentifiers);
    };
    collectIdentifiers(sourceFile);

    fluoTestName = 'FluoTest';
    for (let suffix = 2; identifiers.has(fluoTestName); suffix += 1) {
      fluoTestName = `FluoTest${suffix}`;
    }
  }

  const rewritten = ts.transform(sourceFile, [
    (context) => {
      const visit = (node: ts.Node): ts.Node => {
        const convertedCall = ts.isCallExpression(node) ? convertedCalls.get(node) : undefined;
        if (convertedCall && ts.isCallExpression(node)) {
          const originalCallee = unwrapTransparentExpression(node.expression);
          if (!ts.isPropertyAccessExpression(originalCallee)) {
            return node;
          }

          const rewrittenCallee = ts.factory.updatePropertyAccessExpression(
            originalCallee,
            replaceTransparentExpression(originalCallee.expression, ts.factory.createIdentifier(fluoTestName)),
            originalCallee.name,
          );
          return ts.visitEachChild(
            ts.factory.updateCallExpression(
              node,
              replaceTransparentExpression(node.expression, rewrittenCallee),
              node.typeArguments,
              [convertedCall.metadata],
            ),
            visit,
            context,
          );
        }

        if (ts.isCallExpression(node) && specializedCalls.has(node)) {
          const expression = unwrapTransparentExpression(node.expression);
          if (ts.isPropertyAccessExpression(expression)) {
            const rewrittenExpression = ts.factory.updatePropertyAccessExpression(
              expression,
              expression.expression,
              ts.factory.createIdentifier('overrideProvider'),
            );
            return ts.visitEachChild(
              ts.factory.updateCallExpression(
                node,
                replaceTransparentExpression(node.expression, rewrittenExpression),
                node.typeArguments,
                node.arguments,
              ),
              visit,
              context,
            );
          }
        }

        const factoryArguments = ts.isCallExpression(node) ? factoryCalls.get(node) : undefined;
        if (factoryArguments && ts.isCallExpression(node)) {
          return ts.visitEachChild(
            ts.factory.updateCallExpression(node, node.expression, node.typeArguments, factoryArguments),
            visit,
            context,
          );
        }

        return ts.visitEachChild(node, visit, context);
      };
      return (node) => ts.visitNode(node, visit) as ts.SourceFile;
    },
  ]);
  let nextSource = printer.printFile(rewritten.transformed[0] as ts.SourceFile);
  rewritten.dispose();

  const removableNestTestBindings = new Set<string>();
  for (const { receiver, symbol } of convertedCalls.values()) {
    if (!retainedNestTestSymbols.has(symbol)) {
      removableNestTestBindings.add(receiver.text);
    }
  }

  if (removableNestTestBindings.size > 0) {
    const nextSourceFile = parseSource(nextSource, filePath);
    const nextStatements: ts.Statement[] = [];
    for (const statement of nextSourceFile.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== '@nestjs/testing'
      ) {
        nextStatements.push(statement);
        continue;
      }

      const remainingBindings = getImportBindings(statement).filter(
        (binding) => binding.isTypeOnly || binding.imported !== 'Test' || !removableNestTestBindings.has(binding.local),
      );
      const updated = updateNamedImports(statement, remainingBindings);
      if (updated) {
        nextStatements.push(updated);
      }
    }
    nextSource = printSourceFile(nextSourceFile, nextStatements);
  }

  const nextSourceFile = parseSource(nextSource, filePath);
  nextSource = printSourceFile(
    nextSourceFile,
    mergeNamedImport([...nextSourceFile.statements], '@fluojs/testing', [
      { imported: 'Test', isTypeOnly: false, local: fluoTestName },
    ]),
  );

  return {
    changed: nextSource !== source,
    source: nextSource,
    warnings,
  };
}

function rewriteTsconfig(
  source: string,
  filePath: string,
): { changed: boolean; source: string; warnings: MigrationWarning[] } {
  try {
    const parsed = JSON.parse(source) as { compilerOptions?: Record<string, unknown> };

    if (!parsed.compilerOptions) {
      return { changed: false, source, warnings: [] };
    }

    const nextCompilerOptions = { ...parsed.compilerOptions };
    const baseUrl = typeof nextCompilerOptions.baseUrl === 'string' ? nextCompilerOptions.baseUrl : undefined;
    const rewrittenPaths = rewriteBaseUrlPaths(nextCompilerOptions.paths, baseUrl);
    const hadExperimentalDecorators = 'experimentalDecorators' in nextCompilerOptions;
    const hadDecoratorMetadata = 'emitDecoratorMetadata' in nextCompilerOptions;
    const hadBaseUrl = typeof nextCompilerOptions.baseUrl === 'string';
    const shouldDropBaseUrl = hadBaseUrl && !!baseUrl && (normalizeBaseUrl(baseUrl) === '.' || !!rewrittenPaths);

    delete nextCompilerOptions.experimentalDecorators;
    delete nextCompilerOptions.emitDecoratorMetadata;

    if (rewrittenPaths) {
      nextCompilerOptions.paths = rewrittenPaths;
    }

    if (shouldDropBaseUrl) {
      delete nextCompilerOptions.baseUrl;
    }

    if (!hadExperimentalDecorators && !hadDecoratorMetadata && !rewrittenPaths && !shouldDropBaseUrl) {
      return { changed: false, source, warnings: [] };
    }

    return {
      changed: true,
      source: `${JSON.stringify({ ...parsed, compilerOptions: nextCompilerOptions }, null, 2)}\n`,
      warnings: [],
    };
  } catch {
    return {
      changed: false,
      source,
      warnings: [
        {
          category: 'tsconfig-parse' as const,
          filePath,
          line: 1,
          message: 'Failed to parse tsconfig.json. Rewrite it manually.',
        },
      ],
    };
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  const normalized = posix.normalize(baseUrl.replace(/\\/g, '/'));
  return normalized === '' ? '.' : normalized;
}

function rewriteBaseUrlPathTarget(target: string, baseUrl: string): string {
  if (target === '') {
    return target;
  }

  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  if (normalizedBaseUrl === '.') {
    return target;
  }

  if (/^(?:[A-Za-z]:|\/|[a-z]+:)/.test(target)) {
    return target;
  }

  return posix.join(normalizedBaseUrl, target.replace(/\\/g, '/'));
}

function rewriteBaseUrlPaths(paths: unknown, baseUrl: string | undefined): Record<string, unknown> | undefined {
  if (!baseUrl || !paths || Array.isArray(paths) || typeof paths !== 'object') {
    return undefined;
  }

  const rewrittenEntries = Object.entries(paths).map(([alias, targets]) => {
    if (!Array.isArray(targets) || !targets.every((target) => typeof target === 'string')) {
      return [alias, targets] as const;
    }

    return [alias, targets.map((target) => rewriteBaseUrlPathTarget(target, baseUrl))] as const;
  });

  return Object.fromEntries(rewrittenEntries);
}

function detectManualFollowUps(
  source: string,
  filePath: string,
  includeInjectTokenWarning: boolean,
): MigrationWarning[] {
  const sourceFile = parseSource(source, filePath);
  const nestInjectLocalNames = getNestInjectLocalNames(sourceFile);
  const warnings: MigrationWarning[] = [];
  let hasRequestDecoratorWarning = false;
  let hasInjectParameterWarning = false;
  let hasPipesWarning = false;

  const visit = (node: ts.Node): void => {
    if (ts.isParameter(node) && node.modifiers) {
      for (const modifier of node.modifiers) {
        if (
          !ts.isDecorator(modifier) ||
          !ts.isCallExpression(modifier.expression) ||
          !ts.isIdentifier(modifier.expression.expression)
        ) {
          continue;
        }

        const decoratorName = modifier.expression.expression.text;
        if (includeInjectTokenWarning && !hasInjectParameterWarning && nestInjectLocalNames.has(decoratorName)) {
          hasInjectParameterWarning = true;
          warnings.push(
            buildWarning(
              filePath,
              sourceFile,
              modifier,
              'inject-token',
              'Constructor @Inject(TOKEN) parameter decorators need manual migration to class-level @Inject(TOKEN, ...) syntax.',
            ),
          );
        }

        if (!hasRequestDecoratorWarning && REQUEST_DTO_DECORATORS.has(decoratorName)) {
          hasRequestDecoratorWarning = true;
          warnings.push(
            buildWarning(
              filePath,
              sourceFile,
              modifier,
              'request-dto',
              'Handler parameter decorators should be reviewed for RequestDto + DTO field decorator migration.',
            ),
          );
        }

        if (!hasPipesWarning && decoratorName === 'UsePipes') {
          hasPipesWarning = true;
          warnings.push(
            buildWarning(
              filePath,
              sourceFile,
              modifier,
              'pipe-converter',
              'Detected @UsePipes usage. Migrate transform/pipe logic to converters + RequestDto validation.',
            ),
          );
        }
      }
    }

    if (!hasPipesWarning && ts.isIdentifier(node) && /(?:ValidationPipe|Parse\w*Pipe)$/.test(node.text)) {
      hasPipesWarning = true;
      warnings.push(
        buildWarning(
          filePath,
          sourceFile,
          node,
          'pipe-converter',
          'Detected Nest pipe usage. Review converter migration manually.',
        ),
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return warnings;
}

function gatherTargetFiles(targetPath: string, includeTsconfig: boolean): string[] {
  const resolvedPath = resolve(targetPath);
  const stats = statSync(resolvedPath);

  if (stats.isFile()) {
    const extension = extname(resolvedPath);
    if (extension === '.ts' || extension === '.tsx') {
      return [resolvedPath];
    }

    if (includeTsconfig && basename(resolvedPath) === 'tsconfig.json') {
      return [resolvedPath];
    }

    return [];
  }

  const collected: string[] = [];
  const queue = [resolvedPath];

  while (queue.length > 0) {
    const current = queue.pop();
    if (!current) {
      continue;
    }

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (
        entry.name === '.git' ||
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name === 'coverage'
      ) {
        continue;
      }

      const absolutePath = resolve(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }

      if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        collected.push(absolutePath);
        continue;
      }

      if (includeTsconfig && entry.isFile() && entry.name === 'tsconfig.json') {
        collected.push(absolutePath);
      }
    }
  }

  return collected.sort((left, right) => left.localeCompare(right));
}

function runTypeScriptTransforms(
  source: string,
  filePath: string,
  enabledTransforms: ReadonlySet<MigrationTransformKind>,
  bootstrapPlatform: BootstrapPlatform | undefined,
): { appliedTransforms: MigrationTransformKind[]; source: string; warnings: MigrationWarning[] } {
  let nextSource = source;
  const appliedTransforms: MigrationTransformKind[] = [];
  const warnings: MigrationWarning[] = [];

  if (enabledTransforms.has('injectable')) {
    const rewritten = rewriteConstructorInjectTokens(nextSource, filePath);
    nextSource = rewritten.source;
    warnings.push(...rewritten.warnings);

    if (rewritten.changed) {
      appliedTransforms.push('injectable');
      const rewrittenImports = rewriteImports(nextSource, filePath, new Set(['Inject']));
      nextSource = rewrittenImports.source;
      warnings.push(...rewrittenImports.warnings);
    }
  }

  if (enabledTransforms.has('imports')) {
    const rewritten = rewriteImports(nextSource, filePath);
    nextSource = rewritten.source;
    warnings.push(...rewritten.warnings);

    if (rewritten.changed) {
      appliedTransforms.push('imports');
    }
  }

  if (enabledTransforms.has('injectable') || enabledTransforms.has('scope')) {
    const rewritten = rewriteInjectableAndScope(nextSource, filePath, {
      removeInjectable: enabledTransforms.has('injectable'),
      rewriteScope: enabledTransforms.has('scope'),
    });
    nextSource = rewritten.source;
    warnings.push(...rewritten.warnings);

    if (rewritten.changed) {
      if (enabledTransforms.has('injectable')) {
        appliedTransforms.push('injectable');
      }

      if (enabledTransforms.has('scope')) {
        appliedTransforms.push('scope');
      }
    }
  }

  if (enabledTransforms.has('bootstrap')) {
    const rewritten = rewriteBootstrap(nextSource, filePath, bootstrapPlatform);
    nextSource = rewritten.source;
    warnings.push(...rewritten.warnings);

    if (rewritten.changed) {
      appliedTransforms.push('bootstrap');
    }
  }

  if (enabledTransforms.has('testing')) {
    const rewritten = rewriteTesting(nextSource, filePath);
    nextSource = rewritten.source;
    warnings.push(...rewritten.warnings);

    if (rewritten.changed) {
      appliedTransforms.push('testing');
    }
  }

  warnings.push(...detectManualFollowUps(source, filePath, !enabledTransforms.has('injectable')));

  return {
    appliedTransforms: [...new Set(appliedTransforms)],
    source: nextSource,
    warnings,
  };
}

/**
 * Run nest js migration.
 *
 * @param options The options.
 * @returns The run nest js migration result.
 */
export function runNestJsMigration(options: RunNestJsMigrationOptions): MigrationReport {
  const resolvedTargetPath = resolve(options.targetPath);
  if (!existsSync(resolvedTargetPath)) {
    throw new Error(`Migration target does not exist: ${resolvedTargetPath}`);
  }

  const includeTsconfig = options.enabledTransforms.has('tsconfig');
  const files = gatherTargetFiles(resolvedTargetPath, includeTsconfig);
  const fileResults: FileMigrationResult[] = [];

  for (const filePath of files) {
    const source = readFileSync(filePath, 'utf8');
    const isTsconfig = basename(filePath) === 'tsconfig.json';

    if (isTsconfig) {
      const rewritten = rewriteTsconfig(source, filePath);
      const changed = rewritten.changed;

      if (changed && options.apply) {
        writeFileSync(filePath, rewritten.source, 'utf8');
      }

      fileResults.push({
        appliedTransforms: changed ? ['tsconfig'] : [],
        changed,
        filePath,
        warnings: rewritten.warnings,
      });
      continue;
    }

    const rewritten = runTypeScriptTransforms(source, filePath, options.enabledTransforms, options.bootstrapPlatform);
    const changed = rewritten.source !== source;

    if (changed && options.apply) {
      writeFileSync(filePath, rewritten.source, 'utf8');
    }

    fileResults.push({
      appliedTransforms: rewritten.appliedTransforms,
      changed,
      filePath,
      warnings: rewritten.warnings,
    });
  }

  return {
    apply: options.apply,
    changedFiles: fileResults.filter((result) => result.changed).length,
    scannedFiles: files.length,
    warningCount: fileResults.reduce((total, result) => total + result.warnings.length, 0),
    fileResults,
  };
}

/**
 * Render transform list.
 *
 * @param kinds The kinds.
 * @returns The render transform list result.
 */
export function renderTransformList(kinds: readonly MigrationTransformKind[]): string {
  return kinds.map((kind) => `${kind} (${TRANSFORM_KIND_LABEL[kind]})`).join(', ');
}
