import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest, exactKeys, isDigest } from './contract.mjs';
import { UnverifiedInput, watchInput } from './inputs.mjs';

export function requireEvidence(condition, reason) {
  if (!condition) { throw new UnverifiedInput(`v5 attempt: ${reason}`); }
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Only the lead creates the per-attempt directory, outside the assigned checkout.
export function directory({ root, lane, issue, checkout }, id, create = false) {
  requireEvidence(typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.test(id)
    && /^[\w][\w.-]*$/u.test(lane) && Number.isSafeInteger(issue)
    && !root.startsWith(`${checkout}/`) && checkout !== root, 'invalid evidence location');
  let path = join(root, '.omo');
  for (const name of ['lane-evidence', 'v5', lane, String(issue), id]) {
    path = join(path, name);
    if (create) { mkdirSync(path, { recursive: name !== id, mode: 0o700 }); }
    const stat = lstatSync(path);
    requireEvidence(stat.isDirectory() && realpathSync(path) === path && stat.uid === process.getuid()
      && !(stat.mode & 0o022) && path !== checkout && !path.startsWith(`${checkout}/`), 'unsafe directory');
  }
  return path;
}

export function save(dir, record) {
  const bytes = Buffer.from(JSON.stringify(record));
  const sha256 = hash(bytes);
  const path = join(dir, `${sha256}.json`);
  const temp = join(dir, randomUUID());
  writeFileSync(temp, bytes, { flag: 'wx', mode: 0o400 });
  try { linkSync(temp, path); } catch (error) {
    if (error.code !== 'EEXIST' || !original(path).equals(bytes)) { throw error; }
  } finally { unlinkSync(temp); }
  watchInput(path, 'original');
  return { path, sha256, bytes: bytes.length };
}

function original(path) {
  watchInput(path, 'original');
  const stat = lstatSync(path);
  requireEvidence(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid()
    && !(stat.mode & 0o022) && realpathSync(path) === path, 'unsafe original');
  return readFileSync(path);
}

function checked(ref, path) {
  requireEvidence(exactKeys(ref, ['path', 'sha256', 'bytes']) && ref.path === path, 'wrong evidence path');
  const bytes = original(path);
  requireEvidence(hash(bytes) === ref.sha256 && bytes.length === ref.bytes, 'changed original');
  return bytes;
}

function recordBytes(dir, ref) {
  requireEvidence(isDigest(ref?.sha256), 'missing evidence');
  return checked(ref, join(dir, `${ref.sha256}.json`));
}

export function load(dir, ref) {
  return JSON.parse(recordBytes(dir, ref));
}

function darwin(path, check, checkout) {
  const receipt = checked(check.receipt, `${path}.command-receipt.json`);
  const event = JSON.parse(receipt);
  const signalled = event.exit_code === null && typeof event.signal === 'string' && Object.hasOwn(constants.signals, event.signal);
  const exited = event.signal === null && Number.isSafeInteger(event.exit_code) && event.exit_code >= 0 && event.exit_code <= 255;
  requireEvidence(event.version === 1 && event.complete === true && event.closed === true
    && typeof event.cancelled === 'boolean' && typeof event.forced === 'boolean'
    && (signalled || exited)
    && !Object.hasOwn(event, 'error') && event.cwd === checkout && event.exit_code === check.exit
    && Number.isFinite(event.duration_ms) && event.duration_ms >= 0
    && isDeepStrictEqual([event.executable, ...event.args], check.argv), 'native command mismatch');
  const stdout = checked(event.stdout, `${path}.stdout.raw.log`);
  const stderr = checked(event.stderr, `${path}.stderr.raw.log`);
  const log = checked(event.log, `${path}.log`);
  return { signal: event.signal, interrupted: signalled || event.cancelled || event.forced,
    originals: { receipt, stdout, stderr, log } };
}

function linux(path, check) {
  const receipt = checked(check.receipt, `${path}.events`);
  const event = JSON.parse(receipt);
  const stdout = original(`${path}.stdout`);
  const stderr = original(`${path}.stderr`);
  const streams = [hash(stdout), hash(stderr)];
  const match = /^start [1-9]\d* \d+\n(exit|signal) (\d+)\nsettled\n$/u.exec(event.events);
  requireEvidence(event.status === 0 && event.signal === null && event.error === null && match
    && Date.parse(event.closed) >= Date.parse(event.started) && isDeepStrictEqual(event.streams, streams),
  'managed settlement mismatch');
  const code = Number(match[2]);
  if (match[1] === 'signal') {
    requireEvidence(check.exit === null && code > 0 && code <= 64, 'managed signal mismatch');
    return { signal: code, interrupted: true };
  }
  requireEvidence(check.exit === code, 'managed exit mismatch');
  return { signal: null, interrupted: false, originals: { receipt, stdout, stderr } };
}

// The dedicated supervisor, not stdout or a worker verdict, identifies the
// observed argv, executed item IDs, assertion failures and original captures.
export function inspectChecks(dir, start, checks) {
  return inspectCommands({ dir, start, checks });
}

function inspectCommands({ dir, start, checks }, collect) {
  const { operations, checkout } = start;
  requireEvidence(Array.isArray(checks) && checks.length <= operations.length, 'unexpected checks');
  // A failure determines the verdict, not the end of the evidence stream.
  let firstFailure;
  for (const [i, check] of checks.entries()) {
    const { id, items, command, red } = operations[i];
    requireEvidence(check.id === id && Array.isArray(check.argv) && check.argv.length
      && check.argv.every(arg => typeof arg === 'string') && digest(check.argv) === command, 'check binding');
    const path = join(dir, start.platform === 'darwin' ? 'native' : '', `check-${i}`);
    let outcome;
    switch (start.platform) {
      case 'linux': outcome = linux(path, check); break;
      case 'darwin': outcome = darwin(path, check, checkout); break;
      default: throw new TypeError('Unsupported transport');
    }
    const { signal, interrupted } = outcome;
    requireEvidence(check.signal === undefined || check.signal === signal, 'signal mismatch');
    if (interrupted) {
      requireEvidence(i === checks.length - 1, 'check after interruption');
      return firstFailure ?? { status: 'interrupted', index: i, signal };
    }
    requireEvidence(isDeepStrictEqual(items, check.items) && Number.isSafeInteger(check.exit)
      && check.exit >= 0 && check.exit <= 255, 'check binding');
    collect?.(id, outcome.originals);
    if (red) {
      requireEvidence(check.exit === 1 && items.includes(check.assertion), 'missing required RED');
    } else if (check.exit !== 0) {
      firstFailure ??= { status: 'failed', index: i };
    }
  }
  return firstFailure ?? { status: checks.length === operations.length ? 'complete' : 'incomplete' };
}

// Historical workers may have different execution IDs and epochs. Compare
// each close to its own immutable assignment, not a replacement lead's ID.
export function readEvent(owner, ref, forReview) {
  requireEvidence(typeof ref.path === 'string' && isDigest(ref.sha256), 'invalid history reference');
  const id = basename(dirname(ref.path));
  const dir = directory(owner, id);
  const settlement = recordBytes(dir, ref);
  const result = JSON.parse(settlement);
  const { input, close } = result;
  const assignment = recordBytes(dir, input);
  const start = JSON.parse(assignment);
  requireEvidence(start.id === id && close.id === id && input.sha256 === close.inputDigest
    && start.repository === owner.repository && start.issue === owner.issue && start.lane === owner.lane
    && start.checkout === owner.checkout && close.checkout === owner.checkout && close.agent === start.agent,
  'mismatched owner or attempt');
  const originals = [];
  if (result.checked.status === 'failed' || result.status === 'passed' || result.status === 'candidate') {
    // Retain only the exact bytes needed for this review, not all earlier
    // generations or a serialization of their projections.
    const collect = forReview && start.action === 'verify' && result.status === 'passed' && result.eligible === true
      ? (id, parts) => originals.push({ id, parts: { result: settlement, input: assignment, ...parts } }) : undefined;
    requireEvidence(close.state === 'exited' && close.cwdIdentity === start.checkoutIdentity
      && close.environmentDigest === start.environmentDigest && close.head === result.target.head
      && close.tree === result.target.tree && close.dedicated === true && close.descendants === 0
      && close.streamsClosed === true
      && isDeepStrictEqual(inspectCommands({ dir, start, checks: close.checks }, collect), result.checked),
    'unattributed result');
  }
  return { start, result, ref, originals };
}
