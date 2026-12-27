#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildVerificationPlan,
  digest,
  readVerificationManifest,
  receiptMatchesPlan,
} from './local-verification.mjs';
import { prepareVerificationEnvironment } from './verification-environment.mjs';
import { aggregateResults, recordHostLaunch, runLaunchedHostChecks, validateTaskResult } from './verification-runner.mjs';
import { executeVerificationTasks, verificationConcurrency } from './verification-scheduler.mjs';
import { fullVerificationRequested } from './detect-pr-verification-scope.mjs';
import { workflowAttempt } from './verification-workflow.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const run = (root, executable, argv) => spawnSync(executable, argv, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const text = (root, executable, argv) => {
  const result = run(root, executable, argv);
  if (result.status !== 0) throw new Error(`${executable} ${argv.join(' ')} failed`);
  return result.stdout.trim();
};
const rawText = (root, executable, argv) => {
  const result = run(root, executable, argv);
  if (result.status !== 0) throw new Error(`${executable} ${argv.join(' ')} failed`);
  return result.stdout;
};
const time = () => new Date().toISOString();

export function parseArgs(argv) {
  const options = { baseRef: 'origin/main', plan: false, profile: 'pr' };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--plan') options.plan = true;
    else if (value === '--full') options.forceFull = true;
    else if (value === '--base-ref') {
      const baseRef = argv[index + 1];
      if (!baseRef) throw new TypeError('--base-ref requires a value');
      options.baseRef = baseRef;
      index += 1;
    } else if (value === '--help') options.help = true;
    else if (value === '--concurrency') {
      options.concurrency = argv[++index];
      verificationConcurrency(options.concurrency, 1);
    }
    else if (value === '--profile') {
      if (!['pr', 'extended'].includes(argv[index + 1])) throw new TypeError('--profile requires pr or extended');
      options.profile = argv[++index];
    }
    else throw new TypeError(`unknown option: ${value}`);
  }
  return options;
}

export function collectIdentity(root, baseRef) {
  const headSha = text(root, 'git', ['rev-parse', 'HEAD']);
  const mergeBase = text(root, 'git', ['merge-base', 'HEAD', baseRef]);
  const changedFiles = rawText(root, 'git', ['diff', '--name-only', '--no-renames', '-z', `${mergeBase}...HEAD`])
    .split('\0').filter(Boolean).sort();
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

function writeReceipt(root, receipt) {
  const path = resolve(root, '.omo/verification', `${receipt.identity.headSha}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`);
  return path;
}

function sameIdentity(left, right) {
  return ['baseRef', 'baseSha', 'changedFilesDigest', 'clean', 'diffDigest', 'headSha', 'mergeBase', 'root', 'treeSha', 'worktreeStatusDigest']
    .every((key) => left[key] === right[key]);
}

function usage() {
  return [
    'Usage: pnpm verify:local [--plan] [--base-ref <sha>] [--profile pr|extended] [--concurrency <positive integer>]',
    '',
    'Runs the exact-head local verification plan and writes a receipt under .omo/verification.',
    '--plan prints the command plan only and never writes a passing receipt.',
  ].join('\n');
}

function runTaskProcess(task, planPath, output, artifactsRoot, root) {
  return new Promise((resolveTask, reject) => {
    const child = spawn(process.execPath, [
      resolve(root, 'tooling/ci/verification-runner.mjs'),
      '--plan', planPath, '--task', task.id, '--output', output, '--artifacts', artifactsRoot,
    ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let diagnostics = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk.toString()).slice(-4_000); });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0 && signal === null) resolveTask();
      else reject(new Error(`runner exited ${code ?? 'without exit code'}${signal ? ` (${signal})` : ''}: ${diagnostics}`));
    });
  });
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const startedAt = time();
  const root = text(dirname(scriptPath), 'git', ['rev-parse', '--show-toplevel']);
  const identity = collectIdentity(root, options.baseRef);
  const plan = buildVerificationPlan({
    changedFiles: identity.changedFiles,
    identity,
    manifest: readVerificationManifest(),
    profile: options.profile,
    root,
    forceFull: options.forceFull === true || fullVerificationRequested(),
  });
  plan.attempt = workflowAttempt() ?? randomUUID();
  if (options.plan) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return;
  }
  if (!identity.clean) throw new TypeError('canonical verification requires a clean frozen worktree');
  const evidenceRoot = resolve(root, '.omo/verification/ci-parity/runner',
    `${identity.headSha}-${randomUUID()}`);
  const output = resolve(evidenceRoot, 'results');
  const artifactsRoot = resolve(evidenceRoot, 'artifacts');
  const launch = recordHostLaunch(plan, output, startedAt);
  mkdirSync(artifactsRoot, { recursive: true });
  const planPath = resolve(evidenceRoot, 'plan.json');
  writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
  let reason = null;
  let hostChecks = null;
  const stages = [];
  const begin = id => {
    const stage = { id, status: 'running' };
    stages.push(stage);
    return stage;
  };
  const host = begin('host');
  try { hostChecks = runLaunchedHostChecks(plan, launch, { output, sourceRoot: root }); }
  catch (error) { reason = `host integration: ${error instanceof Error ? error.message : String(error)}`; }
  host.status = reason ? 'failed' : 'passed';
  if (!reason) {
    const preparation = begin('environment');
    try {
      const prepared = prepareVerificationEnvironment();
      if (prepared.imageKey !== plan.environment.imageKey) throw new TypeError('built image differs from frozen plan');
      const resources = options.concurrency === undefined
        ? JSON.parse(text(root, 'docker', ['info', '--format', '{"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}}}']))
        : undefined;
      const concurrency = verificationConcurrency(options.concurrency, plan.tasks.length, resources);
      preparation.status = 'passed';
      await executeVerificationTasks(plan.tasks, concurrency, async (task) => {
        const stage = begin(task.id);
        try {
          if (!sameIdentity(identity, collectIdentity(root, options.baseRef))) throw new TypeError('host identity changed before task');
          await runTaskProcess(task, planPath, output, artifactsRoot, root);
          const result = validateTaskResult(plan, task, JSON.parse(readFileSync(resolve(output, `${task.id}.json`), 'utf8')),
            output, artifactsRoot);
          if (result.imageId !== prepared.imageId) throw new TypeError('selected image changed during task');
          if (!sameIdentity(identity, collectIdentity(root, options.baseRef))) throw new TypeError('host identity changed after task');
          stage.status = 'passed';
        } catch (error) {
          stage.status = 'failed';
          stage.reason = error instanceof Error ? error.message : String(error);
          throw error;
        }
      });
    } catch (error) {
      if (preparation.status === 'running') preparation.status = 'failed';
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  let taskResults = [];
  if (!reason) {
    const aggregate = begin('aggregate');
    try { taskResults = aggregateResults(plan, output, artifactsRoot, null, root); }
    catch (error) { reason = error instanceof Error ? error.message : String(error); }
    aggregate.status = reason ? 'failed' : 'passed';
  }
  const finalIdentity = collectIdentity(root, options.baseRef);
  if (!sameIdentity(identity, finalIdentity)) reason ??= 'host source identity changed during verification';
  const files = (items) => items.map((path) => ({ path: relative(root, path), digest: digest(readFileSync(path)) }));
  const logs = taskResults.flatMap(result => [...result.logs, ...result.reports].map(log => resolve(output, log.path)));
  if (reason) {
    for (const id of ['host-checks', ...plan.tasks.map(task => task.id)]) {
      if (id === 'host-checks' && hostChecks) continue;
      const file = resolve(output, `${id}.json`);
      if (!existsSync(file)) continue;
      logs.push(file);
      const stage = stages.find(item => item.id === (id === 'host-checks' ? 'host' : id));
      if (stage) stage.evidence = relative(root, file);
    }
  }
  logs.push(...taskResults.map((result) => resolve(output, `${result.taskId}.json`)));
  if (hostChecks) {
    logs.push(...[...hostChecks.logs, ...hostChecks.reports].map((log) => resolve(output, log.path)), resolve(output, 'host-checks.json'));
  }
  const artifacts = taskResults.flatMap((result) => result.artifacts.map((file) => resolve(artifactsRoot, file.path)));
  const receipt = {
    attempt: plan.attempt,
    stages,
    artifacts: files(artifacts),
    capabilityTasks: plan.capabilityTasks,
    completedAt: time(),
    environment: { imageKey: plan.environment.imageKey, lock: plan.environment.lock },
    environmentLockDigest: plan.environment.lockDigest,
    hostChecks,
    identity,
    imageIdentity: { key: plan.environment.imageKey, id: taskResults[0]?.imageId ?? null },
    logs: files(logs),
    manifestDigest: plan.manifestDigest,
    planDigest: plan.semanticDigest,
    profile: plan.profile,
    source: plan.source,
    forceFull: plan.forceFull,
    startedAt: launch.startedAt,
    status: reason ? 'failed' : 'passed',
    taskResults,
    version: 2,
  };
  if (receipt.status === 'passed' && !receiptMatchesPlan(receipt, finalIdentity, plan)) {
    receipt.status = 'failed';
    reason = 'receipt did not match the frozen verification plan';
  }
  if (reason) receipt.reason = reason;
  const path = writeReceipt(root, receipt);
  process.stdout.write(`${JSON.stringify({ path, status: receipt.status }, null, 2)}\n`);
  if (receipt.status !== 'passed') process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
