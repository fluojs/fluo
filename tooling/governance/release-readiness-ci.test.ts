import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { expect, it } from 'vitest';

it('runs full same-commit release readiness before the stable lane gate and Changesets action', () => {
  // Given
  const workflow = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/release.yml'), 'utf8');

  // When
  const readinessStep = workflow.indexOf('      - name: Verify release readiness');
  const stableLaneGate = workflow.indexOf('      - name: Verify changeset release lane');
  const changesetsAction = workflow.indexOf('      - name: Create Release Pull Request or Publish to npm');

  // Then
  const buildStep = workflow.indexOf('      - name: Build packages');
  const bunStep = workflow.indexOf('      - name: Verify Bun native routing and lifecycle');
  expect(buildStep).toBeGreaterThanOrEqual(0);
  expect(buildStep).toBeLessThan(bunStep);
  expect(bunStep).toBeLessThan(readinessStep);
  expect(workflow.match(/run: pnpm build\s*$/gm)).toHaveLength(1);
  expect(workflow.slice(buildStep, bunStep)).toContain('run: pnpm build');
  expect(workflow.slice(readinessStep, stableLaneGate)).toContain('run: pnpm verify:release-readiness --skip-build');
  expect(workflow).not.toMatch(/continue-on-error:|if:|cancel-in-progress: true/u);
  expect(workflow).toMatch(/^concurrency: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/mu);
  expect(readinessStep).toBeGreaterThanOrEqual(0);
  expect(workflow.slice(readinessStep, stableLaneGate)).toContain('run: pnpm verify:release-readiness');
  expect(readinessStep).toBeLessThan(stableLaneGate);
  expect(stableLaneGate).toBeLessThan(changesetsAction);
  const archive = workflow.indexOf('node tooling/release/release-build.mjs pack');
  const upload = workflow.indexOf('uses: actions/upload-artifact@');
  const publishJob = workflow.indexOf('\n  release:\n');
  const acquire = workflow.indexOf('node tooling/ci/acquire-build-artifact.mjs');
  const restore = workflow.indexOf('node tooling/release/release-build.mjs restore');
  expect(archive).toBeGreaterThan(buildStep);
  expect(archive).toBeLessThan(bunStep);
  expect(upload).toBeGreaterThan(readinessStep);
  expect(upload).toBeLessThan(publishJob);
  expect(acquire).toBeGreaterThan(publishJob);
  expect(restore).toBeGreaterThan(acquire);
  expect(restore).toBeLessThan(stableLaneGate);
  expect(workflow.slice(publishJob, acquire)).toContain('pnpm install --frozen-lockfile');
  expect(workflow.slice(publishJob, restore)).toContain('needs.readiness.outputs.build-digest');
  expect(workflow.slice(publishJob, restore)).toContain('needs.readiness.outputs.node-version');
  expect(workflow.slice(0, publishJob)).not.toMatch(/: write|NPM_TOKEN|changesets\/action/u);
});

it('release runtime: failed version lookup or missing or mismatched Node evidence -> block before installation', () => {
  const workflow = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/release.yml'), 'utf8');
  const script = (name: string) => {
    const step = workflow.split('\n      - name: ').find((text) => text.startsWith(`${name}\n`));
    const command = step?.split('run: |\n')[1];
    if (!command) throw new Error(`Missing release command: ${name}`);
    return command;
  };
  const snapshot = script('Snapshot the build before tests can modify dist');
  const failed = spawnSync('bash', [
    '-e',
    '-c',
    `
    node() {
      if [[ "$1" == "tooling/release/release-build.mjs" ]]; then printf '%064d' 1; else return 17; fi
    }
    GITHUB_OUTPUT=/dev/null
    ${snapshot}
  `,
  ]);
  expect(failed.status).toBe(17);

  const guard = script('Verify release Node version');
  expect(workflow.indexOf(guard)).toBeLessThan(workflow.indexOf('      - name: Install release dependencies'));
  const check = (expected: string) =>
    spawnSync('bash', ['-e', '-c', guard], {
      env: { ...process.env, EXPECTED_NODE: expected },
    });
  expect(check('').status).not.toBe(0);
  expect(check('24.0.0-invalid').status).not.toBe(0);
  expect(check(process.versions.node === '24.0.0' ? '24.0.1' : '24.0.0').status).not.toBe(0);
  const unsupported = spawnSync('bash', [
    '-e',
    '-c',
    `node() { echo 26.10.0; }
    EXPECTED_NODE=26.10.0
    ${guard}`,
  ]);
  expect(unsupported.status).toBe(1);
  // Extended verification runs this test under Node 26 as well.
  expect(check(process.versions.node).status === 0).toBe(process.versions.node.startsWith('24.'));
});

it('release build: wrong source or bytes -> refuse restoration before writing package files', () => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-release-build-'));
  const script = resolve(import.meta.dirname, '../release/release-build.mjs');
  const archive = join(root, 'build.tar');
  const output = join(root, 'packages/demo/dist');
  const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  try {
    mkdirSync(output, { recursive: true });
    mkdirSync(join(root, 'packages/retired'), { recursive: true });
    writeFileSync(join(root, 'packages/retired/README.md'), 'retired');
    writeFileSync(
      join(root, 'packages/demo/package.json'),
      JSON.stringify({ name: '@fluojs/demo', scripts: { build: 'build' } }),
    );
    writeFileSync(join(root, '.gitignore'), 'dist/\n*.tar\n');
    for (const args of [
      ['init', '-q'],
      ['add', '.'],
      [
        '-c',
        'user.name=Tester',
        '-c',
        'user.email=ci@example.test',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-qm',
        'source',
      ],
    ]) {
      expect(run('git', args).status).toBe(0);
    }
    const sha = run('git', ['rev-parse', 'HEAD']).stdout.trim();
    const pack = () => run(process.execPath, [script, 'pack', archive, sha]);
    expect(pack().status).not.toBe(0);
    writeFileSync(join(output, 'cli.js'), 'verified', { mode: 0o755 });
    const packed = pack();
    expect(packed.status, packed.stderr).toBe(0);
    const digest = packed.stdout.trim();
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    rmSync(output, { recursive: true });
    const restore = (source = sha, hash = digest) => run(process.execPath, [script, 'restore', archive, source, hash]);
    expect(restore('0'.repeat(40)).status).not.toBe(0);
    expect(restore(sha, '').status).not.toBe(0);
    expect(restore(sha, '0'.repeat(64)).status).not.toBe(0);
    expect(existsSync(output)).toBe(false);
    const restored = restore();
    expect(restored.status, restored.stderr).toBe(0);
    expect(readFileSync(join(output, 'cli.js'), 'utf8')).toBe('verified');
    expect(statSync(join(output, 'cli.js')).mode & 0o111).not.toBe(0);
    expect(restore().status).not.toBe(0);
    rmSync(output, { recursive: true });
    writeFileSync(archive, 'tampered');
    expect(restore().status).not.toBe(0);
    expect(existsSync(output)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('accepts the CI build-reuse option through the real readiness CLI', () => {
  // Given
  const directory = mkdtempSync(join(tmpdir(), 'fluo-release-readiness-ci-'));
  const trace = join(directory, 'commands.jsonl');
  try {
    // Replace only external verification commands; exercise the real CLI parser,
    // child-process runner, and repository metadata checks without touching dist.
    writeFileSync(
      join(directory, 'pnpm'),
      [
        `#!${process.execPath}`,
        `require('node:fs').appendFileSync(process.env.RELEASE_COMMAND_TRACE, JSON.stringify(process.argv.slice(2)) + '\\n');`,
      ].join('\n'),
      { mode: 0o755 },
    );

    // When
    const result = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, '../release/verify-release-readiness.mjs'), '--skip-build'],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, RELEASE_COMMAND_TRACE: trace },
        timeout: 10_000,
      },
    );

    // Then
    expect(result.status, result.stderr).toBe(0);
    // The real catalog has no apps suite; all other verification commands remain required.
    expect(
      readFileSync(trace, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      ['typecheck'],
      ['vitest', 'run', '--project', 'packages', '--maxWorkers=1'],
      ['vitest', 'run', '--project', 'examples', '--maxWorkers=1'],
      ['vitest', 'run', '--project', 'tooling', '--maxWorkers=1'],
      ['--dir', 'packages/cli', 'sandbox:matrix'],
    ]);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
