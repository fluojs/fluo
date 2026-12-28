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

async function completed(external, via) {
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
  if (via) {
    await push(head, tree);
    await push(via, '3'.repeat(40));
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
  test(`publication: a missing history cannot replay an earlier effect from the same old ref (external=${external})`, async () => {
    const via = '2'.repeat(40);
    const { io, state, writes, obs, remote, send, select, push, earlier } = await completed(external, via);
    const stale = { ...io.read(), facts: earlier.facts, committed: undefined, observed: undefined, push: undefined };
    const reopened = { ...obs, head: middle, tree: middleTree, issueState: 'OPEN', pr: open(middle) };
    assert.equal(proposal(stale, null, reopened).reason, 'remote-conflict');
    obs.pr = open(head);
    obs.issueState = 'OPEN';
    remote.tip = head;
    delete state().observed;
    state().owner = remote.owner = 'replacement';
    select(via, '3'.repeat(40));
    const before = io.read();
    const effects = writes.slice();

    const result = await send('push');

    assert.equal(result.reason, 'remote-conflict');
    assert.deepEqual(writes, effects);
    assert.deepEqual(io.read(), before);
    await push(middle, middleTree);
    assert.deepEqual(writes.slice(effects.length).map(op => [op.previous, op.head]), [[head, middle]]);
  });

  test(`publication: a second completion consumes the hop even when older receipts return (external=${external})`, async () => {
    const { state, io, writes, obs, remote, send, push, report, original, exact, earlier } = await completed(external);
    const first = io.read();
    obs.issueState = 'OPEN';
    obs.pr = open(head);
    remote.tip = head;
    await push(middle, middleTree);
    const revisited = io.read();
    const second = merged(middle, 'f'.repeat(40));
    obs.pr = second;
    obs.issueState = 'CLOSED';
    state().push = earlier.push;
    const retired = { ...obs, resources: false, head: null, tree: null, changedFiles: [] };

    assert.deepEqual(report(retired), { remaining: [7] });

    state().push = revisited.push;
    assert.equal((await send('cleanup')).status, 'pending');
    const reserved = io.read();
    remote.tip = null;
    delete state().pending.after;
    assert.equal((await send('cleanup')).status, 'blocked');
    state().pending.after = first.cleanup.key;
    assert.equal((await send('cleanup')).status, 'blocked');
    state().pending = reserved.pending;
    assert.equal((await send('cleanup')).status, 'observed');
    const result = report(retired);
    assert.equal(result.subjects[0].mergeSha, second.mergeSha);
    assert.notEqual(result.subject, original.subject);
    const settled = io.read();
    const count = writes.length;
    delete state().push;
    assert.deepEqual(report(retired), result);
    Object.assign(state(), first);
    assert.deepEqual(report(exact), { remaining: [7] });
    Object.assign(state(), settled);
    assert.deepEqual(report(retired), result);
    obs.issueState = 'OPEN';
    remote.tip = middle;
    obs.pr = open(middle);
    await push('4'.repeat(40), '5'.repeat(40));
    assert.deepEqual(writes.slice(count).map(op => op.previous), [middle]);
    assert.deepEqual(report(retired), { remaining: [7] });
  });

  test(`publication: replaying an old push projection cannot replace a terminal result (external=${external})`, async () => {
    const { state, io, writes, obs, remote, send, earlier, exact, original, report } = await completed(external);
    const saved = io.read();
    const effects = writes.slice();
    obs.pr = merged(middle, 'f'.repeat(40));
    obs.head = remote.tip = middle;
    obs.tree = middleTree;
    for (const full of [false, true]) {
      for (const slot of ['current', 'missing', 'earlier']) {
        Object.assign(state(), structuredClone(saved));
        const { links, verification } = earlier.facts;
        state().facts = structuredClone(full ? earlier.facts : { ...saved.facts, links, verification });
        if (slot === 'missing') { delete state().push; }
        if (slot === 'earlier') { state().push = earlier.push; }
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
