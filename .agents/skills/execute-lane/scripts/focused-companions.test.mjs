import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectFocusedCompanions, selectNodeImpact } from './focused-companions.mjs';
import { baseSource } from './git-source.mjs';
import { git } from './guard.fixture.mjs';

const discovery = 'tooling/release/security-dependency-consumers.test.ts';
const babel = 'tooling/babel/babel8-baseline.test.ts';
const vite = 'tooling/governance/vite-compatibility-contract.test.ts';
const benchmark = 'tooling/benchmarks/react-app-comparison/tests/initial-readiness.test.mjs';
const files = (paths) => selectFocusedCompanions(paths).map(({ file }) => file);
const isolated = 'packages/discord/src/status.test.ts';
// These cases examine the checkout's own source, not a moving upstream.
// The isolated Git fixture below exercises the default remote and missing base.
const baseline = git(process.cwd(), 'rev-parse', 'HEAD');
const checkoutImpact = paths => selectNodeImpact(paths, false, process.cwd(), baseSource(process.cwd(), baseline));
const impactReport = (paths, ...flags) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('./focused-companions.mjs', import.meta.url)), '--node-impact', `--base=${baseline}`, ...flags],
  { input: `${paths.join('\0')}\0`, encoding: 'utf8' }));

test('impact CLI: isolated product and package tests retain companions without the full local suite', () => {
  const paths = [isolated, 'packages/cron/src/task-discovery.ts', 'packages/i18n/src/icu-pattern.ts', '.changeset/icu.md'];

  const report = impactReport(paths);

  assert.deepEqual(report.companions, selectFocusedCompanions(paths));
  assert.equal(report.nodeImpact.impacted, false);
  assert.deepEqual(report.nodeImpact.paths, [...paths].sort());
  assert.ok(report.nodeImpact.graphDigest);
  assert.match(report.nodeImpact.reason, /isolated/u);
  assert.ok(report.nodeImpact.cost);
  assert.deepEqual(impactReport([...paths.reverse(), isolated]), report);
});

test('impact CLI: shared resource signal overrides an isolated file name', () => {
  const { nodeImpact } = impactReport([isolated], '--resource-impact');

  assert.equal(nodeImpact.impacted, true);
  assert.match(nodeImpact.reason, /resource/u);
  assert.deepEqual(nodeImpact.argv, ['pnpm', 'test:node']);
});

test('impact: actual risky or unknown paths require the concurrent suite', () => {
  const triggers = ['tooling/ci/verification-plan.test.mjs', 'packages/cli/src/index.ts', 'packages/config/src/reload.ts',
    'packages/cron/src/distributed-lock-manager.ts', 'packages/cron/src/optional-redis-peer.test.ts',
    'tooling/testing/redis-native-fixture.test.mjs', '.agents/skills/execute-lane/scripts/guard.mjs',
    'packages/i18n/src/watch.test.ts', 'packages/core/src/index.ts', 'package.json', 'unknown'];

  for (const paths of [[], ...triggers.map(path => [isolated, path])]) {
    const result = checkoutImpact(paths);

    assert.equal(result.impacted, true, paths.join());
    assert.ok(result.reason);
    assert.deepEqual(result.argv, ['pnpm', 'test:node']);
  }
});

test('impact: explicit concurrency requirement survives an isolated diff', () => {
  const result = selectNodeImpact([isolated], true);

  assert.equal(result.impacted, true);
  assert.deepEqual(result.argv, ['pnpm', 'test:node']);
});

test('impact: ordinary product, test and presentation files retain focused coverage without root Node', () => {
  for (const path of ['packages/graphql/src/schema/schema.ts', 'packages/graphql/src/schema/schema.test.ts',
    'packages/cron/src/status.ts', 'packages/studio/src/shared/ui/EmptyState.tsx', 'packages/studio/src/styles.css']) {
    const report = impactReport([path, '.changeset/format.md']);

    assert.equal(report.nodeImpact.impacted, false, path);
    assert.ok(report.nodeImpact.graphDigest);
    assert.deepEqual(report.nodeImpact.argv, []);
  }
});

test('impact: validation data is not an HTTP import; actual subprocess and listener tests require Node', () => {
  assert.equal(impactReport(['packages/validation/src/validation.test.ts']).nodeImpact.impacted, false);
  for (const path of ['packages/vite/src/index.test.ts', 'packages/graphql/src/field-resolver-input.test.ts']) {
    assert.equal(impactReport([path]).nodeImpact.impacted, true, path);
  }
});

test('impact: package guides retain documentation coverage without exempting fixtures', () => {
  const guide = 'packages/graphql/docs/guides/resolvers.ko.md';
  const report = impactReport([guide]);

  assert.equal(report.nodeImpact.impacted, false);
  assert.deepEqual(report.companions.map(c => c.argv), [['pnpm', 'verify:docs']]);
  assert.equal(checkoutImpact([guide, 'packages/graphql/docs/fixtures/input.md']).impacted, true);
});

test('impact: a resource removed from a previously shared file still requires Node', () => {
  const path = 'packages/graphql/src/schema/schema.test.ts';
  for (const previous of ["import { request } from 'node:http';", "await import('fs/promises');",
    'await import(moduleName);', "require('node:' + moduleName);",
    "process.env.VITEST = 'true';", 'setTimeout(callback, 5);']) {
    assert.equal(selectNodeImpact([path], false, process.cwd(), () => previous).impacted, true, previous);
  }
});

test('impact CLI: compare both commits, including indirect access to process state', async t => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-node-impact-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (file, text) => {
    mkdirSync(join(cwd, dirname(file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const path = 'packages/example/src/example.test.ts';
  const inspect = (target, ...flags) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL('./focused-companions.mjs', import.meta.url)), '--node-impact', ...flags],
    { cwd, encoding: 'utf8', input: `${target}\0` })).nodeImpact;
  const report = (...flags) => inspect(path, ...flags);
  const commit = () => {
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-m', 'change test resource use');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  git(cwd, 'init', '-b', 'main');
  git(cwd, 'config', 'user.name', 'Fixture');
  git(cwd, 'config', 'user.email', 'fixture@example.invalid');
  const { scripts } = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url)));
  put('package.json', JSON.stringify({ scripts }));
  for (const pattern of scripts['test:node'].split(' ').slice(2)) { put(pattern.replace('*', 'one'), ''); }
  put('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
  put('packages/example/package.json', '{"name":"example"}');
  put(path, "import { request } from 'node:http';");
  const shared = commit();
  git(cwd, 'update-ref', 'refs/remotes/origin/main', shared);
  put(path, 'export const value = 42;');
  const ordinary = commit();

  assert.equal(report().impacted, true, 'removed network import');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', ordinary);
  assert.equal(report().impacted, false, 'ordinary source control');
  assert.equal(report(`--base=${shared}`).impacted, true);
  for (const source of ["global.process.env.X = 'y';", "global['process'].env.X = 'y';",
    "const { env } = process; env.X = 'y';", 'global.cache = new Map();']) {
    put(path, source);
    assert.equal(report().impacted, true, source);
  }
  put(path, 'export const value = 43;');
  git(cwd, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(report().impacted, true, 'unknown base');
  assert.equal(report(`--base=${ordinary}`).impacted, false);

  await t.test('process hooks and unclassified builtins are not ordinary test helpers', () => {
    put(path, "import { createHook } from 'node:async_hooks'; createHook({ init() {} }).enable();");
    assert.equal(report(`--base=${ordinary}`).impacted, true, 'async hook');
    put(path, "import { channel } from 'diagnostics_channel'; channel('example').subscribe(() => {});");
    assert.equal(report(`--base=${ordinary}`).impacted, true, 'diagnostics channel');
    put(path, "import assert from 'node:assert/strict'; assert.equal(42, 42);");
    assert.equal(report(`--base=${ordinary}`).impacted, false, 'ordinary assertion');
  });

  await t.test('neither side of a symlink replacement establishes source isolation', () => {
    put('packages/example/src/shared.ts', "process.env.X = 'y';");
    unlinkSync(join(cwd, path));
    symlinkSync('shared.ts', join(cwd, path));
    const link = commit();
    assert.equal(report(`--base=${ordinary}`).impacted, true, 'current link');
    unlinkSync(join(cwd, path));
    put(path, 'export const value = 44;');
    commit();
    assert.equal(report(`--base=${link}`).impacted, true, 'previous link');
  });

  await t.test('document names cannot hide links on either side of a change', () => {
    put('README.md', 'Guide');
    const regular = commit();
    assert.equal(inspect('README.md', `--base=${ordinary}`).impacted, false);
    unlinkSync(join(cwd, 'README.md'));
    symlinkSync('tooling/ci/one.test.mjs', join(cwd, 'README.md'));
    const link = commit();
    const currentLink = inspect('README.md', `--base=${regular}`);
    unlinkSync(join(cwd, 'README.md'));
    put('README.md', 'Updated guide');
    commit();
    const previousLink = inspect('README.md', `--base=${link}`);

    assert.deepEqual([currentLink.impacted, previousLink.impacted], [true, true]);
    assert.equal(inspect('README.md', `--base=${regular}`).impacted, false);
    assert.equal(inspect('README.md').impacted, true, 'missing default base');
  });
});

test('impact: prose skips Node, but not required docs checks or stricter mixed changes', () => {
  const paths = ['README.md', 'packages/graphql/README.md', 'docs/reference/node-support.md'];

  const report = impactReport(paths);

  assert.equal(report.nodeImpact.impacted, false);
  assert.deepEqual(report.companions.map(c => c.argv), [['pnpm', 'verify:docs']]);
  for (const extra of ['docs/contracts/testing-guide.md', 'docs/example.mdx', '.github/README.md',
    'tooling/ci/README.md', 'pnpm-lock.yaml', 'packages/graphql/src/missing.ts', 'packages/unknown/src/test.ts',
    'packages/graphql/src/node/graphql-websocket-transport.ts', 'packages/graphql/src/../src/schema/schema.ts']) {
    assert.equal(checkoutImpact([...paths, extra]).impacted, true, extra);
  }
  assert.equal(selectNodeImpact(paths, true).impacted, true);
});

test('workspace discovery inputs include removed owners and manifests without filesystem lookup', () => {
  for (const path of ['packages/retired/package.json', 'tooling/retired', 'integration-apps', 'pnpm-workspace.yaml']) {
    assert.ok(files([path]).includes(discovery), path);
  }
});

test('shared toolchain declarations select their existing consumers', () => {
  for (const path of ['package.json', 'pnpm-lock.yaml', '.node-version', 'tooling/ci/environment.lock.json']) {
    assert.ok(files([path]).includes(babel), path);
    assert.ok(files([path]).includes(vite), path);
  }
  assert.ok(files(['packages/vite/package.json']).includes(babel));
  assert.ok(files(['packages/platform-nextjs/package.json']).includes(babel));
  assert.ok(files(['packages/auth/package.json']).includes(vite));
});

test('benchmark test lint follows the existing benchmark includes and exclusions', () => {
  assert.deepEqual(files([benchmark]), [benchmark]);
  assert.deepEqual(files(['tooling/benchmarks/http-comparison/src/nestjs/example.test.ts']), []);
  assert.deepEqual(files(['tooling/benchmarks/http-comparison/src/nestjs-express/example.test.ts']), []);
});

test('unrelated source and documentation select no companions', () => {
  assert.deepEqual(files(['docs/guide.md', 'integration-apps/README.md', 'packages/auth/README.md', 'packages/auth/src/index.ts',
    'tooling/benchmarks/react-app-comparison/README.md', 'packages/auth/fixtures/package.json']), []);
});

test('compound inputs select a stable union with observable reasons and runnable target argv', () => {
  const paths = ['package.json', benchmark, 'packages/vite/package.json', benchmark];
  const selected = selectFocusedCompanions(paths);
  assert.deepEqual(selected, selectFocusedCompanions([...paths].reverse()));
  assert.deepEqual(files(paths).sort(), [discovery, babel, vite, benchmark].sort());
  for (const { file, reasons, argv } of selected) {
    assert.ok(reasons.length > 0);
    assert.ok(argv.includes(file));
    assert.deepEqual(argv, file === benchmark
      ? ['pnpm', 'exec', 'oxlint', '--no-error-on-unmatched-pattern', file]
      : ['pnpm', 'vitest', 'run', '--project', 'tooling', file, '--maxWorkers=1']);
  }
});

test('preflight CLI accepts the same NUL-delimited Git path inventory as the helper', () => {
  const paths = ['packages/retired/package.json', benchmark, 'pnpm-lock.yaml'];
  const output = execFileSync(process.execPath, [fileURLToPath(new URL('./focused-companions.mjs', import.meta.url))], {
    input: `${paths.join('\0')}\0`, encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(output), selectFocusedCompanions(paths));
  assert.equal(JSON.parse(output).length, 4);
});

test('Cron discovery changes select the real singleton regression once, not unrelated packages', () => {
  const paths = ['packages/cron/src/task-discovery.ts', 'packages/cron/src/module.ts'];
  const chosen = selectFocusedCompanions([...paths, ...paths]);
  const singleton = chosen.filter(row => row.file.endsWith('/singleton-discovery.test.ts'));
  assert.equal(singleton.length, 1);
  assert.equal(singleton[0].reasons.length, 2);
  assert.deepEqual(singleton[0].argv, ['pnpm', 'exec', 'vitest', 'run', '--project', 'packages',
    'packages/cron/src/singleton-discovery.test.ts', '--maxWorkers=1']);
  assert.deepEqual(files(['packages/cron/src/expression-contract.test.ts', 'packages/cron/src/expressions.ts']), []);
});

test('actual file paths expand only the touched boundaries and preserve unrelated CI selections', () => {
  const chosen = files(['packages/discord/src/channel.ts', 'packages/config/src/reload.ts',
    'packages/redis/src/module.ts', 'docs/contracts/runtime.md', 'tooling/ci/verification-plan.mjs']);
  assert.ok(chosen.includes('packages/discord/src/webhook-cancellation.test.ts'));
  assert.ok(chosen.includes('packages/config/src/reload-module.test.ts'));
  assert.ok(chosen.includes('packages/redis/src/tokens.module-copies.test.ts'));
  assert.ok(chosen.includes('tooling/docs/verify-docs-knowledge.mjs'));
  assert.ok(chosen.includes('tooling/ci/verification-plan.test.mjs'));
  assert.equal(chosen.some(file => file.startsWith('packages/cron/')), false);
});
