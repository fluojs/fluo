import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  acquireIssueOwnership, assertIssueOwnership, compareIssueOwnership, inspectIssueOwnership, releaseIssueOwnership,
} from './issue-ownership.mjs';

const scripts = dirname(fileURLToPath(import.meta.url));
const ownership = join(scripts, 'issue-ownership.mjs');
const issue = 42;
const ref = `refs/fluo/issue-ownership/${issue}`;
const branch = 'fixture/issue-42';
const run = promisify(execFile);
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data));
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const throwsCode = (action, code) => assert.throws(action, { name: 'IssueOwnershipError', code });

function fixture(t) {
  const originalTmp = process.env.TMPDIR;
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-ownership-test-')));
  process.env.TMPDIR = base;
  t.after(() => {
    if (originalTmp === undefined) { delete process.env.TMPDIR; } else { process.env.TMPDIR = originalTmp; }
    rmSync(base, { recursive: true, force: true });
  });
  const authority = join(base, 'authority.git');
  git(base, 'init', '--bare', '--initial-branch=main', authority);
  const seed = join(base, 'seed');
  git(base, 'init', '--initial-branch=main', seed);
  writeFileSync(join(seed, 'tracked'), 'main\n');
  git(seed, 'add', 'tracked');
  git(seed, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'base');
  git(seed, 'push', authority, 'main');
  const main = git(authority, 'rev-parse', 'main');
  const clone = id => {
    const root = join(base, id);
    git(base, 'clone', authority, root);
    const worktree = join(root, '.worktrees', branch);
    git(root, 'worktree', 'add', '-b', branch, worktree);
    writeFileSync(join(worktree, 'tracked'), `${id}\n`);
    git(worktree, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-am', id);
    const lanePath = join(root, '.omo', 'lanes', 'fixture.json');
    mkdirSync(dirname(lanePath), { recursive: true });
    writeJson(lanePath, { version: 4, lane_id: 'fixture', base_branch: 'main', issues: { [issue]: { branch } } });
    const hostId = `fixture:${id}`;
    return { authority, issue, root, lanePath, hostId, worktree };
  };
  const mac = clone('mac');
  const wsl = clone('wsl');
  const snapshots = [mac, wsl].map(({ root, hostId }, index) => {
    const path = join(base, `snapshot-${index}.json`);
    capture(path, root, hostId);
    return path;
  });
  return {
    base, authority, main, mac, wsl, snapshots,
    compare: () => compareIssueOwnership({ authority, issue, snapshots }),
    inspect: () => inspectIssueOwnership({ authority, issue }),
  };
}

function capture(path, root, hostId) {
  const json = execFileSync(process.execPath, [
    join(scripts, 'lane-status.mjs'), 'snapshot', '--root', root, '--host-id', hostId,
  ], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(json).failures, []);
  writeFileSync(path, json);
}

const select = (fixture, owner, report = fixture.compare()) => ({
  ...owner, snapshots: fixture.snapshots, comparison: report.comparison,
  candidateId: report.candidates.find(item => item.hostId === owner.hostId).id, approve: true,
});

const cliArgs = (options, command) => [
  ownership, command, '--authority', options.authority, '--issue', String(options.issue),
  ...(options.repository === undefined ? [] : ['--repository', options.repository]),
  '--root', options.root, '--lane', options.lanePath, '--host-id', options.hostId,
  ...(command === 'acquire' ? [
    ...options.snapshots.flatMap(path => ['--snapshot', path]), '--comparison', options.comparison,
    '--candidate', options.candidateId, '--approve',
  ] : ['--token', options.token]),
];

test('issue ownership: a replaced branch can only relinquish its old reservation', t => {
  const setup = fixture(t);
  const { mac } = setup;
  const { token } = acquireIssueOwnership(select(setup, mac));
  const lane = JSON.parse(readFileSync(mac.lanePath));
  lane.issues[issue] = { branch: `${branch}-attempt-1`, independent_attempts: { history: [{ entry: { branch } }] } };
  writeJson(mac.lanePath, lane);
  throwsCode(() => assertIssueOwnership({ ...mac, token }), 'owner-mismatch');
  releaseIssueOwnership({ ...mac, token, approve: true });
  assert.equal(setup.inspect().active, false);
});

test('issue ownership: competing preserved clones -> explicit selection, guarded continuation and append-only handoff', t => {
  const setup = fixture(t);
  const { authority, mac, wsl, snapshots } = setup;
  const report = setup.compare();
  const refsBefore = git(authority, 'for-each-ref', '--format=%(refname)');
  const localBefore = git(mac.root, 'for-each-ref', '--format=%(refname) %(objectname)');
  const noApproval = { ...select(setup, mac, report), approve: false };

  const result = acquireIssueOwnership(select(setup, mac, report));

  assert.equal(refsBefore, 'refs/heads/main');
  assert.equal(report.candidates.length, 2);
  assert.equal(new Set(report.candidates.map(item => item.cloneId)).size, 2);
  assert.ok(report.candidates.every(item => item.preserved && item.selectable));
  assert.equal(result.ref, ref);
  assert.equal(git(authority, 'rev-list', '--parents', result.token), result.token);
  assert.equal(git(authority, 'ls-tree', result.token), '');
  assert.equal(git(mac.root, 'for-each-ref', '--format=%(refname) %(objectname)'), localBefore);
  assert.throws(() => acquireIssueOwnership(noApproval), { code: 'approval-required' });
  assert.equal(setup.inspect().candidateId, result.candidateId);
  const replay = select(setup, wsl, report);
  throwsCode(() => acquireIssueOwnership(replay), 'stale-comparison');
  throwsCode(() => acquireIssueOwnership(select(setup, wsl)), 'already-owned');
  throwsCode(() => assertIssueOwnership({ ...wsl, token: result.token }), 'owner-mismatch');
  throwsCode(() => releaseIssueOwnership({ ...wsl, token: result.token, approve: true }), 'owner-mismatch');
  throwsCode(() => releaseIssueOwnership({ ...mac, token: result.token }), 'approval-required');
  git(mac.worktree, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', 'advance');
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, cliArgs({ ...mac, token: result.token }, 'guard'))),
    { ref, tip: result.token, candidateId: result.candidateId });
  const released = releaseIssueOwnership({ ...mac, token: result.token, approve: true });
  assert.equal(git(authority, 'rev-parse', `${released.tip}^`), result.token);
  throwsCode(() => assertIssueOwnership({ ...mac, token: result.token }), 'not-owned');
  throwsCode(() => acquireIssueOwnership(replay), 'stale-comparison');
  capture(snapshots[0], mac.root, mac.hostId);
  const next = acquireIssueOwnership(select(setup, wsl));
  assert.equal(git(authority, 'rev-parse', `${next.token}^`), released.tip);
  throwsCode(() => assertIssueOwnership({ ...mac, token: result.token }), 'stale-token');
  assert.equal(git(authority, 'for-each-ref', '--format=%(refname)'), `refs/fluo/issue-ownership/${issue}\nrefs/heads/main`);
  assert.equal(git(authority, 'rev-parse', 'main'), setup.main);
  assert.equal(readdirSync(setup.base).some(name => name.startsWith('fluo-issue-ownership-')), false);
});

test('acquire: concurrent explicit selections -> exactly one remote epoch and winning clone', async t => {
  const setup = fixture(t);
  const report = setup.compare();
  const choices = [setup.mac, setup.wsl].map(owner => select(setup, owner, report));

  const results = await Promise.allSettled(choices.map(choice => run(process.execPath, cliArgs(choice, 'acquire'))));

  const winner = results.findIndex(result => result.status === 'fulfilled');
  assert.notEqual(winner, -1, JSON.stringify(results));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const acquired = JSON.parse(results[winner].value.stdout);
  const loser = JSON.parse(results[1 - winner].reason.stderr);
  assert.ok(['authority-changed', 'publish-unconfirmed', 'stale-comparison'].includes(loser.code), JSON.stringify(loser));
  assert.equal(setup.inspect().tip, acquired.token);
  assert.equal(assertIssueOwnership({ ...choices[winner], token: acquired.token }).candidateId, acquired.candidateId);
  throwsCode(() => assertIssueOwnership({ ...choices[1 - winner], token: acquired.token }), 'owner-mismatch');
  assert.equal(git(setup.authority, 'rev-list', '--count', ref), '1');
});

test('compare and acquire: order, stale captures and local change -> deterministic binding or no write', t => {
  const setup = fixture(t);
  const [macStatus, wslStatus] = setup.snapshots;
  const selected = select(setup, setup.mac);
  const captured = readJson(wslStatus);

  const reversed = compareIssueOwnership({ authority: setup.authority, issue, snapshots: [wslStatus, macStatus] });

  assert.equal(reversed.comparison, selected.comparison);
  writeJson(wslStatus, { ...captured, capturedAt: new Date(Date.now() - 3_601_000).toISOString() });
  throwsCode(setup.compare, 'stale-snapshot');
  writeJson(wslStatus, { ...captured, capturedAt: new Date(Date.now() + 30_000).toISOString() });
  throwsCode(setup.compare, 'stale-snapshot');
  writeJson(wslStatus, { ...captured, failures: [{ code: 'branch-unavailable' }] });
  throwsCode(setup.compare, 'invalid-snapshot');
  writeJson(wslStatus, captured);
  writeFileSync(join(setup.mac.worktree, 'tracked'), 'new dirty content\n');
  throwsCode(() => acquireIssueOwnership(selected), 'local-candidate-changed');
  capture(macStatus, setup.mac.root, setup.mac.hostId);
  const dirty = setup.compare().candidates.find(item => item.hostId === setup.mac.hostId);
  assert.equal(dirty.preserved, true);
  assert.equal(dirty.selectable, false);
  throwsCode(() => acquireIssueOwnership(select(setup, setup.mac)), 'selection-mismatch');
  assert.equal(setup.inspect().tip, null);
});

test('guard: missing, wrong, unreachable or malformed authority -> stops instead of using local evidence', t => {
  const setup = fixture(t);
  const { token } = acquireIssueOwnership(select(setup, setup.mac));
  const options = { ...setup.mac, token };
  const moved = join(setup.base, 'renamed.git');

  renameSync(setup.authority, moved);

  throwsCode(() => assertIssueOwnership(options), 'authority-unavailable');
  renameSync(moved, setup.authority);
  throwsCode(() => assertIssueOwnership({ ...options, token: undefined }), 'invalid-token');
  throwsCode(() => assertIssueOwnership({ ...options, authority: moved }), 'origin-mismatch');
  git(setup.authority, 'update-ref', 'refs/fluo/issue-ownership/43', setup.main, '0'.repeat(40));
  throwsCode(() => inspectIssueOwnership({ authority: setup.authority, issue: 43 }), 'invalid-history');
  git(setup.authority, 'symbolic-ref', 'refs/fluo/issue-ownership/44', 'refs/heads/main');
  throwsCode(() => inspectIssueOwnership({ authority: setup.authority, issue: 44 }), 'invalid-authority-response');
  assert.equal(git(setup.authority, 'rev-parse', 'main'), setup.main);
});

test('separate authority: unchanged checkout origin -> compare without writes and isolate approved ownership writes', t => {
  const setup = fixture(t);
  const authority = join(setup.base, 'separate.git');
  git(setup.base, 'init', '--bare', authority);
  const repository = setup.authority;
  const before = git(repository, 'for-each-ref', '--format=%(refname) %(objectname)');
  const mac = { ...setup.mac, authority, repository };
  const args = ['--authority', authority, '--repository', repository, '--issue', String(issue)];

  const report = JSON.parse(execFileSync(process.execPath, [
    ownership, 'compare', ...args, ...setup.snapshots.flatMap(path => ['--snapshot', path]),
  ]));

  assert.equal(report.active, false);
  assert.equal(report.candidates.length, 2);
  assert.equal(git(authority, 'for-each-ref'), '');
  assert.equal(git(repository, 'for-each-ref', '--format=%(refname) %(objectname)'), before);
  const approved = select(setup, mac, report);
  throwsCode(() => acquireIssueOwnership({ ...approved, repository: undefined }), 'origin-mismatch');
  const token = acquireIssueOwnership(approved).token;
  assert.equal(git(authority, 'for-each-ref', '--format=%(refname)'), ref);
  assert.equal(git(repository, 'for-each-ref', '--format=%(refname) %(objectname)'), before);
  assert.equal(git(mac.root, 'config', '--local', '--get', 'remote.origin.url'), repository);
  assert.equal(assertIssueOwnership({ ...mac, token }).tip, token);
  throwsCode(() => inspectIssueOwnership({ authority, repository: join(setup.base, 'wrong.git'), issue }), 'invalid-history');
  releaseIssueOwnership({ ...mac, token, approve: true });
  assert.equal(inspectIssueOwnership({ authority, repository, issue }).active, false);
});
