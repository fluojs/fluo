import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildOutputs,
  checkInstalledOutputs,
  recordPreparedBuild,
  verifyBuildInventory,
  verifyPreparedBuild,
} from './prepared-build.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fluo-prepared-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'packages/sample/dist'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'dist/\n.omo/\nnode_modules/.pnpm-task-run-state-v1/\n');
  writeFileSync(
    join(root, 'packages/sample/package.json'),
    JSON.stringify({ name: '@fluojs/sample', scripts: { build: 'build-sample' } }),
  );
  writeFileSync(join(root, 'packages/sample/source.ts'), 'export const value = 1;\n');
  writeFileSync(join(root, 'packages/sample/dist/index.js'), 'export const value = 1;\n');
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
    ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture'],
  ]) {
    execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  }
  return root;
}

test('standalone preparation does not accept unverified dist', (t) => {
  // Given: Emitted output exists without runner provenance.
  const root = fixture(t);
  // When / Then: Normal test preparation must still run.
  assert.equal(verifyPreparedBuild(root, undefined), false);
});

test('reuses a recorded build only while its source and complete output inventory match', (t) => {
  // Given: A runner records output after a successful build or validated restore.
  const root = fixture(t);
  const path = recordPreparedBuild(root, 'sha256:fixture-image');
  // When / Then: Exact output is reusable; stale bytes are not.
  assert.equal(verifyBuildInventory(root, path, null, null), true);
  writeFileSync(join(root, 'packages/sample/dist/index.js'), 'tampered');
  assert.throws(() => verifyBuildInventory(root, path, null, null), /prepared build/u);
});

test('missing output and changed source fail closed', (t) => {
  // Given: Recorded build output is complete.
  const root = fixture(t);
  const path = recordPreparedBuild(root, 'sha256:fixture-image');
  // When / Then: Source changes invalidate reuse even if dist remains.
  writeFileSync(join(root, 'packages/sample/source.ts'), 'export const value = 2;\n');
  assert.throws(() => verifyBuildInventory(root, path, null, null), /prepared build/u);
});

test('permission changes after the preparation snapshot still fail closed', (t) => {
  // Given: The final prepared output has a recorded executable mode.
  const root = fixture(t);
  chmodSync(join(root, 'packages/sample/dist/index.js'), 0o755);
  const path = recordPreparedBuild(root, 'sha256:fixture-image');
  // When / Then: Later mode changes cannot silently alter the verified executable.
  chmodSync(join(root, 'packages/sample/dist/index.js'), 0o644);
  assert.throws(() => verifyBuildInventory(root, path, null, null), /prepared build/u);
});

test('missing package output cannot be recorded as a complete build', (t) => {
  // Given: A buildable package has lost its emitted directory.
  const root = fixture(t);
  rmSync(join(root, 'packages/sample/dist'), { recursive: true });
  // When / Then: Recording cannot certify a partial producer.
  assert.throws(() => recordPreparedBuild(root, 'sha256:fixture-image'), /output/u);
});

test('prepared build: receipt and matching ambient values alone cannot authorize a writable checkout', (t) => {
  const root = fixture(t);
  const planDigest = 'a'.repeat(64);
  const path = recordPreparedBuild(root, 'sha256:fixture-image', null, planDigest);
  const args = [
    '--input-type=module',
    '-e',
    `import { verifyPreparedBuild } from ${JSON.stringify(new URL('./prepared-build.mjs', import.meta.url).href)};
    verifyPreparedBuild(process.cwd(), process.env.FLUO_VERIFIED_BUILD);`,
  ];

  assert.throws(
    () =>
      execFileSync(process.execPath, args, {
        cwd: root,
        stdio: 'pipe',
        env: {
          ...process.env,
          FLUO_VERIFIED_BUILD: path,
          FLUO_VERIFIED_BUILD_PLAN: planDigest,
          FLUO_VERIFIED_BUILD_DIRECTORIES: 'null',
        },
      }),
    /read-only/u,
  );
});

test('prepared build: scoped producer -> binds exact selected inventory and plan', (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'packages/unselected'), { recursive: true });
  writeFileSync(
    join(root, 'packages/unselected/package.json'),
    JSON.stringify({ name: '@fixture/unselected', scripts: { build: 'build-unselected' } }),
  );
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync(
    'git',
    ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'unselected'],
    { cwd: root },
  );
  const directories = ['packages/sample'];
  const planDigest = 'a'.repeat(64);

  const path = recordPreparedBuild(root, 'sha256:fixture-image', directories, planDigest);

  assert.equal(verifyBuildInventory(root, path, directories, planDigest), true);
  const args = [
    '--input-type=module',
    '-e',
    `import { verifyBuildInventory } from ${JSON.stringify(new URL('./prepared-build.mjs', import.meta.url).href)}; verifyBuildInventory(process.cwd(), ${JSON.stringify(path)});`,
  ];
  const env = {
    ...process.env,
    FLUO_VERIFIED_BUILD_DIRECTORIES: JSON.stringify(directories),
    FLUO_VERIFIED_BUILD_PLAN: planDigest,
  };
  execFileSync(process.execPath, args, { cwd: root, env });
  assert.throws(
    () =>
      execFileSync(process.execPath, args, {
        cwd: root,
        env: { ...env, FLUO_VERIFIED_BUILD_PLAN: 'b'.repeat(64) },
        stdio: 'pipe',
      }),
    /inventory/u,
  );
  assert.throws(
    () => verifyBuildInventory(root, path, ['packages/sample', 'packages/unselected'], planDigest),
    /inventory/u,
  );
  assert.throws(() => verifyBuildInventory(root, path, directories, 'b'.repeat(64)), /inventory/u);
  assert.throws(() => recordPreparedBuild(root, 'sha256:fixture-image'), /output missing/u);
});

test('real global setup preserves standalone builds and rejects stale reused artifacts', (t) => {
  // Given: Use the real workspace command with small, observable package builds.
  const root = fixture(t);
  mkdirSync(join(root, 'tooling/vitest/src'), { recursive: true });
  mkdirSync(join(root, 'tooling/ci'), { recursive: true });
  copyFileSync(
    new URL('../vitest/src/packages-global-setup.ts', import.meta.url),
    join(root, 'tooling/vitest/src/setup.mjs'),
  );
  copyFileSync(new URL('./prepared-build.mjs', import.meta.url), join(root, 'tooling/ci/prepared-build.mjs'));
  copyFileSync(new URL('../../package.json', import.meta.url), join(root, 'package.json'));
  copyFileSync(new URL('../../pnpm-workspace.yaml', import.meta.url), join(root, 'pnpm-workspace.yaml'));
  copyFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), join(root, 'pnpm-lock.yaml'));
  for (const name of ['sample', 'terminus', 'prisma']) {
    const directory = join(root, 'packages', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify({
        name: `@fluojs/${name}`,
        main: './dist/index.js',
        scripts: { build: 'node ../../build.mjs' },
      }),
    );
  }
  writeFileSync(
    join(root, 'build.mjs'),
    `
    import { appendFileSync, copyFileSync, mkdirSync } from 'node:fs';
    mkdirSync('dist', { recursive: true });
    copyFileSync('../sample/source.ts', 'dist/index.js');
    appendFileSync('dist/builds', 'built\\n');
  `,
  );
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'setup'], {
    cwd: root,
  });
  const args = ['--input-type=module', '-e', 'import setup from "./tooling/vitest/src/setup.mjs"; setup();'];
  const env = { ...process.env };
  delete env.FLUO_VERIFIED_BUILD_DIRECTORIES;
  delete env.FLUO_VERIFIED_BUILD_PLAN;
  const prepare = () => execFileSync(process.execPath, args, { cwd: root, env: { ...env, FLUO_VERIFIED_BUILD: '' } });
  prepare();
  for (const name of ['terminus', 'prisma']) {
    assert.equal(readFileSync(join(root, 'packages', name, 'dist/builds'), 'utf8'), 'built\n');
  }
  const path = recordPreparedBuild(root, 'sha256:fixture-image');

  // A genuine read-only handoff exercises the positive skip in the Docker test.
  assert.throws(
    () =>
      execFileSync(process.execPath, args, {
        cwd: root,
        env: { ...env, FLUO_VERIFIED_BUILD: path },
        stdio: 'pipe',
      }),
    /read-only/u,
  );

  // Then: Preparation is not repeated, but missing emitted bytes fail rather than silently skip.
  for (const name of ['terminus', 'prisma']) {
    assert.equal(readFileSync(join(root, 'packages', name, 'dist/builds'), 'utf8'), 'built\n');
  }
  rmSync(join(root, 'packages/sample/dist/index.js'));
  assert.throws(
    () =>
      execFileSync(process.execPath, args, {
        cwd: root,
        env: { ...env, FLUO_VERIFIED_BUILD: path },
        stdio: 'pipe',
      }),
    /read-only/u,
  );
  assert.throws(() => verifyBuildInventory(root, path, null, null), /prepared build output/u);

  writeFileSync(join(root, 'packages/sample/source.ts'), 'export const value = 2;\n');
  prepare();
  for (const name of ['sample', 'terminus', 'prisma']) {
    assert.equal(readFileSync(join(root, 'packages', name, 'dist/index.js'), 'utf8'), 'export const value = 2;\n');
  }
  rmSync(join(root, 'packages/sample/dist/index.js'));
  writeFileSync(join(root, 'build.mjs'), 'process.stdout.write("success");');
  assert.throws(prepare, /prepared build output missing/u);
});

test('install: only declared bin execution bits may differ from the producer', (t) => {
  const root = fixture(t);
  const directory = join(root, 'packages/sample');
  const bin = join(directory, 'dist/index.js');
  const declaration = join(directory, 'dist/index.d.ts');
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      scripts: { build: 'fixture' },
      bin: { sample: 'dist/index.js' },
      types: './dist/index.d.ts',
    }),
  );
  writeFileSync(declaration, 'export declare const value: number;');
  const expected = buildOutputs(root);

  chmodSync(bin, 0o755);

  checkInstalledOutputs(root, null, expected);
  chmodSync(declaration, 0o755);
  assert.throws(() => checkInstalledOutputs(root, null, expected), /installation/u);
  chmodSync(declaration, 0o644);
  writeFileSync(bin, 'different');
  assert.throws(() => checkInstalledOutputs(root, null, expected), /installation/u);
  rmSync(declaration);
  assert.throws(() => buildOutputs(root), /missing/u);
});
