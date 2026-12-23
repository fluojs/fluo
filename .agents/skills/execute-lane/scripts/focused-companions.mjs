import { readFileSync } from 'node:fs';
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = readFileSync(0, 'utf8').split('\0').filter(Boolean);
  console.log(JSON.stringify(selectFocusedCompanions(paths), null, 2));
}
