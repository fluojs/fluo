import { globSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const discovery = 'tooling/release/security-dependency-consumers.test.ts';
const babel = 'tooling/babel/babel8-baseline.test.ts';
const vite = 'tooling/governance/vite-compatibility-contract.test.ts';
const owner = /^(?:packages|tooling|examples)(?:\/(?:[^/]+\/package\.json|[^/.]+))?$/u;
const discoveryInputs = new Set(['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc']);
const sharedDeclarations = new Set([
  'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.npmrc',
  '.node-version', '.nvmrc', 'tooling/ci/environment.lock.json',
]);
const babelManifests = new Set([
  'packages/vite/package.json', 'packages/platform-nextjs/package.json',
  'examples/fluo-blog/package.json', 'examples/react-vite-ssr/package.json',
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
    if (/^docs\/(?:contracts|reference|guides|getting-started)\/.+\.md$/u.test(path) || /^docs\/CONTEXT(?:\.ko)?\.md$/u.test(path)) {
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
      || path === 'examples/react-vite-ssr/package.json' || path === 'vite.config.ts' || path === 'vitest.config.ts') {
      add(vite, path, 'workspace Vite/Vitest or Node toolchain declaration');
    }
    if (/^tooling\/benchmarks\/.+\.(?:test|spec)\.(?:ts|mjs)$/u.test(path)
      && !/^tooling\/benchmarks\/http-comparison\/src\/(?:nestjs|nestjs-express)\/.*\.ts$/u.test(path)) {
      add(path, path, 'benchmark test covered by Biome', ['pnpm', 'exec', 'biome', 'lint', path]);
    }
  }
  return [...selected.values()].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}

// Only these investigated boundaries are exclusion candidates. A leaf in the
// workspace graph alone says nothing about subprocesses or shared resources.
const isolatedProducts = new Set([
  'packages/cron/src/expressions.ts', 'packages/cron/src/expression-contract.test.ts',
  'packages/cron/src/task-discovery.ts', 'packages/cron/src/singleton-discovery.test.ts',
  'packages/cron/src/discovery-contract.test.ts', 'packages/cron/src/decorator-inheritance.test.ts',
  'packages/i18n/src/icu-pattern.ts', 'packages/i18n/src/icu.ts', 'packages/i18n/src/icu.test.ts',
  'packages/discord/src/status.ts', 'packages/discord/src/status.test.ts',
]);
const nodeInputs = [
  'tooling/ci/*.test.mjs', 'packages/cli/scripts/*.test.mjs', 'tooling/testing/redis-native-fixture.test.mjs',
  'tooling/testing/node-runtime-floor.test.mjs', 'tooling/testing/duplicate-module-safety.test.mjs',
  '.agents/skills/execute-lane/scripts/*.test.mjs',
];

export function selectNodeImpact(changedPaths, resourceImpact = false) {
  const paths = [...new Set(changedPaths)].sort();
  const full = reason => ({ paths, impacted: true, reason, argv: ['pnpm', 'test:node'],
    cost: 'Run the original full inter-file concurrent suite after focused checks.' });
  if (resourceImpact) {
    return full('Explicit subprocess, watch or shared resource impact.');
  }
  if (!paths.length) {
    return full('Unknown impact: no paths supplied.');
  }
  const products = paths.filter(path => !/^\.changeset\/[a-z0-9][a-z0-9-]*\.md$/u.test(path));
  for (const path of products) {
    if (/^(?:tooling|packages\/cli|\.agents)\//u.test(path) || sharedDeclarations.has(path)) {
      return full(`Node suite, tooling, CLI or shared execution input: ${path}`);
    }
    if (!isolatedProducts.has(path)) {
      return full(`Resource isolation not established: ${path}`);
    }
  }
  const root = new URL('../../../../', import.meta.url);
  try {
    const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    if (manifest.scripts?.['test:node'] !== `node --test ${nodeInputs.join(' ')}`) {
      return full('Unknown test:node input set or concurrency options.');
    }
    const counts = nodeInputs.map(pattern => globSync(pattern, { cwd: root }).length);
    if (counts.includes(0) || !products.every(path => lstatSync(new URL(path, root)).isFile())) {
      return full('Incomplete Node inventory or unavailable product source.');
    }
    // Keep the original companion CLI independent of optional graph inputs.
    const { resolveVerificationScope } = createRequire(import.meta.url)('../../../../tooling/ci/detect-pr-verification-scope.mjs');
    const scope = resolveVerificationScope(paths);
    const owners = new Set(products.map(path => path.split('/src/')[0]));
    if (scope.mode !== 'scoped' || !scope.graphDigest || scope.tasks.length || scope.toolingPaths.length
      || scope.packageDirectories.length !== owners.size || scope.packageDirectories.some(dir => !owners.has(dir))) {
      return full(`No isolated product closure: ${scope.reason}`);
    }
    return { paths, impacted: false, argv: [], graphDigest: scope.graphDigest,
      reason: `Audited isolated product boundaries; no additional reverse dependents or tooling companions: ${scope.packageDirectories.join(', ')}`,
      cost: `Focused checks avoid an additional local run of ${counts.reduce((sum, n) => sum + n, 0)} concurrent Node test files.` };
  } catch {
    return full('Unknown impact: unavailable Node inputs or workspace graph.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = readFileSync(0, 'utf8').split('\0').filter(Boolean);
  const companions = selectFocusedCompanions(paths);
  const flags = process.argv.slice(2);
  if (flags.length && (flags[0] !== '--node-impact' || flags.slice(1).some(flag => flag !== '--resource-impact'))) {
    throw new Error('Expected [--node-impact [--resource-impact]]');
  }
  const result = flags.length ? { companions, nodeImpact: selectNodeImpact(paths, flags.includes('--resource-impact')) } : companions;
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

// Preserve a selected concurrent check even if the final diff turns out to be narrower.
export function verificationOrder(requirements, paths) {
  const nodeImpact = selectNodeImpact(paths);
  const concurrent = requirements.filter(check => check.command === 'pnpm test:node');
  return { focused: requirements.filter(check => check.command !== 'pnpm test:node'), concurrent,
    nodeImpact: { ...nodeImpact, needsPreflight: nodeImpact.impacted && !concurrent.length } };
}
