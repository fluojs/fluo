import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture, recordReturns } from './guard.fixture.mjs';
import { contractDigest } from '../../issue-preflight/scripts/contracts.mjs';
import * as contracts from '../../review-head/scripts/contracts.mjs';

test('only one declared selected Node check may extend the complete dispatch snapshot', t => {
  const { cwd, input, allow, deny } = fixture(t);
  const { proof } = input;
  const { binding, checks, reviewInput, reviews } = proof;
  const [focused, node] = checks;
  const pending = { ...reviewInput, checks: [focused], afterReviewNode: node.command };
  const prepare = (delivery, available) => contracts.reviewInputDigest(delivery, available, { binding, cwd });
  assert.throws(() => prepare(pending, checks), /review input/);
  assert.throws(() => prepare({ ...pending, checks }, checks), /review input/);
  assert.throws(() => prepare({ ...reviewInput, checks: [focused] }, [focused]), /review input/);
  assert.throws(() => prepare({ ...reviewInput, checks: [node] }, [node]), /review input/);
  const extra = { ...focused, command: 'node fixture.mjs' };
  assert.throws(() => prepare(reviewInput, [extra, ...checks]), /review input/);
  const companion = { ...binding, checks: [...binding.checks, extra.command] };
  const missing = checks.map(c => ({ ...c, work_sha256: contractDigest(companion) }));
  assert.throws(() => contracts.reviewInputDigest({ ...reviewInput, checks: missing }, missing,
    { binding: companion, cwd }), /companion/);
  proof.reviewInput = pending;
  deny('push', /stale review input/);
  const digest = prepare(pending, [focused]);
  proof.reviews = reviews.map(r => ({ ...r, review_input_sha256: digest }));
  recordReturns(proof);
  allow('push');
  proof.checks = [focused, node, node];
  deny('push', /review input/);
  proof.checks = [node, focused];
  deny('push', /review input/);
  proof.checks = checks;
  proof.reviewInput = { ...pending, afterReviewNode: 'pnpm verify' };
  proof.reviews = reviews.map(r => ({ ...r, review_input_sha256: contractDigest(proof.reviewInput) }));
  deny('push', /review input/);
  const unselected = { ...binding, checks: [] };
  const direct = [{ ...focused, work_sha256: contractDigest(unselected) }];
  assert.throws(() => contracts.reviewInputDigest({ ...pending, checks: direct }, direct,
    { binding: unselected, cwd }), /review input/);
});

test('format reissue requires the actual returning task and every original evidence entry', t => {
  const { input, allow, deny } = fixture(t);
  const { proof } = input;
  const review = proof.reviews[2];
  const [entry] = review.evidence;
  const analysis = 'Strict equality excludes strings.';
  const original = { ...review, evidence: [{ ...entry, analysis }, entry] };
  const raw = structuredClone(original);
  proof.reviews[2] = original;
  deny('push', /evidence/);
  const assigned = 'verification-task';
  const task = { assigned, returned: assigned, original: { task: assigned, review: original } };
  proof.reviewTasks = { ...proof.reviewTasks, verification: task };
  proof.reviews[2] = review;
  deny('push', /changed review/);
  const evidence = [{ ...entry, acceptance: `${entry.acceptance}\n${analysis}` }, entry];
  const corrected = { ...review, evidence };
  proof.reviews[2] = corrected;
  recordReturns(proof);
  allow('push');
  const firstReply = task.source.original.final_response;
  task.source.original.final_response = `{"verdict_signal":"BLOCK",${firstReply.slice(1)}`;
  deny('push', /duplicate review source key/);
  task.source.original.final_response = firstReply;
  for (const patch of [
    { evidence: [entry, entry] }, { evidence: [evidence[0]] },
    { evidence: [evidence[0], { ...entry, locations: ['fixture.mjs:1'] }] },
    { observations: ['New interpretation'] },
  ]) {
    proof.reviews[2] = { ...corrected, ...patch };
    deny('push', /changed review/);
  }
  proof.reviews[2] = corrected;
  task.returned = 'another-task';
  deny('push', /task/);
  task.returned = assigned;
  task.original.task = 'another-task';
  deny('push', /task/);
  task.original.task = assigned;
  const reject = patch => deny('push', /task/, { ...input, proof: { ...proof, reviewTasks: {
    ...proof.reviewTasks, verification: patch,
  } } });
  reject({ ...task, refused: true });
  reject({ ...task, unavailable: true });
  reject(proof.reviewTasks.code);
  reject(undefined);
  assert.deepEqual(original, raw);
});

test('a real code BLOCK cannot be recast as malformed or upgraded by reissue', t => {
  const { input, deny } = fixture(t);
  const { proof } = input;
  const code = proof.reviews[1];
  const task = proof.reviewTasks.code;
  const blocker = { reviewer: 'code', signature: 'negative', status: 'unresolved',
    evidence: 'fixture.mjs:2 does not cover negative values', fix_back_eligible: true };
  const blocked = { ...code, verdict_signal: 'BLOCK', blockers: [blocker] };
  proof.reviews[1] = blocked;
  deny('push', /review did not pass/);
  task.original = { task: task.assigned, review: blocked };
  proof.reviews[1] = code;
  deny('push', /format/);
  const [entry] = code.evidence;
  const analysis = 'Only 42 is covered.';
  task.original.review = { ...blocked, evidence: [{ ...entry, analysis }] };
  const evidence = [{ ...entry, acceptance: `${entry.acceptance} ${analysis}` }];
  proof.reviews[1] = { ...blocked, evidence };
  deny('push', /review did not pass/);
  proof.reviews[1] = { ...code, evidence };
  deny('push', /changed review/);
});

test('a lead sending the wrong log cannot publish until all recipients review the actual original', t => {
  const { root, cwd, input, allow, deny, own } = fixture(t);
  const { proof } = input;
  const { binding, checks, reviews } = proof;
  const [focused, node] = checks;
  const log = join(root, 'previous-head.log');
  copyFileSync(focused.log, log);
  const { axes } = allow('inspect');
  proof.reviewInput = { id: randomUUID(), checks: [{ ...focused, log }, node], artifacts: [] };
  deny('push', /review input/);
  const wrong = reviews.map(r => ({ ...r, review_input_sha256: contractDigest(proof.reviewInput) }));
  proof.reviews = wrong;
  deny('push', /review input/);
  deny('accept-local', /review input/);
  const { reservation } = own('reserve', 'review', ...axes);
  deny('push', /reservation/);
  assert.throws(() => own('reserve', 'review', 'verification'), /floor/);
  assert.throws(() => contracts.reviewInputDigest(proof.reviewInput, checks, { binding, cwd }), /review input/);
  proof.reviewInput = { id: randomUUID(), checks: structuredClone(checks), artifacts: [] };
  const digest = contracts.reviewInputDigest(proof.reviewInput, checks, { binding, cwd });
  const fresh = reviews.map(r => ({ ...r, review_input_sha256: digest }));
  assert.throws(() => own('finish', reservation), /closure/);
  own('finish', reservation, '--workers-closed');
  for (const stale of wrong) {
    proof.reviews = fresh.map(r => r.reviewer === stale.reviewer ? stale : r);
    deny('push', /stale review input/);
  }
  proof.reviews = fresh;
  recordReturns(proof);
  allow('push');
  writeFileSync(focused.log, 'different results');
  assert.throws(() => contracts.reviewInputDigest(proof.reviewInput, checks, { binding, cwd }), /changed review artifact/);
});

test('supplemental observations require current original bytes, HEAD and work at both boundaries', t => {
  const { root, cwd, input, allow, deny } = fixture(t);
  const { binding, work_sha256 } = allow('inspect');
  const { proof } = input;
  const path = join(root, 'reconnect.json');
  const observe = patch => {
    const bytes = JSON.stringify({ head: binding.head, work_sha256, ids: ['B:5'], ...patch });
    writeFileSync(path, bytes);
    const artifacts = [{ path, sha256: createHash('sha256').update(bytes).digest('hex') }];
    proof.reviewInput = { id: randomUUID(), checks: structuredClone(proof.checks), artifacts };
  };
  const prepare = () => contracts.reviewInputDigest(proof.reviewInput, proof.checks, { binding, cwd });
  const respond = digest => proof.reviews.map(r => ({ ...r, review_input_sha256: digest }));
  for (const patch of [{ head: input.base }, { work_sha256: 'a'.repeat(64) }, { work_sha256: undefined }]) {
    observe(patch);
    deny('push', /review input|review artifact/);
    proof.reviews = respond(contractDigest(proof.reviewInput));
    assert.throws(prepare, /review artifact/);
    deny('push', /review artifact/);
  }
  const stale = proof.reviews;
  observe({});
  const fresh = respond(prepare());
  for (const old of stale) {
    proof.reviews = fresh.map(r => r.reviewer === old.reviewer ? old : r);
    deny('push', /stale review input/);
  }
  proof.reviews = fresh;
  recordReturns(proof);
  allow('push');
  const [artifact] = proof.reviewInput.artifacts;
  const missing = { ...proof.reviewInput, artifacts: [{ ...artifact, path: join(root, 'missing.json') }] };
  assert.throws(() => contracts.reviewInputDigest(missing, proof.checks, { binding, cwd }), /ENOENT/);
  deny('push', /ENOENT/, { ...input, proof: { ...proof, reviewInput: missing, reviews: respond(contractDigest(missing)) } });
  writeFileSync(path, JSON.stringify({ head: binding.head, work_sha256, ids: [] }));
  assert.throws(prepare, /changed review artifact/);
  deny('accept-local', /changed review artifact/);
});
