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
const captureCommand = (image, root, index, argv, timeout = 120_000, workspaceDependencies = false) => {
  const name = `fluo-migration-${randomUUID()}`;
  const streams = [`${index}.stdout`, `${index}.stderr`];
  const fds = streams.map((path) => openSync(resolve(root, path), 'wx', 0o600));
  let created = false;
  let closed = false;
  const scratch = ['/tmp:rw,nosuid,nodev', ...(workspaceDependencies
    ? ['/workspace/source/node_modules/.vite-temp:rw,nosuid,nodev,uid=1000,gid=1000,mode=0700',
      '/workspace/source/node_modules/.vite:rw,nosuid,nodev,uid=1000,gid=1000,mode=0700'] : [])];
  try {
    docker('create', '--name', name, '--network=none', '--read-only', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--user=1000:1000',
      ...scratch.flatMap((entry) => ['--tmpfs', entry]),
      '--workdir', '/workspace/source', '--env', 'HOME=/tmp', '--env', 'GIT_OPTIONAL_LOCKS=0',
      '--entrypoint', argv[0], image, ...argv.slice(1));
    created = true;
    const [container] = JSON.parse(docker('inspect', name));
    requireCapture(container.Mounts.length === 0 && !container.HostConfig.Privileged &&
      container.HostConfig.NetworkMode === 'none' && container.HostConfig.ReadonlyRootfs &&
      container.HostConfig.PidMode === '' && container.Config.User === '1000:1000' &&
      container.HostConfig.CapDrop.includes('ALL') &&
      container.HostConfig.SecurityOpt.some((option) => option.startsWith('no-new-privileges')) &&
      isDeepStrictEqual(Object.keys(container.HostConfig.Tmpfs ?? {}).sort(),
        scratch.map((entry) => entry.split(':')[0]).sort()) &&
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

const dependencyInputs = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];
const dependencyInventory = (checkout, head) => git(checkout, 'ls-tree', '-r', '-z', head).split('\0')
  .filter((entry) => /(?:\t|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.[cm]?js)$/u.test(entry));

const buildImage = (root, name, tag, context, recipe, network, timeout) => {
  const stdout = openSync(resolve(root, `${name}.stdout`), 'wx', 0o600);
  const stderr = openSync(resolve(root, `${name}.stderr`), 'wx', 0o600);
  let result;
  const start = process.hrtime.bigint();
  const argv = ['build', '--network', network, '--platform=linux/arm64',
    '--pull=false', '--tag', tag, '--file', '-',
    ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']
      .flatMap((key) => ['--build-arg', `${key}=`]), context];
  try {
    result = spawnSync('docker', argv,
    { input: recipe, stdio: ['pipe', stdout, stderr], timeout, killSignal: 'SIGKILL' });
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  store(root, `${name}.json`, { argv: ['docker', ...argv], recipe_sha256: sha(recipe),
    complete: !result.error && result.signal === null,
    exit_code: result.status, signal: result.signal, duration_ms: Number(process.hrtime.bigint() - start) / 1e6,
    stdout: reference(root, `${name}.stdout`), stderr: reference(root, `${name}.stderr`) });
  requireCapture(!result.error && result.signal === null && result.status === 0, `${name} failed`);
};

// Only the independently approved producer's committed dependency inputs may
// reach the registry. Candidate installation and all candidate runs are offline.
const prepareDependencyImage = (checkout, head, producer, environment, root, tag) => {
  requireCapture(isDeepStrictEqual(dependencyInventory(checkout, head),
    dependencyInventory(sourceRoot, producer.head)), 'candidate dependency inputs differ from the approved producer');
  const context = resolve(root, 'dependencies');
  mkdirSync(context, { mode: 0o700 });
  for (const path of dependencyInputs) {
    requireCapture(/^100644 blob /u.test(git(sourceRoot, 'ls-tree', producer.head, '--', path)),
      'missing approved dependency input');
    const bytes = execFileSync('git', ['--no-replace-objects', '-C', sourceRoot, 'cat-file', 'blob', `${producer.head}:${path}`]);
    writeFileSync(resolve(context, path), bytes, { flag: 'wx' });
  }
  const recipe = `FROM ${environment.tag}\n`
    + `RUN touch /opt/migration-user.npmrc /opt/migration-global.npmrc\n`
    + `ENV NPM_CONFIG_USERCONFIG=/opt/migration-user.npmrc NPM_CONFIG_GLOBALCONFIG=/opt/migration-global.npmrc NPM_CONFIG_REGISTRY=https://registry.npmjs.org HOME=/tmp\n`
    + `WORKDIR /workspace/dependencies\nCOPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./\n`
    + `RUN pnpm fetch --frozen-lockfile --ignore-scripts --store-dir /opt/pnpm-store && rm -rf /workspace/dependencies\n`
    + `WORKDIR /workspace\n`;
  buildImage(root, 'dependency-fetch', tag, context, recipe, 'default', 600_000);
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
  const dependencies = `fluo-migration-dependencies:${capture_id}`;
  let built = false;
  let dependenciesBuilt = false;
  try {
    if (!fixture) {
      prepareDependencyImage(checkout, head, producer, environment, root, dependencies);
      dependenciesBuilt = true;
    }
    const recipe = `FROM ${fixture ? environment.tag : dependencies}\nCOPY candidate.bundle /tmp/candidate.bundle\n`
      + `RUN git clone --no-checkout /tmp/candidate.bundle /workspace/source && `
      + `git -C /workspace/source checkout --detach ${head} && rm /tmp/candidate.bundle && `
      + (!fixture ? `cd /workspace/source && pnpm install --offline --frozen-lockfile --ignore-scripts --store-dir /opt/pnpm-store && `
        + `mkdir -p node_modules/.vite-temp node_modules/.vite && ` : '')
      + `chown -R 1000:1000 /workspace/source\n`;
    buildImage(root, 'candidate-build', image, bundleRoot, recipe, 'none', 600_000);
    built = true;
    const [candidate] = JSON.parse(docker('image', 'inspect', image));
    const imageId = candidate.Id;
    const probe = captureCommand(imageId, root, 'before', ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}']);
    requireCapture(probe.exit_code === 0 && readFileSync(resolve(root, probe.stdout.path), 'utf8').trim() ===
      `${head}\n${identity.tree}`, 'isolated source identity mismatch');
    const beforeStatus = captureCommand(imageId, root, 'before-status', ['git', 'status', '--porcelain=v1', '--untracked-files=all']);
    requireCapture(beforeStatus.exit_code === 0 && beforeStatus.stdout.bytes === 0, 'isolated source is dirty');
    const runtime = captureCommand(imageId, root, 'runtime', runtimeProbeArgv);
    requireCapture(runtime.exit_code === 0, 'runtime probe failed');
    const actual = JSON.parse(readFileSync(resolve(root, runtime.stdout.path), 'utf8'));
    requireCapture(runtime.exit_code === 0 && actual.platform === 'linux' && actual.arch === 'arm64' &&
      actual.version === `v${environment.lock.node.primary.version}` &&
      actual.pnpm === environment.lock.pnpm.version && typeof actual.npm === 'string' &&
      actual.executable === `/opt/node/${environment.lock.node.primary.version}/bin/node`, 'runtime mismatch');
    const commands = migrationCommands(base, head).map(({ command, argv }, index) =>
      ({ command, ...captureCommand(imageId, root, index, argv, fixture ? 5_000 : undefined, !fixture && index === 1) }));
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
    if (dependenciesBuilt) docker('image', 'rm', dependencies);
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
