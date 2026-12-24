import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { reviewerTargets } from './dispatch-targets.mjs';
import { bindReview, issuedReview } from './review-binding.mjs';
import { pendingReviewAxes, reviewTransferLimits, verifyReviewerDelivery } from './workflow-preparation.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const scripts = dirname(fileURLToPath(import.meta.url));
const json = JSON.stringify;
const save = (path, bytes) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { mode: 0o600 });
};
const success = result => {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};
const denied = (result, reason) => {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  const error = JSON.parse(result.stderr);
  assert.equal(error.kind, 'input-preparation');
  assert.equal(error.fix_back_eligible, false);
  assert.match(error.reason, reason);
};

function fixture(t, short = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-process-')));
  t.after(() => rmSync(root, { recursive: true }));
  const state = join(root, '.omo');
  const agent = join(root, 'fixture-host');
  const parent = 'fixture-parent';
  const native_root = join(agent, 'projects', `${basename(root)}-${hash(root).slice(0, 12)}`, 'senpi-task');
  mkdirSync(native_root, { recursive: true });
  const env = { PATH: process.env.PATH, OMO_CODING_AGENT_DIR: agent, PI_SESSION_ID: parent };
  const run = (...args) => spawnSync(process.execPath, [join(scripts, 'review-binding-cli.mjs'), ...args],
    { cwd: root, env, encoding: 'utf8' });
  execFileSync('git', ['init', '-q'], { cwd: root, env });
  const head = execFileSync('git', ['write-tree'], { cwd: root, env, encoding: 'utf8' }).trim();
  const axes = ['contract', 'code'];
  const policy = { sha256: 'a'.repeat(64), active_axes: axes };
  const contract = { sha256: 'b'.repeat(64) };
  const common = { issue: 42, head_sha: head, tree_sha: head, checkout: join(root, 'candidate'),
    policy, contract, contract_sha256: contract.sha256, preflight_sha256: policy.sha256,
    ...(short ? { readable_index: { command: `pnpm exec biome lint ${'a'.repeat(4_500)}.ts` } } : {}) };
  const reviewers = axes.map(reviewer => ({ reviewer, dispatch: reviewerTargets[reviewer], input: common }));
  const registration = mode => save(join(state, 'omo.jsonc'), json({ agents: Object.fromEntries(
    reviewers.map(({ dispatch }) => [dispatch.subagent_type, { execution_mode: mode }])) }));
  registration('process');
  const text = json({ kind: 'review-input', status: 'prepared', common, reviewers });
  const prepared = { bytes: Buffer.byteLength(text), sha256: hash(text) };
  const binding = { issue: 42, head_sha: head, tree_sha: head, contract_sha256: contract.sha256,
    policy_sha256: policy.sha256, axes };
  const artifact_root = join(state, 'inputs');
  const store = (path, bytes) => {
    save(join(artifact_root, path), bytes);
    return { path, bytes: Buffer.byteLength(bytes), sha256: hash(bytes) };
  };
  const reference = store('unit.json', json({ version: 1, index: 0, offset: 0, text }));
  const manifest = { version: 1, binding, prepared, limits: reviewTransferLimits, total_bytes: 0,
    units: [{ index: 0, offset: 0, content_bytes: prepared.bytes, lines: 1, reference }] };
  while (manifest.total_bytes !== Buffer.byteLength(json(manifest)) + reference.bytes) {
    manifest.total_bytes = Buffer.byteLength(json(manifest)) + reference.bytes;
  }
  const transfer = { version: 1, binding, prepared, manifest: store('manifest.json', json(manifest)) };
  const bytes = json({ status: 'prepared', kind: 'review-transfer', artifact_root, transfer,
    reviewers: reviewers.map(({ reviewer, dispatch }) => ({ reviewer, dispatch, transfer })) });
  const grant = hash(bytes);
  const stored = join(state, 'review-delivery/42', `${head}-${policy.sha256}.json`);
  save(stored, bytes);
  save(join(state, 'review-read-grants', grant), bytes);
  const pages = JSON.parse(execFileSync(process.execPath, [join(scripts, 'review-read-files.mjs'), grant, ...(short ? ['--short-paths'] : [])],
    { cwd: root, env }));
  const issue = axis => success(run('issue', grant, axis));
  const dispatch = (reviewer, id, handoff = issue(reviewer), legacyName = false) => {
    const child = `child-${id}`;
    const session = join(native_root, 'children', id, 'sessions', id, `fixture_${legacyName ? child : 'other-uuid'}.jsonl`);
    const path = join(native_root, 'tasks', `${id}.json`);
    const task = { task_id: id, child_session_id: child, parent_session_id: parent, root_session_id: parent,
      agent_type: reviewerTargets[reviewer].subagent_type, status: 'running', execution_mode: 'process',
      background_mode: 'background', run_start_epoch: 0, notification: { run_epoch: 0 },
      spawn_spec: { cwd: root, prompt: `${handoff.marker}\n${handoff.challenge}` }, host_session: { session_path: session } };
    const header = { type: 'session', id: child, spawnedBy: { taskId: id, parentSessionId: parent, rootSessionId: parent } };
    save(session, json(header));
    const bind = () => {
      save(path, json(task));
      return run('bind', handoff.token, id, '0');
    };
    const review = { reviewer, agent: task.agent_type, reviewed_head_sha: head, preflight_sha256: policy.sha256,
      verdict_signal: 'PASS', blockers: [], evidence: [{ acceptance: 'fixture', locations: ['file:1'] }], observations: [] };
    function finish(mutate = () => {}) {
      task.status = 'completed';
      task.final_response = json(review);
      const events = [header];
      const plan = handoff.prompt
        ? JSON.parse(handoff.prompt.split('\n').find(line => line.startsWith('Pages: ')).slice('Pages: '.length))
        : { directory: pages.directory, first_index: 0, last_index: pages.count - 1, tool: 'read', offset: 1, limit: 2000 };
      const { directory, first_index, last_index, tool, offset, limit } = plan;
      const pagePaths = Array.from({ length: last_index - first_index + 1 }, (_, i) => join(directory, `${first_index + i}.txt`));
      for (const path of [handoff.challenge, ...pagePaths]) {
        const call = `read-${events.length}`;
        const read = path === handoff.challenge ? { tool: 'read', offset: 1, limit: 2000 } : { tool, offset, limit };
        events.push({ message: { role: 'assistant', content: [{ type: 'toolCall', id: call, name: read.tool,
          arguments: { path, offset: read.offset, limit: read.limit } }] } }, { message: { role: 'toolResult', toolCallId: call,
          toolName: read.tool, isError: false, content: [{ type: 'text', text: readFileSync(path, 'utf8') }] } });
      }
      events.push({ message: { role: 'assistant', content: [{ type: 'text', text: task.final_response }] } });
      mutate(events);
      save(session, events.map(row => json(row)).join('\n'));
      save(path, json(task));
    }
    return { task, bind, finish, handoff, review, header, path, session };
  };
  const observation = { headSha: head, preflight: contract, preflightPolicy: policy };
  const authority = join(state, 'authority.json');
  return { dispatch, grant, run, registration, stored, root, env, pages,
    assign: reviewers => save(authority, json({ grant, native_root, reviewers })),
    pending: () => pendingReviewAxes(root, 42, observation, authority),
    verify: reviews => verifyReviewerDelivery(root, 42, observation, { reviews }, authority) };
}

test('review preparation: generated dispatch survives restart and rejects changed pages before assignment', t => {
  const f = fixture(t, true);
  const handoff = success(f.run('prepare', f.grant, 'code'));
  const child = f.dispatch('code', 'st_abc1', handoff);
  child.task.spawn_spec.prompt = `Review the exact checkout.\n${handoff.prompt}`;

  const bound = success(child.bind());

  assert.deepEqual(success(child.bind()), bound);
  f.assign([bound.assignment]);
  child.finish();
  assert.deepEqual(f.pending().retained, ['code']);
  child.finish(events => events.splice(-3, 2));
  assert.deepEqual(f.pending().retained, []);
  child.finish(events => events.splice(3, 4, ...events.slice(5, 7), ...events.slice(3, 5)));
  assert.deepEqual(f.pending().retained, []);
  assert.deepEqual(handoff.pages, f.pages);
  assert.ok(handoff.prompt.split('\n').includes(handoff.marker));
  assert.ok(handoff.prompt.split('\n').includes(handoff.challenge));
  assert.ok(handoff.prompt.includes(f.pages.directory));
  const broken = f.dispatch('code', 'st_abc2', success(f.run('prepare', f.grant, 'code')));
  denied(broken.bind(), /misbound/);
  const page = join(f.pages.directory, '0.txt');
  renameSync(page, `${page}.old`);
  writeFileSync(page, 'truncated', { mode: 0o400 });
  denied(f.run('prepare', f.grant, 'contract'), /changed review file/);
});

test('review preparation: split JSON has authenticated boundaries and reads wait for the challenge response', t => {
  const f = fixture(t, true);
  const handoff = success(f.run('prepare', f.grant, 'code'));
  const worker = f.dispatch('code', 'st_abc3', handoff);
  worker.task.spawn_spec.prompt = handoff.prompt;
  f.assign([success(worker.bind()).assignment]);
  const reason = () => f.pending().pending.find(row => row.reviewer === 'code')?.reason;

  worker.finish();
  assert.deepEqual(f.pending().retained, ['code']);
  const { directory, ends } = handoff.pages;
  const parts = [];
  for (let i = ends[0] + 1; i <= ends[1]; i++) {
    const page = readFileSync(join(directory, `${i}.txt`), 'utf8');
    assert.ok(Buffer.byteLength(page) <= 4096);
    const lines = page.split('\n');
    assert.equal(lines.shift(), `[unit 0 part ${i - ends[0]}/${ends[1] - ends[0]}]`);
    assert.equal(lines.pop(), i === ends[1] ? '[end group]' : '[continue]');
    parts.push(lines.join(''));
  }
  assert.equal(JSON.parse(JSON.parse(parts.join('')).text).common.issue, 42);

  worker.finish(events => events[1].message.content.push(events.splice(3, 1)[0].message.content[0]));
  assert.match(reason(), /challenge response pending/u);
  worker.finish(events => { events[6].message.content[0].text =
    events[6].message.content[0].text.replace('[continue]', '[end group]'); });
  assert.match(reason(), /native review page/u);
  worker.finish(events => {
    for (const { message } of events.slice(3)) {
      if (message.role === 'toolResult') message.content[0].text = message.content[0].text.split('\n').slice(1, -1).join('\n');
    }
  });
  assert.deepEqual(f.pending().retained, []);
});

test('review binding: short display paths pin the full grant and never mix directories', t => {
  const f = fixture(t, true);
  const dir = f.pages.directory;
  assert.equal(dir, join(f.root, '.omo/review-read-pages', `g-${f.grant.slice(0, 10)}`));
  const worker = f.dispatch('code', 'st_a');
  f.assign([success(worker.bind()).assignment]);
  worker.finish();
  assert.deepEqual(f.pending().retained, ['code']);
  worker.finish(events => { events[3].message.content[0].arguments.path =
    join(dirname(dir), f.grant, '0.txt'); });
  assert.deepEqual(f.pending().retained, []);
  worker.finish(events => { events[4].message.content[0].text += '!'; });
  assert.deepEqual(f.pending().retained, []);
  worker.finish();
  const marker = join(dir, 'grant.json');
  renameSync(marker, `${marker}.original`);
  assert.deepEqual(f.pending().retained, []);
  const other = f.grant.slice(0, -1) + (f.grant.endsWith('0') ? '1' : '0');
  writeFileSync(marker, json(other), { mode: 0o400 });
  assert.deepEqual(f.pending().retained, []);
  const rerun = spawnSync(process.execPath, [join(scripts, 'review-read-files.mjs'), f.grant, '--short-paths'],
    { cwd: f.root, env: f.env, encoding: 'utf8' });
  denied(rerun, /changed assignment/);
  assert.equal(readFileSync(marker, 'utf8'), json(other));
});

test('review binding: unsupported registration or stale preparation -> blocked before dispatch', t => {
  const f = fixture(t);
  f.registration('in-process');
  denied(f.run('issue', f.grant, 'code'), /registered process/);
  f.registration('process');
  save(f.stored, '{}');
  denied(f.run('issue', f.grant, 'code'), /stale/);
});

for (const [scenario, mutation, reason] of [
  ['running resumed epoch', task => { task.run_start_epoch = task.notification.run_epoch = 1; }, /initial epoch/],
  ['completed without reads', task => { task.status = 'completed'; }, /missing challenge/],
  ['missing export', task => { delete task.host_session; }, /host_session/],
  ['in-process', task => { task.execution_mode = 'in-process'; }, /process reviewer/],
  ['wrong parent', task => { task.parent_session_id = 'other'; }, /misbound/],
  ['wrong reviewer', task => { task.agent_type = 'fluo-contract-reviewer'; }, /misbound/],
  ['missing marker', task => { task.spawn_spec.prompt = 'old'; }, /misbound/],
]) {
  test(`review binding: ${scenario} -> no publication or task substitution`, t => {
    const f = fixture(t);
    const worker = f.dispatch('code', 'st_a');
    mutation(worker.task);

    denied(worker.bind(), reason);
    assert.equal(readdirSync(join(f.root, '.omo/review-bindings')).includes('st_a.json'), false);
    denied(f.dispatch('code', 'st_b', worker.handoff).bind(), /duplicate/);
  });
}

test('review delivery: truncated sibling -> retain only complete axis and require a fresh process', t => {
  const f = fixture(t);
  const first = f.dispatch('contract', 'st_a');
  const second = f.dispatch('code', 'st_b');
  const retained = success(first.bind()).assignment;
  const incomplete = success(second.bind()).assignment;
  denied(f.dispatch('code', 'st_c', second.handoff).bind(), /duplicate/);
  first.finish();
  second.finish(events => events.splice(-3, 2));
  f.assign([retained, incomplete]);

  assert.deepEqual(f.pending().retained, ['contract']);
  assert.throws(() => f.verify([first.review, second.review]), /incomplete native/);
  const fresh = f.dispatch('code', 'st_d');
  const replacement = success(fresh.bind()).assignment;
  fresh.finish();
  f.assign([retained, replacement]);
  assert.deepEqual(f.pending().pending, []);
  assert.doesNotThrow(() => f.verify([first.review, fresh.review]));
  fresh.task.notification.run_epoch++;
  fresh.finish();
  assert.throws(() => f.verify([first.review, fresh.review]), /misbound/);
});

test('process binding: independent filename UUID -> matching lineage required at bind and admission', t => {
  const f = fixture(t);
  const wrong = f.dispatch('code', 'st_a');
  save(wrong.session, json({ ...wrong.header, id: 'other-uuid' }));
  denied(wrong.bind(), /wrong process lineage/);
  const worker = f.dispatch('code', 'st_b');
  assert.deepEqual(JSON.parse(readFileSync(worker.handoff.challenge)), { token: worker.handoff.token,
    parent_session_id: f.env.PI_SESSION_ID, reviewer: 'code', grant: f.grant });
  const { assignment } = success(worker.bind());
  f.assign([assignment]);
  worker.finish();
  assert.deepEqual(f.pending().retained, ['code']);

  worker.header.id = 'other-uuid';
  worker.finish();
  assert.match(f.pending().pending.find(row => row.reviewer === 'code').reason, /identity mismatch/);
});

for (const [name, index] of [['challenge', 2], ['page', 4]]) {
  test(`review binding: project memory after ${name} is context, never evidence`, t => {
    const f = fixture(t);
    const worker = f.dispatch('code', 'st_a');
    f.assign([success(worker.bind()).assignment]);
    const notice = `\n[Project memory: ${f.root}/.omo]\nThis project keeps its own memory from earlier sessions. Consult it actively: read any note below that bears on the work.`;
    const check = (text, change = () => {}) => {
      worker.finish(events => {
        const content = events[index].message.content;
        content.push({ type: 'text', text });
        change(content);
      });
      return f.pending().retained;
    };
    assert.deepEqual(check(notice), ['code']);
    assert.deepEqual(check(notice.replace(f.root, '/other')), []);
    assert.deepEqual(check(notice.replace('This project', 'Unrelated project')), []);
    assert.deepEqual(check(notice, blocks => { blocks[0].text += 'altered'; }), []);
    assert.deepEqual(check(notice, blocks => blocks.reverse()), []);
    assert.deepEqual(check(notice, blocks => blocks.push({ type: 'text', text: 'unrelated' })), []);
  });
}

test('review binding: terminal commentary and final verdict -> retain only the authenticated answer', t => {
  const f = fixture(t);
  const worker = f.dispatch('code', 'st_a', undefined, true);
  f.assign([success(worker.bind()).assignment]);
  const block = (phase, text) => ({ type: 'text', text, textSignature: json({ v: 1, id: `msg_${phase}`, phase }) });
  const finish = (blocks, response = blocks.map(item => item.text).join('')) => worker.finish(events => {
    events.at(-1).message.content = blocks;
    worker.task.final_response = response;
  });
  const verdict = block('final_answer', json(worker.review));
  const progress = block('commentary', 'Review complete.');
  finish([progress, verdict]);
  assert.deepEqual(f.pending().retained, ['code']);

  finish([block('commentary', verdict.text)]);
  assert.deepEqual(f.pending().retained, []);
  finish([progress, verdict], verdict.text);
  assert.deepEqual(f.pending().retained, []);
  finish([verdict, verdict]);
  assert.deepEqual(f.pending().retained, []);
});

test('review binding: split unphased answer with trailing empty text -> authenticate the entire verdict', t => {
  const f = fixture(t);
  const worker = f.dispatch('code', 'st_a');
  f.assign([success(worker.bind()).assignment]);
  worker.finish(events => {
    const text = worker.task.final_response;
    events.at(-1).message.content = [
      { type: 'text', text: text.slice(0, 9) }, { type: 'thinking', thinking: 'fixture' },
      { type: 'text', text: text.slice(9) }, { type: 'text', text: '' },
    ];
  });

  assert.deepEqual(f.pending().retained, ['code']);
});

for (const [scenario, mutate] of [
  ['suffix alone', events => events.at(-1).message.content.unshift({ type: 'text', text: 'withdrawn' })],
  ['later user message', events => events.push({ message: { role: 'user', content: [] } })],
  ['terminal tool call', events => events.at(-1).message.content.push({ type: 'toolCall', name: 'read',
    id: 'late', arguments: { path: '/fixture' } })],
]) {
  test(`review binding: unphased ${scenario} -> no retained verdict`, t => {
    const f = fixture(t);
    const worker = f.dispatch('code', 'st_a');
    f.assign([success(worker.bind()).assignment]);
    worker.finish(mutate);

    assert.deepEqual(f.pending().retained, []);
  });
}

test('review binding: removed challenge or stripped marker authority -> no retained verdict', t => {
  const f = fixture(t);
  const worker = f.dispatch('code', 'st_a', undefined, true);
  const { assignment } = success(worker.bind());
  f.assign([assignment]);
  worker.finish(events => events.splice(1, 2));

  assert.match(f.pending().pending.find(row => row.reviewer === 'code').reason, /missing challenge/);
  worker.task.spawn_spec.prompt = 'removed';
  worker.finish();
  assert.match(f.pending().pending.find(row => row.reviewer === 'code').reason, /misbound/);
  delete assignment.handoff;
  f.assign([assignment]);
  assert.match(f.pending().pending.find(row => row.reviewer === 'code').reason, /invalid token/);
});

test('review binding: redirected process session -> reject before publication and on revalidation', t => {
  const f = fixture(t);
  const redirect = path => {
    renameSync(path, `${path}.original`);
    symlinkSync(`${path}.original`, path);
  };
  const wrong = f.dispatch('code', 'st_a');
  redirect(wrong.session);
  denied(wrong.bind(), /invalid process session/);
  const worker = f.dispatch('code', 'st_b');
  f.assign([success(worker.bind()).assignment]);
  worker.finish();

  redirect(worker.session);
  assert.match(f.pending().pending.find(row => row.reviewer === 'code').reason, /invalid process session/);
});

for (const stage of ['claim', 'binding']) {
  test(`review binding: interrupted ${stage} write -> no partial publication and same ID can replay`, async t => {
    const f = fixture(t);
    const { task, path, handoff, bind } = f.dispatch('code', 'st_a');
    save(path, json(task));
    const issued = issuedReview(f.root, handoff.token);
    const name = stage === 'claim' ? `claimed-${handoff.token}.json` : 'st_a.json';
    const published = join(f.root, '.omo/review-bindings', name);
    const original = fs.writeFileSync;
    const env = { OMO_CODING_AGENT_DIR: process.env.OMO_CODING_AGENT_DIR, PI_SESSION_ID: process.env.PI_SESSION_ID };
    process.env.OMO_CODING_AGENT_DIR = f.env.OMO_CODING_AGENT_DIR;
    process.env.PI_SESSION_ID = f.env.PI_SESSION_ID;
    fs.writeFileSync = (file, bytes, options) => {
      if (stage === 'claim' ? bytes === json(task.task_id) : bytes.includes('"assignment":')) {
        original(file, bytes.slice(0, 3), options);
        throw new Error('fixture interrupted write');
      }
      return original(file, bytes, options);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(bindReview(issued, handoff.token, task.task_id), /fixture interrupted write/);
    } finally {
      fs.writeFileSync = original;
      syncBuiltinESMExports();
      for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }

    assert.equal(fs.existsSync(published), false);
    const assignment = success(bind());
    const inode = fs.statSync(published).ino;
    assert.deepEqual(success(bind()), assignment);
    assert.equal(fs.statSync(published).ino, inode);
    denied(f.dispatch('code', 'st_b', handoff).bind(), /duplicate/);
  });
}

test('review binding: interrupted queued bind -> same ID can resume and recover the same receipt', t => {
  const f = fixture(t);
  const worker = f.dispatch('code', 'st_a');
  const { host_session, child_session_id } = worker.task;
  delete worker.task.host_session;
  delete worker.task.child_session_id;
  worker.task.status = 'queued';

  denied(worker.bind(), /retry same task/);
  denied(f.dispatch('code', 'st_b', worker.handoff).bind(), /duplicate/);
  Object.assign(worker.task, { host_session, child_session_id, status: 'running' });
  const result = success(worker.bind());
  assert.deepEqual(success(worker.bind()), result);
  worker.finish();
  assert.deepEqual(success(worker.bind()), result);
});

test('review binding: interruption after exclusive publication -> recover only the matching staging link', t => {
  const f = fixture(t);
  const worker = f.dispatch('code', 'st_a');
  const result = success(worker.bind());
  const receipt = join(f.root, '.omo/review-bindings/st_a.json');
  const stage = `${receipt}.pending-${'a'.repeat(32)}`;
  const unrelated = `${receipt}.pending-${'b'.repeat(32)}`;
  fs.linkSync(receipt, stage);
  save(unrelated, 'another writer');

  assert.deepEqual(success(worker.bind()), result);
  assert.equal(fs.existsSync(stage), false);
  assert.equal(readFileSync(unrelated, 'utf8'), 'another writer');
  assert.equal(fs.statSync(receipt).nlink, 1);
});

test('review binding: both tasks finish before bind -> original challenge proofs admit the exact wave', t => {
  const f = fixture(t);
  const first = f.dispatch('contract', 'st_a');
  const second = f.dispatch('code', 'st_b');
  first.finish();
  second.finish();

  f.assign([success(first.bind()).assignment, success(second.bind()).assignment]);

  assert.deepEqual(f.pending().pending, []);
  assert.doesNotThrow(() => f.verify([first.review, second.review]));
});

for (const [scenario, mutate, reason] of [
  ['resumed', (_, task) => { task.run_start_epoch = task.notification.run_epoch = 1; }, /initial epoch/],
  ['missing original challenge path', (_, task) => { task.spawn_spec.prompt = task.spawn_spec.prompt.split('\n')[0]; }, /misbound/],
  ['page before challenge', events => events.splice(3, 0, ...events.splice(1, 2)), /missing challenge/],
  ['duplicated challenge', events => events.splice(3, 0, ...events.slice(1, 3)), /duplicate/],
  ['clipped challenge', events => { events[2].message.content[0].text = '{}'; }, /invalid challenge response/],
  ['wrong header', events => { events[0].spawnedBy.parentSessionId = 'other'; }, /wrong process lineage/],
]) {
  test(`review binding: completed before bind, ${scenario} -> no receipt`, t => {
    const f = fixture(t);
    const worker = f.dispatch('code', 'st_a');
    worker.finish(events => mutate(events, worker.task));

    denied(worker.bind(), reason);
    assert.equal(readdirSync(join(f.root, '.omo/review-bindings')).includes('st_a.json'), false);
  });
}

for (const change of ['none', 'child', 'preparation', 'grant']) {
  test(`review binding: delayed process export, change=${change} -> only unchanged input binds`, async t => {
    const f = fixture(t);
    for (const key of ['OMO_CODING_AGENT_DIR', 'PI_SESSION_ID']) {
      const previous = process.env[key];
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
      process.env[key] = f.env[key];
    }
    const { path, task, handoff } = f.dispatch('code', 'st_a');
    const issued = issuedReview(f.root, handoff.token);
    const { host_session, ...launching } = task;
    save(path, json({ ...launching, status: 'pending' }));

    const binding = bindReview(issued, handoff.token, task.task_id);
    assert.equal(JSON.parse(readFileSync(join(f.root, `.omo/review-bindings/claimed-${handoff.token}.json`))), task.task_id);
    if (change === 'child') task.child_session_id = 'other';
    if (change === 'preparation') save(f.stored, '{}');
    if (change === 'grant') save(join(f.root, '.omo/review-read-grants', f.grant), '{}');
    save(path, json(task));
    if (change !== 'none') {
      await assert.rejects(binding, /changed (assignment|preparation|grant)/);
      assert.equal(readdirSync(join(f.root, '.omo/review-bindings')).includes('st_a.json'), false);
    } else assert.equal((await binding).assignment.session, host_session.session_path);
  });
}
