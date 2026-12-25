import assert from 'node:assert/strict';
import test from 'node:test';
import { observeAndRecord } from './observation.mjs';

function fixture() {
  const current = { lane: 'lane', issue: 7, revision: 1, owner: 'epoch', purposeVersion: 'head-A', result: '' };
  let locked = false;
  return {
    current,
    read: () => current,
    /** @template T @param {()=>T} record */
    withLock(record) {
      assert.equal(locked, false);
      locked = true;
      try { return record(); } finally { locked = false; }
    },
    /** @param {string} result */
    write(result) {
      assert.equal(locked, true);
      current.result = result;
      current.revision++;
    },
  };
}

test('observeAndRecord: sibling commits while lookup is held; late revision cannot overwrite it',
  { timeout: 5000 }, async () => {
    const store = fixture();
    /** @type {PromiseWithResolvers<string>} */
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const slow = observeAndRecord(store, () => {
      started.resolve(undefined);
      return gate.promise;
    });
    await started.promise;
    const sibling = { ...store, read: () => ({ ...store.current, issue: 8 }) };

    const result = await observeAndRecord(sibling, () => 'sibling');
    gate.resolve('stale');

    assert.equal(result.status, 'recorded');
    assert.equal((await slow).status, 'stale');
    assert.equal(store.current.result, 'sibling');
    assert.equal(store.current.revision, 2);
  });

for (const [field, replacement] of Object.entries({ owner: 'new', purposeVersion: 'head-B', issue: 9, lane: 'other' })) {
  test(`observeAndRecord: changed ${field} invalidates a same-revision observation`, async () => {
    const store = fixture();

    const result = await observeAndRecord(store, () => {
      Object.assign(store.current, { [field]: replacement });
      return 'stale';
    });

    assert.equal(result.status, 'stale');
    assert.equal(store.current.revision, 1);
  });
}

test('observeAndRecord: cancellation before a late success leaves the original revision untouched', async () => {
  const store = fixture();
  const controller = new AbortController();

  const outcome = observeAndRecord(store, () => {
    controller.abort();
    return 'late';
  }, controller.signal);

  await assert.rejects(outcome, { name: 'AbortError' });
  assert.equal(store.current.revision, 1);
});
