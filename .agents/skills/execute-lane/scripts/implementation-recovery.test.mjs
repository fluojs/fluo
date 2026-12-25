import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { checkpoint } from './lane-checkpoint.mjs';
import { fixtureProcessTable } from './managed-execution.test.mjs';
import { awaitDispatchRegistration, observeResumeRelease, recoveryStep } from './workflow-preparation.mjs';
import { quoteManagedArgument as quote } from './managed-request.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const block = (phase, text) => ({ type: 'text', text, textSignature: JSON.stringify({ v: 1, id: `msg_${phase}`, phase }) });
const json = (path, value) => writeFileSync(path, JSON.stringify(value));

function fixture(t, { committed = true, failing = false, firstAdoption = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-native-return-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(root, 'source.mjs'), 'export default 1;\n');
  writeFileSync(join(root, 'baseline.spec.ts'), 'before\n');
  git(root, 'add', 'source.mjs', 'baseline.spec.ts');
  git(root, 'commit', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  const worktree = join(root, '.worktrees/issue-42');
  git(root, 'worktree', 'add', '-q', '-b', 'issue-42', worktree);
  const agent = join(root, '.omo/native');
  const lead = join(agent, 'sessions/lead.jsonl');
  const native = join(agent, 'projects', `${basename(root)}-${hash(root).slice(0, 12)}`, 'senpi-task');
  mkdirSync(dirname(lead), { recursive: true });
  fixtureProcessTable(agent);
  mkdirSync(join(native, 'tasks'), { recursive: true });
  json(lead, { type: 'session', id: 'lead', cwd: root });
  writeFileSync(join(root, '.omo/omo.jsonc'), readFileSync(new URL('../../../../.omo/omo.jsonc', import.meta.url)));
  for (const [key, value] of Object.entries({ OMO_CODING_AGENT_DIR: agent, PI_SESSION_FILE: lead, PI_SESSION_ID: 'lead',
    PATH: `${agent}:${process.env.PATH}` })) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  const validation = ['first', 'second'];
  const contract = createPreflight({ issue: 42, issue_sha256: 'c'.repeat(64), base_sha: base,
    scope: ['source.mjs'], non_scope: [], predicted_files: ['source.mjs'], acceptance: ['Change source'], validation,
    validation_requirements: validation.map(label => ({ validation: label, kind: 'local',
      command: failing && label === 'first' ? 'exit 73' : `printf ${label}`,
      prerequisites: { tools: [], artifacts: [] } })) });
  const input = { version: 1, lane_id: 'fixture', issue_number: 42, issue_url: 'https://example.test/42',
    issue_title: 'Fixture', base_branch: 'main', branch: 'issue-42', worktree: '.worktrees/issue-42',
    starting_head_sha: base, preflight_sha256: contract.sha256, mode: 'implement', existing_pr: null,
    blockers: [], fix_back_attempt: null };
  const wrapper = { version: 1, stage: 'implement', root, contract, input, accepted_contract_path: join(agent, 'contract.json') };
  json(wrapper.accepted_contract_path, contract);
  let state;
  const step = (action, argument, interrupt = false, observations) => {
    const outcome = recoveryStep(root, contract, state, action, argument, undefined, observations);
    if (!interrupt) state = outcome.state;
    return outcome.output;
  };
  const dispatch = (id, marker, interrupt = false, prompt = marker) => {
    const session = join(native, 'children', id, 'sessions', id, 'session.jsonl');
    const file = join(native, 'tasks', `${id}.json`);
    mkdirSync(dirname(session), { recursive: true });
    const header = { type: 'session', id, spawnedBy: { taskId: id, parentSessionId: 'lead', rootSessionId: 'lead' } };
    const task = { task_id: id, agent_type: 'fluo-issue-implementer', parent_session_id: 'lead', root_session_id: 'lead',
      tool_allow: ['read', 'bash', 'apply_patch'],
      child_session_id: id, background_mode: 'background', spawn_spec: { prompt, cwd: root },
      host_session: { session_path: session }, run_start_epoch: 1, notification: { run_epoch: 1 }, status: 'running' };
    json(session, header);
    json(file, task);
    step('bind', id, interrupt);
    return (content, changes = {}) => {
      writeFileSync(session, [header, { message: { role: 'assistant', content } }].map(item => JSON.stringify(item)).join('\n'));
      json(file, { ...task, status: 'completed', terminal_at: '2026-12-01T00:00:00.000Z',
        final_response: content.map(item => item.text).join(''), ...changes });
    };
  };
  const snapshot = () => checkpoint(root, { lane_id: 'fixture' }, { issue: 42, branch: input.branch,
    facts: { preflight: { value: contract } } }).id;
  let finish;
  if (!firstAdoption) finish = dispatch('st_a', step('open', wrapper).marker);
  const commit = () => {
    writeFileSync(join(worktree, 'source.mjs'), `export default ${git(worktree, 'rev-list', '--count', 'HEAD')}0;\n`);
    git(worktree, 'commit', '-qam', 'implementation');
    return git(worktree, 'rev-parse', 'HEAD');
  };
  const head = committed ? commit() : base;
  if (firstAdoption) finish = dispatch('st_a', step('adopt', { wrapper, checkpoint: snapshot() }).marker);
  const result = { version: 1, result: 'completed', mode: 'implement', lane_id: 'fixture', issue_number: 42,
    branch: input.branch, worktree: input.worktree, pr: null, preflight_sha256: contract.sha256, previous_head_sha: base,
    head_sha: head, commit_sha: head, changed_files: ['source.mjs'],
    verification: validation.map(command => ({ command, status: 'passed' })),
    fix_back_result: 'not-applicable', addressed_blockers: [], remaining_blockers: [] };
  const adopt = (options = { verificationOnly: true }) => step('adopt', { wrapper, checkpoint: snapshot(), ...options });
  const interruptedReturn = () => step('return', undefined, true, {
    capture: captured => { state = captured; },
    observe: binding => assert.deepEqual(binding, input),
  });
  return { native, root, step, finish, dispatch, commit, adopt, result, worktree, interruptedReturn, saved: () => state,
    dir: () => join(root, '.omo/implementation-recovery', state.id) };
}

async function interruptedProcessReturn(t, followup = false, legacy = false) {
  const f = fixture(t, { committed: !followup });
  if (legacy) {
    const ref = f.saved().dispatch;
    const path = join(f.dir(), ref.path);
    const dispatch = JSON.parse(readFileSync(path));
    delete dispatch.artifactVersion;
    json(path, dispatch);
    const bytes = readFileSync(path);
    Object.assign(ref, { sha256: hash(bytes), bytes: bytes.length });
  }
  let finish = f.finish;
  if (followup) {
    finish([{ type: 'text', text: 'No Result' }]);
    assert.deepEqual(f.step('return').reasons, ['missing-result', 'unchanged-head']);
    finish = f.dispatch('st_b', f.step('prepare').marker);
    const head = f.commit();
    Object.assign(f.result, { head_sha: head, commit_sha: head });
  }
  finish([block('final_answer', JSON.stringify(f.result))]);
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdout.write("ready");'],
    { cwd: f.worktree, timeout: 30_000 });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const closed = once(child, 'close');
  await once(child.stdout, 'data', { signal: AbortSignal.timeout(10_000) });
  const initial = f.interruptedReturn();
  assert.deepEqual(initial.reasons, ['running-processes']);
  assert.equal(initial.result.valid, true);
  assert.equal(f.saved().stage, followup ? 'followup-return-captured' : 'return-captured');
  child.stdin.end();
  assert.equal((await closed)[0], 0);
  return f;
}

test('native recovery: observe original PID absence before readmitting the same native Result', async t => {
  const f = fixture(t);
  f.finish([block('final_answer', JSON.stringify(f.result))]);
  const child = spawn(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    const descendant = spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdout.write("ready");'],
      { cwd: '..' });
    descendant.stdout.once('data', () => process.stdout.write(String(descendant.pid)));
    process.stdin.on('end', () => descendant.stdin.end());
    process.stdin.resume();
  `],
    { cwd: f.worktree, timeout: 30_000 });
  t.after(() => child.stdin.end());
  const closed = once(child, 'close');
  const [ready] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10_000) });
  const descendant = Number(ready.toString());
  const pids = [child.pid, descendant].sort((a, b) => a - b);
  const raw = f.step('return');
  assert.deepEqual(raw.reasons, ['running-processes']);
  const blocked = join(f.dir(), 'incomplete.json');
  const original = readFileSync(blocked);
  const bad = join(f.dir(), 'sibling-projection.json');
  const sibling = `${f.worktree}-sibling`;
  mkdirSync(sibling);
  json(bad, { ...raw, processes: [{ pid: child.pid, ppid: process.pid,
    command: 'node', attribution: { kind: 'cwd', path: sibling } }] });
  const observer = fileURLToPath(new URL('./observe-blocking-pids.mjs', import.meta.url));
  const report = path => spawnSync(process.execPath, [observer, path, f.worktree], { encoding: 'utf8' });

  const active = report(blocked);
  assert.equal(active.status, 2, active.stderr);
  assert.deepEqual(JSON.parse(active.stdout), { status: 'pids-present', remaining: pids });
  const shared = join(f.dir(), 'shared-server.json');
  json(shared, { ...raw, processes: raw.processes.map(row => row.pid === child.pid
    ? { ...row, command: '/workspace/bin/biome __run_server --stop-on-disconnect' } : row) });
  const sharedStatus = report(shared);
  assert.equal(sharedStatus.status, 2);
  assert.deepEqual(JSON.parse(sharedStatus.stdout), {
    status: 'pids-present', remaining: pids, potentialSharedServers: [child.pid],
  });
  const wrong = report(bad);
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stdout, '');
  assert.match(JSON.parse(wrong.stderr).reason, /not attributed to the assigned worktree/u);
  child.stdin.end();
  assert.deepEqual(await closed, [0, null]);
  const absence = report(blocked);
  assert.equal(absence.status, 0, absence.stderr);
  assert.deepEqual(JSON.parse(absence.stdout), { status: 'pids-absent', remaining: [] });

  const admission = f.step('return');
  assert.equal(admission.status, 'accepted');
  assert.deepEqual(admission.result, f.result);
  assert.deepEqual(readFileSync(blocked), original);
});

for (const legacy of [false, true]) test(`native recovery: interrupted process-only admission preserves its receipt and reobserves settlement${legacy ? ' (legacy)' : ''}`, async t => {
  const f = await interruptedProcessReturn(t, false, legacy);
  const file = join(f.dir(), 'incomplete.json');
  const original = readFileSync(file);
  let observations = 0;

  const admission = f.step('return', undefined, false, { observe: () => { observations += 1; } });

  assert.equal(observations, 1);
  assert.deepEqual(admission.result, f.result);
  assert.equal(f.saved().incomplete.sha256, hash(original));
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(f.saved().admissionObservations.map(ref => ref.path), ['admission-observation-1.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(f.dir(), 'admission-observation-1.json'))), admission);
  assert.equal(f.step('record', f.result).status, 'accepted');
});

test('native recovery: interrupted process-only follow-up still requires independent verification', async t => {
  const f = await interruptedProcessReturn(t, true);
  const file = join(f.dir(), 'followup-admission.json');
  const original = readFileSync(file);

  const replay = f.step('return');

  assert.equal(replay.status, 'captured');
  assert.equal(f.saved().followupAdmission.sha256, hash(original));
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(f.saved().followupAdmissionObservations.map(ref => ref.path), ['followup-admission-observation-1.json']);
  assert.throws(() => f.step('record', f.result), /independent verification/);
  assert.equal(f.step('verify').status, 'captured');
  assert.equal(f.step('admit').status, 'accepted');
  assert.equal(f.step('record', f.result).status, 'accepted');
});

test('native recovery: interrupted process replay rejects conflicting evidence and stale observations', async t => {
  const f = await interruptedProcessReturn(t);
  const file = join(f.dir(), 'incomplete.json');
  const original = JSON.parse(readFileSync(file));
  const observation = join(f.dir(), 'admission-observation-1.json');
  for (const change of [
    { reasons: ['running-processes', 'dirty-worktree'] }, { processes: [] }, { result: { ...original.result, valid: false } },
    { current_head_sha: 'a'.repeat(40) }, { starting_head_sha: 'b'.repeat(40) }, { preflight_sha256: 'd'.repeat(64) },
    { branch: 'issue-99' }, { worktree: 'different' }, { lane_id: 'another' }, { issue_number: 99 },
  ]) {
    const altered = { ...original, ...change };
    json(file, altered);
    assert.throws(() => f.step('return'), /conflicting retained artifact/);
    assert.deepEqual(JSON.parse(readFileSync(file)), altered);
    assert.equal(existsSync(observation), false);
  }
  json(file, original);
  assert.throws(() => f.step('return', undefined, false, { observe: () => { throw new Error('lane unavailable'); } }),
    /lane unavailable/);
  writeFileSync(join(f.worktree, 'dirty.txt'), 'changed');
  assert.throws(() => f.step('return'), /conflicting retained artifact/);

  f.finish([block('final_answer', JSON.stringify(f.result))], { run_start_epoch: 2, notification: { run_epoch: 2 } });

  assert.throws(() => f.step('return'), /changed native dispatch/);
  assert.equal(existsSync(observation), false);
  assert.equal(f.saved().stage, 'return-captured');
});

test('native recovery: signed final_answer wins over joined commentary and remains immutable through record', t => {
  const { step, result, finish, dir } = fixture(t);
  const final = block('final_answer', JSON.stringify(result));
  finish([block('commentary', 'diagnostic\n'), final]);

  const admission = step('return');

  assert.deepEqual(admission.result, result);
  const path = join(dir(), 'final-answer.json');
  assert.deepEqual(JSON.parse(readFileSync(path)).block, final);
  writeFileSync(path, '{}');
  assert.throws(() => step('record', result), /artifact/);
});

test('native recovery: commentary is never a Result and conflicting terminal blocks are rejected', t => {
  const { step, finish, result } = fixture(t);
  const final = block('final_answer', JSON.stringify(result));
  finish([final, final]);
  assert.throws(() => step('return'), /ambiguous/);
  finish([final], { final_response: 'altered' });
  assert.throws(() => step('return'), /native return unavailable/);
  finish([final], { notification: { run_epoch: 2 } });
  assert.throws(() => step('return'), /native return unavailable/);
  finish([block('commentary', JSON.stringify(result))]);

  const admission = step('return');

  assert.deepEqual(admission.reasons, ['missing-result']);
  assert.throws(() => step('recover-format'), /format-only/);
});

test('native recovery: explicit format recovery parses only the authenticated final block', t => {
  const { step, finish, result } = fixture(t);
  const content = [block('commentary', JSON.stringify({ ...result, head_sha: '0'.repeat(40) })),
    block('final_answer', `Implemented.\n${JSON.stringify(result)}`)];
  finish(content);
  assert.deepEqual(step('return').reasons, ['missing-result']);
  assert.deepEqual(step('recover-format').result, result);
  finish(content, { run_start_epoch: 2, notification: { run_epoch: 2 } });
  assert.throws(() => step('record', result), /changed native dispatch/);
  finish(content);
  assert.equal(step('record', result).status, 'accepted');
});

test('native recovery: terminal artifact cannot authenticate a new task epoch at record', t => {
  const { step, finish, result } = fixture(t);
  const content = [block('commentary', 'working'), block('final_answer', JSON.stringify(result))];
  finish(content);
  assert.equal(step('return').status, 'accepted');

  finish(content, { run_start_epoch: 2, notification: { run_epoch: 2 } });

  assert.throws(() => step('record', result), /changed native dispatch/);
});

test('native recovery: unphased return cannot authorize record after terminal or epoch drift', t => {
  const { step, finish, result } = fixture(t);
  const content = [{ type: 'text', text: JSON.stringify(result) }];
  finish(content);
  assert.equal(step('return').status, 'accepted');

  finish([{ type: 'text', text: 'different terminal text' }], { final_response: content[0].text });
  assert.throws(() => step('record', result), /native return unavailable/);

  finish(content, { status: 'interrupted' });

  assert.throws(() => step('record', result), /changed native terminal/);
  finish(content, { run_start_epoch: 2, notification: { run_epoch: 2 } });
  assert.throws(() => step('record', result), /changed native dispatch/);
});

test('native recovery: interrupted return reuses only identical authenticated artifacts', t => {
  const { step, finish, result, dir } = fixture(t);
  const content = [block('commentary', 'working'), block('final_answer', JSON.stringify(result))];
  finish(content);
  step('return', undefined, true);
  const path = join(dir(), 'return.json');
  const saved = readFileSync(path);
  finish([block('commentary', 'different'), content[1]]);
  assert.throws(() => step('return'), /conflicting retained artifact/);
  finish([content[0], block('final_answer', 'changed')]);
  assert.throws(() => step('return'), /conflicting retained artifact/);
  finish(content, { run_start_epoch: 2, notification: { run_epoch: 2 } });
  assert.throws(() => step('return'), /changed native dispatch/);
  finish(content);
  writeFileSync(path, `${saved}\n`);
  assert.throws(() => step('return'), /conflicting retained artifact/);
  writeFileSync(path, saved);

  const admission = step('return');

  assert.deepEqual(admission.result, result);
  assert.deepEqual(readFileSync(path), saved);
  assert.equal(step('record', result).status, 'accepted');
});

test('verified adoption: interrupted bind allows only the original live dispatch bytes', {
  skip: process.platform !== 'darwin',
}, t => {
  const { step, finish, dispatch, adopt, dir } = fixture(t);
  finish([], { status: 'error', final_response: null });
  step('return');
  const replacement = adopt();
  dispatch('st_b', replacement.marker, true);
  const path = join(dir(), 'dispatch.json');
  const saved = readFileSync(path);
  assert.throws(() => dispatch('st_c', replacement.marker), /conflicting retained artifact/);
  writeFileSync(path, `${saved}\n`);
  assert.throws(() => step('bind', 'st_b'), /conflicting retained artifact/);
  writeFileSync(path, saved);

  const bound = step('bind', 'st_b');

  assert.equal(bound.status, 'captured');
  assert.deepEqual(readFileSync(path), saved);
});

test('verified adoption: moved checkpoint cannot replace a missing-Result candidate', t => {
  const { step, finish, adopt, commit } = fixture(t);
  finish([], { status: 'error', final_response: null });
  assert.deepEqual(step('return').reasons, ['missing-result']);

  commit();

  assert.throws(adopt, process.platform === 'linux' ? /managed-execution/ : /candidate changed/);
});

function failedAdoption(t, variant = 'failed', change = {}) {
  const f = fixture(t, { firstAdoption: true });
  const common = { result: null, issue_number: 42, head_sha: f.result.head_sha,
    tree_sha: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: f.worktree, encoding: 'utf8' }).trim() };
  const directory = '/tmp/fixture';
  const failure = variant === 'failed' ? {
    ...common, status: 'failed', kind: 'local-verification-failure', checkpoint: f.saved().adoption,
    preflight_sha256: f.result.preflight_sha256, worktree_clean_after_close: true, candidate_preserved: true,
    passed: ['first'], node_suite: 'deferred to lead',
    failed_command: { command: 'printf second', terminal_session: 'bash_7',
      started_at: '2026-12-24T05:10:55Z', closed_at: '2026-12-24T05:22:14Z', exit_code: 1, signal: null,
      failed_step: 'focused tests', tests_passed: 9425, tests_failed: 5 },
    failures: [{ kind: 'input-preparation', fix_back_eligible: false, test_count: 4, evidence: 'runner lost stdout' },
      { kind: 'test-assertion-failure', test_count: 1, location: 'source.test.ts:1:1', test: 'route status',
        expected_status: 200, actual_status: 401, candidate_attribution: 'unverified' }],
    evidence: { directory, failed_stdout: `${directory}/07.stdout`, failed_stderr: `${directory}/07.stderr`,
      command_lifecycle: `${directory}/07.lifecycle`, final_identity: `${directory}/final-identity.log` },
  } : {
    ...common, status: 'blocked', kind: 'local-failure', fix_back_eligible: false, worktree_clean: true,
    command: 'printf second', exit_code: 1, failure: 'runner lost stdout', passed: 'first', disposition: 'no retry',
    evidence: { directory, files: ['release.close', 'release.stdout', 'release.stderr'] },
  };
  const pending = variant === 'pending-escaped';
  const payload = pending ? JSON.stringify(failure).replace('"result"', '"res\\u0075lt"')
    : ['failed', 'blocked'].includes(variant) ? JSON.stringify({ ...failure, ...change }) : variant;
  f.finish([block('final_answer', payload)]);
  if (pending) {
    const path = join(f.native, 'children/st_a/sessions/st_a/session.jsonl');
    const [header, answer] = readFileSync(path, 'utf8').split('\n');
    const call = { message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', id: 'pending' }] } };
    writeFileSync(path, [header, JSON.stringify(call), answer].join('\n'));
  }
  assert.deepEqual(f.step('return').reasons, ['missing-result']);
  const evidence = (path, text) => {
    writeFileSync(join(f.root, path), text);
    return { path, sha256: hash(text), bytes: Buffer.byteLength(text) };
  };
  const remediation = {
    task_id: 'st_a', head_sha: f.result.head_sha, contract_sha256: f.result.preflight_sha256,
    validation: 'second', command: 'printf second', diagnosis: 'runner lost stdout', remedy: 'restored output sink',
    failure: { exit_code: 1, duration_ms: 10, log: evidence('failed.log', 'write error') },
    proof: { exit_code: 0, duration_ms: 12, log: evidence('measured.log', 'second') },
  };
  const retry = (patch = {}) => {
    const report = { ...remediation, ...patch };
    return f.adopt({ remediation: report, approval: hash(JSON.stringify(report)) });
  };
  return { ...f, remediation, retry, payload };
}

test('macOS adoption: even an approved report cannot source logs from the candidate', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t);
  const report = f.remediation;
  const log = report.proof.log;
  const path = join(f.worktree, 'node_modules', 'diagnostic.log');
  mkdirSync(dirname(path), { recursive: true });
  execFileSync('git', ['config', 'core.excludesFile', join(f.root, 'excludes')], { cwd: f.worktree });
  writeFileSync(join(f.root, 'excludes'), 'node_modules/\n');
  const copy = readFileSync(join(f.root, log.path));
  writeFileSync(path, copy);
  const changed = { ...report, proof: { ...report.proof, log: { ...log, path: relative(f.root, path) } } };
  assert.throws(() => f.retry(changed), /outside the candidate/);
  const alias = join(dirname(f.worktree), basename(f.worktree).toUpperCase(), 'node_modules', 'diagnostic.log');
  if (existsSync(alias)) {
    assert.notEqual(path, alias);
    assert.equal(fs.statSync(alias).ino, fs.statSync(path).ino);
    assert.equal(fs.statSync(alias).nlink, 1);
    assert.throws(() => f.retry({ proof: { ...report.proof, log: { ...log, path: relative(f.root, alias) } } }),
      /outside the candidate/);
  }
  fs.symlinkSync(path, join(f.root, 'redirect.log'));
  fs.linkSync(path, join(f.root, 'alias.log'));
  for (const name of ['redirect.log', 'alias.log']) {
    assert.throws(() => f.retry({ proof: { ...report.proof, log: { ...log, path: name } } }), /outside the candidate/);
  }
});

test('macOS adoption: intentional null requires approved measured remediation and one fresh full pass', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t);
  const prior = structuredClone(f.saved());
  assert.throws(() => f.adopt({}), /remediation/);
  assert.throws(() => f.adopt({ remediation: f.remediation }), /approval/);
  assert.throws(() => f.adopt({ remediation: f.remediation, approval: 'a'.repeat(64) }), /approval/);
  assert.throws(() => f.retry({ diagnosis: ' ' }), /remediation/);
  assert.throws(() => f.retry({ command: 'true' }), /remediation/);
  assert.throws(() => f.retry({ proof: f.remediation.failure }), /remediation/);
  assert.throws(() => f.retry({ proof: { ...f.remediation.proof, duration_ms: 0 } }), /measured/);
  assert.throws(() => f.retry({ task_id: 'st_f' }), /remediation/);

  const replacement = f.retry();

  assert.deepEqual(f.saved().history, [prior]);
  assert.equal(replacement.verificationOnly.head_sha, f.result.head_sha);
  const finish = f.dispatch('st_b', replacement.marker);
  finish([block('final_answer', JSON.stringify(f.result))]);
  assert.equal(f.step('return').status, 'accepted');
  assert.throws(() => f.step('record', f.result), /fresh independent verification/);
  assert.equal(f.step('verify').checks.length, 2);
  writeFileSync(join(f.root, 'failed.log'), 'substituted');
  assert.throws(() => f.step('record', f.result), /artifact/);
  writeFileSync(join(f.root, 'failed.log'), 'write error');
  assert.equal(f.step('record', f.result).status, 'accepted');
});

function retirement(f, wait = null) {
  const prior = f.saved().history?.[0] ?? f.saved();
  const assessment = JSON.stringify({ task: 'st_a', checkpoint: prior.adoption, settled: true,
    evidence: 'Reviewed the terminal close and verified no worker, descendant, delegate or external writer remains.' });
  const settlement = { path: '.omo/settlement.json', sha256: hash(assessment), bytes: Buffer.byteLength(assessment) };
  writeFileSync(join(f.root, settlement.path), assessment);
  const approve = report => ({ settlement, approval: hash(JSON.stringify({
    predecessor: hash(JSON.stringify(prior)), remediation: hash(JSON.stringify(report)), wait, settlement,
  })) });
  const expire = name => {
    const path = join(f.native, name);
    fs.renameSync(path, `${path}.expired`);
    return () => fs.renameSync(`${path}.expired`, path);
  };
  return { approve, task: () => expire('tasks/st_a.json'), session: () => expire('children/st_a/sessions/st_a/session.jsonl') };
}

test('macOS adoption: unavailable settlement cannot be retired; preserve an older authenticated failure', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t, 'blocked');
  const prior = f.saved();
  const path = join(f.dir(), prior.returned.path);
  const capture = JSON.parse(readFileSync(path));
  assert.equal(capture.settledSession, hash(readFileSync(capture.observed.identity.sessionPath)));
  const archive = retirement(f);
  archive.task();
  archive.session();
  const adopt = () => {
    const bytes = JSON.stringify(capture);
    writeFileSync(path, bytes);
    Object.assign(prior.returned, { bytes: Buffer.byteLength(bytes), sha256: hash(bytes) });
    return f.adopt({ remediation: f.remediation, approval: hash(JSON.stringify(f.remediation)),
      retirement: archive.approve(f.remediation) });
  };
  capture.settledSession = null;
  assert.throws(adopt, /inconsistent retired failure/);
  delete capture.settledSession;
  capture.observed.task.final_response = 'substitute';
  assert.throws(adopt, /inconsistent retired failure/);
  capture.observed.task.final_response = f.payload;
  assert.equal(adopt().verificationOnly.head_sha, f.result.head_sha);
});

test('macOS adoption: escaped JSON result key preserves the same session settlement', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = fixture(t, { firstAdoption: true });
  f.finish([block('final_answer', '{"res\\u0075lt":null}')]);
  assert.deepEqual(f.step('return').reasons, ['missing-result']);
  const captured = JSON.parse(readFileSync(join(f.dir(), 'return.json')));
  assert.equal(captured.settledSession, hash(readFileSync(captured.observed.identity.sessionPath)));
  const pending = failedAdoption(t, 'pending-escaped');
  assert.equal(JSON.parse(readFileSync(join(pending.dir(), 'return.json'))).settledSession, null);
  const archive = retirement(pending);
  archive.task();
  archive.session();
  assert.throws(() => pending.adopt({ remediation: pending.remediation,
    approval: hash(JSON.stringify(pending.remediation)), retirement: archive.approve(pending.remediation) }),
  /inconsistent retired failure/);
});

test('macOS adoption: retired failure needs separate approval and complete absence, never accepts an old pass', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t);
  const archive = retirement(f);
  const report = f.remediation;
  const approval = hash(JSON.stringify(report));
  const retired = archive.approve(report);
  const adopt = (retirement = retired) => f.adopt({ remediation: report, approval, retirement });
  assert.throws(() => adopt(), /retir/);
  const restore = archive.task();
  assert.throws(() => adopt(), /retir/);
  archive.session();
  assert.throws(() => f.retry(), /ENOENT/);
  assert.throws(() => adopt({ ...retired, approval }), /retir/);
  const fresh = adopt();
  assert.equal(fresh.verificationOnly.head_sha, f.result.head_sha);
  f.dispatch('st_b', fresh.marker)([block('final_answer', JSON.stringify(f.result))]);
  assert.equal(f.step('return').status, 'accepted');
  assert.throws(() => f.step('record', f.result), /fresh independent/);
  assert.equal(f.step('verify').checks.length, 2);
  restore();
  assert.throws(() => f.step('record', f.result), /retir/);
  archive.task();
  writeFileSync(join(f.root, retired.settlement.path), 'changed');
  assert.throws(() => f.step('record', f.result), /artifact/);
  writeFileSync(join(f.root, 'failed.log'), 'altered');
  retirement(f);
  assert.throws(() => f.step('record', f.result), /artifact/);
  writeFileSync(join(f.root, 'failed.log'), 'write error');
  assert.equal(f.step('record', f.result).status, 'accepted');
});

for (const scenario of ['clean', 'altered', 'retired']) test(`macOS adoption: upstream after blocked local check, ${scenario}`, {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t, 'blocked');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const path = 'baseline.spec.ts';
  writeFileSync(join(f.root, path), 'after\n');
  git(f.root, 'commit', '-qam', 'repair');
  const repair = git(f.root, 'rev-parse', 'HEAD');
  const { proof, ...failure } = f.remediation;
  const upstream = { repair, paths: [path], diagnostic: proof.log };
  const approve = (change = {}) => {
    const remediation = { ...failure, upstream: { ...upstream, ...change } };
    return f.adopt({ remediation, approval: hash(JSON.stringify(remediation)) });
  };
  assert.throws(() => approve(), /ancestor|upstream/);
  git(f.root, 'update-ref', 'refs/remotes/origin/main', repair);
  assert.throws(() => f.retry({ upstream }), /canonical/);
  assert.throws(() => f.adopt({ remediation: { ...failure, upstream }, approval: hash(JSON.stringify(f.remediation)) }), /approval/);
  assert.throws(() => approve({ paths: [] }), /upstream/);
  assert.throws(() => approve({ paths: ['source.mjs'] }), /upstream/);
  assert.throws(() => approve({ diagnostic: failure.failure.log }), /diagnostic/);
  const prior = structuredClone(f.saved());
  const integrated = { ...failure, upstream };
  let fresh;
  if (scenario === 'retired') {
    const archive = retirement(f);
    archive.task();
    archive.session();
    fresh = f.adopt({ remediation: integrated, approval: hash(JSON.stringify(integrated)), retirement: archive.approve(integrated) });
  } else fresh = approve();
  assert.deepEqual(f.saved().history, [prior]);
  assert.equal(fresh.upstreamRepair, repair);
  assert.equal(fresh.failedHead, f.result.head_sha);
  assert.equal(fresh.verificationOnly, undefined);
  const finish = f.dispatch('st_b', fresh.marker);
  git(f.worktree, 'merge', '--no-ff', '--no-edit', '-q', repair);
  if (scenario === 'altered') {
    git(f.worktree, 'update-index', '--chmod=+x', 'source.mjs');
    git(f.worktree, 'commit', '--amend', '--no-edit', '-q');
  }
  const head = git(f.worktree, 'rev-parse', 'HEAD');
  const result = { ...f.result, head_sha: head, commit_sha: head };
  finish([block('final_answer', JSON.stringify(result))]);
  const received = f.step('return');
  assert.throws(() => approve(), /already/);
  if (scenario === 'altered') return assert.match(received.error, /exact upstream repair merge/);
  assert.equal(received.status, 'accepted');
  assert.throws(() => f.step('record', result), /fresh independent verification/);
  assert.equal(f.step('verify').checks.length, 2);
  writeFileSync(join(f.root, proof.log.path), 'changed');
  assert.throws(() => f.step('record', result), /artifact/);
  writeFileSync(join(f.root, proof.log.path), 'second');
  assert.equal(f.step('record', result).status, 'accepted');
});

for (const scenario of ['live', 'retired', 'marker']) test(`macOS adoption: release only the persisted verification worker, ${scenario}`, {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t);
  const first = f.retry();
  const open = f.saved();
  const command = `${process.execPath} ${f.root}/.agents/skills/execute-lane/scripts/lane-v4-cli.mjs resume-wait` +
    ` --root ${quote(f.root)} --lane ${quote(join(f.root, '.omo/lanes/fixture.json'))} --issue 42 --marker ${quote(first.marker)}`;
  const finish = f.dispatch('st_b', first.marker, false, `${command}\n${first.marker}`);
  const bound = f.saved();
  const original = JSON.parse(readFileSync(join(f.dir(), 'original.json')));
  const dispatch = JSON.parse(readFileSync(join(f.dir(), 'dispatch.json')));
  const entry = { issue: 42, branch: original.input.branch, facts: { preflight: { value: original.contract } } };
  const captured = checkpoint(f.root, { lane_id: 'fixture' }, entry);
  const release = (value, identity = dispatch.identity) => observeResumeRelease(f.root, {
    version: 4, lane_id: 'fixture', base_branch: 'main', issues: { 42: { ...entry, checkpoint: captured,
      facts: { ...entry.facts, 'implementation-recovery': { value } } } },
  }, 42, first.marker, undefined, () => ({ ...dispatch, identity }));
  assert.equal(release(open).released, false);
  assert.equal(release(bound).released, true);
  assert.throws(() => release(bound, { ...dispatch.identity, epoch: 2 }), /binding/);
  assert.throws(() => release({ ...bound, adoption: '0'.repeat(64) }), /checkpoint/);
  const directory = join(f.root, '.omo/checkpoints');
  const file = join(directory, `${open.adoption}.json`);
  fs.renameSync(file, `${file}.saved`);
  assert.throws(() => release(bound), /ENOENT|checkpoint/);
  assert.equal(existsSync(file), false);
  fs.renameSync(`${file}.saved`, file);
  const before = fs.readdirSync(directory);
  const source = join(f.worktree, 'source.mjs');
  const bytes = readFileSync(source);
  fs.appendFileSync(source, '// changed\n');
  assert.throws(() => release(bound), /binding|checkpoint/);
  assert.deepEqual(fs.readdirSync(directory), before);
  writeFileSync(source, bytes);

  finish([block('final_answer', 'Stopped before verification.')]);
  const session = dispatch.identity.sessionPath;
  const [header, answer] = readFileSync(session, 'utf8').trimEnd().split('\n');
  const call = args => JSON.stringify({ message: { role: 'assistant', content: [
    { type: 'toolCall', name: 'bash', id: 'wait', arguments: args },
  ] } });
  const result = JSON.stringify({ message: { role: 'toolResult', toolName: 'bash', toolCallId: 'wait',
    isError: true, content: [{ type: 'text', text: '{"status":"blocked","kind":"input-preparation","fix_back_eligible":false,"error":"workflow-preparation: recovery: resume is not awaiting release"}\n\nCommand exited with code 1' }] } });
  const writeSession = (args, output = result) => {
    const bytes = [header, call(args), output, answer].join('\n');
    writeFileSync(session, bytes);
    return hash(bytes);
  };
  const replace = replaceWait => f.adopt({ replaceWait });
  const digest = writeSession({ command });
  assert.deepEqual(f.step('return').reasons, ['missing-result']);
  const failed = f.saved();
  assert.throws(() => replace('a'.repeat(64)), /wait/);
  for (const args of [{ command: `${command}; pnpm test` }, { command, run_in_background: true }]) {
    assert.throws(() => replace(writeSession(args)), /wait/);
  }
  assert.throws(() => replace(writeSession({ command }, result.replace('blocked', 'released'))), /wait/);
  writeSession({ command });
  let fresh;
  let retirementApproval;
  if (scenario !== 'live') {
    const archive = retirement(f, digest);
    archive.task();
    archive.session();
    retirementApproval = archive.approve(f.remediation);
    fresh = f.adopt({ replaceWait: digest, retirement: retirementApproval });
  } else fresh = replace(digest);
  assert.equal(fresh.verificationOnly.head_sha, f.result.head_sha);
  assert.notEqual(fresh.marker, first.marker);
  assert.equal(f.saved().history.at(-1).id, failed.id);
  if (scenario === 'marker') {
    // A deployed legacy handoff used a single waitSession. A newly sealed
    // handoff must not allow another replacement, even before dispatch.
    assert.throws(() => f.adopt({ replaceWait: digest, retirement: retirementApproval }), /wait handoff already used/);
    const state = f.saved();
    const path = join(f.dir(), state.original.path);
    const { waitSessions, ...legacy } = JSON.parse(readFileSync(path));
    assert.deepEqual(waitSessions, [digest]);
    const bytes = JSON.stringify({ ...legacy, waitSession: digest });
    writeFileSync(path, bytes);
    Object.assign(state.original, { bytes: Buffer.byteLength(bytes), sha256: hash(bytes) });
    fresh.marker = `Fluo recovery dispatch: ${state.id}:${state.original.sha256}:${bytes}`;
    const prefix = command.slice(0, -quote(first.marker).length);
    const expected = `${prefix}${quote(fresh.marker)}`;
    const wrong = `${prefix}${quote(fresh.marker.replace('"tools":[]', '"tools":[{"name":"sh"}]'))}`;
    assert.notEqual(expected, wrong);
    f.dispatch('st_c', fresh.marker, false, `${expected}\n${fresh.marker}`)([block('final_answer', 'Rejected wait.')]);
    const second = join(f.native, 'children/st_c/sessions/st_c/session.jsonl');
    const [start, end] = readFileSync(second, 'utf8').split('\n');
    const rejection = result.replace('resume is not awaiting release', 'stale scope resume marker');
    const submit = (command, response = rejection) => {
      const bytes = [start, call({ command }), response, end].join('\n');
      writeFileSync(second, bytes);
      return { replaceWait: hash(bytes), retirement: retirementApproval };
    };
    const accepted = submit(wrong);
    assert.deepEqual(f.step('return').reasons, ['missing-result']);
    for (const attempt of [() => submit(expected), () => submit(`${wrong}; true`),
      () => submit(wrong, result), () => submit(expected, result),
      () => submit(wrong.replace('--issue 42', '--issue 43'))]) {
      assert.throws(() => f.adopt(attempt()), /wait/);
    }
    submit(wrong);
    fresh = f.adopt(accepted);
    assert.equal(f.saved().history.length, 3);
    assert.equal(fresh.verificationOnly.head_sha, f.result.head_sha);
    assert.deepEqual(JSON.parse(readFileSync(join(f.dir(), 'original.json'))).waitSessions, [digest, accepted.replaceWait]);
  }
  f.dispatch('st_d', fresh.marker)([block('final_answer', JSON.stringify(f.result))]);
  assert.equal(f.step('return').status, 'accepted');
  assert.throws(() => replace(digest), /wait/);
  assert.throws(() => f.step('record', f.result), /fresh independent/);
  assert.equal(f.step('verify').checks.length, 2);
  writeFileSync(session, `${readFileSync(session, 'utf8')}\n`);
  assert.throws(() => f.step('record', f.result), /wait/);
  writeSession({ command });
  assert.equal(f.step('record', f.result).status, 'accepted');
});

test('macOS adoption: a second null cannot trigger another replacement', { skip: process.platform !== 'darwin' }, t => {
  const f = failedAdoption(t, 'blocked');
  const replacement = f.retry();
  f.dispatch('st_b', replacement.marker)([block('final_answer', f.payload)]);

  assert.deepEqual(f.step('return').reasons, ['missing-result']);

  assert.throws(() => f.retry(), /already/);
  assert.throws(() => f.adopt({}), /already/);
});

for (const [variant, change] of [
  ['{"result":'], ['null'], ['failed', { checkpoint: 'a'.repeat(64) }],
  ['failed', { preflight_sha256: 'b'.repeat(64) }], ['failed', { issue_number: 43 }],
  ['blocked', { head_sha: 'd'.repeat(40) }], ['blocked', { tree_sha: 'e'.repeat(40) }],
  ['blocked', { command: 'printf first' }], ['blocked', { kind: 'scope-conflict' }],
  ['blocked', { fix_back_eligible: true }], ['blocked', { evidence: {} }],
]) {
  test(`macOS adoption: reject unrelated failure ${variant} ${JSON.stringify(change)}`, {
    skip: process.platform !== 'darwin',
  }, t => {
    const f = failedAdoption(t, variant, change);

    assert.throws(() => f.retry(), /native failure/);
  });
}

test('macOS adoption: pending native work or changed candidate blocks remediation', {
  skip: process.platform !== 'darwin',
}, t => {
  const f = failedAdoption(t);
  const session = join(f.native, 'children/st_a/sessions/st_a/session.jsonl');
  const [header, answer] = readFileSync(session, 'utf8').split('\n');
  const pending = { message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', id: 'pending' }] } };

  writeFileSync(session, [header, JSON.stringify(pending), answer].join('\n'));

  assert.throws(() => f.retry(), /unsettled native work/);
  writeFileSync(session, [header, answer].join('\n'));
  f.commit();
  assert.throws(() => f.retry(), /candidate changed/);
});

test('verified adoption: a terminal task with unresolved native work stays blocked', t => {
  const { step, finish, adopt } = fixture(t);
  finish([{ type: 'toolCall', id: 'pending', name: 'bash' }], { status: 'error', final_response: null });

  const admission = step('return');

  assert.deepEqual(admission.reasons, ['missing-result']);
  assert.throws(adopt, /unsettled native work/);
});

test('verified adoption: plain final prose permits verification only, never direct record', {
  skip: process.platform !== 'darwin',
}, t => {
  const { step, finish, result, adopt } = fixture(t);
  finish([block('commentary', `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`\n`),
    block('final_answer', 'The work was committed but no Result was delivered.')]);

  const admission = step('return');

  assert.deepEqual(admission.reasons, ['missing-result']);
  assert.throws(() => step('record', result), /recovery/);
  assert.equal(adopt().verificationOnly.head_sha, result.head_sha);
});

for (const raw of ['{"result":', 'prefix\n```json\n{}\n```', '{}\n{}', 'null', '[1]']) {
  test(`verified adoption: malformed or non-Result payload ${JSON.stringify(raw)} is not prose`, t => {
    const { step, finish, adopt } = fixture(t);
    finish([block('final_answer', raw)]);

    const admission = step('return');

    assert.deepEqual(admission.reasons, ['missing-result']);
    assert.throws(adopt, /authenticated terminal loss/);
  });
}

for (const action of ['prepare', 'failure']) {
  test(`native recovery: ${action} retains final prose instead of parsing completed JSON in commentary`, t => {
    const committed = action === 'failure';
    const { step, finish, result, dispatch } = fixture(t, { committed, failing: committed });
    finish([block('commentary', `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`\n`),
      block('final_answer', 'Unable to complete verification.')]);
    assert.deepEqual(step('return').reasons, committed ? ['missing-result'] : ['missing-result', 'unchanged-head']);

    const output = step(action, committed ? 'first' : undefined);

    if (committed) {
      assert.equal(output.exit_code, 73);
      assert.equal(output.status, 'failed');
    } else {
      assert.equal(output.status, 'prepared');
      assert.doesNotThrow(() => dispatch('st_b', output.marker));
    }
  });
}

test('verified adoption: a replacement cannot produce a different in-scope commit', {
  skip: process.platform !== 'darwin',
}, t => {
  const { step, finish, dispatch, adopt, commit, result } = fixture(t);
  finish([], { status: 'error', final_response: null });
  step('return');
  const replacement = adopt();
  assert.throws(() => dispatch('st_c', `Fluo recovery dispatch: stale\n${replacement.marker}`), /stale/);
  const complete = dispatch('st_b', replacement.marker);

  const head = commit();

  complete([block('final_answer', JSON.stringify({ ...result, head_sha: head, commit_sha: head }))]);
  assert.throws(() => step('return'), /changed checkpoint/);
});

test('verified adoption: interrupted no-Result worker requires new live identity and both original checks', {
  skip: process.platform !== 'darwin',
}, t => {
  const { step, finish, result, dispatch, adopt, dir } = fixture(t);
  finish([], { status: 'interrupted', final_response: null });
  assert.deepEqual(step('return').reasons, ['missing-result']);

  const replacement = adopt();

  assert.equal(replacement.verificationOnly.head_sha, result.head_sha);
  const complete = dispatch('st_b', replacement.marker);
  complete([block('final_answer', JSON.stringify(result))]);
  assert.equal(step('return').status, 'accepted');
  assert.throws(() => step('record', result), /fresh independent verification/);
  assert.equal(step('verify').status, 'captured');
  assert.deepEqual([0, 1].map(i => readFileSync(join(dir(), `adopt-${i}.stdout`), 'utf8')), ['first', 'second']);
  assert.equal(step('record', result).status, 'accepted');
});

test('registration: missing directory notifications still distinguish a changed parent from absent enrollment', async t => {
  const { native, root } = fixture(t);
  const path = join(native, 'tasks/st_a.json');
  const task = JSON.parse(readFileSync(path, 'utf8'));
  json(path, { ...task, child_session_id: null, host_session: null });
  const watch = fs.watch;
  fs.watch = directory => watch(directory, () => {});
  syncBuiltinESMExports();
  try {
    const registration = awaitDispatchRegistration(root, 'st_a');
    json(path, { ...task, parent_session_id: 'other' });

    await assert.rejects(registration, /binding mismatch/u);
  } finally {
    fs.watch = watch;
    syncBuiltinESMExports();
  }
});

test('registration: wait for the same native child; reject an epoch change before enrollment', async t => {
  const { native, root } = fixture(t);
  const path = join(native, 'tasks/st_a.json');
  const task = JSON.parse(readFileSync(path, 'utf8'));
  const waiting = { ...task, child_session_id: null, host_session: null };
  json(path, waiting);
  const ready = awaitDispatchRegistration(root, 'st_a');
  json(path, task);
  const observe = await ready;
  const marker = task.spawn_spec.prompt;
  assert.equal(observe(root, 'st_a', marker, null).identity.child, task.child_session_id);
  json(path, { ...task, run_start_epoch: 2, notification: { run_epoch: 2 } });
  assert.throws(() => observe(root, 'st_a', marker, null), /changed native dispatch/u);
  json(path, waiting);
  const changed = awaitDispatchRegistration(root, 'st_a');
  json(path, { ...task, parent_session_id: 'other' });
  await assert.rejects(changed, /binding mismatch/u);
  await assert.rejects(awaitDispatchRegistration(root, 'st_a'), /binding mismatch/u);
  json(path, { ...task, status: 'completed' });
  await assert.rejects(awaitDispatchRegistration(root, 'st_a'), /binding mismatch/u);
});
