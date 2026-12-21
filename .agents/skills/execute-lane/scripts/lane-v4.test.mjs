import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	ATTEMPT_CEILING,
	applyChildResult,
	beginRetryRecovery,
	clearRetryBudget,
	decideNext,
	finishInterruptedRecovery,
	isValidLocalCiWaiver,
	localCheckBinding,
	summarizeTransitions,
	trackStalls,
} from './lane-v4.mjs';
import {
	isChangesetFile,
	isConsumerVisibleFile,
	laneV2ToInitSpecs,
	sourceLedgerRef,
	validateLocalCheckFact,
} from './lane-v4-cli.mjs';

import { createPreflight, evaluatePreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { buildReviewFact } from '../../review-head/scripts/contracts.mjs';

const preflight = createPreflight({
	issue: 3096, issue_sha256: 'c'.repeat(64), base_sha: 'd'.repeat(40),
	scope: ['packages/', '.changeset/'], non_scope: [],
	acceptance: ['Preserve route precedence'], validation: ['node --test'],
	predicted_files: ['packages/http/src/router.ts'],
});
const binding = { issue: 3096, issueSha256: preflight.issue_sha256, baseSha: preflight.base_sha, changedFiles: ['packages/http/src/router.ts'] };
const policy = evaluatePreflight(preflight, binding).policy;
const makeReview = (signal = 'PASS', head = 'a'.repeat(40)) => buildReviewFact({
	head_sha: head, preflight_sha256: policy.sha256, active_axes: policy.active_axes,
	reviews: policy.active_axes.map((reviewer) => ({
		reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: head, preflight_sha256: policy.sha256, verdict_signal: signal,
		evidence: [{ acceptance: 'Preserve route behavior', locations: ['packages/http/src/router.ts:1'] }], observations: [],
		blockers: signal === 'BLOCK' ? [{ reviewer, signature: 'route:order', evidence: 'router.ts:1', fix_back_eligible: true, status: 'unresolved' }] : [],
	})),
}, head, policy);

const acceptedAt = '2026-01-01T00:00:00.000Z';
const makeLane = (overrides = {}) => ({
	issue: 3096,
	attempts: {},
	approvals: { merge: false },
	blocker: null,
	...overrides,
});

const makeObs = (overrides = {}) => ({
	...binding,
	preflight,
	reviewAcceptedAt: acceptedAt,
	issueState: 'OPEN',
	branch: 'issue-3096-http-integration-seam',
	worktree: '.worktrees/issue-3096-http-integration-seam',
	headSha: 'a'.repeat(40),
	hasNewCommits: true,
	localChecks: {
		...localCheckBinding(makeReview(), acceptedAt),
		receiptStartedAt: '2026-01-01T00:00:01.000Z',
		status: 'passed',
		valid: true,
		head: 'a'.repeat(40),
		receiptPath: '.omo/verification/receipt.json',
		receiptSha256: 'b'.repeat(64),
	},
	publicPackagesTouched: true,
	changesetPresent: true,
	review: makeReview(),
	pr: null,
	...overrides,
});

test('#4099 engine: Git-derived retention -> fresh contract without shrinking policy or reusing local checks', () => {
	const old = makeReview();
	const nextHead = 'e'.repeat(40);
	const retention = { version: 1, previous_head_sha: old.head, new_head_sha: nextHead,
		contract_sha256: policy.contract_sha256, policy_sha256: policy.sha256,
		previous_merge_base_sha: preflight.base_sha, new_merge_base_sha: preflight.base_sha,
		previous_review: old, previous_accepted_at: acceptedAt, changed_files: ['packages/http/README.md'],
		compared_files: [{ path: 'packages/http/src/router.ts', axes: ['code', 'verification'],
			previous_sha256: 'f'.repeat(64), new_sha256: 'f'.repeat(64), previous_mode: '100644', new_mode: '100644' }] };
	const obs = makeObs({ headSha: nextHead, review: null, reviewRetention: retention });

	const decision = decideNext(makeLane(), obs);

	assert.deepEqual(decision.dispatch, { contract: { subagent_type: 'fluo-contract-reviewer' } });
	assert.deepEqual(decision.policy, policy);
	const fresh = { head_sha: nextHead, preflight_sha256: policy.sha256, active_axes: policy.active_axes,
		reviews: [{ ...old.reviews[0], reviewed_head_sha: nextHead }] };
	const review = buildReviewFact(fresh, nextHead, policy, retention);
	assert.equal(decideNext(makeLane(), { ...obs, review }).action, 'create-pr');
	assert.equal(decideNext(makeLane(), { ...obs, review, pr: { number: 1, state: 'OPEN', headSha: old.head } }).action, 'push');
	assert.notDeepEqual(localCheckBinding(review, acceptedAt), localCheckBinding(old, acceptedAt));
	for (const patch of [{ previous_review: null }, { policy_sha256: '0'.repeat(64) },
		{ changed_files: ['packages/http/src/router.ts'] }, { changed_files: [] }]) {
		assert.deepEqual(Object.keys(decideNext(makeLane(), { ...obs,
			reviewRetention: { ...retention, ...patch } }).dispatch), ['contract', 'code', 'verification']);
	}
});

test('#4091 decisions: child stages -> registered dispatch targets without policy changes', () => {
	const cases = [
		[{ preflight: null }, 'preflight', { subagent_type: 'fluo-issue-preflight' }],
		[{ hasNewCommits: false }, 'implement', { subagent_type: 'fluo-issue-implementer' }],
		[{ changesetPresent: false }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ generatedIntegrationRequired: [{}] }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ review: makeReview('BLOCK') }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ localChecks: { ...makeObs().localChecks, status: 'failed' } }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ knownBaselines: [{ head: 'a'.repeat(40), status: 'still-failing' }] }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), ciStatus: 'failing' } }, 'fix-back', { subagent_type: 'fluo-issue-implementer' }],
		[{ review: null }, 'review', {
			contract: { subagent_type: 'fluo-contract-reviewer' },
			code: { subagent_type: 'fluo-code-reviewer' },
			verification: { subagent_type: 'fluo-verification-reviewer' },
		}],
	];
	for (const [patch, action, dispatch] of cases) {
		const next = decideNext(makeLane(), makeObs(patch));

		assert.equal(next.action, action);
		assert.deepEqual(next.dispatch, dispatch);
		if (action === 'review') assert.deepEqual(next.policy, policy);
	}
});

// Regression evidence: legacy facts must not bypass the mandatory gates.
test('mandatory preflight precedes implementation', () => {
	assert.equal(decideNext(makeLane(), makeObs({ branch: null, worktree: null, preflight: null })).action, 'preflight');
});

test('legacy arbitrary review verdict cannot advance', () => {
	assert.equal(decideNext(makeLane(), makeObs({ review: { verdict: 'anything', head: 'a'.repeat(40) } })).action, 'review');
});

// --- C1: resume from observed state alone (no session identity) ---

test('C1: fresh issue with no branch decides implement', () => {
	const next = decideNext(makeLane(), makeObs({ branch: null, worktree: null, headSha: null, hasNewCommits: false, localChecks: null, review: null }));
	assert.equal(next.action, 'implement');
});

test('C1: resumes mid-flight issue from observation alone -> review', () => {
	// Branch + commits, review not yet run; local CI is not a prerequisite.
	// No session id, run id, or journal appears anywhere in the inputs.
	const next = decideNext(makeLane(), makeObs({ review: null }));
	assert.equal(next.action, 'review');
});

test('C1: an arbitrary local-check fact does not block a reviewed ordinary change', () => {
	const next = decideNext(makeLane(), makeObs({ localChecks: { status: 'passed' } }));
	assert.equal(next.action, 'create-pr');
});

test('C1: a revalidated local receipt that becomes invalid routes to fix-back', () => {
	const next = decideNext(makeLane(), makeObs({ localChecks: { ...makeObs().localChecks, status: 'failed', valid: false } }));
	assert.deepEqual(next, { action: 'fix-back', dispatch: { subagent_type: 'fluo-issue-implementer' }, reason: 'local-checks-failed', head: 'a'.repeat(40) });
});

test('C1: receipt references fail closed before filesystem access', () => {
	assert.throws(
		() => validateLocalCheckFact('/repo', 'a'.repeat(40), 'origin/main', {
			status: 'passed',
			valid: true,
			receiptPath: '../escape',
			receiptSha256: 'b'.repeat(64),
		}),
		/escapes verification evidence root/,
	);
});

test('C1: a reviewed ordinary issue without a full receipt proceeds to publication', () => {
	const next = decideNext(makeLane(), makeObs({ localChecks: null }));
	assert.equal(next.action, 'create-pr');
});

test('focused-first: reviewed CI and harness changes -> publication without full local receipt', () => {
	for (const path of [
		'.github/workflows/ci.yml', '.github/actions/setup/action.yml',
		'tooling/ci/verify-local.mjs', 'tooling/ci/verify-local.test.mjs',
		'tooling/vitest/src/packages-global-setup.ts',
		'tooling/testing/duplicate-module-safety.mjs',
		'tooling/scripts/run-workspace-build-closure.mjs',
		'tooling/babel/babel8-fixture.mjs',
		'tooling/native-runtime/cloudflare-workers-response-cookie-conformance-harness.mjs',
		'tooling/cli/verification-locks/starter-react-vite-ssr.json',
		'packages/cli/scripts/local-test-env.mjs',
		'tooling/release/verify-changeset-release-lane.mjs',
		'packages/cli/scripts/generate-published-internal-dependencies.mjs',
		'package.json', 'packages/http/package.json', 'pnpm-lock.yaml',
		'pnpm-workspace.yaml', 'vite.config.ts', 'vitest.config.ts',
		'tsconfig.base.json', 'biome.json', 'tooling/tsconfig/base.json',
		'packages/http/vitest.config.ts',
		'.agents/skills/execute-lane/scripts/lane-v4.mjs',
		'.agents/skills/issue-preflight/scripts/contracts.mjs',
		'.agents/workflow-contracts/receipt.schema.json',
	]) {
		const obs = makeObs({
			changedFiles: [path], localChecks: null, review: null,
			preflight: createPreflight({
				issue: binding.issue, issue_sha256: binding.issueSha256, base_sha: binding.baseSha,
				scope: [path], non_scope: [], acceptance: ['Preserve verification gates'],
				validation: ['node --test'], predicted_files: [path],
			}),
		});
		const pathPolicy = evaluatePreflight(obs.preflight, obs).policy;
		obs.review = buildReviewFact({
			head_sha: obs.headSha, preflight_sha256: pathPolicy.sha256, active_axes: pathPolicy.active_axes,
			reviews: pathPolicy.active_axes.map((reviewer) => ({
				reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: obs.headSha, preflight_sha256: pathPolicy.sha256,
				verdict_signal: 'PASS', blockers: [],
				evidence: [{ acceptance: 'Preserve changed behavior', locations: ['packages/http/src/router.ts:1'] }], observations: [],
			})),
		}, obs.headSha, pathPolicy);

		assert.equal(decideNext(makeLane(), obs).action, 'create-pr', path);
	}
});

test('focused-first: reviewed CI heads -> publication unless applicable local failure exists', () => {
	assert.equal(decideNext(makeLane(), makeObs({ localChecks: null })).action, 'create-pr');
	const ciObs = makeObs({
		changedFiles: ['tooling/ci/verify-local.mjs'], localChecks: null,
		preflight: createPreflight({
			issue: 3096, issue_sha256: 'c'.repeat(64), base_sha: 'd'.repeat(40),
			scope: ['tooling/'], non_scope: [], acceptance: ['Keep CI gate'],
			validation: ['node --test'], predicted_files: ['tooling/ci/verify-local.mjs'],
		}),
		review: null,
	});
	assert.equal(decideNext(makeLane(), ciObs).action, 'review');
	const ciPolicy = evaluatePreflight(ciObs.preflight, ciObs).policy;
	ciObs.review = buildReviewFact({
		head_sha: ciObs.headSha, preflight_sha256: ciPolicy.sha256, active_axes: ciPolicy.active_axes,
		reviews: ciPolicy.active_axes.map((reviewer) => ({
			reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: ciObs.headSha, preflight_sha256: ciPolicy.sha256,
			verdict_signal: 'PASS', blockers: [],
			evidence: [{ acceptance: 'Preserve CI behavior', locations: ['.github/workflows/ci.yml:1'] }], observations: [],
		})),
	}, ciObs.headSha, ciPolicy);
	assert.equal(decideNext(makeLane(), ciObs).action, 'create-pr');
	ciObs.localChecks = { ...localCheckBinding(ciObs.review, acceptedAt), status: 'failed', head: ciObs.headSha };
	assert.equal(decideNext(makeLane(), ciObs).reason, 'local-checks-failed');
});

const makeWaivedObs = () => {
	const obs = makeObs({
		laneId: 'fixture', localChecks: null, changedFiles: ['packages/http/package.json'],
	});
	obs.localCiWaiver = {
		head: obs.headSha, accepted_at: '2026-01-01T00:00:02.000Z',
		value: {
			laneId: obs.laneId, issue: obs.issue, status: 'waived', scope: 'full-local-ci',
			...localCheckBinding(obs.review, obs.reviewAcceptedAt),
			authority: 'explicit-operator-instruction',
			evidence: { kind: 'accepted-preflight', contractSha256: obs.preflight.sha256, criteria: ['A12', 'V12', 'SE-V05'] },
		},
	};
	return obs;
};

test('local-ci-waiver: optional operator audit -> publication without local evidence', () => {
	const obs = makeWaivedObs();

	assert.equal(decideNext(makeLane(), { ...obs, localCiWaiver: null }).action, 'create-pr');
	assert.equal(decideNext(makeLane(), obs).action, 'create-pr');
	assert.equal(obs.localChecks, null);
	assert.notEqual(obs.localCiWaiver.value.preflightSha256, obs.preflight.sha256);
});

test('local-ci-waiver: stale or malformed stored facts -> rejected audit binding', () => {
	const mutations = [
		['head', (f) => { f.head = 'f'.repeat(40); }],
		['lane', (f) => { f.value.laneId = 'other'; }],
		['issue', (f) => { f.value.issue = 42; }],
		['contract', (f) => { f.value.evidence.contractSha256 = 'f'.repeat(64); }],
		['policy', (f) => { f.value.preflightSha256 = 'f'.repeat(64); }],
		['review digest', (f) => { f.value.reviewSha256 = 'f'.repeat(64); }],
		['review time', (f) => { f.value.reviewAcceptedAt = '2025-01-01T00:00:00.000Z'; }],
		['audit time', (f) => { f.accepted_at = 'invalid'; }],
		['missing audit time', (f) => { delete f.accepted_at; }],
		['wrapper extra', (f) => { f.valid = true; }],
		['value extra', (f) => { f.value.valid = true; }],
		['receipt', (f) => { f.value.receiptPath = '.omo/verification/receipt.json'; }],
		['passed', (f) => { f.value.status = 'passed'; }],
		['scope', (f) => { f.value.scope = 'all-ci'; }],
		['authority', (f) => { f.value.authority = 'inferred'; }],
		['evidence kind', (f) => { f.value.evidence.kind = 'receipt'; }],
		['evidence extra', (f) => { f.value.evidence.path = 'fake.json'; }],
		['empty criteria', (f) => { f.value.evidence.criteria = []; }],
		['blank criterion', (f) => { f.value.evidence.criteria = [' ']; }],
		['duplicate criteria', (f) => { f.value.evidence.criteria = ['A12', 'A12']; }],
		['non-string criterion', (f) => { f.value.evidence.criteria = [12]; }],
		['missing field', (f) => { delete f.value.authority; }],
		['null value', (f) => { f.value = null; }],
		['array evidence', (f) => { f.value.evidence = []; }],
	];
	for (const [name, mutate] of mutations) {
		const obs = makeWaivedObs();
		mutate(obs.localCiWaiver);

		assert.equal(isValidLocalCiWaiver(obs.localCiWaiver, {
			headSha: obs.headSha, laneId: obs.laneId, issue: obs.issue,
			contractSha256: obs.preflight.sha256, binding: localCheckBinding(obs.review, obs.reviewAcceptedAt),
		}), false, name);
		assert.equal(decideNext(makeLane(), obs).action, 'create-pr', name);
	}
	for (const localCiWaiver of [null, [], true, 'waived']) {
		assert.equal(decideNext(makeLane(), { ...makeWaivedObs(), localCiWaiver }).action, 'create-pr');
	}
});

test('local-ci-waiver: changed current review content or acceptance -> stale audit rejected', () => {
	for (const change of [
		(obs) => { obs.reviewAcceptedAt = '2026-01-02T00:00:00.000Z'; },
		(obs) => { obs.review.reviews.reverse(); },
	]) {
		const obs = makeWaivedObs();
		change(obs);

		assert.equal(isValidLocalCiWaiver(obs.localCiWaiver, {
			headSha: obs.headSha, laneId: obs.laneId, issue: obs.issue,
			contractSha256: obs.preflight.sha256, binding: localCheckBinding(obs.review, obs.reviewAcceptedAt),
		}), false);
		assert.equal(decideNext(makeLane(), obs).action, 'create-pr');
	}
});

test('local-ci-waiver: prior gates and applicable local failures -> original decisions', () => {
	for (const [patch, action, reason] of [
		[{ preflight: null }, 'preflight', 'invalid-preflight'],
		[{ changedFiles: ['outside.md'] }, 'preflight', 'scope-expansion'],
		[{ review: null }, 'review', undefined],
		[{ review: makeReview('BLOCK') }, 'fix-back', 'review-block'],
		[{ review: makeReview('NEEDS-HUMAN-CHECK') }, 'blocked', 'needs-human-check'],
		[{ unmetDependencies: [42] }, 'wait-dependencies', undefined],
		[{ changesetPresent: false }, 'fix-back', 'changeset-missing'],
		[{ localChecks: { ...makeObs().localChecks, status: 'failed', valid: false } }, 'fix-back', 'local-checks-failed'],
	]) {
		const obs = { ...makeWaivedObs(), ...patch };

		const next = decideNext(makeLane(), obs);
		assert.equal(next.action, action);
		assert.equal(next.reason, reason);
	}
	assert.equal(decideNext(makeLane({ blocker: { type: 'attempts-exhausted' } }), makeWaivedObs()).action, 'blocked');
});

test('local-ci-waiver: publication and remote gates -> unchanged head, CI, conflict and approval decisions', () => {
	const obs = makeWaivedObs();
	const pr = { number: 1, state: 'OPEN', headSha: obs.headSha, mergeable: 'MERGEABLE', ciStatus: 'passing' };
	for (const [patch, approved, action] of [
		[{ headSha: 'f'.repeat(40) }, true, 'push'],
		[{ ciStatus: 'pending' }, true, 'wait-ci'],
		[{ ciStatus: null }, true, 'wait-ci'],
		[{ ciStatus: 'failing' }, true, 'fix-back'],
		[{ mergeable: 'CONFLICTING' }, true, 'resolve-conflict'],
		[{ mergeable: 'UNKNOWN' }, true, 'wait-mergeability'],
		[{ mergeable: null }, true, 'wait-mergeability'],
		[{ state: 'CLOSED' }, true, 'blocked'],
		[{}, false, 'request-merge-approval'],
		[{}, true, 'merge'],
	]) {
		const next = decideNext(makeLane({ approvals: { merge: approved } }), { ...obs, pr: { ...pr, ...patch } });

		assert.equal(next.action, action);
	}
});

test('C1: resumes with open PR and pending CI -> wait-ci', () => {
	const next = decideNext(
		makeLane(),
		makeObs({
			pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'pending' },
		}),
	);
	assert.equal(next.action, 'wait-ci');
});

test('C1: merged PR with leftover worktree -> cleanup, then done', () => {
	const merged = { number: 1, state: 'MERGED', headSha: 'a'.repeat(40), mergeable: 'UNKNOWN', ciStatus: 'passing' };
	assert.equal(decideNext(makeLane(), makeObs({ pr: merged })).action, 'cleanup');
	assert.equal(
		decideNext(makeLane(), makeObs({ pr: merged, branch: null, worktree: null })).action,
		'done',
	);
});

// --- C2: retry-by-default, terminal only at ceiling or policy ---

test('C2: malformed child result -> retry, not terminal', () => {
	const lane = applyChildResult(makeLane(), 'implement', { ok: false, error: 'malformed output' });
	assert.equal(lane.attempts.implement, 1);
	assert.equal(lane.blocker, null);
	const next = decideNext(lane, makeObs({ hasNewCommits: false, localChecks: null, review: null }));
	assert.equal(next.action, 'implement');
});

test('C2: attempts below ceiling never set a blocker', () => {
	let lane = makeLane();
	for (let i = 1; i < ATTEMPT_CEILING; i += 1) {
		lane = applyChildResult(lane, 'implement', { ok: false, error: 'boom' });
		assert.equal(lane.blocker, null, `attempt ${i} must not terminalize`);
	}
});

test('C2: ceiling reached -> typed attempts-exhausted blocker', () => {
	let lane = makeLane();
	for (let i = 0; i < ATTEMPT_CEILING; i += 1) {
		lane = applyChildResult(lane, 'implement', { ok: false, error: 'boom' });
	}
	assert.deepEqual(lane.blocker, { type: 'attempts-exhausted', phase: 'implement' });
	assert.equal(decideNext(lane, makeObs()).action, 'blocked');
});

test('C2: success resets the attempt counter', () => {
	let lane = applyChildResult(makeLane(), 'implement', { ok: false, error: 'boom' });
	lane = applyChildResult(lane, 'implement', { ok: true });
	assert.equal(lane.attempts.implement, 0);
	assert.equal(lane.blocker, null);
});

const adaptivePolicy = {
	retry_count_is_terminal: false, max_same_failure_repeats: 2,
	max_wall_clock_minutes: 1, stop_on_child_contract_error: true,
};

test('retry policy: adaptive count and elapsed telemetry -> fixable work keeps retrying', () => {
	let lane = makeLane();
	for (let i = 0; i < 6; i++) {
		lane = applyChildResult(lane, 'implement', { ok: false, error: 'same' },
			{ retryPolicy: adaptivePolicy, now: i * 120_000 });
	}
	assert.equal(lane.attempts.implement, 6);
	assert.equal(lane.blocker, null);
	assert.equal(lane.retry_telemetry.implement.elapsed_ms, 600_000);
	assert.equal(lane.retry_telemetry.implement.same_failure_repeats, 6);
	const success = applyChildResult(lane, 'implement', { ok: true },
		{ retryPolicy: adaptivePolicy, now: 700_000 });
	assert.equal(success.attempts.implement, 0);
	assert.equal(success.retry_telemetry.implement, undefined);
});

test('retry policy: bounded repeat and wall clock limits -> original budget blocks', () => {
	const retryPolicy = { ...adaptivePolicy, retry_count_is_terminal: true };
	let lane = applyChildResult(makeLane(), 'implement', { ok: false, error: 'first' }, { retryPolicy, now: 0 });
	lane = applyChildResult(lane, 'implement', { ok: false, error: 'different' }, { retryPolicy, now: 1 });
	assert.equal(lane.blocker, null);
	const repeat = applyChildResult(lane, 'implement', { ok: false, error: 'different' }, { retryPolicy, now: 2 });
	assert.deepEqual(repeat.blocker, { type: 'attempts-exhausted', phase: 'implement' });
	const elapsed = applyChildResult(lane, 'implement', { ok: false, error: 'third' }, { retryPolicy, now: 60_000 });
	assert.deepEqual(elapsed.blocker, { type: 'retry-time-exhausted', phase: 'implement' });
});

test('retry policy: malformed child and explicit contract error -> policy blocker', () => {
	for (const result of [null, {}, { ok: 'true' }, { ok: false, error: { type: 'child-contract-error' } }]) {
		const lane = applyChildResult(makeLane(), 'implement', result, { retryPolicy: adaptivePolicy, now: 0 });
		assert.deepEqual(lane.blocker, { type: 'child-contract-error', phase: 'implement' });
	}
	assert.throws(() => applyChildResult(makeLane(), 'implement', null,
		{ retryPolicy: { ...adaptivePolicy, stop_on_child_contract_error: false }, now: 0 }), TypeError);
	const retry = applyChildResult(makeLane(), 'implement', null);
	assert.equal(retry.blocker, null);
});

test('retry policy: malformed policy at engine boundary -> throws for failures and apparent success', () => {
	const malformed = [
		{ retry_count_is_terminal: true, stop_on_child_contract_error: true },
		{ ...adaptivePolicy, unknown: 1 },
		{ ...adaptivePolicy, stop_on_child_contract_error: false },
		{ ...adaptivePolicy, retry_count_is_terminal: 'true' },
		{ ...adaptivePolicy, max_same_failure_repeats: undefined },
		{ ...adaptivePolicy, max_wall_clock_minutes: '1' },
		{ ...adaptivePolicy, max_wall_clock_minutes: 0 },
		{ ...adaptivePolicy, max_wall_clock_minutes: -1 },
		{ ...adaptivePolicy, max_wall_clock_minutes: 1.5 },
		{ ...adaptivePolicy, max_same_failure_repeats: Number.NaN },
		{ ...adaptivePolicy, max_same_failure_repeats: Number.POSITIVE_INFINITY },
		{ ...adaptivePolicy, max_same_failure_repeats: null },
		false, [],
	];

	for (const retryPolicy of malformed) {
		for (const result of [{ ok: false, error: 'same' }, { ok: true }]) {
			assert.throws(() => applyChildResult(makeLane(), 'implement', result,
				{ retryPolicy, now: 0 }), TypeError);
		}
	}
});

test('retry policy: null -> legacy failure ceiling and success reset match absent policy', () => {
	let current = makeLane();
	let legacy = makeLane();
	for (let attempt = 1; attempt <= ATTEMPT_CEILING; attempt++) {
		legacy = applyChildResult(legacy, 'implement', { ok: false });

		assert.doesNotThrow(() => {
			current = applyChildResult(current, 'implement', { ok: false }, { retryPolicy: null });
		});

		assert.deepEqual(current, legacy);
		assert.equal(current.attempts.implement, attempt);
	}
	assert.deepEqual(current.blocker, { type: 'attempts-exhausted', phase: 'implement' });
	legacy = applyChildResult(legacy, 'implement', { ok: true });
	assert.doesNotThrow(() => {
		current = applyChildResult(current, 'implement', { ok: true }, { retryPolicy: null });
	});
	assert.deepEqual(current, legacy);
	assert.equal(current.attempts.implement, 0);
});

test('retry policy: explicit contract error with ok true -> blocker before success, legacy unchanged', () => {
	const lane = makeLane({ attempts: { implement: 2 },
		retry_telemetry: { implement: { started_at: 0, elapsed_ms: 2, failure: 'old', same_failure_repeats: 1 } } });
	const result = { ok: true, error: { type: 'child-contract-error' } };

	const next = applyChildResult(lane, 'implement', result, { retryPolicy: adaptivePolicy, now: 3 });

	assert.deepEqual(next.blocker, { type: 'child-contract-error', phase: 'implement' });
	assert.equal(next.attempts.implement, 3);
	assert.equal(next.retry_telemetry.implement.elapsed_ms, 3);
	assert.deepEqual(applyChildResult(lane, 'implement', result),
		{ ...lane, attempts: { implement: 0 }, retry_telemetry: {} });
});

test('bounded recovery decision: backoff and active retry -> sibling stays actionable and watch does not settle', () => {
	const initial = makeLane();
	const obs = makeObs({ hasNewCommits: false });
	const result = { ok: false, error: { code: 'ECONNRESET' } };
	const failed = applyChildResult(initial, 'implement', result, { retryBudget: 1, now: 0 });
	const before = decideNext(failed, obs, { now: 4_999 });
	const ready = decideNext(failed, obs, { now: 5_000 });
	const started = beginRetryRecovery(failed, 'implement', { now: 5_000, operationId: 'attempt-1' });
	const active = decideNext(started, obs, { now: 5_001 });
	const sibling = decideNext(makeLane({ issue: 3097 }), makeObs({}), { now: 5_001 });

	assert.deepEqual(before, { action: 'wait-retry', phase: 'implement', failure_class: 'transient', retry_at: 5_000 });
	assert.equal(ready.action, 'implement');
	assert.equal(ready.retry.retry_at, 5_000);
	assert.deepEqual(active, { action: 'wait-recovery', phase: 'implement', operation_id: 'attempt-1', deadline_at: 1_205_000 });
	assert.equal(sibling.action, 'preflight');
	assert.equal(summarizeTransitions(null, [
		{ issue: 3096, decision: active },
		{ issue: 3097, decision: sibling },
	]).settled, false);
	assert.deepEqual(trackStalls({}, [{ issue: 3096, decision: before }], 1).stalled, []);
	assert.deepEqual(initial.attempts, {});
});

test('bounded recovery decision: remote observation or changed stage -> cannot bypass existing gates', () => {
	const result = { ok: false, error: { code: 'ETIMEDOUT' } };
	const failed = applyChildResult(makeLane(), 'merge', result, { retryBudget: 1, now: 0 });
	const pr = { number: 9, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'passing' };

	assert.equal(decideNext(failed, makeObs({ pr }), { now: 0 }).action, 'request-merge-approval');
	assert.equal(decideNext(failed, makeObs({ pr: { ...pr, ciStatus: 'failing' } }), { now: 0 }).action, 'fix-back');
	assert.equal(decideNext(failed, makeObs({ observationFailures: [{ source: 'pr' }] }), { now: 0 }).action, 'observation-failed');
	assert.equal(decideNext(failed, makeObs({ issueState: 'CLOSED' }), { now: 0 }).action, 'done');
});

test('bounded recovery: repeated stable failure -> persists parked issue until explicit clear', () => {
	const failure = (i) => ({ ok: false, error: {
		code: 'command-failed', message: 'check failed', task_id: `task-${i}`, head_sha: String(i).repeat(40),
	} });
	let next = applyChildResult(makeLane(), 'implement', failure(1), { retryBudget: 1, now: 0 });
	for (const i of [2, 3]) {
		const now = next.retry_recovery.pending.implement.retry_at;
		const operationId = `attempt-${i}`;
		next = beginRetryRecovery(next, 'implement', { now, operationId });
		next = applyChildResult(next, 'implement', failure(i), { retryBudget: 1, now, operationId });
	}

	const parked = JSON.parse(JSON.stringify(next));
	const cleared = clearRetryBudget({ ...parked, blocker: null }, 'implement', parked.blocker);
	const obs = makeObs({ hasNewCommits: false });

	assert.deepEqual(decideNext(parked, obs), {
		action: 'blocked', reason: 'attempts-exhausted', blocker: { type: 'attempts-exhausted', phase: 'implement' },
	});
	assert.equal(parked.retry_recovery.pending.implement.same_failure_repeats, 3);
	assert.equal(decideNext(cleared, obs).action, 'implement');
	assert.equal(cleared.retry_recovery.pending.implement, undefined);
});

test('bounded recovery: explicit interruption at deadline -> park budget and reset only by explicit clear', () => {
	const failed = applyChildResult(makeLane(), 'fix-back', { ok: false }, { retryBudget: 1, now: 0 });
	const started = beginRetryRecovery(failed, 'fix-back', { now: 15_000, operationId: 'retry-1' });
	const parked = finishInterruptedRecovery(started, 'fix-back', { now: 1_215_000, operationId: 'retry-1' });

	const cleared = clearRetryBudget({ ...parked, blocker: null }, 'fix-back', parked.blocker);

	assert.equal(parked.blocker.type, 'retry-time-exhausted');
	assert.equal(parked.retry_recovery.used_ms, 1_200_000);
	assert.equal(cleared.retry_recovery.used_ms, 0);
	assert.equal(cleared.retry_recovery.pending['fix-back'], undefined);
});

test('decision: failed required observations -> typed failure before every write action', () => {
	const observationFailures = [{ source: 'pr', subject: 'issue-3096', code: 'command-failed' }];
	for (const patch of [{}, { preflight: null }, { hasNewCommits: false }, { pr: { state: 'MERGED' } }]) {
		assert.deepEqual(decideNext(makeLane(), makeObs({ ...patch, observationFailures })),
			{ action: 'observation-failed', failures: observationFailures });
	}
});

test('C2: needs-human-check review verdict is a policy block', () => {
	const next = decideNext(makeLane(), makeObs({ review: makeReview('NEEDS-HUMAN-CHECK') }));
	assert.equal(next.action, 'blocked');
	assert.equal(next.reason, 'needs-human-check');
});

// --- C3: real contract gates preserved ---

test('C3: merge-ready without approval -> request-merge-approval, never merge', () => {
	const obs = makeObs({
		pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'passing' },
	});
	const next = decideNext(makeLane(), obs);
	assert.equal(next.action, 'request-merge-approval');
});

test('C3: merge only with explicit approval + green CI + same-head review', () => {
	const obs = makeObs({
		pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'passing' },
	});
	const lane = makeLane({ approvals: { merge: true } });
	assert.equal(decideNext(lane, obs).action, 'merge');
});

test('C3: public package change without changeset -> fix-back, never create-pr', () => {
	const next = decideNext(makeLane(), makeObs({ changesetPresent: false, review: null }));
	assert.equal(next.action, 'fix-back');
	assert.equal(next.reason, 'changeset-missing');
});

test('C3: changeset present and review passed -> create-pr', () => {
	const next = decideNext(makeLane(), makeObs());
	assert.equal(next.action, 'create-pr');
});

// --- D1: cross-issue dependency gate (multi-layer lanes) ---

test('D1: unmet dependencies -> wait-dependencies, before any other action', () => {
	const next = decideNext(
		makeLane(),
		makeObs({ unmetDependencies: [3356], branch: null, worktree: null, hasNewCommits: false, localChecks: null, review: null }),
	);
	assert.equal(next.action, 'wait-dependencies');
	assert.deepEqual(next.unmet, [3356]);
});

test('D1: unmet dependencies outrank mid-flight state too', () => {
	const next = decideNext(makeLane(), makeObs({ unmetDependencies: [3356] }));
	assert.equal(next.action, 'wait-dependencies');
});

test('D1: satisfied dependencies (empty list) proceed normally', () => {
	const next = decideNext(makeLane(), makeObs({ unmetDependencies: [], review: null }));
	assert.equal(next.action, 'review');
});

test('D1: standing blocker still outranks dependency wait', () => {
	const lane = makeLane({ blocker: { type: 'attempts-exhausted', phase: 'implement' } });
	const next = decideNext(lane, makeObs({ unmetDependencies: [3356] }));
	assert.equal(next.action, 'blocked');
});

// --- watch mode: pure transition diffing over plan-all snapshots ---

test('watch: first snapshot reports every decision as a transition from null', () => {
	const next = [{ issue: 3356, decision: { action: 'implement' } }];
	const out = summarizeTransitions(null, next);
	assert.deepEqual(out.changes, [{ issue: 3356, from: null, to: 'implement' }]);
	assert.equal(out.settled, false);
});

test('watch: only changed decisions are reported', () => {
	const prev = [
		{ issue: 3356, decision: { action: 'wait-ci' } },
		{ issue: 3357, decision: { action: 'wait-dependencies' } },
	];
	const next = [
		{ issue: 3356, decision: { action: 'wait-ci' } },
		{ issue: 3357, decision: { action: 'implement' } },
	];
	const out = summarizeTransitions(prev, next);
	assert.deepEqual(out.changes, [{ issue: 3357, from: 'wait-dependencies', to: 'implement' }]);
});

test('watch: same stage with a replaced target -> wake once and reset only that issue', () => {
	const review = { action: 'review', head: 'a', policy: { sha256: 'old' } };
	const before = [{ issue: 1, decision: review }, { issue: 2, decision: { action: 'implement' } }];
	const counts = trackStalls(null, before, 2).counts;
	const unrelated = structuredClone(before);
	unrelated[0].obs = { pr: { number: 3, headSha: 'stale', canonicalAttempt: [10, 2] } };
	assert.deepEqual(summarizeTransitions(before, unrelated).changes, []);
	for (const patch of [{ head: 'b' }, { policy: { sha256: 'new' } }, { dispatch: ['code'] }]) {
		const after = [{ issue: 1, decision: { ...review, ...patch } }, before[1]];

		const { changes } = summarizeTransitions(before, after);

		assert.deepEqual(changes, [{ issue: 1, from: 'review', to: 'review', reason: 'work-target-changed' }]);
		assert.deepEqual(trackStalls(counts, after, 2, changes).stalled, [{ issue: 2, action: 'implement', ticks: 2 }]);
		assert.deepEqual(summarizeTransitions(after, structuredClone(after)).changes, []);
	}
});

test('watch: missed publication and CI movement -> reconcile actual heads, not wall time', () => {
	const snapshot = (headSha, elapsed) => [{ issue: 42, decision: { action: 'wait-ci', pr: 10 },
		obs: { pr: { headSha }, elapsed } }];

	const { changes } = summarizeTransitions(snapshot('a', 1), snapshot('b', 2));

	assert.equal(changes[0]?.reason, 'work-target-changed');
	assert.deepEqual(summarizeTransitions(snapshot('a', 1), snapshot('a', 2)).changes, []);
	const retry = snapshot('a', 3);
	retry[0].obs.pr.canonicalAttempt = [17, 2];
	const first = snapshot('a', 1);
	first[0].obs.pr.canonicalAttempt = [17, 1];
	assert.equal(summarizeTransitions(first, retry).changes[0]?.reason, 'work-target-changed');
});

test('watch: lane settles when every issue is done or blocked', () => {
	const next = [
		{ issue: 3356, decision: { action: 'done' } },
		{ issue: 3357, decision: { action: 'blocked' } },
	];
	assert.equal(summarizeTransitions(null, next).settled, true);
	const live = [
		{ issue: 3356, decision: { action: 'done' } },
		{ issue: 3357, decision: { action: 'wait-ci' } },
	];
	assert.equal(summarizeTransitions(null, live).settled, false);
});

// --- supporting decisions the loop relies on ---

test('stale review head triggers re-review, not merge', () => {
	const next = decideNext(makeLane(), makeObs({ review: makeReview('PASS', 'b'.repeat(40)) }));
	assert.equal(next.action, 'review');
});

test('review block -> fix-back with reason', () => {
	const next = decideNext(makeLane(), makeObs({ review: makeReview('BLOCK') }));
	assert.equal(next.action, 'fix-back');
	assert.equal(next.reason, 'review-block');
});

test('failing CI -> fix-back ci-failing', () => {
	const next = decideNext(
		makeLane(),
		makeObs({ pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'failing' } }),
	);
	assert.equal(next.action, 'fix-back');
	assert.equal(next.reason, 'ci-failing');
});

test('conflicting PR -> resolve-conflict', () => {
	const next = decideNext(
		makeLane(),
		makeObs({ pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable: 'CONFLICTING', ciStatus: 'pending' } }),
	);
	assert.equal(next.action, 'resolve-conflict');
});

test('unknown mergeability never authorizes merge even with green current-head CI', () => {
	for (const mergeable of ['UNKNOWN', null]) {
		const next = decideNext(
			makeLane({ approvals: { merge: true } }),
			makeObs({ pr: { number: 1, state: 'OPEN', headSha: 'a'.repeat(40), mergeable, ciStatus: 'passing' } }),
		);
		assert.equal(next.action, 'wait-mergeability');
	}
});

test('PR head behind local head -> push', () => {
	const next = decideNext(
		makeLane(),
		makeObs({ pr: { number: 1, state: 'OPEN', headSha: 'c'.repeat(40), mergeable: 'MERGEABLE', ciStatus: 'passing' } }),
	);
	assert.equal(next.action, 'push');
});

// --- C3b: changeset gate file classification (observeIssue's input) ---
// decideNext only consumes publicPackagesTouched/changesetPresent; the
// classification that produces them lived inline in observeIssue and drifted
// silently, so it is pinned here directly.

test('C3b: production source under packages/ is consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/platform-express/src/adapter.ts'), true);
});

test('C3b: test files are not consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/platform-express/src/adapter.test.ts'), false);
	assert.equal(isConsumerVisibleFile('packages/graphql/src/async-module-options.consumer.test-fixture.ts'), false);
});

test('#4154 classifier: nonshipping JavaScript tests do not require a changeset', () => {
	for (const extension of ['mjs', 'cjs', 'js', 'ts', 'cts', 'mts']) {
		assert.equal(isConsumerVisibleFile(`packages/cli/scripts/local-test-env.test.${extension}`), false, extension);
	}
});

test('#4154 classifier: declared development entry differs from production inputs', () => {
	assert.equal(isConsumerVisibleFile('packages/cli/scripts/local-test-env.mjs'), false);
	for (const file of [
		'packages/cli/scripts/generate-published-internal-dependencies.mjs',
		'packages/cli/src/new/templates/app/README.md',
		'packages/cli/src/new/templates/app/app.test.js',
		'packages/cli/bin/fluo.mjs',
		'packages/react/src/runtime.ts',
		'packages/platform-express/src/adapter.ts',
		'packages/prisma/src/fixtures/client.ts',
		'packages/cli/dist/new/templates/README.md',
		'packages/cli/package.json',
		'packages/cli/README.ko.md',
		'packages/cli/LICENSE',
		'packages/unknown/scripts/check.mjs',
	]) assert.equal(isConsumerVisibleFile(file), true, file);
});

test('C3b: declared nonshipping test-support scopes are not consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/platform-express/test-types/testing-http-adapter-portability.d.ts'), false);
	assert.equal(isConsumerVisibleFile('packages/platform-bun/src/test-support/application.ts'), false);
	assert.equal(isConsumerVisibleFile('packages/terminus/test-fixtures/public-subpaths-import.ts'), false);
});

test('#4154 fix-back classifier: missing packaging evidence keeps support paths consumer-visible', () => {
	for (const file of [
		'packages/platform-deno/test/helper.ts',
		'packages/platform-deno/fixtures/data.json',
		'packages/platform-deno/test-types/helper.d.ts',
		'packages/platform-deno/test-fixtures/data.json',
		'packages/platform-deno/__tests__/helper.ts',
	]) assert.equal(isConsumerVisibleFile(file), true, file);
});

test('C3b: private package-root fixtures are not consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/prisma/fixtures/after-commit/package.json'), false);
	assert.equal(isConsumerVisibleFile('packages/prisma/fixtures/after-commit/pnpm-lock.yaml'), false);
});

test('C3b: production paths including nested fixtures stay consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/prisma/package.json'), true);
	assert.equal(isConsumerVisibleFile('packages/prisma/README.md'), true);
	assert.equal(isConsumerVisibleFile('packages/prisma/README.ko.md'), true);
	assert.equal(isConsumerVisibleFile('packages/prisma/LICENSE'), true);
	assert.equal(isConsumerVisibleFile('packages/prisma/src/fixtures/client.ts'), true);
	assert.equal(isConsumerVisibleFile('packages/prisma/dist/fixtures/client.js'), true);
});

test('C3b: a directory merely starting with "test" stays consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/testing/src/http.ts'), true);
	assert.equal(isConsumerVisibleFile('packages/platform-deno/src/testing-support.ts'), true);
});

test('C3b: docs and non-package paths are not consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('docs/contracts/testing-guide.md'), false);
	assert.equal(isConsumerVisibleFile('tooling/governance/verify-platform-consistency-governance.mjs'), false);
});

// npm auto-includes package-root README*/LICENSE* in the tarball regardless of
// the manifest `files` field (proven live on #3347: `npm pack --dry-run` showed
// README.md and README.ko.md shipping for @fluojs/testing despite files:["dist"]).
// The old predicate excluded every .md, so a README-only change slipped the
// changeset gate until a reviewer caught it.
test('C3b: package-root README and LICENSE ship in the tarball -> consumer-visible', () => {
	assert.equal(isConsumerVisibleFile('packages/studio/README.md'), true);
	assert.equal(isConsumerVisibleFile('packages/testing/README.ko.md'), true);
	assert.equal(isConsumerVisibleFile('packages/studio/LICENSE'), true);
});

test('C3b: declared nonshipping root notes differ from production Markdown', () => {
	assert.equal(isConsumerVisibleFile('packages/studio/src/README.md'), true);
	assert.equal(isConsumerVisibleFile('packages/cli/src/assets/guide.md'), true);
	assert.equal(isConsumerVisibleFile('packages/cli/input.md'), true);
	assert.equal(isConsumerVisibleFile('packages/studio/CHANGELOG.md'), false);
	assert.equal(isConsumerVisibleFile('packages/graphql/field-resolver-rfc.md'), false);
	assert.equal(isConsumerVisibleFile('packages/graphql/field-resolver-rfc.ko.md'), false);
});

test('C3b: changeset files are recognized, README is not', () => {
	assert.equal(isChangesetFile('.changeset/bright-suns-juggle.md'), true);
	assert.equal(isChangesetFile('.changeset/README.md'), false);
	assert.equal(isChangesetFile('packages/studio/CHANGELOG.md'), false);
});

// --- C5: watch stall detection ---
// Transitions-only output reads "no change" as "no problem"; issue 3400
// disproved that by sitting in `review` for hours after a unanimous triad
// with no nudge.
const snap = (pairs) => pairs.map(([issue, action]) => ({ issue, decision: { action } }));

test('C5: first tick starts counts at 1 and reports nothing below threshold', () => {
	const r = trackStalls(null, snap([[3400, 'review']]), 3);
	assert.deepEqual(r.counts, { 3400: { action: 'review', ticks: 1 } });
	assert.deepEqual(r.stalled, []);
});

test('C5: an unchanged decision stalls at the threshold and at every multiple', () => {
	let counts = null;
	const reported = [];
	for (let i = 0; i < 6; i++) {
		const r = trackStalls(counts, snap([[3400, 'review']]), 3);
		counts = r.counts;
		reported.push(r.stalled.length);
	}
	// ticks 1..6 -> stall fires at 3 and 6 only
	assert.deepEqual(reported, [0, 0, 1, 0, 0, 1]);
	assert.deepEqual(counts, { 3400: { action: 'review', ticks: 6 } });
});

test('C5: a decision change resets the stall counter', () => {
	let counts = trackStalls(null, snap([[3400, 'review']]), 2).counts;
	counts = trackStalls(counts, snap([[3400, 'review']]), 2).counts; // ticks 2 -> fired
	const r = trackStalls(counts, snap([[3400, 'wait-ci']]), 2);
	assert.deepEqual(r.counts, { 3400: { action: 'wait-ci', ticks: 1 } });
	assert.deepEqual(r.stalled, []);
});

test('C5: terminal and derivative-wait states never stall', () => {
	let counts = null;
	for (let i = 0; i < 4; i++) {
		const r = trackStalls(
			counts,
			snap([[1, 'done'], [2, 'blocked'], [3, 'wait-dependencies']]),
			2,
		);
		counts = r.counts;
		assert.deepEqual(r.stalled, []);
	}
});

test('C5: threshold 0 disables stall reporting', () => {
	let counts = null;
	for (let i = 0; i < 5; i++) {
		const r = trackStalls(counts, snap([[3400, 'review']]), 0);
		counts = r.counts;
		assert.deepEqual(r.stalled, []);
	}
});

test('C5: a non-array snapshot is rejected', () => {
	assert.throws(() => trackStalls(null, null, 3), TypeError);
});

// --- C4: `$create-ledger` v2 ledger intake ---
// v4 consumes the issue set, dependency edges, and the authority
// grant (`authority_scope.pr_merge` -> every issue's merge approval) from a
// v2 ledger; the rest of v2 describes v1 DAG machinery that v4 does not have.

test('C4: v2 ledger translates to init specs with dependency edges', () => {
	const { laneId, baseBranch, specs } = laneV2ToInitSpecs({
		version: 2,
		lane_id: 'lane-3134-3268-3333-studio-runtime',
		base_branch: 'main',
		confirmed_issues: [3134, 3268, 3333],
		dependency_graph: { 3134: [3268] },
	});
	assert.equal(laneId, 'lane-3134-3268-3333-studio-runtime');
	assert.equal(baseBranch, 'main');
	assert.deepEqual(specs, [
		{ n: 3134, deps: [3268] },
		{ n: 3268, deps: [] },
		{ n: 3333, deps: [] },
	]);
});

test('C4: v2 ledger without a dependency graph yields independent issues', () => {
	const { specs } = laneV2ToInitSpecs({
		version: 2,
		lane_id: 'lane-x',
		confirmed_issues: [10, 20],
	});
	assert.deepEqual(specs, [{ n: 10, deps: [] }, { n: 20, deps: [] }]);
});

test('C4: v2 ledger pr_merge grant is imported as the merge approval', () => {
	// create-ledger already lands the maintainer's merge grant in
	// authority_scope.pr_merge; v4 must not drop it and re-ask per issue.
	const { mergeApproved } = laneV2ToInitSpecs({
		version: 2,
		lane_id: 'lane-x',
		confirmed_issues: [10],
		authority_scope: { pr_merge: true },
	});
	assert.equal(mergeApproved, true);
});

test('C4: missing or false authority_scope.pr_merge yields no merge approval', () => {
	assert.equal(
		laneV2ToInitSpecs({ version: 2, lane_id: 'l', confirmed_issues: [1] }).mergeApproved,
		false,
	);
	assert.equal(
		laneV2ToInitSpecs({ version: 2, lane_id: 'l', confirmed_issues: [1], authority_scope: { pr_merge: false } }).mergeApproved,
		false,
	);
});

test('C4: non-v2 input is rejected', () => {
	assert.throws(() => laneV2ToInitSpecs({ version: 4, confirmed_issues: [1] }), /version.*2/);
	assert.throws(() => laneV2ToInitSpecs(null), /version.*2/);
});

test('C4: empty or malformed confirmed_issues is rejected', () => {
	assert.throws(() => laneV2ToInitSpecs({ version: 2, confirmed_issues: [] }), /confirmed_issues/);
	assert.throws(() => laneV2ToInitSpecs({ version: 2, confirmed_issues: [0] }), /confirmed_issues/);
	assert.throws(() => laneV2ToInitSpecs({ version: 2 }), /confirmed_issues/);
});

// C4b: provenance back-reference. During a run, two files describe "the
// lane" (the v2 planning ledger and the v4 runtime state); the v4 file must
// point at the exact ledger bytes it was initialized from, so planning
// evidence and runtime state stay linked after the ledger or the lane moves.
test('C4b: sourceLedgerRef binds the ledger path to a sha256 of its bytes', () => {
	const ref = sourceLedgerRef('.omo/ledgers/lane-x.json', 'abc');
	assert.deepEqual(ref, {
		path: '.omo/ledgers/lane-x.json',
		// sha256("abc") — fixed vector, so a hash-algorithm drift fails loudly.
		sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
	});
});

test('C4b: sourceLedgerRef rejects an empty path or non-string contents', () => {
	assert.throws(() => sourceLedgerRef('', 'abc'), TypeError);
	assert.throws(() => sourceLedgerRef('.omo/lanes/x.json', null), TypeError);
});

test('C4: a dependency outside the lane is rejected, not silently dropped', () => {
	assert.throws(
		() => laneV2ToInitSpecs({ version: 2, lane_id: 'l', confirmed_issues: [1, 2], dependency_graph: { 1: [99] } }),
		/dependency 99 of issue 1 is not in confirmed_issues/,
	);
});
test('watch: same action with changed overlap head, sibling or file -> coordination transition', () => {
  const before = [{ issue: 42, decision: { action: 'review',
    overlaps: [{ issue: 43, head: 'a'.repeat(40), pr: null, files: ['README.md'], state: 'review' }] } }];
  for (const patch of [{ issue: 44 }, { head: 'b'.repeat(40) }, { files: ['CONTEXT.md'] }]) {
    const after = structuredClone(before);
    Object.assign(after[0].decision.overlaps[0], patch);

    assert.deepEqual(summarizeTransitions(before, after).changes, [{
      issue: 42, from: 'review', to: 'review', reason: 'coordination-targets-changed',
    }]);
  }
});

test('watch selected siblings: identical overlaps and changed sibling or wait files -> coordination transition', () => {
  const before = [{ issue: 44, decision: { action: 'wait-preflight-overlap', files: ['README.md'],
    siblings: [{ issue: 42, head: 'a'.repeat(40) }], overlaps: [{ issue: 42 }, { issue: 43 }] } }];
  for (const patch of [{ siblings: [{ issue: 43, head: 'a'.repeat(40) }] }, { files: ['CONTEXT.md'] }]) {
    const next = structuredClone(before);
    Object.assign(next[0].decision, patch);

    assert.deepEqual(summarizeTransitions(before, next).changes, [{
      issue: 44, from: 'wait-preflight-overlap', to: 'wait-preflight-overlap', reason: 'coordination-targets-changed',
    }]);
  }
});
