import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { launchManaged, launchStructured, managedRequests, observeStructuredRetirement, reconcileManaged,
  StructuredRequestRejected } from './managed-execution.mjs';
import { structuredTransport } from './managed-request.mjs';

const submit = 'mcp_fluo_managed_submit';
const result = 'mcp_fluo_managed_result';
const script = name => fileURLToPath(new URL(name, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const tempRoot = t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fluo-structured-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

function fixture(t) {
  const root = tempRoot(t);
  const worktree = join(root, 'candidate');
  const input = { lane_id: 'fixture', worktree: 'candidate' };
  const dir = join(root, '.omo/managed-execution', hash(JSON.stringify(input)));
  const native = { child: 'child', id: 'st_a', parent: 'parent', sessionPath: join(root, 'children/st_a/sessions/st_a/session.jsonl') };
  const binding = { id: 'e'.repeat(32), state_root: root, worktree, input, native, transport: structuredTransport };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(worktree);
  mkdirSync(join(native.sessionPath, '..'), { recursive: true });
  writeFileSync(native.sessionPath, `${JSON.stringify({ type: 'session', id: native.child,
    spawnedBy: { taskId: native.id, parentSessionId: native.parent, rootSessionId: native.parent } })}\n`);
  writeFileSync(join(dir, 'binding'), JSON.stringify(binding), { mode: 0o600 });
  execFileSync('/usr/bin/cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', script('./managed-execution-supervisor.c'),
    '-o', join(dir, 'supervisor')]);
  chmodSync(join(dir, 'supervisor'), 0o700);
  return { root, dir, worktree, binding, ...nativeTools(root, native.sessionPath) };
}

function nativeTools(root, sessionPath) {
  const append = message => appendFileSync(sessionPath, `${JSON.stringify({ message })}\n`);
  const call = (id, name, args) => append({ role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: args }] });
  const respond = (id, name, response) => append({ role: 'toolResult', toolCallId: id, toolName: name, ...response });
  const mcp = (name, args) => JSON.parse(execFileSync(process.execPath,
    ['--permission', `--allow-fs-read=${script('./*')}`, '--allow-fs-read=.omo/managed-request-results/*',
      script('./managed-request-mcp.mjs')], {
      cwd: root, encoding: 'utf8', input: `${JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
      })}\n`,
    })).result;
  const json = response => JSON.parse(response.content.map(b => b.text).join(''));
  const offer = (id, command) => {
    const args = { command };
    call(id, submit, args);
    const response = mcp('submit', args);
    assert.equal(response.isError, undefined);
    respond(id, submit, response);
    return json(response).handle;
  };
  let deliveries = 0;
  const deliver = handle => {
    const id = `result-${++deliveries}`;
    const args = { handle };
    call(id, result, args);
    const response = mcp('result', args);
    assert.equal(response.isError, undefined, JSON.stringify(response));
    respond(id, result, response);
    return json(response);
  };
  return { append, call, respond, mcp, offer, deliver };
}

const linux = { skip: process.platform !== 'linux' };

test('structured MCP only offers a handle; native lead services the exact call once and the worker receives its result', linux, t => {
  const f = fixture(t);
  const { root, dir, binding, worktree } = f;
  const command = `printf '%s\\n' "café 'quoted'" && printf x >> side-effect`;
  const handle = f.offer('native:command:1', command);
  assert.match(handle, /^[a-f0-9]{64}$/u);
  assert.deepEqual(f.deliver(handle), { handle, status: 'pending' });
  assert.equal(existsSync(join(worktree, 'side-effect')), false);
  assert.deepEqual(readdirSync(dir).sort(), ['binding', 'supervisor']);
  assert.deepEqual(managedRequests(binding).map(({ lane_argv }) => lane_argv),
    [['managed-run', '--call-id', 'native:command:1']]);
  assert.throws(() => launchStructured(root, binding, handle), /no registered structured submission/u);
  assert.throws(() => launchManaged(root, binding, '1'.repeat(32)), /requires a native call ID/u);
  const outcome = launchStructured(root, binding, 'native:command:1');
  assert.deepEqual(outcome, { handle, status: 'settled', exit_code: 0, signal: null,
    stdout: { bytes: 15, tail: "café 'quoted'\n" }, stderr: { bytes: 0, tail: '' } });
  assert.deepEqual(launchStructured(root, binding, 'native:command:1'), outcome);
  assert.equal(readFileSync(join(worktree, 'side-effect'), 'utf8'), 'x');
  assert.throws(() => reconcileManaged(root, binding, true), /result was not delivered/u);
  assert.deepEqual(f.deliver(handle), outcome);
  assert.deepEqual(reconcileManaged(root, binding, true), []);
  assert.deepEqual(reconcileManaged(root, binding), []);
  assert.throws(() => launchStructured(root, binding, 'native:command:1'), /launch after seal/u);
});

test('invalid argv has an authenticated no-launch record and no command evidence; only this can retire', linux, t => {
  const f = fixture(t);
  const { root, dir, binding } = f;
  const handle = f.offer('reject-argv', 'printf x\0');
  const rejected = launchStructured(root, binding, 'reject-argv');
  assert.deepEqual(rejected, { handle, status: 'rejected-before-launch', reason: 'invalid-command' });
  assert.deepEqual(launchStructured(root, binding, 'reject-argv'), rejected);
  assert.deepEqual(f.deliver(handle), rejected);
  assert.deepEqual(readdirSync(dir).sort(), ['binding', 'supervisor']);
  reconcileManaged(root, binding, true);
  assert.throws(() => reconcileManaged(root, binding), StructuredRequestRejected);
  const retirement = observeStructuredRetirement(root, binding);
  assert.deepEqual(retirement.seal.rejected, [handle]);
  assert.deepEqual(retirement.seal.launched, []);
  assert.equal(retirement.evidence.length, 5);
  assert.match(retirement.transcript_sha256, /^[a-f0-9]{64}$/u);
  writeFileSync(join(dir, `${retirement.seal.tokens[0]}.stdout`), '');
  assert.throws(() => observeStructuredRetirement(root, binding), /rejected submission has execution evidence/u);
});

test('real exit 127 is settled execution; even a proven rejection beside it cannot retire the attempt', linux, t => {
  const f = fixture(t);
  const { root, binding } = f;
  const failed = f.offer('failure', 'printf "failed" >&2; exit 127');
  const received = launchStructured(root, binding, 'failure');
  assert.equal(received.status, 'settled');
  assert.equal(received.exit_code, 127);
  assert.deepEqual(received.stderr, { bytes: 6, tail: 'failed' });
  assert.deepEqual(f.deliver(failed), received);
  const rejected = f.offer('reject-after-execution', ' '.repeat(3));
  launchStructured(root, binding, 'reject-after-execution');
  f.deliver(rejected);
  reconcileManaged(root, binding, true);
  assert.throws(() => reconcileManaged(root, binding), error =>
    !(error instanceof StructuredRequestRejected) && /launched work; do not retry/u.test(error.message));
  assert.throws(() => observeStructuredRetirement(root, binding), /only proven pre-launch rejections/u);
});

test('unknown custody, mixed transports, and missing settlement never prove rejection', linux, async t => {
  await t.test('MCP acceptance without its native tool result does not authorize launch', t => {
    const f = fixture(t);
    f.call('unobserved', submit, { command: 'true' });
    assert.throws(() => launchStructured(f.root, f.binding, 'unobserved'), /no registered structured submission/u);
  });
  await t.test('structured enrollment never accepts native bash', t => {
    const f = fixture(t);
    f.call('legacy', 'bash', { command: 'true' });
    assert.throws(() => reconcileManaged(f.root, f.binding, true), /unexpected or duplicate native tool/u);
  });
  await t.test('a delivery cannot stand in for its launch evidence', t => {
    const f = fixture(t);
    const handle = f.offer('phantom', 'printf x >> side-effect');
    const results = join(f.root, '.omo/managed-request-results');
    mkdirSync(results, { mode: 0o700 });
    writeFileSync(join(results, `${handle}.result`), JSON.stringify({ handle, status: 'settled', exit_code: 0 }), { mode: 0o600 });
    assert.throws(() => launchStructured(f.root, f.binding, 'phantom'), /structured delivery without launch claim/u);
    assert.equal(existsSync(join(f.worktree, 'side-effect')), false);
  });
  await t.test('a launch claim without settlement is not replayed', t => {
    const f = fixture(t);
    const handle = f.offer('run', 'printf x >> side-effect');
    launchStructured(f.root, f.binding, 'run');
    const intake = JSON.parse(readFileSync(join(f.root, '.omo/managed-request-results', `${handle}.intake`)));
    const request = join(f.dir, `${intake.token}.request`);
    const original = JSON.parse(readFileSync(request));
    writeFileSync(request, JSON.stringify({ ...original, producer_process: {
      ...original.producer_process, boot: '00000000-0000-0000-0000-000000000000',
    } }));
    for (const ext of ['done', 'events']) rmSync(join(f.dir, `${intake.token}.${ext}`));
    assert.throws(() => launchStructured(f.root, f.binding, 'run'), /lost producer before settlement; do not replay/u);
    assert.throws(() => reconcileManaged(f.root, f.binding, true), /lost producer before settlement; do not replay/u);
    assert.equal(readFileSync(join(f.worktree, 'side-effect'), 'utf8'), 'x');
  });
});

test('recoveryStep retires two proven rejections into distinct managed bindings without changing either preceding slot',
  linux, async t => {
    const root = tempRoot(t);
    const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Transport Test');
    git('config', 'user.email', 'transport@example.invalid');
    mkdirSync(join(root, '.omo'));
    writeFileSync(join(root, '.gitignore'), '.omo/\n.worktrees/\n');
    writeFileSync(join(root, 'source.mjs'), 'export const fixture = true;\n');
    const repo = script('../../../../');
    cpSync(join(repo, '.agents'), join(root, '.agents'), { recursive: true });
    symlinkSync(join(repo, 'tooling'), join(root, 'tooling'));
    cpSync(join(repo, '.omo/omo.jsonc'), join(root, '.omo/omo.jsonc'));
    git('add', '-f', '.agents', 'tooling', '.gitignore', 'source.mjs');
    git('commit', '-qm', 'fixture producer');
    const head = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', head);
    git('worktree', 'add', '-q', '-b', 'issue-42', '.worktrees/issue-42', head);
    const api = await import(join(root, '.agents/skills/execute-lane/scripts/workflow-preparation.mjs'));
    const managed = await import(join(root, '.agents/skills/execute-lane/scripts/managed-execution.mjs'));
    const contract = createPreflight({ issue: 42, issue_sha256: 'c'.repeat(64), base_sha: head, scope: ['source.mjs'],
      non_scope: [], predicted_files: ['source.mjs'], acceptance: ['Keep fixture behavior'], validation: ['fixture check'],
      validation_requirements: [{ validation: 'fixture check', kind: 'local', command: 'true',
        prerequisites: { tools: [], artifacts: [] } }] });
    const accepted = join(root, '.omo/accepted.json');
    writeFileSync(accepted, JSON.stringify(contract));
    const input = { version: 1, lane_id: 'fixture', issue_number: 42, issue_url: 'https://example.test/42',
      issue_title: 'Fixture', base_branch: 'main', branch: 'issue-42', worktree: '.worktrees/issue-42',
      starting_head_sha: head, preflight_sha256: contract.sha256,
      mode: 'implement', existing_pr: null, blockers: [], fix_back_attempt: null };
    const wrapper = { version: 1, stage: 'implement', root, accepted_contract_path: accepted, contract, input };
    const agent = join(root, '.omo/native'), parent = 'lead';
    const tasks = join(agent, 'projects', `${basename(root)}-${hash(root).slice(0, 12)}`, 'senpi-task');
    const lead = join(agent, 'sessions', 'lead.jsonl');
    mkdirSync(dirname(lead), { recursive: true });
    mkdirSync(join(tasks, 'tasks'), { recursive: true });
    writeFileSync(lead, JSON.stringify({ type: 'session', id: parent, cwd: root }));
    for (const [key, value] of Object.entries({ OMO_CODING_AGENT_DIR: agent, PI_SESSION_FILE: lead, PI_SESSION_ID: parent })) {
      const previous = process.env[key];
      t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
      process.env[key] = value;
    }
    const prepare = api.prepareImplementDispatch(wrapper);
    assert.throws(() => managed.bindManaged(root, input, null, `transport-restart:${'a'.repeat(64)}`, structuredTransport),
      /prospective managed enrollment required|unreserved transport restart/u);
    const marker = prepare.execution.marker;
    let stage = api.recoveryStep(root, contract, null, 'open', wrapper);
    const attempt = (index, command) => {
      const id = `st_${index}`, child = `child-${index}`;
      const session = join(tasks, 'children', id, 'sessions', id, 'test_native.jsonl');
      mkdirSync(dirname(session), { recursive: true });
      writeFileSync(session, `${JSON.stringify({ type: 'session', id: child,
        spawnedBy: { taskId: id, parentSessionId: parent, rootSessionId: parent } })}\n`);
      const taskFile = join(tasks, 'tasks', `${id}.json`);
      const task = { task_id: id, agent_type: 'fluo-issue-implementer', parent_session_id: parent,
        root_session_id: parent, background_mode: 'background', child_session_id: child,
        spawn_spec: { prompt: `${marker}\n${stage.output.marker}`, cwd: root }, host_session: { session_path: session },
        run_start_epoch: 1, notification: { run_epoch: 1 }, status: 'running' };
      writeFileSync(taskFile, JSON.stringify(task));
      const { state } = api.recoveryStep(root, contract, stage.state, 'bind', id);
      const bind = api.managedStep(root, 'managed-bind', wrapper, id, state, structuredTransport);
      assert.equal(bind.transport, structuredTransport);
      const worker = nativeTools(root, session);
      const handle = worker.offer('submit-once', command);
      const [node, ...requestsArgv] = bind.requests_argv;
      const [request] = JSON.parse(execFileSync(node, requestsArgv, { encoding: 'utf8' }));
      assert.deepEqual(request.lane_argv, ['managed-run', '--call-id', 'submit-once']);
      const disposition = api.managedStep(root, 'managed-run', wrapper, { callId: 'submit-once' }, state);
      assert.deepEqual(worker.deliver(handle), disposition);
      const final = 'No implementation Result.';
      worker.append({ role: 'assistant', content: [{ type: 'text', text: final }] });
      writeFileSync(taskFile, JSON.stringify({ ...task, status: 'completed', final_response: final, terminal_at: '2026-12-12' }));
      assert.deepEqual(api.managedStep(root, 'managed-seal', wrapper, undefined, state),
        { status: 'sealed', execution_id: bind.execution_id });
      const returned = api.recoveryStep(root, contract, state, 'return');
      return { bind, disposition, returned, state };
    };
    const original = attempt(1, ' ');
    assert.equal(original.disposition.status, 'rejected-before-launch');
    assert.equal(original.returned.output.code, 'transport-rejected-before-launch');
    const restart = prior => api.recoveryStep(root, contract, prior.state, 'restart-rejected',
      { expected: prior.state.id, wrapper, budgetAvailable: true });
    stage = restart(original.returned);
    assert.equal(stage.output.execution.transport, structuredTransport);
    const second = attempt(2, '\0');
    assert.equal(second.disposition.status, 'rejected-before-launch');
    assert.equal(second.returned.output.code, 'transport-rejected-before-launch');
    stage = restart(second.returned);
    const third = attempt(3, 'printf ready');
    assert.equal(third.disposition.status, 'settled');
    assert.equal(third.disposition.stdout.tail, 'ready');
    assert.equal(third.returned.output.kind, 'incomplete-run');
    assert.deepEqual(third.returned.output.reasons, ['missing-result', 'unchanged-head']);
    assert.equal(third.returned.output.code, undefined);
    assert.equal(new Set([original, second, third].map(pass => pass.bind.execution_id)).size, 3);
    assert.equal(managed.managedBinding(root, input, null).id, original.bind.execution_id);
    assert.equal(api.recoveryProducer(root, second.state).id, second.bind.execution_id);
    assert.equal(api.recoveryProducer(root, third.state).id, third.bind.execution_id);
    assert.equal(stage.state.history.length, 2);
    assert.equal(git('-C', '.worktrees/issue-42', 'rev-parse', 'HEAD'), head);
    assert.equal(git('-C', '.worktrees/issue-42', 'status', '--porcelain'), '');
  });
