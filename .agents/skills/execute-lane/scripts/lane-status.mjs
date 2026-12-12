import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectSnapshot, isRecord, isToken, snapshotKind } from './lane-status-scan.mjs';
import { executionLaneDirectory, legacyExecutionLaneDirectory } from '../../../workflow-contracts/lane-storage.mjs';

const storage = [executionLaneDirectory, legacyExecutionLaneDirectory];

const maxBytes = 24 * 1024 * 1024;
const defaultMaxAge = 3600;
const scriptPath = '.agents/skills/execute-lane/scripts/lane-status.mjs';
const reportKind = 'fluo-lane-status-report';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const remoteHost = value => /^[a-z0-9][a-z0-9_.:[\]-]{0,200}$/iu.test(value);
const validHostId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_.:[\]-]{0,203}$/iu.test(value);
const abs = value => typeof value === 'string' && isAbsolute(value);
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const statusBool = value => value === null || typeof value === 'boolean';
const head = value => value === null || (typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value));
const reference = value => typeof value === 'string' && value.length > 0;
const tokens = value => Array.isArray(value) && value.every(isToken);

function parseSnapshot(snapshot) {
  const { source } = snapshot ?? {};
  if (snapshot?.kind !== snapshotKind || snapshot.version !== 1 || !date(snapshot.capturedAt) ||
      !isRecord(source) || !validHostId(source.hostId) || !isToken(source.platform) || !abs(source.root) ||
      !Array.isArray(snapshot.checkouts) || !Array.isArray(snapshot.issues) || !Array.isArray(snapshot.failures) ||
      !snapshot.checkouts.every(row => abs(row?.path) && abs(row.commonDir) && head(row.head) && statusBool(row.dirty) &&
        (row.branch === null || reference(row.branch)) && typeof row.isolated === 'boolean') ||
      !snapshot.issues.every(row => isToken(row?.lane) && abs(row.lanePath) && abs(row.root) && abs(row.commonDir) &&
        Number.isSafeInteger(row.issue) && row.issue > 0 && reference(row.branch) && abs(row.expectedWorktree) &&
        head(row.head) && typeof row.bound === 'boolean' && statusBool(row.dirty) &&
        ['preserve', 'not-observed', 'unknown'].includes(row.candidate) && typeof row.hasPreflight === 'boolean' &&
        tokens(row.reasons) && Array.isArray(row.facts) && row.facts.every(fact =>
          reference(fact?.kind) && head(fact.head) && ['stale', 'unknown', 'matching-head'].includes(fact.freshness)) &&
        (row.blocker === null || (isToken(row.blocker?.type) && (row.blocker.phase === null || isToken(row.blocker.phase)) &&
          (row.blocker.reason === null || isToken(row.blocker.reason)) && head(row.blocker.head))) &&
        Array.isArray(row.retry) && row.retry.every(retry => isToken(retry?.phase) &&
          typeof retry.fingerprint === 'string' && /^[a-f0-9]{64}$/u.test(retry.fingerprint) &&
          (retry.repeats === null || Number.isSafeInteger(retry.repeats))) &&
        (row.recovery === null || (isRecord(row.recovery) && (row.recovery.stage === null || isToken(row.recovery.stage)) &&
          tokens(row.recovery.reasons) && head(row.recovery.start) && head(row.recovery.candidateHead)))) ||
      !snapshot.failures.every(failure => abs(failure?.path) && isToken(failure.code))) {
    throw new TypeError('invalid lane status snapshot');
  }
  return snapshot;
}

function encodeFrame(snapshot) {
  const payload = Buffer.from(JSON.stringify(snapshot));
  const lines = payload.toString('base64').match(/.{1,256}/gu);
  return `FLUO-LANE-STATUS-1 ${sha256(payload)}\n${lines.join('\n')}\nFLUO-LANE-STATUS-END\n`;
}

function decodeFrame(output) {
  const frames = [...output.matchAll(/^FLUO-LANE-STATUS-1 ([a-f0-9]{64})\r?\n([A-Za-z0-9+/=\r\n]+)\r?\nFLUO-LANE-STATUS-END\r?$/gmu)];
  if (frames.length !== 1) { throw new TypeError('invalid Rex snapshot frame'); }
  const payload = Buffer.from(frames[0][2], 'base64');
  if (sha256(payload) !== frames[0][1]) { throw new TypeError('incomplete Rex snapshot frame'); }
  return parseSnapshot(JSON.parse(payload.toString('utf8')));
}

function collectRex({ host, root, probe }) {
  const hostId = `rex:${host}`;
  const invoke = (args, timeout = 15_000) => spawnSync('rex', [
    '-S', host, '--autostart=false', '--color=never', ...args,
  ], { encoding: 'utf8', timeout, maxBuffer: maxBytes, stdio: ['ignore', 'pipe', 'pipe'] });
  // Run the trusted scanner as a command, without installing a CLI in an older checkout.
  const start = probe ? invoke(['new', 'fluo-status', '--json', '--keep-open', '--shell=none', '--',
    'node', '--input-type=module', '-e', [
      readFileSync(new URL('./lane-status-scan.mjs', import.meta.url), 'utf8'),
      'const sha256 = hash;', encodeFrame.toString(),
      `process.stdout.write(encodeFrame(collectSnapshot(process.argv[1], {hostId:process.argv[2]}, ${JSON.stringify(storage)})));`,
    ].join('\n'), '--', root, hostId]) :
    invoke(['run', '--json', '--wait', '--keep-open', '--focus=false', '--shell=none', '--',
      'node', posix.join(root, scriptPath), 'snapshot', '--root', root, '--host-id', hostId, '--rex-frame'], 120_000);
  const source = { hostId, platform: 'linux', root };
  let block;
  let session;
  let snapshot;
  const failures = [];
  const fail = code => failures.push({ source, path: root, code });
  try {
    const created = JSON.parse(start.stdout);
    if (probe && /^session:[a-f0-9-]{36}$/u.test(created.session_id)) session = created.session_id;
    const ids = probe ? created.initial_windows?.[0]?.block_ids : created.block_ids;
    if (Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'string' &&
        /^block:[a-f0-9-]{36}$/u.test(ids[0])) {
      [block] = ids;
    }
  } catch {
    // Rex may be unavailable before it creates any block; never capture a default block.
  }
  if (!block || start.status !== 0 || probe && invoke(['wait', block, '--for', '120s'], 125_000).status !== 0) {
    fail('rex-run-unavailable');
  } else {
    const capture = invoke(['capture', '--block', block, '--unwrap', '--trim']);
    if (capture.status !== 0) {
      fail('rex-capture-unavailable');
    } else {
      try {
        snapshot = decodeFrame(capture.stdout);
        if (snapshot.source.hostId !== hostId || snapshot.source.platform !== 'linux' || snapshot.source.root !== root) {
          throw new TypeError('unexpected Rex snapshot source');
        }
      } catch {
        snapshot = undefined;
        fail('rex-snapshot-invalid');
      }
    }
  }
  if (block && invoke(['block', 'close', block]).status !== 0) { fail('rex-block-close-unavailable'); }
  else if (session) {
    const inspected = invoke(['session', 'inspect', session, '--json']);
    if (inspected.status === 0) {
      const current = JSON.parse(inspected.stdout);
      if (current.session_id === session && current.label === 'fluo-status' &&
          (current.windows == null || Array.isArray(current.windows) && !current.windows.length) &&
          invoke(['kill', session]).status !== 0) fail('rex-empty-session-close-unavailable');
    }
  }
  return { snapshot, failures };
}

const sourceKey = source => JSON.stringify([source.platform, source.hostId, source.root]);
const cloneKey = (source, commonDir) => JSON.stringify([source.platform, source.hostId, commonDir]);

function diagnose(row, freshness) {
  const preserve = row.dirty === true || row.candidate === 'preserve';
  const blocker = row.blocker;
  const recovery = row.recovery;
  let state = 'unknown';
  let reason = row.reasons[0] ?? 'remote-and-runtime-not-observed';
  let next = 'Use fresh canonical lane planning to observe GitHub and review gates; inspect runtime separately.';
  if (preserve) {
    next = 'Inspect and preserve the dirty worktree or local candidate before attempting recovery or cleanup.';
    reason = row.dirty === true ? 'dirty-worktree' : 'local-candidate';
  }
  if (recovery && recovery.stage !== 'recorded') {
    state = recovery.stage === null ? 'unknown' : 'pending';
    reason = recovery.reasons[0] ?? (recovery.stage === null ? 'recovery-state-unavailable' : `recovery-${recovery.stage}`);
    next = 'Inspect the stored recovery return/admission and fresh runtime state without restarting the assignment.';
  }
  if (blocker) {
    state = 'parked';
    reason = blocker.reason ?? blocker.type;
    next = 'Inspect the stored blocker and its current head/contract binding before any operator release.';
  }
  const staleEvidence = row.facts.some(fact => fact.freshness === 'stale') ||
    (blocker?.head && row.head && blocker.head !== row.head);
  if (staleEvidence && !blocker && !recovery && !preserve) {
    next = 'Inspect the head mismatch, then obtain a fresh canonical plan; do not reuse stale evidence.';
  }
  if (preserve && (blocker || recovery)) { next = `Preserve the worktree and candidate. ${next}`; }
  if (freshness !== 'observed') {
    state = freshness;
    next = 'Re-capture this source before using these historical observations; do not change preserved work.';
  } else if (!blocker && !recovery && !preserve && !row.hasPreflight && !row.head &&
      row.reasons.length === 1 && row.reasons[0] === 'issue-worktree-not-observed') {
    state = 'pending';
    reason = 'preflight-not-recorded';
  }
  return {
    state, reason, nextDiagnostic: next, evidence: staleEvidence ? 'stale' : 'unvalidated',
    preservation: { dirty: row.dirty, candidate: row.candidate, preserve },
  };
}

export function aggregateSnapshots(inputs, { failures = [], now = Date.now(), maxAgeSeconds = defaultMaxAge } = {}) {
  const newest = new Map();
  for (const input of inputs) {
    const snapshot = parseSnapshot(input);
    const key = sourceKey(snapshot.source);
    const previous = newest.get(key);
    if (previous && Date.parse(previous.capturedAt) === Date.parse(snapshot.capturedAt) &&
        JSON.stringify(previous) !== JSON.stringify(snapshot)) {
      throw new TypeError('conflicting snapshots for a source at the same timestamp');
    }
    if (!previous || Date.parse(previous.capturedAt) < Date.parse(snapshot.capturedAt)) { newest.set(key, snapshot); }
  }
  const reports = [...newest.values()].map(snapshot => {
    const { source, capturedAt, checkouts, issues } = snapshot;
    const age = now - Date.parse(capturedAt);
    const freshness = age < 0 ? 'unknown' : age > maxAgeSeconds * 1000 ? 'stale' : 'observed';
    return {
      source, capturedAt, freshness, failures: snapshot.failures,
      checkouts: checkouts.map(row => ({ ...row, cloneId: cloneKey(source, row.commonDir) })),
      issues: issues.map(row => ({
        ...row, cloneId: cloneKey(source, row.commonDir), ...diagnose(row, freshness),
      })),
    };
  });
  const buckets = new Map();
  const group = (key, member) => {
    const id = JSON.stringify(key);
    if (!buckets.has(id)) { buckets.set(id, { cause: key, members: new Map() }); }
    buckets.get(id).members.set(JSON.stringify(member), member);
  };
  for (const report of reports) {
    const { source, freshness } = report;
    if (freshness !== 'observed') { continue; }
    for (const failure of report.failures) {
      group({ kind: 'observation', code: failure.code }, { source, path: failure.path });
    }
    for (const row of report.issues) {
      const member = { cloneId: row.cloneId, lanePath: row.lanePath, issue: row.issue };
      if (row.blocker && (!row.blocker.head || row.blocker.head === row.head)) {
        const { type, phase, reason } = row.blocker;
        if (reason) { group({ kind: 'blocker', type, phase, reason }, member); }
      }
      for (const retry of row.retry) {
        group({ kind: 'recorded-retry', phase: retry.phase, fingerprint: retry.fingerprint }, member);
      }
      for (const reason of row.recovery?.reasons ?? []) {
        group({ kind: 'recorded-recovery', reason }, member);
      }
    }
  }
  for (const failure of failures) {
    group({ kind: 'observation', code: failure.code }, { source: failure.source, path: failure.path });
  }
  return {
    kind: reportKind, version: 1, generatedAt: new Date(now).toISOString(), maxAgeSeconds,
    reports, failures, sharedFailures: [...buckets.values()].filter(bucket => bucket.members.size > 1)
      .map(({ cause, members }) => ({ cause, members: [...members.values()] })),
  };
}

const usage = `Usage:
  node ${scriptPath} snapshot [--root PATH] [--host-id ID]
  node ${scriptPath} scan [--root PATH] [--host-id ID] [--wsl HOST /ABS/WSL/ROOT | --wsl-probe HOST /ABS/WSL/ROOT]... [--max-age-seconds N]
  node ${scriptPath} aggregate --snapshot FILE [--snapshot FILE]... [--max-age-seconds N]
`;

function parseArgs([command, ...args]) {
  const options = { command, root: process.cwd(), remotes: [], snapshots: [], maxAgeSeconds: defaultMaxAge };
  const allowed = {
    snapshot: ['--root', '--host-id', '--rex-frame'],
    scan: ['--root', '--host-id', '--wsl', '--wsl-probe', '--max-age-seconds'],
    aggregate: ['--snapshot', '--max-age-seconds'],
  };
  if (!Object.hasOwn(allowed, command)) { throw new TypeError('expected snapshot, scan or aggregate'); }
  const used = new Set();
  const value = flag => {
    const arg = args.shift();
    if (!arg || arg.startsWith('-')) { throw new TypeError(`missing value for ${flag}`); }
    return arg;
  };
  while (args.length) {
    const flag = args.shift();
    if (!allowed[command].includes(flag) || used.has(flag)) { throw new TypeError('invalid or repeated option'); }
    if (!['--wsl', '--wsl-probe', '--snapshot'].includes(flag)) { used.add(flag); }
    if (flag === '--root') { options.root = resolve(value(flag)); }
    if (flag === '--rex-frame') { options.frame = true; }
    if (flag === '--host-id') {
      options.hostId = value(flag);
      if (!validHostId(options.hostId)) { throw new TypeError('invalid host ID'); }
    }
    if (flag === '--snapshot') { options.snapshots.push(resolve(value(flag))); }
    if (flag === '--max-age-seconds') {
      const age = value(flag);
      if (!/^\d+$/u.test(age) || !Number.isSafeInteger(Number(age)) || Number(age) > Number.MAX_SAFE_INTEGER / 1000) {
        throw new TypeError('expected nonnegative integer age in seconds');
      }
      options.maxAgeSeconds = Number(age);
    }
    if (flag === '--wsl' || flag === '--wsl-probe') {
      const host = value(flag);
      const root = value(flag);
      if (!remoteHost(host) || !posix.isAbsolute(root) || /[\u0000-\u001f\u007f]/u.test(root)) {
        throw new TypeError('expected Rex host label or address and an absolute WSL path');
      }
      options.remotes.push({ host, root: posix.resolve(root), probe: flag === '--wsl-probe' });
    }
  }
  if (command === 'aggregate' && !options.snapshots.length) { throw new TypeError('aggregate requires --snapshot'); }
  return options;
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    process.stdout.write(usage);
    return;
  }
  const { command, root, hostId, remotes, snapshots, maxAgeSeconds, frame } = parseArgs(args);
  const json = value => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === 'snapshot') {
    const snapshot = parseSnapshot(collectSnapshot(root, { hostId }, storage));
    if (frame) { process.stdout.write(encodeFrame(snapshot)); } else { json(snapshot); }
    return;
  }
  const inputs = [];
  const failures = [];
  if (command === 'scan') {
    inputs.push(collectSnapshot(root, { hostId }, storage));
    for (const remote of remotes) {
      const result = collectRex(remote);
      if (result.snapshot) { inputs.push(result.snapshot); }
      failures.push(...result.failures);
    }
  } else {
    for (const file of snapshots) {
      try {
        inputs.push(parseSnapshot(JSON.parse(readFileSync(file, 'utf8'))));
      } catch {
        failures.push({ source: null, path: file, code: 'snapshot-unavailable' });
      }
    }
  }
  json(aggregateSnapshots(inputs, { failures, maxAgeSeconds }));
  if (failures.length || inputs.some(input => input.failures.length)) { process.exitCode = 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`lane-status: ${error.message}\n`);
    process.exitCode = 2;
  }
}
