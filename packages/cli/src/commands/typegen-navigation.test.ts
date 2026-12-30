import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { tsImport } from 'tsx/esm/api';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runTypegenCommand, type TypegenCommandRuntimeOptions } from './typegen.js';

const fixtureModulePath = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/typegen-react-app.module.ts');
const fixtureTsconfigPath = join(dirname(fixtureModulePath), 'tsconfig.json');
const reactClientModulePath = join(dirname(fixtureModulePath), '../../../react/src/client.js');
const staticRouteId = 'GET /products ProductRouter index';
const dynamicRouteId = 'GET /products/:productId ProductRouter show';
const tempDirectories: string[] = [];

async function loadBuildlessTypegenModules() {
  const options = { parentURL: import.meta.url, tsconfig: fixtureTsconfigPath };
  const [react, runtime, typegen] = await Promise.all([
    tsImport('@fluojs/react', options),
    tsImport('@fluojs/runtime', options),
    tsImport('@fluojs/react/typegen', options),
  ]);

  return { react, runtime, typegen };
}

function createWorkspace() {
  return mkdtemp(join(tmpdir(), 'fluo-react-navigation-typegen-'));
}

function writeModuleManifest(cwd: string) {
  return writeFile(join(cwd, 'package.json'), '{"type":"module"}\n', 'utf8');
}

async function createConsumerFixture() {
  const cwd = await createWorkspace();
  tempDirectories.push(cwd);
  await writeModuleManifest(cwd);
  return { cwd };
}

async function generateNavigationSource(cwd: string) {
  const outputPath = join(cwd, 'generated', 'react-pages.ts');
  const runtime: TypegenCommandRuntimeOptions = {
    cwd,
    loadReactTypegenModules: loadBuildlessTypegenModules,
    stderr: { write: () => undefined },
    stdout: { write: () => undefined },
  };
  const exitCode = await runTypegenCommand([fixtureModulePath, '--output', outputPath], runtime);
  expect(exitCode).toBe(0);
  return readFile(outputPath, 'utf8');
}

function compile(filePath: string): readonly ts.Diagnostic[] {
  const program = ts.createProgram({
    options: {
      exactOptionalPropertyTypes: true,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      noUncheckedIndexedAccess: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      verbatimModuleSyntax: true,
    },
    rootNames: [filePath],
  });

  return ts.getPreEmitDiagnostics(program);
}

function invoke(owner: object, key: string, args: readonly unknown[]): unknown {
  const value = Reflect.get(owner, key);
  if (typeof value !== 'function') {
    throw new TypeError(`Expected generated ${key} function.`);
  }
  return Reflect.apply(value, owner, args);
}

afterEach(async () => {
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true });
  }
});

describe('fluo typegen navigation authoring', () => {
  it('compiles the single guard hook with typed token controls and bounded confirm options', async () => {
    const fixture = await createConsumerFixture();
    const consumerPath = join(fixture.cwd, 'guard-consumer.ts');
    await writeFile(
      consumerPath,
      [
        `import { useNavigationGuard, type ReactNavigationDecision, type ReactNavigationGuardOptions } from ${JSON.stringify(reactClientModulePath)};`,
        'const options: ReactNavigationGuardOptions = { when: true, beforeUnload: true, confirm: (intent, signal) => Promise.resolve(!signal.aborted && intent.type === "push") };',
        'const decision: ReactNavigationDecision | null = useNavigationGuard(options);',
        'decision?.proceed(); decision?.stay();',
        'const signal: AbortSignal | undefined = decision?.signal;',
        'void signal;',
      ].join('\n'),
      'utf8',
    );
    expect(compile(consumerPath).map((diagnostic) => diagnostic.code)).toEqual([]);
  });

  it('rejects wrong guard conditions and attempts to redirect captured controls', async () => {
    const fixture = await createConsumerFixture();
    const consumerPath = join(fixture.cwd, 'invalid-guard-consumer.ts');
    await writeFile(
      consumerPath,
      [
        `import { useNavigationGuard } from ${JSON.stringify(reactClientModulePath)};`,
        'const decision = useNavigationGuard({ when: "dirty" });',
        'decision?.proceed("/different-intent");',
      ].join('\n'),
      'utf8',
    );
    expect(
      compile(consumerPath)
        .map((diagnostic) => diagnostic.code)
        .sort(),
    ).toEqual([2322, 2554]);
  });

  it('rejects a void refresh implementation in the typed consumer interface', async () => {
    // Given: the consumer implements the obsolete document-reload return type.
    const fixture = await createConsumerFixture();
    const consumerPath = join(fixture.cwd, 'legacy-refresh-consumer.ts');
    await writeFile(
      consumerPath,
      [
        `import type { ReactRouter } from ${JSON.stringify(reactClientModulePath)};`,
        'const legacyRefresh: ReactRouter["refresh"] = () => undefined;',
        'void legacyRefresh;',
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks that consumer against the public router interface.
    const diagnostics = compile(consumerPath);

    // Then: the obsolete void signature is not assignable to the typed completion seam.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([2322]);
  });
});

describe('fluo typegen navigation authoring with generated routes', () => {
  // Only the generated text is shared. Each consumer gets its own module path and TypeScript program.
  let source: string;

  beforeAll(async () => {
    const cwd = await createWorkspace();
    try {
      await writeModuleManifest(cwd);
      source = await generateNavigationSource(cwd);
    } finally {
      await rm(cwd, { force: true, recursive: true });
    }
  });

  async function createGeneratedArtifact() {
    const { cwd } = await createConsumerFixture();
    const outputPath = join(cwd, 'generated', 'react-pages.ts');
    await mkdir(dirname(outputPath));
    await writeFile(outputPath, source, 'utf8');
    return { cwd, outputPath };
  }

  it('resolves generated Link props and push or replace calls to ordinary absolute hrefs', async () => {
    // Given: a generated artifact projected from static and parameterized HTTP page descriptors.
    const fixture = await createGeneratedArtifact();
    const generated = await tsImport(pathToFileURL(fixture.outputPath).href, import.meta.url);
    const routes = Reflect.get(generated, 'reactPageRoutes');
    if (typeof routes !== 'object' || routes === null) {
      throw new TypeError('Expected generated reactPageRoutes object.');
    }
    const staticRoute = Reflect.get(routes, staticRouteId);
    const dynamicRoute = Reflect.get(routes, dynamicRouteId);
    if (
      typeof staticRoute !== 'object' ||
      staticRoute === null ||
      typeof dynamicRoute !== 'object' ||
      dynamicRoute === null
    ) {
      throw new TypeError('Expected generated static and parameterized route objects.');
    }
    const pushed: string[] = [];
    const replaced: string[] = [];
    const navigator = {
      push: (href: string) => pushed.push(href),
      replace: (href: string) => replaced.push(href),
    };

    // When: application code authors a real Link destination and programmatic navigation from route objects.
    const staticLink = invoke(staticRoute, 'link', []);
    const dynamicLink = invoke(dynamicRoute, 'link', [{ productId: 'sku /한글' }]);
    invoke(dynamicRoute, 'push', [navigator, { productId: 'sku /한글' }]);
    invoke(staticRoute, 'replace', [navigator]);

    // Then: every authoring flow resolves before the existing client runtime receives an absolute href.
    expect(staticLink).toEqual({ href: '/products' });
    expect(dynamicLink).toEqual({ href: '/products/sku%20%2F%ED%95%9C%EA%B8%80' });
    expect(pushed).toEqual(['/products/sku%20%2F%ED%95%9C%EA%B8%80']);
    expect(replaced).toEqual(['/products']);
  });

  it('compiles static and parameterized Link, push, and replace authoring', async () => {
    // Given: a consumer using only route identities inferred from its generated artifact.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'valid-navigation-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes, type ReactPageLinkProps } from './generated/react-pages.js';",
        `import { Link, type ReactRevalidationResult, type ReactRouter } from ${JSON.stringify(reactClientModulePath)};`,
        "const refreshResult: ReactRevalidationResult = { status: 'complete' };",
        'const navigator: ReactRouter = { sessionChanged: () => Promise.resolve(refreshResult), back: () => undefined, invalidate: () => undefined, openDocument: () => undefined, push: () => undefined, refresh: () => Promise.resolve(refreshResult), replace: () => undefined, retry: () => undefined };',
        "type ValidUnionParams = { readonly productId: 'sku-42' } | { readonly productId: 'sku-84' };",
        'declare const unionParams: ValidUnionParams;',
        "const params = { productId: 'sku-42' };",
        `const productHref: string = reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href(params);`,
        `const unionHref: string = reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href(unionParams);`,
        `const staticLinkProps: ReactPageLinkProps = reactPageRoutes[${JSON.stringify(staticRouteId)}].link();`,
        "Link({ ...staticLinkProps, children: 'Products' });",
        `Link({ ...reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link(params), children: 'Product' });`,
        `Link({ ...reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link(unionParams), children: 'Union product' });`,
        `reactPageRoutes[${JSON.stringify(staticRouteId)}].push(navigator);`,
        `reactPageRoutes[${JSON.stringify(staticRouteId)}].replace(navigator);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, params);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, { productId: 'sku-84' });`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, unionParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, unionParams);`,
        'void productHref;',
        'void unionHref;',
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks the complete declarative and programmatic authoring flow.
    const diagnostics = compile(consumerPath);

    // Then: static routes need no params and parameterized routes accept their complete param object.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([]);
  });

  it('rejects unknown route ids in typed navigation authoring', async () => {
    // Given: a consumer indexing the application-owned artifact with an unknown catalog id.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'unknown-route-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes } from './generated/react-pages.js';",
        'reactPageRoutes["GET /missing MissingRouter missing"].link();',
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks the unknown route callsite.
    const diagnostics = compile(consumerPath);

    // Then: the generated artifact rejects the unrecognized id.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([7053]);
  });

  it('rejects missing params for parameterized Link, push, and replace authoring', async () => {
    // Given: a parameterized generated route and a structurally compatible HTTP-first navigator.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'missing-navigation-params-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes, type ReactPageNavigator } from './generated/react-pages.js';",
        'const navigator: ReactPageNavigator = { push: () => undefined, replace: () => undefined };',
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href({});`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link();`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator);`,
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks calls that omit every required path param.
    const diagnostics = compile(consumerPath);

    // Then: all three generated authoring methods require the parameter object.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([2345, 2554, 2554, 2554]);
  });

  it('rejects extra params for static and parameterized Link, push, and replace authoring', async () => {
    // Given: generated static and parameterized routes plus calls containing unsupported params.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'extra-navigation-params-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes, type ReactPageNavigator } from './generated/react-pages.js';",
        'const navigator: ReactPageNavigator = { push: () => undefined, replace: () => undefined };',
        `reactPageRoutes[${JSON.stringify(staticRouteId)}].link({});`,
        `reactPageRoutes[${JSON.stringify(staticRouteId)}].push(navigator, {});`,
        `reactPageRoutes[${JSON.stringify(staticRouteId)}].replace(navigator, {});`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link({ productId: 'sku-42', extra: 'value' });`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, { productId: 'sku-42', extra: 'value' });`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, { productId: 'sku-42', extra: 'value' });`,
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks static params and excess dynamic param keys.
    const diagnostics = compile(consumerPath);

    // Then: static methods accept no param object and dynamic methods reject unknown keys.
    expect(diagnostics.map((diagnostic) => diagnostic.code).sort()).toEqual([2322, 2322, 2322, 2554, 2554, 2554]);
  });

  it('rejects aliased extra params for href, Link, push, and replace authoring', async () => {
    // Given: an aliased params object whose required key is accompanied by one unsupported key.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'aliased-extra-navigation-params-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes, type ReactPageNavigator } from './generated/react-pages.js';",
        'const navigator: ReactPageNavigator = { push: () => undefined, replace: () => undefined };',
        "const params = { productId: 'sku-42', extra: 'value' };",
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href(params);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link(params);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, params);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, params);`,
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks calls that cannot rely on fresh-object excess-property checks.
    const diagnostics = compile(consumerPath);

    // Then: every generated parameterized method rejects the aliased extra key.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([2345, 2345, 2345, 2345]);
  });

  it('rejects extra params from every member of union aliases', async () => {
    // Given: one union with a valid branch and one with a different unsupported key in every branch.
    const fixture = await createGeneratedArtifact();
    const consumerPath = join(fixture.cwd, 'union-extra-navigation-params-consumer.ts');
    await writeFile(
      consumerPath,
      [
        "import { reactPageRoutes, type ReactPageNavigator } from './generated/react-pages.js';",
        'const navigator: ReactPageNavigator = { push: () => undefined, replace: () => undefined };',
        'type SometimesExtraParams = { readonly productId: string } | { readonly productId: string; readonly extra: string };',
        'type DistinctExtraParams = { readonly productId: string; readonly first: string } | { readonly productId: string; readonly second: string };',
        'declare const sometimesExtraParams: SometimesExtraParams;',
        'declare const distinctExtraParams: DistinctExtraParams;',
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href(sometimesExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link(sometimesExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, sometimesExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, sometimesExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].href(distinctExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].link(distinctExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].push(navigator, distinctExtraParams);`,
        `reactPageRoutes[${JSON.stringify(dynamicRouteId)}].replace(navigator, distinctExtraParams);`,
      ].join('\n'),
      'utf8',
    );

    // When: TypeScript checks union aliases whose non-common keys would disappear from keyof.
    const diagnostics = compile(consumerPath);

    // Then: every generated parameterized method rejects both invalid union shapes.
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([2345, 2345, 2345, 2345, 2345, 2345, 2345, 2345]);
  });
});
