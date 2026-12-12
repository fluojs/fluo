import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const quoteManagedArgument = value => `'${value.replaceAll("'", "'\\''")}'`;
export const isManagedToken = token => typeof token === 'string' && /^[0-9a-f]{32}$/u.test(token);
export const isManagedCommand = command => typeof command === 'string' && command.trim() !== '' &&
  !command.includes('\0') && Buffer.from(command, 'utf8').toString('utf8') === command;

export function parseManagedRequest(args, prefix, binding, callId) {
  if (!args || typeof args.command !== 'string' || !Object.keys(args).every(key =>
    ['command', 'description', 'timeout', 'run_in_background', 'auto_reap_minutes', 'cols', 'rows'].includes(key))) {
    throw new TypeError('managed execution: unknown bash transport option');
  }
  const separator = args.command.indexOf(' ', prefix.length);
  const selector = args.command.slice(prefix.length, separator);
  const quoted = args.command.slice(separator + 1);
  const command = quoted.slice(1, -1).replaceAll("'\\''", "'");
  const automatic = selector === 'auto';
  if (!isManagedCommand(command) || !(automatic || isManagedToken(selector)) ||
    args.command !== `${prefix}${selector} ${quoteManagedArgument(command)}` ||
    (automatic && args.run_in_background !== undefined && args.run_in_background !== false)) {
    throw new TypeError('managed execution: unmatched bash transport');
  }
  const token = automatic ? createHash('sha256').update(
    JSON.stringify(['fluo-managed-auto-v1', binding.key, binding.id, callId, command]),
  ).digest('hex').slice(0, 32) : selector;
  return { token, command, automatic, call_id: callId };
}

export const structuredTransport = 'structured-v2';
const submitTool = 'mcp_fluo_managed_submit';
const resultTool = 'mcp_fluo_managed_result';
const handlePattern = /^[a-f0-9]{64}$/u;
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype &&
  isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
const check = (condition, why) => { if (!condition) throw new TypeError(`managed request: ${why}`); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
// JSON preserves lone UTF-16 surrogates, which the launcher must reject
// rather than silently replace with U+FFFD when encoding argv.
const commandDigest = command => digest(JSON.stringify(command));
export const structuredRejection = command => !isManagedCommand(command) ||
  Buffer.byteLength(command) >= 128 * 1024 ? 'invalid-command' : null;
const validSubmit = args => exact(args, ['command']) && typeof args.command === 'string';
const validResult = args => exact(args, ['handle']) && typeof args.handle === 'string' && handlePattern.test(args.handle);

export function createSubmission(args) {
  check(validSubmit(args), 'invalid submit input');
  return { handle: randomBytes(32).toString('hex'), command_sha256: commandDigest(args.command) };
}

function toolResponse(message) {
  check(!message.isError && Array.isArray(message.content) && message.content.length > 0 &&
    message.content.every(block => block?.type === 'text' && typeof block.text === 'string'),
  'missing structured tool response');
  return JSON.parse(message.content.map(block => block.text).join(''));
}

const pending = handle => ({ handle, status: 'pending' });

// Only authenticated native messages reach this parser. An MCP handle alone
// is never authority to launch anything.
export function observeStructuredCalls(events, terminal) {
  const calls = new Map();
  const submissions = new Map();
  const results = [];
  for (const { message } of events) {
    if (message?.role === 'assistant') {
      for (const item of message.content) {
        if (item.type !== 'toolCall') continue;
        const { id, name, arguments: args } = item;
        check(typeof id === 'string' && id && !calls.has(id) &&
          ['read', 'apply_patch', submitTool, resultTool].includes(name), 'unexpected or duplicate native tool');
        if (name === submitTool) check(validSubmit(args), 'unrecognized native submission');
        if (name === resultTool) check(validResult(args) && submissions.has(args.handle), 'result for another submission');
        calls.set(id, { name, args, done: false });
      }
    } else if (message?.role === 'toolResult') {
      const call = calls.get(message.toolCallId);
      check(call && !call.done && message.toolName === call.name, 'unexpected or duplicate native result');
      if (call.name === submitTool) {
        const value = toolResponse(message);
        check(exact(value, ['handle', 'command_sha256']) && typeof value.handle === 'string' &&
          handlePattern.test(value.handle) && !submissions.has(value.handle) &&
          value.command_sha256 === commandDigest(call.args.command), 'unbound native submission receipt');
        submissions.set(value.handle, { ...value, call_id: message.toolCallId, command: call.args.command });
      } else if (call.name === resultTool) {
        const value = toolResponse(message);
        check(value?.handle === call.args.handle, 'unbound native delivery');
        if (!isDeepStrictEqual(value, pending(value.handle))) results.push(value);
      }
      call.done = true;
    }
  }
  check(!terminal || [...calls.values()].every(call => call.done), 'missing native result');
  return { submissions: [...submissions.values()], results };
}

const evidenceDir = root => resolve(root, '.omo/managed-request-results');
const resultPath = (root, handle, suffix) => resolve(evidenceDir(root), `${handle}.${suffix}`);
function owned(path, stat = lstatSync(path), directory = false) {
  check(realpathSync(path) === path && stat.uid === process.geteuid() && (stat.mode & 0o022) === 0 &&
    (directory ? stat.isDirectory() : stat.isFile()), 'untrusted structured result store');
}

function readOptional(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  owned(path, stat);
  const value = JSON.parse(readFileSync(path, 'utf8'));
  check(value && Object.getPrototypeOf(value) === Object.prototype, 'malformed structured evidence');
  return value;
}

// Partial bytes are never visible under the final name. An existing record
// is immutable; a replay must observe exactly the same evidence.
export function publishManagedEvidence(path, value) {
  const temporary = `${path}.${randomBytes(16).toString('hex')}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value));
      fsyncSync(fd);
    } finally { closeSync(fd); }
    try { linkSync(temporary, path); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      check(isDeepStrictEqual(readOptional(path), value), 'conflicting published evidence');
    }
  } finally { unlinkSync(temporary); }
  const parent = openSync(dirname(path), 'r');
  try { fsyncSync(parent); } finally { closeSync(parent); }
}

const expectedIntake = (binding, submission) => ({
  execution_id: binding.id, call_id: submission.call_id, command_sha256: submission.command_sha256,
  rejection: structuredRejection(submission.command),
});

export function readSubmission(root, binding, submission) {
  const intake = readOptional(resultPath(root, submission.handle, 'intake'));
  if (intake) check(isManagedToken(intake.token) &&
    isDeepStrictEqual(intake, { ...expectedIntake(binding, submission), token: intake.token }),
  'submission already belongs to another launch');
  return intake;
}

export function reserveSubmission(root, binding, submission) {
  const directory = evidenceDir(root);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  owned(directory, undefined, true);
  const existing = readSubmission(root, binding, submission);
  if (existing) return existing;
  const intake = { ...expectedIntake(binding, submission), token: randomBytes(16).toString('hex') };
  publishManagedEvidence(resultPath(root, submission.handle, 'intake'), intake);
  return intake;
}

function preview(path) {
  const bytes = readFileSync(path);
  return { bytes: bytes.length, tail: bytes.subarray(-2048).toString('utf8') };
}

export function completedDelivery(submission, intake, receipt, output) {
  if (intake.rejection) return { handle: submission.handle, status: 'rejected-before-launch', reason: intake.rejection };
  return { handle: submission.handle, status: 'settled', exit_code: receipt.exit_code, signal: receipt.signal,
    stdout: preview(output[0]), stderr: preview(output[1]) };
}

export function publishDelivery(root, value) {
  publishManagedEvidence(resultPath(root, value.handle, 'result'), value);
  return value;
}

export function publishedDelivery(root, handle) {
  const value = readOptional(resultPath(root, handle, 'result'));
  check(!value || value.handle === handle, 'result handle drift');
  return value;
}

export function readDelivery(root, args) {
  check(validResult(args), 'invalid result input');
  return publishedDelivery(root, args.handle) ?? pending(args.handle);
}

export function deliveryEvidence(root, handle) {
  return ['intake', 'result'].map(suffix => {
    const path = resultPath(root, handle, suffix);
    owned(path);
    return [path, digest(readFileSync(path))];
  });
}
