import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { proposal } from './dispatch.mjs';
import { head, previous, store, tree } from './publish.fixture.mjs';
import { publish } from './publish.mjs';
import { retrospective } from './retrospective.mjs';

test('publication: losing the initial branch cannot repeat its push or prevent subsequent PR creation', async () => {
  const { invoke, state, remote, writes, io } = store('create-pr');
  remote.tip = null;
  const pushed = await invoke();
  remote.tip = head;
  assert.equal((await invoke()).status, 'observed');
  const before = io.read();
  remote.tip = null;

  const conflict = await invoke();

  assert.equal(conflict.reason, 'remote-conflict');
  assert.deepEqual(io.read(), before);
  remote.tip = head;
  const created = await invoke();
  assert.deepEqual(writes.map(op => op.effect), ['push', 'create-pr']);
  assert.notEqual(pushed.key, created.key);
  remote.obs.pr = { number: 13, head, baseRef: 'main', state: 'OPEN' };
  assert.equal((await invoke()).reason, 'unconfirmed');
  remote.marker = created.key;
  const receipt = await invoke();
  assert.equal(receipt.status, 'observed');
  assert.deepEqual(state().facts.links, [receipt.link]);
  assert.deepEqual(Object.keys(state().observed), [pushed.key, created.key]);
  state().facts.links = [];
  remote.obs.pr = null;
  for (const tip of [null, head]) {
    remote.tip = tip;
    assert.equal((await invoke()).reason, 'remote-conflict');
  }
  state().owner = remote.owner = 'replacement';
  for (const tip of [null, head]) {
    remote.tip = tip;
    assert.equal((await invoke()).reason, 'remote-conflict');
  }
  assert.deepEqual(writes.map(op => op.effect), ['push', 'create-pr']);
});

for (const action of ['push', 'merge', 'cleanup']) {
  test(`publication: recorded ${action} survives a lost write reply and restoration of the earlier remote`, async () => {
    const { invoke, state, remote, writes, io } = store(action);
    const original = structuredClone(remote);
    const links = io.read().facts.links;
    const sent = await invoke();
    assert.equal(sent.status, 'pending');
    remote.tip = action === 'cleanup' ? null : head;
    remote.obs.pr.head = head;
    if (action === 'merge') { Object.assign(remote.obs.pr, { state: 'MERGED', mergeSha: previous }); }
    const record = io.record;
    io.record = (next, revision) => {
      record(next, revision);
      throw new Error('record reply lost');
    };
    await assert.rejects(invoke(), /record reply lost/);
    assert.equal(state().observed[sent.key].status, 'observed');
    assert.equal(state().pending, null);
    Object.assign(remote, original);
    state().facts.links = links;
    const before = io.read();

    const conflict = await invoke();

    assert.equal(conflict.reason, 'remote-conflict');
    assert.deepEqual(io.read(), before);
    state().owner = remote.owner = 'replacement';
    assert.equal((await invoke()).reason, 'remote-conflict');
    assert.deepEqual(writes.map(op => op.key), [sent.key]);
  });
}

test('publication: a replacement owner cannot adopt a pending push or suppress a distinct old ref', async () => {
  const { invoke, state, remote, writes } = store('push');
  const owner = state().owner;
  const first = await invoke();
  remote.tip = remote.obs.pr.head = head;
  state().owner = remote.owner = 'replacement';

  assert.equal((await invoke()).reason, 'operation-mismatch');

  assert.equal(state().pending.key, first.key);
  state().owner = remote.owner = owner;
  assert.equal((await invoke()).status, 'observed');
  state().owner = remote.owner = 'replacement';
  const different = 'd'.repeat(40);
  state().facts.links[0].head = remote.tip = remote.obs.pr.head = different;
  assert.equal((await invoke()).status, 'pending');
  assert.deepEqual(writes.map(op => op.previous), [previous, different]);
});

test('publication: cleanup alone records an external merge even if OPEN and passing CI return', async () => {
  const { invoke, state, writes, remote, io } = store('cleanup');
  const exact = structuredClone(remote.obs.pr);
  assert.equal((await invoke()).status, 'pending');
  remote.tip = null;
  assert.equal((await invoke()).status, 'observed');
  assert.equal(state().merge, undefined);
  const { cleanup, observed, revision } = state();
  assert.equal(cleanup.mergeSha, exact.mergeSha);
  assert.deepEqual(Object.values(observed), [cleanup]);
  remote.tip = head;
  remote.obs.issueState = 'OPEN';
  const open = { ...exact, state: 'OPEN', verify: { head, status: 'passed' } };
  delete open.mergeSha;
  remote.obs.pr = open;

  for (const proof of [{ cleanup, observed }, { cleanup, observed: undefined }, { cleanup: undefined, observed }]) {
    Object.assign(state(), proof);
    const before = io.read();
    assert.equal(proposal(before, undefined, remote.obs).reason, 'remote-conflict');
    const result = await publish({ action: 'merge', head, revision }, io);
    assert.equal(result.reason, 'remote-conflict');
    assert.deepEqual(io.read(), before);
  }

  assert.deepEqual(writes.map(op => op.effect), ['cleanup']);
  remote.obs.pr = exact;
  remote.obs.issueState = 'CLOSED';
  remote.obs.resources = false;
  remote.tip = null;
  assert.equal(proposal(io.read(), undefined, remote.obs).outcome, 'merged');
});

test('publication: unrelated observed subjects do not prohibit a different merge', async () => {
  for (const link of [
    { issue: 8, number: 13, head }, { issue: 7, number: 14, head }, { issue: 7, number: 13, head: previous },
  ]) {
    const { state, invoke, writes } = store('merge');
    state().merge = { status: 'observed', link, mergeSha: previous };
    assert.equal((await invoke()).status, 'pending');
    assert.equal(writes.at(-1).head, head);
  }
});

for (const external of [false, true]) {
  test(`publication: restoring an earlier linked head cannot supersede a merge (external=${external})`, async () => {
    const { state, remote, writes, io, obs, select } = store('push');
    const old = io.read().facts.links;
    const send = action => publish({ action, head: obs.head, revision: state().revision }, io);
    const middle = 'd'.repeat(40);
    const middleTree = '1'.repeat(40);
    let earlier;
    // Neither completed push has the old-ref pair B→A.
    for (const next of [middle, head]) {
      select(next, next === middle ? middleTree : tree);
      assert.equal((await send('push')).status, 'pending');
      remote.tip = obs.pr.head = next;
      assert.equal((await send('push')).status, 'observed');
      if (next === middle) { earlier = structuredClone(obs); }
    }
    if (!external) { assert.equal((await send('merge')).status, 'pending'); }
    Object.assign(obs.pr, { state: 'MERGED', mergeSha: previous });
    obs.issueState = 'CLOSED';
    if (!external) { assert.equal((await send('merge')).status, 'observed'); }
    assert.equal((await send('cleanup')).status, 'pending');
    remote.tip = null;
    assert.equal((await send('cleanup')).status, 'observed');
    const terminal = { ...obs, resources: false };
    const report = live => retrospective(resolve(import.meta.dirname, '../../../../..'), state().text,
      obs.repository, [{ ...io.read(), obs: live }]);
    const original = report(terminal);
    assert.equal(original.subjects[0].outcome, 'merged');
    const links = state().facts.links;
    const effects = writes.slice();
    const stale = { number: 13, head: previous, baseRef: 'main' };

    for (const storage of [{}, { observed: undefined }, { merge: undefined, cleanup: undefined }]) {
      const saved = io.read();
      Object.assign(state(), storage);
      for (const local of [undefined, null, '0'.repeat(40), 'not-a-sha', head, previous, middle]) {
        const restored = local === middle ? { ...earlier, issueState: 'CLOSED', resources: false, pr: terminal.pr }
          : { ...terminal, head: local };
        const wrong = { ...restored, pr: { ...terminal.pr, mergeSha: 'f'.repeat(40) } };
        assert.equal(proposal(io.read(), undefined, wrong).reason, 'remote-conflict');
        assert.deepEqual(report(wrong), { remaining: [7] });
        assert.deepEqual(report(restored), original);
      }
      state().facts.links = old;
      obs.pr = { ...stale, state: 'OPEN' };
      obs.issueState = 'OPEN';
      remote.tip = previous;
      const before = io.read();
      assert.equal(proposal(before, undefined, obs).reason, 'remote-conflict');
      assert.equal((await send('push')).reason, 'remote-conflict');
      assert.deepEqual(io.read(), before);
      for (const pr of [{ ...stale, state: 'CLOSED' }, { ...stale, state: 'MERGED', mergeSha: previous },
        { ...stale, state: 'MERGED', mergeSha: head }]) {
        assert.deepEqual(report({ ...terminal, pr }), { remaining: [7] });
      }
      state().facts.links = links;
      assert.deepEqual(report(terminal), original);
      Object.assign(state(), saved);
    }
    assert.deepEqual(writes, effects);
    select(middle, middleTree);
    assert.deepEqual(report({ ...terminal, pr: { ...terminal.pr, mergeSha: 'f'.repeat(40) } }), { remaining: [7] });
    remote.tip = obs.pr.head = head;
    assert.equal((await send('push')).status, 'pending');
    assert.deepEqual([writes.at(-1).previous, writes.at(-1).head], [head, middle]);
    remote.tip = obs.pr.head = middle;
    assert.equal((await send('push')).status, 'observed');
    obs.issueState = 'CLOSED';
    Object.assign(obs.pr, { state: 'MERGED', mergeSha: 'f'.repeat(40) });
    assert.equal((await send('cleanup')).status, 'pending');
    remote.tip = null;
    assert.equal((await send('cleanup')).status, 'observed');
    const next = report({ ...obs, resources: false });
    assert.notEqual(next.subject, original.subject);
    assert.deepEqual(next.subjects, [{ issue: 7, outcome: 'merged', pr: 13, head: middle, mergeSha: obs.pr.mergeSha }]);
  });

  test(`publication: losing both links cannot recreate a cleaned branch (external=${external})`, async () => {
    const { state, remote, writes, io } = store('create-pr');
    const send = action => publish({ action, head, revision: state().revision }, io);
    const created = await send('create-pr');
    remote.marker = created.key;
    remote.obs.pr = { number: 13, head, baseRef: 'main', state: 'OPEN',
      verify: { head, status: 'passed' }, mergeable: 'MERGEABLE' };
    assert.equal((await send('create-pr')).status, 'observed');
    if (!external) { assert.equal((await send('merge')).status, 'pending'); }
    remote.obs.issueState = 'CLOSED';
    Object.assign(remote.obs.pr, { state: 'MERGED', mergeSha: previous });
    if (!external) { assert.equal((await send('merge')).status, 'observed'); }
    assert.equal((await send('cleanup')).status, 'pending');
    remote.tip = null;
    assert.equal((await send('cleanup')).status, 'observed');
    const original = io.read();
    const absent = { ...remote.obs, pr: null, resources: false };
    remote.obs = { ...absent, issueState: 'OPEN', resources: true };

    for (const patch of [{}, { observed: undefined }, { merge: undefined, cleanup: undefined }]) {
      Object.assign(state(), { ...original, facts: { ...original.facts, links: [] } }, patch);
      const before = io.read();
      assert.equal(proposal(before, undefined, absent).reason, 'remote-conflict');
      assert.equal(proposal(before, undefined, remote.obs).reason, 'remote-conflict');
      assert.equal((await send('create-pr')).reason, 'remote-conflict');
      assert.deepEqual(io.read(), before);
    }
    assert.deepEqual(writes.map(op => op.effect), external ? ['create-pr', 'cleanup'] : ['create-pr', 'merge', 'cleanup']);
  });
}

test('publication: a missing link does not bind an unrelated issue or a new candidate to old work', async () => {
  const old = { issue: 7, number: 13, head: previous };
  const other = { status: 'observed', link: { ...old, number: 15 }, mergeSha: 'e'.repeat(40) };
  for (const [link, observed] of [[{ issue: 8, number: 13, head }], [old], [old, { other }]]) {
    const { state, invoke, remote, writes } = store('create-pr');
    state().merge = { status: 'observed', link, mergeSha: previous };
    state().observed = observed;
    remote.tip = null;

    assert.equal((await invoke()).status, 'pending');

    assert.deepEqual(writes.map(op => op.effect), ['push']);
    remote.tip = head;
    assert.equal((await invoke()).status, 'observed');
    remote.marker = (await invoke()).key;
    remote.obs.pr = { number: 14, head, baseRef: 'main', state: 'OPEN' };
    assert.equal((await invoke()).status, 'observed');
    assert.deepEqual(state().facts.links, [{ issue: 7, number: 14, head }]);
    assert.deepEqual(writes.map(op => op.effect), ['push', 'create-pr']);
  }
});
