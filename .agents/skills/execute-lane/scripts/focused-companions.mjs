import { globSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { join, matchesGlob } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { baseSource, git } from './git-source.mjs';

const discovery = 'tooling/release/security-dependency-consumers.test.ts';
const babel = 'tooling/babel/babel8-baseline.test.ts';
const vite = 'tooling/governance/vite-compatibility-contract.test.ts';
const packageGuide = /^packages\/[\w.-]+\/docs\/.+\.md$/u;
const owner = /^(?:packages|tooling|integration-apps)(?:\/(?:[^/]+\/package\.json|[^/.]+))?$/u;
const discoveryInputs = new Set(['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc']);
const sharedDeclarations = new Set([
  'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc',
  '.node-version', '.nvmrc', 'tooling/ci/environment.lock.json',
]);
const babelManifests = new Set([
  'packages/vite/package.json', 'packages/platform-nextjs/package.json',
  'integration-apps/fluo-blog/package.json', 'integration-apps/react-vite-ssr/package.json',
]);

const productBoundaries = [
  [/^packages\/cron\/src\/(?:task-discovery|module|scheduler|service|metadata|decorators)\.ts$/u,
    'cron', ['singleton-discovery', 'discovery-contract', 'decorator-inheritance'], 'singleton identity, discovery and inherited methods'],
  [/^packages\/config\/src\/(?:reload[^/]*|service|module)\.ts$/u,
    'config', ['reload-module', 'reload-module-watch'], 'reload reentry and observer cleanup'],
  [/^packages\/platform-cloudflare-workers\/src\/adapter\.ts$/u,
    'platform-cloudflare-workers', ['adapter-lifecycle'], 'host reuse and repeated close'],
  [/^packages\/mongoose\/src\/[^/]*(?:transaction|module|service)[^/]*\.ts$/u,
    'mongoose', ['request-transaction', 'transaction-compat'], 'transaction and child lifetime'],
  [/^packages\/discord\/src\/(?:service|channel|webhook[^/]*)\.ts$/u,
    'discord', ['webhook-cancellation'], 'cross-realm cancellation'],
  [/^packages\/i18n\/src\/(?:icu[^/]*|service|module)\.ts$/u,
    'i18n', ['icu', 'index'], 'ICU messages and interpolation'],
  [/^packages\/redis\/src\/(?:module|tokens|service)\.ts$/u,
    'redis', ['module', 'tokens.module-copies'], 'provider scope and token identity'],
];

// Paths are repository-relative, including removed paths from the base inventory.
export function selectFocusedCompanions(paths) {
  const selected = new Map();
  function add(file, path, reason, argv = ['pnpm', 'vitest', 'run', '--project', 'tooling', file, '--maxWorkers=1']) {
    if (!selected.has(file)) selected.set(file, { file, argv, reasons: [] });
    selected.get(file).reasons.push({ path, reason });
  }

  for (const path of [...new Set(paths)].sort()) {
    if (!/\.(?:spec|test)\.ts$/u.test(path)) {
      for (const [pattern, pkg, suites, boundary] of productBoundaries) {
        if (!pattern.test(path)) continue;
        for (const name of suites) {
          const target = `packages/${pkg}/src/${name}.test.ts`;
          add(target, path, boundary, ['pnpm', 'exec', 'vitest', 'run', '--project', 'packages', target, '--maxWorkers=1']);
        }
      }
    }
    if (packageGuide.test(path) || /^docs\/(?:contracts|reference|guides|getting-started)\/.+\.md$/u.test(path)
      || /^docs\/CONTEXT(?:\.ko)?\.md$/u.test(path)) {
      add('tooling/docs/verify-docs-knowledge.mjs', path, 'documentation ownership and evidence', ['pnpm', 'verify:docs']);
    }
    if (/^tooling\/ci\/(?:local-verification-manifest\.json|verification-plan\.mjs|detect-pr-verification-scope\.mjs)$/u.test(path)) {
      const plan = 'tooling/ci/verification-plan.test.mjs';
      add(plan, path, 'CI task and aggregation contract', ['node', '--test', plan]);
    }
    if (owner.test(path) || discoveryInputs.has(path)) {
      add(discovery, path, 'workspace owner or discovery input');
    }
    if (sharedDeclarations.has(path) || babelManifests.has(path) || path === 'tooling/babel/babel.config.cjs') {
      add(babel, path, 'shared Babel or Node toolchain declaration');
    }
    if (sharedDeclarations.has(path) || /^packages\/[^/]+\/package\.json$/u.test(path)
      || path === 'integration-apps/react-vite-ssr/package.json' || path === 'vite.config.ts' || path === 'vitest.config.ts') {
      add(vite, path, 'workspace Vite/Vitest or Node toolchain declaration');
    }
    if (/^tooling\/benchmarks\/.+\.(?:test|spec)\.(?:ts|mjs)$/u.test(path)
      && !/^tooling\/benchmarks\/http-comparison\/src\/(?:nestjs|nestjs-express)\/.*\.ts$/u.test(path)) {
      add(path, path, 'benchmark test covered by Oxlint', ['pnpm', 'exec', 'oxlint', '--no-error-on-unmatched-pattern', path]);
    }
  }
  return [...selected.values()].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}

// A format-only claim is not a waiver. These direct signals supplement the
// lead's assessment of shared resources and indirect callers.
const resourcePath = /(?:^|[./_-])(?:node|workers?|process|subprocess|watch|watcher|locks?|redis|native|socket|server|listener|shutdown|fixtures?|reload|lifecycle|sandbox|spawn|signal|timer)(?:[./_-]|$)/iu;
const resourceName = /^(?:process|global|globalThis|spawn|fork|execFile|listen|watch|setInterval|setTimeout|setImmediate|fetch|Worker|WebSocket|require)$/u;

// Unclassified builtins may install process-wide hooks, even in test-only files.
function resourceModule(name) {
  return (name.startsWith('node:') || isBuiltin(name))
    && !/^(?:node:)?(?:assert(?:\/strict)?|path(?:\/(?:posix|win32))?|url|test)$/u.test(name);
}

function usesResources(path, source) {
  if (path.endsWith('.css')) { return false; }
  const ts = createRequire(import.meta.url)('typescript');
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  function visit(node) {
    // A runner-selection read is not a mutation. All other process references,
    // including destructuring, aliases and computed properties, are conservative.
    if (ts.isConditionalExpression(node) && node.condition.getText(file) === 'process.env.VITEST') {
      return visit(node.whenTrue) || visit(node.whenFalse);
    }
    if (ts.isIdentifier(node) && resourceName.test(node.text)) { return true; }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier?.text === 'node:fs' && node.importClause?.getText(file).replace(/\s/gu, '') === '{readFileSync}') {
        return false;
      }
      if (node.moduleSpecifier && resourceModule(node.moduleSpecifier.text)) { return true; }
    }
    if (ts.isExternalModuleReference(node)) { return true; }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const specifier = node.arguments[0];
      if (!specifier) { return true; }
      if (ts.isStringLiteralLike(specifier)) { return resourceModule(specifier.text) || ts.forEachChild(node, visit); }
      // A module-relative URL with a cache-busting query still names a local file.
      if (!/^`\$\{new URL\(['"]\.\.?\/[^'"]+['"],\s*import\.meta\.url\)\.href\}\?[^$`]*`$/u.test(specifier.getText(file))) {
        return true;
      }
    }
    return ts.forEachChild(node, visit);
  }
  return file.parseDiagnostics.length > 0 || visit(file);
}
const prose = /^(?:docs\/.+\.(?:md|png|jpg|svg|webp)|(?:packages\/[\w.-]+\/)?(?:README|CONTRIBUTING)(?:\.ko)?\.md|\.changeset\/[a-z0-9][a-z0-9-]*\.md)$/u;
const nodeInputs = [
  'tooling/ci/*.test.mjs', 'packages/cli/scripts/*.test.mjs', 'tooling/testing/redis-native-fixture.test.mjs',
  'tooling/testing/node-runtime-floor.test.mjs', 'tooling/testing/duplicate-module-safety.test.mjs',
  '.agents/skills/execute-lane/scripts/*.test.mjs',
];

export function nodeSuiteFiles(root, head = 'HEAD') {
  // Git status alone can hide paths. Derive the expected suite independently
  // of shell expansion and compare the bytes Node will actually execute.
  const blobs = new Map();
  for (const entry of git(root, 'ls-tree', '-r', '-z', head).split('\0')) {
    if (!entry) { continue; }
    const file = entry.slice(entry.indexOf('\t') + 1);
    if (file !== 'package.json' && !nodeInputs.some(pattern => matchesGlob(file, pattern))) { continue; }
    const blob = /^100(?:644|755) blob ([a-f0-9]{40})\t/u.exec(entry);
    if (!blob) { throw new TypeError(`Non-regular Node inventory input: ${file}`); }
    blobs.set(file, blob[1]);
  }
  const files = [...blobs.keys()].filter(file => file !== 'package.json').sort();
  const groups = nodeInputs.map(pattern => globSync(pattern, { cwd: root }));
  if (!blobs.has('package.json') || groups.some(group => !group.length) || !isDeepStrictEqual(groups.flat().sort(), files)
    || [...blobs.keys()].some(file => !lstatSync(join(root, file)).isFile() || realpathSync(join(root, file)) !== join(root, file))) {
    throw new TypeError('Node inventory differs from the committed file set');
  }
  const actual = git(root, 'hash-object', '--no-filters', '--', ...blobs.keys()).split('\n');
  if (!isDeepStrictEqual(actual, [...blobs.values()])
    || git(root, 'ls-files', '-v', '-z').split('\0').some(entry => entry && !entry.startsWith('H '))) {
    throw new TypeError('Node inventory has modified inputs or hidden checkout entries');
  }
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (scripts?.['test:node'] !== `node --test ${nodeInputs.join(' ')}`) {
    throw new TypeError('Unknown test:node script');
  }
  return files;
}

export function selectNodeImpact(changedPaths, resourceImpact = false, root = process.cwd(), previousSource = baseSource(root)) {
  const paths = [...new Set(changedPaths)].sort();
  const full = reason => ({ paths, impacted: true, reason, argv: ['pnpm', 'test:node'],
    cost: 'Run the original full inter-file concurrent suite after focused checks.' });
  if (resourceImpact) {
    return full('Explicit subprocess, watch or shared resource impact.');
  }
  if (!paths.length) {
    return full('Unknown impact: no paths supplied.');
  }
  try {
    const products = [];
    for (const path of paths) {
      if (!path || path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..')) {
        return full('Unknown or non-canonical path.');
      }
      const document = (prose.test(path) || packageGuide.test(path))
        && !/(?:^|\/)(?:fixtures?|generated|__fixtures__)\//u.test(path);
      const source = /^packages\/([\w.-]+)\/src\/(.+\.(?:tsx?|css))$/u.exec(path);
      if (!document && (!source || source[1] === 'cli' || resourcePath.test(path))) {
        return full(`Shared, resource-sensitive or unknown input: ${path}`);
      }
      const previous = previousSource(path, !document);
      const file = join(root, path);
      const current = lstatSync(file, { throwIfNoEntry: false });
      if (!current) {
        // Preflight can name a planned Changeset before it exists.
        if (document && (previous !== undefined || path.startsWith('.changeset/'))) { continue; }
        return full(`Missing source: ${path}`);
      }
      if (!current.isFile() || realpathSync(file) !== file) { return full(`Non-regular input: ${path}`); }
      if (document) { continue; }
      if (usesResources(path, readFileSync(file, 'utf8')) || usesResources(path, previous ?? '')) {
        return full(`Resource isolation not established: ${path}`);
      }
      // Test-only and Studio presentation edits do not change the shipped Node entry.
      if (!/\.test\.tsx?$/u.test(path) && !/^packages\/studio\/src\/(?:.*\/ui\/.*\.tsx|styles\.css)$/u.test(path)) {
        products.push(path);
      }
    }
    // Keep the original companion CLI independent of optional graph inputs.
    const { resolveVerificationScope } = createRequire(import.meta.url)('../../../../tooling/ci/detect-pr-verification-scope.mjs');
    const scope = resolveVerificationScope(paths, { root });
    if (scope.mode === 'full') { return full(scope.reason); }
    const files = nodeSuiteFiles(root);
    if (products.length) {
      const affected = products.length === paths.length ? scope : resolveVerificationScope(products, { root });
      if (affected.mode !== 'scoped' || !affected.graphDigest || affected.toolingPaths.length || affected.tasks.length
        || affected.packageDirectories.some(dir => dir.startsWith('tooling/') || dir === 'packages/cli')) {
        return full(`Shared verification dependency: ${affected.reason}`);
      }
    }
    return { paths, impacted: false, argv: [], graphDigest: scope.graphDigest,
      reason: scope.mode === 'docs' ? scope.reason : 'Resource-isolated package change; retain focused and companion checks.',
      cost: `Focused checks avoid an additional local run of ${files.length} concurrent Node test files.` };
  } catch {
    return full('Unknown impact: unavailable source, Git base, Node inputs or workspace graph.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = readFileSync(0, 'utf8').split('\0').filter(Boolean);
  const companions = selectFocusedCompanions(paths);
  const flags = process.argv.slice(2);
  const bases = flags.filter(flag => /^--base=[0-9a-f]{40}$/u.test(flag));
  if (flags.length && (flags[0] !== '--node-impact' || bases.length > 1
    || flags.slice(1).some(flag => flag !== '--resource-impact' && flag !== bases[0]))) {
    throw new Error('Expected [--node-impact [--base=<commit SHA>] [--resource-impact]]');
  }
  const root = process.cwd();
  const result = flags.length ? { companions, nodeImpact: selectNodeImpact(paths, flags.includes('--resource-impact'),
    root, baseSource(root, bases[0]?.slice('--base='.length))) } : companions;
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
