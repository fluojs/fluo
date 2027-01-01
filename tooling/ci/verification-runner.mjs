#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildVerificationPlan,
  digest,
  readVerificationManifest,
  selectedToolsMatch,
  semanticPlanDigest,
  taskToolPolicy,
} from './local-verification.mjs';
import { buildOutputs, checkInstalledOutputs, preparedRoot, recordPreparedBuild } from './prepared-build.mjs';
import { checkBuildMetadata, compareExecutions, ownsCommandLog } from './verification-executions.mjs';
import { executionReports, observeCommand } from './verification-observer.mjs';
import { message, passedCommand, passedResult, subsequent, termination, withCleanup } from './verification-failure.mjs';
import { bunStamp, checkHostDriver, hostLaunchSource, recordCommandLog } from './verification-origin.mjs';
import { checkResultFiles } from './verification-files.mjs';
import { taskNetwork } from './verification-loopback.mjs';
import {
  acquiredZip,
  buildSource,
  checkArtifactDirectory,
  checkFloorBundle,
  checkTaskOutputs,
} from './verification-outputs.mjs';
import {
  prepareRunner,
  produceWorkflowResult,
  readProgress,
  retainFailure,
  workflowAttempt,
  workflowDirectories,
  workflowPlanArgs,
} from './verification-workflow.mjs';
import {
  imageKeyFor,
  loadWorkspaceEnvironmentLock,
  pnpmExecutable,
  prepareVerificationEnvironment,
  validateVerificationEnvironment,
} from './verification-environment.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sha = /^[a-f0-9]{40}$/u;
const sha256 = /^[a-f0-9]{64}$/u;
const attemptFor = (plan, output) => plan.attempt ?? digest(resolve(output));
const observerBinding = ({ taskId = 'host', attempt, planDigest, headSha, treeSha }, index) => ({
  taskId,
  index,
  attempt,
  headSha,
  treeSha,
  planDigest,
});
const nested = (root, path) => path === root || path.startsWith(`${root}${sep}`);
const execute = (executable, argv, options = {}) => {
  const result = spawnSync(executable, argv, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) {
    throw new Error(
      `${executable} ${argv.join(' ')}: ${result.error?.message ?? result.signal ?? (result.stderr || result.stdout || result.status)}`,
    );
  }
  return result.stdout.trim();
};
export function validatePlan(plan, catalogRoot = process.cwd()) {
  if (
    plan?.version !== 2 ||
    !['pr', 'extended'].includes(plan.profile) ||
    !sha.test(plan.source?.headSha) ||
    !sha.test(plan.source?.treeSha) ||
    !sha.test(plan.source?.baseSha) ||
    plan.source.headSha !== plan.identity?.headSha ||
    plan.source.treeSha !== plan.identity?.treeSha ||
    plan.source.baseSha !== plan.identity?.baseSha ||
    !plan.identity.clean ||
    !sha256.test(plan.manifestDigest) ||
    !sha256.test(plan.environment?.lockDigest) ||
    !sha256.test(plan.semanticDigest) ||
    semanticPlanDigest(plan) !== plan.semanticDigest ||
    digest(JSON.stringify(plan.environment.lock)) !== plan.environment.lockDigest ||
    imageKeyFor(plan.environment.lock, readFileSync(join(here, 'Dockerfile'))) !== plan.environment.imageKey ||
    !Array.isArray(plan.tasks) ||
    plan.tasks.length === 0 ||
    !Array.isArray(plan.changedFiles) ||
    digest(plan.changedFiles.join('\n')) !== plan.identity.changedFilesDigest
  ) {
    throw new TypeError('stale or malformed frozen verification plan');
  }
  const manifest = readVerificationManifest(join(catalogRoot, 'tooling/ci/local-verification-manifest.json'));
  const lock = loadWorkspaceEnvironmentLock(catalogRoot);
  const canonical = buildVerificationPlan({
    changedFiles: plan.changedFiles,
    identity: plan.identity,
    manifest,
    lock,
    profile: plan.profile,
    root: catalogRoot,
    forceFull: plan.forceFull,
  });
  const { attempt, launchDigest, ...semantic } = plan;
  if (
    (attempt !== undefined && (typeof attempt !== 'string' || !/^[a-z0-9:-]{1,100}$/u.test(attempt))) ||
    (launchDigest !== undefined && (!attempt || typeof launchDigest !== 'string' || !sha256.test(launchDigest))) ||
    JSON.stringify(canonical) !== JSON.stringify(semantic)
  ) {
    throw new TypeError('frozen plan differs from canonical catalog, profile or environment');
  }
  const ids = new Set();
  for (const task of plan.tasks) {
    if (
      !task?.id ||
      ids.has(task.id) ||
      !Array.isArray(task.dependencies) ||
      !Array.isArray(task.commands) ||
      task.commands.length === 0 ||
      !Array.isArray(task.capabilities) ||
      !['primary', 'compat24', 'compat26', 'runtimeFloor'].includes(task.runtime)
    ) {
      throw new TypeError(`malformed or duplicate task ${task?.id}`);
    }
    ids.add(task.id);
  }
  for (const task of plan.tasks) {
    if (task.dependencies.some((id) => !ids.has(id) || id === task.id))
      throw new TypeError('unknown or cyclic task dependency');
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = (id) => {
    if (visiting.has(id)) throw new TypeError('cyclic task dependency');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of plan.tasks.find((task) => task.id === id).dependencies) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of plan.tasks) visit(task.id);
  for (const [capability, providers] of Object.entries(plan.capabilityTasks ?? {})) {
    if (
      !Array.isArray(providers) ||
      providers.length === 0 ||
      providers.some((id) => !plan.tasks.some((task) => task.id === id && task.capabilities.includes(capability)))
    ) {
      throw new TypeError(`missing capability ${capability}`);
    }
  }
  return plan;
}

const hashFile = (path) => digest(readFileSync(path));
const artifact = (path, root) => ({ path: relative(root, path), digest: hashFile(path), size: statSync(path).size });

export function validateTaskResult(plan, task, result, output, artifacts) {
  if (
    result?.version !== 2 ||
    !passedResult(result, task.id) ||
    result.taskId !== task.id ||
    result.headSha !== plan.source.headSha ||
    result.treeSha !== plan.source.treeSha ||
    result.planDigest !== plan.semanticDigest ||
    result.imageKey !== plan.environment.imageKey ||
    !/^sha256:[a-f0-9]{64}$/u.test(result.imageId ?? '') ||
    !Array.isArray(result.commands) ||
    result.commands.length !== task.commands.length ||
    !Array.isArray(result.logs) ||
    result.logs.length !== task.commands.length ||
    !Array.isArray(result.artifacts) ||
    !result.environment
  )
    throw new TypeError(`invalid task result ${task.id}`);
  validateVerificationEnvironment({
    lock: plan.environment.lock,
    actual: result.environment,
    imageKey: result.imageKey,
  });
  if (!selectedToolsMatch(taskToolPolicy(plan.environment.lock, task), result.environment.selected)) {
    throw new TypeError(`selected task tools mismatch: ${task.id}`);
  }
  if (
    result.attempt !== attemptFor(plan, output) ||
    (plan.launchDigest !== undefined && result.launchDigest !== plan.launchDigest)
  ) {
    throw new TypeError(`verification execution mismatch: attempt ${task.id}`);
  }
  const logRoot = realpathSync(output);
  const artifactRoot = realpathSync(artifacts);
  checkTaskOutputs(result, task.outputs);
  if (task.id === 'build') checkArtifactDirectory(artifacts, task.outputs);
  for (const [index, command] of task.commands.entries()) {
    const actual = result.commands[index];
    const log = result.logs[index];
    if (
      JSON.stringify(actual.command) !== JSON.stringify(command) ||
      !passedCommand(actual) ||
      [actual.identityBefore, actual.identityAfter].some(
        (identity) =>
          identity?.headSha !== plan.source.headSha ||
          identity?.treeSha !== plan.source.treeSha ||
          identity?.statusDigest !== digest(''),
      ) ||
      !sha256.test(log?.digest) ||
      !ownsCommandLog(task.id, index, log)
    )
      throw new TypeError(`task command failed ${task.id}`);
    const path = resolve(output, log.path);
    if (realpathSync(path) !== resolve(logRoot, log.path) || hashFile(path) !== log.digest)
      throw new TypeError(`task log changed ${task.id}`);
  }
  for (const file of result.artifacts) {
    const path = resolve(artifacts, file.path);
    if (
      !nested(artifactRoot, realpathSync(path)) ||
      !sha256.test(file.digest) ||
      hashFile(path) !== file.digest ||
      statSync(path).size !== file.size
    )
      throw new TypeError(`artifact changed ${task.id}`);
  }
  for (const name of task.outputs) {
    if (!result.artifacts.some((item) => item.path === name || item.path.startsWith(`${name}/`))) {
      throw new TypeError(`missing output ${name} of ${task.id}`);
    }
  }
  if (task.id === 'build') checkBuildMetadata(result, plan);
  if (JSON.stringify(executionReports(task, result, output)) !== JSON.stringify(result.reports)) {
    throw new TypeError(`execution report changed: ${task.id}`);
  }
  return result;
}

export function aggregateResults(plan, output, artifacts, jobResults = null, catalogRoot = process.cwd()) {
  validatePlan(plan, catalogRoot);
  mkdirSync(artifacts, { recursive: true });
  if (jobResults !== null) {
    const groups = {
      plan: true,
      host: true,
      build: plan.tasks.some(({ id }) => id === 'build'),
      compatibility: plan.tasks.some(({ id }) => id.startsWith('compatibility-')),
      verification: plan.tasks.some(({ id }) => id !== 'build' && !id.startsWith('compatibility-')),
    };
    if (
      typeof jobResults !== 'object' ||
      !jobResults ||
      JSON.stringify(Object.keys(jobResults).sort()) !== JSON.stringify(Object.keys(groups).sort()) ||
      Object.entries(groups).some(([id, selected]) => jobResults[id]?.result !== (selected ? 'success' : 'skipped'))
    ) {
      throw new TypeError('required workflow job failed, skipped, cancelled or missing');
    }
  }
  const workflow = jobResults !== null && workflowAttempt();
  const directories = workflow && workflowDirectories(plan, output);
  const directory = (id) => (workflow ? directories.get(id) : output);
  const results = plan.tasks.map((task) => {
    const root = directory(task.id);
    const file = resolve(root, `${task.id}.json`);
    if (!existsSync(file)) throw new TypeError(`missing task result ${task.id}`);
    return validateTaskResult(plan, task, JSON.parse(readFileSync(file, 'utf8')), root, artifacts);
  });
  for (const [capability, ids] of Object.entries(plan.capabilityTasks)) {
    if (!ids.some((id) => results.some((result) => result.taskId === id && result.status === 'passed'))) {
      throw new TypeError(`missing passed capability ${capability}`);
    }
  }
  const hostRoot = directory('host-checks');
  const host = validateHostChecks(
    plan,
    JSON.parse(readFileSync(resolve(hostRoot, 'host-checks.json'), 'utf8')),
    hostRoot,
  );
  compareExecutions(plan, results, { host, attempt: attemptFor(plan, output), workflow: Boolean(workflow) });
  checkArtifactDirectory(
    artifacts,
    plan.tasks.flatMap((task) => task.outputs),
  );
  if (!workflow) checkResultFiles(output, [...results, host]);
  return results;
}

export function validateHostChecks(plan, result, output) {
  if (
    !passedResult(result, 'host-checks') ||
    result.taskId !== undefined ||
    result.planDigest !== plan.semanticDigest ||
    result.headSha !== plan.source.headSha ||
    result.treeSha !== plan.source.treeSha ||
    !Array.isArray(result.commands) ||
    result.commands.length !== plan.hostChecks.length ||
    !Array.isArray(result.logs) ||
    result.logs.length !== plan.hostChecks.length
  ) {
    throw new TypeError('host integration evidence is missing, failed or stale');
  }
  if (result.attempt !== attemptFor(plan, output)) throw new TypeError('verification execution mismatch: host attempt');
  checkHostDriver(result.driver, plan.environment.lock, Boolean(workflowAttempt()));
  const root = realpathSync(output);
  for (const [index, command] of plan.hostChecks.entries()) {
    const actual = result.commands[index];
    const log = result.logs[index];
    if (
      JSON.stringify(actual.command) !== JSON.stringify(command) ||
      !passedCommand(actual) ||
      !sha256.test(log?.digest) ||
      !ownsCommandLog('host', index, log)
    ) {
      throw new TypeError('host integration command failed or changed');
    }
    const path = realpathSync(resolve(output, log.path));
    if (path !== resolve(root, log.path) || hashFile(path) !== log.digest)
      throw new TypeError('host integration log changed');
  }
  const reports = executionReports({ id: 'host', commands: plan.hostChecks }, result, output);
  if (JSON.stringify(reports) !== JSON.stringify(result.reports)) {
    throw new TypeError('verification execution mismatch: host reports');
  }
  return result;
}

export function recordHostLaunch(plan, output, startedAt, laneReview) {
  const launch = Object.freeze({
    attempt: attemptFor(plan, output),
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    planDigest: plan.semanticDigest,
    startedAt,
    ...(laneReview === undefined ? {} : { laneReview: Object.freeze({ ...laneReview }) }),
  });
  const { bytes, reference } = hostLaunchSource(launch);
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, reference.path), bytes, { flag: 'wx' });
  return launch;
}

// A standalone host job owns its own launch, not the plan job's clock.
export function runHostChecks(plan, output, sourceRoot = process.cwd()) {
  const launch = recordHostLaunch(plan, output, new Date().toISOString());
  return runLaunchedHostChecks(plan, launch, { output, sourceRoot });
}

export function runLaunchedHostChecks(plan, launch, { output, sourceRoot }) {
  validatePlan(plan, sourceRoot);
  const workspace = workflowAttempt() && process.env.GITHUB_WORKSPACE;
  const checkout = realpathSync(workspace || plan.identity.root);
  const assertSource = () => {
    if (realpathSync(sourceRoot) !== checkout || realpathSync(workspace || plan.identity.root) !== checkout) {
      throw new TypeError('host checkout differs from frozen source');
    }
    for (const command of plan.hostChecks) {
      const file = resolve(checkout, command.argv[1]);
      if (!nested(checkout, file) || realpathSync(file) !== file) throw new TypeError('invalid host test path');
    }
    if (
      execute('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot }) !== plan.source.headSha ||
      execute('git', ['rev-parse', 'HEAD^{tree}'], { cwd: sourceRoot }) !== plan.source.treeSha ||
      execute('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: sourceRoot }) !== ''
    ) {
      throw new TypeError('host source changed before or during integration checks');
    }
  };
  assertSource();
  const result = {
    ...launch,
    status: 'passed',
    observations: [],
    root: checkout,
    checkout: plan.identity.root,
    commands: [],
    logs: [],
    driver: { node: process.version, platform: process.platform, arch: process.arch },
  };
  const persist = () => writeFileSync(join(output, 'host-checks.json'), `${JSON.stringify(result, null, 2)}\n`);
  try {
    for (const [index, command] of plan.hostChecks.entries()) {
      const path = join(output, `host-check-${index}.log`);
      const startedAt = new Date().toISOString();
      const binding = {
        ...observerBinding(result, index),
        commandStartedAt: startedAt,
        launchStartedAt: launch.startedAt,
      };
      const observed = observeCommand(
        { binding, root: checkout, output, suites: [{ runner: 'node', scope: 'host' }] },
        command,
        (observer) => {
          const child = spawnSync(process.execPath, command.argv, {
            cwd: checkout,
            maxBuffer: 32 * 1024 * 1024,
            env: {
              ...process.env,
              ...observer,
              NODE_TEST_CONTEXT: undefined,
              FLUO_CI_ATTEMPT: undefined,
              GITHUB_ACTIONS: undefined,
              GITHUB_EVENT_PATH: undefined,
              VERIFICATION_RESULTS: undefined,
            },
          });
          result.commands.push({
            command,
            startedAt,
            finishedAt: new Date().toISOString(),
            stdoutBytes: child.stdout?.length ?? 0,
            stderrBytes: child.stderr?.length ?? 0,
            exitCode: child.status,
            signal: child.signal,
            spawnError: child.error?.message ?? null,
          });
          const exit = termination(child);
          if (exit !== undefined) result.reason = `${command.id}: ${exit}; ${path}`;
          recordCommandLog(result, index, { output, child });
          return child;
        },
      );
      result.observations.push(...observed.observations);
      if (result.reason) throw new Error(result.reason);
    }
    result.reports = executionReports({ id: 'host', commands: plan.hostChecks }, result, output);
    assertSource();
  } catch (error) {
    result.status = 'failed';
    result.stage = 'execution';
    const cause = result.reason && result.reason !== message(error) ? subsequent(result.reason, error) : error;
    result.reason = message(cause);
    try {
      persist();
    } catch (secondary) {
      const combined = subsequent(cause, secondary);
      retainFailure(
        output,
        { stage: result.stage, task: 'host-checks', attempt: result.attempt, planDigest: result.planDigest },
        combined,
      );
      throw combined;
    }
    throw cause;
  }
  persist();
  return validateHostChecks(plan, result, output);
}

const runtimePath = (lock, task, command) => {
  const { node: version } = taskToolPolicy(lock, task);
  const prefix = `/opt/node/${version}/bin`;
  const extra = command.executable === 'bun' ? `/opt/bun/${command.runtimeVersion}` : null;
  return [extra, prefix, '/opt/bun/1.4.0', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');
};

function collectTaskDiagnostics(task, root, output, failed) {
  const nextReports = existsSync(join(root, '.omo'))
    ? readdirSync(join(root, '.omo'), { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            entry.name.startsWith('platform-nextjs-e2e-') &&
            (failed || !/^platform-nextjs-e2e-cleanup-[a-zA-Z0-9]{6}$/u.test(entry.name)),
        )
        .map((entry) => join(root, '.omo', entry.name))
    : [];
  const locations = [
    ...nextReports,
    ...(failed
      ? [
          join(root, '.omo/verification/vitest-shutdown-debug'),
          join(root, '.omo/verification/browser-traces'),
          join(root, '.artifacts/vitest-shutdown-debug'),
          join(root, 'test-results'),
          join(root, 'playwright-report'),
          join(root, '.artifacts/browser-traces'),
          join(root, 'packages/studio/test-results'),
          join(root, 'packages/studio/node_modules/.cache/playwright-results'),
          join('/tmp', `fluo-${task.id}`, 'node_modules/.cache/playwright-results'),
          join('/tmp', `fluo-${task.id}`),
        ]
      : []),
  ];
  const destination = join(output, `${task.id}-diagnostics`);
  const evidence = [];
  const visit = (path, label) => {
    if (!existsSync(path)) return;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', '.next', '.cache', 'app'].includes(entry.name)) continue;
      const source = join(path, entry.name);
      const name = join(label, entry.name);
      if (entry.isDirectory()) visit(source, name);
      else if (entry.isFile() && /\.(?:json|log|txt|md|zip|webm|png|html)$/u.test(entry.name)) {
        const target = join(destination, name);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target);
        evidence.push(artifact(target, output));
      }
    }
  };
  for (const [index, path] of locations.entries()) visit(path, `source-${index}`);
  return evidence;
}

function inspectEnvironment(root) {
  // Re-run the actual browser launch, Linux-volume watch and Redis fixture
  // inside each isolated task, rather than trusting a prior feasibility JSON.
  const result = JSON.parse(
    execute('node', ['tooling/ci/probe-verification-environment.mjs', '--inside'], { cwd: root }),
  );
  return result.actual;
}

const cliMetadata = 'packages/cli/src/new/published-internal-dependencies.ts';
const selectedDirectories = (plan) => (plan.mode === 'full' ? null : plan.selection.buildDirectories);

function extractBuild(bytes, root, directories, floor) {
  const names = execute('tar', ['-tf', '-'], { input: bytes }).split('\n');
  const seen = new Set();
  for (const name of names) {
    const path = name.replace(/^\.\//u, '').replace(/\/$/u, '');
    const directory = path.split('/').slice(0, 2).join('/');
    if (
      seen.has(path) ||
      path.split('/').includes('..') ||
      (floor
        ? !['', 'manifest.json', 'runtime-floor-exercise.mjs'].includes(path)
        : path !== cliMetadata &&
          (!/^packages\/[^/]+\/dist(?:\/|$)/u.test(path) || (directories && !directories.includes(directory))))
    ) {
      throw new Error(`unexpected or duplicate build archive entry: ${name}`);
    }
    seen.add(path);
  }
  const stage = mkdtempSync(join(tmpdir(), 'fluo-restore-'));
  return withCleanup(
    () => {
      execute('tar', ['-xkf', '-', '-C', stage], { input: bytes });
      if (floor) {
        const target = join(root, '.omo/verification/runtime-floor');
        if (existsSync(target) || !seen.has('runtime-floor-exercise.mjs'))
          throw new Error('invalid runtime floor output');
        mkdirSync(target, { recursive: true });
        for (const name of readdirSync(stage)) {
          const file = join(stage, name);
          if (realpathSync(file) !== realpathSync(stage) + sep + name || !statSync(file).isFile()) {
            throw new Error('invalid runtime floor file');
          }
          cpSync(file, join(target, name));
        }
        return;
      }
      if (
        seen.has(cliMetadata) !== seen.has('packages/cli/dist') ||
        (seen.has(cliMetadata) &&
          (!lstatSync(join(stage, cliMetadata)).isFile() ||
            !readFileSync(join(stage, cliMetadata)).equals(readFileSync(join(root, cliMetadata)))))
      ) {
        throw new Error('build archive CLI source mismatch');
      }
      for (const name of readdirSync(join(stage, 'packages'))) {
        const path = `packages/${name}/dist`;
        if (
          !lstatSync(join(stage, path)).isDirectory() ||
          !JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')).scripts?.build
        ) {
          throw new Error(`unexpected build output: ${path}`);
        }
        if (existsSync(join(root, path))) throw new Error(`existing build output: ${path}`);
        cpSync(join(stage, path), join(root, path), { recursive: true, verbatimSymlinks: true });
      }
    },
    () => rmSync(stage, { recursive: true, force: true }),
  );
}

export function restoreBuildInputs(plan, task, artifacts, root, metadataDigest) {
  if (!task.inputs.length) return;
  const bytes = readFileSync(join(artifacts, 'build.json'));
  const metadata = JSON.parse(bytes);
  if (
    metadata.headSha !== plan.source.headSha ||
    metadata.treeSha !== plan.source.treeSha ||
    metadata.imageKey !== plan.environment.imageKey
  )
    throw new TypeError('build artifact source mismatch');
  if (
    metadata.attempt !== plan.attempt ||
    metadata.planDigest !== plan.semanticDigest ||
    metadata.launchDigest !== plan.launchDigest ||
    JSON.stringify(metadata.buildDirectories) !== JSON.stringify(plan.selection.buildDirectories)
  ) {
    throw new TypeError('build artifact inventory mismatch');
  }
  if (
    digest(bytes) !== metadataDigest ||
    metadata.runtime !== plan.environment.lock.node.primary.version ||
    task.inputs.length !== 1 ||
    task.inputs[0] !== (task.runtime === 'runtimeFloor' ? 'runtime-floor.tar' : 'build.tar') ||
    !['primary', 'runtimeFloor'].includes(task.runtime)
  ) {
    throw new TypeError('build artifact producer or runtime mismatch');
  }
  const [name] = task.inputs;
  const archive = readFileSync(join(artifacts, name));
  if (!sha256.test(metadata.files[name]) || digest(archive) !== metadata.files[name]) {
    throw new TypeError(`missing or tampered build input ${name}`);
  }
  extractBuild(archive, root, selectedDirectories(plan), name === 'runtime-floor.tar');
  if (name === 'runtime-floor.tar') {
    checkFloorBundle(join(root, '.omo/verification/runtime-floor'), metadata.runtime);
    return;
  }
  const outputs = buildOutputs(root, selectedDirectories(plan));
  if (digest(JSON.stringify(outputs)) !== metadata.outputDigest || !sha256.test(metadata.installationDigest)) {
    throw new Error('build output inventory mismatch');
  }
  return { outputs, installationDigest: metadata.installationDigest };
}

function sandboxIdentity(root, source) {
  const headSha = execute('git', ['rev-parse', 'HEAD'], { cwd: root });
  const treeSha = execute('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root });
  const status = execute('git', ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: root,
  });
  if (headSha !== source.headSha || treeSha !== source.treeSha || status !== '') {
    throw new TypeError(
      `Linux sandbox source changed outside declared ignored output directories: ${JSON.stringify(status)}`,
    );
  }
  return { headSha, treeSha, statusDigest: digest(status) };
}

function preparationLength(plan, task) {
  const matches = (index, argv) =>
    task.commands[index]?.executable === 'pnpm' && JSON.stringify(task.commands[index].argv) === JSON.stringify(argv);
  // Only these commands can skip their own build. Ordinary jobs already own
  // an isolated checkout and do not need another frozen installation.
  const needsReader = task.commands.some(
    ({ executable, argv }) =>
      (executable === 'node' && argv[0] === 'tooling/testing/duplicate-module-safety.mjs') ||
      (executable === 'pnpm' &&
        (argv[0] === 'test:verify' ||
          (argv[0] === 'vitest' && (!argv.includes('--project') || argv.includes('packages'))))),
  );
  if (task.inputs.includes('build.tar')) {
    if (!matches(0, ['install', '--frozen-lockfile'])) throw new Error('missing frozen installation');
    return needsReader ? 1 : 0;
  }
  const build =
    plan.mode === 'full' ? ['build'] : ['-r', ...plan.selection.buildFilters, '--if-present', 'run', 'build'];
  return needsReader &&
    ['compat24', 'compat26'].includes(task.runtime) &&
    matches(0, ['install', '--frozen-lockfile']) &&
    matches(1, build) &&
    task.commands.length > 2
    ? 2
    : 0;
}

export function inspectTaskTools(lock, task, cwd, env) {
  const policy = taskToolPolicy(lock, task);
  const version = policy.node;
  const observe = (name, path, expected) => {
    const options = { cwd, env, timeout: 10_000 };
    const actual = execute('/bin/sh', ['-ec', 'command -v "$1"', 'probe', name], options);
    if (realpathSync(actual) !== path) throw new Error(`${name} executable mismatch`);
    const observed = execute(name, ['--version'], options);
    if (expected ? observed !== expected : !/^\d+\.\d+\.\d+$/u.test(observed))
      throw new Error(`${name} version mismatch`);
    return observed;
  };
  try {
    const node = observe('node', `/opt/node/${version}/bin/node`, `v${version}`);
    if (!policy.pnpm) return { node };
    const pnpm = observe('pnpm', pnpmExecutable, policy.pnpm);
    if (!policy.requiresNpm) return { node, pnpm };
    const npm = observe('npm', `/opt/node/${version}/lib/node_modules/npm/bin/npm-cli.js`);
    return { node, pnpm, npm };
  } catch (error) {
    throw new Error(`input-preparation: ${error.message}`, { cause: error });
  }
}

function commandEnvironment(plan, task, command) {
  for (const key of Object.keys(command.env ?? {})) {
    if (
      !/^(?:FLUO_(?:CLI_SANDBOX_(?:PROFILE|DEPENDENCIES)|PRODUCT_CI|BACKGROUND_EVIDENCE)|PLAYWRIGHT_BROWSERS_PATH)$/u.test(
        key,
      )
    ) {
      throw new Error(`unexpected command environment: ${key}`);
    }
  }
  return {
    PATH: runtimePath(plan.environment.lock, task, command),
    CI: '1',
    TZ: 'UTC',
    LANG: 'C.UTF-8',
    HOME: '/tmp',
    XDG_DATA_HOME: '/pnpm-cache',
    // The offline restore runs in a fresh container. pnpm 12 also needs registry
    // metadata to verify the frozen graph against its supply-chain policies.
    ...(command.executable === 'pnpm' && command.argv[0] === 'install' ? { XDG_CACHE_HOME: '/pnpm-cache' } : {}),
    DOCKER_HOST: 'unix:///var/run/docker.sock',
    CHROME_BIN: '/opt/google/chrome/chrome',
    PNPM_CONFIG_STORE_DIR: '/pnpm-cache/pnpm/store',
    PNPM_CONFIG_PACKAGE_IMPORT_METHOD: 'copy',
    ...(command.when === 'isolated-benchmark' || command.when === 'react-app-benchmark'
      ? { npm_config_manage_package_manager_versions: 'false' }
      : {}),
    PLAYWRIGHT_BROWSERS_PATH: '/opt/google/chrome',
    FLUO_CLI_SANDBOX_ROOT: `/tmp/fluo-${task.id}`,
    FLUO_VITEST_SHUTDOWN_DEBUG: '1',
    FLUO_VITEST_SHUTDOWN_DEBUG_DIR: `.omo/verification/vitest-shutdown-debug/${task.id}`,
    ...command.env,
  };
}

export function installationDigest(root) {
  root = realpathSync(root);
  const links = execute('find', [root, '-type', 'l', '-path', '*/node_modules/*', '-print0'])
    .split('\0')
    .filter(Boolean);
  const targets = links.sort().map((link) => {
    const target = realpathSync(link);
    if (!nested(root, target)) throw new Error(`installation link escapes checkout: ${link}`);
    return [relative(root, link), relative(root, target)];
  });
  return digest(JSON.stringify(targets));
}

function insideTask(plan, task, output, artifacts, preparing) {
  const attempt = process.env.FLUO_TASK_ATTEMPT;
  const { launchDigest } = plan;
  const count = preparationLength(plan, task);
  if (preparing && !count) throw new Error('unexpected preparation phase');
  const consuming = !preparing && count > 0;
  const root = preparing || (consuming && task.id === 'packed') ? preparedRoot : '/workspace';
  const progress = join(preparedRoot, '.omo/verification/bootstrap.json');
  const bootstrap = consuming ? JSON.parse(readFileSync(progress, 'utf8')) : null;
  const directories = selectedDirectories(plan);
  const lock = plan.environment.lock;
  const policy = taskToolPolicy(lock, task);
  const version = policy.node;
  const node = `/opt/node/${version}/bin/node`;
  const env = commandEnvironment(plan, task, task.commands[0]);
  if (
    execute('git', ['rev-parse', 'HEAD'], { cwd: root }) !== plan.source.headSha ||
    execute('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root }) !== plan.source.treeSha ||
    execute('git', ['rev-parse', 'refs/remotes/origin/main'], { cwd: root }) !== plan.source.baseSha ||
    execute('git', ['--no-optional-locks', 'status', '--porcelain'], { cwd: root }) !== ''
  )
    throw new TypeError('Linux source tree mismatch');
  mkdirSync(output, { recursive: true });
  const startedAt = bootstrap?.startedAt ?? new Date().toISOString();
  const environment = bootstrap?.environment ?? inspectEnvironment(root);
  validateVerificationEnvironment({
    lock: plan.environment.lock,
    actual: environment,
    imageKey: plan.environment.imageKey,
  });
  if (consuming && !selectedToolsMatch(policy, bootstrap.environment?.selected)) {
    throw new Error('selected preparation tools mismatch');
  }
  environment.selected = inspectTaskTools(lock, task, root, env);
  const commands = bootstrap?.commands ?? [];
  const logs = bootstrap?.logs ?? [];
  const observations = bootstrap?.observations ?? [];
  const checkpoint = join(output, `${task.id}.partial.json`);
  const restored = consuming
    ? null
    : restoreBuildInputs({ ...plan, attempt }, task, artifacts, root, process.env.FLUO_INPUT_DIGEST);
  if (consuming) {
    if (
      bootstrap.attempt !== attempt ||
      bootstrap.taskId !== task.id ||
      bootstrap.planDigest !== plan.semanticDigest ||
      bootstrap.launchDigest !== launchDigest ||
      commands.length !== count
    ) {
      throw new Error('invalid preparation result');
    }
    const receipt = JSON.parse(readFileSync(join(preparedRoot, '.omo/verification/prepared-build.json'), 'utf8'));
    if (
      receipt.runtime !== version ||
      receipt.imageKey !== plan.environment.imageKey ||
      receipt.launchDigest !== launchDigest ||
      installationDigest(preparedRoot) !== bootstrap.installationDigest ||
      JSON.stringify(buildOutputs(preparedRoot, directories)) !== JSON.stringify(receipt.state.files)
    ) {
      throw new Error('prepared build changed before consumption');
    }
    if (root !== preparedRoot) {
      // Tests which exercise deletion or rebuilding need their own installation.
      // Never transplant node_modules, absolute shims or store inodes.
      for (const directory of bootstrap.directories) {
        cpSync(join(preparedRoot, directory, 'dist'), join(root, directory, 'dist'), {
          recursive: true,
          verbatimSymlinks: true,
        });
      }
      execute(pnpmExecutable, ['install', '--offline', '--frozen-lockfile'], { cwd: root, env });
      checkInstalledOutputs(root, directories, receipt.state.files);
      if (installationDigest(root) !== bootstrap.installationDigest) {
        throw new Error('installation topology mismatch');
      }
    }
  }
  let produced;
  let links;
  let failure;
  for (const [index, command] of task.commands.entries()) {
    if (consuming && index < count) continue;
    if (preparing && index === count) break;
    const started = new Date().toISOString();
    let identityBefore;
    try {
      identityBefore = sandboxIdentity(root, plan.source);
    } catch (error) {
      failure = `command ${index} source changed before execution: ${error.message}`;
      break;
    }
    const executable =
      command.executable === 'bun'
        ? `/opt/bun/${command.runtimeVersion}/bun`
        : command.executable === 'pnpm'
          ? pnpmExecutable
          : node;
    const suites = plan.executions.filter((suite) => suite.taskId === task.id && suite.index === index);
    const binding = {
      ...observerBinding({ ...identityBefore, taskId: task.id, attempt, planDigest: plan.semanticDigest }, index),
      launchDigest,
      commandStartedAt: started,
    };
    const run = (observer) => {
      const result = spawnSync(executable, command.argv, {
        cwd: resolve(root, command.cwd),
        maxBuffer: 128 * 1024 * 1024,
        env: {
          ...commandEnvironment(plan, task, command),
          ...observer,
          ...(consuming
            ? {
                FLUO_VERIFIED_BUILD: preparedRoot,
                FLUO_VERIFIED_BUILD_DIRECTORIES: JSON.stringify(directories),
                FLUO_VERIFIED_BUILD_PLAN: plan.semanticDigest,
              }
            : {}),
        },
      });
      const exit = termination(result);
      if (exit !== undefined) failure = `command ${index} failed: ${exit}`;
      let identityAfter = null;
      try {
        identityAfter = sandboxIdentity(root, plan.source);
      } catch (error) {
        failure = message(subsequent(failure, `command ${index} source changed after execution: ${error.message}`));
      }
      commands.push({
        command,
        exitCode: result.status,
        signal: result.signal,
        stdoutBytes: result.stdout?.length ?? 0,
        stderrBytes: result.stderr?.length ?? 0,
        spawnError: result.error?.message ?? null,
        identityBefore,
        identityAfter,
        startedAt: started,
        finishedAt: new Date().toISOString(),
      });
      const stamp = command.executable === 'bun' ? bunStamp(binding, command, root) : '';
      recordCommandLog({ ...binding, environment, commands, logs }, index, { output, child: result, stamp });
      // Preserve termination before parsing potentially incomplete runner output.
      writeFileSync(
        checkpoint,
        JSON.stringify({ taskId: task.id, attempt, launchDigest, commands, logs, observations }),
      );
      return result;
    };
    try {
      const observed = observeCommand({ suites, binding, root, output }, command, run);
      observations.push(...observed.observations);
    } catch (error) {
      failure = message(subsequent(failure, error));
    }
    if (failure) break;
    if (index === 0 && (preparing || restored || task.id === 'build')) {
      links = installationDigest(root);
      if (restored && links !== restored.installationDigest) throw new Error('installation topology mismatch');
      if (!preparing && restored) checkInstalledOutputs(root, directories, restored.outputs);
    }
    if (task.id === 'build' && index === 1) produced = buildOutputs(root, directories);
  }
  if (!failure && preparing) {
    const record = recordPreparedBuild(
      root,
      plan.environment.imageKey,
      directories,
      plan.semanticDigest,
      version,
      restored?.outputs,
      launchDigest,
    );
    const { files } = JSON.parse(readFileSync(record, 'utf8')).state;
    writeFileSync(
      progress,
      JSON.stringify({
        taskId: task.id,
        planDigest: plan.semanticDigest,
        launchDigest,
        directories: [...new Set(files.map(({ path }) => path.split('/').slice(0, 2).join('/')))],
        installationDigest: links,
        environment,
        commands,
        logs,
        startedAt,
        observations,
        attempt,
      }),
    );
    return { status: 'prepared', taskId: task.id };
  }
  let buildMetadata;
  const artifactsWritten = [];
  if (!failure && task.id === 'build') {
    if (!produced || JSON.stringify(produced) !== JSON.stringify(buildOutputs(root, directories))) {
      throw new Error('producer output changed before publication');
    }
    const dist = [...new Set(produced.map(({ path }) => path.split('/').slice(0, 3).join('/')))];
    execute(
      'tar',
      ['-cf', join(artifacts, 'build.tar'), ...dist, ...(dist.includes('packages/cli/dist') ? [cliMetadata] : [])],
      { cwd: root },
    );
    const archiveNames = ['build.tar'];
    if (task.outputs.includes('runtime-floor.tar')) {
      checkFloorBundle(join(root, '.omo/verification/runtime-floor'), version);
      execute('tar', [
        '-cf',
        join(artifacts, 'runtime-floor.tar'),
        '-C',
        join(root, '.omo/verification/runtime-floor'),
        '.',
      ]);
      archiveNames.push('runtime-floor.tar');
    }
    buildMetadata = {
      headSha: plan.source.headSha,
      treeSha: plan.source.treeSha,
      imageKey: plan.environment.imageKey,
      attempt,
      launchDigest,
      planDigest: plan.semanticDigest,
      buildDirectories: plan.selection.buildDirectories,
      runtime: version,
      outputDigest: digest(JSON.stringify(produced)),
      installationDigest: links,
      files: Object.fromEntries(archiveNames.map((name) => [name, hashFile(join(artifacts, name))])),
    };
    writeFileSync(join(artifacts, 'build.json'), `${JSON.stringify(buildMetadata)}\n`);
  }
  if (!failure) {
    for (const name of task.outputs) {
      const path = join(artifacts, name);
      if (!existsSync(path)) {
        failure = `missing declared output ${name}`;
        break;
      }
      if (!lstatSync(path).isFile()) {
        failure = `invalid declared output ${name}`;
        break;
      }
      artifactsWritten.push(artifact(path, artifacts));
    }
  }
  let diagnostics = [];
  try {
    diagnostics = collectTaskDiagnostics(task, root, output, Boolean(failure));
  } catch (error) {
    failure = message(subsequent(failure, error));
  }
  const result = {
    version: 2,
    taskId: task.id,
    status: failure ? 'failed' : 'passed',
    reason: failure ?? null,
    stage: preparing ? 'preparation' : 'execution',
    headSha: plan.source.headSha,
    treeSha: plan.source.treeSha,
    planDigest: plan.semanticDigest,
    imageKey: plan.environment.imageKey,
    environment,
    commands,
    logs,
    observations,
    attempt,
    launchDigest,
    inputDigest: process.env.FLUO_INPUT_DIGEST || null,
    artifacts: artifactsWritten,
    buildMetadata,
    diagnostics,
    startedAt,
    completedAt: new Date().toISOString(),
  };
  if (!failure) {
    try {
      if (task.id === 'build') {
        const { reference, bytes } = buildSource(result);
        writeFileSync(join(output, reference.path), bytes, { flag: 'wx' });
      }
      result.reports = executionReports(task, result, output);
    } catch (error) {
      result.status = 'failed';
      failure = error instanceof Error ? error.message : String(error);
      result.reason = failure;
    }
  }
  try {
    writeFileSync(join(output, `${task.id}.json`), `${JSON.stringify(result, null, 2)}\n`);
    rmSync(checkpoint, { force: true });
  } catch (secondary) {
    const cause = subsequent(failure ? new Error(`${task.id}: ${failure}`) : undefined, secondary);
    retainFailure(output, result, cause);
    throw cause;
  }
  if (failure) throw new Error(`${task.id}: ${failure}`);
  return result;
}

function acquiredMetadataDigest(plan, artifacts) {
  const run = process.env.GITHUB_RUN_ID;
  if (!/^[1-9]\d*$/u.test(run)) throw new Error('missing build workflow run');
  const bytes = readFileSync(acquiredZip(artifacts, `ci-build-${plan.source.headSha}-${run}.zip`));
  if (digest(bytes) !== process.env.FLUO_ACQUIRED_BUILD_SHA256) throw new Error('acquired ZIP digest mismatch');
  const stage = mkdtempSync(join(tmpdir(), 'fluo-verified-'));
  return withCleanup(
    () => {
      const archive = join(stage, 'input.zip');
      writeFileSync(archive, bytes);
      const expected = plan.tasks.find((task) => task.id === 'build').outputs;
      checkArtifactDirectory(artifacts, expected);
      const entries = execute('unzip', ['-Z1', archive]).split('\n');
      if (JSON.stringify(entries.sort()) !== JSON.stringify([...expected].sort())) {
        throw new Error('acquired ZIP inventory mismatch');
      }
      let metadataDigest;
      for (const name of expected) {
        const file = join(artifacts, name);
        const result = spawnSync('unzip', ['-p', archive, name], { maxBuffer: statSync(file).size + 1 });
        const memberDigest = result.stdout && digest(result.stdout);
        if (name === 'build.json') metadataDigest = memberDigest;
        if (result.error || result.status !== 0 || memberDigest !== hashFile(file)) {
          throw new Error(`acquired ZIP content mismatch: ${name}`);
        }
      }
      return metadataDigest;
    },
    () => rmSync(stage, { recursive: true, force: true }),
  );
}

export function runTask(plan, taskId, output, artifacts, planPath, sourceRoot = process.cwd()) {
  validatePlan(plan, sourceRoot);
  const task = plan.tasks.find(({ id }) => id === taskId);
  if (!task) throw new TypeError(`unknown task ID: ${taskId}`);
  const path = join(output, `${task.id}.json`);
  if (existsSync(path)) throw new TypeError(`task requires fresh execution directory: ${taskId}`);
  const stage = { stage: 'preparation' };
  try {
    return runLinuxTask(plan, task, { output, artifacts, planPath, sourceRoot, stage });
  } catch (error) {
    const checkpoint = join(output, `${task.id}.partial.json`);
    const partial = existsSync(path) ? path : checkpoint;
    const owner = {
      taskId,
      attempt: attemptFor(plan, output),
      ...plan.source,
      planDigest: plan.semanticDigest,
      launchDigest: plan.launchDigest,
    };
    const progress = readProgress(partial, owner);
    let cause = taskFailure(error, progress, { output, task });
    const reason = message(cause);
    const failure = { ...progress, version: 2, ...stage, ...owner, status: 'failed', reason };
    try {
      mkdirSync(output, { recursive: true });
      if (partial === path && progress.unreadableProgress) retainFailure(output, failure, cause);
      else writeFileSync(path, JSON.stringify(failure, null, 2));
    } catch (secondary) {
      cause = subsequent(cause, secondary);
      retainFailure(output, failure, cause);
    }
    throw cause;
  }
}

function taskFailure(error, progress, { output, task }) {
  if (progress.unreadableProgress) return subsequent(error, progress.unreadableProgress);
  const { reason, status, logs } = progress;
  let cause = error;
  if (status === 'failed' && typeof reason === 'string' && !message(error).includes(reason)) {
    cause = subsequent(error, reason);
  }
  // Only look up the optional command tail after preserving the worker's
  // termination. A cleanup error after success has no failed command log.
  if (status === 'passed' || logs === undefined) return cause;
  try {
    const last = logs.at(-1);
    if (!last) return cause;
    if (!task.commands.some((_, i) => last.path === `${task.id}-${i}.log`))
      throw new TypeError('invalid task log reference');
    const path = join(output, last.path);
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1) throw new TypeError('invalid task log reference');
    const tail = readFileSync(path, 'utf8').slice(-2_000);
    return tail ? new Error(`${message(cause)}\n${tail}`, { cause }) : cause;
  } catch (secondary) {
    return subsequent(cause, secondary);
  }
}

function runLinuxTask(plan, task, { output, artifacts, planPath, sourceRoot, stage }) {
  if (
    execute('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot }) !== plan.source.headSha ||
    execute('git', ['rev-parse', 'HEAD^{tree}'], { cwd: sourceRoot }) !== plan.source.treeSha ||
    execute('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: sourceRoot }) !== ''
  ) {
    throw new TypeError('host worktree does not match frozen clean source');
  }
  mkdirSync(output, { recursive: true });
  mkdirSync(artifacts, { recursive: true });
  const dependencyCache = resolve(sourceRoot, '.omo/verification/cache/pnpm');
  mkdirSync(dependencyCache, { recursive: true });
  let metadataDigest;
  if (task.inputs.length) {
    if (existsSync(join(output, 'build.json'))) {
      const producer = validateTaskResult(
        plan,
        plan.tasks.find(({ id }) => id === 'build'),
        JSON.parse(readFileSync(join(output, 'build.json'), 'utf8')),
        output,
        artifacts,
      );
      metadataDigest = producer.artifacts.find(({ path }) => path === 'build.json')?.digest;
    } else if (process.env.GITHUB_ACTIONS === 'true') {
      metadataDigest = acquiredMetadataDigest(plan, artifacts);
    }
    if (!sha256.test(metadataDigest) || hashFile(join(artifacts, 'build.json')) !== metadataDigest) {
      throw new Error('missing or stale authenticated build producer');
    }
  }
  const prepared = prepareVerificationEnvironment();
  if (prepared.imageKey !== plan.environment.imageKey) throw new TypeError('built image differs from frozen plan');
  const isolate = preparationLength(plan, task) > 0;
  // A build publishes one complete directory, never individual files into
  // another run's archive. The task result is the final admission boundary.
  if (task.id === 'build' && (readdirSync(artifacts).length || existsSync(join(output, 'build.json')))) {
    throw new Error('build requires a fresh execution directory');
  }
  const staging = mkdtempSync(
    join(task.id === 'build' ? dirname(resolve(artifacts)) : tmpdir(), 'fluo-verification-source-'),
  );
  const volume = `fluo-verify-${process.pid}-${createHash('sha256').update(staging).digest('hex').slice(0, 12)}`;
  const watchVolume = `${volume}-watch`;
  const readVolume = `${volume}-prepared`;
  const volumes = [volume, watchVolume, ...(isolate ? [readVolume] : [])];
  const owner = `${process.getuid()}:${process.getgid()}`;
  return withCleanup(
    () => {
      const bundle = join(staging, 'source.bundle');
      const frozen = join(staging, 'plan.json');
      if (JSON.stringify(JSON.parse(readFileSync(planPath, 'utf8'))) !== JSON.stringify(plan)) {
        throw new Error('runner plan changed');
      }
      writeFileSync(frozen, JSON.stringify(plan));
      const archiveRoot = task.id === 'build' ? join(staging, 'artifacts') : resolve(artifacts);
      if (task.id === 'build') mkdirSync(archiveRoot);
      execute('git', ['bundle', 'create', bundle, 'HEAD', plan.source.baseSha], { cwd: sourceRoot });
      for (const name of volumes) execute('docker', ['volume', 'create', name]);
      execute('docker', [
        'run',
        '--rm',
        '--platform',
        'linux/arm64',
        '--network',
        'host',
        '-v',
        `${volume}:/workspace`,
        '-v',
        `${watchVolume}:/workspace-watch`,
        ...(isolate ? ['-v', `${readVolume}:${preparedRoot}`] : []),
        '-v',
        `${bundle}:/tmp/source.bundle:ro`,
        prepared.imageId,
        'sh',
        '-c',
        `git init -q /workspace && git -C /workspace fetch -q /tmp/source.bundle HEAD ` +
          `&& git -C /workspace cat-file -e ${plan.source.baseSha}^{commit} ` +
          `&& git -C /workspace update-ref refs/remotes/origin/main ${plan.source.baseSha} ` +
          `&& git -C /workspace config user.name Verification ` +
          `&& git -C /workspace config user.email verification@localhost ` +
          `&& git -C /workspace checkout -q --detach ${plan.source.headSha} ` +
          (isolate ? `&& cp -a /workspace/. ${preparedRoot}/ ` : '') +
          `&& chown -R ${owner} /workspace /workspace-watch ${isolate ? preparedRoot : ''}`,
      ]);
      const dockerHost = execute('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
      if (!dockerHost.startsWith('unix://')) throw new TypeError('Docker Unix socket required');
      const launch = (preparing) =>
        spawnSync(
          'docker',
          [
            'run',
            '--rm',
            '--init',
            '--platform',
            'linux/arm64',
            ...taskNetwork(plan, task.id, isolate && !preparing && !workflowAttempt() && attemptFor(plan, output)),
            '--user',
            owner,
            '--group-add',
            String(statSync(dockerHost.slice(7)).gid),
            '--group-add',
            '0',
            '-e',
            'HOME=/tmp',
            '-e',
            `FLUO_INPUT_DIGEST=${metadataDigest ?? ''}`,
            '-e',
            `FLUO_TASK_ATTEMPT=${attemptFor(plan, output)}`,
            ...(isolate ? ['-v', `${readVolume}:${preparedRoot}${preparing ? '' : ':ro'}`] : []),
            '-w',
            preparing || (task.id === 'packed' && isolate) ? preparedRoot : '/workspace',
            '-v',
            `${volume}:/workspace`,
            '-v',
            `${frozen}:/tmp/plan.json:ro`,
            '-v',
            `${resolve(output)}:/evidence`,
            '-v',
            `${archiveRoot}:/artifacts${task.id === 'build' ? '' : ':ro'}`,
            '-v',
            `${dependencyCache}:/pnpm-cache`,
            '-v',
            `${watchVolume}:/workspace-watch`,
            '-v',
            `${dockerHost.slice(7)}:/var/run/docker.sock`,
            prepared.imageId,
            'node',
            'tooling/ci/verification-runner.mjs',
            '--inside',
            ...(preparing ? ['--prepare'] : []),
            '--plan',
            '/tmp/plan.json',
            '--task',
            task.id,
            '--output',
            '/evidence',
            '--artifacts',
            '/artifacts',
          ],
          { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 },
        );
      // The preparation container and its descendants must be gone before any
      // reader can start. Never expose a writable alias to the prepared volume.
      if (!isolate) stage.stage = 'execution';
      let run = launch(isolate);
      if (isolate && !run.error && run.status === 0 && !run.signal) {
        stage.stage = 'consumption';
        run = launch(false);
      }
      const resultPath = join(output, `${task.id}.json`);
      const exit = termination(run);
      if (exit !== undefined) {
        throw new Error(`Linux task ${task.id} failed: ${exit}\n${run.stderr ?? ''}`.trimEnd());
      }
      const result = existsSync(resultPath) ? JSON.parse(readFileSync(resultPath, 'utf8')) : null;
      if (result && task.id !== 'build') {
        result.imageId = prepared.imageId;
        writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
      }
      if (task.id === 'build' && result) result.imageId = prepared.imageId;
      validateTaskResult(plan, task, result, output, archiveRoot);
      if (
        execute('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: sourceRoot }) !== '' ||
        execute('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot }) !== plan.source.headSha
      ) {
        throw new TypeError('host worktree changed during Linux verification');
      }
      if (task.id === 'build') {
        renameSync(archiveRoot, artifacts);
        const completed = join(staging, 'build.json');
        writeFileSync(completed, `${JSON.stringify(result, null, 2)}\n`);
        renameSync(completed, resultPath);
      }
      return result;
    },
    () => execute('docker', ['volume', 'rm', '--force', ...volumes]),
    () => rmSync(staging, { recursive: true, force: true }),
  );
}

export function main(argv = process.argv.slice(2)) {
  const { plan, options, attempt, task, inside, preparing, hostChecks, aggregate } = prepareRunner(argv, validatePlan);
  if (hostChecks) {
    const result = produceWorkflowResult(
      options.output,
      { attempt, task: 'host-checks', planDigest: plan.semanticDigest },
      (output) => runHostChecks(plan, output),
    );
    process.stdout.write(`${JSON.stringify({ status: result.status })}\n`);
    return;
  }
  if (aggregate) {
    if (attempt && !process.env.VERIFICATION_RESULTS) {
      throw new TypeError('required workflow job results or attempt are missing');
    }
    const jobs = process.env.VERIFICATION_RESULTS ? JSON.parse(process.env.VERIFICATION_RESULTS) : null;
    if (attempt) {
      const current = JSON.parse(execute(process.execPath, workflowPlanArgs(plan, jobs)));
      if (current.semanticDigest !== plan.semanticDigest) throw new TypeError('workflow source or selection changed');
      if (!plan.tasks.some((task) => task.id === 'build')) acquiredZip(options.artifacts);
      else if (acquiredMetadataDigest(plan, options.artifacts) !== hashFile(join(options.artifacts, 'build.json'))) {
        throw new TypeError('workflow build metadata mismatch');
      }
    }
    const results = aggregateResults(plan, resolve(options.output), resolve(options.artifacts), jobs);
    process.stdout.write(`${JSON.stringify({ status: 'passed', tasks: results.map(({ taskId }) => taskId) })}\n`);
    return;
  }
  const result = inside
    ? insideTask(plan, task, resolve(options.output), resolve(options.artifacts), preparing)
    : produceWorkflowResult(options.output, { attempt, task: task.id, planDigest: plan.semanticDigest }, (output) =>
        runTask(plan, task.id, output, resolve(options.artifacts), options.plan),
      );
  process.stdout.write(`${JSON.stringify({ status: result.status, taskId: task.id })}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
