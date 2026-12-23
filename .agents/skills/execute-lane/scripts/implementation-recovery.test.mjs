import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { checkpoint } from './lane-checkpoint.mjs';
import { fixtureProcessTable } from './managed-execution.test.mjs';
import { awaitDispatchRegistration, recoveryStep } from './workflow-preparation.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const block = (phase, text) => ({ type: 'text', text, textSignature: JSON.stringify({ v: 1, id: `msg_${phase}`, phase }) });
const json = (path, value) => writeFileSync(path, JSON.stringify(value));

function fixture(t, { committed = true, failing = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-native-return-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(root, 'source.mjs'), 'export default 1;\n');
  git(root, 'add', 'source.mjs');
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
  const dispatch = (id, marker, interrupt = false) => {
    const session = join(native, 'children', id, 'sessions', id, 'session.jsonl');
    const file = join(native, 'tasks', `${id}.json`);
    mkdirSync(dirname(session), { recursive: true });
    const header = { type: 'session', id, spawnedBy: { taskId: id, parentSessionId: 'lead', rootSessionId: 'lead' } };
    const task = { task_id: id, agent_type: 'fluo-issue-implementer', parent_session_id: 'lead', root_session_id: 'lead',
      child_session_id: id, background_mode: 'background', spawn_spec: { prompt: marker, cwd: root },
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
  const finish = dispatch('st_a', step('open', wrapper).marker);
  const commit = () => {
    writeFileSync(join(worktree, 'source.mjs'), `export default ${git(worktree, 'rev-list', '--count', 'HEAD')}0;\n`);
    git(worktree, 'commit', '-qam', 'implementation');
    return git(worktree, 'rev-parse', 'HEAD');
  };
  const head = committed ? commit() : base;
  const result = { version: 1, result: 'completed', mode: 'implement', lane_id: 'fixture', issue_number: 42,
    branch: input.branch, worktree: input.worktree, pr: null, preflight_sha256: contract.sha256, previous_head_sha: base,
    head_sha: head, commit_sha: head, changed_files: ['source.mjs'],
    verification: validation.map(command => ({ command, status: 'passed' })),
    fix_back_result: 'not-applicable', addressed_blockers: [], remaining_blockers: [] };
  const adopt = () => step('adopt', { wrapper, verificationOnly: true,
    checkpoint: checkpoint(root, { lane_id: 'fixture' }, { issue: 42, branch: input.branch,
      facts: { preflight: { value: contract } } }).id });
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
