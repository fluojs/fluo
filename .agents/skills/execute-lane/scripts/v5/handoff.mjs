import { isDeepStrictEqual } from 'node:util';
import { inspectInputs } from './inputs.mjs';
import { currentAttempt } from './observation.mjs';
import { ownershipCommit } from './ownership.mjs';

// A current view can itself run Git. Include that call in the read set's
// lifetime, after preparing every byte, before taking the shared writer.
export function handoff(owner, prepare, view) {
  function currentMatches() {
    if (!view) { return true; }
    const current = currentAttempt(view.io);
    return isDeepStrictEqual(view.select ? view.select(current) : current, view.expected);
  }
  const { result: fence, confirm } = inspectInputs(() => {
    const { commit, layout } = ownershipCommit(owner);
    const result = prepare(layout);
    return result && currentMatches() ? { result, commit } : null;
  }, currentMatches);
  return fence && { ...fence, recheck() {
    if (!currentMatches()) { return false; }
    confirm();
    return true;
  } };
}
