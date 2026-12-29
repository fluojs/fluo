#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildVerificationPlan,
  digest,
  laneReviewKey,
  matchesLaneReview,
  readVerificationManifest,
  receiptMatchesPlan,
  validateReceiptOriginals,
} from './local-verification.mjs';
import { prepareVerificationEnvironment } from './verification-environment.mjs';
import { message, runStage, subsequent, termination } from './verification-failure.mjs';
import { receiptFiles } from './verification-files.mjs';
import { hostLaunchSource } from './verification-origin.mjs';
import {
  aggregateResults,
  recordHostLaunch,
  runLaunchedHostChecks,
  validateTaskResult,
} from './verification-runner.mjs';
import { executeVerificationTasks, verificationConcurrency } from './verification-scheduler.mjs';
import { fullVerificationRequested } from './detect-pr-verification-scope.mjs';
import { retainFailure, workflowAttempt } from './verification-workflow.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const rawText = (root, executable, argv) => {
  const result = spawnSync(executable, argv, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const exit = termination(result);
  if (exit !== undefined)
    throw new Error(`${executable} ${argv.join(' ')} failed: ${exit}\n${result.stderr ?? ''}`.trimEnd());
  return result.stdout;
};
const text = (root, executable, argv) => rawText(root, executable, argv).trim();
const time = () => new Date().toISOString();

export function parseArgs(argv) {
  const options = { baseRef: 'origin/main', plan: false, profile: 'pr' };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--plan') options.plan = true;
    else if (value === '--full') options.forceFull = true;
    else if (value === '--lane-review') {
      if (options.laneReview || !argv[index + 1]) throw new TypeError('--lane-review requires one acceptance file');
      options.laneReview = argv[++index];
    } else if (value === '--base-ref') {
      const baseRef = argv[index + 1];
      if (!baseRef) throw new TypeError('--base-ref requires a value');
      options.baseRef = baseRef;
      index += 1;
    } else if (value === '--help') options.help = true;
    else if (value === '--concurrency') {
      options.concurrency = argv[++index];
      verificationConcurrency(options.concurrency, 1);
    } else if (value === '--profile') {
      if (!['pr', 'extended'].includes(argv[index + 1])) throw new TypeError('--profile requires pr or extended');
      options.profile = argv[++index];
    } else throw new TypeError(`unknown option: ${value}`);
  }
  return options;
}

export function collectIdentity(root, baseRef) {
  const headSha = text(root, 'git', ['rev-parse', 'HEAD']);
  const mergeBase = text(root, 'git', ['merge-base', 'HEAD', baseRef]);
  const changedFiles = rawText(root, 'git', ['diff', '--name-only', '--no-renames', '-z', `${mergeBase}...HEAD`])
    .split('\0')
    .filter(Boolean)
    .sort();
  const diff = rawText(root, 'git', ['diff', '--binary', `${mergeBase}...HEAD`]);
  const status = rawText(root, 'git', ['status', '--porcelain=v1', '--untracked-files=all', '-z']);
  return {
    baseRef,
    baseSha: text(root, 'git', ['rev-parse', baseRef]),
    changedFiles,
    changedFilesDigest: digest(changedFiles.join('\n')),
    clean: status.length === 0,
    diffDigest: digest(diff),
    headSha,
    mergeBase,
    root,
    treeSha: text(root, 'git', ['rev-parse', 'HEAD^{tree}']),
    worktreeStatusDigest: digest(status),
  };
}

function writeReceipt(root, receipt, evidenceRoot) {
  const path = receipt.laneReview
    ? resolve(evidenceRoot, 'receipt.json')
    : resolve(root, '.omo/verification', `${receipt.identity.headSha}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`, { flag: receipt.laneReview ? 'wx' : 'w' });
  return path;
}

function sameIdentity(left, right) {
  return [
    'baseRef',
    'baseSha',
    'changedFilesDigest',
    'clean',
    'diffDigest',
    'headSha',
    'mergeBase',
    'root',
    'treeSha',
    'worktreeStatusDigest',
  ].every((key) => left[key] === right[key]);
}

function usage() {
  return [
    'Usage: pnpm verify:local [--plan] [--base-ref <sha>] [--profile pr|extended] [--concurrency <positive integer>] [--lane-review <file>]',
    '',
    'Runs the exact-head local verification plan and writes a receipt under .omo/verification.',
    '--plan prints the command plan only and never writes a passing receipt.',
  ].join('\n');
}

function runTaskProcess(task, planPath, output, artifactsRoot, root) {
  return new Promise((resolveTask, reject) => {
    const child = spawn(
      process.execPath,
      [
        resolve(root, 'tooling/ci/verification-runner.mjs'),
        '--plan',
        planPath,
        '--task',
        task.id,
        '--output',
        output,
        '--artifacts',
        artifactsRoot,
      ],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let diagnostics = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        diagnostics = (diagnostics + chunk.toString()).slice(-4_000);
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0 && signal === null) resolveTask();
      else
        reject(
          new Error(`runner exited ${code ?? 'without exit code'}${signal ? ` (${signal})` : ''}: ${diagnostics}`),
        );
    });
  });
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const laneReview = options.laneReview ? JSON.parse(readFileSync(options.laneReview, 'utf8')) : undefined;
  const startedAt = time();
  const root = text(dirname(scriptPath), 'git', ['rev-parse', '--show-toplevel']);
  const identity = collectIdentity(root, options.baseRef);
  if (laneReview !== undefined && (options.profile !== 'pr' || !matchesLaneReview(laneReview, identity, startedAt))) {
    throw new TypeError('invalid lane review for this launch');
  }
  const attempt = workflowAttempt() ?? randomUUID();
  const evidenceRoot = resolve(
    root,
    '.omo/verification/ci-parity/runner',
    `${identity.headSha}-${laneReview ? laneReviewKey(laneReview) : randomUUID()}`,
  );
  // Preparation can retain failure evidence, so claim the run before planning.
  if (laneReview && !options.plan) {
    mkdirSync(dirname(evidenceRoot), { recursive: true });
    mkdirSync(evidenceRoot);
  }
  let plan;
  try {
    plan = buildVerificationPlan({
      changedFiles: identity.changedFiles,
      identity,
      manifest: readVerificationManifest(),
      profile: options.profile,
      root,
      forceFull: options.forceFull === true || fullVerificationRequested(),
    });
    plan.attempt = attempt;
  } catch (error) {
    // A v2 receipt requires an actual plan and environment, even on failure.
    if (!options.plan)
      retainFailure(evidenceRoot, { stage: 'preparation', step: 'plan', attempt, startedAt, identity }, error);
    throw error;
  }
  if (options.plan) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return;
  }
  if (!identity.clean) throw new TypeError('canonical verification requires a clean frozen worktree');
  const output = resolve(evidenceRoot, 'results');
  const artifactsRoot = resolve(evidenceRoot, 'artifacts');
  const planPath = resolve(evidenceRoot, 'plan.json');
  let failure;
  let hostChecks = null;
  let taskResults = [];
  const stages = [];
  try {
    const launch = recordHostLaunch(plan, output, startedAt, laneReview);
    plan.launchDigest = hostLaunchSource(launch).reference.digest;
    mkdirSync(artifactsRoot, { recursive: true });
    writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
    hostChecks = await runStage(stages, 'host', () =>
      runLaunchedHostChecks(plan, launch, { output, sourceRoot: root }),
    );
    const { imageId, concurrency } = await runStage(stages, 'environment', () => {
      const { imageKey, imageId } = prepareVerificationEnvironment();
      if (imageKey !== plan.environment.imageKey) throw new TypeError('built image differs from frozen plan');
      const resources =
        options.concurrency === undefined
          ? JSON.parse(text(root, 'docker', ['info', '--format', '{"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}}}']))
          : undefined;
      return { imageId, concurrency: verificationConcurrency(options.concurrency, plan.tasks.length, resources) };
    });
    await executeVerificationTasks(plan.tasks, concurrency, (task) =>
      runStage(stages, task.id, async () => {
        if (!sameIdentity(identity, collectIdentity(root, options.baseRef)))
          throw new TypeError('host identity changed before task');
        await runTaskProcess(task, planPath, output, artifactsRoot, root);
        const result = validateTaskResult(
          plan,
          task,
          JSON.parse(readFileSync(resolve(output, `${task.id}.json`), 'utf8')),
          output,
          artifactsRoot,
        );
        if (result.imageId !== imageId) throw new TypeError('selected image changed during task');
        if (!sameIdentity(identity, collectIdentity(root, options.baseRef)))
          throw new TypeError('host identity changed after task');
      }),
    );
    taskResults = await runStage(stages, 'aggregate', () => aggregateResults(plan, output, artifactsRoot, null, root));
  } catch (error) {
    if (!stages.length) stages.push({ id: 'preparation', status: 'failed', reason: message(error) });
    failure = error;
  }
  let finalIdentity;
  let finalization;
  const fail = (error) => {
    finalization = subsequent(finalization, error);
    failure = subsequent(failure, error);
  };
  try {
    finalIdentity = collectIdentity(root, options.baseRef);
    if (!sameIdentity(identity, finalIdentity)) fail(new Error('host source identity changed during verification'));
  } catch (error) {
    fail(error);
  }
  const results = hostChecks ? [...taskResults, hostChecks] : taskResults;
  const logs = receiptFiles(
    root,
    {
      directory: output,
      partial: Boolean(failure),
      expected: results.flatMap((result) => [
        ...[...result.logs, ...result.reports].map((log) => resolve(output, log.path)),
        resolve(output, `${result.taskId ?? 'host-checks'}.json`),
      ]),
    },
    fail,
  );
  const artifacts = receiptFiles(
    root,
    {
      directory: artifactsRoot,
      partial: Boolean(failure),
      expected: taskResults.flatMap((result) => result.artifacts.map((file) => resolve(artifactsRoot, file.path))),
    },
    fail,
  );
  const receipt = {
    attempt: plan.attempt,
    ...(laneReview === undefined ? {} : { laneReview }),
    stages,
    artifacts,
    capabilityTasks: plan.capabilityTasks,
    completedAt: time(),
    environment: { imageKey: plan.environment.imageKey, lock: plan.environment.lock },
    environmentLockDigest: plan.environment.lockDigest,
    hostChecks,
    identity,
    imageIdentity: { key: plan.environment.imageKey, id: taskResults[0]?.imageId ?? null },
    logs,
    manifestDigest: plan.manifestDigest,
    planDigest: plan.semanticDigest,
    profile: plan.profile,
    source: plan.source,
    forceFull: plan.forceFull,
    startedAt,
    status: failure ? 'failed' : 'passed',
    taskResults,
    version: 2,
  };
  try {
    if (!failure) {
      if (!receiptMatchesPlan(receipt, finalIdentity, plan))
        throw new Error('receipt did not match the frozen verification plan');
      const originals = validateReceiptOriginals(receipt, root);
      if (!originals.valid) throw new Error(originals.reason);
    }
  } catch (error) {
    fail(error);
  }
  if (finalization) stages.push({ id: 'finalization', status: 'failed', reason: message(finalization) });
  if (failure) {
    receipt.status = 'failed';
    receipt.reason = message(failure);
    for (const stage of stages) {
      const id = stage.id === 'host' ? 'host-checks' : stage.id;
      const evidence = logs.find((file) => file.path === relative(root, resolve(output, `${id}.json`)));
      if (evidence) stage.evidence = evidence.path;
    }
  }
  let path;
  try {
    path = writeReceipt(root, receipt, evidenceRoot);
  } catch (error) {
    const cause = subsequent(failure, error);
    retainFailure(
      evidenceRoot,
      {
        attempt,
        startedAt,
        ...plan.source,
        planDigest: plan.semanticDigest,
        stage: 'finalization',
        step: 'receipt',
        stages,
      },
      cause,
    );
    throw new Error(`${attempt} (${startedAt}): ${message(cause)}`, { cause });
  }
  process.stdout.write(`${JSON.stringify({ path, status: receipt.status }, null, 2)}\n`);
  if (receipt.status !== 'passed') process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
