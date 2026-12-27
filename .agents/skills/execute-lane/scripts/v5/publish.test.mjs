import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from './contract.mjs';
import { baseRef, fixture, head, issue, previous, tree } from './publish.fixture.mjs';
import { publish } from './publish.mjs';

for (const action of ['create-pr', 'push', 'merge']) {
  test(`publish: ${action} without both local bindings never writes`, async () => {
    const { facts, obs, invoke, writes } = fixture(action);
    delete facts.review?.reviewDigest;
    delete facts.local?.reviewDigest;
    delete facts.local?.environmentDigest;
    delete obs.localEnvironmentDigest;

    await invoke();

    assert.equal(writes.length, 0);
  });

  for (const change of ['review', 'environment', 'policy']) {
    test(`publish: ${action} rejects changed ${change} since local verification`, async () => {
      const { facts, obs, invoke, writes } = fixture(action);
      if (change === 'review' && facts.review) { facts.review.reviewDigest = digest('again'); }
      if (change === 'environment') { obs.localEnvironmentDigest = digest('new'); }
      if (change === 'policy') { obs.policyDigest = digest('new'); }

      const result = await invoke();

      assert.equal(result.reason, change === 'policy' ? 'review' : 'verify-local');
      assert.deepEqual(writes, []);
    });
  }
}

/** @type {[string, (input: ReturnType<typeof fixture>) => void, string][]} */
const denials = [
  ['non-lead', x => { x.io.actor = 'fluo-issue-implementer'; }, 'lead-required'],
  ['revoked permission despite observed approval', x => { x.state.active.splice(3, 1); }, 'merge-approval'],
  ['withdrawn approval', x => { x.obs.approvals.splice(3, 1); }, 'merge-approval'],
  ['stale HEAD', x => { x.obs.head = previous; }, 'target-mismatch'],
  ['another owner', x => { x.remote.owner = 'foreign'; }, 'target-mismatch'],
  ['unexpected branch', x => { x.remote.branch = 'main'; }, 'target-mismatch'],
  ['changed remote ref', x => { x.remote.tip = previous; }, 'remote-conflict'],
  ['cancelled Verify', x => { if (x.obs.pr?.verify) { x.obs.pr.verify.status = 'cancelled'; } }, 'ci-failed'],
  ['unknown mergeability', x => { if (x.obs.pr) { x.obs.pr.mergeable = 'UNKNOWN'; } }, 'mergeability'],
  ['external closure', x => { x.obs.issueState = 'CLOSED'; }, 'preserve-work'],
  ['dirty checkout', x => { x.obs.clean = false; }, 'dirty-worktree'],
  ['missing request flag', x => { delete x.facts.localRequested; }, 'local-binding'],
  ['stale selected review', x => { if (x.facts.review) { x.facts.review.head = previous; } }, 'review'],
  ['unavailable observation', x => { x.obs.failed = true; }, 'observation-failed'],
];
for (const [name, change, reason] of denials) {
  test(`publish: ${name} prevents reservations and writes`, async () => {
    const input = fixture('merge');
    change(input);
    const before = structuredClone(input.state);

    const result = await input.invoke();

    assert.equal(result.reason, reason);
    assert.deepEqual(input.state, before);
    assert.deepEqual(input.writes, []);
  });
}

test('publish: malformed requests never reach the remote', async () => {
  const { io, writes } = fixture('merge');
  const input = { action: 'merge', head, revision: 1, approved: true };

  await assert.rejects(publish(input, io), TypeError);

  assert.deepEqual(writes, []);
});

test('publish: success without a durable reservation cannot start a mutation', async () => {
  const { invoke, io, writes } = fixture('merge');
  io.write = () => 'success';

  const result = await invoke();

  assert.equal(writes.length, 0);
  assert.equal(result.reason, 'reservation-unconfirmed');
});

test('publish: merged but missing cleanup grant preserves resources', async () => {
  const { state, writes, invoke } = fixture('cleanup');
  state.active.pop();

  const result = await invoke();

  assert.equal(result.reason, 'cleanup-approval');
  assert.deepEqual(writes, []);
});

/** @type {[string, (input: ReturnType<typeof fixture>) => void][]} */
const invalidBindings = [
  ['missing IDs', ({ facts, obs }) => {
    delete facts.review?.reviewDigest;
    delete facts.local?.reviewDigest;
    delete facts.local?.environmentDigest;
    delete obs.localEnvironmentDigest;
  }],
  ['missing request flag', ({ facts }) => { delete facts.localRequested; }],
  ['missing receipt', ({ facts }) => { delete facts.local; }],
  ['missing local review', ({ facts }) => { delete facts.local?.reviewDigest; }],
  ['missing current environment', ({ obs }) => { delete obs.localEnvironmentDigest; }],
  ['changed review', ({ facts }) => { if (facts.review) { facts.review.reviewDigest = digest('again'); } }],
  ['changed environment', ({ obs }) => { obs.localEnvironmentDigest = digest('new'); }],
  ['changed policy', ({ obs }) => { obs.policyDigest = digest('new'); }],
  ['stale local HEAD', ({ facts }) => { if (facts.local) { facts.local.head = previous; } }],
  ['failed local check', ({ facts }) => { if (facts.local) { facts.local.status = 'failed'; } }],
  ['matching invalid review IDs', ({ facts }) => {
    if (facts.review && facts.local) { facts.review.reviewDigest = facts.local.reviewDigest = 'invalid'; }
  }],
];
for (const [name, change] of invalidBindings) {
  test(`publish: cleanup with ${name} cannot reserve or execute`, async () => {
    const input = fixture('cleanup');
    change(input);
    const before = structuredClone(input.state);

    const result = await input.invoke();

    assert.equal(input.writes.length, 0);
    assert.deepEqual(input.state, before);
    assert.equal(result.reason, 'local-binding');
  });
}

test('publish: cleanup without a local request needs no local receipt', async () => {
  const { facts, invoke, writes } = fixture('cleanup');
  facts.localRequested = false;
  delete facts.local;

  const result = await invoke();

  assert.equal(result.status, 'pending');
  assert.equal(writes.length, 1);
});

test('publish: pending cleanup without worker history is still bound to the observed merge SHA', async () => {
  const { obs, remote, invoke, writes, state } = fixture('cleanup');
  const sent = await invoke();
  const before = structuredClone(state);
  remote.tip = null;
  Object.assign(obs.pr ?? {}, { mergeSha: tree });

  const mismatch = await invoke();

  assert.equal(mismatch.status, 'blocked');
  assert.deepEqual(state, before);
  Object.assign(obs.pr ?? {}, { mergeSha: previous });
  obs.tree = head;
  assert.equal((await invoke()).status, 'blocked');
  obs.tree = tree;
  const exact = await invoke();
  assert.deepEqual([exact.status, exact.key, writes.length], ['observed', sent.key, 1]);
});

test('publish: observing a completed merge does not require a new local verification', async () => {
  const { facts, obs, invoke, writes } = fixture('merge');
  await invoke();
  delete facts.local;
  Object.assign(obs.pr ?? {}, { state: 'MERGED', mergeSha: previous });

  const result = await invoke();

  assert.equal(result.status, 'observed');
  assert.equal(writes.length, 1);
});

test('publish: concurrent proposals and unverifiable success never repeat a write', async () => {
  const { invoke, writes } = fixture('merge');

  const results = await Promise.all([invoke(), invoke()]);

  assert.deepEqual(results.map(result => result.status).sort(), ['pending', 'stale']);
  assert.equal((await invoke()).reason, 'unconfirmed');
  assert.equal(writes.length, 1);
});

test('publish: changed review while observing invalidates even a same-revision proposal', async () => {
  const { io, remote, facts, invoke, writes } = fixture('merge');
  io.observe = () => {
    if (facts.review) { facts.review.reviewDigest = digest('replacement'); }
    return remote;
  };

  const result = await invoke();

  assert.equal(result.status, 'stale');
  assert.deepEqual(writes, []);
});

test('publish: a conflicting pending mutation cannot be replaced or used to adopt a PR', async () => {
  const { invoke, state, io, writes } = fixture('merge');
  await invoke();

  const result = await publish({ action: 'push', head, revision: state.revision }, io);

  assert.equal(result.reason, 'operation-mismatch');
  assert.equal(writes.length, 1);
});

test('publish: missing branch requires its own checked push before PR creation', async () => {
  const { remote, invoke, writes, facts } = fixture('create-pr');
  remote.tip = null;
  facts.localRequested = false;
  delete facts.local;

  await invoke();

  assert.equal(writes[0].effect, 'push');
  assert.equal(writes[0].previous, null);
  remote.tip = head;
  assert.equal((await invoke()).status, 'observed');
  assert.equal(writes.length, 1);
});

for (const action of ['create-pr', 'push', 'merge', 'cleanup']) {
  test(`publish: pending ${action} rejects a changed stored PR link despite exact remote success`, async () => {
    const { facts, remote, obs, invoke, writes, state } = fixture(action);
    await invoke();
    remote.tip = action === 'cleanup' ? null : head;
    remote.marker = writes[0].key;
    obs.pr = action === 'merge' || action === 'cleanup'
      ? { number: 13, baseRef, head, state: 'MERGED', mergeSha: previous }
      : { number: 13, baseRef, head, state: 'OPEN' };
    facts.links = [{ issue, number: 13, head: action === 'push' ? head : previous }];
    const before = structuredClone(state);

    const result = await invoke();

    assert.equal(result.reason, 'operation-mismatch');
    assert.equal(result.link, undefined);
    assert.deepEqual(state, before);
    assert.equal(writes.length, 1);
  });

  test(`publish: lost ${action} response reconnects only to the exact remote result`, async () => {
    const { io, remote, obs, invoke, writes, state } = fixture(action);
    io.execute = operation => { writes.push(operation); throw new Error('disconnect'); };
    await assert.rejects(invoke(), /disconnect/);
    assert.equal((await invoke()).reason, 'unconfirmed');
    remote.tip = action === 'cleanup' ? null : head;
    if (action === 'create-pr') {
      obs.pr = { number: 13, baseRef, head, state: 'OPEN' };
      assert.equal((await invoke()).status, 'blocked');
      remote.marker = writes[0].key;
    } else if (action === 'merge') {
      Object.assign(obs.pr ?? {}, { state: 'MERGED', mergeSha: previous });
    } else if (action === 'push' && obs.pr) {
      obs.pr.head = head;
    }

    const result = await invoke();

    assert.equal(result.status, 'observed');
    assert.deepEqual(result.link, { issue, number: 13, head });
    assert.equal(writes.length, 1);
    assert.deepEqual(state.pending, writes[0]);
  });
}

test('publish: conflicting stored links cannot establish a pending merge result', async () => {
  const { facts, obs, invoke, writes } = fixture('merge');
  await invoke();
  facts.links.push({ issue, number: 14, head });
  Object.assign(obs.pr ?? {}, { state: 'MERGED', mergeSha: previous });

  const result = await invoke();

  assert.equal(result.reason, 'operation-mismatch');
  assert.equal(writes.length, 1);
});

test('publish: an unrelated old HEAD cannot stand in for the pre-push link', async () => {
  const { facts, remote, obs, invoke, writes } = fixture('push');
  await invoke();
  facts.links[0].head = 'd'.repeat(40);
  remote.tip = head;
  if (obs.pr) { obs.pr.head = head; }

  const result = await invoke();

  assert.equal(result.reason, 'operation-mismatch');
  assert.equal(writes.length, 1);
});

test('publish: a marked new PR cannot reuse another issue’s stored number', async () => {
  const { facts, remote, obs, invoke, writes } = fixture('create-pr');
  await invoke();
  facts.links.push({ issue: 8, number: 13, head });
  remote.marker = writes[0].key;
  obs.pr = { number: 13, baseRef, head, state: 'OPEN' };

  const result = await invoke();

  assert.equal(result.reason, 'operation-mismatch');
  assert.equal(writes.length, 1);
});
