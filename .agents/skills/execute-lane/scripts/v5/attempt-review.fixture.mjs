import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digest, parseIntake } from './contract.mjs';
import { inspectChecks, load } from './evidence.mjs';
import { prepareChecks } from './review-credit.mjs';
import { aggregateReview, prepareReview, readReview } from './review.mjs';

function verification(lane) {
  for (let ref = lane.read().last; ref;) {
    const directory = dirname(ref.path);
    const result = load(directory, ref);
    const start = load(directory, result.input);
    if (start.action === 'verify' && result.eligible) {
      assert.equal(result.status, 'passed');
      assert.equal(inspectChecks(directory, start, result.close.checks).status, 'complete');
      return { ref, result };
    }
    ref = result.previous;
  }
  assert.fail('No verified original for the review');
}

// Exercise the actual detached review protocol. The only simulated inputs
// are the independent reviewers' answers, never the check or its receipt.
export function reviewWave(lane, revision = lane.read().revision, originals) {
  const { candidate, text, facts } = lane.read();
  const { head, tree } = candidate;
  const { contract } = facts;
  const { ref, result } = verification(lane);
  const directory = join(lane.root, '.omo', 'reviews');
  const checkout = join(lane.root, 'detached');
  mkdirSync(directory, { recursive: true });
  if (!existsSync(checkout)) {
    lane.git('clone', '-q', '--no-hardlinks', '--no-checkout', '.', checkout);
    lane.git('-C', checkout, 'switch', '-q', '--detach', head);
  }
  const checks = originals ?? prepareChecks(directory, lane.lead().owner, ref);
  const anchors = [{ acceptance: '42', location: 'answer:1', check: 'answer' }];
  const input = { intake: parseIntake(text, lane.live.repository), contract, issueText: lane.issueText,
    checkout, head, tree, revision, approved: [], policyDigest: lane.live.policyDigest, checks, directory, anchors };
  const prepared = prepareReview(input);
  assert.equal(prepared.kind, 'prepared', JSON.stringify(prepared));
  const acceptanceId = digest(randomUUID());
  const confirmed = [];
  const rows = prepared.assignments.map(assignment => {
    const { axis, dispatch, manifest } = assignment;
    const read = readReview(assignment, (file, offset, bytes) =>
      readFileSync(file).subarray(offset, offset + bytes.length));
    const vote = { axis, agent: dispatch.subagent_type, head, contractDigest: contract.digest,
      commonDigest: manifest.sha256, verdict: 'PASS', evidence: [{ acceptance: '42', location: 'answer:1',
        claim: `${axis}: the committed answer is 42`, observation: 'answer=42 and the answer check completed with exit 0' }] };
    const file = join(directory, `${acceptanceId}-${axis}.json`);
    writeFileSync(file, JSON.stringify(vote), { flag: 'wx', mode: 0o400 });
    const raw = readFileSync(file, 'utf8');
    assert.equal(readFileSync(join(checkout, 'answer'), 'utf8'), '42');
    assert.equal(result.target.head, head);
    assert.equal(result.target.tree, tree);
    assert.equal(result.close.checks.find(check => check.id === 'answer').exit, 0);
    confirmed.push(digest(vote));
    return { axis, raw, read };
  });
  const accepted = aggregateReview(input, rows, acceptanceId, confirmed);
  assert.equal(accepted.kind, 'review', JSON.stringify(accepted));
  assert.equal(accepted.review.status, 'passed');
  writeFileSync(join(directory, `${acceptanceId}.json`),
    JSON.stringify({ input, rows, acceptanceId, confirmed, accepted }), { flag: 'wx', mode: 0o400 });
  return { input, rows, acceptanceId, confirmed, review: accepted.review };
}

export function review(lane, localRequested) {
  lane.update({ localRequested, review: reviewWave(lane).review });
}
