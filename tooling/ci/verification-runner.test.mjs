import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { buildVerificationPlan, digest, semanticPlanDigest } from './local-verification.mjs';
import { buildOutputs } from './prepared-build.mjs';
import { aggregateResults, installationDigest, restoreBuildInputs, validateHostChecks, validatePlan, validateTaskResult } from './verification-runner.mjs';

const script = new URL('./verification-runner.mjs', import.meta.url).pathname;
const run = (name, args, cwd) => {
  const result = spawnSync(name, args, { cwd, encoding: 'utf8', timeout: 180_000,
    env: { ...process.env, COPYFILE_DISABLE: '1' } });
  assert.equal(result.status, 0, `${name} ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};
const fixtureIdentity = {
  baseRef: 'a'.repeat(40), baseSha: 'a'.repeat(40), changedFilesDigest: digest(''), clean: true,
  diffDigest: 'c'.repeat(64), headSha: 'a'.repeat(40), mergeBase: 'a'.repeat(40),
  root: '/fixture', treeSha: 'd'.repeat(40), worktreeStatusDigest: 'e'.repeat(64),
};

test('rejects missing task, cycles and unprovided capabilities in the frozen DAG', () => {
  // Given: A real catalog is resolved into the same plan consumed by CLI and workflow.
  const changedFiles = ['tooling/ci/verification-runner.mjs'];
  const plan = buildVerificationPlan({ changedFiles,
    identity: { ...fixtureIdentity, changedFilesDigest: digest(changedFiles.join('\n')) } });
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
  writeFileSync(join(build, 'packages/cli/src/new/published-internal-dependencies.ts'), 'export const generated = true;\n');
  for (const directory of [build, target]) {
    mkdirSync(join(directory, 'packages/cli/src/new'), { recursive: true });
    writeFileSync(join(directory, 'packages/cli/package.json'), '{"scripts":{"build":"fixture"}}');
  }
  writeFileSync(join(target, 'packages/cli/src/new/published-internal-dependencies.ts'), 'export const generated = true;\n');
  run('tar', ['-cf', join(artifacts, 'build.tar'), 'packages/cli/dist',
    'packages/cli/src/new/published-internal-dependencies.ts'], build);
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  const task = { runtime: 'primary', inputs: ['build.tar'] };
  const metadata = {
    headSha: plan.source.headSha, treeSha: plan.source.treeSha, imageKey: plan.environment.imageKey,
    planDigest: plan.semanticDigest, buildDirectories: [], runtime: plan.environment.lock.node.primary.version,
    outputDigest: digest(JSON.stringify(buildOutputs(build))), installationDigest: installationDigest(build),
    files: { 'build.tar': digest(readFileSync(join(artifacts, 'build.tar'))) },
  };
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify(metadata));
  const pinned = digest(JSON.stringify(metadata));

  // When: A consumer restores the provenance-checked archive.
  restoreBuildInputs(plan, task, artifacts, target, pinned);
  // Then: The real filesystem semantics and generated metadata survive.
  assert.ok(lstatSync(join(target, 'packages/cli/dist/cli.js')).mode & 0o111);
  assert.equal(readlinkSync(join(target, 'packages/cli/dist/fluo')), 'cli.js');
  assert.match(readFileSync(join(target, 'packages/cli/src/new/published-internal-dependencies.ts'), 'utf8'), /generated = true/u);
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
    const process = spawnSync(processExec(), [script, '--plan', path, '--aggregate',
      '--output', join(root, 'results'), '--artifacts', join(root, 'artifacts')], {
      env: { ...globalThis.process.env, VERIFICATION_RESULTS: JSON.stringify({
        plan: { result: 'success' }, build: { result }, verification: { result: 'success' },
        compatibility: { result: 'success' }, host: { result: 'success' },
      }) },
      encoding: 'utf8',
    });
    assert.notEqual(process.status, 0, result);
    assert.match(process.stderr, result === 'success' ? /missing task/u : /job failed/u);
  }
  assert.throws(() => aggregateResults(plan, join(root, 'results'), join(root, 'artifacts')), /missing task/u);
  assert.throws(() => aggregateResults(plan, join(root, 'results'), join(root, 'artifacts'), {
    plan: { result: 'success' }, build: { result: 'success' },
  }), /job failed/u);
});

test('restoreBuildInputs: full archive from another plan -> no extracted files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fluo-foreign-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'target');
  mkdirSync(target);
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  writeFileSync(join(root, 'payload'), 'foreign output');
  run('tar', ['-cf', 'build.tar', 'payload'], root);
  writeFileSync(join(root, 'build.json'), JSON.stringify({
    headSha: plan.source.headSha, treeSha: plan.source.treeSha, imageKey: plan.environment.imageKey,
    planDigest: 'b'.repeat(64), buildDirectories: [], runtime: plan.environment.lock.node.primary.version,
    files: { 'build.tar': digest(readFileSync(join(root, 'build.tar'))) },
  }));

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
    ...plan.source, imageKey: plan.environment.imageKey, planDigest: plan.semanticDigest,
    buildDirectories: [], runtime: plan.environment.lock.node.primary.version,
    files: { 'build.tar': digest(readFileSync(join(root, 'build.tar'))) },
  });
  writeFileSync(join(root, 'build.json'), metadata);

  assert.throws(() => restoreBuildInputs(plan, { runtime: 'primary', inputs: ['build.tar'] }, root, target,
    digest(metadata)), /archive entry/u);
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
  const plan = buildVerificationPlan({ changedFiles, identity: {
    ...fixtureIdentity, changedFilesDigest: digest(changedFiles.join('\n')),
  } });
  for (const path of plan.selection.buildDirectories) {
    mkdirSync(join(source, path, 'dist'), { recursive: true });
    mkdirSync(join(target, path), { recursive: true });
    for (const directory of [source, target]) {
      writeFileSync(join(directory, path, 'package.json'), '{"scripts":{"build":"fixture"}}');
    }
    writeFileSync(join(source, path, 'dist/index.js'), 'export const value = 1;\n');
  }
  run('tar', ['-cf', join(artifacts, 'build.tar'), ...plan.selection.buildDirectories.map((path) => `${path}/dist`)], source);
  const metadata = {
    headSha: plan.source.headSha, treeSha: plan.source.treeSha, imageKey: plan.environment.imageKey,
    planDigest: plan.semanticDigest, buildDirectories: plan.selection.buildDirectories,
    runtime: plan.environment.lock.node.primary.version, outputDigest: digest(JSON.stringify(buildOutputs(source))),
    installationDigest: installationDigest(source),
    files: { 'build.tar': digest(readFileSync(join(artifacts, 'build.tar'))) },
  };
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify(metadata));

  const restore = (runtime = 'primary') => restoreBuildInputs(plan, { runtime, inputs: ['build.tar'] }, artifacts, target,
    digest(readFileSync(join(artifacts, 'build.json'))));
  assert.throws(() => restore('compat24'), /runtime mismatch/u);
  assert.throws(() => restore('compat26'), /runtime mismatch/u);
  restore();

  assert.equal(readFileSync(join(target, 'packages/email/dist/index.d.ts'), 'utf8'), 'export declare const value: number;\n');
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify({ ...metadata, buildDirectories: [] }));
  assert.throws(() => restore(), /inventory mismatch/u);
  writeFileSync(join(artifacts, 'build.json'), JSON.stringify({ ...metadata, planDigest: 'f'.repeat(64) }));
  assert.throws(() => restore(), /inventory mismatch/u);
});

const processExec = () => globalThis.process.execPath;

function syntheticEnvironment(lock) {
  return {
    os: 'linux', arch: 'arm64',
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
  const output = join(root, 'results');
  const artifacts = join(root, 'artifacts');
  mkdirSync(output, { recursive: true });
  mkdirSync(artifacts, { recursive: true });
  const identityBoundary = { headSha: plan.source.headSha, treeSha: plan.source.treeSha, statusDigest: digest('') };
  for (const task of plan.tasks) {
    const environment = syntheticEnvironment(plan.environment.lock);
    environment.selected = task.runtime === 'runtimeFloor' ? { node: `v${environment.node.floor}` }
      : { node: `v${environment.node[task.runtime]}`, pnpm: environment.pnpm, npm: '11.19.0' };
    const logs = [];
    const commands = [];
    for (const [index, command] of task.commands.entries()) {
      const path = `${task.id}-${index}.log`;
      writeFileSync(join(output, path), 'synthetic success');
      logs.push({ commandIndex: index, path, digest: digest('synthetic success') });
      commands.push({ command, exitCode: 0, signal: null, spawnError: null,
        identityBefore: identityBoundary, identityAfter: identityBoundary });
    }
    const files = [];
    for (const path of task.outputs) {
      mkdirSync(dirname(join(artifacts, path)), { recursive: true });
      writeFileSync(join(artifacts, path), 'synthetic archive');
      const bytes = readFileSync(join(artifacts, path));
      files.push({ path, digest: digest(bytes), size: bytes.length });
    }
    writeFileSync(join(output, `${task.id}.json`), `${JSON.stringify({
      version: 2, status: 'passed', taskId: task.id, imageKey: plan.environment.imageKey,
      imageId: `sha256:${'1'.repeat(64)}`, headSha: plan.source.headSha, treeSha: plan.source.treeSha,
      planDigest: plan.semanticDigest, environment, commands, logs, artifacts: files,
    })}\n`);
  }
  writeFileSync(join(output, 'host-check-0.log'), 'host fixture');
  writeFileSync(join(output, 'host-checks.json'), `${JSON.stringify({
    status: 'passed', planDigest: plan.semanticDigest, headSha: plan.source.headSha, treeSha: plan.source.treeSha,
    commands: plan.hostChecks.map((command) => ({ command, exitCode: 0, signal: null, spawnError: null })),
    logs: [{ path: 'host-check-0.log', digest: digest('host fixture') }],
  })}\n`);
  const jobs = { plan: { result: 'success' }, host: { result: 'success' }, build: { result: 'success' },
    compatibility: { result: 'success' }, verification: { result: 'success' } };

  // When: every selected result exists.
  const results = aggregateResults(plan, output, artifacts, jobs);
  // Then: the aggregate admits exactly the expanded inventory.
  assert.equal(results.length, 25);
  assert.ok(results.some(({ taskId }) => taskId === 'react-product'));
  assert.ok(results.some(({ taskId }) => taskId === 'compatibility-floor-smoke'));
  for (const [id, runtime] of [
    ['build', 'compat24'], ['compatibility-floor-1', 'primary'],
    ['compatibility-next-smoke', 'compat24'], ['runtime-floor', 'primary'],
  ]) {
    const task = plan.tasks.find((item) => item.id === id);
    const original = results.find((item) => item.taskId === id);
    const { selected, node } = original.environment;
    const altered = [undefined, null, {}, { ...selected, node: `v${node[runtime]}` }];
    if (id !== 'runtime-floor') {
      altered.push({ ...selected, pnpm: undefined }, { ...selected, pnpm: '10.4.2' });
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
  writeFileSync(hostPath, hostBytes);

  // When: one machine-consumed field is mutated on the otherwise intact fixture.
  // Then: workflow job state alone never certifies complete artifacts.
  assert.throws(() => aggregateResults(plan, output, artifacts, { ...jobs, compatibility: { result: 'cancelled' } }),
    /job failed|cancelled/u);
  assert.throws(() => aggregateResults(plan, output, artifacts, { ...jobs, build: { result: 'skipped' } }),
    /job failed|skipped/u);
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
      (result) => { result.commands.splice(index, 1); },
      (result) => { result.commands[index].exitCode = 1; },
      (result) => { result.commands[index].signal = 'SIGTERM'; },
      (result) => { result.commands[index].spawnError = 'spawn failed'; },
      (result) => { result.commands[index].identityAfter.treeSha = '9'.repeat(40); },
      (result) => { result.commands[index].command.argv = ['test:babel']; },
    ]) {
      const changed = JSON.parse(original);
      mutate(changed);
      writeFileSync(path, JSON.stringify(changed));
      assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /invalid task result|task command failed/u, argv);
      writeFileSync(path, original);
    }
    const result = JSON.parse(original);
    const logPath = join(output, result.logs[index].path);
    writeFileSync(logPath, 'tampered');
    assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /task log changed/u, argv);
    writeFileSync(logPath, 'synthetic success');
  }
  const staticResultPath = join(output, 'static.json');
  const originalStaticResult = readFileSync(staticResultPath, 'utf8');
  const failedPreparation = JSON.parse(originalStaticResult);
  const preparation = failedPreparation.commands.find(({ command }) =>
    command.argv.includes('tooling/ci/prepare-react-typegen.mjs'));
  assert.ok(preparation);
  preparation.exitCode = 3;
  writeFileSync(staticResultPath, JSON.stringify(failedPreparation));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /failed|mismatch/u);
  writeFileSync(staticResultPath, originalStaticResult);
  rmSync(join(output, 'compatibility-floor-2.json'));
  assert.throws(() => aggregateResults(plan, output, artifacts, jobs), /missing task/u);
});

test('host integration evidence rejects missing commands and tampered logs', (t) => {
  // Given
  const output = mkdtempSync(join(tmpdir(), 'fluo-host-evidence-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const plan = buildVerificationPlan({ changedFiles: [], identity: fixtureIdentity });
  writeFileSync(join(output, 'host-check-0.log'), 'real fixture output');
  const result = {
    status: 'passed', planDigest: plan.semanticDigest, headSha: plan.source.headSha, treeSha: plan.source.treeSha,
    commands: plan.hostChecks.map((command) => ({ command, exitCode: 0, signal: null, spawnError: null })),
    logs: [{ path: 'host-check-0.log', digest: digest('real fixture output') }],
  };

  // When / Then
  assert.equal(validateHostChecks(plan, result, output), result);
  assert.throws(() => validateHostChecks(plan, { ...result, commands: [] }, output), /missing|failed/u);
  writeFileSync(join(output, 'host-check-0.log'), 'tampered');
  assert.throws(() => validateHostChecks(plan, result, output), /log changed/u);
});
