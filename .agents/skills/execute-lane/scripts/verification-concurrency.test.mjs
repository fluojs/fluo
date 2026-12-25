import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createPreflight, issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { fixtureProcessTable } from './managed-execution.test.mjs';

// Historical, non-enrolled adoption. The only external service is a fixture gh;
// the real verifier must observe and execute the clean Git candidate itself.
async function fixture(t, { second = false, versionProbe = false, interrupt = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fluo-verify-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  fixtureProcessTable(bin);
  const issue = { state: 'OPEN', title: 'Update guide', body: 'Document routes.' };
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$1" in
  issue) echo '${JSON.stringify(issue)}';;
  pr) echo 'no pull requests found for branch "issue-42"' >&2; exit 1;;
  *) exit 2;;
esac
`, { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: root, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = cwd => {
    git(cwd, 'add', 'guide.md');
    git(cwd, '-c', 'user.name=fixture', '-c', 'user.email=test@example.com', 'commit', '-m', 'guide');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  git(root, 'init', '-b', 'main');
  writeFileSync(join(root, 'guide.md'), 'before');
  const base = commit(root);
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  const worktree = join(root, '.worktrees/issue-42');
  git(root, 'worktree', 'add', '-b', 'issue-42', worktree, 'main');
  writeFileSync(join(worktree, 'guide.md'), 'after');
  const head = commit(worktree);
  cpSync(new URL('../../../', import.meta.url), join(root, '.agents'), { recursive: true });
  symlinkSync(new URL('../../../../tooling', import.meta.url).pathname, join(root, 'tooling'));
  const script = join(root, '.agents/skills/execute-lane/scripts/lane-v4-cli.mjs');
  const invoke = (...args) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env, encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL',
  });
  const init = invoke('init', '--lane-id', 'fixture', '--issue', '42', '--issue', '43');
  assert.equal(init.status, 0, init.stderr);
  const path = init.stdout.trim();
  const read = () => JSON.parse(readFileSync(path));
  const lane = read();
  const gate = createServer();
  gate.listen(0, '127.0.0.1');
  await once(gate, 'listening');
  t.after(() => { if (gate.listening) gate.close(); });
  const wait = `exec node -e 'require("node:net").connect(${gate.address().port}, "127.0.0.1").on("data", b => process.exit(String(b) === "finish" ? 0 : 1)).setTimeout(30000, () => process.exit(2))'`;
  if (versionProbe) {
    writeFileSync(join(bin, 'npm'), `#!/bin/sh
test "$1" = --version || exit 2
cd "$HOME" || exit 2
echo probe >> probes
test ! -f started || exit 3
touch started
${wait}
`, { mode: 0o755 });
  }
  const requirements = [{ validation: 'focused', kind: 'local', command: versionProbe ? 'touch "$HOME/payload"' : wait,
    prerequisites: { tools: versionProbe ? [{ name: 'npm', path_dirs: [bin] }] : [], artifacts: [] } }];
  if (second) requirements.push({ validation: 'additional', kind: 'local',
    command: 'touch "$HOME/second"', prerequisites: { tools: [], artifacts: [] } });
  if (interrupt) {
    requirements.unshift({ validation: 'prefix', kind: 'local', command: 'echo prefix >> "$HOME/order"',
      prerequisites: { tools: [], artifacts: [] } });
    requirements[1].command = `cd "$HOME" && echo payload >> order && echo partial; test -f released || ${wait}`;
  }
  const contract = createPreflight({ issue: 42, issue_sha256: issueDigest(issue), base_sha: base,
    scope: ['guide.md'], non_scope: ['src/'], predicted_files: ['guide.md'], acceptance: ['Document routes'],
    validation: requirements.map(item => item.validation), validation_requirements: requirements });
  const input = { version: 1, lane_id: 'fixture', issue_number: 42, issue_title: issue.title,
    issue_url: 'https://github.com/fluojs/fluo/issues/42', base_branch: 'main', branch: 'issue-42',
    worktree: '.worktrees/issue-42', starting_head_sha: base, preflight_sha256: contract.sha256,
    mode: 'implement', existing_pr: null, blockers: [], fix_back_attempt: null };
  const result = { version: 1, result: 'completed', mode: input.mode, lane_id: input.lane_id, issue_number: 42,
    branch: input.branch, worktree: input.worktree, pr: null, preflight_sha256: contract.sha256,
    previous_head_sha: base, head_sha: head, commit_sha: head, changed_files: ['guide.md'],
    verification: requirements.map(({ command }) => ({ command, status: 'passed' })), fix_back_result: 'not-applicable',
    addressed_blockers: [], remaining_blockers: [] };
  const id = 'a'.repeat(32);
  const dir = join(root, '.omo/implementation-recovery', id);
  mkdirSync(dir, { recursive: true });
  const artifact = (path, value) => {
    const bytes = Buffer.from(JSON.stringify(value));
    writeFileSync(join(dir, path), bytes);
    return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  artifact('original-contract.json', contract);
  lane.issues[42].facts = { preflight: { value: contract }, 'implementation-recovery': { value: {
    id, binding: input, original: artifact('original.json', { input, contract }), adoption: 'b'.repeat(64),
    stage: 'ordinary-completed', incomplete: artifact('admission.json', { status: 'accepted', result }),
  } } };
  if (interrupt) {
    const state = lane.issues[42].facts['implementation-recovery'].value;
    cpSync(new URL('../../../../.omo/omo.jsonc', import.meta.url), join(root, '.omo/omo.jsonc'));
    const agent = join(root, '.omo/native');
    const native = join(agent, 'projects', `${basename(root)}-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`, 'senpi-task');
    mkdirSync(join(agent, 'sessions'), { recursive: true });
    mkdirSync(join(native, 'tasks'), { recursive: true });
    mkdirSync(join(native, 'children/st_a/sessions/st_a'), { recursive: true });
    Object.assign(env, { OMO_CODING_AGENT_DIR: agent, PI_SESSION_ID: 'lead', PI_SESSION_FILE: join(agent, 'sessions/lead') });
    writeFileSync(env.PI_SESSION_FILE, JSON.stringify({ type: 'session', cwd: root, id: 'lead' }));
    const prompt = `Fluo recovery dispatch: ${id}:${state.original.sha256}:${JSON.stringify({ input, contract })}`;
    const sessionPath = join(native, 'children/st_a/sessions/st_a/session.jsonl');
    const header = { type: 'session', id: 'child', spawnedBy: { taskId: 'st_a', parentSessionId: 'lead', rootSessionId: 'lead' } };
    const identity = { id: 'st_a', child: 'child', parent: 'lead', epoch: 1, sessionPath,
      prompt_sha256: createHash('sha256').update(prompt).digest('hex') };
    const task = { task_id: 'st_a', agent_type: 'fluo-issue-implementer', parent_session_id: 'lead', root_session_id: 'lead',
      child_session_id: 'child', background_mode: 'background', spawn_spec: { prompt, cwd: root }, host_session: { session_path: sessionPath },
      run_start_epoch: 1, notification: { run_epoch: 1 }, status: 'running' };
    state.dispatch = artifact('dispatch.json', { task, identity, header, artifactVersion: 1 });
    Object.assign(task, { status: 'completed', terminal_at: new Date().toISOString(), final_response: JSON.stringify(result) });
    writeFileSync(sessionPath, [header, { message: { role: 'assistant', content: [{ type: 'text', text: task.final_response }] } }]
      .map(item => JSON.stringify(item)).join('\n'));
    writeFileSync(join(native, 'tasks/st_a.json'), JSON.stringify(task));
    state.returned = artifact('return.json', { observed: { task, identity, header }, result });
    state.incomplete = artifact('incomplete.json', { status: 'accepted', kind: 'implement-result', result });
  }
  writeFileSync(path, JSON.stringify(lane));
  const verify = ['recovery', '--lane', path, '--issue', '42', '--action', 'verify'];
  const ready = once(gate, 'connection');
  const child = spawn(process.execPath, [script, ...verify], { cwd: root, env, timeout: 45000, killSignal: 'SIGKILL' });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close').then(([status, signal]) => ({ status, signal, stderr }));
  const [socket] = await Promise.race([ready, closed.then(() => [])]);
  gate.close();
  assert.ok(socket, stderr);
  const settled = once(socket, 'close');
  t.after(async () => {
    if (!socket.destroyed) socket.end('finish');
    await Promise.all([settled, closed]);
  });
  return { root, worktree, read, child, closed, socket, settled, retry: (...args) => invoke(...verify, ...args), path, dir, result,
    changeHead: () => { writeFileSync(join(worktree, 'guide.md'), 'different'); commit(worktree); },
    write: (...args) => invoke(...args, '--lane', path), stage: () => read().issues[42].facts['implementation-recovery'].value.stage };
}

test('recovery verify: interrupted macOS adoption requires closed streams and one approved fresh suite',
  { skip: process.platform !== 'darwin' }, async t => {
    const f = await fixture(t, { interrupt: true });
    const approval = ['--approve-interrupted-verify', 'a'.repeat(32), '--settlement-evidence', 'requested pause; CLI killed, child closed'];
    assert.match(f.retry(...approval).stderr, /verification already active/u);
    assert.equal(f.write('pause', '--reason', 'stop').status, 0);
    f.child.kill('SIGKILL');
    assert.equal((await f.closed).signal, 'SIGKILL');
    assert.equal(f.write('resume-lane', '--reason', 'continue').status, 0);
    const old = ['adopt-0.json', 'adopt-0.stdout', 'adopt-0.stderr', 'adopt-1.stdout', 'adopt-1.stderr'];
    const snapshot = () => old.map(name => readFileSync(join(f.dir, name)));
    const saved = snapshot();
    const live = f.retry(...approval);
    assert.equal(live.status, 1, live.stderr);
    f.socket.end('finish');
    await f.settled;
    writeFileSync(join(f.root, 'released'), '');
    assert.equal(f.retry().status, 1);
    assert.equal(f.retry(...approval.slice(0, 2)).status, 1);
    assert.equal(f.retry(approval[0], 'b'.repeat(32), ...approval.slice(2)).status, 1);
    const receipt = JSON.parse(saved[0]);
    writeFileSync(join(f.dir, 'adopt-0.json'), JSON.stringify({ ...receipt, status: 'failed', exit_code: 1 }));
    assert.match(f.retry(...approval).stderr, /cannot repeat a failed/u);
    writeFileSync(join(f.dir, 'adopt-0.json'), saved[0]);

    const restarted = f.retry(...approval);

    assert.equal(restarted.status, 0, restarted.stderr);
    assert.match(live.stderr, /open verification streams/u);
    assert.equal(f.stage(), 'adoption-verified');
    assert.deepEqual(snapshot(), saved);
    assert.equal(readFileSync(join(f.root, 'order'), 'utf8'), 'prefix\npayload\nprefix\npayload\n');
    assert.deepEqual(JSON.parse(restarted.stdout).checks.map(ref => ref.path), ['adopt-fresh-0.json', 'adopt-fresh-1.json']);
    assert.equal(f.retry(...approval).status, 1);
    const published = f.read();
    const unpublished = structuredClone(published);
    const pending = unpublished.issues[42].facts['implementation-recovery'].value;
    delete pending.interruption;
    delete pending.adoptionChecks;
    pending.stage = 'ordinary-completed';
    writeFileSync(f.path, JSON.stringify(unpublished));
    assert.equal(f.retry(...approval).status, 1);
    assert.equal(readFileSync(join(f.root, 'order'), 'utf8'), 'prefix\npayload\nprefix\npayload\n');
    writeFileSync(f.path, JSON.stringify(published));
    const record = () => f.write('record', '--issue', '42', '--phase', 'implement', '--result-json',
      JSON.stringify({ ok: true, agent: 'fluo-issue-implementer', implementation_result: f.result }));
    writeFileSync(join(f.dir, 'adopt-1.stdout'), 'changed');
    assert.equal(record().status, 1);
    writeFileSync(join(f.dir, 'adopt-1.stdout'), saved[3]);
    const recorded = record();
    assert.equal(recorded.status, 0, recorded.stderr);
  });

test('recovery verify: paused after a recorded failure cannot authorize replacement',
  { skip: process.platform !== 'darwin' }, async t => {
    const f = await fixture(t, { interrupt: true });
    assert.equal(f.write('pause', '--reason', 'stop').status, 0);
    f.socket.end('fail');
    assert.equal((await f.closed).status, 1);
    assert.equal(JSON.parse(readFileSync(join(f.dir, 'adopt-1.json'))).status, 'failed');
    assert.equal(f.write('resume-lane', '--reason', 'continue').status, 0);

    const retry = f.retry('--approve-interrupted-verify', 'a'.repeat(32), '--settlement-evidence', 'command closed');

    assert.equal(retry.status, 1, retry.stderr);
    assert.equal(existsSync(join(f.dir, 'interrupted-verify.json')), false);
    assert.equal(f.stage(), 'ordinary-completed');
  });

test('recovery verify: sibling write completes before release and survives verification', async t => {
  const f = await fixture(t);

  const sibling = f.write('approve-merge', '--issue', '43');

  assert.equal(sibling.status, 0, sibling.error?.message ?? sibling.stderr);
  const saved = f.read().issues[43];
  assert.equal(saved.approvals.merge, true);
  const duplicate = f.retry();
  assert.equal(duplicate.status, 1, duplicate.stderr);
  assert.match(JSON.parse(duplicate.stderr).error, /verification already active/u);
  f.socket.end('finish');
  const completed = await f.closed;
  assert.equal(completed.status, 0, completed.stderr);
  assert.equal(f.stage(), 'adoption-verified');
  assert.deepEqual(f.read().issues[43], saved);
});

test('recovery verify: live fixture child in the assigned checkout blocks publication', async t => {
  const f = await fixture(t);
  const worker = spawn(process.execPath, ['-e', 'process.stdout.write("ready"); process.stdin.resume()'],
    { cwd: f.worktree, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(worker, 'close');
  try {
    await once(worker.stdout, 'data', { signal: AbortSignal.timeout(8000) });

    f.socket.end('finish');

    const completed = await f.closed;
    assert.equal(completed.status, 1, completed.stderr);
    const block = JSON.parse(completed.stderr);
    assert.equal(block.kind, 'input-preparation');
    assert.match(block.error, /candidate no longer admissible/u);
    assert.equal(f.stage(), 'ordinary-completed');
  } finally {
    worker.stdin.end();
    await closed;
  }
});

test('recovery verify: pause during execution prevents a stale success', async t => {
  const f = await fixture(t);

  const pause = f.write('pause', '--reason', 'stop');

  assert.equal(pause.status, 0, pause.error?.message ?? pause.stderr);
  f.socket.end('finish');
  const completed = await f.closed;
  assert.equal(completed.status, 1);
  assert.equal(JSON.parse(completed.stderr).kind, 'input-preparation');
  assert.equal(f.read().pause.reason, 'stop');
  assert.equal(f.stage(), 'ordinary-completed');
  assert.match(JSON.parse(f.retry().stderr).error, /paused/u);
});

test('recovery verify: pause then resume cannot publish the preceding generation', async t => {
  const f = await fixture(t);
  assert.equal(f.write('pause', '--reason', 'stop').status, 0);
  assert.equal(f.write('resume-lane', '--reason', 'continue').status, 0);
  assert.equal(f.read().pause, undefined);

  f.socket.end('finish');

  const completed = await f.closed;
  assert.equal(completed.status, 1, completed.stderr);
  assert.equal(JSON.parse(completed.stderr).kind, 'input-preparation');
  assert.equal(f.stage(), 'ordinary-completed');
});

test('recovery verify: pause during first check prevents launching the next command', async t => {
  const f = await fixture(t, { second: true });
  assert.equal(f.write('pause', '--reason', 'stop').status, 0);

  f.socket.end('finish');

  const completed = await f.closed;
  assert.equal(completed.status, 1, completed.stderr);
  assert.equal(existsSync(join(f.root, 'second')), false);
  assert.equal(f.stage(), 'ordinary-completed');
});

test('recovery verify: pause during npm --version prevents launching the payload', async t => {
  const f = await fixture(t, { versionProbe: true });
  assert.equal(readFileSync(join(f.root, 'probes'), 'utf8'), 'probe\n');
  const pause = f.write('pause', '--reason', 'stop during probe');
  assert.equal(pause.status, 0, pause.stderr);

  f.socket.end('finish');

  const completed = await f.closed;
  assert.equal(completed.status, 1, completed.stderr);
  assert.equal(JSON.parse(completed.stderr).kind, 'input-preparation');
  assert.equal(existsSync(join(f.root, 'payload')), false);
  assert.equal(f.stage(), 'ordinary-completed');
});

test('recovery verify: interruption during version probe outside checkout blocks a second launch', async t => {
  const f = await fixture(t, { versionProbe: true });
  f.child.kill('SIGKILL');
  assert.equal((await f.closed).signal, 'SIGKILL');

  const retry = f.retry();

  assert.equal(readFileSync(join(f.root, 'probes'), 'utf8'), 'probe\n');
  assert.equal(retry.status, 1, retry.stderr);
  assert.match(JSON.parse(retry.stderr).error, /prior verification evidence/u);
  assert.equal(f.stage(), 'ordinary-completed');
});

for (const change of ['preflight', 'recovery', 'owner', 'HEAD']) {
  test(`recovery verify: changed ${change} rejects publication without overwriting the new state`, async t => {
    const f = await fixture(t);
    const lane = f.read();
    if (change === 'HEAD') f.changeHead();
    if (change === 'owner') lane.ownership = { 42: { authority: 'other', repository: 'fluojs/fluo' } };
    if (change === 'preflight') lane.issues[42].facts.preflight.value.acceptance.push('new obligation');
    if (change === 'recovery') lane.issues[42].facts['implementation-recovery'].value.id = 'c'.repeat(32);
    writeFileSync(f.path, JSON.stringify(lane));

    f.socket.end('finish');

    const completed = await f.closed;
    assert.equal(completed.status, 1, completed.stderr);
    assert.equal(JSON.parse(completed.stderr).kind, 'input-preparation');
    assert.deepEqual(f.read(), lane);
  });
}

test('recovery verify: failed command retains the original incomplete receipt and cannot repeat', async t => {
  const f = await fixture(t);

  f.socket.end('fail');

  const completed = await f.closed;
  assert.equal(completed.status, 2, completed.stderr);
  assert.equal(JSON.parse(completed.stderr).status, 'incomplete');
  assert.equal(f.stage(), 'adoption-failed');
  assert.equal(f.retry().status, 1);
  assert.equal(f.stage(), 'adoption-failed');
});

test('recovery verify: killed CLI with open streams cannot be replaced even after child exits', async t => {
  const f = await fixture(t);

  f.child.kill('SIGKILL');

  assert.equal((await f.closed).signal, 'SIGKILL');
  for (const settled of [false, true]) {
    if (settled) {
      f.socket.end('finish');
      await f.settled;
    }
    const retry = f.retry();
    assert.equal(retry.status, 1, retry.stderr);
    assert.match(JSON.parse(retry.stderr).error, /prior verification evidence/u);
    assert.equal(f.stage(), 'ordinary-completed');
  }
});
