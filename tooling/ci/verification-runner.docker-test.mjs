import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildVerificationPlan, digest, readVerificationManifest } from './local-verification.mjs';
import { loadEnvironmentLock, prepareVerificationEnvironment } from './verification-environment.mjs';
import { aggregateResults, runHostChecks, runTask, validateTaskResult } from './verification-runner.mjs';
import { collectIdentity } from './verify-local.mjs';
import { nextFixture } from './fixtures/next.mjs';
import { RUNTIME_FLOOR_PLAN } from '../testing/node-runtime-floor.mjs';

const script = new URL('./verification-runner.mjs', import.meta.url).pathname;
const observers = [
  'verification-executions.mjs',
  'verification-playwright.mjs',
  'verification-observer.mjs',
  'verification-timing.mjs',
  'verification-node.mjs',
  'verification-node-reporter.mjs',
  'verification-reporter.mjs',
  'verification-browser-list.mjs',
  'verification-workflow.mjs',
  'verification-origin.mjs',
  'verification-files.mjs',
  'verification-next.mjs',
  'verification-failure.mjs',
  'verification-outputs.mjs',
  'verification-loopback.mjs',
  'verification-vitest-list.mjs',
  '../testing/node-runtime-floor.mjs',
];
const { packageManager } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const evidenceParent =
  process.env.FLUO_RUNNER_TEST_EVIDENCE_ROOT ??
  new URL('../../.omo/verification/ci-parity/runner/', import.meta.url).pathname;
const run = (name, args, cwd) => {
  const result = spawnSync(name, args, {
    cwd,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const fixtureIdentity = {
  baseRef: 'a'.repeat(40),
  baseSha: 'a'.repeat(40),
  changedFilesDigest: digest(''),
  clean: true,
  diffDigest: 'c'.repeat(64),
  headSha: 'a'.repeat(40),
  mergeBase: 'a'.repeat(40),
  root: '/fixture',
  treeSha: 'd'.repeat(40),
  worktreeStatusDigest: 'e'.repeat(64),
};

test('real Docker: default PATH uses the locked binaries without a workspace manifest', { timeout: 480_000 }, () => {
  const { lock, tag } = prepareVerificationEnvironment();

  const output = run('docker', [
    'run',
    '--rm',
    '--platform',
    'linux/arm64',
    tag,
    '/bin/sh',
    '-ec',
    'test ! -e package.json; test ! -e /opt/verification/package.json; node --version; pnpm --version; ' +
      'readlink -f "$(command -v node)"; readlink -f "$(command -v pnpm)"',
  ]);

  assert.deepEqual(output.split('\n'), [
    `v${lock.node.primary.version}`,
    lock.pnpm.version,
    `/opt/node/${lock.node.primary.version}/bin/node`,
    '/opt/pnpm/pnpm',
  ]);
});

test('real Docker: selected runtime PATH -> exact node, pnpm and npm or fail before consumption', () => {
  const { tag } = prepareVerificationEnvironment();
  const root = new URL('../../', import.meta.url).pathname;
  const output = run('docker', [
    'run',
    '--rm',
    '--platform',
    'linux/arm64',
    '--network',
    'none',
    '-v',
    `${root}:/workspace:ro`,
    tag,
    'node',
    '--input-type=module',
    '-e',
    `
      import assert from 'node:assert/strict';
      import { mkdirSync, symlinkSync } from 'node:fs';
      import { readVerificationManifest } from './tooling/ci/local-verification.mjs';
      import { inspectTaskTools } from './tooling/ci/verification-runner.mjs';
      import { loadEnvironmentLock } from './tooling/ci/verification-environment.mjs';
      const lock = loadEnvironmentLock();
      const { tasks } = readVerificationManifest();
      const task = id => tasks.find(item => item.id === id);
      const observe = (item, path) => inspectTaskTools(lock, item, process.cwd(), { PATH: path, HOME: '/tmp' });
      for (const id of ['starters', 'compatibility-floor', 'compatibility-next']) {
        const { runtime } = task(id);
        const bin = '/opt/node/' + lock.node[runtime].version + '/bin';
        const actual = observe(task(id), bin + ':/usr/local/bin:/usr/bin:/bin');
        assert.equal(actual.node, 'v' + lock.node[runtime].version);
        assert.equal(actual.pnpm, lock.pnpm.version);
        assert.match(actual.npm, /^\\d+\\.\\d+\\.\\d+$/);
        const wrong = runtime === 'compat26' ? lock.node.compat24 : lock.node.compat26;
        assert.throws(() => observe(task(id), '/opt/node/' + wrong.version + '/bin:/usr/local/bin:/usr/bin:/bin'), /node executable mismatch/);
      }
      mkdirSync('/tmp/no-npm');
      symlinkSync(process.execPath, '/tmp/no-npm/node');
      const path = '/tmp/no-npm:/usr/bin:/bin';
      assert.throws(() => observe(task('native-bun'), path), /input-preparation.*pnpm/);
      symlinkSync('/opt/pnpm/pnpm', '/tmp/no-npm/pnpm');
      for (const id of ['starters', 'studio', 'packages-2']) {
        assert.throws(() => observe(task(id), path), /input-preparation.*probe npm/);
      }
      for (const id of ['native-bun', 'native-web', 'build', 'packed', 'react-product']) {
        assert.deepEqual(observe(task(id), path), { node: process.version, pnpm: lock.pnpm.version });
      }
      symlinkSync('/opt/node/' + lock.node.compat24.version + '/bin/npm', '/tmp/no-npm/npm');
      assert.throws(() => observe(task('studio'), path), /input-preparation.*npm executable mismatch/);
      assert.equal(lock.node.floor.version, '24.11.0');
      assert.deepEqual(observe(task('runtime-floor'), '/opt/node/24.11.0/bin:/usr/bin:/bin'), { node: 'v24.11.0' });
      process.stdout.write('observed');
    `,
  ]);
  assert.equal(output, 'observed');
});

for (const scenario of [
  {
    name: 'email',
    file: 'packages/email/tests/queue-binary-attachments.node.test.mjs',
    original: "assert.equal(messages.length, 4, 'Malformed stored content must not reach the transport');",
    mutation: "assert.equal(messages.length, 5, 'Malformed stored content must not reach the transport');",
    assertion: /Malformed stored content must not reach the transport/u,
  },
  {
    name: 'discord',
    file: 'packages/discord/src/webhook-cancellation.test.ts',
    original: '(error: unknown) => error === abortError,',
    mutation: '(error: unknown) => error !== abortError,',
    assertion: /Discord webhook preserves the cross-realm HTTP 200 body AbortError/u,
  },
]) {
  test(
    `real Docker: ${scenario.name} emitted assertion -> selected package task fails and restored source passes`,
    { timeout: 600_000 },
    (t) => {
      const source = new URL('../../', import.meta.url).pathname;
      const root = mkdtempSync(join(tmpdir(), `fluo-${scenario.name}-emitted-`));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      mkdirSync(evidenceParent, { recursive: true });
      const evidence = mkdtempSync(join(evidenceParent, `${scenario.name}-emitted-`));
      const archive = join(evidence, 'source.tar');
      run('git', ['archive', '--format=tar', `--output=${archive}`, 'HEAD'], source);
      run('tar', ['-xf', archive, '-C', root], source);
      run('git', ['init', '-q'], root);
      const commit = () => {
        run('git', ['add', '.'], root);
        run(
          'git',
          ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture'],
          root,
        );
        return run('git', ['rev-parse', 'HEAD'], root);
      };
      const base = commit();
      const file = join(root, scenario.file);
      const original = readFileSync(file, 'utf8');
      assert.equal(original.split(scenario.original).length, 2, 'one assertion is changed');
      writeFileSync(file, original.replace(scenario.original, scenario.mutation));
      const failedHead = commit();
      for (const [outcome, comparison] of [
        ['failed', base],
        ['restored', failedHead],
      ]) {
        if (outcome === 'restored') {
          writeFileSync(file, original);
          commit();
        }
        const identity = collectIdentity(root, comparison);
        const manifest = readVerificationManifest(join(root, 'tooling/ci/local-verification-manifest.json'));
        const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root, manifest });
        assert.equal(plan.mode, 'scoped');
        const task = plan.tasks.find(({ id }) => id === 'packages-1');
        const index = task.commands.findIndex(
          ({ executable, argv }) =>
            executable === 'node' && JSON.stringify(argv) === JSON.stringify(['--test', scenario.file]),
        );
        assert.ok(index > 0);
        const path = join(evidence, `${outcome}-plan.json`);
        const output = join(evidence, outcome, 'results');
        const artifacts = join(evidence, outcome, 'artifacts');
        writeFileSync(path, JSON.stringify(plan));
        // Each head has its own real frozen install/build and authenticated archive.
        runTask(plan, 'build', output, artifacts, path, root);
        if (outcome === 'failed') {
          assert.throws(() => runTask(plan, task.id, output, artifacts, path, root), /Linux task packages-1 failed/u);
        } else {
          const passed = runTask(plan, task.id, output, artifacts, path, root);
          validateTaskResult(plan, task, passed, output, artifacts);
        }
        const result = JSON.parse(readFileSync(join(output, `${task.id}.json`), 'utf8'));
        assert.equal(result.status, outcome === 'failed' ? 'failed' : 'passed');
        const command = result.commands[index];
        assert.deepEqual(command.command, task.commands[index]);
        assert.equal(command.exitCode, outcome === 'failed' ? 1 : 0);
        assert.equal(command.signal, null);
        assert.equal(command.spawnError, null);
        assert.ok(result.commands.slice(0, index).every(({ exitCode }) => exitCode === 0));
        const log = readFileSync(join(output, result.logs[index].path), 'utf8');
        if (outcome === 'failed') {
          assert.match(log, /AssertionError|ERR_ASSERTION/u);
          assert.match(log, scenario.assertion);
          assert.throws(() => validateTaskResult(plan, task, result, output, artifacts), /invalid task result/u);
        } else {
          assert.match(log, /\btests [1-9][0-9]*/u);
        }
      }
      assert.equal(readFileSync(file, 'utf8'), original);
      writeFileSync(
        join(evidence, 'projection.json'),
        JSON.stringify(
          {
            sourceHead: run('git', ['rev-parse', 'HEAD'], source),
            file: scenario.file,
            original: scenario.original,
            mutation: scenario.mutation,
            sourceRestored: true,
          },
          null,
          2,
        ),
      );
    },
  );
}

test(
  'real Docker Vitest: apps and separate benchmark Node coverage -> authenticated pass or zero-test failure',
  { timeout: 480_000 },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'fluo-vitest-linux-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const put = (file, content) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), content);
    };
    for (const file of [
      'verification-runner.mjs',
      'local-verification.mjs',
      'test-catalog.mjs',
      'detect-pr-verification-scope.mjs',
      ...observers,
      'prepared-build.mjs',
      'local-verification-manifest.json',
      'local-verification-receipt.schema.json',
      'verification-environment.mjs',
      'probe-verification-environment.mjs',
      'environment.lock.json',
      'Dockerfile',
    ]) {
      mkdirSync(dirname(join(root, 'tooling/ci', file)), { recursive: true });
      copyFileSync(new URL(file, import.meta.url), join(root, 'tooling/ci', file));
    }
    put(
      '.agents/workflow-contracts/schema-validator.mjs',
      readFileSync(new URL('../../.agents/workflow-contracts/schema-validator.mjs', import.meta.url)),
    );
    put('.gitignore', '.omo/\nnode_modules/\n.artifacts/\n');
    put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    put('apps/docs/package.json', '{"name":"fixture-docs","private":true}');
    put(
      'apps/docs/index.test.ts',
      'import {test,expect} from "vitest";test("fixture arithmetic",()=>expect(2+2).toBe(4));',
    );
    put(
      'tooling/ci/fixture.test.ts',
      'import {test,expect} from "vitest";test("tooling arithmetic",()=>expect(2+2).toBe(4));',
    );
    for (let index = 2; index <= 4; index += 1) {
      for (const directory of ['apps/docs', 'tooling/ci']) {
        put(
          `${directory}/fixture-${index}.test.ts`,
          `import {test,expect} from "vitest";test("fixture ${index}",()=>expect(${index}+1).toBe(${index + 1}));`,
        );
      }
    }
    const nodeTest = 'tooling/benchmarks/react-app-comparison/tests/evaluate.test.ts';
    for (const file of [nodeTest, 'tooling/benchmarks/react-app-comparison/src/evaluate.ts']) {
      put(file, readFileSync(new URL(`../../${file}`, import.meta.url)));
    }
    put(
      'vitest.config.mjs',
      'import {readFileSync} from "node:fs";const {testProjects}=JSON.parse(readFileSync("tooling/ci/local-verification-manifest.json"));export default {test:{passWithNoTests:false,projects:["apps","tooling"].map(name=>({test:{name,...testProjects[name]}}))}};',
    );
    put(
      'package.json',
      JSON.stringify({
        name: 'vitest-linux-fixture',
        private: true,
        packageManager,
        devDependencies: { vitest: '4.1.11' },
      }),
    );
    run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], root);
    run('git', ['init', '-q'], root);
    const commit = () => {
      run('git', ['add', '.'], root);
      run(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture'],
        root,
      );
      return run('git', ['rev-parse', 'HEAD'], root);
    };
    for (const filter of [
      'apps/docs/',
      'apps/missing/',
      'apps/docs/empty.test.ts',
      'tooling/',
      'tooling/ci/empty.test.ts',
      nodeTest,
    ]) {
      if (filter.endsWith('empty.test.ts')) put(filter, 'export const noTests = true;');
      const manifest = readVerificationManifest();
      const project = filter.startsWith('apps/') ? 'apps' : 'tooling';
      const passes = filter === 'apps/docs/' || filter === 'tooling/';
      const benchmark =
        project === 'tooling'
          ? manifest.tasks
              .find(({ id }) => id === 'tooling-2')
              .commands.filter(({ executable }) => executable === 'node')
          : [];
      const task = manifest.tasks.find(({ id }) => id === 'tooling-1');
      task.dependencies = [];
      task.inputs = [];
      task.commands = [
        { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
        ...benchmark,
        {
          executable: 'pnpm',
          argv: [
            'vitest',
            'run',
            '--project',
            project,
            filter,
            '--maxWorkers=1',
            ...(passes ? ['--shard=1/4'] : []),
            '--reporter=json',
            '--reporter=default',
            '--outputFile=/evidence/tooling-1-vitest.json',
          ],
          cwd: '.',
        },
      ];
      put('tooling/ci/local-verification-manifest.json', JSON.stringify(manifest));
      const head = commit();
      const identity = collectIdentity(root, head);
      const plan = buildVerificationPlan({ changedFiles: [], identity, root, manifest });
      assert.ok(
        plan.tasks
          .find(({ id }) => id === 'tooling-1')
          .commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')),
      );
      const outcome = `${project}-${passes ? 'passed' : filter.endsWith('empty.test.ts') ? 'empty' : 'missing'}`;
      const path = join(root, '.git', `${outcome}-plan.json`);
      const output = join(root, '.git', outcome);
      const artifacts = join(root, '.git/artifacts');
      writeFileSync(path, JSON.stringify(plan));

      const vitestIndex = task.commands.length - 1;
      if (passes) {
        const result = runTask(plan, 'tooling-1', output, artifacts, path, root);

        assert.equal(result.status, 'passed');
        validateTaskResult(
          plan,
          plan.tasks.find(({ id }) => id === 'tooling-1'),
          result,
          output,
          artifacts,
        );
        assert.match(readFileSync(join(output, `tooling-1-${vitestIndex}.log`), 'utf8'), /1 passed/u);
        // Then: the installed Vitest build emits the JSON evidence sidecar alongside default reporting.
        const report = JSON.parse(readFileSync(join(output, 'tooling-1-vitest.json'), 'utf8'));
        assert.ok(report.numTotalTests >= 1);
        assert.ok(report.success === true);
        assert.equal(report.testResults.length, 1);
        assert.equal(report.testResults[0].status, 'passed');
        assert.match(
          report.testResults[0].name,
          project === 'apps'
            ? /\/apps\/docs\/(?:index|fixture-[2-4])\.test\.ts$/u
            : /\/tooling\/ci\/fixture(?:-[2-4])?\.test\.ts$/u,
        );
      } else {
        assert.throws(
          () => runTask(plan, 'tooling-1', output, artifacts, path, root),
          (error) => {
            assert.ok(error instanceof Error);
            assert.ok(existsSync(join(output, 'tooling-1.json')), error.message);
            assert.match(error.message, /Linux task tooling-1 failed/u);
            return true;
          },
        );

        const result = JSON.parse(readFileSync(join(output, 'tooling-1.json'), 'utf8'));
        assert.equal(result.status, 'failed');
        assert.equal(result.commands[vitestIndex].exitCode, 1);
        assert.match(
          readFileSync(join(output, `tooling-1-${vitestIndex}.log`), 'utf8'),
          /No test files found|No test suite found/u,
        );
        assert.throws(
          () =>
            validateTaskResult(
              plan,
              plan.tasks.find(({ id }) => id === 'tooling-1'),
              result,
              output,
              artifacts,
            ),
          /invalid task result/u,
        );
      }
      if (project === 'tooling') {
        assert.equal(benchmark.length, 1);
        const result = JSON.parse(readFileSync(join(output, 'tooling-1.json'), 'utf8'));
        assert.equal(result.commands[1].exitCode, 0);
        const log = readFileSync(join(output, 'tooling-1-1.log'), 'utf8');
        assert.match(log, /# tests [1-9][0-9]*/u);
        assert.match(log, /# fail 0/u);
        const observed = result.observations.find((item) => item.index === 1 && item.runner === 'node');
        assert.equal(observed.status, 'passed');
        assert.equal(observed.count, Number(log.match(/^# pass (\d+)$/mu)?.[1]));
        assert.equal(observed.cases.length, observed.count);
        assert.ok(observed.cases.every((item) => item.file === nodeTest && item.status === 'passed'));
        assert.deepEqual(
          observed.declared.toSorted(),
          observed.cases.map((item) => JSON.stringify([item.file, item.id])).sort(),
        );
        assert.ok(log.includes(`ℹ tests ${observed.count}`), 'preserve the secondary reporter output as well as TAP');
        if (passes) {
          const selected = plan.tasks.find((item) => item.id === 'tooling-1');
          const events = join(output, 'tooling-1-1-events.json');
          const original = readFileSync(events);
          try {
            for (const [reason, change] of [
              [
                /source tooling-1/u,
                (report) => {
                  report.root = '/foreign';
                },
              ],
              [
                /invocation tooling-1/u,
                (report) => {
                  report.argv.splice(1, 0, '--test-name-pattern=^passes when');
                },
              ],
              [
                /TAP execution report mismatch/u,
                (report) => {
                  report.declared.splice(1);
                  report.cases.splice(1);
                  report.count = 1;
                  report.counts.tests = 1;
                  report.counts.passed = 1;
                },
              ],
            ]) {
              const altered = structuredClone(result);
              const report = altered.observations.find((item) => item.runner === 'node');
              change(report);
              writeFileSync(events, JSON.stringify([report]));
              altered.reports.find((file) => file.path === 'tooling-1-1-events.json').digest = digest(
                readFileSync(events),
              );
              assert.throws(() => validateTaskResult(plan, selected, altered, output, artifacts), reason);
            }
          } finally {
            writeFileSync(events, original);
          }
        }
      }
      mkdirSync(evidenceParent, { recursive: true });
      const evidence = mkdtempSync(join(evidenceParent, 'vitest-runner-'));
      cpSync(output, join(evidence, 'results'), { recursive: true });
      copyFileSync(path, join(evidence, 'plan.json'));
    }

    // Given: a pre-existing absent apps suite and a real docs-only execution plan.
    rmSync(join(root, 'apps/docs/index.test.ts'));
    rmSync(join(root, 'apps/docs/empty.test.ts'));
    for (let index = 2; index <= 4; index += 1) rmSync(join(root, `apps/docs/fixture-${index}.test.ts`));
    const check =
      'import assert from "node:assert/strict";import {readFileSync} from "node:fs";assert.equal(JSON.parse(readFileSync("tooling/ci/local-verification-manifest.json")).tasks.length,17);';
    put('check.mjs', check);
    put(
      'tooling/release/verify-changeset-release-lane.mjs',
      'import assert from "node:assert/strict";assert.ok(process.argv.some(arg=>/^--base-ref=[a-f0-9]{40}$/.test(arg)));',
    );
    put(
      'tooling/ci/verification-runner.docker-test.mjs',
      'import assert from "node:assert/strict";import {spawnSync} from "node:child_process";import test from "node:test";test("Docker daemon",()=>assert.equal(spawnSync("docker",["info"]).status,0));',
    );
    put(
      'package.json',
      JSON.stringify({
        name: 'docs-linux-fixture',
        private: true,
        packageManager,
        devDependencies: { vitest: '4.1.11' },
        scripts: {
          'format:check': 'node check.mjs',
          'verify:platform-consistency-governance': 'node check.mjs',
          'verify:docs': 'node check.mjs',
        },
      }),
    );
    const manifest = readVerificationManifest();
    put('tooling/ci/local-verification-manifest.json', JSON.stringify(manifest));
    const base = commit();
    put('docs/guide.md', '# Fixture documentation');
    commit();
    const identity = collectIdentity(root, base);
    const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root, manifest });
    const path = join(root, '.git/docs-plan.json');
    const output = join(root, '.git/docs-results');
    const artifacts = join(root, '.git/docs-artifacts');
    writeFileSync(path, JSON.stringify(plan));
    assert.deepEqual(
      plan.tasks.map(({ id }) => id),
      ['static'],
    );
    assert.equal(plan.capabilityTasks.apps, undefined);
    assert.deepEqual(plan.capabilityTasks.format, ['static']);
    const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const resolver = workflow.match(/node --input-type=module <<'EOF'\n([\s\S]+?)\n {10}EOF/u)?.[1];
    assert.ok(resolver);
    put('.omo/ci-plan/plan.json', JSON.stringify(plan));
    const matrixPath = join(root, '.git/matrix-output');
    run(
      'node',
      ['--input-type=module', '-e', `process.env.GITHUB_OUTPUT=${JSON.stringify(matrixPath)};\n${resolver}`],
      root,
    );
    const fields = Object.fromEntries(
      readFileSync(matrixPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    );
    assert.deepEqual(JSON.parse(fields.tasks), ['static']);
    assert.deepEqual(JSON.parse(fields.compatibility), []);
    assert.equal(fields.has_build, 'false');
    const jobs = {
      plan: { result: 'success' },
      host: { result: 'success' },
      build: { result: 'skipped' },
      compatibility: { result: 'skipped' },
      verification: { result: 'success' },
    };

    // When: execute all selected commands and genuine host evidence before aggregation.
    runHostChecks(plan, output, root);
    runTask(plan, 'static', output, artifacts, path, root);
    const results = aggregateResults(plan, output, artifacts, jobs, root);

    // Then: unselected groups/artifacts are unnecessary; selected evidence is mandatory.
    assert.deepEqual(
      results.map(({ taskId }) => taskId),
      ['static'],
    );
    assert.throws(
      () => aggregateResults(plan, output, artifacts, { ...jobs, verification: { result: 'skipped' } }, root),
      /job failed/u,
    );
    const resultPath = join(output, 'static.json');
    const genuine = readFileSync(resultPath, 'utf8');
    for (const mutation of [
      (result) => {
        result.commands.pop();
      },
      (result) => {
        result.logs.pop();
      },
      (result) => {
        result.headSha = 'a'.repeat(40);
      },
      (result) => {
        result.status = 'cancelled';
      },
    ]) {
      const result = JSON.parse(genuine);
      mutation(result);
      writeFileSync(resultPath, JSON.stringify(result));
      assert.throws(() => aggregateResults(plan, output, artifacts, jobs, root), /invalid task result|missing output/u);
    }
    writeFileSync(resultPath, genuine);
    const evidence = mkdtempSync(join(evidenceParent, 'docs-runner-'));
    cpSync(output, join(evidence, 'results'), { recursive: true });
    cpSync(artifacts, join(evidence, 'artifacts'), { recursive: true });
    copyFileSync(path, join(evidence, 'plan.json'));
    const logPath = join(output, JSON.parse(genuine).logs.at(-1).path);
    const originalLog = readFileSync(logPath);
    writeFileSync(logPath, 'tampered');
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs, root), /task log changed/u);
    writeFileSync(logPath, originalLog);
    rmSync(resultPath);
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs, root), /missing task/u);
  },
);

test(
  'real Docker: scoped build archive -> selected clean outputs and authenticated Linux reuse',
  { timeout: 240_000 },
  (t) => {
    assert.equal(
      spawnSync('docker', ['info'], { stdio: 'ignore' }).status,
      0,
      'scoped Docker fixture requires an available daemon',
    );
    const root = mkdtempSync(join(tmpdir(), 'fluo-scoped-linux-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const file of [
      'tooling/ci/verification-runner.mjs',
      'tooling/ci/local-verification.mjs',
      ...observers.map((file) => `tooling/ci/${file}`),
      'tooling/ci/detect-pr-verification-scope.mjs',
      'tooling/ci/test-catalog.mjs',
      'tooling/ci/prepared-build.mjs',
      'tooling/ci/local-verification-manifest.json',
      'tooling/ci/local-verification-receipt.schema.json',
      'tooling/ci/verification-environment.mjs',
      'tooling/ci/probe-verification-environment.mjs',
      'tooling/ci/environment.lock.json',
      'tooling/ci/Dockerfile',
      '.agents/workflow-contracts/schema-validator.mjs',
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      copyFileSync(new URL(`../../${file}`, import.meta.url), join(root, file));
    }
    const manifest = readVerificationManifest();
    manifest.scope.companionEdges = [{ owners: ['fixture-leaf'], tasks: ['native-bun'] }];
    mkdirSync(join(root, 'tooling/vitest/src'), { recursive: true });
    copyFileSync(
      new URL('../vitest/src/packages-global-setup.ts', import.meta.url),
      join(root, 'tooling/vitest/src/setup.mjs'),
    );
    manifest.tasks.find(({ id }) => id === 'native-bun').commands = [
      { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
      {
        executable: 'node',
        argv: [
          '-e',
          'const fs=require("node:fs");const prepared=require("./tooling/ci/prepared-build.mjs");if(!prepared.verifyPreparedBuild(process.cwd(),process.env.FLUO_VERIFIED_BUILD))throw Error("UNVERIFIED_SCOPED_BUILD");if(fs.existsSync("packages/unselected/dist"))throw Error("UNSELECTED_BUILT");if(!fs.readFileSync("packages/leaf/dist/index.d.ts","utf8").includes("declare"))throw Error("MISSING_DECLARATION");console.log("SCOPED_LINUX_RESTORE_OK",process.platform,process.arch);',
        ],
        cwd: '.',
      },
      { executable: 'pnpm', argv: ['test:verify', 'consumer.mjs'], cwd: '.' },
    ];
    writeFileSync(
      join(root, 'consumer.mjs'),
      `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import setup from './tooling/vitest/src/setup.mjs';
      import { consumerRoot } from './tooling/ci/prepared-build.mjs';
      setup();
      const root = consumerRoot(process.cwd());
      assert.notEqual(root, process.cwd());
      assert.equal(fs.existsSync(root + '/packages/unselected/dist'), false);
      const path = '/packages/leaf/dist/index.js';
      fs.writeFileSync(process.cwd() + path, 'export const value = 99;');
      assert.throws(() => fs.writeFileSync(root + path, 'changed'), { code: 'EROFS' });
      assert.equal((await import(root + path)).value, 2);
      console.log('READ_ONLY_CONSUMER_OK');
    `,
    );
    writeFileSync(join(root, 'tooling/ci/local-verification-manifest.json'), JSON.stringify(manifest));
    copyFileSync(new URL('../../.gitignore', import.meta.url), join(root, '.gitignore'));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'scoped-fixture', private: true, packageManager, scripts: { 'test:verify': 'node' } }),
    );
    mkdirSync(join(root, 'packages/leaf/src'), { recursive: true });
    mkdirSync(join(root, 'packages/unselected'), { recursive: true });
    writeFileSync(
      join(root, 'packages/leaf/package.json'),
      JSON.stringify({ name: 'fixture-leaf', version: '1.0.0', scripts: { build: 'node build.mjs' } }),
    );
    writeFileSync(
      join(root, 'packages/leaf/build.mjs'),
      'import {mkdirSync,writeFileSync,copyFileSync} from "node:fs";mkdirSync("dist",{recursive:true});copyFileSync("src/index.ts","dist/index.js");writeFileSync("dist/index.d.ts","export declare const value: number;");',
    );
    writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 1;');
    writeFileSync(
      join(root, 'packages/unselected/package.json'),
      JSON.stringify({
        name: 'fixture-unselected',
        version: '1.0.0',
        scripts: { build: 'node -e "process.exit(99)"' },
      }),
    );
    run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], root);
    run('git', ['init', '-q'], root);
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'base'], root);
    const base = run('git', ['rev-parse', 'HEAD'], root);
    writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 2;');
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'leaf'], root);
    const identity = collectIdentity(root, base);
    const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root, manifest });
    assert.equal(plan.mode, 'scoped');
    assert.deepEqual(plan.selection.buildDirectories, ['packages/leaf']);
    const path = join(root, '.git/plan.json');
    const output = join(root, '.git/results');
    const artifacts = join(root, '.git/artifacts');
    writeFileSync(path, JSON.stringify(plan));

    const built = runTask(plan, 'build', output, artifacts, path, root);
    const producerPath = join(output, 'build.json');
    const wrongRuntime = structuredClone(built);
    wrongRuntime.environment.selected.node = `v${plan.environment.lock.node.compat24.version}`;
    writeFileSync(producerPath, JSON.stringify(wrongRuntime));
    assert.throws(() => runTask(plan, 'native-bun', output, artifacts, path, root), /selected/u);
    assert.equal(existsSync(join(output, 'native-bun-0.log')), false);
    const rejected = JSON.parse(readFileSync(join(output, 'native-bun.json'), 'utf8'));
    assert.equal(rejected.stage, 'preparation');
    assert.equal(rejected.status, 'failed');
    assert.match(rejected.reason, /selected task tools mismatch/u);
    renameSync(join(output, 'native-bun.json'), join(output, 'rejected-producer.json'));
    writeFileSync(producerPath, JSON.stringify(built));
    const restored = runTask(plan, 'native-bun', output, artifacts, path, root);

    assert.equal(built.status, 'passed');
    assert.equal(restored.status, 'passed');
    assert.match(readFileSync(join(output, 'native-bun-1.log'), 'utf8'), /SCOPED_LINUX_RESTORE_OK linux arm64/u);
    assert.match(readFileSync(join(output, 'native-bun-2.log'), 'utf8'), /READ_ONLY_CONSUMER_OK/u);
    const metadata = JSON.parse(readFileSync(join(artifacts, 'build.json'), 'utf8'));
    assert.equal(metadata.planDigest, plan.semanticDigest);
    assert.deepEqual(metadata.buildDirectories, ['packages/leaf']);
    validateTaskResult(
      plan,
      plan.tasks.find(({ id }) => id === 'native-bun'),
      restored,
      output,
      artifacts,
    );
  },
);

test(
  'real Docker Linux checkout runs a command and exports failure evidence without a passed result',
  { timeout: 240_000 },
  (t) => {
    // Given: A clean tiny Git source, not a host bind mount, and the locked image.
    assert.equal(
      spawnSync('docker', ['info'], { stdio: 'ignore' }).status,
      0,
      'host Docker fixture requires an available daemon',
    );
    const root = mkdtempSync(join(tmpdir(), 'fluo-linux-runner-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const file of [
      'tooling/ci/verification-runner.mjs',
      'tooling/ci/local-verification.mjs',
      ...observers.map((file) => `tooling/ci/${file}`),
      'tooling/ci/local-verification-manifest.json',
      'tooling/ci/local-verification-receipt.schema.json',
      'tooling/ci/verification-environment.mjs',
      'tooling/ci/probe-verification-environment.mjs',
      'tooling/ci/environment.lock.json',
      'tooling/ci/Dockerfile',
      'tooling/ci/prepared-build.mjs',
      'tooling/ci/detect-pr-verification-scope.mjs',
      'tooling/ci/test-catalog.mjs',
      '.agents/workflow-contracts/schema-validator.mjs',
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      copyFileSync(new URL(`../../${file}`, import.meta.url), join(root, file));
    }
    const manifestPath = join(root, 'tooling/ci/local-verification-manifest.json');
    const manifest = readVerificationManifest(manifestPath);
    const buildTask = manifest.tasks.find(({ id }) => id === 'build');
    buildTask.commands = [
      { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
      {
        executable: 'node',
        argv: [
          '-e',
          `const fs = require('node:fs');
          const store = require('node:child_process').execFileSync('pnpm', ['store', 'path'], {encoding:'utf8'}).trim();
          if (!store.startsWith('/pnpm-cache/')) throw Error('PNPM_STORE_OUTSIDE_CACHE:' + store);
          const cache = process.env.XDG_DATA_HOME ?? '/tmp/pnpm-cache';
          fs.mkdirSync(cache, {recursive:true});
          fs.writeFileSync(cache + '/cross-task-proof', 'cached input');
          fs.mkdirSync('packages/cli/dist', {recursive:true});
          // pnpm 12 creates an executable shim but does not chmod the producer's bin.
          fs.writeFileSync('packages/cli/dist/cli.js', '#!/usr/bin/env node\\nconsole.log("fixture-ready");\\n', {mode:0o755});`,
        ],
        cwd: '.',
      },
      buildTask.commands.find((command) => command.argv.includes('--bundle')),
    ];
    mkdirSync(join(root, 'tooling/testing'), { recursive: true });
    writeFileSync(
      join(root, 'tooling/testing/node-runtime-floor.mjs'),
      `
    import { mkdirSync, writeFileSync } from 'node:fs';
    export const RUNTIME_FLOOR_PLAN = ${JSON.stringify(RUNTIME_FLOOR_PLAN)};
    if (process.argv[2] === '--bundle') {
      const root = process.argv[process.argv.indexOf('--output') + 1];
      mkdirSync(root, { recursive: true });
      writeFileSync(root + '/runtime-floor-exercise.mjs', 'export const runtime = true;\\n');
      writeFileSync(root + '/manifest.json', JSON.stringify({plan:RUNTIME_FLOOR_PLAN, bundledWithNode:process.versions.node,
        distMode:true, exerciseEntry:'tooling/testing/runtime-floor/exercise.ts'}));
      console.log(root + '/runtime-floor-exercise.mjs');
    }
  `,
    );
    const staticTask = manifest.tasks.find(({ id }) => id === 'static');
    staticTask.commands = [
      { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
      {
        executable: 'node',
        argv: [
          '-e',
          'if(process.ppid===1)throw Error("RUNNER_REQUIRES_INIT_REAPER");const fs=require("node:fs");if(!fs.existsSync("node_modules/fixture-lib")||!fs.existsSync("packages/cli/dist/cli.js")){console.error("INSTALL_OR_BUILD_MISSING");process.exit(6)}if(!require("./tooling/ci/prepared-build.mjs").verifyPreparedBuild(process.cwd(),process.env.FLUO_VERIFIED_BUILD))throw Error("PREPARED_BUILD_MISSING");if(!(fs.statSync("packages/cli/dist/cli.js").mode&0o111))throw Error("PNPM_BIN_NOT_EXECUTABLE");if(!fs.existsSync((process.env.XDG_DATA_HOME??"/tmp/pnpm-cache")+"/cross-task-proof"))throw Error("CACHE_NOT_SHARED");console.log("TASK_OWNER",process.getuid(),process.getgid());console.log("LINUX_TASK_OK",process.platform,process.arch)',
        ],
        cwd: '.',
      },
    ];
    const failingTask = manifest.tasks.find(({ id }) => id === 'packages-1');
    const next = join(root, 'packages/platform-nextjs');
    mkdirSync(join(next, 'e2e'), { recursive: true });
    writeFileSync(
      join(next, 'package.json'),
      JSON.stringify({
        name: '@fluojs/platform-nextjs',
        private: true,
        scripts: { 'test:e2e': 'node --test e2e/next.test.mjs' },
      }),
    );
    const { contents, snapshot } = nextFixture(`v${loadEnvironmentLock().node.primary.version}`, 'docker-next');
    writeFileSync(
      join(next, 'e2e/next.test.mjs'),
      `
    import {mkdirSync,writeFileSync} from 'node:fs';
    import test from 'node:test';
    test('diagnostic transport', t => {
      const root=${JSON.stringify(snapshot.evidence)};
      mkdirSync(root,{recursive:true});
      for (const [name,bytes] of Object.entries(${JSON.stringify(contents)})) writeFileSync(root+'/'+name,bytes);
      t.diagnostic('Evidence: '+root);
    });`,
    );
    staticTask.commands.push({
      executable: 'pnpm',
      argv: ['--filter', '@fluojs/platform-nextjs', 'test:e2e'],
      cwd: '.',
    });
    staticTask.commands.push({ executable: 'pnpm', argv: ['test:verify', 'consumer.mjs'], cwd: '.' });
    mkdirSync(join(root, 'tooling/vitest/src'), { recursive: true });
    copyFileSync(
      new URL('../vitest/src/packages-global-setup.ts', import.meta.url),
      join(root, 'tooling/vitest/src/setup.mjs'),
    );
    writeFileSync(
      join(root, 'consumer.mjs'),
      `
    import setup from './tooling/vitest/src/setup.mjs';
    import assert from 'node:assert/strict';
    import { statSync } from 'node:fs';
    import { execFileSync } from 'node:child_process';
    import { consumerRoot } from './tooling/ci/prepared-build.mjs';
    setup();
    const root = consumerRoot(process.cwd());
    assert.notEqual(root, process.cwd());
    assert.ok(statSync(root + '/packages/cli/dist/cli.js').mode & 0o111);
    assert.equal(execFileSync(root + '/node_modules/.bin/fixture-cli', { encoding: 'utf8' }).trim(), 'fixture-ready');
  `,
    );
    for (const id of ['compatibility-floor', 'compatibility-next']) {
      const task = manifest.tasks.find((candidate) => candidate.id === id);
      task.commands = [
        { executable: 'pnpm', argv: ['vitest', 'run', '--project', 'packages', '--maxWorkers=1'], cwd: '.' },
        { executable: 'pnpm', argv: ['run', 'probe-runtime'], cwd: '.' },
      ];
    }
    failingTask.commands = [
      { executable: 'pnpm', argv: ['install', '--frozen-lockfile'], cwd: '.' },
      {
        executable: 'node',
        argv: [
          '-e',
          'const fs=require("node:fs");const debug=process.env.FLUO_VITEST_SHUTDOWN_DEBUG_DIR;fs.mkdirSync(debug,{recursive:true});fs.writeFileSync(debug+"/failure.json","{}");fs.mkdirSync(".omo/verification/browser-traces",{recursive:true});fs.writeFileSync(".omo/verification/browser-traces/trace.zip","trace");const report=process.env.FLUO_CLI_SANDBOX_ROOT+"/node_modules/.cache/playwright-results/case";fs.mkdirSync(report,{recursive:true});fs.writeFileSync(report+"/error-context.md","browser failure");process.exit(7)',
        ],
        cwd: '.',
      },
    ];
    writeFileSync(manifestPath, JSON.stringify(manifest));
    copyFileSync(new URL('../../.gitignore', import.meta.url), join(root, '.gitignore'));
    mkdirSync(join(root, 'packages/cli/src/new'), { recursive: true });
    writeFileSync(
      join(root, 'packages/cli/package.json'),
      '{"name":"fixture-cli","version":"1.0.0","scripts":{"build":"fixture-build"},"bin":{"fixture-cli":"dist/cli.js"}}\n',
    );
    writeFileSync(
      join(root, 'packages/cli/src/new/published-internal-dependencies.ts'),
      'export const generated = true;\n',
    );
    mkdirSync(join(root, 'packages/fixture-lib'), { recursive: true });
    writeFileSync(
      join(root, 'packages/fixture-lib/package.json'),
      '{"name":"fixture-lib","version":"1.0.0","main":"index.js"}\n',
    );
    writeFileSync(join(root, 'packages/fixture-lib/index.js'), 'module.exports = true;\n');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'fluo-runner-fixture',
        version: '1.0.0',
        private: true,
        packageManager,
        dependencies: { 'fixture-lib': 'workspace:*', 'fixture-cli': 'workspace:*' },
        scripts: { 'probe-runtime': 'pnpm exec node -p process.versions.node', 'test:verify': 'node' },
      }),
    );
    run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], root);
    run('git', ['init', '-q'], root);
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fixture'], root);
    const headSha = run('git', ['rev-parse', 'HEAD'], root);
    const treeSha = run('git', ['rev-parse', 'HEAD^{tree}'], root);
    const plan = buildVerificationPlan({
      changedFiles: [],
      identity: {
        ...fixtureIdentity,
        root,
        baseRef: headSha,
        baseSha: headSha,
        mergeBase: headSha,
        headSha,
        treeSha,
        worktreeStatusDigest: digest(''),
      },
      manifest,
      root,
    });
    // Then: the empty diff is a full PR plan with the expanded sharded secondary inventory.
    assert.equal(plan.tasks.length, 25);
    assert.deepEqual(
      plan.tasks.map(({ id }) => id).filter((id) => id.startsWith('compatibility-')),
      [
        'compatibility-floor-1',
        'compatibility-floor-2',
        'compatibility-floor-3',
        'compatibility-floor-4',
        'compatibility-floor-smoke',
        'compatibility-next-1',
        'compatibility-next-2',
        'compatibility-next-3',
        'compatibility-next-4',
        'compatibility-next-smoke',
      ],
    );
    for (const task of plan.tasks.filter(
      ({ id }) => id.startsWith('compatibility-') || ['build', 'static', 'packages-1'].includes(id),
    )) {
      assert.ok(
        task.commands.every(({ argv }) => !argv.includes('tooling/ci/prepare-react-typegen.mjs')),
        task.id,
      );
    }
    const path = join(root, '.git', 'plan.json');
    writeFileSync(path, JSON.stringify(plan));
    const output = join(root, '.git', 'results');
    const artifacts = join(root, '.git', 'artifacts');

    // When: Package scripts recursively invoke pnpm under each secondary Node smoke task.
    for (const [id, runtime] of [
      ['compatibility-floor-smoke', 'compat24'],
      ['compatibility-next-smoke', 'compat26'],
    ]) {
      const result = runTask(plan, id, output, artifacts, path, root);
      assert.equal(result.status, 'passed');
      // pnpm 12 echoes the script to stderr, stored after stdout in the command log.
      const log = readFileSync(join(output, `${id}-0.log`));
      const stdout = log.subarray(0, result.commands[0].stdoutBytes).toString('utf8');
      assert.equal(stdout.trim(), plan.environment.lock.node[runtime].version);
    }

    // When: A real producer builds and exports the source-bound archive.
    const built = runTask(plan, 'build', output, artifacts, path, root);
    assert.equal(built.status, 'passed');
    assert.equal(JSON.parse(readFileSync(join(artifacts, 'build.json'), 'utf8')).headSha, headSha);
    // When: The public CLI restores that producer's archive in a separate volume.
    const execution = JSON.parse(
      run(
        process.execPath,
        [script, '--plan', path, '--task', 'static', '--output', output, '--artifacts', artifacts],
        root,
      ),
    );
    assert.equal(execution.status, 'passed');
    const passed = JSON.parse(readFileSync(join(output, 'static.json'), 'utf8'));
    // Then: Exported bytes attest Linux/arm64 and exact source, not a fake docker call.
    assert.equal(passed.environment.os, 'linux');
    assert.equal(passed.environment.arch, 'arm64');
    assert.equal(passed.headSha, headSha);
    assert.ok(
      readFileSync(join(output, 'static-1.log'), 'utf8').includes(`TASK_OWNER ${process.getuid()} ${process.getgid()}`),
    );
    assert.match(readFileSync(join(output, 'static-1.log'), 'utf8'), /LINUX_TASK_OK linux arm64/u);
    assert.equal(passed.commands[0].command.argv.join(' '), 'install --frozen-lockfile');
    assert.equal(passed.commands[0].exitCode, 0);
    assert.equal(passed.commands[1].identityBefore.statusDigest, digest(''));
    assert.equal(passed.commands[1].identityAfter.statusDigest, digest(''));
    assert.deepEqual(passed.artifacts, []);
    assert.ok(passed.diagnostics.some(({ path }) => path.endsWith('/report.json')));
    const nextLog = passed.diagnostics.find(({ path }) => path.endsWith('/dev.log'));
    assert.ok(nextLog);
    assert.equal(readFileSync(join(output, nextLog.path), 'utf8'), 'NEXT_DIAGNOSTIC_FIXTURE');
    assert.equal(
      validateTaskResult(
        plan,
        plan.tasks.find(({ id }) => id === 'static'),
        passed,
        output,
        artifacts,
      ),
      passed,
    );
    assert.throws(() => aggregateResults(plan, output, artifacts, null, root), /missing task/u);
    const metadataPath = join(artifacts, 'build.json');
    const metadata = readFileSync(metadataPath);
    writeFileSync(metadataPath, 'tampered');
    assert.throws(
      () =>
        validateTaskResult(
          plan,
          plan.tasks.find(({ id }) => id === 'build'),
          built,
          output,
          artifacts,
        ),
      /artifact changed/u,
    );
    writeFileSync(metadataPath, metadata);

    // When: A separate isolated consumer fails after a real frozen installation.
    const failure = spawnSync(
      process.execPath,
      [script, '--plan', path, '--task', 'packages-1', '--output', output, '--artifacts', artifacts],
      { cwd: root, encoding: 'utf8', timeout: 180_000 },
    );
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /failed/u);
    const failed = JSON.parse(readFileSync(join(output, 'packages-1.json'), 'utf8'));
    assert.equal(failed.status, 'failed');
    assert.equal(failed.commands[0].exitCode, 0);
    assert.equal(failed.commands[1].exitCode, 7);
    assert.equal(failed.commands[1].identityAfter.statusDigest, digest(''));
    assert.ok(failed.diagnostics.some(({ path }) => path.endsWith('failure.json')));
    assert.ok(failed.diagnostics.some(({ path }) => path.endsWith('trace.zip')));
    assert.ok(failed.diagnostics.some(({ path }) => path.endsWith('error-context.md')));
    assert.throws(
      () => aggregateResults(plan, output, artifacts, null, root),
      /artifact changed|missing task|invalid task result/u,
    );
    mkdirSync(evidenceParent, { recursive: true });
    const evidence = mkdtempSync(join(evidenceParent, 'fixture-'));
    cpSync(output, join(evidence, 'results'), { recursive: true });
    cpSync(artifacts, join(evidence, 'artifacts'), { recursive: true });
    writeFileSync(
      join(evidence, 'source.json'),
      `${JSON.stringify(
        {
          headSha,
          treeSha,
          imageKey: plan.environment.imageKey,
          passed: ['build', 'static'],
          failed: 'packages-1',
        },
        null,
        2,
      )}\n`,
    );
  },
);

test(
  'real Docker: two task-local workspaces at the same relative dist path never see each other',
  { timeout: 240_000 },
  async (t) => {
    // Given: two isolated tasks writing the same relative dist path in their own Linux workspaces.
    assert.equal(
      spawnSync('docker', ['info'], { stdio: 'ignore' }).status,
      0,
      'isolation fixture requires an available daemon',
    );
    const root = mkdtempSync(join(tmpdir(), 'fluo-isolated-workspaces-'));
    const ids = ['native-bun', 'native-web'];
    mkdirSync(evidenceParent, { recursive: true });
    const evidence = mkdtempSync(join(evidenceParent, 'isolated-workspaces-'));
    const barrierName = `fluo-isolation-${process.pid}-${root.split('/').at(-1).toLowerCase()}`;
    const barrierEvents = [];
    const outputs = new Map();
    let coordinator;
    let coordinatorClosed;
    let barrierStdout = '';
    let barrierStderr = '';
    t.after(async () => {
      try {
        if (coordinator) {
          if (coordinator.exitCode === null) run('docker', ['rm', '--force', barrierName], root);
          const terminal = await coordinatorClosed;
          const inspected = spawnSync('docker', ['container', 'inspect', barrierName], { encoding: 'utf8' });
          writeFileSync(
            join(evidence, 'barrier-cleanup.json'),
            JSON.stringify(
              {
                name: barrierName,
                terminal,
                inspectExit: inspected.status,
                stdout: inspected.stdout,
                stderr: inspected.stderr,
              },
              null,
              2,
            ),
          );
          assert.equal(inspected.status, 1);
          assert.match(inspected.stderr, /No such (object|container)/u);
        }
      } finally {
        writeFileSync(join(evidence, 'barrier.stdout'), barrierStdout);
        writeFileSync(join(evidence, 'barrier.stderr'), barrierStderr);
        writeFileSync(join(evidence, 'barrier-events.json'), JSON.stringify(barrierEvents, null, 2));
        if (existsSync(join(root, '.git/plan.json')))
          copyFileSync(join(root, '.git/plan.json'), join(evidence, 'plan.json'));
        for (const [id, output] of outputs) {
          if (existsSync(output)) cpSync(output, join(evidence, id), { recursive: true });
        }
        rmSync(root, { recursive: true, force: true });
      }
    });
    for (const file of [
      'tooling/ci/verification-runner.mjs',
      'tooling/ci/local-verification.mjs',
      ...observers.map((file) => `tooling/ci/${file}`),
      'tooling/ci/detect-pr-verification-scope.mjs',
      'tooling/ci/test-catalog.mjs',
      'tooling/ci/prepared-build.mjs',
      'tooling/ci/local-verification-manifest.json',
      'tooling/ci/local-verification-receipt.schema.json',
      'tooling/ci/verification-environment.mjs',
      'tooling/ci/probe-verification-environment.mjs',
      'tooling/ci/environment.lock.json',
      'tooling/ci/Dockerfile',
      '.agents/workflow-contracts/schema-validator.mjs',
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      copyFileSync(new URL(`../../${file}`, import.meta.url), join(root, file));
    }
    const prepared = prepareVerificationEnvironment();
    // The coordinator shares only the existing Docker host network, never either workspace.
    const coordinatorCode = `
    const assert = require('node:assert/strict');
    const ready = new Map();
    const results = new Set();
    const emit = (event, id, files) => console.log(JSON.stringify({event, id, files}));
    const deadline = setTimeout(() => { throw Error('isolation barrier timed out'); }, 60000);
    const server = require('node:net').createServer(socket => {
      socket.setEncoding('utf8');
      socket.on('error', error => { throw error; });
      let buffered = '';
      socket.on('data', chunk => {
        buffered += chunk;
        let boundary;
        while ((boundary = buffered.indexOf('\\n')) !== -1) {
          const message = JSON.parse(buffered.slice(0, boundary));
          buffered = buffered.slice(boundary + 1);
          assert.ok(['native-bun', 'native-web'].includes(message.id));
          if (message.event === 'ready') {
            assert.ok(!ready.has(message.id));
            ready.set(message.id, socket);
            emit('ready', message.id);
            if (ready.size === 2) {
              for (const [id, peer] of ready) {
                emit('release', id);
                peer.write(JSON.stringify({event:'release', id}) + '\\n');
              }
            }
          } else {
            assert.equal(message.event, 'result');
            assert.equal(ready.get(message.id), socket);
            assert.equal(ready.size, 2);
            assert.ok(!results.has(message.id));
            assert.deepEqual(message.files, [message.id + '.txt']);
            results.add(message.id);
            emit('result', message.id, message.files);
            if (results.size === 2) server.close(() => { clearTimeout(deadline); emit('closed'); });
          }
        }
      });
    });
    server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({event:'listening', port:server.address().port})));
  `;
    const port = await new Promise((resolvePort, reject) => {
      coordinator = spawn('docker', [
        'run',
        '--rm',
        '--init',
        '--name',
        barrierName,
        '--platform',
        'linux/arm64',
        '--network',
        'host',
        prepared.tag,
        'node',
        '-e',
        coordinatorCode,
      ]);
      coordinatorClosed = new Promise((resolveClose) => {
        coordinator.on('close', (code, signal) => {
          if (!barrierEvents.some(({ event }) => event === 'listening')) reject(new Error(barrierStderr));
          resolveClose({ code, signal });
        });
      });
      coordinator.on('error', reject);
      coordinator.stderr.on('data', (chunk) => {
        barrierStderr += chunk.toString();
      });
      let buffered = '';
      coordinator.stdout.on('data', (chunk) => {
        barrierStdout += chunk.toString();
        buffered += chunk.toString();
        let boundary;
        while ((boundary = buffered.indexOf('\n')) !== -1) {
          const event = JSON.parse(buffered.slice(0, boundary));
          buffered = buffered.slice(boundary + 1);
          barrierEvents.push(event);
          if (event.event === 'listening') resolvePort(event.port);
        }
      });
    });
    const manifest = readVerificationManifest();
    manifest.scope.companionEdges = [{ owners: ['fixture-leaf'], tasks: ['native-bun', 'native-web'] }];
    const marker = (id) => `
    const fs = require('node:fs');
    const assert = require('node:assert/strict');
    const id = ${JSON.stringify(id)};
    const socket = new (require('node:net').Socket)();
    socket.setEncoding('utf8');
    socket.setTimeout(60000, () => { throw Error('task release timed out: ' + id); });
    socket.on('error', error => { throw error; });
    let buffered = '';
    socket.on('data', chunk => {
      buffered += chunk;
      const boundary = buffered.indexOf('\\n');
      if (boundary === -1) return;
      const message = JSON.parse(buffered.slice(0, boundary));
      assert.deepEqual(message, {event:'release', id});
      console.log(JSON.stringify({event:'release', id}));
      const files = fs.readdirSync('packages/leaf/dist').sort();
      assert.deepEqual(files, [id + '.txt']);
      console.log('DIST_CONTENTS', files.join(','));
      console.log(JSON.stringify({event:'result', id, files}));
      socket.end(JSON.stringify({event:'result', id, files}) + '\\n');
    });
    socket.once('connect', () => {
      console.log(JSON.stringify({event:'ready', id}));
      socket.write(JSON.stringify({event:'ready', id}) + '\\n');
    });
    fs.mkdirSync('packages/leaf/dist', {recursive:true});
    fs.writeFileSync('packages/leaf/dist/' + id + '.txt', id);
    socket.connect(${port}, '127.0.0.1');
  `;
    for (const id of ids) {
      const task = manifest.tasks.find((candidate) => candidate.id === id);
      task.dependencies = [];
      task.inputs = [];
      task.commands = [{ executable: 'node', argv: ['-e', marker(id)], cwd: '.' }];
    }
    writeFileSync(join(root, 'tooling/ci/local-verification-manifest.json'), JSON.stringify(manifest));
    copyFileSync(new URL('../../.gitignore', import.meta.url), join(root, '.gitignore'));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'isolated-fixture', private: true, packageManager }),
    );
    mkdirSync(join(root, 'packages/leaf/src'), { recursive: true });
    writeFileSync(join(root, 'packages/leaf/package.json'), '{"name":"fixture-leaf","version":"1.0.0"}');
    writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 1;\n');
    run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], root);
    run('git', ['init', '-q'], root);
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'base'], root);
    const base = run('git', ['rev-parse', 'HEAD'], root);
    writeFileSync(join(root, 'packages/leaf/src/index.ts'), 'export const value = 2;\n');
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'leaf'], root);
    const identity = collectIdentity(root, base);
    const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root, manifest });
    assert.equal(plan.mode, 'scoped');
    const path = join(root, '.git', 'plan.json');
    writeFileSync(path, JSON.stringify(plan));

    // When: all ready/release subscriptions exist before either real task writes its marker.
    const execution = (id) =>
      new Promise((resolveTask, reject) => {
        const output = join(root, '.git', `${id}-results`);
        outputs.set(id, output);
        const artifacts = join(root, '.git', `${id}-artifacts`);
        const child = spawn(
          process.execPath,
          [script, '--plan', path, '--task', id, '--output', output, '--artifacts', artifacts],
          { cwd: root },
        );
        let stdout = '';
        let diagnostics = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
          diagnostics += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code, signal) => {
          writeFileSync(join(evidence, `${id}-runner.stdout`), stdout);
          writeFileSync(join(evidence, `${id}-runner.stderr`), diagnostics);
          return code === 0 && signal === null
            ? resolveTask(output)
            : reject(new Error(`${id} exited ${code ?? 'without code'}: ${diagnostics}`));
        });
      });
    const results = await Promise.allSettled(ids.map(execution));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    assert.deepEqual(await coordinatorClosed, { code: 0, signal: null });

    // Then: both tokens existed before either inspection, and neither task sees the other's token.
    const positions = (event) => barrierEvents.flatMap((item, index) => (item.event === event ? [index] : []));
    for (const event of ['ready', 'release', 'result']) {
      assert.deepEqual(
        barrierEvents
          .filter((item) => item.event === event)
          .map(({ id }) => id)
          .sort(),
        [...ids].sort(),
      );
    }
    assert.ok(Math.max(...positions('ready')) < Math.min(...positions('release')));
    assert.ok(Math.max(...positions('release')) < Math.min(...positions('result')));
    for (const [id, output] of outputs) {
      const log = readFileSync(join(output, `${id}-0.log`), 'utf8');
      const events = log
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        events.map(({ event }) => event),
        ['ready', 'release', 'result'],
      );
      assert.deepEqual(events.at(-1), { event: 'result', id, files: [`${id}.txt`] });
      assert.match(log, new RegExp(`DIST_CONTENTS ${id}\\.txt\\b`));
      assert.ok(
        !log.includes(id === 'native-bun' ? 'native-web.txt' : 'native-bun.txt'),
        `cross-task visibility detected: ${log}`,
      );
    }
  },
);
