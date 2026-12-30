import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

import { afterEach, describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const workspaceRoot = resolve(packageRoot, '../..');
const fixtureRoots: string[] = [];

function createPhysicalPackageRoot(root: string, name: 'core' | 'persistence' | 'react'): string {
  const packageDirectory = join(root, 'node_modules', '@fluojs', name);
  const sourceDirectory = join(workspaceRoot, 'packages', name);

  mkdirSync(packageDirectory, { recursive: true });
  cpSync(join(sourceDirectory, 'dist'), join(packageDirectory, 'dist'), { recursive: true });
  cpSync(join(sourceDirectory, 'package.json'), join(packageDirectory, 'package.json'));
  return packageDirectory;
}

function runPhysicalCopyFixture(source: string): void {
  const root = join(tmpdir(), `fluo-physical-duplicate-copy-${crypto.randomUUID()}`);
  const copyARoot = join(root, 'copy-a');
  const copyBRoot = join(root, 'copy-b');
  fixtureRoots.push(root);
  mkdirSync(root, { recursive: true });
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  symlinkSync(join(packageRoot, 'node_modules', 'react'), join(root, 'node_modules', 'react'), 'dir');
  symlinkSync(join(packageRoot, 'node_modules', 'react-dom'), join(root, 'node_modules', 'react-dom'), 'dir');

  for (const copyRoot of [copyARoot, copyBRoot]) {
    createPhysicalPackageRoot(copyRoot, 'persistence');
    createPhysicalPackageRoot(copyRoot, 'core');
    createPhysicalPackageRoot(copyRoot, 'react');
    mkdirSync(join(copyRoot, 'node_modules'), { recursive: true });
    symlinkSync(join(packageRoot, 'node_modules', 'react'), join(copyRoot, 'node_modules', 'react'), 'dir');
    symlinkSync(join(packageRoot, 'node_modules', 'react-dom'), join(copyRoot, 'node_modules', 'react-dom'), 'dir');
    symlinkSync(join(workspaceRoot, 'packages', 'http'), join(copyRoot, 'node_modules', '@fluojs', 'http'), 'dir');
  }

  const fixturePath = join(root, 'fixture.mjs');
  writeFileSync(fixturePath, source.replaceAll('__FIXTURE_ROOT__', pathToFileURL(`${root}/`).href));
  const result = spawnSync(process.execPath, [fixturePath], { encoding: 'utf8' });

  expect(result.status, result.stderr).toBe(0);
}

afterEach(() => {
  for (const root of fixtureRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe('physical duplicate package roots', () => {
  it('rejects an incompatible metadata registry before compatible core roots exchange metadata', () => {
    // Given: two copied @fluojs/core package roots and an incompatible registry generation.
    runPhysicalCopyFixture(`
      import assert from 'node:assert/strict';
      const root = '__FIXTURE_ROOT__';
      const copyA = new URL('./copy-a/node_modules/@fluojs/core/dist/metadata/shared.js', root);
      const copyB = new URL('./copy-b/node_modules/@fluojs/core/dist/metadata/shared.js', root);
      globalThis[Symbol.for('fluo.metadata.registry')] = { version: 999 };
      globalThis[Symbol.for('fluo.metadata.registry.v1')] = { version: 1 };

      const metadataA = await import(copyA.href);
      const metadataB = await import(copyB.href);
      const target = {};
      const key = Symbol.for('fluo.test.physical-metadata');
      metadataA.getGlobalMetadataWeakMap(key).set(target, 'written-by-a');

      assert.equal(metadataB.getGlobalMetadataWeakMap(key).get(target), 'written-by-a');
    `);
  });

  it('rejects an incompatible router Context while compatible React roots retain provider and SSR boundaries', () => {
    // Given: two copied @fluojs/react package roots and an incompatible router Context generation.
    runPhysicalCopyFixture(`
      import assert from 'node:assert/strict';
      import { createElement } from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      const root = '__FIXTURE_ROOT__';
      const clientAUrl = new URL('./copy-a/node_modules/@fluojs/react/dist/client.js', root);
      const clientBUrl = new URL('./copy-b/node_modules/@fluojs/react/dist/client.js', root);
      const diagnosticsAUrl = new URL('./copy-a/node_modules/@fluojs/react/dist/diagnostics.js', root);
      const diagnosticsBUrl = new URL('./copy-b/node_modules/@fluojs/react/dist/diagnostics.js', root);
      globalThis[Symbol.for('fluo.react.client-router-context')] = { version: 999 };
      globalThis[Symbol.for('fluo.react.client-router-context.v1')] = { version: 1 };

      const clientA = await import(clientAUrl.href);
      const clientB = await import(clientBUrl.href);
      const diagnosticsA = await import(diagnosticsAUrl.href);
      const diagnosticsB = await import(diagnosticsBUrl.href);
      const error = new Error('physical-copy');
      const context = { metadata: {} };
      function CopyBPathname() {
        return createElement('output', null, clientB.usePathname());
      }

      const html = renderToStaticMarkup(
        createElement(
          clientA.ReactClientRouterProvider,
          { initialSnapshot: clientA.createReactRouteSnapshot({ url: '/physical' }) },
          createElement(CopyBPathname),
        ),
      );
      diagnosticsA.markReactSsrDiagnostic(context, error, {
        code: 'react-ssr-pre-commit-shell-failure',
        error,
        phase: 'pre-commit-shell',
      });

      assert.equal(html, '<output>/physical</output>');
      assert.deepEqual(diagnosticsB.readReactSsrDiagnosticMarker(context, error), {
        code: 'react-ssr-pre-commit-shell-failure',
        error,
        phase: 'pre-commit-shell',
      });
      assert.equal(diagnosticsB.readReactSsrDiagnosticMarker(context, error), undefined);
    `);
  });
});

describe('built public React subpaths in an independent Node consumer', () => {
  const consumerSource = `
    import assert from 'node:assert/strict';
    import { registerHooks, isBuiltin } from 'node:module';
    const [subpath, entry] = process.argv.slice(2);
    const specifier = '@fluojs/react' + subpath;
    const stable = subpath === '' || subpath === '/client';
    const packageDist = new URL('./node_modules/@fluojs/react/dist/', import.meta.url).href;
    if (stable) {
      registerHooks({
        resolve(id, context, next) {
          if (subpath === '' && (isBuiltin(id) || id === 'vite' || id.startsWith('vite/')
              || id.startsWith('react-dom/server') || id.startsWith('react-server-dom-'))) {
            assert.fail('forbidden stable dependency: ' + id);
          }
          const resolved = next(id, context);
          if (resolved.url.startsWith(packageDist)) {
            const relative = resolved.url.slice(packageDist.length);
            if (relative.startsWith('experimental/') || relative.includes('server-function')
                || (subpath === '' && (relative === 'vite.js' || relative === 'client.js'
                  || relative.startsWith('vite/') || relative.startsWith('client/')))) {
              assert.fail('forbidden stable dependency: ' + relative);
            }
          }
          return resolved;
        },
      });
    }
    assert.equal(import.meta.resolve(specifier), new URL(entry, packageDist).href, 'public export mapping');
    const api = await import(specifier);
    const experimental = [
      'REACT_RSC_DIAGNOSTIC_CODES',
      'REACT_RSC_FLIGHT_CONTENT_TYPE',
      'REACT_RSC_SUPPORTED_VERSION',
      'REACT_SERVER_FUNCTION_ERROR_CODES',
      'REACT_SERVER_FUNCTION_REQUEST_HEADER',
      'ReactServerFunctionClientError',
      'ReactServerFunctionConfigurationError',
      'createReactFlightResponse',
      'createReactRscManifest',
      'createReactServerFunctionClient',
      'createReactServerFunctionRegistry',
      'inspectReactRscEnvironment',
    ];
    if (stable) {
      for (const key of experimental) assert.equal(key in api, false, 'experimental export: ' + key);
      assert.equal('createReactViteAssetManifest' in api, false);
      if (subpath === '') {
        assert.deepEqual(Object.keys(api).sort(), [
          'PageLayout', 'PageMetadata', 'Path', 'REACT_PAGE_RENDERER',
          'REACT_RENDER_POLICY_DIAGNOSTIC_CODES', 'REACT_SSR_DIAGNOSTIC_CODES',
          'REACT_SSR_DIAGNOSTIC_PHASES', 'ReactModule', 'ReactNavigationPage',
          'ReactRenderPolicyConfigurationError', 'ReactSsrDiagnosticError', 'Router',
          'SuspenseFallback', 'createReactErrorRepresentationProvider', 'createReactPageCatalog',
          'createReactPageMetadataElements', 'createReactServerEntry', 'getReactPathMetadata',
          'getReactRenderPolicies', 'getReactRouterMetadata', 'isReactSsrDiagnosticError',
          'renderReactResponse', 'resolveReactPageMetadata',
        ], 'stable root runtime inventory');
      } else {
        assert.equal(typeof api.ReactClientRouterProvider, 'function');
        assert.equal(typeof api.usePathname, 'function');
      }
    } else if (subpath === '/vite') {
      const result = api.createReactViteAssetManifest({
        base: '/static/',
        entries: { client: 'client.tsx', server: 'server.tsx' },
        manifest: {
          'client.tsx': { file: 'client.js' },
          'server.tsx': { file: 'server.js' },
        },
      });
      assert.equal(result.ok, true);
      assert.deepEqual(result.manifest.js.modules, ['/static/client.js']);
    } else {
      assert.deepEqual(Object.keys(api).sort(), experimental, 'experimental runtime inventory');
    }
  `;

  function runConsumer(subpath: string, entry: string, mutate?: (directory: string) => void) {
    const root = join(tmpdir(), `fluo-built-react-consumer-${crypto.randomUUID()}`);
    fixtureRoots.push(root);
    const directory = createPhysicalPackageRoot(root, 'react');
    symlinkSync(join(packageRoot, 'node_modules'), join(directory, 'node_modules'), 'dir');
    const fixture = join(root, 'consumer.mjs');
    writeFileSync(fixture, consumerSource);
    mutate?.(directory);
    return spawnSync(process.execPath, [fixture, subpath, entry], { encoding: 'utf8', timeout: 15_000 });
  }

  const subpaths = [
    ['', 'index.js'],
    ['/client', 'client.js'],
    ['/vite', 'vite.js'],
    ['/experimental/rsc', 'experimental/rsc.js'],
  ] as const;

  it.each([
    ['', 'index.js', './vite.js', 'vite.js'],
    ['', 'index.js', 'vite', 'vite'],
    ['', 'index.js', './client.js', 'client.js'],
    ['', 'index.js', 'node:fs', 'node:fs'],
    ['', 'index.js', 'react-dom/server', 'react-dom/server'],
    ['', 'index.js', 'react-server-dom-webpack/server', 'react-server-dom-webpack/server'],
    ['', 'index.js', './experimental/server-functions-client.js', 'experimental/server-functions-client.js'],
    ['/client', 'client.js', './experimental/server-functions-client.js', 'experimental/server-functions-client.js'],
  ])('rejects an unintended built dependency from %s (%s importing %s)', (subpath, entry, dependency, forbidden) => {
    const result = runConsumer(subpath, entry, (directory) => {
      const path = join(directory, 'dist', entry);
      writeFileSync(path, `${readFileSync(path, 'utf8')}\nimport ${JSON.stringify(dependency)};\n`);
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`forbidden stable dependency: ${forbidden}`);
  });

  it.each([
    ['/vite', 'vite.js', 'missing'],
    ['/vite', 'vite.js', 'wrong'],
    ['/experimental/rsc', 'experimental/rsc.js', 'missing'],
    ['/experimental/rsc', 'experimental/rsc.js', 'wrong'],
  ])('rejects a malformed %s export mapping (%s, %s)', (subpath, entry, mutation) => {
    const result = runConsumer(subpath, entry, (directory) => {
      const path = join(directory, 'package.json');
      const manifest: { exports: Record<string, unknown> } = JSON.parse(readFileSync(path, 'utf8'));
      if (mutation === 'missing') {
        delete manifest.exports[`.${subpath}`];
      } else {
        manifest.exports[`.${subpath}`] = { import: './dist/index.js' };
      }
      writeFileSync(path, JSON.stringify(manifest));
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(mutation === 'missing' ? 'ERR_PACKAGE_PATH_NOT_EXPORTED' : 'public export mapping');
  });

  it.each(['added', 'removed'])('rejects an %s experimental runtime export', (mutation) => {
    const result = runConsumer('/experimental/rsc', 'experimental/rsc.js', (directory) => {
      const path = join(directory, 'dist/experimental/rsc.js');
      const source = readFileSync(path, 'utf8');
      writeFileSync(
        path,
        mutation === 'added'
          ? `${source}\nexport const extraRuntimeExport = true;\n`
          : source.replace("export { inspectReactRscEnvironment } from './rsc-diagnostics.js';", ''),
      );
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('experimental runtime inventory');
  });

  it.each(subpaths)('resolves and consumes the public %s subpath after isolated mutations', (subpath, entry) => {
    const result = runConsumer(subpath, entry);
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  });
});
