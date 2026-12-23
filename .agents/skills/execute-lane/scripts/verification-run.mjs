import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claimEvidenceRoot, createCommandEvidence } from '../../../../tooling/ci/command-evidence.mjs';
import { digest, fileDigest, fingerprint, readJson, SHA256, snapshot } from './verification-run-inputs.mjs';

const ENTRY = fileURLToPath(import.meta.url);
const TOOLCHAIN = fileURLToPath(new URL('./toolchain-preflight.mjs', import.meta.url));
const RUN_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const HEAD = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const ACTIVE = 'active.json';
const EVIDENCE_LABEL = 'test-node';
const HINT_FILE = 'infra-hint.json';
const RESERVATION_GRACE_MS = 30_000;
const STREAM_FILES = {
  stdout: `${EVIDENCE_LABEL}.stdout.raw.log`,
  stderr: `${EVIDENCE_LABEL}.stderr.raw.log`,
  log: `${EVIDENCE_LABEL}.log`,
  receipt: `${EVIDENCE_LABEL}.command-receipt.json`,
};

function optionalJson(path) {
  try { return readJson(path); } catch (error) {
    if (error.code !== 'ENOENT') { throw error; }
    return null;
  }
}

function publish(path, contents) {
  const staging = join(dirname(path), `.${randomUUID()}.json`);
  writeFileSync(staging, `${JSON.stringify(contents)}\n`, { mode: 0o600, flag: 'wx' });
  try {
    linkSync(staging, path);
  } finally {
    unlinkSync(staging);
  }
}

function store(directory, create) {
  if (!['darwin', 'linux'].includes(process.platform) || !isAbsolute(directory)) {
    throw new Error('Verification runs require local POSIX process groups and an absolute state directory');
  }
  if (create) { mkdirSync(directory, { recursive: true, mode: 0o700 }); }
  try {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
      throw new Error(`Verification state must be a private, owner-only directory: ${directory}`);
    }
    return directory;
  } catch (error) {
    if (!create && error.code === 'ENOENT') { return null; }
    throw error;
  }
}

function defaultStore() {
  return join(userInfo().homedir, '.fluo-verification-runs', digest(hostname()).slice(0, 24));
}

function bootId() {
  const value = (process.platform === 'linux'
    ? readFileSync('/proc/sys/kernel/random/boot_id', 'utf8')
    : execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8' })).trim().toLowerCase();
  if (!RUN_ID.test(value)) throw new Error('Cannot establish verification host boot');
  return value;
}

export function retirePreviousBoot(id, directory = defaultStore()) {
  const active = store(directory, false) && activeRequest(directory);
  if (!active || active.id !== id || !RUN_ID.test(active.boot) || active.boot === bootId()) {
    throw new Error('Expected an active reservation from a previous boot on this host');
  }
  const run = runDirectory(directory, id);
  if (fingerprint(readJson(join(run, 'request.json'))) !== fingerprint(active)) {
    throw new Error('Reservation and request differ');
  }
  // Only one observer may release this boot's old reservation. Never delete run evidence.
  publish(join(run, 'retired.json'), { id, boot: active.boot, retired_at: Date.now() });
  release(directory, id);
  return { status: 'retired', id };
}

function runDirectory(directory, id) {
  if (typeof id !== 'string' || !RUN_ID.test(id)) { throw new Error('Invalid verification run ID'); }
  return join(directory, `run-${id}`);
}

function activeRequest(directory) {
  const request = optionalJson(join(directory, ACTIVE));
  if (request && (request.version !== 1 || !RUN_ID.test(request.id) || !SHA256.test(request.key))) {
    throw new Error('Invalid host reservation; do not remove it without checking live processes');
  }
  return request;
}

function release(directory, id) {
  if (activeRequest(directory)?.id !== id) { throw new Error('Verification run lost its reservation'); }
  // The same rename frees the host slot and notifies observers of this run.
  renameSync(join(directory, ACTIVE), join(runDirectory(directory, id), 'released.json'));
}

function isLive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) {
    if (error.code === 'ESRCH') { return false; }
    if (error.code === 'EPERM') { return true; }
    throw error;
  }
}

function readRun(directory, id) {
  const run = runDirectory(directory, id);
  const request = optionalJson(join(run, 'request.json'));
  if (!request || request.id !== id) { return { status: 'not-found', id }; }
  const { worktree, head_sha, tree_sha, contract_sha256 } = request.identity;
  const binding = { id, worktree, head_sha, tree_sha, contract_sha256, run_directory: run };
  const result = optionalJson(join(run, 'result.json'));
  // Publishing result.json precedes caching and release. Do not tell a caller
  // it can start the next run while this worker still owns the host slot.
  if (result && (result.status === 'unknown' || activeRequest(directory)?.id !== id)) {
    return { ...result, ...binding };
  }
  if (request.boot && request.boot !== bootId()) return { ...binding, status: 'unknown', previous_boot: true };
  const worker = optionalJson(join(run, 'worker.json'));
  if (!worker) {
    const inGrace = Date.now() - request.reserved_at < RESERVATION_GRACE_MS;
    return { ...binding, status: inGrace && activeRequest(directory)?.id === id ? 'reserved' : 'unknown' };
  }
  const { pid } = worker;
  if (!Number.isSafeInteger(pid) || pid < 2) { throw new Error('Invalid worker process identity'); }
  return { ...binding, status: isLive(pid) ? 'running' : 'unknown', worker_pid: pid };
}

function checkedArtifact(reference, path) {
  if (reference?.path !== path) { throw new Error('Verification artifact path does not match the run'); }
  const stat = lstatSync(path);
  if (!stat.isFile() || reference.bytes !== stat.size || reference.sha256 !== fileDigest(path)) {
    throw new Error(`Verification artifact is missing or changed: ${path}`);
  }
}

function checkCommandClose(run, identity, result) {
  const logs = join(run, 'logs');
  for (const [field, name] of Object.entries(STREAM_FILES)) {
    checkedArtifact(result.evidence?.[field], join(logs, name));
  }
  const receipt = readJson(result.evidence.receipt.path);
  if (receipt.version !== 1 || receipt.complete !== true || receipt.closed !== true ||
      receipt.cancelled !== false || receipt.forced !== false || receipt.error !== undefined ||
      receipt.exit_code !== result.exit_code || receipt.signal !== result.signal || !Number.isFinite(receipt.duration_ms) ||
      receipt.duration_ms < 0 || receipt.cwd !== identity.worktree ||
      receipt.executable !== identity.toolchain.pnpm.executable ||
      JSON.stringify(receipt.args) !== '["test:node"]' ||
      ['stdout', 'stderr', 'log'].some((field) => fingerprint(receipt[field]) !== fingerprint(result.evidence[field]))) {
    throw new Error('Command evidence does not describe the recorded `pnpm test:node` close');
  }
}

function reusableRun(directory, identity, key) {
  const cache = optionalJson(join(directory, `success-${key}.json`));
  if (!cache) { return null; }
  const run = runDirectory(directory, cache.id);
  const request = readJson(join(run, 'request.json'));
  const result = readRun(directory, cache.id);
  const resultPath = join(run, 'result.json');
  if (request.id !== cache.id || request.key !== key || fingerprint(request.identity) !== key ||
      fileDigest(resultPath) !== cache.result_sha256 || result.key !== key ||
      result.status !== 'passed' || result.cacheable !== true || result.exit_code !== 0 || result.signal !== null) {
    throw new Error('Cached verification result is not an intact, successful, identical execution');
  }
  checkCommandClose(run, identity, result);
  return { ...result, reused: true };
}

function contention(directory, key, active) {
  const execution = readRun(directory, active.id);
  return { status: active.key === key ? 'reattach' : 'busy', id: active.id, execution };
}

export async function startVerification(options, directory = defaultStore(), env = process.env) {
  directory = store(directory, true);
  const identity = snapshot(options, env);
  const key = fingerprint(identity);
  const active = activeRequest(directory);
  if (active) { return contention(directory, key, active); }
  const id = randomUUID();
  const run = runDirectory(directory, id);
  mkdirSync(run, { mode: 0o700 });
  const requestPath = join(run, 'request.json');
  publish(requestPath, { version: 1, id, key, identity, reuse: options.reuse === true, reserved_at: Date.now(), boot: bootId() });
  try {
    linkSync(requestPath, join(directory, ACTIVE));
  } catch (error) {
    if (error.code !== 'EEXIST') { throw error; }
    const winner = activeRequest(directory);
    // A disappearing reservation does not authorize a retry of this launch.
    return winner ? contention(directory, key, winner) : { status: 'contended', id: null };
  }
  try {
    if (options.reuse) {
      const cached = reusableRun(directory, identity, key);
      if (cached) {
        publish(join(run, 'result.json'), { status: 'cache-hit', reused_run_id: cached.id });
        release(directory, id);
        return cached;
      }
    } else {
      // An explicit fresh run supersedes a stored success for the same key.
      const pointer = join(directory, `success-${key}.json`);
      if (optionalJson(pointer)) { unlinkSync(pointer); }
    }
  } catch (error) {
    release(directory, id);
    throw error;
  }

  const workerLog = join(run, 'worker.log');
  writeFileSync(workerLog, '', { mode: 0o600, flag: 'wx' });
  const worker = spawn(process.execPath, [ENTRY, '_worker', directory, id], {
    cwd: dirname(ENTRY), detached: true, env, stdio: ['ignore', 'ignore', 'ignore'],
  });
  // Once the lease is published, a lost launcher must never infer that the
  // worker failed to start. Keep the reservation if spawning cannot be proven.
  await once(worker, 'spawn');
  worker.unref();
  return { status: 'started', id, execution: readRun(directory, id) };
}

function verifyToolchain(identity, env) {
  const raw = execFileSync(process.execPath, [TOOLCHAIN, '--node-version', identity.nodeVersion], {
    cwd: identity.worktree, env, encoding: 'utf8', timeout: 30_000,
  });
  const { status, tools } = JSON.parse(raw);
  if (status !== 'passed' || tools.node.executable !== identity.toolchain.node.executable ||
      tools.pnpm.executable !== identity.toolchain.pnpm.executable ||
      `pnpm@${tools.pnpm.observed}` !== identity.packageManager ||
      tools.node.observed !== `v${identity.nodeVersion}`) {
    throw new Error('Declared toolchain does not match the locked Node/pnpm versions and PATH');
  }
  return tools;
}

function infraCategories(evidence) {
  const logs = `${readFileSync(evidence.stderr.path, 'utf8')}\n${readFileSync(evidence.stdout.path, 'utf8')}`;
  return [
    [/\b(?:ENOMEM|ENOSPC|EMFILE|ENFILE|EAGAIN)\b/u, 'host-resource'],
    [/Cannot connect to the Docker daemon|Is the docker daemon running\?/iu, 'docker-daemon'],
  ].filter(([pattern]) => pattern.test(logs)).map(([, category]) => category);
}

async function runWorker(directory, id) {
  if (!store(directory, false)) { throw new Error('Verification run state is missing'); }
  const run = runDirectory(directory, id);
  const request = readJson(join(run, 'request.json'));
  const { identity, key, reuse } = request;
  const options = { worktree: identity.worktree, contract_sha256: identity.contract_sha256, inputs: identity.inputs, reuse };
  if (request.id !== id || activeRequest(directory)?.id !== id ||
      activeRequest(directory)?.key !== key || fingerprint(identity) !== key) {
    throw new Error('Worker does not own the current verification reservation');
  }
  publish(join(run, 'worker.json'), { pid: process.pid, started_at: new Date().toISOString() });
  const resultPath = join(run, 'result.json');
  // Do not release unless work is known to have never started or fully closed.
  function settle(result, unlock) {
    publish(resultPath, { ...result, key, finished_at: new Date().toISOString() });
    if (result.cacheable) {
      publish(join(directory, `success-${key}.json`), { id, result_sha256: fileDigest(resultPath) });
    }
    if (unlock) { release(directory, id); }
  }
  let tools;
  try {
    if (fingerprint(snapshot(options, process.env)) !== key) { throw new Error('Inputs changed before launch'); }
    tools = verifyToolchain(identity, process.env);
  } catch (error) {
    settle({ status: 'input-preparation', reason: error.message }, true);
    return;
  }

  const logDir = join(run, 'logs');
  mkdirSync(logDir, { mode: 0o700 });
  const owner = claimEvidenceRoot(logDir);
  const command = { executable: identity.toolchain.pnpm.executable, args: ['test:node'] };
  const capture = createCommandEvidence(owner, EVIDENCE_LABEL, command, { cwd: identity.worktree }, () => {});
  const child = spawn(command.executable, command.args, {
    cwd: identity.worktree, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let spawnError;
  child.on('error', (error) => { spawnError = error; });
  if (child.pid) { publish(join(run, 'command.json'), { pid: child.pid }); }
  capture.attach(child);
  const [exitCode, signal] = await new Promise((resolveClose) => {
    child.once('close', (...outcome) => resolveClose(outcome));
  });
  const evidence = capture.finish({ exitCode, signal, closed: true, error: spawnError });
  const details = { evidence, tools, exit_code: exitCode, signal };
  if (child.pid && isLive(-child.pid)) {
    settle({ ...details, status: 'unknown', reason: 'Command process group still present after close' }, false);
    return;
  }
  if (spawnError) {
    settle({ ...details, status: 'input-preparation', reason: spawnError.message }, !child.pid);
    return;
  }
  if (signal !== null || exitCode !== 0) {
    const categories = infraCategories(evidence);
    if (categories.length) {
      const hint = { id, categories, observed_at: new Date().toISOString() };
      const privateHint = join(run, HINT_FILE);
      publish(privateHint, hint);
      const staging = join(directory, `.hint-${id}.json`);
      linkSync(privateHint, staging);
      renameSync(staging, join(directory, HINT_FILE));
    }
    settle({ ...details, status: signal === null ? 'failed' : 'cancelled', infra_hints: categories }, true);
    return;
  }
  try {
    if (fingerprint(snapshot(options, process.env)) !== key) { throw new Error('Inputs changed during execution'); }
  } catch (error) {
    settle({ ...details, status: 'inputs-changed', reason: error.message }, true);
    return;
  }
  settle({ ...details, status: 'passed', cacheable: reuse }, true);
}

export function statusVerification(id, directory = defaultStore()) {
  directory = store(directory, false);
  if (!directory) { return { status: id ? 'not-found' : 'idle', id: id ?? null }; }
  id ??= activeRequest(directory)?.id;
  const execution = id ? readRun(directory, id) : { status: 'idle', id: null };
  const hint = optionalJson(join(directory, HINT_FILE));
  return hint ? { ...execution, latest_infra_hint: hint } : execution;
}

export function discoverVerification({ worktree, head_sha, contract_sha256, id: selected }, directory = defaultStore()) {
  if (selected !== undefined && !RUN_ID.test(selected)) throw new Error('Invalid verification run ID');
  if (typeof worktree !== 'string' || !isAbsolute(worktree) || !HEAD.test(head_sha) || !SHA256.test(contract_sha256)) {
    throw new Error('Discovery requires an absolute --worktree, exact --head and --contract-sha256');
  }
  const selector = { worktree: realpathSync(worktree), head_sha, contract_sha256 };
  const missing = { ...selector, status: 'not-found', id: null };
  if (!store(directory, false)) return missing;

  const matches = [];
  const unavailable = [];
  for (const row of readdirSync(directory, { withFileTypes: true })) {
    const id = row.name.slice(4);
    if (selected !== undefined && selected !== id) continue;
    if (!row.name.startsWith('run-') || !RUN_ID.test(id)) continue;
    const run = runDirectory(directory, id);
    try {
      if (!row.isDirectory()) throw new Error('Run directory is not a regular directory');
      const request = optionalJson(join(run, 'request.json'));
      if (!request) throw new Error('Run request is not recorded');
      if (request.version !== 1 || request.id !== id || !SHA256.test(request.key) ||
          fingerprint(request.identity) !== request.key || !Number.isSafeInteger(request.reserved_at)) {
        throw new Error('Run request binding is unavailable');
      }
      if (!Object.entries(selector).every(([key, value]) => request.identity[key] === value)) continue;
      matches.push({ request, run });
    } catch {
      unavailable.push(id);
    }
  }
  if (unavailable.length) {
    return { ...selector, status: 'unknown', id: null, reason: 'run-inventory-incomplete', unavailable: unavailable.sort() };
  }
  matches.sort((a, b) => b.request.reserved_at - a.request.reserved_at);
  const candidates = [];
  for (const { request, run } of matches) {
    const { id, identity, key } = request;
    const binding = { ...selector, id, run_directory: run };
    const unknown = reason => ({ ...binding, status: 'unknown', reason });
    let outcome;
    try {
      const receipt = optionalJson(join(run, 'released.json'));
      const result = optionalJson(join(run, 'result.json'));
      if (!receipt) {
        outcome = activeRequest(directory)?.id === id && activeRequest(directory)?.key === key
          ? readRun(directory, id) : unknown('reservation-release-unconfirmed');
        if (!['reserved', 'running', 'unknown'].includes(outcome.status)) outcome = unknown('reservation-release-unconfirmed');
      } else if (fingerprint(receipt) !== fingerprint(request)) {
        outcome = unknown('reservation-release-binding-mismatch');
      } else if (result?.status === 'cache-hit' && RUN_ID.test(result.reused_run_id)) {
        // A cache lookup does not constitute a newer execution.
        continue;
      } else if (!result || result.key !== key || !Number.isFinite(Date.parse(result.finished_at))) {
        outcome = unknown('completion-record-unavailable');
      } else if (['passed', 'failed', 'cancelled', 'inputs-changed'].includes(result.status)) {
        const validExit = result.status === 'cancelled'
          ? result.exit_code === null && typeof result.signal === 'string'
          : Number.isSafeInteger(result.exit_code) && result.signal === null &&
            (result.status === 'failed' ? result.exit_code !== 0 : result.exit_code === 0);
        if (!validExit || JSON.stringify(identity.command) !== '["pnpm","test:node"]') {
          throw new Error('Unexpected command outcome');
        }
        checkCommandClose(run, identity, result);
        outcome = { ...result, ...binding, observation: 'recorded-command-close' };
      } else if (result.status === 'input-preparation') {
        outcome = { ...result, ...binding, observation: 'recorded-preparation-outcome' };
      } else {
        outcome = unknown('completion-unconfirmed');
      }
    } catch {
      outcome = unknown('run-evidence-unavailable');
    }
    candidates.push({ outcome, reservedAt: request.reserved_at });
    if (candidates.length === 2) break;
  }
  if (candidates.length === 2 && candidates[0].reservedAt === candidates[1].reservedAt) {
    return { ...selector, status: 'unknown', id: null, reason: 'latest-run-order-ambiguous' };
  }
  return candidates[0]?.outcome ?? missing;
}

export async function recoverVerification(selector, timeoutMs, directory = defaultStore()) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) throw new Error('Invalid --timeout-ms');
  if (!RUN_ID.test(selector.id)) throw new Error('Recovery requires an exact run ID');
  const inspect = () => discoverVerification(selector, directory);
  const current = inspect();
  if (!['reserved', 'running'].includes(current.status)) return current;
  const observed = await attachVerification(current.id, timeoutMs, directory);
  // Never promote a status snapshot into a verified command close. Reopen
  // the bound receipt and validate its raw streams after the watcher returns.
  const result = inspect();
  if (!observed.observer_timed_out || !['running', 'reserved'].includes(result.status)) return result;
  return { ...result, observer_timed_out: true, resume: ['recover', '--id', selector.id,
    '--worktree', result.worktree, '--head', selector.head_sha, '--contract-sha256', selector.contract_sha256] };
}

export async function attachVerification(id, timeoutMs, directory = defaultStore()) {
  const current = statusVerification(id, directory);
  if (!['reserved', 'running'].includes(current.status)) { return current; }
  const run = runDirectory(directory, current.id);
  return new Promise((done, fail) => {
    function check() {
      try {
        const next = statusVerification(current.id, directory);
        if (!['reserved', 'running'].includes(next.status)) { finish(() => done(next)); }
      } catch (error) {
        finish(() => fail(error));
      }
    }
    function finish(callback) {
      observer.close();
      clearTimeout(timeout);
      callback();
    }
    const observer = watch(run, check);
    observer.once('error', (error) => finish(() => fail(error)));
    const timeout = setTimeout(() => finish(() => {
      try {
        const next = statusVerification(current.id, directory);
        done(['running', 'reserved'].includes(next.status) ? { ...next, observer_timed_out: true } : next);
      } catch (error) { fail(error); }
    }), timeoutMs);
    check();
  });
}

function cliOptions(argv, allow) {
  const values = { inputs: [], reuse: false };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (!allow.includes(flag)) { throw new Error(`Unexpected verification option: ${flag}`); }
    if (flag === '--reuse') {
      if (values.reuse) { throw new Error(`Repeated option: ${flag}`); }
      values.reuse = true;
      continue;
    }
    const value = argv[++index];
    if (!value || value.startsWith('--')) { throw new Error(`Missing value for ${flag}`); }
    if (flag === '--input') {
      values.inputs.push(value);
    } else {
      if (Object.hasOwn(values, flag)) { throw new Error(`Repeated option: ${flag}`); }
      values[flag] = value;
    }
  }
  return values;
}

async function main([action, ...argv]) {
  if (action === 'retire-previous-boot') {
    return retirePreviousBoot(cliOptions(argv, ['--id'])['--id']);
  }
  if (action === 'start') {
    const values = cliOptions(argv, ['--worktree', '--contract-sha256', '--reuse', '--input']);
    if (!values['--worktree'] || !SHA256.test(values['--contract-sha256'] ?? '')) {
      throw new Error('start requires --worktree <absolute path> and --contract-sha256 <lowercase hex>');
    }
    return startVerification({
      worktree: values['--worktree'], contract_sha256: values['--contract-sha256'], reuse: values.reuse, inputs: values.inputs,
    });
  }
  if (action === 'recover') {
    const fields = cliOptions(argv, ['--id', '--worktree', '--head', '--contract-sha256', '--timeout-ms']);
    return recoverVerification({ id: fields['--id'], worktree: fields['--worktree'], head_sha: fields['--head'],
      contract_sha256: fields['--contract-sha256'] }, Number(fields['--timeout-ms'] ?? 300_000));
  }
  if (action === 'status' || action === 'attach') {
    const options = cliOptions(argv, action === 'status'
      ? ['--id', '--worktree', '--head', '--contract-sha256'] : ['--id', '--timeout-ms']);
    const id = options['--id'];
    if (['--worktree', '--head', '--contract-sha256'].some(flag => Object.hasOwn(options, flag))) {
      if (id !== undefined) throw new Error('Use either --id or the exact run discovery selector');
      return discoverVerification({ worktree: options['--worktree'], head_sha: options['--head'],
        contract_sha256: options['--contract-sha256'] });
    }
    if (id !== undefined && !RUN_ID.test(id)) { throw new Error('Invalid verification run ID'); }
    const timeoutMs = Number(options['--timeout-ms'] ?? 300_000);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new Error('Invalid --timeout-ms');
    }
    return action === 'status' ? statusVerification(id) : attachVerification(id, timeoutMs);
  }
  if (action === '_worker' && argv.length === 2) {
    try {
      await runWorker(argv[0], argv[1]);
    } catch (error) {
      const path = join(runDirectory(argv[0], argv[1]), 'worker.log');
      writeFileSync(path, `${error.message}\n`, { flag: 'a' });
      process.exitCode = 1;
    }
    return null;
  }
  throw new Error('Usage: verification-run.mjs start|status|attach|recover|retire-previous-boot [options]');
}

if (process.argv[1] && resolve(process.argv[1]) === ENTRY) {
  try {
    const output = await main(process.argv.slice(2));
    if (output) { process.stdout.write(`${JSON.stringify(output)}\n`); }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
