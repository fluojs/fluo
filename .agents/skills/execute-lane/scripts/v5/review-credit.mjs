import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { exactKeys, isDigest } from './contract.mjs';
import { readEvent, requireEvidence } from './evidence.mjs';
import { acceptedChecks, parseReviewRecord, pin } from './review.mjs';

// A line of named byte lengths delimits binary streams, including empty
// ones. Each check carries its own exact settlement and assignment.
function packet({ id, parts }) {
  const lengths = Object.entries(parts).map(([name, bytes]) => [name, bytes.length]);
  const header = Buffer.from(`${JSON.stringify({ id, lengths })}\n`);
  return Buffer.concat([header, ...Object.values(parts)]);
}

export function prepareChecks(directory, owner, verification) {
  const { start, result, originals } = readEvent(owner, verification, true);
  requireEvidence(originals.length && result.checked.status === 'complete' && result.close.completed === true
    && start.head === result.target.head && start.tree === result.target.tree && !result.target.dirty,
  'expected an eligible verification');
  return originals.map(check => ({
    id: check.id, ...pin(directory, packet(check), true),
  }));
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Existing adapters also deliver the original records separated by LF
// followed by the streams in receipt order. Compare the entire framing;
// a substring or a receipt containing paths is never delivery.
function matchesOriginal(reference, check) {
  if (reference.id !== check.id) { return false; }
  if (reference.sha256 === hash(packet(check))) { return true; }
  const { result, input, receipt, ...streams } = check.parts;
  const lf = Buffer.from('\n');
  if (reference.sha256 === hash(Buffer.concat([result, lf, input, lf, receipt, lf, ...Object.values(streams)]))) {
    return true;
  }
  const bytes = readFileSync(reference.path);
  if (hash(bytes) !== reference.sha256) { return false; }
  const record = parseReviewRecord(new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'original');
  if (!exactKeys(record, Object.keys(check.parts))) { return false; }
  return Object.entries(check.parts).every(([name, raw]) => {
    const field = record[name];
    if (typeof field === 'string') { return Buffer.from(field).equals(raw); }
    if (Object.hasOwn(streams, name)) { return isDeepStrictEqual(field, raw.toJSON()); }
    return isDeepStrictEqual(field, JSON.parse(raw));
  });
}

export function coversVerification(review, event) {
  if (!event || !isDigest(review.acceptanceDigest) || typeof review.acceptancePath !== 'string'
    || basename(review.acceptancePath) !== review.acceptanceDigest) { return false; }
  try {
    const checks = acceptedChecks(review);
    const actual = event.originals;
    return checks.length === actual.length && actual.every((check, i) => matchesOriginal(checks[i], check));
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error.code === 'ENOENT') { return false; }
    throw error;
  }
}
