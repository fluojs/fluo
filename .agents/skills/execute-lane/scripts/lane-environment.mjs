import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { dispatchCapacity } from './dispatch-budget.mjs';

const blocked = message => Object.assign(new TypeError(`dev-env: ${message}`), {
  name: 'WorkflowPreparationError', kind: 'input-preparation', fix_back_eligible: false,
});
const captureLimit = 16 * 1024 * 1024;

function executable() {
  const path = process.env.FLUO_DEV_BIN ?? resolve(homedir(), '.local/bin/dev');
  try {
    if (isAbsolute(path) && statSync(path).isFile()) {
      accessSync(path, constants.X_OK);
      return realpathSync(path);
    }
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
  }
  throw blocked('install the trusted dev-env CLI with bin/dev setup or set FLUO_DEV_BIN to its absolute path');
}

export function requirements(contract) {
  const tasks = new Set(['base']);
  const artifacts = new Set();
  for (const item of contract?.validation_requirements ?? []) {
    if (item.kind !== 'local') continue;
    const command = item.command;
    const tools = item.prerequisites.tools.map(tool => tool.name);
    if (/\b(?:verify:release-readiness|verify:local)\b/u.test(command)) tasks.add('release');
    if (tools.includes('docker') || /\bdocker\b/u.test(command)) tasks.add('container');
    if (/\b(?:redis|cache-manager|--project\s+packages)\b|--project[= ]packages|pnpm test(?:\s|$)/iu.test(command)) tasks.add('redis');
    if (tools.some(t => ['chrome', 'chromium'].includes(t)) ||
      /\b(?:playwright|chrome|browser|e2e|sandbox:matrix)\b/iu.test(command)) tasks.add('browser');
    if (tools.includes('pnpm') || /\b(?:pnpm|vitest|tsc|biome)\b/u.test(command)) tasks.add('build');
    for (const { path } of item.prerequisites.artifacts) {
      if (/(^|\/)(dist|generated)(\/|$)/u.test(path)) {
        artifacts.add(path);
        tasks.add('build');
      }
      if (/(^|\/)node_modules(\/|$)/u.test(path)) tasks.add('build');
    }
  }
  return { tasks: [...tasks], artifacts: [...artifacts], declared: Array.isArray(contract?.validation_requirements) };
}

export function isRecoveryProbe(decision) {
  return decision.action === 'blocked' && decision.reason === 'implementation-recovery-pending' &&
    ['open', 'bound', 'incomplete'].includes(decision.stage);
}

export function stageGuide(entry, decision, platform = process.platform) {
  const stage = decision.action;
  const docs = new Set();
  const stageDoc = name => docs.add(`.agents/skills/${name}/SKILL.md`);
  const ref = name => docs.add(`.agents/skills/execute-lane/references/${name}.md`);
  if (['implement', 'fix-back', 'preflight', 'review'].includes(stage)) {
    stageDoc(stage === 'preflight' ? 'issue-preflight' : stage === 'review' ? 'review-head' : 'issue-implement');
    ref('operations-stage-preparation');
    ref('environment');
    if (stage !== 'preflight') ref('operations-focused-verification');
    if (stage === 'fix-back') ref('operations-fix-back-evidence');
    if (platform === 'linux' && ['implement', 'fix-back'].includes(stage)) ref('operations-managed-execution');
  } else if (['create-pr', 'push'].includes(stage)) stageDoc('sync-pr');
  else if (stage === 'verify-local') stageDoc('verify-local');
  else if (stage === 'done') ref('retrospective');
  else ref('operations-decision-recovery');
  if (entry.independent_attempts) ref('independent-attempt');
  if (decision.retry || entry.retry_recovery?.active) ref('retry-budget');
  const recovering = isRecoveryProbe(decision);
  if (decision.reason === 'implementation-recovery-pending') {
    ref('operations-implementation-recovery');
    if (recovering) ref('environment');
  }
  if (decision.reason?.startsWith('known-baseline')) ref('known-baseline');
  if (decision.overlaps || ['wait-generated-integration', 'wait-preflight-overlap', 'resolve-conflict'].includes(stage)) ref('integration');
  // Only derive commands after the planner accepted the current policy.
  const useContract = ['implement', 'fix-back', 'review', 'verify-local'].includes(stage);
  const capacity = dispatchCapacity(entry.issue, decision);
  if (capacity) ref('dispatch-budget');
  return { references: [...docs], ...(capacity ? { capacity } : {}), environment: recovering ? { mode: 'recovery-probe' }
    : requirements(useContract ? entry.facts?.preflight?.value : null) };
}

export function ensureEnvironment(root, tasks, { prepare = false, build = false, probe = false, captureStderr } = {}) {
  const cwd = realpathSync(root);
  if (probe && (prepare || build)) throw blocked('recovery probes cannot prepare or build');
  const action = probe ? 'capabilities' : 'ensure';
  const argv = [action, '--root', cwd, '--task', tasks.join(','), '--json', '--fresh'];
  if (prepare) argv.push('--prepare');
  if (build) argv.push('--build');
  const result = spawnSync(executable(), argv, { cwd, encoding: 'utf8',
    stdio: ['ignore', 'pipe', captureStderr ? 'pipe' : 'inherit'],
    ...(captureStderr ? { maxBuffer: captureLimit } : {}) });
  if (result.stderr) captureStderr?.(result.stderr);
  let report;
  try { report = JSON.parse(result.stdout); }
  catch { throw blocked('missing v1 JSON response; update the installed dev-env CLI'); }
  if (result.error || result.status !== 0 || report?.version !== 1 || report.action !== action ||
      report.ready !== true || report.root !== cwd || report.project !== 'fluo' ||
      !Array.isArray(report.checks) || !report.checks.length ||
      !report.checks.every(row => ['pass', 'warn'].includes(row?.status)) ||
      JSON.stringify(report.tasks) !== JSON.stringify(tasks)) {
    const failed = Array.isArray(report?.checks) ? report.checks.filter(row => row?.status === 'fail').map(row => row.name) : [];
    throw blocked(`environment not ready (${failed.join(', ') || 'incompatible response'}); run dev doctor --root ${cwd} --task ${tasks.join(',')}`);
  }
  return report;
}

export function validateEnvironmentCheckout(root, entry, obs, prepare, frozen = false) {
  const cwd = obs.worktree;
  const gitBytes = (path, ...args) => execFileSync('git',
    ['--no-optional-locks', ...(frozen ? ['--no-replace-objects'] : []), '-C', path, ...args],
    { stdio: ['ignore', 'pipe', 'pipe'], ...(frozen ? { maxBuffer: 64 * 1024 * 1024 } : {}) });
  const git = (path, ...args) => gitBytes(path, ...args).toString('utf8').trim();
  const common = path => realpathSync(git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  if (!cwd || !new RegExp(`^issue-${entry.issue}(?:-[a-z0-9]+)*$`, 'u').test(entry.branch) ||
      realpathSync(cwd) !== resolve(realpathSync(root), '.worktrees', entry.branch) ||
      common(cwd) !== common(root) || git(cwd, 'branch', '--show-current') !== entry.branch ||
      git(cwd, 'rev-parse', 'HEAD') !== obs.headSha ||
      (prepare && git(cwd, 'status', '--porcelain', ...(frozen ? ['--untracked-files=all'] : [])))) {
    throw blocked('expected an unchanged, assigned checkout; preserve dirty work and re-plan');
  }
  if (frozen) {
    const index = gitBytes(cwd, 'ls-files', '-v', '-z').toString('utf8').split('\0').filter(Boolean);
    if (!index.every(path => path.startsWith('H '))) {
      throw blocked('frozen install requires an index without hidden tracked entries');
    }
    const lock = resolve(cwd, 'pnpm-lock.yaml');
    const headLock = /^100644 blob ([0-9a-f]+)\tpnpm-lock\.yaml$/u
      .exec(git(cwd, 'ls-tree', obs.headSha, '--', 'pnpm-lock.yaml'));
    if (!headLock ||
        !existsSync(lock) || realpathSync(lock) !== lock || !statSync(lock).isFile()) {
      throw blocked('frozen install requires a tracked regular pnpm-lock.yaml in the assigned checkout');
    }
    if (!readFileSync(lock).equals(gitBytes(cwd, 'cat-file', 'blob', headLock[1]))) {
      throw blocked('frozen install requires pnpm-lock.yaml bytes to match HEAD');
    }
    const devPath = relative(resolve(realpathSync(root), '.worktrees'), executable());
    if (devPath === '' || (devPath !== '..' && !devPath.startsWith(`..${sep}`) && !isAbsolute(devPath))) {
      throw blocked('use the trusted dev-env CLI outside candidate worktrees');
    }
  }
}

export function captureFrozenInstall(cwd, headSha, contractSha) {
  const argv = [executable(), 'prepare', '--root', cwd];
  const started = performance.now();
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: captureLimit,
  });
  return { argv, cwd, head_sha: headSha, contract_sha256: contractSha,
    duration_ms: Math.round(performance.now() - started), exit_code: result.status, signal: result.signal,
    complete: !result.error && (result.status !== null || result.signal !== null),
    capture_error: result.error?.code ?? null, stdout: result.stdout, stderr: result.stderr };
}

export function ensureCheckout(root, entry, obs, prepare, { probe = false, captureStderr } = {}) {
  const cwd = obs.worktree;
  const validate = () => validateEnvironmentCheckout(root, entry, obs, prepare);
  validate();
  const { tasks, artifacts } = requirements(obs.preflight);
  const install = prepare && tasks.some(task => ['build', 'release', 'redis', 'browser'].includes(task));
  const build = install && artifacts.some(path => !existsSync(resolve(cwd, path)));
  // The toolchain check runs repository code. Never run it in unfinished worker edits.
  const report = ensureEnvironment(probe ? root : cwd, tasks, { prepare: install, build, probe, captureStderr });
  validate();
  if (prepare && artifacts.some(path => !existsSync(resolve(cwd, path)))) throw blocked('required build outputs still missing');
  return report;
}

// Wrap the trusted producer, not its workload. The supervisor still receives
// the exact native argv, owns fd 3, and captures command status and streams.
export function executionPrefix(root, contract) {
  const { tasks } = requirements(contract);
  return [executable(), 'exec', '--root', realpathSync(root), '--task', tasks.join(','), '--'];
}

export function executeWithEnvironment(root, contract, cli, args) {
  const [dev, ...prefix] = executionPrefix(root, contract);
  const result = spawnSync(dev, [...prefix, process.execPath, cli, ...args], { cwd: root, stdio: 'inherit' });
  if (result.error || result.signal) throw blocked('producer execution interrupted; observe before retrying');
  return result.status;
}
