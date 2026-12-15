import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmdirSync, watch, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isolatedCommand, isolatedProfile } from './isolated-fix-back.mjs';
import { completedDelivery, deliveryEvidence, isManagedCommand, isManagedToken, observeStructuredCalls,
  parseManagedRequest, publishDelivery, publishedDelivery, publishManagedEvidence, quoteManagedArgument as quote, readDelivery,
  readSubmission, reserveSubmission, structuredTransport } from './managed-request.mjs';

const modulePath = fileURLToPath(import.meta.url);
const source = join(dirname(modulePath), 'managed-execution-supervisor.c');
const requestSource = join(dirname(modulePath), 'managed-request.mjs');
const requestMcpSource = join(dirname(modulePath), 'managed-request-mcp.mjs');
const isolationSource = join(dirname(modulePath), 'isolated-fix-back.mjs');
const laneSources = ['lane-checkpoint.mjs', 'lane-adjustment.mjs', 'independent-attempt.mjs', 'attempt-observation.mjs', 'lane-environment.mjs',
  'issue-ownership.mjs', 'issue-ownership-git.mjs'].map(name => join(dirname(modulePath), name));
const codeRoot = resolve(dirname(modulePath), '../../../..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, reason) => { if (!ok) throw new TypeError(`managed execution: ${reason}`); };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const keyFor = input => hash(JSON.stringify(canonical(input)));
const executionKey = (input, resume) => resume ? keyFor([input, resume]) : keyFor(input);
export const isTransportRestart = value => typeof value === 'string' && /^transport-restart:[a-f0-9]{64}$/u.test(value);
export class StructuredRequestRejected extends TypeError {
  constructor() {
    super('managed execution: structured transport rejected before launch');
  }
}
const storage = (root, input, resume) => join(root, '.omo', 'managed-execution', executionKey(input, resume));
// Locate the enrollment independently of descriptive Input fields. A changed
// title, URL, blocker or PR claim must not select legacy by changing keyFor.
const enrollment = (root, i, resume) => join(dirname(storage(root, i)), `${hash(JSON.stringify([
  i.lane_id, i.issue_number, i.mode, i.fix_back_attempt, i.starting_head_sha, i.preflight_sha256,
  ...(resume ? [isTransportRestart(resume) || (typeof resume === 'string' && /^(?:adoption|unstarted):[a-f0-9]{64}$/u.test(resume))
    ? resume : 'unchanged-head-resume'] : []),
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
const producerSources = [modulePath, source, join(dirname(modulePath), 'workflow-preparation.mjs'),
  join(dirname(modulePath), 'lane-v4-cli.mjs')];
function sourceInventory(directory, head, paths) {
  return paths.map(path => {
    const name = relative(codeRoot, path);
    const file = join(directory, name);
    const digest = hash(git(directory, 'cat-file', 'blob', `${head}:${name}`));
    check(realpathSync(file) === file && hash(readFileSync(file)) === digest, 'producer source differs from committed inventory');
    return [name, digest];
  });
}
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
function identity(root, input, transport) {
  const repo = managedRoots(root, input);
  const head = gitText(codeRoot, 'rev-parse', '--verify', 'HEAD^{commit}');
  check(!gitText(codeRoot, 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') &&
    git(codeRoot, 'ls-files', '-v', '-z').toString().split('\0').filter(Boolean).every(entry => entry.startsWith('H ')),
    'producer checkout is not clean');
  const files = sourceInventory(codeRoot, head, [...producerSources, isolationSource, requestSource, ...laneSources,
    ...(transport === structuredTransport ? [requestMcpSource] : [])]);
  return { root: codeRoot, common: repo, head, files };
}
const prefix = (b, module = modulePath) => `${quote(b.node)} ${quote(module)} wait ${quote(b.state_root)} ${b.key} ${b.id} `;
export const managedMarker = input => `Fluo managed dispatch: ${keyFor(input)}`;

function requiredAssignment(root, input) {
  const path = requirement(root, input);
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  check(isDeepStrictEqual(read(path), { key: keyFor(input) }), 'prospective assignment changed');
  return true;
}

export function requireManagedDispatch(root, input) {
  isolatedProfile(root, input);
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

function eventsAt(identity, watching = false) {
  check(realpathSync(identity.sessionPath) === identity.sessionPath &&
    dirname(identity.sessionPath).endsWith(`/children/${identity.id}/sessions/${identity.id}`), 'noncanonical native source');
  const text = readFileSync(identity.sessionPath, 'utf8');
  const rows = text.trimEnd().split('\n');
  const lines = rows.flatMap((row, index) => {
    try {
      return [JSON.parse(row)];
    } catch (error) {
      // The wait-only reader can catch the next append event; launch and seal
      // still require a complete, valid snapshot.
      if (watching && index > 0 && index === rows.length - 1 && !text.endsWith('\n')) return [];
      throw error;
    }
  });
  check(lines[0].type === 'session' && lines[0].id === identity.child &&
    lines[0].spawnedBy?.taskId === identity.id && lines[0].spawnedBy.parentSessionId === identity.parent &&
    lines[0].spawnedBy.rootSessionId === identity.parent,
  'native lineage changed');
  return lines;
}

export function completedNativeResults(raw) {
  if (typeof raw !== 'string') return [];
  const blocks = [...raw.matchAll(/```json\s*\n([\s\S]*?)\n```/gu)].map((match) => match[1]);
  const candidates = [];
  for (const text of blocks.length ? blocks : [raw]) {
    try {
      const result = JSON.parse(text);
      if (result?.result === 'completed') candidates.push(result);
    } catch { /* Prose is not a machine Result. */ }
  }
  return candidates;
}

function assistantText(message) {
  const texts = message?.content.filter(item => item.type === 'text').map(item => item.text) ?? [];
  // OmO may split one terminal response around thinking blocks and append
  // an empty block. Never search earlier turns or accept only a suffix.
  return texts.length && texts.every(text => typeof text === 'string') ? texts.join('') : undefined;
}

export function verifyManagedReturn(b, task) {
  const events = eventsAt(b.native);
  const lastText = assistantText(events.findLast(({ message }) => message?.role === 'assistant')?.message);
  const failed = ['error', 'interrupted', 'cancelled'].includes(task.status);
  check((task.status === 'completed' || failed) &&
    ((failed && task.final_response == null) || (typeof lastText === 'string' && lastText === task.final_response)),
    'native return unavailable');
  return failed;
}

// No shell parser: match the complete canonical transport byte for byte.
// The payload is the UTF-8 /bin/sh -c argument, not a client-authored receipt.
export function managedCalls(events, binding, terminal) {
  return nativeCalls(events, binding, terminal, modulePath);
}

export function managedRequests(binding) {
  if (binding.transport === structuredTransport) {
    return observeStructuredCalls(eventsAt(binding.native, true), false).submissions
      .map(call => ({ ...call, lane_argv: ['managed-run', '--call-id', call.call_id] }));
  }
  return managedCalls(eventsAt(binding.native), binding, false)
    .map(call => ({ ...call, lane_argv: ['managed-run', '--token', call.token] }));
}

// Keep receiver liveness outside the immutable producer inventory. A reused
// PID is not ownership: compare process start ticks and boot identity too.
function receiverOwner(dir, binding) {
  const file = `${dir}.receiver`;
  if (!present(file)) return null;
  const owner = read(file);
  check(owner.execution_id === binding.id && validProcessIdentity(owner.process), 'invalid receiver identity');
  return owner;
}

function reserveReceiver(dir, binding) {
  const current = processIdentity(process.pid);
  check(validProcessIdentity(current), 'unobservable receiver');
  claim(dir, () => {
    const previous = receiverOwner(dir, binding);
    check(!previous || !liveProducer(previous.process), 'receiver already running');
    const temp = `${dir}.receiver-${randomBytes(16).toString('hex')}`;
    write(temp, { execution_id: binding.id, process: current });
    renameSync(temp, `${dir}.receiver`);
  });
}

// One authenticated lead process per worker, not one model turn per command.
// Watch before announcing readiness; rescan after every close and on missed events.
export function serveManaged({ binding, observe }, run, emit) {
  const dir = storage(binding.state_root, binding.input, binding.resume);
  const { id: task_id, epoch, sessionPath } = binding.native;
  const identity = { execution_id: binding.id, task_id, epoch };
  const completed = new Set();
  reserveReceiver(dir, binding);
  return new Promise((resolve, reject) => {
    let watcher;
    let timer;
    let stopped = false;
    let ready = false;
    const stop = error => {
      stopped = true;
      clearTimeout(timer);
      watcher?.close();
      if (error) reject(error);
      else resolve({ status: 'worker-terminal', ...identity });
    };
    const schedule = delay => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(scan, delay);
    };
    function scan() {
      try {
        const live = observe();
        const calls = managedCalls(eventsAt(binding.native, live), binding, !live);
        if (!ready) {
          check(live && !present(join(dir, 'seal')), 'receiver cannot release a closed execution');
          for (const call of calls) {
            check(call.automatic, 'receiver only supports native auto calls');
            if (present(join(dir, `${call.token}.request`))) {
              check(!observeCommand(dir, binding, call).pending, 'prior producer still active');
            } else check(!call.done, 'receiver cannot attach to an unserved return');
          }
          ready = true;
          const transport_prefix = prefix(binding);
          emit({ status: 'ready', ...identity, transport_prefix,
            identity_command: `${transport_prefix}auto 'pwd -P && git branch --show-current && git rev-parse --verify HEAD^{commit}'` });
        }
        for (const call of calls) {
          if (completed.has(call.token)) continue;
          check(call.automatic, 'receiver only supports native auto calls');
          const path = join(dir, `${call.token}.request`);
          if (!present(path)) {
            check(live && !call.done, 'unserved automatic request already returned');
            // Never derive a workload from the watcher or from a worker-supplied file.
            // The normal run gate re-reads the actual native call and owns the claim.
            run(call.token);
          }
          const { pending, receipt } = observeCommand(dir, binding, call);
          if (pending) {
            check(live, 'producer still active at worker return');
            return schedule(500);
          }
          completed.add(call.token);
          emit({ status: 'closed', ...identity, token: call.token, exit_code: receipt.exit_code,
            signal: receipt.signal, settled: receipt.settled });
          return schedule(0);
        }
        if (!live) return stop();
        schedule(1000);
      } catch (error) {
        stop(error);
      }
    }
    try {
      watcher = watch(sessionPath, () => schedule(0));
      watcher.on('error', stop);
      scan();
    } catch (error) {
      stop(error);
    }
  });
}

function nativeCalls(events, binding, terminal, module) {
  const calls = new Map();
  const tokens = new Set();
  const automaticCommands = new Set();
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content) {
        if (item.type !== 'toolCall') continue;
        check(['read', 'apply_patch', 'bash'].includes(item.name), 'unknown execution tool');
        check(typeof item.id === 'string' && item.id && !calls.has(item.id), 'duplicate native call');
        const call = { tool: item.name, done: false };
        if (item.name === 'bash') {
          const request = parseManagedRequest(item.arguments, prefix(binding, module), binding, item.id);
          check(!tokens.has(request.token), 'unmatched bash transport');
          tokens.add(request.token);
          if (request.automatic) {
            check(!automaticCommands.has(request.command), 'ambiguous automatic request');
            automaticCommands.add(request.command);
          }
          Object.assign(call, request);
        }
        calls.set(item.id, call);
      }
    } else if (message?.role === 'toolResult') {
      const call = calls.get(message.toolCallId);
      check(call && !call.done && message.toolName === call.tool, 'unmatched native result');
      if (call.tool === 'bash') check(!message.isError, 'failed native transport');
      if (call.automatic) automaticCommands.delete(call.command);
      call.done = true;
    }
  }
  check(!terminal || [...calls.values()].every(call => call.done), 'missing native result');
  return [...calls.values()].filter(call => call.tool === 'bash');
}

const receiverOnly = resume => typeof resume === 'string' && resume.startsWith('unstarted:');

export function bindManaged(root, input, native, resume, transport, serve = false) {
  check(process.platform === 'linux', 'unsupported producer platform');
  if (receiverOnly(resume)) check(serve && !transport, 'unstarted restart requires --serve');
  check(transport === undefined || transport === structuredTransport, 'unrecognized managed transport');
  if (isTransportRestart(resume)) {
    check(transport === structuredTransport && requiredAssignment(root, input) &&
      managedBinding(root, input, null)?.transport === structuredTransport, 'unreserved transport restart');
  }
  if (!resume) requiredAssignment(root, input);
  const producer = identity(root, input, transport);
  const isolation = isolatedProfile(root, input);
  if (isolation) {
    const probe = isolatedCommand(root, input.issue_number, isolation.sandbox, ['/bin/true']);
    execFileSync(probe[0], probe.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
  }
  const dir = storage(root, input, resume);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  owned(dirname(dir), true);
  const b = { id: randomBytes(16).toString('hex'), key: executionKey(input, resume), native, input, ...(resume ? { resume } : {}),
    ...(transport ? { transport } : {}),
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
  write(join(dir, 'binding'), { ...b, ...(isolation ? { isolation } : {}), binary: hash(readFileSync(binary)) });
  return { execution_id: b.id, ...(transport ? { transport } : { transport_prefix: prefix(b) }),
    requests_argv: [b.node, modulePath, 'requests', root, b.key, b.id] };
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
    isDeepStrictEqual(b.isolation ?? null, isolatedProfile(root, input)) &&
    root === b.state_root && b.resume === (resume ?? undefined) && b.key === executionKey(input, resume) && isDeepStrictEqual(b.input, input) &&
    (b.transport === undefined || b.transport === structuredTransport) &&
    b.worktree === realpathSync(resolve(root, input.worktree)) && isDeepStrictEqual(b.producer, identity(root, input, b.transport)) &&
    b.binary === hash(readFileSync(owned(join(dir, 'supervisor')))), 'changed producer or assignment');
  return b;
}

// Authenticate historical custody without settling or admitting the missing run.
export function historicalProducer(root, input, native) {
  return historicalEnrollment(root, input, native);
}

// Absence of receipts alone cannot distinguish no work from a lost command.
// Authenticate the original producer and allow only completed read calls.
export function unstartedArchive(root, input, native, task) {
  const proof = historicalProducer(root, input, native);
  const dir = storage(root, input);
  const binding = read(join(dir, 'binding'));
  const owner = receiverOwner(dir, binding);
  check(!binding.isolation && owner && !liveProducer(owner.process) &&
    isDeepStrictEqual(readdirSync(dir).sort(), ['binding', 'supervisor']),
  'expected stopped receiver and untouched command store');
  return { ...proof, receiver: owner, reads: unstartedReads(native, task, proof.session_sha256) };
}

// A reservation is not an enrollment. Never fall back to this proof when
// any part of the old producer or its receiver exists.
export function reservedArchive(root, input, native, task) {
  const dir = storage(root, input);
  owned(dirname(dir), true);
  check(pendingManagedDispatch(root, input) && !present(`${dir}.receiver`) &&
    !present(enrollment(root, input, true)) && !isolatedProfile(root, input),
  'expected an untouched managed reservation');
  const session_sha256 = hash(readFileSync(native.sessionPath));
  const requirement_sha256 = hash(readFileSync(owned(requirement(root, input))));
  const reads = unstartedReads(native, task, session_sha256);
  check(pendingManagedDispatch(root, input) && !present(`${dir}.receiver`) &&
    requirement_sha256 === hash(readFileSync(owned(requirement(root, input)))), 'reservation changed during observation');
  return { session_sha256, requirement_sha256, reads };
}

function unstartedReads(native, task, sessionHash) {
  check(task.status === 'completed' && typeof task.final_response === 'string' &&
    !verifyManagedReturn({ native }, task) && !completedNativeResults(task.final_response).length,
  'expected terminal without Result');
  const events = eventsAt(native);
  const calls = new Set();
  const pending = new Set();
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      check(!completedNativeResults(assistantText(message)).length, 'unexpected prior Result');
      for (const item of message.content) {
        if (item.type === 'thinking') continue;
        if (item.type === 'text') {
          check(typeof item.text === 'string' && !completedNativeResults(item.text).length, 'unexpected prior Result');
          continue;
        }
        check(item.type === 'toolCall' && item.name === 'read' && typeof item.id === 'string' &&
          item.id && !calls.has(item.id), 'unstarted assignment contains non-read or duplicate call');
        calls.add(item.id);
        pending.add(item.id);
      }
    } else if (message?.role === 'toolResult') {
      check(message.toolName === 'read' && message.isError === false && pending.delete(message.toolCallId),
        'unmatched or failed read');
    } else if (message) {
      check(message.role === 'user', 'unexpected native activity');
    }
  }
  check(!pending.size && sessionHash === hash(readFileSync(native.sessionPath)),
    'incomplete reads or changed unstarted session');
  return calls.size;
}

function historicalEnrollment(root, input, native, resume) {
  const dir = owned(storage(root, input, resume), true);
  const b = read(join(dir, 'binding'));
  const repo = managedRoots(root, input);
  check((resume ? b.resume === resume && !b.isolation : !b.resume) && !b.transport
    && isDeepStrictEqual(b.native, native) && requiredAssignment(root, input)
    && b.state_root === root && b.worktree === resolve(root, input.worktree) && b.key === executionKey(input, resume)
    && isDeepStrictEqual(input, b.input) && isDeepStrictEqual(read(enrollment(root, input, resume)), { id: b.id, key: b.key })
    && b.binary === hash(readFileSync(owned(join(dir, 'supervisor')))), 'unverified historical producer');
  verifyHistoricalSource(b, repo);
  return { execution: b.id, producer: b.producer, session_sha256: hash(readFileSync(native.sessionPath)),
    binding_sha256: hash(readFileSync(join(dir, 'binding'))) };
}

// Neither the late epoch nor its wait-only call can admit a Result. Recheck
// the original sealed commands without repairing receipts or launching work.
export function settledFollowupArchive(root, input, first, next, resume) {
  check(/^[a-f0-9]{64}$/u.test(resume), 'invalid follow-up digest');
  check([first, next].every(record => completedNativeResults(record.task.final_response).length === 0),
    'cannot archive a completed native Result');
  const proof = historicalProducer(root, input, first.identity);
  const followup = historicalEnrollment(root, input, next.identity, resume);
  const inspect = (record, evidence, key) => {
    const dir = storage(root, input, key);
    const binding = read(join(dir, 'binding'));
    const events = eventsAt(record.identity);
    check(!binding.isolation && record.task.host_session?.session_path === record.identity.sessionPath
      && record.task.status === 'completed' && !verifyManagedReturn(binding, record.task)
      && !events.some(({ message }) => message?.role === 'assistant' &&
        message.content.some(item => item.type === 'toolCall' && item.name === 'apply_patch'))
      && evidence.session_sha256 === hash(readFileSync(record.identity.sessionPath)), 'changed native follow-up');
    const calls = nativeCalls(events, binding, true, join(evidence.producer.root, relative(codeRoot, modulePath)));
    return { calls, dir, binding, files: readdirSync(dir).sort() };
  };
  const original = inspect(first, proof);
  const tokens = original.calls.map(call => call.token).sort();
  check(tokens.length > 0 && isDeepStrictEqual(read(join(original.dir, 'seal')), { id: proof.execution, tokens })
    && isDeepStrictEqual(original.files, ['binding', 'supervisor', 'seal', ...tokens.flatMap(token =>
      ['request', 'stdout', 'stderr', 'events', 'done'].map(ext => `${token}.${ext}`))].sort()),
  'unsealed original command inventory');
  for (const call of original.calls) {
    const { receipt } = observeCommand(original.dir, original.binding, call);
    check(receipt?.exit_code === 0 && receipt.signal === null && receipt.settled === true,
      'original command did not settle successfully');
  }
  const waiter = inspect(next, followup, resume);
  check(isDeepStrictEqual(waiter.files, ['binding', 'supervisor']) && waiter.calls.length === 1
    && waiter.calls[0].automatic && waiter.calls[0].command === 'pwd -P && git branch --show-current && git rev-parse --verify HEAD^{commit}',
  'not an unserved identity wait');
  return { ...proof, commands_sha256: hash(JSON.stringify(original.files.map(name => hash(readFileSync(owned(join(original.dir, name))))))),
    followup: { ...followup, key: waiter.binding.key, task_id: next.identity.id, terminal_epoch: next.task.run_start_epoch,
      terminal_at: next.task.terminal_at } };
}

// Never seal, repair, submit, or admit a partial run. Only a contiguous
// prefix of closed commands followed by unserved auto waits can be archived.
export function unservedTailArchive(root, input, native, task) {
  const proof = historicalProducer(root, input, native);
  const dir = storage(root, input);
  const binding = read(join(dir, 'binding'));
  check(task.status === 'completed' && task.host_session?.session_path === native.sessionPath
    && !verifyManagedReturn(binding, task) && !completedNativeResults(task.final_response).length,
  'expected terminal without Result');
  const calls = nativeCalls(eventsAt(native), binding, true, join(proof.producer.root, relative(codeRoot, modulePath)));
  const split = calls.findIndex(call => !present(join(dir, `${call.token}.request`)));
  check(split > 0 && calls.slice(split).every(call => call.automatic), 'expected unserved automatic tail');
  const files = ['binding', 'supervisor'];
  for (const call of calls.slice(0, split)) {
    const { receipt } = observeCommand(dir, binding, call);
    check(receipt?.settled === true && receipt.signal === null, 'original command not settled');
    for (const ext of ['request', 'events', 'done', 'stdout', 'stderr']) files.push(`${call.token}.${ext}`);
  }
  check(isDeepStrictEqual(readdirSync(dir).sort(), files.sort())
    && proof.session_sha256 === hash(readFileSync(native.sessionPath)), 'changed partial execution evidence');
  return { ...proof, unserved: calls.slice(split).map(call => call.token),
    commands_sha256: hash(JSON.stringify(files.map(name => hash(readFileSync(owned(join(dir, name))))))) };
}

// Archive only. An unmatched shell call may have side effects; an empty
// producer store cannot establish settlement or a structured rejection.
export function failedAutoArchive(root, input, native, task) {
  const proof = historicalProducer(root, input, native);
  const dir = storage(root, input);
  check(isDeepStrictEqual(readdirSync(dir).sort(), ['binding', 'supervisor']),
    'unexpected producer activity');
  check(task.status === 'completed' && task.host_session?.session_path === native.sessionPath
    && !verifyManagedReturn({ native }, task), 'missing terminal native response');
  const events = eventsAt(native);
  const calls = new Map();
  let failed;
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content) {
        if (item.type !== 'toolCall') continue;
        check(!failed && typeof item.id === 'string' && item.id && !calls.has(item.id)
          && ['read', 'bash'].includes(item.name), 'unexpected native activity');
        if (item.name === 'bash') {
          check(item.arguments?.run_in_background === false && typeof item.arguments.command === 'string',
            'not a foreground shell call');
          failed = item.id;
        }
        calls.set(item.id, item.name);
      }
    } else if (message?.role === 'toolResult') {
      check(calls.get(message.toolCallId) === message.toolName && calls.delete(message.toolCallId)
        && message.isError === (message.toolCallId === failed), 'unmatched native result');
    }
  }
  check(failed && !calls.size && proof.session_sha256 === hash(readFileSync(native.sessionPath)),
    'missing or changing failed native call');
  const b = read(join(dir, 'binding'));
  try {
    nativeCalls(events, b, true, join(proof.producer.root, relative(codeRoot, modulePath)));
  } catch (error) {
    if (error.message === 'managed execution: unmatched bash transport') return proof;
    throw error;
  }
  throw new TypeError('managed execution: expected an unmatched transport');
}

function verifyHistoricalSource(b, repo) {
  const old = b.producer;
  check(old.common === repo && common(old.root) === repo && old.root !== b.worktree &&
    realpathSync(old.root) === old.root && gitText(old.root, 'branch', '--show-current') === '' &&
    gitText(old.root, 'rev-parse', 'HEAD') === old.head && !gitText(old.root, 'status', '--porcelain') &&
    git(old.root, 'ls-files', '-v', '-z').toString().split('\0').filter(Boolean).every(entry => entry.startsWith('H ')),
  'original pinned producer changed');
  const inventory = sourceInventory(old.root, old.head, [...producerSources,
    ...[isolationSource, requestSource, ...laneSources].filter(path => existsSync(join(old.root, relative(codeRoot, path))))]);
  check(isDeepStrictEqual(old.files, inventory), 'unexpected original producer inventory');
}

export function interruptedFixBack(root, input, token) {
  const dir = owned(storage(root, input), true);
  const b = read(join(dir, 'binding'));
  const repo = managedRoots(root, input);
  check(input.mode === 'fix-back' && requiredAssignment(root, input) && !b.resume && !b.transport &&
    /^[0-9a-f]{32}$/u.test(token) && /^[0-9a-f]{32}$/u.test(b.id) &&
    b.state_root === root && b.worktree === resolve(root, input.worktree) && b.key === keyFor(input)
    && isDeepStrictEqual(input, b.input) && isDeepStrictEqual(read(enrollment(root, input)), { id: b.id, key: b.key })
    && b.binary === hash(readFileSync(owned(join(dir, 'supervisor')))), 'unverified original assignment');
  const old = b.producer;
  verifyHistoricalSource(b, repo);
  const calls = nativeCalls(eventsAt(b.native), b, true, join(old.root, relative(codeRoot, modulePath)));
  const tokens = calls.map(c => c.token).sort();
  const files = readdirSync(dir);
  check(tokens.includes(token) && isDeepStrictEqual(read(join(dir, 'seal')), { id: b.id, tokens })
    && isDeepStrictEqual(files.sort(), ['binding', 'supervisor', 'seal', ...tokens.flatMap(t =>
      ['request', 'stdout', 'stderr', ...(t === token ? [] : ['done', 'events'])].map(ext => `${t}.${ext}`))].sort()),
  'ambiguous interrupted command inventory');
  const currentBoot = processIdentity(process.pid).boot;
  const bootPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
  check(bootPattern.test(currentBoot), 'unavailable current boot identity');
  for (const call of calls) {
    const { producer_process, ...request } = read(join(dir, `${call.token}.request`));
    check(Number.isSafeInteger(producer_process?.pid) && producer_process.pid > 0
      && /^\d+$/u.test(producer_process.start_ticks)
      && bootPattern.test(producer_process.boot) && producer_process.boot !== currentBoot
      && isDeepStrictEqual(request, { id: b.id, call_id: call.call_id, token: call.token,
        cwd: b.worktree, argv: ['/bin/sh', '-c', call.command] }), 'unverified previous-boot request');
    if (call.token !== token) verifyReceipt(dir, { ...request, producer_process });
  }
  return { execution_id: b.id, native: b.native, producer: old, evidence_root: dir,
    requests: calls.map(call => ({ command: call.command, token: call.token,
      terminal: call.token === token ? 'unknown' : 'recorded' })),
    evidence: files.map(name => [name, hash(readFileSync(owned(join(dir, name))))]),
    session_sha256: hash(readFileSync(b.native.sessionPath)) };
}

const streams = (dir, token) => ['stdout', 'stderr'].map(ext => join(dir, `${token}.${ext}`));
const present = path => Boolean(lstatSync(path, { throwIfNoEntry: false }));
const bootIdentity = () => readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
const validProcessIdentity = p => Number.isSafeInteger(p?.pid) && p.pid > 0 &&
  typeof p.start_ticks === 'string' && /^\d+$/u.test(p.start_ticks) &&
  typeof p.boot === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(p.boot);
function processIdentity(pid) {
  check(Number.isSafeInteger(pid) && pid > 0, 'invalid producer pid');
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
  check(/^\d+$/u.test(fields[19]), 'unobservable producer');
  return fields[0] === 'Z' ? null : { pid, start_ticks: fields[19], boot: bootIdentity() };
}
function liveProducer(producer) {
  if (producer.boot !== bootIdentity()) return false;
  try {
    return isDeepStrictEqual(producer, processIdentity(producer.pid));
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    return false;
  }
}
function claim(dir, fn) {
  const lock = join(dir, 'launch-lock');
  mkdirSync(lock);
  try { return fn(); } finally { rmdirSync(lock); }
}

export function launchManaged(root, b, token, withClaim) {
  check(b.transport === undefined, 'structured transport requires a native call ID');
  if (receiverOnly(b.resume)) check(typeof withClaim === 'function', 'unstarted restart is receiver only');
  check(isManagedToken(token), 'invalid managed token');
  const dir = storage(root, b.input, b.resume);
  const publish = observe => claim(dir, () => {
    const calls = managedRequests(b);
    const call = calls.find(item => item.token === token);
    check(call, 'no native request');
    if (receiverOnly(b.resume)) check(call.automatic && receiverOwner(dir, b), 'expected receiver-owned auto request');
    const path = join(dir, `${token}.request`);
    if (present(path)) return { existing: observeCommand(dir, b, call, true) };
    const receiver = receiverOwner(dir, b);
    check(!receiver || isDeepStrictEqual(receiver.process, processIdentity(process.pid)),
      'receiver owns new calls; reattach the service');
    check(!existsSync(join(dir, 'seal')), 'launch after seal');
    check(!call.automatic || !call.done, 'automatic request already returned');
    check(!['stdout', 'stderr', 'events', 'tmp', 'done'].some(ext => present(join(dir, `${token}.${ext}`))),
      'producer evidence without request');
    for (const other of calls) {
      if (other.token !== token && other.command === call.command && present(join(dir, `${other.token}.request`))) {
        check(!observeCommand(dir, b, other).pending, 'matching command already running; reattach to its token');
      }
    }
    const request = { ...expectedRequest(b, call), producer_process: processIdentity(process.pid) };
    check(validProcessIdentity(request.producer_process), 'unobservable producer');
    if (receiver || withClaim) {
      check(receiver && observe?.(), 'missing receiver or worker already returned');
      const latest = managedRequests(b).find(item => item.token === token);
      check(latest && !latest.done && isDeepStrictEqual(latest, call), 'automatic request already returned or changed');
    }
    write(path, request);
    return { request };
  });
  // Take the writer lock before the launch lock; read native calls only
  // after all external checks. Never hold either lock through supervision.
  const claimed = withClaim ? withClaim(publish) : publish();
  if (claimed.existing) return claimed.existing.pending ?? claimed.existing.receipt;
  return closeManaged(dir, claimed.request, b.isolation);
}

function closeManaged(dir, request, isolation) {
  superviseManaged(dir, request.token, request.argv, request.cwd, dir, isolation);
  const record = recoverableReceipt(dir, request, isolation);
  publishReceipt(dir, request.token, record);
  return record;
}

const commandFiles = ['request', 'stdout', 'stderr', 'events', 'tmp', 'done'];
const commandEvidence = (dir, token) => commandFiles.some(ext => present(join(dir, `${token}.${ext}`)));
const withToken = (submission, intake) => ({ ...submission, token: intake.token });

export function launchStructured(root, b, callId) {
  check(b.transport === structuredTransport && b.state_root === root, 'structured transport not enrolled');
  const dir = storage(root, b.input, b.resume);
  const claimed = claim(dir, () => {
    const calls = managedRequests(b);
    const call = calls.find(item => item.call_id === callId);
    check(call, 'no registered structured submission');
    check(!present(join(dir, 'seal')), 'launch after seal');
    let intake = readSubmission(root, b, call);
    if (intake && present(join(dir, `${intake.token}.request`))) {
      check(!intake.rejection, 'rejected submission has execution evidence');
      return { call, intake, observed: observeCommand(dir, b, withToken(call, intake), true) };
    }
    check(intake?.rejection || !publishedDelivery(root, call.handle), 'structured delivery without launch claim');
    // Do not create a new launch while a matching, distinct call is active.
    // If that producer is missing, observeCommand fails closed.
    for (const other of calls) {
      if (other.call_id === callId || other.command !== call.command) continue;
      const prior = readSubmission(root, b, other);
      if (prior && present(join(dir, `${prior.token}.request`))) {
        check(!observeCommand(dir, b, withToken(other, prior), true).pending,
          'matching command already running; observe its original handle');
      }
    }
    intake ??= reserveSubmission(root, b, call);
    check(!commandEvidence(dir, intake.token), 'structured evidence without matching launch claim');
    if (intake.rejection) {
      return { call, intake, delivery: publishDelivery(root, completedDelivery(call, intake)) };
    }
    // A reserved launch without its claim can be resumed: only this claim
    // admits a supervisor, and once written it is never replayed.
    const request = { ...expectedRequest(b, withToken(call, intake)), producer_process: processIdentity(process.pid) };
    check(validProcessIdentity(request.producer_process), 'unobservable producer');
    publishManagedEvidence(join(dir, `${intake.token}.request`), request);
    return { call, intake, request };
  });
  const { call, intake, request, observed, delivery } = claimed;
  if (delivery) return delivery;
  if (observed?.pending) return { handle: call.handle, status: 'pending' };
  const receipt = observed?.receipt ?? closeManaged(dir, request, b.isolation);
  return publishDelivery(root, completedDelivery(call, intake, receipt, streams(dir, intake.token)));
}

export function superviseManaged(dir, token, argv, cwd, outputDir = dir, isolation) {
  const started = new Date().toISOString();
  const files = streams(outputDir, token);
  const out = openSync(files[0], 'wx', 0o600);
  let err;
  let run;
  try {
    err = openSync(files[1], 'wx', 0o600);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:PI_|OMO_|SENPI_)/u.test(key)));
    const payload = isolation
      ? isolatedCommand(dirname(dirname(cwd)), isolation.issue, isolation.sandbox, argv) : argv;
    run = spawnSync(join(dir, 'supervisor'), payload, { cwd, env, stdio: ['ignore', out, err, 'pipe'] });
  } finally {
    closeSync(out);
    if (err !== undefined) closeSync(err);
  }
  const evidence = { status: run.status, signal: run.signal, error: run.error?.message ?? null,
    events: run.output?.[3]?.toString() ?? '', started, closed: new Date().toISOString(),
    streams: streamDigests(outputDir, token), ...(isolation ? { isolation_sha256: isolation.sha256 } : {}) };
  write(join(outputDir, `${token}.events`), evidence);
  return { ...settledStatus(evidence), ...(isolation ? { isolation_sha256: isolation.sha256 } : {}),
    streams: evidence.streams };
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
  const receipt = superviseManaged(dir, token, argv, binding.worktree, outputDir, binding.isolation);
  write(join(run, 'done'), { ...request, ...receipt });
  return receipt;
}

const streamDigests = (dir, token) => streams(dir, token).map(path => hash(readFileSync(owned(path))));
const expectedRequest = (b, call) => ({ id: b.id, call_id: call.call_id, token: call.token,
  argv: ['/bin/sh', '-c', call.command], cwd: b.worktree });
const validReceiptTimes = value => Number.isFinite(Date.parse(value.started)) &&
  Date.parse(value.closed) >= Date.parse(value.started);

function verifyReceipt(dir, request, isolation) {
  const receipt = read(join(dir, `${request.token}.done`));
  const evidence = read(join(dir, `${request.token}.events`));
  const recordedSettlement = ['started', 'closed', 'streams', 'isolation_sha256'];
  check(receipt.isolation_sha256 === isolation?.sha256
    && Object.keys(request).every(k => isDeepStrictEqual(receipt[k], request[k])) &&
    validReceiptTimes(receipt) &&
    Object.entries(settledStatus(evidence)).every(([k, v]) => receipt[k] === v) &&
    (!recordedSettlement.some(k => Object.hasOwn(evidence, k)) ||
      recordedSettlement.every(k => isDeepStrictEqual(evidence[k], receipt[k]))) &&
    isDeepStrictEqual(receipt.streams, streamDigests(dir, request.token)),
  'incomplete or contradictory receipt');
  return receipt;
}

function recoverableReceipt(dir, request, isolation) {
  const evidence = read(join(dir, `${request.token}.events`));
  check(validReceiptTimes(evidence) && evidence.isolation_sha256 === isolation?.sha256 &&
    isDeepStrictEqual(evidence.streams, streamDigests(dir, request.token)), 'incomplete settlement evidence');
  return { ...request, started: evidence.started, closed: evidence.closed, ...settledStatus(evidence),
    ...(isolation ? { isolation_sha256: isolation.sha256 } : {}), streams: evidence.streams };
}

function publishReceipt(dir, token, receipt) {
  const tmp = join(dir, `${token}.tmp`);
  if (present(tmp)) check(isDeepStrictEqual(read(tmp), receipt), 'contradictory temporary receipt');
  else write(tmp, receipt);
  renameSync(tmp, join(dir, `${token}.done`));
}

function observeCommand(dir, b, call, repair = false) {
  const { token } = call;
  const { producer_process, ...request } = read(join(dir, `${token}.request`));
  check(validProcessIdentity(producer_process) && isDeepStrictEqual(request, expectedRequest(b, call)), 'launch identity mismatch');
  const fullRequest = { ...request, producer_process };
  const done = join(dir, `${token}.done`);
  if (present(done)) return { receipt: verifyReceipt(dir, fullRequest, b.isolation) };
  if (liveProducer(producer_process)) {
    const path = join(dir, `${token}.events`);
    if (present(path)) settledStatus(read(path));
    return { pending: { status: 'pending', pid: producer_process.pid, command: call.command,
      attribution: { kind: 'registered-command-pending', execution_id: b.id, token } } };
  }
  // The producer could have published immediately before it exited.
  if (present(done)) return { receipt: verifyReceipt(dir, fullRequest, b.isolation) };
  check(repair && present(join(dir, `${token}.events`)), 'lost producer before settlement; do not replay');
  const receipt = recoverableReceipt(dir, fullRequest, b.isolation);
  publishReceipt(dir, token, receipt);
  return { receipt };
}

function reconcileStructured(root, b, dir, seal) {
  const { submissions, results } = observeStructuredCalls(eventsAt(b.native), true);
  check(submissions.length > 0, 'no native submissions');
  const expected = ['binding', 'supervisor'];
  if (present(join(dir, 'seal'))) expected.push('seal');
  if (present(join(dir, 'recovery'))) expected.push('recovery');
  const tokens = [];
  const launched = [];
  const rejected = [];
  const outcomes = submissions.map(call => {
    const intake = readSubmission(root, b, call);
    check(intake, 'missing structured intake');
    const { token } = intake;
    check(!tokens.includes(token), 'duplicate structured tokens');
    tokens.push(token);
    let outcome;
    if (intake.rejection) {
      check(!commandEvidence(dir, token), 'rejected submission has execution evidence');
      rejected.push(call.handle);
      outcome = completedDelivery(call, intake);
    } else {
      const { receipt } = observeCommand(dir, b, withToken(call, intake));
      check(receipt, 'structured launch has no close receipt');
      launched.push(token);
      expected.push(...commandFiles.filter(ext => ext !== 'tmp').map(ext => `${token}.${ext}`));
      outcome = completedDelivery(call, intake, receipt, streams(dir, token));
    }
    check(isDeepStrictEqual(readDelivery(root, { handle: call.handle }), outcome) &&
      results.some(result => isDeepStrictEqual(result, outcome)), 'structured result was not delivered');
    return outcome;
  });
  check(results.every(result => outcomes.some(outcome => isDeepStrictEqual(result, outcome))), 'unmatched structured delivery');
  check(isDeepStrictEqual(readdirSync(dir).filter(n => n !== 'launch-lock').sort(), expected.sort()), 'unmatched structured evidence');
  const record = { id: b.id, transport: structuredTransport, tokens: tokens.sort(),
    launched: launched.sort(), rejected: rejected.sort() };
  if (seal && !present(join(dir, 'seal'))) publishManagedEvidence(join(dir, 'seal'), record);
  check(isDeepStrictEqual(read(join(dir, 'seal')), record), 'missing or inconsistent structured seal');
  return { record, submissions };
}

export function observeStructuredRetirement(root, b) {
  check(b?.transport === structuredTransport && b.state_root === root, 'retirement requires the structured transport');
  const dir = storage(root, b.input, b.resume);
  return claim(dir, () => {
    const transcript = readFileSync(b.native.sessionPath);
    const { record, submissions } = reconcileStructured(root, b, dir, false);
    check(record.rejected.length > 0 && record.launched.length === 0 && !present(join(dir, 'recovery')),
      'transport retirement requires only proven pre-launch rejections');
    const evidence = readdirSync(dir).filter(n => n !== 'launch-lock').sort().map(name => {
      const file = owned(join(dir, name));
      return [relative(root, file), hash(readFileSync(file))];
    });
    for (const { handle } of submissions) {
      for (const [path, sha] of deliveryEvidence(root, handle)) evidence.push([relative(root, path), sha]);
    }
    check(transcript.equals(readFileSync(b.native.sessionPath)), 'native transcript changed during retirement');
    return { seal: record, transcript_sha256: hash(transcript), evidence };
  });
}

export function reconcileManaged(root, b, seal = false) {
  const dir = storage(root, b.input, b.resume);
  if (b.transport === structuredTransport) {
    const { record } = claim(dir, () => reconcileStructured(root, b, dir, seal));
    verifyRecoveryCommands(dir, b);
    if (!seal && record.rejected.length > 0) {
      if (record.launched.length === 0 && !present(join(dir, 'recovery'))) throw new StructuredRequestRejected();
      check(false, 'structured rejection with launched work; do not retry');
    }
    return [];
  }
  return reconcileAuto(dir, b, seal, modulePath);
}

export function sealedFailureSource(root, input, native, task) {
  const proof = historicalProducer(root, input, native);
  const dir = storage(root, input);
  const binding = read(join(dir, 'binding'));
  check(!binding.isolation && task.status === 'completed' && !verifyManagedReturn(binding, task) &&
    !completedNativeResults(task.final_response).length, 'invalid failed candidate return');
  const module = join(proof.producer.root, relative(codeRoot, modulePath));
  check(!reconcileAuto(dir, binding, false, module).length &&
    proof.session_sha256 === hash(readFileSync(native.sessionPath)), 'unsettled historical failure');
  return proof;
}

function reconcileAuto(dir, b, seal, module) {
  const calls = nativeCalls(eventsAt(b.native), b, true, module);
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
    const observed = seal ? claim(dir, () => observeCommand(dir, b, c, true)) : observeCommand(dir, b, c);
    if (observed.pending) {
      const { status: _status, ...process } = observed.pending;
      pending.push(process);
    }
  }
  verifyRecoveryCommands(dir, b);
  return pending;
}

function verifyRecoveryCommands(dir, b) {
  if (present(join(dir, 'recovery'))) {
    for (const name of readdirSync(join(dir, 'recovery'))) {
      const run = join(dir, 'recovery', name);
      const request = read(join(run, 'request'));
      const receipt = read(join(run, 'done'));
      check(receipt.isolation_sha256 === b.isolation?.sha256 &&
        name === hash(JSON.stringify([request.outputDir, request.token])) && request.execution_id === b.id &&
        request.cwd === b.worktree && Object.keys(request).every(k => isDeepStrictEqual(receipt[k], request[k])) &&
        Object.entries(settledStatus(read(join(request.outputDir, `${request.token}.events`)))).every(([k, v]) => receipt[k] === v) &&
        isDeepStrictEqual(receipt.streams, streams(request.outputDir, request.token).map(path => hash(readFileSync(owned(path))))),
      'incomplete registered recovery command');
    }
  }
}

// Worker transport and request discovery can only read. Neither starts the payload.
if (process.argv[1] === modulePath) {
  const [op, root, key, id, selector, command] = process.argv.slice(2);
  check(typeof root === 'string' && typeof key === 'string' && /^[a-f0-9]{64}$/u.test(key) && isManagedToken(id) &&
    ((op === 'requests' && process.argv.length === 6) || (op === 'wait' && process.argv.length === 8 &&
      (selector === 'auto' || isManagedToken(selector)) && isManagedCommand(command))) &&
    realpathSync(root) === root, 'invalid wait or request discovery');
  const dir = join(root, '.omo', 'managed-execution', key);
  const binding = read(join(dir, 'binding'));
  check(binding.key === key && binding.id === id && isDeepStrictEqual(binding, managedBinding(root, binding.input, binding.resume)), 'stale transport');
  if (op === 'requests') {
    process.stdout.write(`${JSON.stringify(managedRequests(binding))}\n`);
  } else {
    check(binding.transport === undefined, 'structured transport does not accept bash waits');
    const receipt = await new Promise((done, fail) => {
      const watchers = [];
      let health;
      let call;
      const finish = (callback, value) => {
        clearTimeout(deadline);
        clearInterval(health);
        for (const watcher of watchers) watcher.close();
        callback(value);
      };
      const observe = () => {
        try {
          call ??= managedCalls(eventsAt(binding.native, true), binding, false).find(c => c.command === command &&
            (selector === 'auto' ? c.automatic && !c.done : c.token === selector));
          if (!call || !present(join(dir, `${call.token}.done`))) return;
          const { producer_process, ...request } = read(join(dir, `${call.token}.request`));
          check(validProcessIdentity(producer_process) && isDeepStrictEqual(request, expectedRequest(binding, call)), 'wrong response');
          finish(done, verifyReceipt(dir, { ...request, producer_process }, binding.isolation));
        } catch (error) {
          finish(fail, error);
        }
      };
      const deadline = setTimeout(() => finish(fail, new Error('managed transport timeout')), 1_800_000);
      try {
        if (receiverOwner(dir, binding)) {
          health = setInterval(() => {
            try {
              const owner = receiverOwner(dir, binding);
              if (!call || !present(join(dir, `${call.token}.request`))) {
                check(owner && liveProducer(owner.process), 'receiver stopped before submission; observe before retrying');
              }
              observe();
            } catch (error) {
              finish(fail, error);
            }
          }, 1000);
        }
        for (const path of [dir, binding.native.sessionPath]) {
          const watcher = watch(path, observe);
          watchers.push(watcher);
          watcher.on('error', error => finish(fail, error));
        }
        observe();
      } catch (error) {
        finish(fail, error);
      }
    });
    const [out, err] = streams(dir, receipt.token);
    process.stdout.write(readFileSync(out));
    process.stderr.write(readFileSync(err));
    process.stderr.write(`\nmanaged exit=${receipt.exit_code} signal=${receipt.signal}\n`);
  }
}
