import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export function workflowAttempt(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return undefined;
  const attempt = `${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT}`;
  if (!/^[1-9]\d*:[1-9]\d*$/u.test(attempt)
    || env.FLUO_CI_ATTEMPT !== undefined && env.FLUO_CI_ATTEMPT !== attempt) {
    throw new TypeError('workflow attempt mismatch');
  }
  return attempt;
}

// The caller supplies BASE_SHA, PROFILE and the repository variable only to
// the plan job. Verify the independent event and job projections here, then
// replay the frozen inputs (not the verify worker's defaults).
export function workflowPlanArgs(plan, jobs, env = process.env) {
  const ids = plan.tasks.map(task => task.id);
  const postBuild = ids.filter(id => id !== 'build' && !id.startsWith('compatibility-'));
  const outputs = {
    'source-sha': plan.source.headSha,
    tasks: JSON.stringify([...postBuild.filter(id => id === 'react-product'), ...postBuild.filter(id => id !== 'react-product')]),
    compatibility: JSON.stringify(ids.filter(id => id.startsWith('compatibility-'))),
    'has-build': String(ids.includes('build')),
    'image-cache-key': `fluo-linux-arm64-${plan.environment.imageKey.slice(7)}`,
    'node-version': plan.environment.lock.node.primary.version,
  };
  if (!isDeepStrictEqual(outputs, jobs?.plan?.outputs)) throw new TypeError('workflow plan outputs mismatch');
  if (ids.includes('build')) {
    const build = jobs.build?.outputs;
    if (!/^[1-9]\d*$/u.test(build?.['build-artifact-id'])
      || !/^[a-f0-9]{64}$/u.test(env.FLUO_ACQUIRED_BUILD_SHA256)
      || build?.['build-artifact-digest']?.replace(/^sha256:/u, '') !== env.FLUO_ACQUIRED_BUILD_SHA256) {
      throw new TypeError('workflow build outputs mismatch');
    }
  }
  const event = env.GITHUB_EVENT_PATH && JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event?.pull_request;
  const scheduled = ['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME);
  const release = env.GITHUB_EVENT_NAME === 'push';
  if (env.GITHUB_EVENT_NAME === 'pull_request' && !pr
    || pr && (pr.head?.sha !== plan.source.headSha || pr.base?.sha !== plan.source.baseSha || plan.profile !== 'pr')
    || (scheduled || release) && (plan.profile !== 'extended' || env.GITHUB_SHA !== plan.source.headSha
      || (release ? event?.before : env.GITHUB_SHA) !== plan.source.baseSha)
    || env.BASE_SHA && env.BASE_SHA !== plan.source.baseSha || env.PROFILE && env.PROFILE !== plan.profile) {
    throw new TypeError('workflow base, source or profile mismatch');
  }
  return ['tooling/ci/verify-local.mjs', '--plan', '--base-ref', plan.source.baseSha,
    '--profile', plan.profile, ...(plan.forceFull ? ['--full'] : [])];
}

// download-artifact merges upload roots. Put each result below a fresh
// producer directory *before* upload, so two attempts or producers cannot
// replace one another by emitting the same relative task/log filenames.
export function produceWorkflowResult(output, binding, produce) {
  if (!binding.attempt) return produce(resolve(output));
  const producer = { ...binding, id: randomUUID() };
  const root = resolve(output, namespace(producer));
  mkdirSync(output, { recursive: true });
  mkdirSync(root);
  try {
    const result = produce(root);
    const files = inventory(root);
    writeFileSync(join(root, 'producer.json'), JSON.stringify({ ...producer, files }), { flag: 'wx' });
    return result;
  } catch (error) {
    writeFileSync(join(root, 'failure.json'), JSON.stringify({ ...producer, reason: String(error) }), { flag: 'wx' });
    throw error;
  }
}

function inventory(root) {
  const files = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile()) throw new TypeError('unexpected workflow task artifacts');
    if (path === join(root, 'producer.json')) continue;
    files.push([path.slice(root.length + 1), createHash('sha256').update(readFileSync(path)).digest('hex')]);
  }
  return files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

function namespace({ attempt, task, id }) {
  return `ci-result-${task}--${attempt.replace(':', '-')}--${id}`;
}

function ownedFiles(root, producer, commands) {
  const resultFile = `${producer.task}.json`;
  const result = JSON.parse(readFileSync(join(root, resultFile)));
  const expected = new Map([[resultFile, null]]);
  for (const file of [...result.logs, ...result.reports, ...result.diagnostics ?? []]) {
    if (expected.has(file.path)) return false;
    expected.set(file.path, file.digest);
  }
  // Runner-regression traces are separately retained diagnostics, not
  // accepted as a substitute for any mandatory receipt or report.
  const traces = commands.flatMap(({ env }) => env?.FLUO_BACKGROUND_EVIDENCE?.startsWith('/evidence/')
    ? [`${env.FLUO_BACKGROUND_EVIDENCE.slice('/evidence/'.length)}/`] : []);
  for (const [path, digest] of producer.files) {
    if (traces.some(prefix => path.startsWith(prefix))) continue;
    if (path !== resultFile && expected.get(path) !== digest || !expected.delete(path)) return false;
  }
  return !expected.size;
}

export function workflowDirectories(plan, output) {
  const expected = new Map([['host-checks', plan.hostChecks], ...plan.tasks.map(task => [task.id, task.commands])]);
  const producers = new Set();
  const directories = new Map();
  const invalid = () => new TypeError('missing or unexpected workflow task artifacts');
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    const root = join(output, entry.name);
    if (!entry.isDirectory() || !/^ci-result-[a-z0-9-]+--\d+-\d+--[a-f0-9-]{36}$/u.test(entry.name)) throw invalid();
    const producer = JSON.parse(readFileSync(join(root, 'producer.json'), 'utf8'));
    const { task, id, attempt, planDigest } = producer;
    const commands = expected.get(task);
    if (attempt !== plan.attempt || planDigest !== plan.semanticDigest || !expected.delete(task)
      || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(id)
      || entry.name !== namespace(producer) || producers.has(id)
      || !isDeepStrictEqual(inventory(root), producer.files) || !ownedFiles(root, producer, commands)) throw invalid();
    producers.add(id);
    directories.set(task, root);
  }
  if (expected.size) throw invalid();
  return directories;
}
