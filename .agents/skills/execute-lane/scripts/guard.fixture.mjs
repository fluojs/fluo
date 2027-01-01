import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

import { approvalBinding } from '../../create-ledger/scripts/approval-contracts.mjs';
import { contractDigest, issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { reviewDispatch, reviewInputDigest } from '../../review-head/scripts/contracts.mjs';
import { searchArtifactDigest } from '../../../workflow-contracts/contracts.mjs';
import { prepareRun } from '../../search-issue/scripts/contracts.mjs';
import { buildLedger } from '../../search-issue/scripts/ledger.mjs';
import { applyTriage, renderIssue } from '../../search-issue/scripts/registration.mjs';
import { productionInputsPath, productionManifestDigest } from '../../../../tooling/governance/package-production-inputs.mjs';

const source = resolve(import.meta.dirname, '../../../..');
const repository = 'example/fluo';
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
  COREPACK_ENABLE_NETWORK: '0', npm_config_offline: 'true',
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe', encoding: 'utf8' }).trim();

export function registration(root, issue, repositoryName = issue.repository) {
  const scenario = JSON.parse(readFileSync(resolve(source,
    'tooling/governance/fixtures/search-issue-native/full-registration.json'), 'utf8'));
  scenario.repository = repositoryName;
  scenario.fake_issue_numbers.D1 = issue.number;
  const prepared = prepareRun(scenario);
  const run = buildLedger(prepared);
  const registered = applyTriage({ ledger: run, domain: prepared.domain, scenario }).ledger;
  const [receipt] = registered.registration_results;
  const [draft] = run.drafts;
  const original = { ...issue, title: draft.title, body: renderIssue(run, draft) };
  const directory = resolve(root, '.omo/search-issue/registrations', run.run_id);
  mkdirSync(directory, { recursive: true });
  const file = resolve(directory, 'ledger.json');
  const save = patch => writeFileSync(file, JSON.stringify({ ...registered, ...patch }));
  const pending = { pending_issue_digest: receipt.issue_digest, registration_results: [] };
  return { file, save, receipt, original, pending, runId: run.run_id };
}

function publish(root, registered, retryPolicy, prerequisite) {
  const { intake, artifacts, plan, approvals, recommend_issues, recommended_issue_numbers } = JSON.parse(
    readFileSync(resolve(source, 'tooling/governance/fixtures/create-lane-native/valid-multi-issue.json'), 'utf8'));
  const { artifact_path } = intake;
  const artifact = artifacts[artifact_path];
  artifact.repository = repository;
  plan.dependency_graph['4103'] = [prerequisite];
  plan.dependency_reasons[0].depends_on = prerequisite;
  if (registered) {
    artifact.issue_digests = [issueDigest(registered), issueDigest({ title: 'Other', body: 'Another issue' })];
  }
  artifact.sha256 = searchArtifactDigest(artifact);
  plan.source.sha256 = artifact.sha256;
  mkdirSync(dirname(resolve(root, artifact_path)), { recursive: true });
  writeFileSync(resolve(root, artifact_path), JSON.stringify(artifact));
  if (retryPolicy) { plan.retry_policy = retryPolicy; }
  for (const approval of approvals) {
    approval.binding_sha256 = approvalBinding(approval, artifact, plan);
  }
  const path = resolve(root, 'input.json');
  writeFileSync(path, JSON.stringify({ artifact_path, plan, approvals, recommend_issues, recommended_issue_numbers }));
  const result = JSON.parse(execFileSync(process.execPath, [
    resolve(import.meta.dirname, '../../create-ledger/scripts/publish.mjs'), '--input', path, '--root', root,
  ], { cwd: root, env }));
  assert.equal(result.status, 'ready');
  return result.ledger;
}

function check(root, cwd, command) {
  const [program, ...args] = command.split(' ');
  const { status, signal, stdout, stderr, error } = spawnSync(program, args, {
    cwd, env: { ...env, NODE_TEST_CONTEXT: undefined }, encoding: 'utf8',
  });
  assert.ifError(error);
  assert.equal(status, 0, stderr);
  const log = resolve(root, `${randomUUID()}.log`);
  writeFileSync(log, stdout + stderr);
  return { command, exitCode: status, signal, log, sha256: hash(readFileSync(log)) };
}

// Simulate a fresh host delivery only when the test actually replaces its reviewers' responses.
export function recordReturns(proof) {
  const { binding, reviewInput, reviews, reviewTasks } = proof;
  const policy = { active_axes: binding.axes, sha256: binding.digest, work_sha256: contractDigest(binding),
    review_input_sha256: contractDigest(reviewInput) };
  for (const review of reviews) {
    const task = reviewTasks[review.reviewer];
    const dispatch = reviewDispatch({ task_id: task.assigned, subagent_type: review.agent },
      review.reviewer, binding.head, policy, reviewInput.id);
    const completion = ({ verdict_signal, blockers, evidence, observations }) => ({
      task_id: task.returned, agent_type: review.agent, status: 'completed', delivery: reviewInput.id,
      final_response: JSON.stringify({ verdict_signal, blockers, evidence, observations }),
    });
    task.source = { dispatch, completion: completion(review),
      ...(task.original && { original: completion(task.original.review) }) };
  }
}

export function fixture(t, registered, retryPolicy, prerequisite = 4101) {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'fluo-guard-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'remote', 'add', 'origin', `https://github.com/${repository}.git`);
  writeFileSync(resolve(root, '.gitignore'), '.omo/\n.worktrees/\n*.log\ninput.json\n');
  const workspace = { name: 'fixture', private: true, scripts: { 'test:node': 'node fixture.mjs' } };
  const manifest = { name: '@fluojs/fixture', version: '1.0.0', files: ['dist'], publishConfig: { access: 'public' } };
  mkdirSync(resolve(root, 'packages/fixture'), { recursive: true });
  mkdirSync(dirname(resolve(root, productionInputsPath)), { recursive: true });
  writeFileSync(resolve(root, 'package.json'), JSON.stringify(workspace));
  writeFileSync(resolve(root, 'packages/fixture/package.json'), JSON.stringify(manifest));
  writeFileSync(resolve(root, 'fixture.mjs'), "import assert from 'node:assert/strict';\nassert.equal(JSON.parse('42'), Number('42'));\n");
  writeFileSync(resolve(root, 'README.md'), '# Fixture\n');
  writeFileSync(resolve(root, productionInputsPath), JSON.stringify({
    version: 1, owner: 'fixture',
    packages: [{ name: manifest.name, owner: 'fixture', inputs: [], nonProduction: [] }],
    manifests: { 'package.json': productionManifestDigest(workspace), 'packages/fixture/package.json': productionManifestDigest(manifest) },
    nonProduction: [{ path: 'README.md', testsOnly: false }],
    producers: [{ id: 'fixture', owner: 'fixture', consumers: [manifest.name],
      inputs: [{ path: 'fixture.mjs', excludeTests: false }], definitions: {} }],
  }));
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  const ledger = publish(root, registered, retryPolicy, prerequisite);
  copyFileSync(resolve(source, '.omo/omo.jsonc'), resolve(root, '.omo/omo.jsonc'));
  const issue = { repository, state: 'OPEN', number: 4103, title: 'Check the runtime fix',
    body: 'Verify that parsing 42 yields a number and preserves its value. Run node --check fixture.mjs.', ...registered };
  const branch = `issue-${issue.number}`;
  const cwd = resolve(root, '.worktrees', branch);
  git(root, 'worktree', 'add', '-b', branch, cwd, base);
  const input = { ledger, repository, branch, base, issue, token: randomUUID(), axes: ['contract'],
    dependencies: { [prerequisite]: { repository, number: prerequisite, state: 'MERGED', mergeSha: base } },
    expectedTip: null, prNumber: null, remote: { repository, issue: issue.number, branch, tip: null, prs: [] } };
  const ownAt = (checkout, action, ...args) => JSON.parse(execFileSync(process.execPath, [
    resolve(import.meta.dirname, 'ownership.mjs'), action, repository, String(issue.number),
    ...(action === 'finish' ? [] : [input.token]), ...args,
  ], { cwd: checkout, env, stdio: 'pipe' }));
  const own = ownAt.bind(null, cwd);
  own('claim', '--workers-closed');
  writeFileSync(resolve(cwd, 'fixture.mjs'), "import assert from 'node:assert/strict';\nassert.equal(JSON.parse('42'), 42);\n");
  mkdirSync(resolve(cwd, '.changeset'));
  writeFileSync(resolve(cwd, '.changeset/fixture.md'), '---\n"@fluojs/fixture": patch\n---\n\nVerify numeric parsing.\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-m', 'check numeric parsing');
  const head = git(cwd, 'rev-parse', 'HEAD');
  const run = (action, request = input) => spawnSync(process.execPath, [
    resolve(import.meta.dirname, 'guard.mjs'), action,
  ], { cwd: root, env, input: JSON.stringify(request), encoding: 'utf8' });
  function allow(action, request = input) {
    const result = run(action, request);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  function deny(action, reason, request = input) {
    const result = run(action, request);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, reason);
  }
  const axes = ['contract', 'code', 'verification'];
  const digest = issueDigest(issue);
  const binding = { repository, issue: issue.number, digest, branch, base, mergeBase: base, head, axes, checks: ['pnpm test:node'],
    attempt: hash(input.token), intake: hash(readFileSync(resolve(root, ledger))) };
  const runCheck = (target, command) => ({ work_sha256: contractDigest(target), ...check(root, cwd, command) });
  function collect(target, commands = ['node --check fixture.mjs', 'pnpm test:node'], afterReviewNode) {
    const work = contractDigest(target);
    const checks = commands.map(command => runCheck(target, command));
    const reviewInput = { id: randomUUID(), checks: structuredClone(checks), artifacts: [] };
    if (afterReviewNode !== undefined) reviewInput.afterReviewNode = afterReviewNode;
    const delivery = reviewInputDigest(reviewInput, checks, { binding: target, cwd });
    const reviewTasks = Object.fromEntries(target.axes.map(axis => {
      const assigned = randomUUID();
      return [axis, { assigned, returned: assigned }];
    }));
    const proof = { binding: target, local: null, checks, reviewInput, reviewTasks,
      reviews: target.axes.map(reviewer => ({
        reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: target.head,
        review_input_sha256: delivery,
        preflight_sha256: target.digest, work_sha256: work, verdict_signal: 'PASS', blockers: [], observations: [],
        evidence: [{ acceptance: 'Parsing 42: strict equality verifies numeric type and value.', locations: ['fixture.mjs:2'] }],
      })) };
    recordReturns(proof);
    return proof;
  }
  input.proof = collect(binding);
  const pr = { number: 77, state: 'OPEN', repository, issue: issue.number, headBranch: branch, baseBranch: 'main',
    headSha: head, draft: false, unresolved: 0, mergeable: 'MERGEABLE', verify: { headSha: head, conclusion: 'SUCCESS' } };
  return { root, cwd, head, input, pr, own, ownAt, allow, deny, collect, runCheck };
}
