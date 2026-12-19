import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { executionLaneDirectory, legacyExecutionLaneDirectory } from '../../../workflow-contracts/lane-storage.mjs';
import { collectSnapshot, isRecord, isToken, snapshotKind } from './lane-status-scan.mjs';
import {
  digest, fail, git, isDigest, isOid, IssueOwnershipError, originIdentity, refFor, repositoryIdentity, withJournal,
} from './issue-ownership-git.mjs';

export { IssueOwnershipError };

const snapshotLifetimeMs = 3_600_000;
const storage = [executionLaneDirectory, legacyExecutionLaneDirectory];
const label = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,127}$/iu.test(value);
const platform = value => value === 'darwin' || value === 'linux';
const absolute = value => typeof value === 'string' && isAbsolute(value) && resolve(value) === value && !/[\x00-\x1f\x7f]/u.test(value);
const branchName = value => typeof value === 'string' && value.length > 0 && value.length <= 255 &&
  !/[\x00-\x20\x7f~^:?*[\]\\]|\.\.|@\{/u.test(value) &&
  value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock')) && !value.endsWith('.');
const order = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function readJson(path) {
  try {
    const entry = lstatSync(path);
    if (!entry.isFile() || entry.size > 8 * 1024 * 1024) { throw new TypeError('not a bounded regular JSON file'); }
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    fail('invalid-input', 'cannot read a bounded regular JSON input');
  }
}

const supportedPath = (root, lanePath) => storage.some(dir => dirname(lanePath) === resolve(root, dir)) &&
  basename(lanePath).endsWith('.json');

const identity = ({ platform: os, hostId }, { root, commonDir, lanePath, lane, branch, issue }) => ({
  cloneId: digest([os, hostId, commonDir]),
  subject: digest([os, hostId, commonDir, root, lanePath, lane, branch, issue]),
});

function localBinding({ authority, repository = authority, root, lanePath, issue, hostId }) {
  refFor(issue);
  if (!absolute(root) || !absolute(lanePath) || !label(hostId) || !platform(process.platform) ||
      typeof authority !== 'string' || !authority || !supportedPath(root, lanePath)) {
    fail('invalid-input', 'provide explicit authority, host ID, checkout root and supported absolute lane path');
  }
  try {
    if (realpathSync(root) !== root || realpathSync(lanePath) !== lanePath) { throw new TypeError('not canonical'); }
  } catch {
    fail('local-binding-unavailable', 'checkout or lane path is not canonical and present');
  }
  if (git(root, ['rev-parse', '--show-toplevel']).stdout.trimEnd() !== root) {
    fail('local-binding-unavailable', 'root must be the exact lane checkout top level');
  }
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trimEnd();
  let commonDir;
  try { if (absolute(common)) { commonDir = realpathSync(common); } } catch { /* diagnosed below */ }
  if (!commonDir) { fail('local-binding-unavailable', 'cannot identify the local clone'); }
  const origin = git(root, ['config', '--local', '--null', '--get-all', 'remote.origin.url'],
    { code: 'origin-mismatch' }).stdout.split('\0');
  if (origin.length !== 2 || origin[1] !== '' || originIdentity(origin[0]) !== repositoryIdentity(repository)) {
    fail('origin-mismatch', 'local checkout origin does not match the expected repository');
  }
  const lane = readJson(lanePath);
  const branch = lane?.issues?.[issue]?.branch;
  if (lane?.version !== 4 || !isToken(lane.lane_id) || !isRecord(lane.issues) || !branchName(branch)) {
    fail('local-binding-unavailable', 'lane does not contain the requested issue and branch');
  }
  const source = { platform: process.platform, hostId };
  const binding = { root, lanePath, lane: lane.lane_id, branch, issue, commonDir };
  const previous = lane.issues[issue].independent_attempts?.history?.at(-1)?.entry?.branch;
  const previousSubject = branchName(previous) ? identity(source, { ...binding, branch: previous }).subject : null;
  return { source, ...binding, ...identity(source, binding), previousSubject };
}

function candidate(source, row, issue) {
  if (!absolute(row.root) || !absolute(row.commonDir) || !absolute(row.lanePath) ||
      !supportedPath(row.root, row.lanePath) || !isToken(row.lane) || !branchName(row.branch) ||
      row.expectedWorktree !== resolve(row.root, '.worktrees', row.branch) ||
      (row.head !== null && !isOid(row.head)) || typeof row.bound !== 'boolean' ||
      (row.dirty !== null && typeof row.dirty !== 'boolean') ||
      !['preserve', 'unknown', 'not-observed'].includes(row.candidate) ||
      !Array.isArray(row.reasons) || !row.reasons.every(isToken) ||
      (row.recovery !== null && (!isRecord(row.recovery) ||
        (row.recovery.candidateHead !== null && !isOid(row.recovery.candidateHead))))) {
    fail('invalid-snapshot', 'snapshot candidate has an invalid lane or Git observation');
  }
  const { cloneId, subject } = identity(source, { ...row, issue });
  const preserved = row.candidate === 'preserve' || row.dirty === true;
  const observed = {
    head: row.head, bound: row.bound, dirty: row.dirty, candidate: row.candidate,
    recoveryHead: row.recovery?.candidateHead ?? null,
    reasons: [...new Set(row.reasons)].sort(),
  };
  const selectable = !observed.reasons.some(reason => [
    'branch-observation-unavailable', 'checkout-binding-unavailable',
    'issue-worktree-unavailable', 'comparison-base-unavailable',
  ].includes(reason)) && (row.bound && row.head !== null && row.dirty === false ||
    row.head === null && row.dirty === null && row.candidate === 'unknown' &&
    observed.reasons.includes('issue-worktree-not-observed') && !observed.recoveryHead);
  return {
    id: digest([subject, observed]), cloneId, subject, hostId: source.hostId, platform: source.platform,
    root: row.root, lanePath: row.lanePath, lane: row.lane, branch: row.branch,
    expectedWorktree: row.expectedWorktree, preserved, selectable, ...observed,
  };
}

function inventory(paths, issue) {
  if (!Array.isArray(paths) || paths.length < 2 || paths.length > 32) {
    fail('invalid-input', 'provide between two and 32 explicit lane-status snapshots');
  }
  const now = Date.now();
  const sources = new Set();
  const hosts = new Set();
  const subjects = new Set();
  const candidates = [];
  const captures = [];
  let oldest = now;
  for (const path of paths) {
    if (typeof path !== 'string' || !path) { fail('invalid-input', 'snapshot path is required'); }
    const snapshot = readJson(path);
    const source = snapshot?.source;
    if (snapshot?.kind !== snapshotKind || snapshot.version !== 1 || !isRecord(source) ||
        !platform(source.platform) || !label(source.hostId) || !absolute(source.root) ||
        !Array.isArray(snapshot.issues) || !Array.isArray(snapshot.failures) || snapshot.failures.length ||
        !snapshot.issues.every(row => isRecord(row) && Number.isSafeInteger(row.issue) && row.issue > 0)) {
      fail('invalid-snapshot', 'each input must be a complete Mac/Linux lane-status snapshot');
    }
    const timestamp = Date.parse(snapshot.capturedAt);
    if (!Number.isFinite(timestamp) || snapshot.capturedAt !== new Date(timestamp).toISOString() ||
        timestamp > now || now - timestamp > snapshotLifetimeMs) {
      fail('stale-snapshot', 'snapshot is stale or future-dated; recapture on both hosts');
    }
    oldest = Math.min(oldest, timestamp);
    const host = digest([source.platform, source.hostId]);
    const sourceId = digest([host, source.root]);
    if (sources.has(sourceId)) { fail('ambiguous-snapshot', 'provide exactly one snapshot per source root'); }
    hosts.add(host);
    sources.add(sourceId);
    captures.push([sourceId, digest(snapshot)]);
    for (const row of snapshot.issues.filter(row => row.issue === issue)) {
      const item = candidate(source, row, issue);
      if (subjects.has(item.subject)) { fail('ambiguous-snapshot', 'the same lane candidate appeared more than once'); }
      subjects.add(item.subject);
      candidates.push(item);
    }
  }
  if (hosts.size < 2 || candidates.length === 0) {
    fail('invalid-snapshot', 'comparison requires two distinct host identities and at least one issue candidate');
  }
  return {
    candidates: candidates.sort((a, b) => order(a.id, b.id)),
    captures: captures.sort(([a], [b]) => order(a, b)),
    oldest,
  };
}

const description = ({ authorityId, tip, owner, ref }, issue, { candidates, captures }) => ({
  ref, tip, active: owner !== null, candidates,
  comparison: digest([authorityId, issue, tip, captures, candidates.map(item => item.id)]),
});

export const compareIssueOwnership = options => {
  const { issue, snapshots } = options;
  refFor(issue);
  const observed = inventory(snapshots, issue);
  return withJournal(options, journal => description(journal, issue, observed));
};

export function acquireIssueOwnership(options) {
  const { issue, root, hostId, snapshots, candidateId, comparison, approve } = options;
  if (approve !== true) { fail('approval-required', 'acquire requires explicit write approval'); }
  if (!isDigest(candidateId) || !isDigest(comparison)) { fail('invalid-input', 'candidate and comparison digests are required'); }
  const binding = localBinding(options);
  const observed = inventory(snapshots, issue);
  const selected = observed.candidates.find(item => item.id === candidateId);
  if (!selected || selected.subject !== binding.subject || !selected.selectable) {
    fail('selection-mismatch', 'choose an explicit selectable candidate in this exact local clone and lane');
  }
  return withJournal(options, journal => {
    if (description(journal, issue, observed).comparison !== comparison) {
      fail('stale-comparison', 'selection no longer matches the authority tip and supplied snapshots');
    }
    if (journal.owner !== null) { fail('already-owned', 'an active owner must explicitly release before another acquisition'); }
    const local = collectSnapshot(root, { hostId }, storage);
    const rows = local.issues.filter(row => row.lanePath === binding.lanePath && row.issue === issue);
    if (local.failures.length || rows.length !== 1 || candidate(local.source, rows[0], issue).id !== candidateId ||
        Date.now() - observed.oldest > snapshotLifetimeMs) {
      fail('local-candidate-changed', 'capture and compare again; selected local candidate is no longer confirmed');
    }
    const token = journal.append('acquire', { subject: binding.subject, candidateId, comparison });
    return { ref: journal.ref, tip: token, token, candidateId };
  });
}

function matchOwner(journal, binding, token) {
  if (journal.owner === null) { fail('not-owned', 'issue has no active owner'); }
  if (journal.tip !== token) { fail('stale-token', 'supplied token is not the active ownership epoch'); }
  if (journal.owner.subject !== binding.subject) { fail('owner-mismatch', 'active epoch belongs to a different host, clone or lane'); }
}

export function assertIssueOwnership(options) {
  if (!isOid(options.token)) { fail('invalid-token', 'an explicit active acquisition token is required'); }
  const binding = localBinding(options);
  return withJournal(options, journal => {
    matchOwner(journal, binding, options.token);
    return { ref: journal.ref, tip: journal.tip, candidateId: journal.owner.candidateId };
  });
}

export function releaseIssueOwnership(options) {
  if (options.approve !== true) { fail('approval-required', 'release requires explicit write approval'); }
  if (!isOid(options.token)) { fail('invalid-token', 'an explicit active acquisition token is required'); }
  const binding = localBinding(options);
  return withJournal(options, journal => {
    // An independent replacement changes branch identity under the old
    // reservation. Its archived subject can release, never run or publish.
    const subject = journal.owner?.subject === binding.previousSubject ? binding.previousSubject : binding.subject;
    matchOwner(journal, { ...binding, subject }, options.token);
    return { ref: journal.ref, tip: journal.append('release', journal.owner) };
  });
}

export const inspectIssueOwnership = options =>
  withJournal(options, ({ ref, tip, owner }) => ({
    ref, tip, active: owner !== null, candidateId: owner?.candidateId ?? null,
  }));

const cliOptions = {
  inspect: ['authority', 'issue'],
  compare: ['authority', 'issue', 'snapshot'],
  acquire: ['authority', 'issue', 'root', 'lane', 'host-id', 'snapshot', 'candidate', 'comparison', 'approve'],
  guard: ['authority', 'issue', 'root', 'lane', 'host-id', 'token'],
  release: ['authority', 'issue', 'root', 'lane', 'host-id', 'token', 'approve'],
};

function cli([command, ...args]) {
  const allowed = Object.hasOwn(cliOptions, command) && cliOptions[command];
  if (!allowed) { fail('invalid-input', 'use inspect, compare, acquire, guard, or release'); }
  const values = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i].startsWith('--') && args[i].slice(2);
    if ((!allowed.includes(key) && key !== 'repository') || (key !== 'snapshot' && values.has(key))) {
      fail('invalid-input', 'unknown or duplicate command option');
    }
    if (key === 'approve') { values.set(key, true); continue; }
    const value = args[++i];
    if (!value || value.startsWith('--')) { fail('invalid-input', `missing value for --${key}`); }
    values.set(key, key === 'snapshot' ? [...(values.get(key) ?? []), value] : value);
  }
  const issue = values.get('issue');
  if (!/^[1-9][0-9]*$/u.test(issue ?? '')) { fail('invalid-input', 'issue must be a positive integer'); }
  const options = {
    authority: values.get('authority'), repository: values.get('repository'), issue: Number(issue), snapshots: values.get('snapshot'),
    root: values.get('root'), lanePath: values.get('lane'), hostId: values.get('host-id'),
    token: values.get('token'), candidateId: values.get('candidate'), comparison: values.get('comparison'),
    approve: values.get('approve'),
  };
  return {
    inspect: inspectIssueOwnership, compare: compareIssueOwnership, acquire: acquireIssueOwnership,
    guard: assertIssueOwnership, release: releaseIssueOwnership,
  }[command](options);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    process.stdout.write(`${JSON.stringify(cli(process.argv.slice(2)), null, 2)}\n`);
  } catch (error) {
    const known = error instanceof IssueOwnershipError;
    process.stderr.write(`${JSON.stringify({
      code: known ? error.code : 'ownership-unavailable',
      message: known ? error.message : 'ownership verification failed unexpectedly',
    })}\n`);
    process.exitCode = 1;
  }
}
