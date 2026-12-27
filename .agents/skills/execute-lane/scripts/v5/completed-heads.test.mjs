import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { proposal } from './dispatch.mjs';
import { head, store, tree } from './publish.fixture.mjs';
import { publish } from './publish.mjs';
import { retrospective } from './retrospective.mjs';

const second = 'd'.repeat(40);
const third = '2'.repeat(40);
const open = head => ({ head, number: 13, baseRef: 'main', state: 'OPEN', mergeable: 'MERGEABLE',
  verify: { head, status: 'passed' } });

async function generations(external) {
  const lane = store('merge');
  const { io, obs, remote, select, state } = lane;
  const send = action => publish({ action, head: obs.head, revision: state().revision }, io);
  const report = () => retrospective(resolve(import.meta.dirname, '../../../../..'), state().text, obs.repository,
    [{ ...io.read(), obs: { ...obs, resources: false } }]);
  function reopen(from, to) {
    remote.tip = from;
    obs.pr = open(from);
    obs.issueState = 'OPEN';
    select(to, tree);
  }
  async function finish(target, mergeSha) {
    if (!external) { assert.equal((await send('merge')).status, 'pending'); }
    obs.pr = { number: 13, head: target, state: 'MERGED', baseRef: 'main', mergeSha };
    obs.issueState = 'CLOSED';
    if (!external) { assert.equal((await send('merge')).status, 'observed'); }
    assert.equal((await send('cleanup')).status, 'pending');
    remote.tip = null;
    assert.equal((await send('cleanup')).status, 'observed');
    assert.deepEqual(report().subjects, [{ issue: 7, pr: 13, outcome: 'merged', head: target, mergeSha }]);
  }
  await finish(head, 'e'.repeat(40));
  const first = io.read();
  reopen(head, second);
  assert.equal((await send('push')).status, 'pending');
  obs.pr = open(second);
  remote.tip = second;
  assert.equal((await send('push')).status, 'observed');
  await finish(second, 'f'.repeat(40));
  return { ...lane, first, reopen, finish, report, send };
}

for (const external of [false, true]) {
  test(`publication: losing earlier receipts cannot reopen a completed head (external=${external})`, async () => {
    const { io, state, writes, obs, send, first, reopen, remote, finish } = await generations(external);
    const saved = io.read();
    const effects = writes.slice();
    reopen(second, head);
    const control = proposal(io.read(), null, obs);
    assert.equal(control.reason, 'remote-conflict');
    for (const keys of [Object.keys(first.observed), Object.keys(saved.observed)]) {
      for (const key of keys) { delete state().observed[key]; }
      const before = io.read();

      const result = await send('push');

      assert.deepEqual(proposal(before, null, obs), control);
      assert.equal(result.reason, 'remote-conflict');
      assert.deepEqual(io.read(), before);
      assert.deepEqual(writes, effects);
    }
    reopen(second, third);
    assert.equal((await send('push')).status, 'pending');
    obs.pr = open(third);
    remote.tip = third;
    assert.equal((await send('push')).status, 'observed');
    await finish(third, '3'.repeat(40));
    delete state().observed;
    for (const previous of [head, second]) {
      reopen(third, previous);
      assert.equal((await send('push')).reason, 'remote-conflict');
    }
  });

  test(`publication: a contradictory historical SHA blocks reporting and pending adoption (external=${external})`, async () => {
    const { state, io, obs, send, report, first, writes, remote, reopen } = await generations(external);
    const good = report();
    const conflict = { ...first.cleanup, mergeSha: '7'.repeat(40) };
    state().observed = { [conflict.key]: conflict };

    assert.deepEqual(report(), { remaining: [7] });

    delete state().observed;
    assert.deepEqual(report(), good);
    reopen(second, third);
    const sent = await send('push');
    assert.equal(sent.status, 'pending');
    const effects = writes.slice();
    remote.tip = third;
    obs.pr = open(third);
    state().observed = { [conflict.key]: conflict };
    const pending = io.read();
    assert.equal((await send('push')).reason, 'remote-conflict');
    assert.deepEqual(io.read(), pending);
    state().observed = first.observed;
    const receipt = await send('push');
    assert.deepEqual([receipt.status, receipt.key], ['observed', sent.key]);
    assert.deepEqual(writes, effects);
  });
}
