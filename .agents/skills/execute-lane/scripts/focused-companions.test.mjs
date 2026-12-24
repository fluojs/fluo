import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectFocusedCompanions } from './focused-companions.mjs';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { verificationOrder } from './workflow-preparation.mjs';

const discovery = 'tooling/release/security-dependency-consumers.test.ts';
const babel = 'tooling/babel/babel8-baseline.test.ts';
const vite = 'tooling/governance/vite-compatibility-contract.test.ts';
const benchmark = 'tooling/benchmarks/react-app-comparison/tests/initial-readiness.test.mjs';
const files = (paths) => selectFocusedCompanions(paths).map(({ file }) => file);
const isolated = 'packages/discord/src/status.test.ts';
const impactReport = (paths, ...flags) => JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL('./focused-companions.mjs', import.meta.url)), '--node-impact', ...flags],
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

const orderContract = (command) => createPreflight({
  issue: 42, issue_sha256: 'c'.repeat(64), base_sha: 'b'.repeat(40),
  scope: ['packages/', 'tooling/'], non_scope: ['docs/'], acceptance: ['preserve behavior'],
  predicted_files: [isolated], validation: ['local'],
  validation_requirements: [{ kind: 'local', validation: 'local', command, prerequisites: { tools: [], artifacts: [] } }],
});

test('verification order: actual risky or unknown paths require reconciliation without inventing checks', () => {
  const contract = orderContract('pnpm build');
  const triggers = ['tooling/ci/verification-plan.test.mjs', 'packages/cli/src/index.ts', 'packages/config/src/reload.ts',
    'packages/cron/src/distributed-lock-manager.ts', 'packages/cron/src/optional-redis-peer.test.ts',
    'tooling/testing/redis-native-fixture.test.mjs', '.agents/skills/execute-lane/scripts/managed-execution.mjs',
    'packages/i18n/src/watch.test.ts', 'packages/core/src/index.ts', 'package.json', 'unknown'];

  for (const paths of [[], ...triggers.map(path => [isolated, path])]) {
    const result = verificationOrder(contract, paths);

    assert.equal(result.nodeImpact.impacted, true, paths.join());
    assert.ok(result.nodeImpact.reason);
    assert.equal(result.nodeImpact.needsPreflight, true);
    assert.deepEqual(result.concurrent, []);
    assert.deepEqual(result.focused, contract.validation_requirements);
  }
});

test('verification order: an accepted concurrent check survives isolated actual paths', () => {
  const contract = orderContract('pnpm test:node');

  const result = verificationOrder(contract, [isolated]);

  assert.equal(result.nodeImpact.impacted, false);
  assert.equal(result.nodeImpact.needsPreflight, false);
  assert.deepEqual(result.concurrent, contract.validation_requirements);
});

test('workspace discovery inputs include removed owners and manifests without filesystem lookup', () => {
  for (const path of ['packages/retired/package.json', 'tooling/retired', 'examples', 'pnpm-workspace.yaml']) {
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

test('benchmark test lint follows the existing Biome includes and exclusions', () => {
  assert.deepEqual(files([benchmark]), [benchmark]);
  assert.deepEqual(files(['tooling/benchmarks/http-comparison/src/nestjs/example.test.ts']), []);
  assert.deepEqual(files(['tooling/benchmarks/http-comparison/src/nestjs-express/example.test.ts']), []);
});

test('unrelated source and documentation select no companions', () => {
  assert.deepEqual(files(['docs/guide.md', 'examples/README.md', 'packages/auth/README.md', 'packages/auth/src/index.ts',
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
      ? ['pnpm', 'exec', 'biome', 'lint', file]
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
