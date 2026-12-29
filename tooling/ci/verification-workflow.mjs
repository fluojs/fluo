import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkResultFiles, resultInventory } from './verification-files.mjs';
import { executionReports } from './verification-observer.mjs';
import { checkLogOrigins } from './verification-origin.mjs';
import { hasFailure, message, passedCommand, passedResult } from './verification-failure.mjs';

// A broken task checkpoint is kept in place. Only the fallback written for
// this exception in this producer can stand in for it.
const retained = new WeakMap();

export function workflowAttempt(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return undefined;
  const attempt = `${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT}`;
  if (!/^[1-9]\d*:[1-9]\d*$/u.test(attempt) || (env.FLUO_CI_ATTEMPT !== undefined && env.FLUO_CI_ATTEMPT !== attempt)) {
    throw new TypeError('workflow attempt mismatch');
  }
  return attempt;
}

// Use only the explicit output option and the current worker identity before
// validating the plan. Never name a file from an untrusted task or attempt.
export function retainFailure(output, details, error) {
  const id = randomUUID();
  const reason = message(error);
  try {
    mkdirSync(output, { recursive: true });
    writeFileSync(
      join(output, `failure-${id}.json`),
      JSON.stringify({
        ...details,
        failureId: id,
        status: 'failed',
        reason,
        recordedAt: new Date().toISOString(),
      }),
      { flag: 'wx' },
    );
    if (error instanceof Error) retained.set(error, resolve(output));
  } catch (secondary) {
    process.stderr.write(`${reason}\nUnable to retain runner failure: ${String(secondary)}\n`);
  }
}

// A broken checkpoint is secondary evidence, not the worker's exit cause.
// Preserve the bytes in place rather than parsing over the first failure.
export function readProgress(path, expected = {}) {
  if (!existsSync(path)) return {};
  try {
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1) throw new TypeError('invalid task progress file');
    const progress = JSON.parse(readFileSync(path, 'utf8'));
    if (!progress || typeof progress !== 'object' || Array.isArray(progress))
      throw new TypeError('invalid task progress');
    for (const [key, value] of Object.entries(expected)) {
      if (Object.hasOwn(progress, key) && progress[key] !== value) throw new TypeError(`stale task progress: ${key}`);
    }
    return progress;
  } catch (error) {
    return { unreadableProgress: String(error) };
  }
}

export function prepareRunner(argv, validatePlan) {
  const switches = ['--inside', '--prepare', '--aggregate', '--host-checks'];
  const aggregate = argv.includes('--aggregate');
  const hostChecks = argv.includes('--host-checks');
  const inside = argv.includes('--inside');
  const preparing = argv.includes('--prepare');
  const outputIndex = argv.indexOf('--output');
  const target = argv[outputIndex + 1];
  const options = {};
  let step = 'options';
  try {
    const args = argv.filter((option) => !switches.includes(option));
    for (let i = 0; i < args.length; i += 2) {
      const name = args[i].slice(2);
      if (
        !['--plan', '--task', '--output', '--artifacts'].includes(args[i]) ||
        !args[i + 1] ||
        args[i + 1].startsWith('--') ||
        Object.hasOwn(options, name)
      )
        throw new TypeError(`invalid runner option ${args[i]}`);
      options[name] = args[i + 1];
    }
    for (const name of ['plan', 'output', 'artifacts']) {
      if (!options[name]) throw new TypeError(`runner requires --${name}`);
    }
    if (hostChecks && (inside || aggregate || options.task))
      throw new TypeError('host checks cannot select an inside task or aggregate');
    if (aggregate && options.task) throw new TypeError('aggregate cannot select one task');
    if (!aggregate && !hostChecks && !options.task) throw new TypeError('runner requires --task or --aggregate');
    step = 'plan-read';
    const input = JSON.parse(readFileSync(options.plan, 'utf8'));
    step = 'plan-validation';
    const plan = validatePlan(input);
    step = 'attempt';
    const attempt = workflowAttempt();
    if (attempt && plan.attempt !== attempt) throw new TypeError('workflow attempt mismatch');
    step = 'selection';
    const task = plan.tasks.find((item) => item.id === options.task);
    if (options.task && !task) throw new TypeError(`unknown task ID: ${options.task}`);
    return { plan, options, attempt, task, inside, preparing, hostChecks, aggregate };
  } catch (error) {
    // --aggregate only reads existing evidence; it is not a producer.
    if (
      !aggregate &&
      outputIndex >= 0 &&
      outputIndex === argv.lastIndexOf('--output') &&
      target &&
      !target.startsWith('--') &&
      !target.split('/').includes('..') &&
      !['/', process.cwd()].includes(resolve(target))
    ) {
      const pair = `${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
      const task = hostChecks ? 'host-checks' : options.task;
      retainFailure(
        target,
        {
          stage: 'preparation',
          step,
          task: /^[a-z][a-z0-9-]{0,79}$/u.test(task ?? '') ? task : null,
          attempt: /^[1-9]\d*:[1-9]\d*$/u.test(pair) ? pair : null,
        },
        error,
      );
    }
    throw error;
  }
}

// The caller supplies BASE_SHA, PROFILE and the repository variable only to
// the plan job. Verify the independent event and job projections here, then
// replay the frozen inputs (not the verify worker's defaults).
export function workflowPlanArgs(plan, jobs, env = process.env) {
  const ids = plan.tasks.map((task) => task.id);
  const postBuild = ids.filter((id) => id !== 'build' && !id.startsWith('compatibility-'));
  const outputs = {
    'source-sha': plan.source.headSha,
    tasks: JSON.stringify([
      ...postBuild.filter((id) => id === 'react-product'),
      ...postBuild.filter((id) => id !== 'react-product'),
    ]),
    compatibility: JSON.stringify(ids.filter((id) => id.startsWith('compatibility-'))),
    'has-build': String(ids.includes('build')),
    'image-cache-key': `fluo-linux-arm64-${plan.environment.imageKey.slice(7)}`,
    'node-version': plan.environment.lock.node.primary.version,
  };
  if (!isDeepStrictEqual(outputs, jobs?.plan?.outputs)) throw new TypeError('workflow plan outputs mismatch');
  if (ids.includes('build')) {
    const build = jobs.build?.outputs;
    if (
      !/^[1-9]\d*$/u.test(build?.['build-artifact-id']) ||
      !/^[a-f0-9]{64}$/u.test(env.FLUO_ACQUIRED_BUILD_SHA256) ||
      build?.['build-artifact-digest']?.replace(/^sha256:/u, '') !== env.FLUO_ACQUIRED_BUILD_SHA256
    ) {
      throw new TypeError('workflow build outputs mismatch');
    }
  }
  const event = env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event?.pull_request;
  const scheduled = ['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME);
  const release = env.GITHUB_EVENT_NAME === 'push';
  if (
    (env.GITHUB_EVENT_NAME === 'pull_request' && !pr) ||
    (pr && (pr.head?.sha !== plan.source.headSha || pr.base?.sha !== plan.source.baseSha || plan.profile !== 'pr')) ||
    ((scheduled || release) &&
      (plan.profile !== 'extended' ||
        env.GITHUB_SHA !== plan.source.headSha ||
        (release ? event?.before : env.GITHUB_SHA) !== plan.source.baseSha)) ||
    (env.BASE_SHA && env.BASE_SHA !== plan.source.baseSha) ||
    (env.PROFILE && env.PROFILE !== plan.profile)
  ) {
    throw new TypeError('workflow base, source or profile mismatch');
  }
  return [
    'tooling/ci/verify-local.mjs',
    '--plan',
    '--base-ref',
    plan.source.baseSha,
    '--profile',
    plan.profile,
    ...(plan.forceFull ? ['--full'] : []),
  ];
}

// download-artifact merges upload roots. Put each result below a fresh
// producer directory *before* upload, so two attempts or producers cannot
// replace one another by emitting the same relative task/log filenames.
export function produceWorkflowResult(output, binding, produce) {
  const producer = { ...binding, id: randomUUID() };
  const root = binding.attempt ? resolve(output, namespace(producer)) : resolve(output);
  let step = 'source';
  try {
    if (binding.attempt) {
      mkdirSync(output, { recursive: true });
      mkdirSync(root);
    }
    const result = produce(root);
    if (!binding.attempt) return result;
    step = 'publication';
    const files = resultInventory(root);
    checkProducer(root, producer, files);
    writeFileSync(join(root, 'producer.json'), JSON.stringify({ ...producer, files }), { flag: 'wx' });
    return result;
  } catch (error) {
    const recorded = readProgress(join(root, `${binding.task}.json`));
    if (
      retained.get(error) !== root &&
      (recorded.status !== 'failed' ||
        recorded.reason !== message(error) ||
        recorded.planDigest !== binding.planDigest ||
        !recorded.stage ||
        (binding.attempt && recorded.attempt !== binding.attempt))
    ) {
      retainFailure(root, { ...producer, step, stage: step === 'source' ? 'preparation' : 'publication' }, error);
    }
    throw error;
  }
}

function namespace({ attempt, task, id }) {
  return `ci-result-${task}--${attempt.replace(':', '-')}--${id}`;
}

function checkProducer(root, producer, files, commands) {
  const result = JSON.parse(readFileSync(join(root, `${producer.task}.json`)));
  if (
    hasFailure(producer) ||
    producer.stage !== undefined ||
    producer.status !== undefined ||
    !passedResult(result, producer.task) ||
    (result.taskId ?? 'host-checks') !== producer.task ||
    !result.commands.every(passedCommand) ||
    result.attempt !== producer.attempt ||
    result.planDigest !== producer.planDigest ||
    (commands &&
      !isDeepStrictEqual(
        result.commands.map((item) => item.command),
        commands,
      ))
  ) {
    throw new TypeError('workflow task ownership mismatch');
  }
  checkResultFiles(root, [result], files);
  if (commands) {
    // The download inventory authenticated the file digests, not the
    // association between a log and the worker that produced it.
    checkLogOrigins(result);
  } else {
    const task = { id: result.taskId ?? 'host', commands: result.commands.map((item) => item.command) };
    if (!isDeepStrictEqual(executionReports(task, result, root), result.reports)) {
      throw new TypeError('workflow source report mismatch');
    }
  }
}

export function workflowDirectories(plan, output) {
  const expected = new Map([['host-checks', plan.hostChecks], ...plan.tasks.map((task) => [task.id, task.commands])]);
  const producers = new Set();
  const directories = new Map();
  const invalid = () => new TypeError('missing or unexpected workflow task artifacts');
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    const root = join(output, entry.name);
    if (!entry.isDirectory() || !/^ci-result-[a-z0-9-]+--\d+-\d+--[a-f0-9-]{36}$/u.test(entry.name)) throw invalid();
    const producer = JSON.parse(readFileSync(join(root, 'producer.json'), 'utf8'));
    const { task, id, attempt, planDigest } = producer;
    const commands = expected.get(task);
    if (
      attempt !== plan.attempt ||
      planDigest !== plan.semanticDigest ||
      !expected.delete(task) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(id) ||
      entry.name !== namespace(producer) ||
      producers.has(id) ||
      !isDeepStrictEqual(resultInventory(root, true), producer.files)
    )
      throw invalid();
    checkProducer(root, producer, producer.files, commands);
    producers.add(id);
    directories.set(task, root);
  }
  if (expected.size) throw invalid();
  return directories;
}
