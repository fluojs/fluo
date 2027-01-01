import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { buildVerificationPlan, digest, semanticPlanDigest } from './local-verification.mjs';
import { buildOutputs } from './prepared-build.mjs';
import {
  bindFixtureLogs,
  executionFixture,
  fixtureBuild,
  fixtureInterval,
  fixtureLog,
  fixtureTap,
} from './fixtures/execution.mjs';
import { fixtureMarker } from './fixtures/command-capture.mjs';
import { executionReports, observeCommand } from './verification-observer.mjs';
import { taskNetwork } from './verification-loopback.mjs';
import {
  aggregateResults,
  installationDigest,
  restoreBuildInputs,
  runHostChecks,
  validateHostChecks,
  validatePlan,
  validateTaskResult,
} from './verification-runner.mjs';
import { collectIdentity } from './verify-local.mjs';

const script = new URL('./verification-runner.mjs', import.meta.url).pathname;
const run = (name, args, cwd) => {
  const result = spawnSync(name, args, {
    cwd,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  assert.equal(result.status, 0, `${name} ${args.join(' ')}: ${result.stderr}`);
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

test('Node execution: NODE_OPTIONS filters a real run without changing argv -> rejects the partial result', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-filtered-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = realpathSync(directory);
  writeFileSync(join(root, 'sample.mjs'), `import test from 'node:test';test('one',()=>{});test('two',()=>{});`);
  const command = { executable: 'node', argv: ['--test', 'sample.mjs'] };
  const task = { id: 'host', commands: [command] };
  const startedAt = new Date().toISOString();
  const binding = {
    taskId: 'host',
    index: 0,
    attempt: 'current',
    launchStartedAt: startedAt,
    commandStartedAt: new Date().toISOString(),
  };
  for (const filtered of [false, true]) {
    const output = join(root, filtered ? 'filtered' : 'complete');
    mkdirSync(output);
    const { result, observations } = observeCommand(
      { root, output, binding, suites: [{ runner: 'node', scope: 'host' }] },
      command,
      (observer) =>
        spawnSync(process.execPath, command.argv, {
          cwd: root,
          encoding: 'utf8',
          env: {
            ...process.env,
            ...observer,
            NODE_TEST_CONTEXT: undefined,
            NODE_OPTIONS: observer.NODE_OPTIONS + (filtered ? ' --test-name-pattern=^one' : ''),
          },
        }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(observations[0].count, filtered ? 1 : 2);
    assert.deepEqual(observations[0].argv, command.argv);
    writeFileSync(join(output, 'host-check-0.log'), result.stdout + result.stderr);

    const capture = bindFixtureLogs(
      {
        attempt: binding.attempt,
        startedAt,
        root,
        observations,
        driver: { node: process.version },
        reports: [],
        commands: [
          {
            command,
            startedAt: binding.commandStartedAt,
            finishedAt: new Date().toISOString(),
            exitCode: result.status,
            signal: result.signal,
            spawnError: null,
          },
        ],
        logs: [{ path: 'host-check-0.log', digest: digest(result.stdout + result.stderr) }],
      },
      output,
    );
    const verify = () => executionReports(task, capture, output);

    if (filtered) assert.throws(verify, /invocation host/u);
    else assert.doesNotThrow(verify);
  }
});

test('Vitest: failed suite setup with skipped children -> retains failed module, not an intentional skip', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-suite-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = new URL('../../node_modules', import.meta.url).pathname;
  symlinkSync(modules, join(root, 'node_modules'));
  writeFileSync(
    join(root, 'setup.test.mjs'),
    `
    import { beforeAll, describe, test } from 'vitest';
    test('control', () => {});
    describe('initialization', () => {
      beforeAll(() => { throw new Error('setup failed before assertion'); });
      test('never entered', () => {});
    });
  `,
  );
  const command = { executable: 'node', argv: [join(modules, 'vitest/vitest.mjs'), 'run'] };

  const { result, observations } = observeCommand(
    { root, binding: { index: 0 }, suites: [{ runner: 'vitest' }] },
    command,
    (observer) =>
      spawnSync(process.execPath, command.argv, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...observer },
      }),
  );

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /setup failed before assertion/u);
  assert.deepEqual(observations[0].argv, ['run']);
  assert.equal(observations[0].status, 'failed');
  assert.deepEqual(observations[0].modules, [
    { file: 'setup.test.mjs', status: 'failed', failedSuites: ['initialization'] },
  ]);
  assert.equal(observations[0].cases.find((item) => item.name.endsWith('never entered')).status, 'skipped');
});

test('prepared Linux networking: package shards get separate loopbacks but native portability keeps host access', () => {
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });

  const first = taskNetwork(plan, 'packages-1', 'current');
  const second = taskNetwork(plan, 'packages-1', 'current');

  assert.equal(first[first.indexOf('--network') + 1], 'bridge');
  assert.notEqual(first[first.indexOf('--hostname') + 1], second[second.indexOf('--hostname') + 1]);
  assert.deepEqual(taskNetwork(plan, 'native-web', 'current'), ['--network', 'host']);
  assert.deepEqual(taskNetwork(plan, 'packages-1', false), ['--network', 'host']);
});

test('rejects missing task, cycles and unprovided capabilities in the frozen DAG', () => {
  // Given: A real catalog is resolved into the same plan consumed by CLI and workflow.
  const changedFiles = ['tooling/ci/verification-runner.mjs'];
  const plan = buildVerificationPlan({
    changedFiles,
    identity: { ...fixtureIdentity, changedFilesDigest: digest(changedFiles.join('\n')) },
  });
  // When / Then: No silent reduction of required work is accepted.
  assert.equal(validatePlan(plan), plan);
  assert.throws(() => validatePlan({ ...plan, tasks: plan.tasks.slice(1) }), /stale|malformed/u);
  assert.throws(() => validatePlan({ ...plan, tasks: [] }), /stale|malformed/u);
  const cycle = structuredClone(plan);
  cycle.tasks[0].dependencies.push('static');
  cycle.semanticDigest = semanticPlanDigest(cycle);
  assert.throws(() => validatePlan(cycle), /canonical/u);
  const removed = structuredClone(plan);
  delete removed.capabilityTasks['native-cookies'];
  removed.semanticDigest = semanticPlanDigest(removed);
  assert.throws(() => validatePlan(removed), /canonical/u);
  const edited = structuredClone(plan);
  edited.tasks[0].commands.pop();
  edited.semanticDigest = semanticPlanDigest(edited);
  assert.throws(() => validatePlan(edited), /canonical/u);
});

test('build archive restoration keeps executable, symlink and generated CLI metadata and rejects alteration', (t) => {
  // Given: A tar produced from built package outputs with the real tar command.
  const root = mkdtempSync(join(tmpdir(), 'fluo-build-artifact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const build = join(root, 'build');
  const target = join(root, 'consumer');
  const artifacts = join(root, 'artifacts');
  mkdirSync(join(build, 'packages/cli/dist'), { recursive: true });
  mkdirSync(join(build, 'packages/cli/src/new'), { recursive: true });
  mkdirSync(target);
  mkdirSync(artifacts);
  writeFileSync(join(build, 'packages/cli/dist/cli.js'), '#!/usr/bin/env node\n');
  chmodSync(join(build, 'packages/cli/dist/cli.js'), 0o755);
  symlinkSync('cli.js', join(build, 'packages/cli/dist/fluo'));
  writeFileSync(
    join(build, 'packages/cli/src/new/published-internal-dependencies.ts'),
    'export const generated = true;\n',
  );
  for (const directory of [build, target]) {
    mkdirSync(join(directory, 'packages/cli/src/new'), { recursive: true });
    writeFileSync(join(directory, 'packages/cli/package.json'), '{"scripts":{"build":"fixture"}}');
  }
  writeFileSync(
    join(target, 'packages/cli/src/new/published-internal-dependencies.ts'),
    'export const generated = true;\n',
  );
  run(
    'tar',
    [
      '-cf',
      join(artifacts, 'build.tar'),
      'packages/cli/dist',
      'packages/cli/src/new/published-internal-dependencies.ts',
    ],
    build,
  );
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  const task = { runtime: 'primary', inputs: ['build.tar'] };
  const metadata = {
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    imageKey: plan.environment.imageKey,
    planDigest: plan.semanticDigest,
    buildDirectories: [],
    runtime: plan.environment.lock.node.primary.version,
    outputDigest: digest(JSON.stringify(buildOutputs(build))),
    installationDigest: installationDigest(build),
    files: { 'build.tar': digest(readFileSync(join(artifacts, 'build.tar'))) },
  };
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify(metadata));
  const pinned = digest(JSON.stringify(metadata));

  // When: A consumer restores the provenance-checked archive.
  restoreBuildInputs(plan, task, artifacts, target, pinned);
  // Then: The real filesystem semantics and generated metadata survive.
  assert.ok(lstatSync(join(target, 'packages/cli/dist/cli.js')).mode & 0o111);
  assert.equal(readlinkSync(join(target, 'packages/cli/dist/fluo')), 'cli.js');
  assert.match(
    readFileSync(join(target, 'packages/cli/src/new/published-internal-dependencies.ts'), 'utf8'),
    /generated = true/u,
  );
  const archive = join(artifacts, 'build.tar');
  writeFileSync(archive, 'tampered');
  assert.throws(() => restoreBuildInputs(plan, task, artifacts, target, pinned), /tampered/u);
  const changed = { ...metadata, files: { 'build.tar': digest(readFileSync(archive)) } };
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify(changed));
  assert.throws(() => restoreBuildInputs(plan, task, artifacts, target, pinned), /producer/u);
  assert.throws(() => restoreBuildInputs(plan, task, artifacts, target, digest(JSON.stringify(changed))), /tar/u);
});

test('aggregate CLI rejects missing, failed, cancelled and skipped required workflow results', (t) => {
  // Given: A plan with one required task but no signed result.
  const root = mkdtempSync(join(tmpdir(), 'fluo-aggregate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  const path = join(root, 'plan.json');
  writeFileSync(path, JSON.stringify(plan));
  mkdirSync(join(root, 'results'));
  mkdirSync(join(root, 'artifacts'));
  for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
    // When / Then: Workflow status alone never certifies missing task evidence.
    const process = spawnSync(
      processExec(),
      [
        script,
        '--plan',
        path,
        '--aggregate',
        '--output',
        join(root, 'results'),
        '--artifacts',
        join(root, 'artifacts'),
      ],
      {
        env: {
          ...globalThis.process.env,
          VERIFICATION_RESULTS: JSON.stringify({
            plan: { result: 'success' },
            build: { result },
            verification: { result: 'success' },
            compatibility: { result: 'success' },
            host: { result: 'success' },
          }),
        },
        encoding: 'utf8',
      },
    );
    assert.notEqual(process.status, 0, result);
    assert.match(process.stderr, result === 'success' ? /missing task/u : /job failed/u);
  }
  assert.throws(() => aggregateResults(plan, join(root, 'results'), join(root, 'artifacts')), /missing task/u);
  assert.throws(
    () =>
      aggregateResults(plan, join(root, 'results'), join(root, 'artifacts'), {
        plan: { result: 'success' },
        build: { result: 'success' },
      }),
    /job failed/u,
  );
});

test('restoreBuildInputs: full archive from another plan -> no extracted files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-foreign-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'target');
  mkdirSync(target);
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  writeFileSync(join(root, 'payload'), 'foreign output');
  run('tar', ['-cf', 'build.tar', 'payload'], root);
  writeFileSync(
    join(root, 'build.json'),
    JSON.stringify({
      headSha: plan.source.headSha,
      treeSha: plan.source.treeSha,
      imageKey: plan.environment.imageKey,
      planDigest: 'b'.repeat(64),
      buildDirectories: [],
      runtime: plan.environment.lock.node.primary.version,
      files: { 'build.tar': digest(readFileSync(join(root, 'build.tar'))) },
    }),
  );

  assert.throws(() => restoreBuildInputs(plan, { inputs: ['build.tar'] }, root, target), /inventory mismatch/u);
  assert.throws(() => readFileSync(join(target, 'payload')), { code: 'ENOENT' });
});

test('installation: redirect with original manifest symlink -> differs from the frozen package link', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-link-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = join(root, 'packages/redis');
  const installed = join(root, 'packages/terminus/node_modules/@fluojs/redis');
  mkdirSync(original, { recursive: true });
  mkdirSync(dirname(installed), { recursive: true });
  const manifest = '{"name":"@fluojs/redis"}';
  writeFileSync(join(original, 'package.json'), manifest);
  symlinkSync(original, installed);
  const expected = installationDigest(root);

  unlinkSync(installed);
  mkdirSync(join(installed, 'dist'), { recursive: true });
  symlinkSync(join(original, 'package.json'), join(installed, 'package.json'));
  writeFileSync(join(installed, 'dist/index.js'), 'throw Error("redirect")');

  assert.equal(readFileSync(join(installed, 'package.json'), 'utf8'), manifest);
  assert.notEqual(installationDigest(root), expected);
  symlinkSync(tmpdir(), join(installed, 'outside'));
  assert.throws(() => installationDigest(root), /escapes checkout/u);
});

test('restoreBuildInputs: unrelated command-like archive entry -> rejects data without executing or extracting it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-archive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'target');
  mkdirSync(target);
  const entry = '$(touch DO_NOT_RUN)';
  writeFileSync(join(root, entry), 'not a package');
  run('tar', ['-cf', 'build.tar', entry], root);
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  const metadata = JSON.stringify({
    ...plan.source,
    imageKey: plan.environment.imageKey,
    planDigest: plan.semanticDigest,
    buildDirectories: [],
    runtime: plan.environment.lock.node.primary.version,
    files: { 'build.tar': digest(readFileSync(join(root, 'build.tar'))) },
  });
  writeFileSync(join(root, 'build.json'), metadata);

  assert.throws(
    () => restoreBuildInputs(plan, { runtime: 'primary', inputs: ['build.tar'] }, root, target, digest(metadata)),
    /archive entry/u,
  );
  for (const path of [join(target, entry), join(target, 'DO_NOT_RUN'), join(root, 'DO_NOT_RUN')]) {
    assert.throws(() => lstatSync(path), { code: 'ENOENT' });
  }
});

test('restoreBuildInputs: scoped archive -> authentic selected plan and output paths', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-scoped-archive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const target = join(root, 'target');
  const artifacts = join(root, 'artifacts');
  mkdirSync(join(source, 'packages/email/dist'), { recursive: true });
  mkdirSync(target);
  mkdirSync(artifacts);
  writeFileSync(join(source, 'packages/email/dist/index.d.ts'), 'export declare const value: number;\n');
  const changedFiles = ['packages/email/src/index.ts'];
  const plan = buildVerificationPlan({
    changedFiles,
    identity: {
      ...fixtureIdentity,
      changedFilesDigest: digest(changedFiles.join('\n')),
    },
  });
  for (const path of plan.selection.buildDirectories) {
    mkdirSync(join(source, path, 'dist'), { recursive: true });
    mkdirSync(join(target, path), { recursive: true });
    for (const directory of [source, target]) {
      writeFileSync(join(directory, path, 'package.json'), '{"scripts":{"build":"fixture"}}');
    }
    writeFileSync(join(source, path, 'dist/index.js'), 'export const value = 1;\n');
  }
  run(
    'tar',
    ['-cf', join(artifacts, 'build.tar'), ...plan.selection.buildDirectories.map((path) => `${path}/dist`)],
    source,
  );
  const metadata = {
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    imageKey: plan.environment.imageKey,
    planDigest: plan.semanticDigest,
    buildDirectories: plan.selection.buildDirectories,
    runtime: plan.environment.lock.node.primary.version,
    outputDigest: digest(JSON.stringify(buildOutputs(source))),
    installationDigest: installationDigest(source),
    files: { 'build.tar': digest(readFileSync(join(artifacts, 'build.tar'))) },
  };
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify(metadata));

  const restore = (runtime = 'primary') =>
    restoreBuildInputs(
      plan,
      { runtime, inputs: ['build.tar'] },
      artifacts,
      target,
      digest(readFileSync(join(artifacts, 'build.json'))),
    );
  assert.throws(() => restore('compat24'), /runtime mismatch/u);
  assert.throws(() => restore('compat26'), /runtime mismatch/u);
  restore();

  assert.equal(
    readFileSync(join(target, 'packages/email/dist/index.d.ts'), 'utf8'),
    'export declare const value: number;\n',
  );
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify({ ...metadata, buildDirectories: [] }));
  assert.throws(() => restore(), /inventory mismatch/u);
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify({ ...metadata, planDigest: 'f'.repeat(64) }));
  assert.throws(() => restore(), /inventory mismatch/u);
});

const processExec = () => globalThis.process.execPath;

function syntheticEnvironment(lock) {
  return {
    os: 'linux',
    arch: 'arm64',
    node: Object.fromEntries(Object.entries(lock.node).map(([name, value]) => [name, value.version])),
    bun: Object.fromEntries(Object.entries(lock.bun).map(([name, value]) => [name, value.version])),
    pnpm: lock.pnpm.version,
    browser: { channel: lock.browser.channel, version: lock.browser.version, launched: true },
    docker: { reachable: true, version: '28.3.3', cliVersion: lock.docker.version },
    redis: { ping: 'PONG', image: lock.redis.image },
    watch: { linuxVolume: true, event: 'rename' },
  };
}

test('aggregate requires every full PR shard result and rejects cancelled jobs despite complete artifacts', (t) => {
  // Given: complete successful synthetic evidence for the entire expanded 25-task plan.
  const root = mkdtempSync(join(tmpdir(), 'fluo-full-aggregate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  assert.equal(plan.tasks.length, 25);
  plan.attempt = 'current';
  const build = fixtureBuild(plan, 'synthetic archive');
  const output = join(root, 'results');
  const artifacts = join(root, 'artifacts');
  mkdirSync(output, { recursive: true });
  mkdirSync(artifacts, { recursive: true });
  const identityBoundary = { headSha: plan.source.headSha, treeSha: plan.source.treeSha, statusDigest: digest('') };
  for (const task of plan.tasks) {
    const environment = syntheticEnvironment(plan.environment.lock);
    environment.selected =
      task.runtime === 'runtimeFloor'
        ? { node: `v${environment.node.floor}` }
        : { node: `v${environment.node[task.runtime]}`, pnpm: environment.pnpm, npm: '11.19.0' };
    const execution = executionFixture(plan, task.id, task.inputs.length ? digest(build.bytes) : undefined, output);
    const logs = [];
    const commands = [];
    for (const [index, command] of task.commands.entries()) {
      const path = `${task.id}-${index}.log`;
      const text = fixtureLog(plan, task.id, {
        index,
        output,
        text: command.argv.includes('--test-reporter=tap') ? fixtureTap : 'synthetic success',
      });
      writeFileSync(join(output, path), text);
      logs.push({ commandIndex: index, path, digest: digest(text) });
      commands.push({
        command,
        ...fixtureInterval(task, index),
        exitCode: 0,
        signal: null,
        spawnError: null,
        identityBefore: identityBoundary,
        identityAfter: identityBoundary,
      });
    }
    const files = [];
    for (const path of task.outputs) {
      mkdirSync(dirname(join(artifacts, path)), { recursive: true });
      writeFileSync(join(artifacts, path), path === 'build.json' ? build.bytes : 'synthetic archive');
      const bytes = readFileSync(join(artifacts, path));
      files.push({ path, digest: digest(bytes), size: bytes.length });
    }
    writeFileSync(
      join(output, `${task.id}.json`),
      `${JSON.stringify(
        bindFixtureLogs(
          {
            version: 2,
            status: 'passed',
            taskId: task.id,
            imageKey: plan.environment.imageKey,
            imageId: `sha256:${'1'.repeat(64)}`,
            headSha: plan.source.headSha,
            treeSha: plan.source.treeSha,
            planDigest: plan.semanticDigest,
            environment,
            commands,
            logs,
            artifacts: files,
            ...(task.id === 'build' ? { buildMetadata: build.buildMetadata } : {}),
            ...execution,
          },
          output,
        ),
      )}\n`,
    );
  }
  const hostLog = fixtureLog(plan, 'host', { index: 0, text: 'host fixture' });
  writeFileSync(join(output, 'host-check-0.log'), hostLog);
  writeFileSync(
    join(output, 'host-checks.json'),
    `${JSON.stringify(
      bindFixtureLogs(
        {
          ...executionFixture(plan, 'host', undefined, output),
          status: 'passed',
          planDigest: plan.semanticDigest,
          headSha: plan.source.headSha,
          treeSha: plan.source.treeSha,
          commands: plan.hostChecks.map((command, index) => ({
            command,
            ...fixtureInterval(plan, index),
            exitCode: 0,
            signal: null,
            spawnError: null,
          })),
          logs: [{ path: 'host-check-0.log', digest: digest(hostLog) }],
        },
        output,
      ),
    )}\n`,
  );
  const jobs = {
    plan: { result: 'success' },
    host: { result: 'success' },
    build: { result: 'success' },
    compatibility: { result: 'success' },
    verification: { result: 'success' },
  };

  // When: every selected result exists.
  const results = aggregateResults(plan, output, artifacts, jobs);
  // Then: the aggregate admits exactly the expanded inventory.
  assert.equal(results.length, 25);
  assert.ok(results.some(({ taskId }) => taskId === 'react-product'));
  assert.ok(results.some(({ taskId }) => taskId === 'compatibility-floor-smoke'));
  const shard = join(output, 'packages-2.json');
  const originalShard = readFileSync(shard);
  for (const mutation of [{ observations: [] }, { attempt: 'previous-run' }, { imageId: `sha256:${'2'.repeat(64)}` }]) {
    writeFileSync(shard, JSON.stringify({ ...JSON.parse(originalShard), ...mutation }));
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /execution|attempt|image/u);
  }
  writeFileSync(shard, originalShard);
  const tap = join(output, 'tooling-2.json');
  const complete = readFileSync(tap);
  for (const mutate of [
    (report) => {
      report.root = '/foreign';
    },
    (report) => {
      report.cases[0].id = 'substituted';
      report.declared[0] = JSON.stringify([report.cases[0].file, 'substituted']);
    },
  ]) {
    const changed = JSON.parse(complete);
    mutate(changed.observations[0]);
    writeFileSync(tap, JSON.stringify(changed));
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /execution/u);
  }
  writeFileSync(tap, complete);
  // Keep each referenced digest current so failures must come from cross-source comparison.
  const validateChanged = (result) =>
    validateTaskResult(
      plan,
      plan.tasks.find((task) => task.id === result.taskId),
      result,
      output,
      artifacts,
    );
  const replaceFile = (result, path, bytes, expected) => {
    const file = join(output, path);
    const original = readFileSync(file);
    const reference = [...result.reports, ...result.logs].find((item) => item.path === path);
    const previous = reference.digest;
    try {
      writeFileSync(file, bytes);
      reference.digest = digest(bytes);
      bindFixtureLogs(result);
      expected();
    } finally {
      writeFileSync(file, original);
      reference.digest = previous;
      bindFixtureLogs(result);
    }
  };
  const replaceObservation = (result, report, expected) => {
    const path = `${result.taskId}-${report.index}-events.json`;
    replaceFile(
      result,
      path,
      JSON.stringify(result.observations.filter((item) => item.index === report.index)),
      expected,
    );
  };
  const filtered = JSON.parse(originalShard);
  const [suite] = filtered.observations;
  suite.argv.push('--testNamePattern=^fixture$');
  replaceObservation(filtered, suite, () => assert.throws(() => validateChanged(filtered), /Vitest invocation/u));

  const direct = JSON.parse(complete);
  const node = direct.observations.find((item) => item.runner === 'node');
  const log = direct.logs[node.index];
  replaceFile(
    direct,
    log.path,
    readFileSync(join(output, log.path), 'utf8').replace('ok 1 - fixture', 'ok 1 - other'),
    () => assert.throws(() => validateChanged(direct), /TAP execution report mismatch/u),
  );
  node.cases[0].id = JSON.stringify([2, 7, node.cases[0].name]);
  node.declared[0] = JSON.stringify([node.cases[0].file, node.cases[0].id]);
  replaceObservation(direct, node, () => assert.throws(() => validateChanged(direct), /Node inventory/u));

  for (const [id, message] of [
    ['packages-2', /Vitest inventory/u],
    ['native-bun', /Bun inventory/u],
    ['react-product', /browser execution inventory/u],
  ]) {
    const changed = structuredClone(results.find((result) => result.taskId === id));
    const observed = changed.observations.find((item) => id !== 'react-product' || item.scope === 'product');
    const first = observed.cases[0];
    if (id === 'react-product') first.name = 'unrelated';
    else first.id = 'unrelated';
    observed.declared[0] = JSON.stringify([first.file, first.id]);

    replaceObservation(changed, observed, () => assert.throws(() => validateChanged(changed), message));
  }

  const buildResult = structuredClone(results.find((item) => item.taskId === 'build'));
  const archive = buildResult.artifacts.find((item) => item.path === 'build.tar');
  const archivePath = join(artifacts, archive.path);
  const archiveBytes = readFileSync(archivePath);
  const altered = Buffer.from(archiveBytes);
  altered[0] ^= 1;
  writeFileSync(archivePath, altered);
  archive.digest = digest(altered);
  assert.throws(() => validateChanged(buildResult), /build metadata/u);
  writeFileSync(archivePath, archiveBytes);

  const product = structuredClone(results.find((item) => item.taskId === 'react-product'));
  const domain = 'react-product/tooling';
  const receiptPath = `${domain}/tooling-receipt.json`;
  for (const [name, change, expected] of [
    [
      'ordinary-build-identity.json',
      (identity) => {
        identity.head = '0'.repeat(40);
      },
      /build source/u,
    ],
    [
      'ordinary-browser-report.json',
      (report) => {
        report.errors = [{ message: 'interrupted' }];
      },
      /Invalid browser report/u,
    ],
  ]) {
    const receipt = JSON.parse(readFileSync(join(output, receiptPath)));
    const path = `${domain}/${name}`;
    const report = JSON.parse(readFileSync(join(output, path)));
    change(report);
    const bytes = JSON.stringify(report);
    for (const reference of [
      ...receipt.artifacts,
      ...[...receipt.commands, ...receipt.checks].flatMap((item) => item.artifacts ?? [item.browserReport]),
    ]) {
      if (reference?.path === name) reference.sha256 = digest(bytes);
    }
    replaceFile(product, path, bytes, () =>
      replaceFile(product, receiptPath, JSON.stringify(receipt), () =>
        assert.throws(() => validateChanged(product), expected),
      ),
    );
  }
  const sidecar = join(output, 'compatibility-floor-1-vitest.json');
  const reportBytes = readFileSync(sidecar);
  const prior = JSON.parse(reportBytes);
  prior.startTime -= 60_000;
  const compatibility = structuredClone(results.find((item) => item.taskId === 'compatibility-floor-1'));
  const vitest = compatibility.observations.find((item) => item.runner === 'vitest');
  vitest.nativeDigest = digest(JSON.stringify(prior));
  replaceObservation(compatibility, vitest, () =>
    replaceFile(compatibility, 'compatibility-floor-1-vitest.json', JSON.stringify(prior), () =>
      assert.throws(() => validateChanged(compatibility), /Vitest execution report mismatch/u),
    ),
  );
  const setupFailed = JSON.parse(reportBytes);
  setupFailed.testResults[0].status = 'failed';
  setupFailed.testResults[0].message = '';
  writeFileSync(sidecar, JSON.stringify(setupFailed));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /Vitest execution report mismatch/u);
  writeFileSync(sidecar, reportBytes);
  for (const [id, file, mutations] of [
    [
      'compatibility-floor-1',
      'compatibility-floor-1-vitest.json',
      [
        (report) => {
          report.numFailedTests = 1;
        },
        (report) => {
          report.testResults[0].assertionResults[0].status = 'failed';
        },
        (report) => {
          report.testResults[0].assertionResults[0].title = 'replacement';
        },
      ],
    ],
    [
      'react-product',
      'react-product/tooling/tooling-receipt.json',
      [
        (receipt) => {
          receipt.cancellation = 'SIGTERM';
        },
        (receipt) => {
          for (const item of [...receipt.commands, ...receipt.checks]) {
            if (item.id === 'ordinary-build') item.artifacts = [item.log];
          }
        },
        (receipt) => {
          receipt.restoration.status = 'failed';
        },
        (receipt) => {
          receipt.commands.find((item) => item.id === 'ordinary-build').status = 'failed';
        },
        (receipt) => {
          receipt.commands.shift();
        },
        (receipt) => {
          receipt.checks.pop();
        },
      ],
    ],
    [
      'starters',
      'react-product/starters/starters-receipt.json',
      [
        (receipt) => {
          receipt.checks = receipt.checks.filter((item) => item.id !== 'packed-production');
        },
      ],
    ],
  ]) {
    const path = join(output, file);
    const bytes = readFileSync(path);
    const result = results.find((item) => item.taskId === id);
    const task = plan.tasks.find((item) => item.id === id);
    for (const mutate of mutations) {
      const report = JSON.parse(bytes);
      mutate(report);
      const changed = structuredClone(result);
      writeFileSync(path, JSON.stringify(report));
      changed.reports.find((item) => item.path === file).digest = digest(readFileSync(path));
      assert.throws(() => validateTaskResult(plan, task, changed, output, artifacts), /execution report mismatch/u);
    }
    writeFileSync(path, bytes);
  }
  for (const mutate of [
    (report) => {
      report.count = 0;
      report.cases = [];
      report.declared = [];
      report.modules = [];
    },
    (report) => {
      report.cases[0].id = 'not collected';
    },
    (report) => {
      report.cases[0].status = 'skipped';
    },
    (report) => {
      report.modules[0].status = 'failed';
    },
    (report) => {
      report.modules[0].failedSuites = ['setup'];
    },
    (report) => {
      report.shard = '1/4';
    },
    (report) => {
      report.attempt = 'previous';
    },
    (report) => {
      report.modules.pop();
      report.cases.pop();
      report.declared.pop();
      report.count--;
    },
  ]) {
    const changed = JSON.parse(originalShard);
    const report = changed.observations[0];
    mutate(report);
    replaceObservation(changed, report, () => {
      replaceFile(changed, changed.logs[report.index].path, fixtureMarker(report), () => {
        writeFileSync(shard, JSON.stringify(changed));
        assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /execution/u);
      });
    });
  }
  writeFileSync(shard, originalShard);
  for (const [id, runtime] of [
    ['build', 'compat24'],
    ['compatibility-floor-1', 'primary'],
    ['compatibility-next-smoke', 'compat24'],
    ['runtime-floor', 'primary'],
  ]) {
    const task = plan.tasks.find((item) => item.id === id);
    const original = results.find((item) => item.taskId === id);
    const { selected, node } = original.environment;
    const altered = [undefined, null, {}, { ...selected, node: `v${node[runtime]}` }];
    if (id !== 'runtime-floor') {
      altered.push({ ...selected, pnpm: undefined }, { ...selected, pnpm: '12.31.1' });
    }
    for (const observed of altered) {
      const changed = { ...original, environment: { ...original.environment, selected: observed } };
      assert.throws(() => validateTaskResult(plan, task, changed, output, artifacts), /selected/u, id);
    }
  }
  const producerPath = join(output, 'build.json');
  const producer = JSON.parse(readFileSync(producerPath, 'utf8'));
  delete producer.environment.selected.npm;
  writeFileSync(producerPath, JSON.stringify(producer));
  assert.equal(aggregateResults(plan, output, artifacts, jobs).length, 25);
  delete producer.environment.selected;
  writeFileSync(producerPath, JSON.stringify(producer));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /selected/u);
  writeFileSync(producerPath, JSON.stringify(results.find(({ taskId }) => taskId === 'build')));
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => aggregateResults(plan, output, artifacts, { ...jobs, host: { result } }), /job failed/u);
  }
  const withoutHost = { ...jobs };
  delete withoutHost.host;
  assert.throws(() => aggregateResults(plan, output, artifacts, withoutHost), /job failed/u);
  const hostPath = join(output, 'host-checks.json');
  const hostBytes = readFileSync(hostPath);
  rmSync(hostPath);
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /ENOENT.*host-checks\.json/u);
  writeFileSync(hostPath, JSON.stringify({ ...JSON.parse(hostBytes), planDigest: '0'.repeat(64) }));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /host integration evidence/u);
  for (const mutate of [
    (host) => {
      host.observations = [];
    },
    (host) => {
      host.observations[0].attempt = 'stale';
    },
    (host) => {
      const [report] = host.observations;
      const [item] = report.cases;
      item.file = `../other/${item.file}`;
      report.declared = [JSON.stringify([item.file, item.id])];
    },
  ]) {
    const host = JSON.parse(hostBytes);
    mutate(host);
    writeFileSync(hostPath, JSON.stringify(host));
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /execution mismatch: .*host/u);
  }
  writeFileSync(hostPath, hostBytes);

  // When: one machine-consumed field is mutated on the otherwise intact fixture.
  // Then: workflow job state alone never certifies complete artifacts.
  assert.throws(
    () => aggregateResults(plan, output, artifacts, { ...jobs, compatibility: { result: 'cancelled' } }),
    /job failed|cancelled/u,
  );
  assert.throws(
    () => aggregateResults(plan, output, artifacts, { ...jobs, build: { result: 'skipped' } }),
    /job failed|skipped/u,
  );
  for (const argv of [
    '--filter @fluojs/platform-nextjs test:e2e',
    '--test packages/email/tests/queue-binary-attachments.node.test.mjs',
    '--test packages/discord/src/webhook-cancellation.test.ts',
    '--test tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.test.mjs',
    '--test tooling/native-runtime/cloudflare-workers-response-cookie-conformance.test.mjs',
  ]) {
    const task = plan.tasks.find(({ commands }) => commands.some((command) => command.argv.join(' ') === argv));
    assert.ok(task, argv);
    const path = join(output, `${task.id}.json`);
    const original = readFileSync(path, 'utf8');
    const index = task.commands.findIndex((command) => command.argv.join(' ') === argv);
    for (const mutate of [
      (result) => {
        result.commands.splice(index, 1);
      },
      (result) => {
        result.commands[index].exitCode = 1;
      },
      (result) => {
        result.commands[index].signal = 'SIGTERM';
      },
      (result) => {
        result.commands[index].spawnError = 'spawn failed';
      },
      (result) => {
        result.commands[index].identityAfter.treeSha = '9'.repeat(40);
      },
      (result) => {
        result.commands[index].command.argv = ['test:babel'];
      },
    ]) {
      const changed = JSON.parse(original);
      mutate(changed);
      writeFileSync(path, JSON.stringify(changed));
      assert.throws(
        () => aggregateResults(plan, output, artifacts, jobs),
        /invalid task result|task command failed/u,
        argv,
      );
      writeFileSync(path, original);
    }
    const result = JSON.parse(original);
    const logPath = join(output, result.logs[index].path);
    const originalLog = readFileSync(logPath);
    writeFileSync(logPath, 'tampered');
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /task log changed/u, argv);
    writeFileSync(logPath, originalLog);
  }
  const staticResultPath = join(output, 'static.json');
  const originalStaticResult = readFileSync(staticResultPath, 'utf8');
  const failedPreparation = JSON.parse(originalStaticResult);
  const preparation = failedPreparation.commands.find(({ command }) =>
    command.argv.includes('tooling/ci/prepare-react-typegen.mjs'),
  );
  assert.ok(preparation);
  preparation.exitCode = 3;
  writeFileSync(staticResultPath, JSON.stringify(failedPreparation));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /failed|mismatch/u);
  writeFileSync(staticResultPath, originalStaticResult);
  rmSync(join(output, 'compatibility-floor-2.json'));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /missing task/u);
});

test('host integration: alias of the planned checkout -> exact relative file, no foreign checkout or escaping test', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fluo-host-alias-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'repo');
  const alias = join(directory, 'alias');
  const other = join(directory, 'other');
  mkdirSync(join(root, 'tooling/ci'), { recursive: true });
  symlinkSync(root, alias, 'junction');
  for (const file of ['environment.lock.json', 'local-verification-manifest.json']) {
    copyFileSync(new URL(file, import.meta.url), join(root, 'tooling/ci', file));
  }
  const { packageManager } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ packageManager }));
  const file = 'tooling/ci/verification-runner.docker-test.mjs';
  writeFileSync(join(root, file), 'import test from "node:test";test("fixture",()=>{});');
  run('git', ['init', '-q'], root);
  const freeze = () => {
    run('git', ['add', '.'], root);
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'host'], root);
    return buildVerificationPlan({ root: alias, changedFiles: [], identity: collectIdentity(alias, 'HEAD') });
  };
  const plan = freeze();
  run('git', ['clone', '-q', '--no-local', root, other], directory);

  const result = runHostChecks(plan, join(directory, 'results'), alias);

  assert.deepEqual(
    result.observations.flatMap((report) => report.cases.map((item) => item.file)),
    [file],
  );
  assert.throws(() => runHostChecks(plan, join(directory, 'foreign'), other), /host checkout/u);
  unlinkSync(join(root, file));
  symlinkSync(join(other, file), join(root, file));
  const escaped = freeze();
  assert.throws(() => runHostChecks(escaped, join(directory, 'escaped'), alias), /host test path/u);
});

test('host integration evidence rejects missing commands and tampered logs', (t) => {
  // Given
  const output = mkdtempSync(join(tmpdir(), 'fluo-host-evidence-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  plan.attempt = 'host-fixture';
  const log = fixtureLog(plan, 'host', { index: 0, text: 'real fixture output' });
  writeFileSync(join(output, 'host-check-0.log'), log);
  const result = {
    ...executionFixture(plan, 'host', undefined, output),
    status: 'passed',
    planDigest: plan.semanticDigest,
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    commands: plan.hostChecks.map((command, index) => ({
      command,
      ...fixtureInterval(plan, index),
      exitCode: 0,
      signal: null,
      spawnError: null,
    })),
    logs: [{ path: 'host-check-0.log', digest: digest(log) }],
  };

  // When / Then
  bindFixtureLogs(result, output);
  assert.equal(validateHostChecks(plan, result, output), result);
  assert.throws(() => validateHostChecks(plan, { ...result, commands: [] }, output), /missing|failed/u);
  writeFileSync(join(output, 'host-check-0.log'), 'tampered');
  assert.throws(() => validateHostChecks(plan, result, output), /log changed/u);
});
