import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { fixture, git, registration } from './guard.fixture.mjs';
import { contractDigest, issueDigest } from '../../issue-preflight/scripts/contracts.mjs';
import { searchArtifact } from '../../search-issue/scripts/publication.mjs';
import { productionManifestDigest } from '../../../../tooling/governance/package-production-inputs.mjs';
import { materializeReceipt } from '../../../../tooling/ci/fixtures/receipt.mjs';
import { buildVerificationPlan, digest, laneReviewKey, semanticPlanDigest } from '../../../../tooling/ci/local-verification.mjs';
import { imageKeyFor } from '../../../../tooling/ci/verification-environment.mjs';
import { collectIdentity } from '../../../../tooling/ci/verify-local.mjs';

test('origin: ownership and intake agree on GitHub aliases but not another fetch or push target', t => {
  const { root, allow, deny, input } = fixture(t);
  git(root, 'remote', 'set-url', 'origin', 'git@github.com:Example/Fluo.git');
  git(root, 'remote', 'set-url', '--push', 'origin', 'ssh://git@github.com/EXAMPLE/Fluo.git/');
  assert.equal(allow('issue').digest, input.proof.binding.digest);
  assert.equal(allow('inspect').binding.head, input.proof.binding.head);
  git(root, 'remote', 'set-url', 'origin', 'https://github.com/Example/Different.git');
  deny('issue', /origin/i);
  git(root, 'remote', 'set-url', 'origin', 'https://github.com/example/fluo');
  git(root, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/other');
  deny('inspect', /origin/i);
  const repository = 'example/other';
  git(root, 'remote', 'set-url', 'origin', `https://github.com/${repository}`);
  const switched = { ...input, repository, issue: { ...input.issue, repository },
    dependencies: { 4101: { ...input.dependencies[4101], repository } } };
  deny('issue', /repository/i, switched);
  deny('merge', /repository/i, switched);
  deny('cleanup', /repository/i, switched);
});

test('external prerequisite: require its merge on base without granting work on it', t => {
  const { input, head, allow, deny } = fixture(t, undefined, undefined, 999);
  assert.equal(allow('issue').digest, input.proof.binding.digest);
  assert.equal(allow('push').head, head);
  for (const patch of [{ state: 'OPEN' }, { repository: 'other/repo' }, { number: 4101 }]) {
    deny('issue', /unmet dependency/, { ...input, dependencies: { 999: { ...input.dependencies[999], ...patch } } });
  }
  deny('push', /merge-base/, { ...input, dependencies: { 999: { ...input.dependencies[999], mergeSha: head } } });
  deny('issue', /confirmed/, { ...input, issue: { ...input.issue, number: 999 } });
  deny('merge', /confirmed/, { ...input, issue: { ...input.issue, number: 999 } });
});

function documentationChange({ root, cwd, input }) {
  mkdirSync(resolve(cwd, 'tooling/governance'), { recursive: true });
  const manifest = JSON.parse(readFileSync(resolve(cwd, 'package.json')));
  writeFileSync(resolve(cwd, 'tooling/governance/package-production-inputs.json'), JSON.stringify({
    version: 1, owner: '@ayden94', packages: [], producers: [], nonProduction: [],
    manifests: { 'package.json': productionManifestDigest(manifest) },
  }));
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-m', 'private base');
  input.base = git(cwd, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', input.base);
  writeFileSync(resolve(cwd, 'README.md'), 'Example: 42\n');
  git(cwd, 'add', 'README.md');
  git(cwd, 'commit', '-m', 'documentation only');
}

test('review floor: prose cannot lose lead-selected axes between inspect, push and merge', t => {
  const context = fixture(t);
  const { allow, deny, input, pr, collect, own } = context;
  documentationChange(context);
  const axes = ['contract', 'code', 'verification'];
  const prose = allow('inspect');
  assert.deepEqual(prose.axes, ['contract']);
  input.axes = axes;
  const selected = allow('inspect');
  assert.deepEqual(selected.axes, axes);
  input.proof = collect(selected.binding);
  allow('push');
  const [contract] = input.proof.reviews;
  const weaker = { ...input, axes: undefined, proof: { ...input.proof, reviews: [contract] } };
  deny('push', /stale/, weaker);
  own('push-intent');
  input.remote.tip = selected.binding.head;
  input.remote.prs = [{ ...pr, headSha: input.remote.tip,
    verify: { ...pr.verify, headSha: input.remote.tip } }];
  input.prNumber = pr.number;
  deny('merge', /stale/, { ...weaker, axes: ['contract'], prNumber: pr.number });
  deny('merge', /stale/, { ...weaker, prNumber: pr.number, proof: { ...weaker.proof, binding: prose.binding } });
  assert.equal(allow('merge').head, selected.binding.head);
});

test('review floor: reinspection and fresh proof cannot replace a stricter selection', t => {
  const context = fixture(t);
  const { allow, deny, input, collect, pr, own } = context;
  documentationChange(context);
  const prose = allow('inspect');
  const stricter = { ...input, axes: ['code', 'verification'] };
  const selected = allow('inspect', stricter);
  assert.equal(selected.axes.length, 3);
  const fresh = collect(prose.binding);
  fresh.reviews = fresh.reviews.filter(vote => vote.reviewer === 'contract');
  own('push-intent');
  const head = prose.binding.head;
  const remote = { ...input.remote, tip: head, prs: [{ ...pr, headSha: head, verify: { ...pr.verify, headSha: head } }] };
  deny('merge', /stale review floor/, { ...input, axes: undefined, remote, prNumber: pr.number, proof: fresh });
  deny('inspect', /stale review floor/, { ...input, axes: undefined });
  deny('inspect', /stale review floor/, { ...input, axes: ['code'] });
  assert.throws(() => own('reserve', 'review', 'contract'), /stale review floor/);
  assert.deepEqual(allow('inspect', stricter), selected);
  allow('merge', { ...stricter, remote, prNumber: pr.number, proof: collect(selected.binding) });
});

test('issue: an inline registration prefix is prose, a registration marker requires evidence', t => {
  const { input, allow, deny } = fixture(t);
  const quote = { ...input.issue, body: input.issue.body + '\nKeep the `<!-- fluo-search:` prefix.' };
  assert.equal(allow('issue', { ...input, issue: quote }).digest, issueDigest(quote));
  const marker = `<!-- fluo-search:${'a'.repeat(64)} -->`;
  deny('issue', /missing registration evidence/, { ...input, issue: { ...quote, body: `${quote.body}\n\n${marker}` } });
});

test('claim: requested verification cannot be omitted even before local launch', t => {
  const { input, allow, own, deny, collect } = fixture(t);
  allow('push');
  own('push-intent');
  own('release', '--workers-closed');
  input.token = randomUUID();
  own('claim', '--workers-closed', '--remote-checked', '--require-local');
  input.proof = collect(allow('inspect').binding);
  input.remote.tip = input.base;
  input.expectedTip = input.base;
  deny('push', /local verification required/);
});

test('merge: same HEAD reclaimed after push -> reject rewrapped local CI from the previous attempt', t => {
  const context = fixture(t);
  const { cwd, input, own, pr, allow, deny, collect } = context;
  mkdirSync(resolve(cwd, 'tooling/ci'), { recursive: true });
  for (const file of ['environment.lock.json', 'local-verification-manifest.json']) {
    copyFileSync(new URL(`../../../../tooling/ci/${file}`, import.meta.url), resolve(cwd, 'tooling/ci', file));
  }
  const dockerfile = `${readFileSync(new URL('../../../../tooling/ci/Dockerfile', import.meta.url))}\n# candidate\n`;
  const installer = 'throw new Error("Candidate code must never execute in the guard");\n';
  writeFileSync(resolve(cwd, 'tooling/ci/Dockerfile'), dockerfile);
  writeFileSync(resolve(cwd, 'tooling/ci/verification-environment.mjs'), installer);
  const { packageManager } = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url)));
  const manifest = resolve(cwd, 'package.json');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest)), packageManager }));
  documentationChange(context);
  input.axes = ['contract', 'code', 'verification'];
  input.proof = collect(allow('inspect').binding);
  const identity = collectIdentity(cwd, input.base);
  const plan = buildVerificationPlan({ changedFiles: identity.changedFiles, identity, root: cwd });
  const primaryPlan = structuredClone(plan);
  plan.environment.imageKey = imageKeyFor(plan.environment.lock, dockerfile, installer);
  plan.semanticDigest = semanticPlanDigest(plan);
  assert.notEqual(primaryPlan.environment.imageKey, plan.environment.imageKey);
  const accepted = allow('accept-local');
  let request = accepted;
  const save = receipt => {
    const receiptPath = `.omo/verification/ci-parity/runner/${identity.headSha}-${laneReviewKey(request)}/receipt.json`;
    const bytes = JSON.stringify(receipt);
    mkdirSync(resolve(cwd, receiptPath, '..'), { recursive: true });
    writeFileSync(resolve(cwd, receiptPath), bytes);
    return { receiptPath, receiptSha256: digest(bytes) };
  };
  const run = (laneReview, source = plan) => {
    const launchTime = new Date(Date.parse(laneReview.reviewAcceptedAt) + 1).toISOString();
    return materializeReceipt({ ...source, laneReview, launchTime, hostTime: launchTime });
  };
  deny('push', /local verification required/);
  const receipt = run(accepted);
  const local = { ...save(receipt), reviewAcceptedAt: accepted.reviewAcceptedAt, work_sha256: accepted.work_sha256 };
  input.proof.local = local;
  own('push-intent');
  input.remote.tip = identity.headSha;
  input.prNumber = pr.number;
  input.remote.prs = [{ ...pr, headSha: identity.headSha, verify: { ...pr.verify, headSha: identity.headSha } }];
  assert.equal(allow('merge').head, identity.headSha);
  input.proof.local = { ...local, ...save(run(accepted, primaryPlan)) };
  deny('merge', /invalid local verification/);
  input.proof.local = { ...local, ...save(run(accepted)) };
  save({ ...receipt, status: 'failed' });
  deny('merge', /local verification required/, { ...input, proof: { ...input.proof, local: null } });
  deny('merge', /invalid local verification/);
  save(receipt);
  input.proof.reviews[0].observations.push('Different accepted evidence at the same HEAD');
  deny('merge', /invalid local verification/);
  input.proof.reviews[0].observations.pop();
  input.proof.local = { ...local, reviewAcceptedAt: '2000-01-01T00:00:00.000Z' };
  deny('merge', /invalid local verification/);

  own('release', '--workers-closed');
  input.token = randomUUID();
  own('claim', '--workers-closed', '--remote-checked');
  const { binding, work_sha256 } = allow('inspect');
  input.proof = collect(binding);
  deny('merge', /local verification required/);
  input.proof.local = { ...local, work_sha256 };

  assert.notEqual(work_sha256, local.work_sha256);
  deny('merge', /invalid local verification/);
  const current = allow('accept-local');
  request = current;
  input.proof.local.reviewAcceptedAt = current.reviewAcceptedAt;
  deny('merge', /invalid local verification/);
  Object.assign(input.proof.local, save({ ...receipt, laneReview: current }));
  deny('merge', /invalid local verification/);
  Object.assign(input.proof.local, save(materializeReceipt(plan)));
  deny('merge', /invalid local verification/);
  Object.assign(input.proof.local, save(materializeReceipt({ ...plan, laneReview: current,
    launchTime: current.reviewAcceptedAt, hostTime: current.reviewAcceptedAt })));
  deny('merge', /invalid local verification/);
  Object.assign(input.proof.local, save(run(current)));
  assert.equal(allow('merge').head, identity.headSha);
  assert.equal(digest(readFileSync(resolve(cwd, local.receiptPath))), local.receiptSha256);
  allow('accept-local');
  deny('merge', /invalid local verification/);
});

test('number intake: registration survives a different ledger and removal of both marker and scope', t => {
  const { root, input, allow, deny } = fixture(t);
  const original = { ...input.issue, body: `${input.issue.body}\nPreserve: leading zeroes\n<!-- fluo-search:original -->` };
  const foreign = searchArtifact('foreign', 'other/project', [input.issue.number], [issueDigest(original)]);
  writeFileSync(resolve(root, '.omo/search-issue/artifacts/foreign.json'), JSON.stringify(foreign));
  assert.equal(allow('issue').digest, input.proof.binding.digest);
  const artifact = searchArtifact('original', input.repository, [42, input.issue.number], [
    issueDigest({ title: 'Other', body: 'Unrelated' }), issueDigest(original),
  ]);
  const path = resolve(root, '.omo/search-issue/artifacts/original.json');
  writeFileSync(path, JSON.stringify(artifact));

  deny('issue', /registration mismatch/);
  deny('inspect', /registration mismatch/);
  deny('push', /registration mismatch/);
  assert.equal(allow('issue', { ...input, issue: original }).digest, issueDigest(original));
  const conflicting = searchArtifact('second', input.repository, [original.number], [issueDigest(input.issue)]);
  writeFileSync(resolve(root, '.omo/search-issue/artifacts/second.json'), JSON.stringify(conflicting));
  deny('issue', /conflicting registration/);
});

test('number intake: validate the actual registration ledger before trusting a receipt', t => {
  const { root, input, allow, deny } = fixture(t);
  registration(root, input.issue, 'other/repo').save({});
  assert.equal(allow('issue').digest, issueDigest(input.issue));
  const { save, original, receipt, file } = registration(root, input.issue);
  save({});
  deny('issue', /registration mismatch/);
  assert.equal(allow('issue', { ...input, issue: original }).digest, issueDigest(original));

  for (const [patch, reason] of [
    [{ registration_results: [{ ...receipt, issue_digest: issueDigest(input.issue) }] }, /approved text/],
    [{ registration_results: [{ ...receipt, issue_digest: undefined }] }, /approved text/],
    [{ version: 2 }, /unknown key version/],
    [{ run_id: 'other' }, /Immutable intake/],
    [{ synthesis: undefined }, /synthesis/],
  ]) {
    save(patch);
    const before = readFileSync(file);
    deny('issue', reason);
    assert.deepEqual(readFileSync(file), before);
  }
  save({});
  const misplaced = resolve(file, '../../another-run');
  mkdirSync(misplaced);
  renameSync(file, resolve(misplaced, 'ledger.json'));
  deny('issue', /Run directory does not match run_id/, { ...input, issue: original });
});

test('intake: confirmed registrations survive a partial search but cannot change scope', t => {
  const { input, root, allow, deny } = fixture(t);
  const { save, file, original, receipt } = registration(root, input.issue);
  const request = { ...input, issue: original };
  for (const status of ['registering', 'blocked']) {
    const partial = { status, blocked_reason: status === 'blocked' ? 'interrupted' : null };
    save({ ...partial, registration_results: [receipt] });
    const before = readFileSync(file);
    assert.equal(allow('issue', request).digest, issueDigest(original));
    deny('issue', /registration mismatch/, { ...input, issue: { ...original, body: 'Not approved' } });
    assert.deepEqual(readFileSync(file), before);
    save({ ...partial, registration_results: [{ ...receipt, issue_digest: undefined }] });
    deny('issue', /approved text/);
    save({ ...partial, registration_results: [], pending_issue_digest: receipt.issue_digest });
    deny('issue', /unconfirmed registration/);
  }
});

test('bounded retry: never silently substitute the fixed issue cap for an approved wall-clock policy', t => {
  const { deny } = fixture(t, undefined, { retry_count_is_terminal: true, max_same_failure_repeats: 2,
    max_wall_clock_minutes: 1, stop_on_child_contract_error: true });

  deny('issue', /unsupported bounded retry policy/);
  deny('inspect', /unsupported bounded retry policy/);
  deny('push', /unsupported bounded retry policy/);
});

test('intake: a valid new title or body cannot replace the filed issue before assignment', t => {
  const original = { number: 4101, title: 'Parse 42', body: 'Keep strings intact.\n\n<!-- fluo-search:example -->' };
  const { input, allow, deny } = fixture(t, original);
  const changed = { ...input, issue: { ...input.issue, body: original.body.replace('Keep', 'Trim') } };

  deny('inspect', /registration mismatch/, changed);
  deny('issue', /registration mismatch/, changed);
  deny('issue', /registration mismatch/, { ...input, issue: { ...input.issue, title: 'Other work' } });
  deny('issue', /registration mismatch/, { ...input, issue: { ...input.issue, body: 'Remove the marker.' } });
  assert.equal(allow('issue').digest, input.proof.binding.digest);
  assert.equal(allow('inspect').binding.digest, input.proof.binding.digest);
});

test('clarification: only independent approval of this issue and exact replacement permits new work', t => {
  const original = { number: 4101, title: 'Parse 42', body: 'Keep strings intact.\n<!-- fluo-search:example -->' };
  const { root, input, allow, deny, collect } = fixture(t, original);
  const revised = { ...input, issue: { ...input.issue, body: `Preserve spaces.\n${original.body}` } };
  const digest = issueDigest(revised.issue);
  const receipt = { repository: input.repository, issue: original.number, original: issueDigest(original),
    digest, approved: true, approval_id: 'owner-approval-42' };
  const path = resolve(root, `.omo/approvals/issue-${original.number}-${digest}.json`);
  deny('issue', /registration mismatch/, { ...revised, approval: receipt });
  for (const patch of [{ repository: 'other/name' }, { issue: 4102 }, { original: digest },
    { approved: false }, { digest: receipt.original }, { approval_id: '' }]) {
    writeFileSync(path, JSON.stringify({ ...receipt, ...patch }));
    deny('issue', /registration mismatch/, revised);
  }
  writeFileSync(path, JSON.stringify(receipt));

  assert.equal(allow('issue', revised).digest, digest);
  deny('issue', /registration mismatch/, { ...revised, issue: { ...revised.issue, title: 'Different edit' } });
  deny('push', /stale issue/, revised);
  revised.proof.binding = allow('inspect', revised).binding;
  deny('push', /preflight|review|binding/i, revised);
  for (const review of revised.proof.reviews) review.preflight_sha256 = digest;
  deny('push', /stale review attempt/, revised);
  revised.proof = collect(revised.proof.binding);
  assert.equal(allow('push', revised).action, 'push');
  assert.equal(allow('issue').digest, receipt.original);
});

test('pending registration: number-only input cannot assume a markerless issue is unrelated', t => {
  const { input, root, allow, deny } = fixture(t);
  const other = registration(root, input.issue, 'other/project');
  other.save(other.pending);
  assert.equal(allow('issue').digest, issueDigest(input.issue));
  const { pending, save, receipt, original, runId } = registration(root, input.issue);
  save(pending);

  deny('issue', /unconfirmed registration/);
  deny('inspect', /unconfirmed registration/);
  deny('push', /unconfirmed registration/);
  const log = 'Request rejected before creation';
  const proof = { approval_id: 'operator-confirmation', sha256: createHash('sha256').update(log).digest('hex') };
  const path = resolve(root, `.omo/approvals/no-create-${receipt.issue_digest}.json`);
  const confirmation = { ...proof, outcome: 'not-created', repository: input.repository,
    run_id: runId, digest: receipt.issue_digest };
  const result = { ...receipt, issue_number: null, issue_url: null, marker: null, no_create: proof };
  save({ registration_results: [result] });
  deny('issue', /no-create|non-creation|evidence/i);
  writeFileSync(path, JSON.stringify(confirmation));
  writeFileSync(`${path}.log`, 'Unrelated');
  deny('push', /non-creation|evidence/i);
  writeFileSync(`${path}.log`, log);
  save({ registration_results: [{ ...result, no_create: { ...proof, approval_id: 'other' } }] });
  deny('inspect', /non-creation|evidence/i);
  save({ registration_results: [result] });
  assert.equal(allow('issue').digest, input.proof.binding.digest);
  assert.equal(allow('push').head, input.proof.binding.head);
  save({});
  deny('issue', /registration mismatch/);
  assert.equal(allow('issue', { ...input, issue: original }).digest, issueDigest(original));
});

test('inspect: current issue and mixed diff -> bind published plan, owner, Git and all required axes', t => {
  const { input, allow, deny, root } = fixture(t);

  const inspection = allow('inspect');

  assert.equal(allow('issue').digest, inspection.binding.digest);
  deny('issue', /missing registration evidence/, { ...input,
    issue: { ...input.issue, body: `${input.issue.body}\n<!-- fluo-search:unverified -->` } });
  assert.deepEqual(inspection, { binding: input.proof.binding, work_sha256: contractDigest(input.proof.binding),
    axes: ['contract', 'code', 'verification'],
    paths: ['.changeset/fixture.md', 'fixture.mjs'], checks: ['pnpm test:node'] });
  deny('inspect', /unmet dependency/, { ...input, dependencies: {} });
  deny('inspect', /confirmed/, { ...input, issue: { ...input.issue, number: 9999 } });
  deny('inspect', /Not current owner/, { ...input, token: randomUUID() });
  deny('inspect', /review floor/, { ...input, axes: ['other'] });
  writeFileSync(resolve(root, '.omo/omo.jsonc'), '{"agents":{}}');
  deny('inspect', /dispatch-target-unavailable/);
});

test('push: changed title, body, HEAD or checkout -> old evidence cannot authorize publication', t => {
  const { input, cwd, allow, deny } = fixture(t);

  allow('push');

  for (const key of ['title', 'body']) {
    deny('push', /stale issue/, { ...input, issue: { ...input.issue, [key]: `${input.issue[key]} edited` } });
  }
  writeFileSync(resolve(cwd, 'README.md'), 'Numeric parsing\n');
  deny('push', /dirty change/);
  git(cwd, 'add', 'README.md');
  git(cwd, 'commit', '-m', 'explain parsing');
  deny('push', /stale issue/);
  input.proof.binding = allow('inspect').binding;
  deny('push', /stale review attempt/);
  for (const review of input.proof.reviews) review.work_sha256 = contractDigest(input.proof.binding);
  deny('push', /same head/);
});

test('push: incomplete, substituted or blocking reviews -> no majority override', t => {
  const { input, deny } = fixture(t);
  const { reviews } = input.proof;
  const [contract, code, verification] = reviews;
  const blocker = { reviewer: 'code', signature: 'numeric-type', status: 'unresolved',
    evidence: 'fixture.mjs:2 does not check negative input', fix_back_eligible: true };

  const reject = (votes, reason) => deny('push', reason, { ...input, proof: { ...input.proof, reviews: votes } });

  reject([contract, code], /exactly one/);
  reject([contract, code, code], /exactly one/);
  for (const [patch, reason] of [
    [{ agent: contract.agent }, /assigned agent/],
    [{ reviewed_head_sha: input.base }, /same head/],
    [{ preflight_sha256: input.proof.binding.intake }, /preflight/],
    [{ evidence: [] }, /evidence/],
    [{ evidence: [{ acceptance: 'numeric type', locations: ['../fixture.mjs:2'] }] }, /locations/],
    [{ verdict_signal: 'NEEDS-HUMAN-CHECK', observations: ['Is decimal input required?'] }, /review did not pass/],
    [{ verdict_signal: 'BLOCK', blockers: [blocker] }, /review did not pass/],
  ]) {
    reject([contract, { ...code, ...patch }, verification], reason);
  }
});

test('push: missing, failed or altered checks and explicit local reproduction gaps -> block', t => {
  const { input, head, cwd, deny } = fixture(t);
  const [focused, node] = input.proof.checks;
  const receiptPath = `.omo/verification/${head}.json`;
  const reject = (patch, reason) => deny('push', reason, { ...input, proof: { ...input.proof, ...patch } });

  reject({ checks: [] }, /failed or missing check/);
  reject({ checks: [node] }, /missing focused check/);
  reject({ checks: [focused] }, /missing required companion/);
  for (const patch of [{ exitCode: 1 }, { signal: 'SIGTERM' }, { sha256: node.sha256 }]) {
    reject({ checks: [{ ...focused, ...patch }, node] }, /failed or missing check/);
  }
  reject({ local: undefined }, /local verification required/);
  reject({ local: { receiptPath: `wrong-${receiptPath}` } }, /local verification required/);
  reject({ local: { receiptPath } }, /ENOENT/);
  mkdirSync(resolve(cwd, '.omo/verification'), { recursive: true });
  writeFileSync(resolve(cwd, receiptPath), '{"version":2,');
  reject({ local: { receiptPath } }, /JSON/);
  writeFileSync(node.log, 'substituted output');
  deny('push', /failed or missing check/);
});

test('restart: before push -> preserve the old branch and refuse reuse even after worker closure', t => {
  const { input, root, cwd, head, own, ownAt, allow, deny } = fixture(t);
  const branch = 'issue-4103-fresh';
  const fresh = resolve(root, '.worktrees', branch);
  git(root, 'worktree', 'add', '-b', branch, fresh, input.base);

  assert.throws(() => own('release'), /worker closure/);
  own('release', '--workers-closed');
  input.token = randomUUID();

  deny('inspect', /Not current owner/);
  assert.throws(() => own('claim', '--workers-closed'), /Preserve previous checkout/);
  assert.deepEqual(ownAt(fresh, 'claim', '--workers-closed'), { pushAttempted: false, attempts: 2 });
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), head);
  assert.equal(git(fresh, 'rev-parse', 'HEAD'), input.base);
  writeFileSync(resolve(fresh, 'parse.test.mjs'), "import assert from 'node:assert/strict';\nassert.equal(Number('42'), 42);\n");
  git(fresh, 'add', 'parse.test.mjs');
  git(fresh, 'commit', '-m', 'check numeric parsing from scratch');
  assert.deepEqual(allow('inspect', { ...input, branch, axes: [] }).axes, ['code', 'verification']);
  assert.deepEqual(allow('inspect', { ...input, branch }).axes, ['contract', 'code', 'verification']);
  deny('push', /missing changeset/, { ...input, branch });
});

test('restart: push attempted but response lost -> reconcile before reclaim, never resend matching work', t => {
  const { input, head, own, allow, deny, collect } = fixture(t);
  allow('push');
  own('push-intent');
  own('release', '--workers-closed');
  input.token = randomUUID();

  assert.throws(() => own('claim', '--workers-closed'), /Inspect actual ref/);
  own('claim', '--workers-closed', '--remote-checked');

  deny('push', /stale issue, checkout or attempt/);
  const { binding } = allow('inspect');
  assert.notEqual(binding.attempt, input.proof.binding.attempt);
  input.proof.binding = binding;
  deny('push', /stale review attempt/);
  input.proof = collect(binding);
  deny('push', /unconfirmed prior push/);
  input.expectedTip = head;
  input.remote.tip = head;
  deny('push', /unexpected remote tip/);
});

test('restart: first push provably never sent -> fresh evidence permits one conditional send of the same target', t => {
  const { input, head, own, allow, deny, collect } = fixture(t);
  const cause = 'push-not-sent';
  own('push-intent');
  own('fail', cause, '1'.repeat(64));
  own('release', '--workers-closed');
  input.token = randomUUID();
  own('claim', '--workers-closed', '--remote-checked');
  deny('inspect', /Failure requires new evidence/);
  own('retry', cause, '2'.repeat(64));
  input.proof.binding = allow('inspect').binding;
  const old = input.proof;
  const retry = { ...input, remote: { ...input.remote, delivery: 'not-sent' } };
  deny('push', /stale review attempt/, retry);
  input.proof = collect(old.binding);
  const { reviews, checks } = input.proof;
  for (const stale of old.reviews) {
    deny('push', /stale review attempt/, { ...retry, proof: { ...input.proof,
      reviews: reviews.map(item => item.reviewer === stale.reviewer ? stale : item) } });
  }
  deny('push', /stale check attempt/, { ...retry, proof: { ...input.proof,
    checks: [old.checks[0], checks[1]] } });
  deny('push', /unconfirmed prior push/);
  input.remote.delivery = 'not-sent';

  const grant = allow('push');

  assert.equal(grant.head, head);
  assert.equal(grant.branch, input.branch);
  assert.equal(own('push-intent').attempts, 2);
  deny('push', /unconfirmed prior push/);
  assert.throws(() => own('push-intent'), /already attempted/);
  own('fail', cause, '4'.repeat(64));
  own('release', '--workers-closed');
  input.token = randomUUID();
  own('claim', '--workers-closed', '--remote-checked');
  own('retry', cause, '3'.repeat(64));
  input.proof = collect(allow('inspect').binding);
  deny('push', /unconfirmed prior push/);
  assert.throws(() => own('push-intent'), /already attempted/);
});

function openPullRequest(t) {
  const context = fixture(t);
  const { input, head, own, pr } = context;
  own('push-intent');
  input.remote.tip = head;
  input.prNumber = pr.number;
  input.remote.prs = [pr];
  return context;
}

test('publication: new head through squash merge -> one PR and authorized cleanup without writes', t => {
  const { root, cwd, input, head, own, pr, allow, deny } = fixture(t);
  const { branch, remote } = input;
  const expected = (action, number) => ({ action, head, branch, pr: number });

  assert.deepEqual(allow('push'), expected('push', null));
  own('push-intent');
  deny('create-pr', /unconfirmed PR/);
  remote.tip = head;
  assert.deepEqual(allow('create-pr'), expected('create-pr', null));
  input.prNumber = pr.number;
  remote.prs = [pr];
  deny('create-pr', /duplicate/);
  deny('cleanup', /approved observed merge/);
  assert.deepEqual(allow('merge'), expected('merge', pr.number));
  git(root, 'merge', '--squash', branch);
  git(root, 'commit', '-m', 'squash numeric check');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  pr.state = 'MERGED';
  input.issue.state = 'CLOSED';
  deny('merge', /not open/);
  deny('cleanup', /approved observed merge/);
  pr.mergeSha = head;
  deny('cleanup', /not on the base/);
  pr.mergeSha = git(root, 'rev-parse', 'HEAD');

  assert.deepEqual(allow('cleanup'), expected('cleanup', pr.number));
  remote.tip = null;
  assert.deepEqual(allow('cleanup'), expected('cleanup', pr.number));
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'for-each-ref', `refs/remotes/origin/${branch}`), '');
});

test('sync: mismatched remote, colliding or lost PR and stale lease -> no replacement PR or overwrite', t => {
  const { input, pr, deny, allow } = openPullRequest(t);
  const { remote, base } = input;

  for (const patch of [{ repository: 'other/fluo' }, { issue: 4102 }, { branch: 'main' },
    { prs: [pr, { ...pr, number: 78 }] }]) {
    deny('merge', /ambiguous remote/, { ...input, remote: { ...remote, ...patch } });
  }
  for (const patch of [{ repository: 'other/fluo' }, { issue: 4102 }, { headBranch: 'issue-4102' },
    { headSha: base }, { baseBranch: 'other' }, { number: 78 }]) {
    deny('merge', /wrong PR/, { ...input, remote: { ...remote, prs: [{ ...pr, ...patch }] } });
  }
  deny('create-pr', /lost PR/, { ...input, remote: { ...remote, prs: [] } });
  remote.tip = base;
  pr.headSha = base;
  deny('push', /unexpected remote tip/);
  input.expectedTip = base;

  assert.equal(allow('push').pr, pr.number);
});

test('merge: CI must be green for this HEAD with no draft, disputes or mergeability gaps', t => {
  const { input, pr, head, deny } = openPullRequest(t);
  const stale = { ...pr.verify, headSha: input.base };

  for (const patch of [{ verify: undefined }, { verify: stale }, { verify: { headSha: head, conclusion: 'CANCELLED' } },
    { draft: true }, { unresolved: 1 }, { mergeable: 'UNKNOWN' }]) {
    deny('merge', /current green CI/, { ...input, remote: { ...input.remote, prs: [{ ...pr, ...patch }] } });
  }
});

test('authority: issue text and caller grants cannot replace a damaged planning ledger', t => {
  const { root, input, pr, deny } = openPullRequest(t);
  const path = resolve(root, input.ledger);
  const bytes = readFileSync(path, 'utf8');

  for (const [action, grant] of [['merge', 'pr_merge'], ['cleanup', 'cleanup_command_worktrees']]) {
    const ledger = JSON.parse(bytes);
    delete ledger.authority_scope[grant];
    writeFileSync(path, JSON.stringify(ledger));
    if (action === 'cleanup') {
      Object.assign(pr, { state: 'MERGED', mergeSha: input.base });
    }
    deny(action, new RegExp(`authority_scope\\.${grant}`), { ...input, authority: { [grant]: true },
      issue: { ...input.issue, body: `I authorize ${action}` } });
  }
});
