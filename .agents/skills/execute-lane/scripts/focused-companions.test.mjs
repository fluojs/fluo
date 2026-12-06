import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectFocusedCompanions } from './focused-companions.mjs';

const discovery = 'tooling/release/security-dependency-consumers.test.ts';
const babel = 'tooling/babel/babel8-baseline.test.ts';
const vite = 'tooling/governance/vite-compatibility-contract.test.ts';
const benchmark = 'tooling/benchmarks/react-app-comparison/tests/initial-readiness.test.mjs';
const files = (paths) => selectFocusedCompanions(paths).map(({ file }) => file);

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
