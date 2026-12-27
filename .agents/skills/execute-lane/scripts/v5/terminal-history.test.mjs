import assert from 'node:assert/strict';
import { renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixtureFor } from './attempt-fixture.mjs';
import { reconcileAttempt } from './attempt.mjs';
import { digest } from './contract.mjs';
import { proposal } from './dispatch.mjs';
import { releaseOwnership } from './ownership.mjs';
import { publish } from './publish.mjs';
import { retrospective } from './retrospective.mjs';

async function delivery(t, beforeRecord, beforeCleanup) {
  const lane = fixtureFor(t, ['admit', 'work', 'publish', 'merge', 'cleanup'], { retryBudget: 1, checks: ['answer'] });
  await lane.verified();
  const io = lane.lead();
  const { facts, branch, owner, candidate } = io.read();
  const { head } = candidate;
  const number = 13;
  const agent = 'fluo-retrospective';
  writeFileSync(join(lane.root, '.omo/omo.jsonc'), JSON.stringify({ agents: { [agent]: io.agents[agent] } }));
  lane.update({ localRequested: true, review: { ...facts.verification, policyDigest: lane.live.policyDigest,
    reviewDigest: digest(io.read().revision) } });
  const local = await reconcileAttempt(await lane.run('verify-local'), io);
  assert.equal(local.status, 'passed');
  lane.update({ links: [{ issue: 7, number, head }] });
  lane.live.pr = { number, head, state: 'OPEN', baseRef: 'main', verify: { head, status: 'passed' }, mergeable: 'MERGEABLE' };
  const effects = [];
  let tip = head;
  const send = action => publish({ action, head, revision: io.read().revision }, { ...io,
    observe: () => ({ branch, owner, tip, marker: null, obs: io.observe().obs }),
    write: pending => io.write({ ...io.read(), revision: io.read().revision + 1, pending }),
    record(next, revision) {
      const state = io.read();
      assert.equal(state.revision, revision);
      const receipt = next.observed[state.pending.key];
      assert.equal(receipt.status, 'observed');
      assert.equal(receipt.key, state.pending.key);
      io.commit(next, revision);
    },
    execute: operation => effects.push(operation.effect) });
  assert.equal((await send('merge')).status, 'pending');
  Object.assign(lane.live.pr, { state: 'MERGED', mergeSha: head });
  lane.live.issueState = 'CLOSED';
  assert.equal((await send('merge')).status, 'observed');
  if (beforeCleanup) { await beforeCleanup(lane, () => send('cleanup')); }
  assert.equal((await send('cleanup')).status, 'pending');
  const interrupted = io.read();
  assert.equal((await send('cleanup')).reason, 'unconfirmed');
  tip = null;
  if (beforeRecord) { await beforeRecord(lane, () => send('cleanup')); }
  assert.equal((await send('cleanup')).status, 'observed');
  tip = head;
  assert.equal((await send('cleanup')).reason, 'remote-conflict');
  tip = null;
  assert.deepEqual(effects, ['merge', 'cleanup']);
  lane.live.resources = false;
  const state = io.read();
  const { obs } = io.observe();
  const snapshot = { ...state, obs, executionOwner: io.owner };
  const review = patch => retrospective(lane.root, state.text, obs.repository, [{ ...snapshot, ...patch }]);
  releaseOwnership(io.owner);
  return { lane, state, obs, review, interrupted, agent };
}

test('cleanup: a stored merge constrains the first reservation, reconnection and retired subject', async t => {
  const { review, state, agent } = await delivery(t, async (lane, reconnect) => {
    const io = lane.lead();
    const pending = io.read();
    io.write({ ...pending, merge: { ...pending.merge, mergeSha: lane.live.baseSha } });
    assert.equal((await reconnect()).reason, 'remote-conflict');
    assert.deepEqual(io.read().pending, pending.pending);
    io.write(pending);
  }, async (lane, cleanup) => {
    const before = lane.read();
    lane.live.pr.mergeSha = lane.live.baseSha;
    assert.equal(proposal(before, lane.lead().owner, lane.observe().obs).reason, 'remote-conflict');
    assert.equal((await cleanup()).reason, 'remote-conflict');
    assert.deepEqual(lane.read(), before);
    lane.live.pr.mergeSha = before.merge.mergeSha;
  });

  const merge = { ...state.merge, mergeSha: 'e'.repeat(40) };
  assert.deepEqual(review({ merge }), { remaining: [7] });
  assert.deepEqual(review({ merge: undefined, observed: { ...state.observed, [merge.key]: merge } }), { remaining: [7] });
  assert.equal(review({}).dispatch.subagent_type, agent);
});

function contradictions(pr) {
  const { mergeSha, ...unchanged } = pr;
  return [null, { ...unchanged, state: 'OPEN' }, { ...unchanged, state: 'CLOSED' },
    { ...pr, mergeSha: digest(mergeSha).slice(0, 40) }];
}

test('cleanup: absent, reopened, closed and conflicting results cannot supersede an observed merge', async t => {
  async function conflict(lane, send) {
    const before = lane.read();
    const exact = lane.live.pr;
    const io = lane.lead();
    const old = { ...before.facts.links[0], head: lane.live.baseSha };
    for (const links of [[], [old]]) {
      const projected = { ...before, facts: { ...before.facts, links } };
      io.write(projected);
      lane.live.pr = links.length ? { ...exact, head: old.head } : null;
      assert.equal(proposal(projected, io.owner, lane.observe().obs).reason, 'remote-conflict');
      assert.equal((await send()).reason, 'remote-conflict');
      assert.deepEqual(lane.read(), projected);
    }
    io.write(before);
    for (const pr of contradictions(exact)) {
      lane.live.pr = pr;
      assert.equal(proposal(before, lane.lead().owner, lane.observe().obs).reason, 'remote-conflict');
      assert.equal((await send()).reason, 'remote-conflict');
      assert.deepEqual(lane.read(), before);
    }
    lane.live.pr = exact;
  }
  const { state, obs, review, lane } = await delivery(t, conflict, conflict);
  const original = review({});
  assert.equal(original.subjects[0].mergeSha, state.merge.mergeSha);
  const retained = { ...state, merge: undefined, observed: { [state.cleanup.key]: state.cleanup } };
  for (const stored of [state, retained]) {
    const facts = { ...stored.facts, links: [] };
    const absent = { ...obs, pr: null };
    assert.deepEqual(review({ ...stored, facts, obs: absent }), { remaining: [7] });
    assert.deepEqual(review({ ...stored, facts, obs: { ...absent, head: null, tree: null, changedFiles: [] } }),
      { remaining: [7] });
    const previous = { ...stored.facts.links[0], head: obs.baseSha };
    const retired = { ...obs, head: null, tree: null, changedFiles: [], pr: { ...obs.pr, head: previous.head } };
    const stale = { ...stored, facts: { ...facts, links: [previous] } };
    assert.equal(proposal(stale, lane.lead().owner, retired).reason, 'remote-conflict');
    assert.deepEqual(review({ ...stale, obs: retired }), { remaining: [7] });
  }
  for (const pr of contradictions(obs.pr)) {
    const live = { ...obs, pr };
    assert.equal(proposal(retained, lane.lead().owner, live).reason, 'remote-conflict');
    assert.deepEqual(review({ obs: live }), { remaining: [7] });
    assert.deepEqual(review({ ...retained, obs: live }), { remaining: [7] });
  }
  assert.equal(review(retained).subject, original.subject);
  assert.equal(review({}).subject, original.subject);
});

test('cleanup: retained checkout cannot record another merge before the exact reply', async t => {
  const { review, agent } = await delivery(t, async (lane, reconnect) => {
    const before = lane.read();
    const sha = lane.live.pr.mergeSha;
    lane.live.pr.mergeSha = lane.live.baseSha;

    const mismatch = await reconnect();

    assert.equal(mismatch.status, 'blocked');
    assert.deepEqual(lane.read(), before);
    lane.live.pr.mergeSha = sha;
  });
  assert.equal(review({}).dispatch.subagent_type, agent);
});

test('cleanup: retained target after release must still match pending custody', async t => {
  const { lane, state, obs, interrupted } = await delivery(t);
  renameSync(lane.lead().owner.checkout, join(lane.root, 'archived'));
  const reconnect = (observation, io = lane.lead()) => publish({
    action: 'cleanup', revision: interrupted.revision, head: obs.head,
  }, { ...io, read: () => interrupted,
    observe: () => ({ owner: state.owner, branch: state.branch, obs: observation, tip: null, marker: null }),
    write: () => assert.fail('replaced pending operation'),
    execute: () => assert.fail('replayed cleanup'),
  });

  const mismatch = await reconnect({ ...obs, pr: { ...obs.pr, mergeSha: obs.baseSha } });

  assert.equal(mismatch.status, 'blocked');
  assert.equal((await reconnect({ ...obs, tree: obs.baseSha })).status, 'blocked');
  assert.equal((await reconnect({ ...obs, tree: null })).status, 'blocked');
  assert.equal((await reconnect(obs, { ...lane.lead(), owner: undefined })).status, 'blocked');
  assert.equal((await reconnect(obs, { ...lane.lead(), owner: { ...lane.lead().owner, execution: 'other' } })).status, 'blocked');
  assert.deepEqual(await reconnect(obs), state.cleanup);
});

for (const mode of ['moved', 'null target']) {
  test(`retrospective: verified cleanup with ${mode} keeps the original subject`, async t => {
    const { lane, obs, review, agent } = await delivery(t);
    const before = review({});
    assert.equal(before.dispatch.subagent_type, agent);
    if (mode === 'moved') { renameSync(lane.lead().owner.checkout, join(lane.root, 'archived')); }

    const result = review(mode === 'moved' ? {} : { obs: { ...obs, head: null, tree: null, changedFiles: [] } });

    assert.deepEqual(result, before);
  });
}

test('retrospective: missing originals or unconfirmed cleanup cannot discharge custody', async t => {
  const { lane, state, obs, review, agent, interrupted } = await delivery(t);
  const { owner } = lane.lead();
  renameSync(owner.checkout, join(lane.root, 'archived'));
  const terminal = { ...obs, head: null, tree: null, changedFiles: [] };
  const remaining = { remaining: [7] };
  for (const patch of [
    { cleanup: undefined }, { ...interrupted, cleanup: undefined }, { cleanup: state.merge },
    { cleanup: { ...state.cleanup, key: digest('wrong') } }, { executionOwner: { ...owner, execution: 'other' } },
    { executionOwner: { ...owner, checkout: join(lane.root, 'archived') } }, { last: state.candidate.ref },
    { obs: { ...terminal, resources: true } }, { obs: { ...terminal, pr: { ...obs.pr, mergeSha: obs.baseSha } } },
  ]) {
    assert.deepEqual(review({ obs: terminal, ...patch }), remaining);
  }
  const stream = join(dirname(state.last.path), process.platform === 'linux' ? 'check-0.stdout' : 'native/check-0.stdout.raw.log');
  renameSync(stream, `${stream}.held`);

  const missing = review({ obs: terminal });

  assert.deepEqual(missing, remaining);
  renameSync(`${stream}.held`, stream);
  assert.equal(review({ obs: terminal }).dispatch.subagent_type, agent);
  assert.throws(() => proposal(state, owner, { ...obs, resources: true }), { code: 'ENOENT' });
  const live = await publish({ action: 'cleanup', revision: state.revision, head: obs.head }, {
    ...lane.lead(), observe: () => ({ owner: state.owner, branch: state.branch, obs: { ...obs, resources: true },
      tip: obs.head, marker: null }),
    write: () => assert.fail('retired checkout reserved new work'),
    execute: () => assert.fail('retired checkout received new work'),
  });
  assert.equal(live.status, 'blocked');
});

test('cleanup: a lost reply after checkout removal reconnects to the exact pending operation only', async t => {
  const { lane, state, obs, interrupted } = await delivery(t);
  renameSync(lane.lead().owner.checkout, join(lane.root, 'archived'));
  const remote = { ...obs, head: null, tree: null, changedFiles: [] };
  const reconnect = observation => publish({ action: 'cleanup', revision: interrupted.revision, head: obs.head }, {
    ...lane.lead(), read: () => interrupted,
    observe: () => ({ owner: state.owner, branch: state.branch, obs: observation, tip: null, marker: null }),
    write: () => assert.fail('replaced pending operation'),
    execute: () => assert.fail('replayed cleanup'),
  });
  assert.equal((await reconnect({ ...remote, resources: true })).status, 'blocked');
  assert.equal((await reconnect({ ...remote, pr: { ...obs.pr, mergeSha: obs.baseSha } })).status, 'blocked');

  const result = await reconnect(remote);

  assert.deepEqual(result, state.cleanup);
});
