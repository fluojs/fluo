/** @typedef {Readonly<{lane:string, issue:number, revision:number, owner:string, purposeVersion:string}>} Binding */
/** @param {unknown} field */
const text = field => typeof field === 'string' && field.trim().length > 0;

/** @param {Binding} binding */
function snapshot({ lane, issue, revision, owner, purposeVersion }) {
  if (!text(lane) || !Number.isSafeInteger(issue) || issue < 1 ||
      !Number.isSafeInteger(revision) || revision < 0 || !text(owner) || !text(purposeVersion)) {
    throw new TypeError('Invalid observation binding');
  }
  return Object.freeze({ lane, issue, revision, owner, purposeVersion });
}

// The store projects the owner epoch and target digest, not just a stage
// name. Only local read/compare/write belongs in its synchronous lane lock.
/**
 * @template T
 * @param {{read:()=>Binding, withLock:<R>(record:()=>R)=>R, write:(result:T, expected:Binding)=>void}} store
 * @param {(expected:Binding, signal?:AbortSignal)=>T|Promise<T>} observe
 * @param {AbortSignal} [signal]
 */
export async function observeAndRecord(store, observe, signal) {
  signal?.throwIfAborted();
  const expected = snapshot(store.read());
  const result = await observe(expected, signal);
  signal?.throwIfAborted();
  if (result === undefined || result === null) {
    return { status: 'waiting', wakeOn: 'fresh-observation' };
  }
  return store.withLock(() => {
    signal?.throwIfAborted();
    const current = store.read();
    if (!current || current.lane !== expected.lane || current.issue !== expected.issue ||
        current.owner !== expected.owner || current.revision !== expected.revision ||
        current.purposeVersion !== expected.purposeVersion) {
      return { status: 'stale', wakeOn: 'fresh-observation' };
    }
    store.write(result, expected);
    return { status: 'recorded' };
  });
}
