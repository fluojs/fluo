import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { imageKeyFor, loadEnvironmentLock } from '../../../../tooling/ci/verification-environment.mjs';
import { validatePreflight } from '../../issue-preflight/scripts/contracts.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const commit = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/u.test(value);
const digest = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const requireCapture = (condition, message) => {
  if (!condition) throw new TypeError(`migration capture: ${message}`);
};
const sourcePath = fileURLToPath(import.meta.url);
const sourceRoot = resolve(dirname(sourcePath), '../../../..');
const environmentPath = resolve(sourceRoot, 'tooling/ci');
const run = (name, args, options = {}) => execFileSync(name, args, {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 120_000, ...options,
}).trim();
const git = (root, ...args) => run('git', ['--no-replace-objects', '-C', root, ...args], {
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
});
const docker = (...args) => run('docker', args);
export const runtimeProbeArgv = ['node', '-p',
  'JSON.stringify({executable:process.execPath,version:process.version,platform:process.platform,arch:process.arch,PATH:process.env.PATH,CI:process.env.CI??null,NODE_OPTIONS:process.env.NODE_OPTIONS??null,npm:require("node:child_process").execFileSync("npm",["--version"],{encoding:"utf8"}).trim(),pnpm:require("node:child_process").execFileSync("pnpm",["--version"],{encoding:"utf8"}).trim()})'];

export function migrationCommands(base, head) {
  requireCapture(commit(base) && commit(head), 'expected exact commit identities');
  return [
    { command: 'git diff --check', argv: ['git', 'diff', '--check', base, head] },
    { command: 'node --test tooling/ci/verification-plan.test.mjs',
      argv: ['node', '--test', 'tooling/ci/verification-plan.test.mjs'] },
  ];
}

const observe = (checkout, base, head) => {
  requireCapture(realpathSync(checkout) === checkout && git(checkout, 'rev-parse', '--show-toplevel') === checkout,
    'expected canonical checkout');
  requireCapture(git(checkout, 'rev-parse', 'HEAD') === head &&
    git(checkout, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') === '' &&
    git(checkout, 'ls-files', '-v', '-z').split('\0').filter(Boolean).every((entry) => entry.startsWith('H ')),
  'wrong or dirty checkout');
  git(checkout, 'merge-base', '--is-ancestor', base, head);
  return { repository: realpathSync(resolve(checkout, git(checkout, 'rev-parse', '--git-common-dir'))),
    checkout, base, head, tree: git(checkout, 'rev-parse', 'HEAD^{tree}') };
};

const reference = (root, path) => {
  const file = resolve(root, path);
  requireCapture(realpathSync(file) === file && lstatSync(file).isFile(), 'expected regular artifact');
  const bytes = readFileSync(file);
  return { path, bytes: bytes.length, sha256: sha(bytes) };
};
const store = (root, path, value) => {
  writeFileSync(resolve(root, path), JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  return reference(root, path);
};

export function migrationEnvironmentRecipe() {
  const lock = loadEnvironmentLock(resolve(environmentPath, 'environment.lock.json'));
  const key = imageKeyFor(lock, readFileSync(resolve(environmentPath, 'Dockerfile')));
  const tag = `fluo-verification:sha256-${key.slice(7)}`;
  return { lock, key, tag };
}

const localImage = () => {
  const endpoint = docker('context', 'inspect', docker('context', 'show'), '--format', '{{.Endpoints.docker.Host}}');
  requireCapture(endpoint.startsWith('unix://') &&
    (!process.env.DOCKER_HOST || process.env.DOCKER_HOST.startsWith('unix://')),
  'local Docker daemon required');
  const { lock, key, tag } = migrationEnvironmentRecipe();
  const [image] = JSON.parse(docker('image', 'inspect', tag));
  requireCapture(image.Os === 'linux' && image.Architecture === 'arm64' &&
    image.Config.Labels['org.fluo.verification.image-key'] === key, 'wrong pinned image');
  return { lock, key, tag, id: image.Id };
};

// Each command has its own immutable candidate filesystem and container lifetime.
// The host, not the candidate, opens both stream files.
const captureCommand = (image, root, index, argv, timeout = 120_000) => {
  const name = `fluo-migration-${randomUUID()}`;
  const streams = [`${index}.stdout`, `${index}.stderr`];
  const fds = streams.map((path) => openSync(resolve(root, path), 'wx', 0o600));
  let created = false;
  let closed = false;
  try {
    docker('create', '--name', name, '--network=none', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--user=1000:1000', '--tmpfs', '/tmp:rw,nosuid,nodev',
      '--workdir', '/workspace/source', '--env', 'HOME=/tmp', '--env', 'GIT_OPTIONAL_LOCKS=0',
      '--entrypoint', argv[0], image, ...argv.slice(1));
    created = true;
    const [container] = JSON.parse(docker('inspect', name));
    requireCapture(container.Mounts.length === 0 && !container.HostConfig.Privileged &&
      container.HostConfig.NetworkMode === 'none' && container.HostConfig.ReadonlyRootfs &&
      container.HostConfig.PidMode === '' && container.Config.User === '1000:1000' &&
      container.HostConfig.CapDrop.includes('ALL') &&
      container.HostConfig.SecurityOpt.some((option) => option.startsWith('no-new-privileges')) &&
      container.Path === argv[0] && isDeepStrictEqual(container.Args, argv.slice(1)) &&
      container.Config.WorkingDir === '/workspace/source',
    'container isolation unavailable');
    const start = process.hrtime.bigint();
    const result = spawnSync('docker', ['start', '--attach', name], {
      stdio: ['ignore', ...fds], timeout, killSignal: 'SIGKILL',
    });
    for (const fd of fds) closeSync(fd);
    closed = true;
    const duration_ms = Number(process.hrtime.bigint() - start) / 1e6;
    const [finished] = JSON.parse(docker('inspect', name));
    const state = finished.State;
    requireCapture(!result.error && result.signal === null && !state.Running && !state.OOMKilled &&
      state.Status === 'exited' && state.ExitCode === result.status && state.ExitCode < 128,
    'incomplete or ambiguous process completion');
    return { argv, cwd: '/workspace/source', exit_code: state.ExitCode, signal: null, duration_ms,
      container_id: finished.Id, image_id: finished.Image, started_at: state.StartedAt, finished_at: state.FinishedAt,
      stdout: reference(root, streams[0]), stderr: reference(root, streams[1]) };
  } finally {
    if (!closed) for (const fd of fds) closeSync(fd);
    if (created) docker('rm', '--force', name);
  }
};

/**
 * The authenticated lead selects this module from its trusted checkout.
 * The candidate never gets the lead's filesystem, environment or control socket.
 */
export function captureMigrationReceipt(input) {
  const { checkout, base, head, contract_sha256, evidence_parent, fixture = false,
    accepted_contract_path, approved_producer, lane_id, issue } = input;
  requireCapture(Object.keys(input).every((key) => ['checkout', 'base', 'head', 'contract_sha256',
    'evidence_parent', 'fixture', 'accepted_contract_path', 'approved_producer', 'lane_id', 'issue'].includes(key)),
  'unsupported capture option');
  requireCapture([checkout, evidence_parent].every(isAbsolute) && digest(contract_sha256) &&
    typeof fixture === 'boolean', 'invalid capture binding');
  const identity = observe(checkout, base, head);
  const producer = { path: sourcePath, sha256: sha(readFileSync(sourcePath)) };
  let contractBytes;
  if (!fixture) {
    requireCapture(sourceRoot !== checkout && git(sourceRoot, 'status', '--porcelain=v1') === '',
      'producer must be an independently selected clean checkout');
    producer.head = git(sourceRoot, 'rev-parse', 'HEAD');
    requireCapture(isDeepStrictEqual(producer, approved_producer), 'producer identity not approved by lead');
    const sourceRelative = sourcePath.slice(sourceRoot.length + 1);
    const committedProducer = execFileSync('git', ['--no-replace-objects', '-C', sourceRoot,
      'cat-file', 'blob', `${producer.head}:${sourceRelative}`]);
    requireCapture(sha(committedProducer) === producer.sha256, 'producer differs from approved committed source');
    requireCapture(isAbsolute(accepted_contract_path) && realpathSync(accepted_contract_path) === accepted_contract_path,
      'missing authoritative accepted contract');
    contractBytes = readFileSync(accepted_contract_path);
    const contract = JSON.parse(contractBytes);
    validatePreflight(contract);
    requireCapture(typeof lane_id === 'string' && lane_id.length > 0 && contract.issue === issue &&
      contract.sha256 === contract_sha256 && contract.base_sha === base &&
      contract.validation_requirements?.some((entry) => entry.kind === 'local' &&
        entry.command === 'node --test tooling/ci/verification-plan.test.mjs'),
    'capture profile not approved in accepted contract');
  }
  requireCapture(realpathSync(evidence_parent) === evidence_parent && lstatSync(evidence_parent).isDirectory() &&
    lstatSync(evidence_parent).uid === process.geteuid() && (lstatSync(evidence_parent).mode & 0o022) === 0 &&
    !evidence_parent.startsWith(`${checkout}/`) && evidence_parent !== checkout, 'wrong lead evidence root');
  const environment = localImage();
  const capture_id = randomUUID();
  const root = resolve(evidence_parent, capture_id);
  mkdirSync(root, { mode: 0o700 });
  const bundleRoot = resolve(root, 'source');
  mkdirSync(bundleRoot, { mode: 0o700 });
  git(checkout, 'bundle', 'create', resolve(bundleRoot, 'candidate.bundle'), 'HEAD');
  const image = `fluo-migration-capture:${capture_id}`;
  const recipe = `FROM ${environment.tag}\nCOPY candidate.bundle /tmp/candidate.bundle\n`
    + `RUN git clone --no-checkout /tmp/candidate.bundle /workspace/source && `
    + `git -C /workspace/source checkout --detach ${head} && rm /tmp/candidate.bundle && `
    + `chown -R 1000:1000 /workspace/source\n`;
  let built = false;
  try {
    run('docker', ['build', '--network=none', '--platform=linux/arm64', '--tag', image,
      '--file', '-', bundleRoot], { input: recipe, timeout: 300_000, stdio: ['pipe', 'pipe', 'pipe'] });
    built = true;
    const [candidate] = JSON.parse(docker('image', 'inspect', image));
    const imageId = candidate.Id;
    const probe = captureCommand(imageId, root, 'before', ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}']);
    requireCapture(probe.exit_code === 0 && readFileSync(resolve(root, probe.stdout.path), 'utf8').trim() ===
      `${head}\n${identity.tree}`, 'isolated source identity mismatch');
    const beforeStatus = captureCommand(imageId, root, 'before-status', ['git', 'status', '--porcelain=v1', '--untracked-files=all']);
    requireCapture(beforeStatus.exit_code === 0 && beforeStatus.stdout.bytes === 0, 'isolated source is dirty');
    const runtime = captureCommand(imageId, root, 'runtime', runtimeProbeArgv);
    const actual = JSON.parse(readFileSync(resolve(root, runtime.stdout.path), 'utf8'));
    requireCapture(runtime.exit_code === 0 && actual.platform === 'linux' && actual.arch === 'arm64' &&
      actual.version === `v${environment.lock.node.primary.version}` &&
      actual.pnpm === environment.lock.pnpm.version && typeof actual.npm === 'string' &&
      actual.executable === `/opt/node/${environment.lock.node.primary.version}/bin/node`, 'runtime mismatch');
    const commands = migrationCommands(base, head).map(({ command, argv }, index) =>
      ({ command, ...captureCommand(imageId, root, index, argv, fixture ? 5_000 : undefined) }));
    const after = captureCommand(imageId, root, 'after', ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}']);
    const afterStatus = captureCommand(imageId, root, 'after-status', ['git', 'status', '--porcelain=v1', '--untracked-files=all']);
    requireCapture(after.exit_code === 0 && readFileSync(resolve(root, after.stdout.path), 'utf8').trim() ===
      `${head}\n${identity.tree}` && afterStatus.exit_code === 0 && afterStatus.stdout.bytes === 0 &&
      isDeepStrictEqual(observe(checkout, base, head), identity) && localImage().id === environment.id,
    'source identity changed');
    if (!fixture) requireCapture(git(sourceRoot, 'rev-parse', 'HEAD') === producer.head &&
      git(sourceRoot, 'status', '--porcelain=v1') === '' && sha(readFileSync(sourcePath)) === producer.sha256 &&
      readFileSync(accepted_contract_path).equals(contractBytes), 'producer or accepted contract changed');
    const receipt = { version: 1, kind: 'migration-receipt-rerun', complete: true, capture_id,
      fixture, lane_id: lane_id ?? null, issue: issue ?? null, producer, identity, contract_sha256,
      image_id: environment.id, image_key: environment.key,
      candidate_image_id: imageId, actual, probes: [probe, beforeStatus, runtime, after, afterStatus], commands };
    const receiptRef = store(root, 'receipt.json', receipt);
    const observation = store(root, 'observation.json', { version: 1, capture_id, identity,
      lane_id: lane_id ?? null, issue: issue ?? null,
      contract_sha256, producer, image_id: environment.id, image_key: environment.key,
      candidate_image_id: imageId, receipt: receiptRef });
    return { capture_id, receipt: receiptRef, observation };
  } finally {
    if (built) docker('image', 'rm', image);
  }
}

if (process.argv[1] === sourcePath) {
  try {
    requireCapture(process.argv.length === 3, 'expected one lead-owned input file');
    const input = JSON.parse(readFileSync(process.argv[2]));
    requireCapture(!Object.hasOwn(input, 'fixture'), 'fixture mode is not operational capture');
    process.stdout.write(`${JSON.stringify(captureMigrationReceipt(input), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ status: 'blocked', kind: 'input-preparation',
      fix_back_eligible: false, error: error.message })}\n`);
    process.exitCode = 1;
  }
}
