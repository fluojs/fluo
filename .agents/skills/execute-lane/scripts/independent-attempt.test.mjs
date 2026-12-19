import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkpoint } from './lane-checkpoint.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  beginIndependentAttempt, guardIndependentAttempt, inspectIndependentAttemptSource,
  requireIndependentAdmission, requireIndependentDispatch, requireIndependentPreflight,
} from './independent-attempt.mjs';
import { managedMarker } from './managed-execution.mjs';
import { attemptObservation } from './attempt-observation.mjs';

const issue = 4634;
const repository = 'fluojs/fluo';
const now = Date.parse('2026-12-12T12:00:00.000Z');
const stamp = (time = now) => new Date(time).toISOString();
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-clean-attempt-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Independent Attempt Fixture');
  git(root, 'config', 'user.email', 'test@fluo.invalid');
  git(root, 'remote', 'add', 'origin', `https://github.com/${repository}.git`);
  mkdirSync(join(root, '.worktrees'));
  writeFileSync(join(root, 'tracked'), 'adopted\n');
  git(root, 'add', 'tracked');
  git(root, 'commit', '-m', 'Fixture adopted base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  const original = join(root, '.worktrees', `issue-${issue}`);
  git(root, 'worktree', 'add', '-b', `issue-${issue}`, original, base);
  writeFileSync(join(original, 'tracked'), 'original commit\n');
  git(original, 'commit', '-am', 'Fixture original issue work');
  writeFileSync(join(original, 'tracked'), 'original staged\n');
  git(original, 'add', 'tracked');
  writeFileSync(join(original, 'tracked'), 'original unstaged\n');
  writeFileSync(join(original, 'not-committed'), 'original untracked\n');
  const lane = { lane_id: 'fixture-lane', base_branch: 'main', issues: { [issue]: {
    issue, branch: `issue-${issue}`, depends_on: [7], blocker: { type: 'operator-required', phase: 'fix-back' },
    attempts: { 'fix-back': 3 }, approvals: { merge: true, cleanup: { pr: 12 } },
    checkpoint: { id: 'checkpoint', dirty: true },
    facts: { preflight: { value: { sha256: 'a'.repeat(64) } }, review: { value: { verdict: 'block' } } },
  } } };
  const observation = args => {
    assert.equal(args.repository, repository);
    assert.equal(args.issue, issue);
    return { repository, issue, issueState: 'OPEN', failures: [], base, remoteBranches: {}, prs: [] };
  };
  const options = () => {
    const source = inspectIndependentAttemptSource(root, lane, issue, repository);
    return { repository, now, observation, settlement: {
      source, state: 'settled', evidence_ref: 'fixture-settlement', checked_at: stamp(),
    }, approval: {
      source, purpose: 'independent-attempt', approved: true, external_delegation: false, resource_conflict: false,
      approval_ref: 'fixture-approval', resource_evidence: 'fixture-resources-free', checked_at: stamp(),
    } };
  };
  const select = (overrides = {}) => {
    lane.issues[issue] = beginIndependentAttempt(root, lane, issue, { ...options(), ...overrides });
    return lane.issues[issue];
  };
  return { root, base, original, lane, observation, options, select };
}

function preflight(entry, contractSha = 'b'.repeat(64), task_id = 'st_aaaa') {
  const { id, base } = entry.independent_attempts.selected;
  const value = { issue, base_sha: base, sha256: contractSha };
  const proof = { attempt_id: id, contract_sha256: contractSha, task_id };
  entry.facts.preflight = { value, independent_attempt: requireIndependentPreflight(entry, value, proof) };
}

function assignment(entry) {
  const selected = entry.independent_attempts.selected;
  return { mode: 'implement', lane_id: selected.lane_id, issue_number: issue, branch: selected.branch,
    issue_url: `https://github.com/${repository}/issues/${issue}`, worktree: `.worktrees/${selected.branch}`,
    base_branch: 'main', starting_head_sha: selected.base, preflight_sha256: entry.facts.preflight.value.sha256,
    existing_pr: null };
}

function accept(f, entry, task_id = 'st_bbbb') {
  const input = assignment(entry);
  const selected = requireIndependentDispatch(entry, input);
  const cwd = join(f.root, input.worktree);
  writeFileSync(join(cwd, 'tracked'), 'selected implementation\n');
  git(cwd, 'commit', '-am', 'Fixture selected work');
  const head = git(cwd, 'rev-parse', 'HEAD');
  const admission = { attempt_id: selected.id, profile: 'managed-linux', status: 'accepted',
    marker: managedMarker(input), task_id, head_sha: head };
  entry.facts['independent-admission'] = { value: requireIndependentAdmission(entry, input, admission) };
  return { cwd, head, admission, input };
}

function pendingSource(t, stage) {
  const f = fixture(t);
  const entry = f.lane.issues[issue];
  entry.blocker = null;
  const contract = entry.facts.preflight.value;
  contract.base_sha = f.base;
  entry.checkpoint = checkpoint(f.root, f.lane, entry);
  const input = { lane_id: f.lane.lane_id, issue_number: issue, mode: 'implement', branch: entry.branch,
    base_branch: 'main', issue_url: `https://github.com/${repository}/issues/${issue}`, existing_pr: null,
    starting_head_sha: entry.checkpoint.head, worktree: `.worktrees/${entry.branch}`, preflight_sha256: contract.sha256 };
  const id = 'a'.repeat(32);
  const dir = join(f.root, '.omo/implementation-recovery', id);
  mkdirSync(dir, { recursive: true });
  const hash = s => createHash('sha256').update(s).digest('hex');
  function save(path, value) {
    const bytes = Buffer.from(JSON.stringify(value));
    writeFileSync(join(dir, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  }
  const agent = join(f.root, '.omo/agent');
  const previous = process.env.OMO_CODING_AGENT_DIR;
  process.env.OMO_CODING_AGENT_DIR = agent;
  t.after(() => {
    if (previous === undefined) delete process.env.OMO_CODING_AGENT_DIR;
    else process.env.OMO_CODING_AGENT_DIR = previous;
  });
  const project = `${f.root.split('/').at(-1)}-${hash(f.root).slice(0, 12)}`;
  const tasks = join(agent, 'projects', project, 'senpi-task/tasks');
  mkdirSync(tasks, { recursive: true });
  const identity = { id: 'st_abc', parent: 'lead', child: 'child', epoch: 0, prompt_sha256: hash('marker') };
  const task = { task_id: identity.id, parent_session_id: 'lead', root_session_id: 'lead', child_session_id: 'child',
    agent_type: 'fluo-issue-implementer', spawn_spec: { prompt: 'marker', cwd: f.root }, status: 'running', run_start_epoch: 0 };
  const state = { id, stage, binding: input, original: save('original.json', { contract, input }),
    dispatch: save('dispatch.json', { identity, task }) };
  entry.facts['implementation-recovery'] = { value: state };
  const terminal = { ...task, status: 'completed', terminal_at: stamp(), notification: { run_epoch: 0 } };
  if (stage === 'incomplete') {
    state.returned = save('return.json', { observed: { identity, task: terminal }, result: null });
    state.incomplete = save('incomplete.json', { kind: 'incomplete-run', status: 'incomplete', lane_id: input.lane_id,
      issue_number: issue, branch: entry.branch, preflight_sha256: contract.sha256, current_head_sha: input.starting_head_sha,
      starting_head_sha: input.starting_head_sha, processes: [], result: { present: false, valid: false },
      reasons: ['missing-result', 'unchanged-head', 'dirty-worktree'] });
  }
  return { ...f, entry, state, dir, taskFile: join(tasks, 'st_abc.json'), terminal };
}

test('independent attempt: preserved null return still requires settlement and intact recovery evidence at publication', t => {
  const f = pendingSource(t, 'incomplete');
  const opts = f.options();
  assert.throws(() => f.select({ settlement: { ...opts.settlement, state: 'unknown' } }), /settlement/);
  const entry = f.select();
  assert.deepEqual(entry.independent_attempts.history[0].entry, f.entry);
  preflight(entry);
  const { head } = accept(f, entry);
  const guard = () => guardIndependentAttempt(f.root, f.lane, issue, { head, observation: f.observation,
    approval: { ...opts.approval, checked_at: stamp(now + 1) }, now: now + 1 });
  assert.equal(guard().branch, entry.branch);
  writeFileSync(join(f.dir, 'return.json'), '{}');
  assert.throws(guard, /recovery artifact/);
});

test('independent attempt: a live, missing or same-epoch binding cannot be displaced by a drifted terminal report', t => {
  const f = pendingSource(t, 'bound');
  assert.throws(() => f.options(), /terminal/);
  writeFileSync(f.taskFile, JSON.stringify(f.terminal));
  assert.throws(() => f.options(), /terminal/);
  const drifted = { ...f.terminal, run_start_epoch: 1, notification: { run_epoch: 1 } };
  writeFileSync(f.taskFile, JSON.stringify({ ...drifted, status: 'running' }));
  assert.throws(() => f.options(), /terminal/);
  writeFileSync(f.taskFile, JSON.stringify(drifted));
  const opts = f.options();
  assert.throws(() => f.select({ approval: { ...opts.approval, approved: false } }), /authority/);
  assert.equal(f.select().independent_attempts.history[0].entry.blocker, null);
});

test('independent attempt: changed dirty checkpoint or active successor blocks a preserved incomplete source', t => {
  const f = pendingSource(t, 'incomplete');
  writeFileSync(f.taskFile, JSON.stringify({ ...f.terminal, status: 'running' }));
  assert.throws(() => f.options(), /terminal/);
  rmSync(f.taskFile);
  writeFileSync(join(f.original, 'not-committed'), 'drift');
  assert.throws(() => f.options(), /checkpoint/);
});

for (const change of ['clean', 'new-head']) test(`independent attempt: ${change} checkout cannot borrow a stale checkpoint summary`, t => {
  const f = pendingSource(t, 'incomplete');
  if (change === 'clean') {
    git(f.original, 'restore', '--source=HEAD', '--staged', '--worktree', 'tracked');
    rmSync(join(f.original, 'not-committed'));
  } else {
    git(f.original, 'commit', '-m', 'Fixture changes the starting head');
  }
  const current = checkpoint(f.root, f.lane, f.entry);
  f.entry.checkpoint.id = current.id;
  assert.throws(() => f.select(), /checkpoint/);
  assert.equal(existsSync(join(f.root, '.worktrees', `issue-${issue}-attempt-1`)), false);
});

test('independent attempt: preserve the issue budget across a branch change and refuse exhaustion', t => {
  const f = fixture(t);
  f.lane.issues[issue].retry_recovery = { used_ms: 1199999, pending: { implement: { failures: 2 } } };
  const first = f.select();
  assert.deepEqual(first.retry_recovery, { used_ms: 1199999, pending: {} });
  assert.equal(first.independent_attempts.history[0].entry.retry_recovery.pending.implement.failures, 2);
  first.retry_recovery.used_ms++;
  first.blocker = { type: 'input-preparation', phase: 'implement' };
  assert.throws(() => f.select(), /exhausted or invalid recovery budget/);
  assert.equal(existsSync(join(f.root, '.worktrees', 'issue-4634-attempt-2')), false);
});

test('independent observation: isolated branch and PR each disallow a competing attempt', t => {
  const f = fixture(t);
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  const original = process.env.PATH;
  const gitPath = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  process.env.PATH = `${bin}:${original}`;
  t.after(() => { process.env.PATH = original; });
  const branch = 'isolated/issue-4634-isolated';
  const observation = attemptObservation(f.root);
  for (const remote of ['branch', 'pr']) {
    const nodes = remote === 'pr' ? [{ id: 'pr', number: 42, headRefName: branch, headRefOid: f.base, isCrossRepository: false }] : [];
    const response = { data: { repository: { nameWithOwner: repository,
      issue: { number: issue, state: 'OPEN', closedByPullRequestsReferences: { totalCount: 0, nodes: [] } },
      pullRequests: { nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } } } } };
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${JSON.stringify(response)}'\n`, { mode: 0o755 });
    const refs = [`${f.base}\trefs/heads/main`, ...(remote === 'branch' ? [`${f.base}\trefs/heads/${branch}`] : [])];
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nif [ "$1" = ls-remote ]; then printf '%s\\n' '${refs.join('\n')}'; else exec "${gitPath}" "$@"; fi\n`, { mode: 0o755 });
    assert.throws(() => f.select({ observation }), /already published/);
    assert.equal(existsSync(join(f.root, '.worktrees', 'issue-4634-attempt-1')), false);
  }
});

test('beginIndependentAttempt: settled dirty original and retry -> isolates both attempts and preserves prior states', t => {
  const f = fixture(t);
  const prior = structuredClone(f.lane.issues[issue]);
  const originalStatus = git(f.original, 'status', '--porcelain=v1');

  const first = f.select();
  const firstPath = join(f.root, '.worktrees', first.branch);
  assert.equal(git(firstPath, 'rev-parse', 'HEAD'), f.base);
  assert.equal(git(firstPath, 'status', '--porcelain=v1'), '');
  assert.equal(readFileSync(join(firstPath, 'tracked'), 'utf8'), 'adopted\n');
  assert.deepEqual(first.approvals, { merge: false });
  assert.deepEqual(first.facts, {});
  assert.equal(first.blocker, null);
  assert.deepEqual(first.depends_on, [7]);
  assert.deepEqual(first.independent_attempts.history[0].entry, prior);
  first.blocker = { type: 'input-preparation', phase: 'implement', fix_back_eligible: false };
  first.facts.test = { value: { proof: 'first proof' } };
  writeFileSync(join(firstPath, 'work'), 'partial first attempt');
  const second = f.select();

  assert.equal(second.branch, `issue-${issue}-attempt-2`);
  assert.notEqual(first.independent_attempts.selected.id, second.independent_attempts.selected.id);
  assert.deepEqual(second.independent_attempts.history[0].entry, prior);
  assert.deepEqual(second.independent_attempts.history[1].entry.blocker, first.blocker);
  assert.deepEqual(second.independent_attempts.history[1].entry.facts, first.facts);
  assert.deepEqual(second.independent_attempts.history[1].selection, first.independent_attempts.selected);
  assert.equal(git(f.original, 'status', '--porcelain=v1'), originalStatus);
  assert.equal(git(f.original, 'show', ':tracked'), 'original staged');
  assert.equal(readFileSync(join(f.original, 'tracked'), 'utf8'), 'original unstaged\n');
  assert.equal(readFileSync(join(f.original, 'not-committed'), 'utf8'), 'original untracked\n');
  assert.equal(readFileSync(join(firstPath, 'work'), 'utf8'), 'partial first attempt');
});

test('beginIndependentAttempt: uncertain sources and conflicts -> refuses without creating a checkout', t => {
  const f = fixture(t);
  const options = f.options();
  const [branch, target] = [`issue-${issue}-attempt-1`, join(f.root, '.worktrees', `issue-${issue}-attempt-1`)];
  const start = overrides => beginIndependentAttempt(f.root, f.lane, issue, { ...options, ...overrides });
  const remote = overrides => args => ({ ...f.observation(args), ...overrides });

  assert.throws(() => start({ settlement: { ...options.settlement, state: 'unknown' } }), /settlement/);
  assert.throws(() => start({ approval: { ...options.approval, resource_conflict: null } }), /ownership/);
  assert.throws(() => start({ observation: remote({ failures: ['incomplete-page'] }) }), /incomplete/);
  assert.throws(() => start({ observation: remote({ prs: [{ number: 9, branch: 'unrelated-name' }] }) }), /published/);
  assert.throws(() => start({ observation: remote({ remoteBranches: { [`issue-${issue}-isolated`]: f.base } }) }), /published/);
  assert.throws(() => start({ observation: remote({ base: 'f'.repeat(40) }) }), /origin\/main differ/);
  f.lane.issues[issue].retry_recovery = { active: { operation_id: 'existing' } };
  assert.throws(() => start({}), /not a blocked, settled-candidate/);
  delete f.lane.issues[issue].retry_recovery;

  assert.equal(existsSync(target), false);
  assert.equal(git(f.root, 'branch', '--list', branch), '');
  git(f.root, 'branch', `isolated/issue-${issue}-isolated`);
  assert.throws(() => start({}), /already exists/);
  git(f.root, 'branch', '-D', `isolated/issue-${issue}-isolated`);
  mkdirSync(target);
  assert.throws(() => start({}), /already exists/);
});

test('beginIndependentAttempt: source edits during remote observation -> refuses a changed settlement binding', t => {
  const f = fixture(t);
  const options = f.options();
  const observation = args => {
    writeFileSync(join(f.original, 'not-committed'), 'still untracked, new content');
    return f.observation(args);
  };

  assert.throws(() => beginIndependentAttempt(f.root, f.lane, issue, { ...options, observation }), /source changed/);

  assert.equal(git(f.root, 'branch', '--list', `issue-${issue}-attempt-*`), '');
});

test('independent preflight and admission: old identity, legacy execution and duplicate dispatch -> denied', t => {
  const f = fixture(t);
  const entry = f.select();
  const { id, base } = entry.independent_attempts.selected;
  const old = { issue, base_sha: base, sha256: 'a'.repeat(64) };

  assert.throws(() => requireIndependentPreflight(entry, old, { attempt_id: id, contract_sha256: old.sha256,
    task_id: 'st_aaaa' }), /preflight must be fresh/);
  preflight(entry);
  const input = assignment(entry);
  const receipt = { attempt_id: id, profile: 'legacy', status: 'accepted', marker: managedMarker(input),
    task_id: 'st_bbbb', head_sha: 'f'.repeat(40) };
  assert.throws(() => requireIndependentAdmission(entry, input, receipt), /managed admission/);
  assert.throws(() => requireIndependentDispatch(entry, { ...input, branch: `issue-${issue}` }), /differs/);
  const run = accept(f, entry);
  assert.throws(() => requireIndependentDispatch(entry, input), /already blocked or admitted/);
  assert.throws(() => requireIndependentAdmission(entry, input, { ...run.admission, task_id: 'st_cccc' }), /different execution/);
  entry.blocker = { type: 'operator-required', phase: 'fix-back' };
  const next = f.select();
  assert.throws(() => requireIndependentPreflight(next, entry.facts.preflight.value, {
    ...entry.facts.preflight.independent_attempt, attempt_id: next.independent_attempts.selected.id,
  }), /preflight must be fresh/);
  preflight(next, 'c'.repeat(64), 'st_cccc');
  const nextInput = assignment(next);
  assert.throws(() => requireIndependentAdmission(next, nextInput, {
    ...run.admission, attempt_id: next.independent_attempts.selected.id, marker: managedMarker(nextInput),
  }), /managed admission/);
});

test('guardIndependentAttempt: selected committed head and observed publication -> requires fresh exact identity', t => {
  const f = fixture(t);
  const options = f.options();
  const entry = f.select();
  preflight(entry);
  const { head } = accept(f, entry);
  const guard = overrides => guardIndependentAttempt(f.root, f.lane, issue, {
    now: now + 1, approval: { ...options.approval, checked_at: stamp(now + 1) }, head, observation: f.observation, ...overrides,
  });
  const publication = { branch: entry.branch, remote_head: head, pr: 12 };
  const observedPublished = args => ({ ...f.observation(args), remoteBranches: { [entry.branch]: head },
    prs: [{ branch: entry.branch, headSha: head, number: 12 }] });

  assert.equal(guard({}).id, entry.independent_attempts.selected.id);
  assert.equal(guard({ publication, observation: observedPublished }).id, entry.independent_attempts.selected.id);
  assert.throws(() => guard({ observation: observedPublished }), /already published/);
  assert.throws(() => guard({ publication: { ...publication, pr: 13 }, observation: observedPublished }), /changed PR/);
  assert.throws(() => guard({ approval: options.approval }), /refreshed custody/);
  assert.throws(() => guard({ approval: { ...options.approval, external_delegation: true } }), /ownership/);

  writeFileSync(join(f.original, 'not-committed'), 'modified without changing porcelain status');
  assert.throws(() => guard({}), /preserved checkout changed/);
});

test('guardIndependentAttempt: selected working tree dirty or archived proof modified -> refuses publication', t => {
  const f = fixture(t);
  const options = f.options();
  const entry = f.select();
  preflight(entry);
  const { cwd, head } = accept(f, entry);
  const guard = () => guardIndependentAttempt(f.root, f.lane, issue, {
    now: now + 1, approval: { ...options.approval, checked_at: stamp(now + 1) }, head, observation: f.observation,
  });

  writeFileSync(join(cwd, 'uncommitted'), 'selected changed');
  assert.throws(guard, /selected checkout, clean state or publication head changed/);
  rmSync(join(cwd, 'uncommitted'));
  entry.independent_attempts.history[0].entry.facts.review.value.verdict = 'pass';

  assert.throws(guard, /archived source evidence changed/);
});

test('guardIndependentAttempt: a pending return cannot use the ordinary archived blocker path', t => {
  const f = fixture(t);
  const options = f.options();
  const entry = f.select();
  preflight(entry);
  const { head } = accept(f, entry);
  const archive = entry.independent_attempts.history[0];
  archive.entry.facts['implementation-recovery'] = { value: { stage: 'return-pending' } };
  // Model an archive previously created by the ordinary blocker path, with a matching source digest.
  const digest = createHash('sha256').update(JSON.stringify(archive.entry)).digest('hex');
  archive.approval.source.entry_sha256 = digest;
  archive.settlement.source.entry_sha256 = digest;
  options.approval.source.entry_sha256 = digest;
  assert.throws(() => guardIndependentAttempt(f.root, f.lane, issue, {
    now: now + 1, approval: { ...options.approval, checked_at: stamp(now + 1) }, head, observation: f.observation,
  }), /pending return with a phase blocker/);
});
