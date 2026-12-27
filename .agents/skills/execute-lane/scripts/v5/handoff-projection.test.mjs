import assert from 'node:assert/strict';
import { renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixture } from './attempt-fixture.mjs';
import { review } from './attempt-review.fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { dispatchAttempt, proposal } from './dispatch.mjs';
import { publish } from './publish.mjs';
import { retrospective } from './retrospective.mjs';

function recover(lane, ref) {
  lane.live.recovery = { failure: ref.sha256, kind: 'external-recovery', evidence: digest(ref) };
}

function cancelledSnapshot(lane) {
  const state = lane.read();
  const terminal = { ...state, facts: { ...state.facts, cancelled: true },
    obs: { ...lane.observe().obs, resources: false }, executionOwner: lane.lead().owner };
  return retrospective(lane.root, state.text, lane.live.repository, [terminal]);
}

for (const downstream of ['publish-approval', 'ci']) {
  test(`recovery: missing index cannot put ${downstream} ahead of the requested local retry`, async t => {
    const lane = fixture(t, 2);
    await lane.verified();
    review(lane, true);
    const failed = await complete(lane, 'verify-local', 'fail');
    recover(lane, failed);
    lane.mode('normal');
    const retry = await lane.run('verify-local');
    const environment = lane.live.localEnvironmentDigest;
    lane.live.localEnvironmentDigest = digest('changed');
    assert.equal((await reconcileAttempt(retry, lane.lead())).status, 'passed');
    lane.rotate();
    lane.live.localEnvironmentDigest = environment;
    if (downstream === 'ci') {
      const { head } = lane.read().candidate;
      lane.update({ links: [{ issue: 7, number: 13, head }] });
      lane.live.pr = { number: 13, head, baseRef: 'main', state: 'OPEN', verify: { head, status: 'pending' } };
    } else { lane.live.approvals.splice(1, 1); }
    const next = () => proposal(lane.read(), lane.lead().owner, lane.observe().obs);
    assert.equal(next().action, 'verify-local');
    lane.update({ failedChecks: undefined });
    const selected = next();
    lane.mode('hold');

    const result = await dispatchAttempt(lane.request('verify-local'), lane.lead());

    assert.deepEqual([selected.action, selected.reason, result.status, result.reason],
      ['verify-local', null, 'running', undefined]);
    assert.equal((await lane.finish()).code, 0);
    assert.equal((await reconcileAttempt(result.id, lane.lead())).status, 'passed');
    assert.equal(lane.read().facts.usedRetries, 2);
    assert.equal(next().reason, downstream);
    assert.deepEqual(await publication(lane), ['blocked', []]);
  });
}

async function complete(lane, stage, mode) {
  lane.mode(mode);
  const result = await reconcileAttempt(await lane.run(stage), lane.lead());
  lane.rotate();
  return result.ref;
}

test('recovery: intact, partial and absent indexes select the same first retry before review or publication', async t => {
  const lane = fixture(t, 4);
  await lane.verified();
  review(lane, true);
  const { verification, review: accepted } = lane.read().facts;
  const local = await complete(lane, 'verify-local', 'fail');
  recover(lane, local);
  lane.update({ verification: undefined, localRequested: false });
  const general = await complete(lane, 'verify', 'fail');
  recover(lane, general);
  const both = lane.read().facts.failedChecks;
  lane.live.approvals.splice(1, 1);
  const next = () => proposal(lane.read(), lane.lead().owner, lane.observe().obs);
  for (const failedChecks of [both, { verify: general.sha256 }, { 'verify-local': local.sha256 }, undefined]) {
    lane.update({ verification, review: { ...accepted, status: 'needs-human-check' }, failedChecks });
    assert.equal(next().action, 'verify');
    lane.update({ review: accepted });
    assert.equal(next().action, 'verify');
  }
  await complete(lane, 'verify', 'normal');
  recover(lane, local);
  review(lane, false);
  assert.equal(next().reason, 'local-failed');
  lane.update({ localRequested: true, failedChecks: undefined });
  await complete(lane, 'verify-local', 'normal');
  assert.equal(next().reason, 'publish-approval');
});

test('proposal: the active work grant is a prerequisite even when the history is unavailable', async t => {
  const lane = fixture(t);
  await lane.verified();
  const io = lane.lead();
  const state = io.read();
  const { obs } = io.observe();
  const { path } = state.last;
  renameSync(path, `${path}.held`);
  try {
    const inactive = { ...state, active: state.active.slice(0, -1) };
    assert.equal(proposal(inactive, io.owner, obs).reason, 'work-approval');
    assert.equal(proposal(state, io.owner, { ...obs, approvals: [...obs.approvals, ...obs.approvals] }).reason, 'observation-failed');
    assert.equal(proposal(state, io.owner, { ...obs, ownership: 'running' }).status, 'running');
    assert.equal(proposal(state, io.owner, { ...obs, tree: obs.baseSha }).reason, 'unverified-history');
    assert.equal(proposal({ ...state, facts: { ...state.facts, paused: true } }, io.owner, obs).status, 'paused');
    assert.equal(proposal({ ...state, owner: 'old' }, io.owner, obs).status, 'blocked');
    assert.throws(() => proposal(state, io.owner, obs), { code: 'ENOENT' });
  } finally { renameSync(`${path}.held`, path); }
});

async function publication(lane, io = lane.lead()) {
  const { branch, owner, revision } = io.read();
  const { obs } = io.observe();
  const effects = [];
  const result = await publish({ action: 'create-pr', head: obs.head, revision }, { ...io,
    observe: () => ({ branch, owner, obs, marker: null, tip: null }),
    write: pending => io.write({ ...io.read(), revision: revision + 1, pending }),
    execute: operation => effects.push(operation.effect) });
  return [result.status, effects];
}

test('publish: a lost retry original or missing owner cannot certify a resolved failure', async t => {
  const lane = fixture(t);
  await lane.candidate();
  const failed = await complete(lane, 'verify', 'fail');
  recover(lane, failed);
  const passed = await complete(lane, 'verify', 'normal');
  review(lane, false);
  const io = lane.lead();
  const path = join(dirname(passed.path), process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
  renameSync(path, `${path}.held`);

  const missing = await publication(lane);

  assert.deepEqual(missing, ['blocked', []]);
  renameSync(`${path}.held`, path);
  assert.deepEqual(await publication(lane, { ...io, owner: undefined }), ['blocked', []]);
  const current = io.read();
  io.write({ ...current, last: undefined });
  assert.deepEqual(await publication(lane), ['blocked', []]);
  io.write({ ...current, last: current.candidate.ref });
  assert.deepEqual(await publication(lane), ['blocked', []]);
  io.write(current);
  assert.deepEqual(await publication(lane), ['pending', ['push']]);
  renameSync(path, `${path}.held`);
  try {
    assert.equal(proposal(io.read(), io.owner, io.observe().obs).status, 'waiting');
    assert.deepEqual(await publication(lane), ['blocked', []]);
  } finally { renameSync(`${path}.held`, path); }
});

test('publish: revocation between the durable intent and notification leaves no remote effect', async t => {
  const lane = fixture(t);
  await lane.verified();
  review(lane, false);
  const io = lane.lead();
  const lead = { ...io, write(state) {
    io.write(state);
    lane.live.approvals.pop();
  } };

  const result = await publication(lane, lead);

  assert.deepEqual(result, ['blocked', []]);
  assert.equal(lane.read().pending.effect, 'push');
  assert.deepEqual(await publication(lane), ['blocked', []]);
});

for (const [localRequested, crossStage] of [[true, false], [false, true]]) {
  test(`publish: ineligible local pass after reprojection with request ${localRequested} cannot clear failure`, async t => {
    const lane = fixture(t, 5);
    const agent = 'fluo-retrospective';
    writeFileSync(join(lane.root, '.omo/omo.jsonc'), JSON.stringify({ agents: { [agent]: lane.lead().agents[agent] } }));
    await lane.verified();
    review(lane, true);
    const failed = await complete(lane, 'verify-local', 'fail');
    recover(lane, failed);
    if (crossStage) {
      lane.update({ verification: undefined });
      const general = await complete(lane, 'verify', 'fail');
      recover(lane, general);
      lane.update({ failedChecks: { verify: general.sha256 } });
      await complete(lane, 'verify', 'normal');
      review(lane, true);
      recover(lane, failed);
    }
    lane.mode('normal');
    const id = await lane.run('verify-local');
    const original = lane.live.localEnvironmentDigest;
    lane.live.localEnvironmentDigest = digest('B');
    assert.equal((await reconcileAttempt(id, lane.lead())).status, 'passed');
    lane.rotate();
    lane.live.localEnvironmentDigest = original;
    lane.update({ localRequested });
    assert.deepEqual(await publication(lane), ['blocked', []]);
    lane.update({ failedChecks: undefined });
    const next = proposal(lane.read(), lane.lead().owner, lane.observe().obs);
    assert.equal(next.reason ?? next.action, localRequested ? 'verify-local' : 'local-failed');
    assert.deepEqual(cancelledSnapshot(lane), { remaining: [7] });

    const published = await publication(lane);

    assert.deepEqual(published, ['blocked', []]);
    assert.equal(lane.read().pending, null);
    lane.update({ localRequested: true });
    await complete(lane, 'verify-local', 'normal');
    assert.deepEqual(lane.read().firstFailure, failed);
    assert.equal(lane.read().facts.usedRetries, crossStage ? 4 : 2);
    assert.equal(cancelledSnapshot(lane).dispatch.subagent_type, agent);
    assert.deepEqual(await publication(lane), ['pending', ['push']]);
  });
}

for (const [mode, projection, status] of [
  ['normal', 'absent', 'passed'], ['normal', 'partial', 'passed'],
  ['signal', 'partial', 'stopped'], ['stop', 'absent', 'stopped'],
  ['fail', 'absent', 'failed'], ['dirty', 'partial', 'frozen'],
]) {
  test(`settlement: ${mode} with ${projection} failedChecks cannot forgive another stage`, async t => {
    const lane = fixture(t, 4);
    await lane.verified();
    review(lane, true);
    const verification = { ...lane.read().facts.verification, status: 'failed' };
    const local = await complete(lane, 'verify-local', 'fail');
    recover(lane, local);
    lane.update({ localRequested: false, verification: undefined });
    const general = await complete(lane, 'verify', 'fail');
    recover(lane, general);
    lane.mode(mode);
    const id = await lane.run('verify');
    lane.update({ verification, failedChecks: projection === 'partial' ? { verify: general.sha256 } : undefined });

    const result = await reconcileAttempt(id, lane.lead());

    assert.equal(result.status, status);
    assert.deepEqual(lane.read().firstFailure, local);
    if (status === 'frozen') {
      assert.equal(lane.read().facts.blocker, 'dirty-worktree');
      assert.deepEqual(lane.read().facts.failedChecks, { verify: general.sha256, 'verify-local': local.sha256 });
      return;
    }
    lane.rotate();
    if (status !== 'passed') {
      const outstanding = status === 'failed' ? result.ref : general;
      assert.deepEqual(lane.read().facts.failedChecks, { verify: outstanding.sha256, 'verify-local': local.sha256 });
      recover(lane, outstanding);
      await complete(lane, 'verify', 'normal');
    }
    review(lane, false);
    recover(lane, local);
    assert.deepEqual(await publication(lane), ['blocked', []]);
    assert.equal(lane.read().facts.failure, local.sha256);
    assert.deepEqual(lane.read().facts.failedChecks, { 'verify-local': local.sha256 });
    lane.update({ localRequested: true });
    await complete(lane, 'verify-local', 'normal');
    assert.deepEqual(await publication(lane), ['pending', ['push']]);
  });
}
