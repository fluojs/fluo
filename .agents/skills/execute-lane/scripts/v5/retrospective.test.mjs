import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { approvalBinding, digest, parseIntake } from './contract.mjs';
import { decideNext } from './decision.mjs';
import { recordObservation, retrospective } from './retrospective.mjs';

/** @param {import('node:test').TestContext} t */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'v5-retro-'));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, '.omo'));
  const config = join(root, '.omo/omo.jsonc');
  writeFileSync(config, '{"agents":{"fluo-retrospective":{}}}');
  const repository = 'owner/project';
  const baseRef = 'main';
  const head = 'a'.repeat(40);
  const issue = 7;
  const bodyDigest = digest('issue');
  const plan = { version: 5, lane: 'lane', repository, baseRef, baseSha: head, retryBudget: 0,
    issues: [{ issue, bodyDigest, scope: ['src/'], dependencies: [] }] };
  const approvals = ['admit', 'work'].map(id => {
    const grant = { id, issue, action: id, approved: true };
    return { ...grant, binding: approvalBinding(plan, grant) };
  });
  const text = JSON.stringify({ ...plan, approvals });
  const intake = parseIntake(text, repository);
  const facts = { issue, version: 5, intakeDigest: intake.intakeDigest, contract: null,
    links: [{ issue, number: 11, head }] };
  const obs = { repository, issue, bodyDigest, baseRef, baseSha: head, baseTip: head,
    issueState: 'CLOSED', ownership: 'idle', clean: true, resources: false, changedFiles: [],
    dependencies: [], approvals: approvals.map(a => a.binding), head, tree: head,
    pr: { number: 11, state: 'MERGED', head, baseRef, mergeSha: 'b'.repeat(40) } };
  const capture = (report = 'PASS') => recordObservation(root, intake, issue, 'review', { report });
  const request = () => retrospective(root, text, repository, [{ facts, obs }]);
  return { config, facts, obs, capture, request, decide: () => decideNext(text, facts, obs) };
}

test('retrospective: PASS observations cannot authorize outstanding cleanup or finish work', t => {
  const { facts, obs, capture, request, decide } = fixture(t);
  obs.resources = true;
  const before = structuredClone(facts);

  const event = capture();

  assert.match(event.path, /\/\.omo\/retros\//);
  assert.deepEqual(facts, before);
  assert.equal(decide().outcome, 'merged');
  assert.equal(decide().reason, 'cleanup-approval');
  assert.deepEqual(request(), { remaining: [7] });
});

test('retrospective: replay preserves the first failure and produces one read-only subject', t => {
  const { capture, request, decide } = fixture(t);
  const failure = capture('BLOCK');
  const bytes = readFileSync(failure.path);
  capture();
  assert.deepEqual(capture('BLOCK'), failure);

  const report = request();

  assert.deepEqual(readFileSync(failure.path), bytes);
  assert.equal(report.dispatch?.subagent_type, 'fluo-retrospective');
  assert.equal(report.events?.length, 2);
  assert.deepEqual(request(), report);
  assert.equal(decide().action, 'retrospective');
});

test('retrospective: missing analyst is input preparation, not a product defect', t => {
  const { config, request } = fixture(t);
  writeFileSync(config, '{"agents":{}}');

  assert.throws(request, { kind: 'input-preparation', fix_back_eligible: false });
});

test('retrospective: tampered evidence cannot reach the analyst', t => {
  const { capture, request } = fixture(t);
  const { path } = capture('BLOCK');
  writeFileSync(path, readFileSync(path, 'utf8').replace('BLOCK', 'PASS'));

  assert.throws(request, /Invalid retrospective observation/);
});
