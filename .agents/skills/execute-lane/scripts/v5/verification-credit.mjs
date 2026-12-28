import { isDeepStrictEqual } from 'node:util';
import { coversVerification } from './review-credit.mjs';

// A bound replacement retires prior credit even if it never returns a
// grade. Failed legacy receipts are obligations, not local success credit.
export function replaceCredit(facts, start, passed = false) {
  const next = { ...facts };
  if (next.local?.status === 'passed') { delete next.local; }
  if (start.action !== 'verify-local') {
    delete next.verification;
    delete next.review;
  }
  if (passed) {
    const { head, tree, contractDigest, policyDigest, reviewDigest, environmentDigest } = start;
    const receipt = { head, tree, contractDigest, status: 'passed' };
    if (start.action === 'verify-local') {
      next.local = { ...receipt, policyDigest, reviewDigest, environmentDigest };
    } else { next.verification = receipt; }
  }
  return next;
}

// Replay the same transitions in execution order. An adapter may omit a
// receipt to request new work, but cannot supply a retired one in its place.
export function admittedCredit(facts, newestFirst) {
  const next = { ...facts };
  let latest;
  let reverified = false;
  let earned = {};
  for (const event of newestFirst.toReversed()) {
    const { start, result } = event;
    if (result.status === 'not-started' || result.replacement === null) { continue; }
    const eligible = result.status === 'passed' && result.eligible === true;
    if (start.action === 'verify' && eligible) {
      reverified = latest !== undefined;
      latest = event;
    }
    earned = replaceCredit(earned, start, eligible);
  }
  // A legacy single-verification projection is unambiguous. Once replaced,
  // only an acceptance over the latest eligible result can restore review.
  if (next.review) {
    const { review } = next;
    const current = earned.verification && review.head === earned.verification.head
      && review.tree === earned.verification.tree && review.contractDigest === earned.verification.contractDigest;
    const legacy = !reverified && review.acceptanceDigest === undefined && review.acceptancePath === undefined;
    if (!current || (!legacy && !coversVerification(review, latest))) { delete next.review; }
  }
  for (const field of ['verification', 'local']) {
    if (next[field]?.status === 'passed' && !isDeepStrictEqual(next[field], earned[field])) { delete next[field]; }
  }
  return next;
}
