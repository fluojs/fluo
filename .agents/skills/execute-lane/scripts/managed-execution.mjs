import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmdirSync, watch, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const modulePath = fileURLToPath(import.meta.url);
const source = join(dirname(modulePath), 'managed-execution-supervisor.c');
const codeRoot = resolve(dirname(modulePath), '../../../..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, reason) => { if (!ok) throw new TypeError(`managed execution: ${reason}`); };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const keyFor = input => hash(JSON.stringify(canonical(input)));
const executionKey = (input, resume) => resume ? keyFor([input, resume]) : keyFor(input);
const storage = (root, input, resume) => join(root, '.omo', 'managed-execution', executionKey(input, resume));
// Locate the enrollment independently of descriptive Input fields. A changed
// title, URL, blocker or PR claim must not select legacy by changing keyFor.
const enrollment = (root, i, resume) => join(dirname(storage(root, i)), `${hash(JSON.stringify([
  i.lane_id, i.issue_number, i.mode, i.fix_back_attempt, i.starting_head_sha, i.preflight_sha256,
  ...(resume ? ['unchanged-head-resume'] : []),
]))}.enrolled`);
const requirement = (root, input) => `${enrollment(root, input)}.required`;
const write = (path, data) => writeFileSync(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
const owned = (path, directory = false) => {
  const stat = lstatSync(path);
  check(realpathSync(path) === path && stat.uid === process.geteuid() && (stat.mode & 0o022) === 0 &&
    (directory ? stat.isDirectory() : stat.isFile()), 'noncanonical or writable evidence');
  return path;
};
const read = path => JSON.parse(readFileSync(owned(path)));
const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', '--no-replace-objects', '-C', cwd, ...args],
  { maxBuffer: 64 * 1024 * 1024 });
const gitText = (cwd, ...args) => git(cwd, ...args).toString().trim();
const common = cwd => realpathSync(resolve(cwd, gitText(cwd, 'rev-parse', '--git-common-dir')));
export function managedRoots(root, input) {
  const candidate = realpathSync(resolve(root, input.worktree));
  const repo = common(root);
  check(realpathSync(root) === root && repo === join(root, '.git') &&
    gitText(root, 'rev-parse', '--show-toplevel') === root && relative(root, candidate) === input.worktree &&
    gitText(candidate, 'rev-parse', '--show-toplevel') === candidate && common(candidate) === repo &&
    gitText(codeRoot, 'rev-parse', '--show-toplevel') === codeRoot && common(codeRoot) === repo &&
    codeRoot !== candidate && !codeRoot.startsWith(`${candidate}${sep}`) &&
    (codeRoot === root || gitText(codeRoot, 'branch', '--show-current') === ''), 'invalid producer/state/candidate checkouts');
  return repo;
}
function identity(root, input) {
  const repo = managedRoots(root, input);
  const head = gitText(codeRoot, 'rev-parse', '--verify', 'HEAD^{commit}');
  check(!gitText(codeRoot, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') &&
    git(codeRoot, 'ls-files', '-v', '-z').toString().split('\0').filter(Boolean).every(entry => entry.startsWith('H ')),
    'producer checkout is not clean');
  const files = [modulePath, source, join(dirname(modulePath), 'workflow-preparation.mjs'),
    join(dirname(modulePath), 'lane-v4-cli.mjs')].map(path => {
    const name = relative(codeRoot, path);
    const digest = hash(git(codeRoot, 'cat-file', 'blob', `${head}:${name}`));
    check(realpathSync(path) === path && hash(readFileSync(path)) === digest, 'producer source differs from committed inventory');
    return [name, digest];
  });
  return { root: codeRoot, common: repo, head, files };
}
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
const prefix = b => `${quote(b.node)} ${quote(modulePath)} wait ${quote(b.state_root)} ${b.key} ${b.id} `;
export const managedMarker = input => `Fluo managed dispatch: ${keyFor(input)}`;

function requiredAssignment(root, input) {
  const path = requirement(root, input);
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  check(isDeepStrictEqual(read(path), { key: keyFor(input) }), 'prospective assignment changed');
  return true;
}

export function requireManagedDispatch(root, input) {
  const dir = storage(root, input);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  owned(dirname(dir), true);
  check(!lstatSync(dir, { throwIfNoEntry: false }) && !lstatSync(enrollment(root, input), { throwIfNoEntry: false }),
    'assignment already enrolled');
  if (!requiredAssignment(root, input)) write(requirement(root, input), { key: keyFor(input) });
  return managedMarker(input);
}

export function pendingManagedDispatch(root, input) {
  return requiredAssignment(root, input)
    && !lstatSync(storage(root, input), { throwIfNoEntry: false })
    && !lstatSync(enrollment(root, input), { throwIfNoEntry: false });
}

function eventsAt(identity) {
  check(realpathSync(identity.sessionPath) === identity.sessionPath &&
    dirname(identity.sessionPath).endsWith(`/children/${identity.id}/sessions/${identity.id}`), 'noncanonical native source');
  const lines = readFileSync(identity.sessionPath, 'utf8').trimEnd().split('\n').map(JSON.parse);
  check(lines[0].type === 'session' && lines[0].id === identity.child &&
    lines[0].spawnedBy?.taskId === identity.id && lines[0].spawnedBy.parentSessionId === identity.parent &&
    lines[0].spawnedBy.rootSessionId === identity.parent,
  'native lineage changed');
  return lines;
}

export function verifyManagedReturn(b, task) {
  const events = eventsAt(b.native);
  const lastText = events.flatMap(({ message }) => message?.role === 'assistant'
    ? message.content.filter(item => item.type === 'text').map(item => item.text) : []).at(-1);
  const failed = ['error', 'interrupted', 'cancelled'].includes(task.status);
  check((task.status === 'completed' || failed) &&
    ((failed && task.final_response == null) || (typeof lastText === 'string' && lastText === task.final_response)),
    'native return unavailable');
  return failed;
}

// No shell parser: match the complete canonical transport byte for byte.
// The payload is the UTF-8 /bin/sh -c argument, not a client-authored receipt.
export function managedCalls(events, binding, terminal) {
  const calls = new Map();
  const tokens = new Set();
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content) {
        if (item.type !== 'toolCall') continue;
        check(['read', 'apply_patch', 'bash'].includes(item.name), 'unknown execution tool');
        check(typeof item.id === 'string' && item.id && !calls.has(item.id), 'duplicate native call');
        const call = { tool: item.name, done: false };
        if (item.name === 'bash') {
          const args = item.arguments;
          check(typeof args?.command === 'string' && Object.keys(args).every(k =>
            ['command', 'description', 'timeout', 'run_in_background', 'auto_reap_minutes', 'cols', 'rows'].includes(k)),
          'unknown bash transport option');
          const head = prefix(binding);
          const token = args.command.slice(head.length, head.length + 32);
          const quoted = args.command.slice(head.length + 33);
          const command = quoted.slice(1, -1).replaceAll("'\\''", "'");
          check(/^[0-9a-f]{32}$/u.test(token) && command && !command.includes('\0') &&
            args.command === `${head}${token} ${quote(command)}` && !tokens.has(token), 'unmatched bash transport');
          tokens.add(token);
          Object.assign(call, { token, command, call_id: item.id });
        }
        calls.set(item.id, call);
      }
    } else if (message?.role === 'toolResult') {
      const call = calls.get(message.toolCallId);
      check(call && !call.done && message.toolName === call.tool, 'unmatched native result');
      if (call.tool === 'bash') check(!message.isError, 'failed native transport');
      call.done = true;
    }
  }
  check(!terminal || [...calls.values()].every(call => call.done), 'missing native result');
  return [...calls.values()].filter(call => call.tool === 'bash');
}

export function bindManaged(root, input, native, resume) {
  check(process.platform === 'linux', 'unsupported producer platform');
  if (!resume) requiredAssignment(root, input);
  const producer = identity(root, input);
  const dir = storage(root, input, resume);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  owned(dirname(dir), true);
  const b = { id: randomBytes(16).toString('hex'), key: executionKey(input, resume), native, input, ...(resume ? { resume } : {}),
    state_root: root, worktree: realpathSync(resolve(root, input.worktree)), producer, node: realpathSync(process.execPath) };
  check(!eventsAt(native).some(({ message }) => message?.role === 'assistant' &&
    message.content.some(i => i.type === 'toolCall' && i.name !== 'read')), 'late registration');
  // Reserve the slot before creating the command store. An interrupted
  // enrollment must not silently become a legacy observation.
  check(resume || !lstatSync(enrollment(root, input, true), { throwIfNoEntry: false }), 'resume already enrolled');
  write(enrollment(root, input, resume), { id: b.id, key: b.key });
  mkdirSync(dir, { mode: 0o700 });
  const binary = join(dir, 'supervisor');
  execFileSync('/usr/bin/cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', source, '-o', binary]);
  chmodSync(binary, 0o700);
  const probe = spawnSync(binary, ['/bin/true'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  check(probe.status === 0 && /^start [1-9]\d* \d+\nexit 0\nsettled\n$/u.test(probe.output[3]), 'subreaper unavailable');
  write(join(dir, 'binding'), { ...b, binary: hash(readFileSync(binary)) });
  return { execution_id: b.id, transport_prefix: prefix(b) };
}

export function managedBinding(root, input, resume) {
  const dir = storage(root, input, resume);
  const slot = enrollment(root, input, resume);
  const required = !resume && requiredAssignment(root, input);
  if (!lstatSync(dir, { throwIfNoEntry: false }) && !lstatSync(slot, { throwIfNoEntry: false })) {
    check(!required, 'prospective managed enrollment required');
    // null selects the historical original (which can be legacy); an
    // unqualified admission cannot ignore a reserved follow-up slot.
    check(resume !== undefined || !lstatSync(enrollment(root, input, true), { throwIfNoEntry: false }),
      'resume requires its recovery context');
    return null;
  }
  check(process.platform === 'linux', 'unsupported managed observation platform');
  owned(dirname(dir), true);
  owned(dir, true);
  const b = read(join(dir, 'binding'));
  check(isDeepStrictEqual(read(slot), { id: b.id, key: b.key }) &&
    root === b.state_root && b.resume === (resume ?? undefined) && b.key === executionKey(input, resume) && isDeepStrictEqual(b.input, input) &&
    b.worktree === realpathSync(resolve(root, input.worktree)) && isDeepStrictEqual(b.producer, identity(root, input)) &&
    b.binary === hash(readFileSync(owned(join(dir, 'supervisor')))), 'changed producer or assignment');
  return b;
}

const streams = (dir, token) => ['stdout', 'stderr'].map(ext => join(dir, `${token}.${ext}`));
function processIdentity(pid) {
  check(Number.isSafeInteger(pid) && pid > 0, 'invalid producer pid');
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
  check(/^\d+$/u.test(fields[19]) && fields[0] !== 'Z', 'unobservable producer');
  return { pid, start_ticks: fields[19], boot: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() };
}
function claim(dir, fn) {
  const lock = join(dir, 'launch-lock');
  mkdirSync(lock);
  try { return fn(); } finally { rmdirSync(lock); }
}

export function launchManaged(root, b, token) {
  const dir = storage(root, b.input, b.resume);
  const call = managedCalls(eventsAt(b.native), b, false).find(item => item.token === token);
  check(call, 'no native request');
  const request = { id: b.id, call_id: call.call_id, token, argv: ['/bin/sh', '-c', call.command], cwd: b.worktree,
    producer_process: processIdentity(process.pid) };
  const started = new Date().toISOString();
  claim(dir, () => {
    check(!existsSync(join(dir, 'seal')), 'launch after seal');
    write(join(dir, `${token}.request`), request);
  });
  const receipt = superviseManaged(dir, token, request.argv, request.cwd);
  const record = { ...request, started, closed: new Date().toISOString(), ...receipt };
  write(join(dir, `${token}.tmp`), record);
  renameSync(join(dir, `${token}.tmp`), join(dir, `${token}.done`));
  return record;
}

export function superviseManaged(dir, token, argv, cwd, outputDir = dir) {
  const files = streams(outputDir, token);
  const out = openSync(files[0], 'wx', 0o600);
  let err;
  let run;
  try {
    err = openSync(files[1], 'wx', 0o600);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:PI_|OMO_|SENPI_)/u.test(key)));
    run = spawnSync(join(dir, 'supervisor'), argv, { cwd, env, stdio: ['ignore', out, err, 'pipe'] });
  } finally {
    closeSync(out);
    if (err !== undefined) closeSync(err);
  }
  const evidence = { status: run.status, signal: run.signal, error: run.error?.message ?? null,
    events: run.output?.[3]?.toString() ?? '' };
  write(join(outputDir, `${token}.events`), evidence);
  return { ...settledStatus(evidence), streams: files.map(path => hash(readFileSync(path))) };
}

function settledStatus(evidence) {
  const match = /^start ([1-9]\d*) (\d+)\n(exit|signal) (\d+)\nsettled\n$/u.exec(evidence.events);
  check(evidence.error === null && evidence.status === 0 && evidence.signal === null && match,
    'supervisor did not establish settlement');
  return { root_pid: Number(match[1]), root_start_ticks: match[2],
    exit_code: match[3] === 'exit' ? Number(match[4]) : null,
    signal: match[3] === 'signal' ? Number(match[4]) : null, settled: true };
}

export function superviseRecovery(root, binding, outputDir, token, argv) {
  const dir = storage(root, binding.input, binding.resume);
  const parent = join(dir, 'recovery');
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const run = join(parent, hash(JSON.stringify([outputDir, token])));
  mkdirSync(run, { mode: 0o700 });
  const request = { execution_id: binding.id, cwd: binding.worktree, argv, outputDir, token };
  write(join(run, 'request'), request);
  const receipt = superviseManaged(dir, token, argv, binding.worktree, outputDir);
  write(join(run, 'done'), { ...request, ...receipt });
  return receipt;
}

export function reconcileManaged(root, b, seal = false) {
  const dir = storage(root, b.input, b.resume);
  const calls = managedCalls(eventsAt(b.native), b, true);
  const tokens = calls.map(c => c.token).sort();
  const files = readdirSync(dir);
  const requests = files.filter(name => name.endsWith('.request')).map(n => n.slice(0, -8)).sort();
  check(tokens.length > 0 && isDeepStrictEqual(requests, tokens), 'native/producer coverage mismatch');
  check(files.every(name => ['binding', 'supervisor', 'seal', 'recovery'].includes(name) ||
    tokens.some(token => ['request', 'stdout', 'stderr', 'events', 'tmp', 'done'].includes(name.slice(token.length + 1)) &&
      name.startsWith(`${token}.`))), 'unmatched producer evidence');
  if (seal) claim(dir, () => { if (!existsSync(join(dir, 'seal'))) write(join(dir, 'seal'), { id: b.id, tokens }); });
  check(isDeepStrictEqual(read(join(dir, 'seal')), { id: b.id, tokens }), 'missing or inconsistent seal');
  const pending = [];
  for (const c of calls) {
    const { producer_process, ...request } = read(join(dir, `${c.token}.request`));
    check(isDeepStrictEqual(request, { id: b.id, call_id: c.call_id, token: c.token,
      argv: ['/bin/sh', '-c', c.command], cwd: b.worktree }), 'launch identity mismatch');
    if (!lstatSync(join(dir, `${c.token}.done`), { throwIfNoEntry: false })) {
      if (files.includes(`${c.token}.events`)) settledStatus(read(join(dir, `${c.token}.events`)));
      check(isDeepStrictEqual(producer_process, processIdentity(producer_process.pid)), 'lost producer before settlement');
      pending.push({ pid: producer_process.pid, command: c.command,
        attribution: { kind: 'registered-command-pending', execution_id: b.id, token: c.token } });
      continue;
    }
    const receipt = read(join(dir, `${c.token}.done`));
    check(isDeepStrictEqual(receipt.producer_process, producer_process) &&
      Object.keys(request).every(k => isDeepStrictEqual(receipt[k], request[k])) &&
      Number.isFinite(Date.parse(receipt.started)) && Date.parse(receipt.closed) >= Date.parse(receipt.started) &&
      Object.entries(settledStatus(read(join(dir, `${c.token}.events`)))).every(([k, v]) => receipt[k] === v) &&
      isDeepStrictEqual(receipt.streams, streams(dir, c.token).map(path => hash(readFileSync(owned(path))))),
    'incomplete or contradictory receipt');
  }
  if (files.includes('recovery')) {
    for (const name of readdirSync(join(dir, 'recovery'))) {
      const run = join(dir, 'recovery', name);
      const request = read(join(run, 'request'));
      const receipt = read(join(run, 'done'));
      check(name === hash(JSON.stringify([request.outputDir, request.token])) && request.execution_id === b.id &&
        request.cwd === b.worktree && Object.keys(request).every(k => isDeepStrictEqual(receipt[k], request[k])) &&
        Object.entries(settledStatus(read(join(request.outputDir, `${request.token}.events`)))).every(([k, v]) => receipt[k] === v) &&
        isDeepStrictEqual(receipt.streams, streams(request.outputDir, request.token).map(path => hash(readFileSync(owned(path))))),
      'incomplete registered recovery command');
    }
  }
  return pending;
}

// Worker transport can only wait/read. It never starts the payload.
if (process.argv[1] === modulePath) {
  const [op, root, key, id, token, command] = process.argv.slice(2);
  check(op === 'wait' && /^[a-f0-9]{64}$/u.test(key) && /^[a-f0-9]{32}$/u.test(id) &&
    /^[a-f0-9]{32}$/u.test(token) && command && process.argv.length === 8 && realpathSync(root) === root, 'invalid wait');
  const dir = join(root, '.omo', 'managed-execution', key);
  const binding = read(join(dir, 'binding'));
  check(binding.key === key && binding.id === id && isDeepStrictEqual(binding, managedBinding(root, binding.input, binding.resume)), 'stale transport');
  await new Promise((done, fail) => {
    const path = join(dir, `${token}.done`);
    const observe = () => { if (existsSync(path)) { clearTimeout(deadline); watcher.close(); done(); } };
    const watcher = watch(dir, observe);
    const deadline = setTimeout(() => { watcher.close(); fail(new Error('managed transport timeout')); }, 1_800_000);
    watcher.on('error', error => { clearTimeout(deadline); fail(error); });
    observe();
  });
  const receipt = read(join(dir, `${token}.done`));
  check(receipt.id === id && receipt.argv[2] === command, 'wrong response');
  const [out, err] = streams(dir, token);
  process.stdout.write(readFileSync(out));
  process.stderr.write(readFileSync(err));
  process.stderr.write(`\nmanaged exit=${receipt.exit_code} signal=${receipt.signal}\n`);
}
