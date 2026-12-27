import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { proposal } from './dispatch.mjs';
import { head, store, tree } from './publish.fixture.mjs';
import { publish } from './publish.mjs';
import { retrospective } from './retrospective.mjs';

const middle = 'd'.repeat(40);
const middleTree = '1'.repeat(40);
const merged = (head, mergeSha) => ({ number: 13, baseRef: 'main', head, state: 'MERGED', mergeSha });
const open = head => ({ number: 13, baseRef: 'main', head, state: 'OPEN' });

async function completed(external) {
  const lane = store('push');
  const { io, state, obs, remote, select, writes } = lane;
  const send = action => publish({ action, head: obs.head, revision: state().revision }, io);
  const report = live => retrospective(resolve(import.meta.dirname, '../../../../..'), state().text, obs.repository,
    [{ ...io.read(), obs: live }]);
  async function push(next, nextTree) {
    select(next, nextTree);
    assert.equal(proposal(io.read(), null, obs).action, 'push');
    const sent = await send('push');
    assert.equal(sent.status, 'pending');
    const held = io.read();
    const effects = writes.slice();
    assert.equal((await send('push')).status, 'blocked');
    assert.deepEqual(io.read(), held);
    obs.pr.head = remote.tip = next;
    if (held.cleanup) {
      state().pending.previous = '9'.repeat(40);
      const changed = io.read();
      assert.equal((await send('push')).status, 'blocked');
      assert.deepEqual(io.read(), changed);
      state().pending = held.pending;
    }
    const result = await send('push');
    assert.deepEqual([result.status, result.key], ['observed', sent.key]);
    assert.deepEqual(writes, effects);
  }
  await push(middle, middleTree);
  const earlier = io.read();
  await push(head, tree);
  if (!external) { assert.equal((await send('merge')).status, 'pending'); }
  obs.pr = merged(head, 'e'.repeat(40));
  obs.issueState = 'CLOSED';
  if (!external) { assert.equal((await send('merge')).status, 'observed'); }
  assert.equal((await send('cleanup')).status, 'pending');
  remote.tip = null;
  assert.equal((await send('cleanup')).status, 'observed');
  const exact = structuredClone({ ...obs, resources: false });
  const original = report(exact);
  assert.equal(original.subjects[0].head, head);
  return { ...lane, send, push, earlier, exact, original, report };
}

for (const external of [false, true]) {
  test(`publication: replaying an old push projection cannot replace a terminal result (external=${external})`, async () => {
    const { state, io, writes, obs, remote, send, earlier, exact, original, report } = await completed(external);
    const saved = io.read();
    const effects = writes.slice();
    obs.pr = merged(middle, 'f'.repeat(40));
    obs.head = remote.tip = middle;
    obs.tree = middleTree;
    for (const full of [false, true]) {
      for (const missing of [false, true]) {
        Object.assign(state(), structuredClone(saved));
        const { links, verification } = earlier.facts;
        state().facts = structuredClone(full ? earlier.facts : { ...saved.facts, links, verification });
        if (missing) { delete state().push; }
        const before = io.read();
        const removed = { ...obs, resources: false, head: null, tree: null, changedFiles: [] };

        assert.deepEqual(report(removed), { remaining: [7] });

        assert.equal(proposal(io.read(), null, obs).reason, 'remote-conflict');
        assert.equal((await send('cleanup')).status, 'blocked');
        assert.deepEqual(io.read(), before);
        const reopened = { ...obs, issueState: 'OPEN', pr: { ...open(middle),
          verify: { head: middle, status: 'passed' }, mergeable: 'MERGEABLE' } };
        assert.equal(proposal(io.read(), null, reopened).reason, 'remote-conflict');
        state().facts.links = [];
        assert.deepEqual(report({ ...obs, resources: false, pr: null }), { remaining: [7] });
        assert.deepEqual(writes, effects);
        Object.assign(state(), structuredClone(saved));
        assert.deepEqual(report(exact), original);
      }
    }
  });

  test(`publication: a settled OPEN hop establishes the next old ref (external=${external})`, async () => {
    const { state, io, writes, obs, remote, send, push, select, original, report, exact } = await completed(external);
    const prior = io.read();
    const count = writes.length;
    obs.pr = open(head);
    obs.issueState = 'OPEN';
    remote.tip = head;
    const intermediate = '2'.repeat(40);
    await push(intermediate, '3'.repeat(40));
    select(middle, middleTree);
    const settled = io.read();
    delete state().push;
    const missing = io.read();
    assert.equal(proposal(missing, null, obs).reason, 'remote-conflict');
    assert.equal((await send('push')).status, 'blocked');
    assert.deepEqual(io.read(), missing);
    state().push = settled.push;

    await push(middle, middleTree);

    assert.deepEqual(writes.slice(count).map(op => [op.previous, op.head]), [[head, intermediate], [intermediate, middle]]);
    const current = io.read();
    state().facts = prior.facts;
    assert.deepEqual(report(exact), { remaining: [7] });
    state().facts = current.facts;
    if (external) { delete state().observed; }
    obs.pr = merged(middle, 'f'.repeat(40));
    obs.issueState = 'CLOSED';
    const live = { ...obs, resources: false };
    const next = report(live);
    assert.notEqual(next.subject, original.subject);
    assert.equal(next.subjects[0].head, middle);
    assert.equal((await send('cleanup')).status, 'pending');
    remote.tip = null;
    const held = io.read();
    obs.pr.mergeSha = 'e'.repeat(40);
    assert.equal((await send('cleanup')).status, 'blocked');
    assert.deepEqual(io.read(), held);
    obs.pr.mergeSha = 'f'.repeat(40);
    assert.equal((await send('cleanup')).status, 'observed');
    assert.deepEqual(report(live), next);
    assert.deepEqual(writes.slice(count).map(op => op.effect), ['push', 'push', 'cleanup']);
  });
}
