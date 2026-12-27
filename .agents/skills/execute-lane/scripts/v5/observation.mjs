import { isAsyncFunction, isPromise } from 'node:util/types';

// Async observation runs only before entering an issue lock. A synchronous
// adapter can also supply the local view directly (e.g. a replacement lead).
/** @param {{observe:()=>unknown, current?:()=>unknown}} io */
export async function observeAttempt(io) {
  const sample = io.observe();
  const observed = structuredClone(await sample);
  if (isPromise(sample) && typeof io.current !== 'function') {
    throw new TypeError('Async observation requires a synchronous current view');
  }
  return observed;
}

/** @param {{observe:()=>unknown, current?:()=>unknown}} io */
export function currentAttempt(io) {
  const read = io.current ?? io.observe;
  if (isAsyncFunction(read)) { throw new TypeError('Expected a synchronous current view'); }
  return synchronous(read.call(io), 'current view');
}

/** @param {unknown} result @param {string} operation */
export function synchronous(result, operation) {
  if (isPromise(result)) {
    // A non-async function can still return a Promise. Keep its rejection
    // on the reported fault without delaying gate sealing on a hung view.
    const fault = new TypeError(`Expected a synchronous ${operation}`);
    result.catch(cause => { fault.cause = cause; });
    throw fault;
  }
  return result;
}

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
