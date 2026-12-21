// execute-lane v4 decision engine.
//
// Design invariants (each reverses a diagnosed v3 stall root cause):
// - No session identity: decisions derive ONLY from (lane file, observed
//   git/GitHub state). Any coordinator can resume any lane at any time.
// - Retries are issue-local and honor the lane's admitted recovery policy.
//   They do not replace observations or admit stage evidence.
// - GitHub is the durable state store: branch, worktree, PR, checks and
//   merge state are observed fresh, never journaled as identity.
// - CI is a subscription (`gh pr checks --watch` in the CLI), never a
//   polling ceremony.

import { isDeepStrictEqual } from 'node:util';
import { contractDigest, evaluatePreflight, validatePreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { retentionFreshAxes, validateReviewFact } from '../../review-head/scripts/contracts.mjs';
import { dispatchFor } from './dispatch-targets.mjs';
import { recordRetryOutcome, validateRetryBudgetMarker, withRetryDecision } from './retry-budget.mjs';

export {
	beginRetryRecovery, clearRetryBudget, finishInterruptedRecovery, RETRY_BUDGET_VERSION,
	validateRetryBudgetMarker, withRetryDecision,
} from './retry-budget.mjs';

export const ATTEMPT_CEILING = 3;

export const localCheckBinding = (review, acceptedAt) => {
	if (review?.verdict !== 'pass' || typeof acceptedAt !== 'string'
		|| !Number.isFinite(Date.parse(acceptedAt)) || new Date(acceptedAt).toISOString() !== acceptedAt) {
		throw new TypeError('local CI requires a recorded passing review');
	}
	return { preflightSha256: review.preflight_sha256, reviewSha256: contractDigest({ review, acceptedAt }), reviewAcceptedAt: acceptedAt };
};

const isCurrentLocalCheck = (value, headSha, binding) =>
	typeof value === 'object' && value !== null && binding !== null
	&& value.head === headSha
	&& value.preflightSha256 === binding.preflightSha256
	&& value.reviewSha256 === binding.reviewSha256;

// A waiver is an operator assertion, never execution evidence. Keep its
// wrapper intact so admission and later observations check the same binding.
export const isValidLocalCiWaiver = (fact, { headSha, laneId, issue, contractSha256, binding }) => {
	const exactKeys = (value, keys) => typeof value === 'object' && value !== null && !Array.isArray(value)
		&& Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
	const timestamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
		&& new Date(value).toISOString() === value;
	const digest = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
	if (!binding || !exactKeys(fact, ['head', 'accepted_at', 'value'])
		|| typeof fact.head !== 'string' || !/^[0-9a-f]{40}$/u.test(fact.head)
		|| fact.head !== headSha || !timestamp(fact.accepted_at)) return false;
	const value = fact.value;
	if (!exactKeys(value, ['laneId', 'issue', 'status', 'scope', 'preflightSha256', 'reviewSha256',
		'reviewAcceptedAt', 'authority', 'evidence'])
		|| typeof value.laneId !== 'string' || !value.laneId.trim() || value.laneId !== laneId
		|| !Number.isSafeInteger(value.issue) || value.issue < 1 || value.issue !== issue
		|| value.status !== 'waived' || value.scope !== 'full-local-ci'
		|| value.authority !== 'explicit-operator-instruction'
		|| !digest(value.preflightSha256) || value.preflightSha256 !== binding.preflightSha256
		|| !digest(value.reviewSha256) || value.reviewSha256 !== binding.reviewSha256
		|| !timestamp(value.reviewAcceptedAt) || value.reviewAcceptedAt !== binding.reviewAcceptedAt) return false;
	const evidence = value.evidence;
	return exactKeys(evidence, ['kind', 'contractSha256', 'criteria'])
		&& evidence.kind === 'accepted-preflight'
		&& digest(evidence.contractSha256) && evidence.contractSha256 === contractSha256
		&& Array.isArray(evidence.criteria) && evidence.criteria.length > 0
		&& evidence.criteria.every((criterion) => typeof criterion === 'string'
			&& criterion.trim().length > 0 && criterion === criterion.trim())
		&& new Set(evidence.criteria).size === evidence.criteria.length;
};

const PHASES = new Set([
	'preflight',
	'implement',
	'verify-local',
	'review',
	'fix-back',
	'create-pr',
	'push',
	'merge',
	'cleanup',
	'resolve-conflict',
]);

const requireRecord = (value, name) => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new TypeError(`${name} must be an object.`);
	}
	return value;
};

export const validateRetryPolicy = (policy) => {
	requireRecord(policy, 'retry_policy');
	const fields = ['retry_count_is_terminal', 'max_same_failure_repeats',
		'max_wall_clock_minutes', 'stop_on_child_contract_error'];
	if (Reflect.ownKeys(policy).length !== fields.length
		|| fields.some((field) => !Object.hasOwn(policy, field))
		|| typeof policy.retry_count_is_terminal !== 'boolean'
		|| policy.stop_on_child_contract_error !== true) {
		throw new TypeError('retry_policy requires exactly four approved fields, boolean retry_count_is_terminal and stop_on_child_contract_error: true');
	}
	const positiveLimits = [policy.max_same_failure_repeats, policy.max_wall_clock_minutes]
		.every((limit) => Number.isSafeInteger(limit) && limit > 0);
	const nullLimits = policy.retry_count_is_terminal === false
		&& policy.max_same_failure_repeats === null && policy.max_wall_clock_minutes === null;
	if (!positiveLimits && !nullLimits) {
		throw new TypeError('retry_policy limits must both be positive integers, or both null with retry_count_is_terminal: false');
	}
};

/**
 * Fold one child result into the lane. Pure.
 * A well-formed success resets the phase attempt counter. Anything else
 * (failure, malformed shape) follows the approved retry policy. Legacy
 * entries without one retry until ATTEMPT_CEILING. Blockers are resumable.
 */
export const applyChildResult = (lane, phase, result, { retryPolicy, retryBudget, now, operationId } = {}) => {
	requireRecord(lane, 'lane');
	if (!PHASES.has(phase)) {
		throw new TypeError(`unknown phase: ${phase}`);
	}
	if (retryPolicy !== undefined && retryPolicy !== null) validateRetryPolicy(retryPolicy);
	validateRetryBudgetMarker(retryBudget);
	if (retryBudget === undefined && (operationId !== undefined || lane.retry_recovery)) {
		throw new TypeError('retry recovery state requires retry_budget: 1');
	}
	const next = structuredClone(lane);
	next.attempts ??= {};
	if (retryBudget !== undefined) return recordRetryOutcome(next, phase, result, { now, operationId });
	const wellFormed =
		typeof result === 'object' && result !== null && result.ok === true;
	if (wellFormed && !(retryPolicy?.stop_on_child_contract_error &&
		result.error?.type === 'child-contract-error')) {
		next.attempts[phase] = 0;
		if (next.retry_telemetry) delete next.retry_telemetry[phase];
		return next;
	}
	const attempts = (next.attempts[phase] ?? 0) + 1;
	next.attempts[phase] = attempts;
	if (!retryPolicy) {
		if (attempts >= ATTEMPT_CEILING) {
			next.blocker = { type: 'attempts-exhausted', phase };
		}
		return next;
	}
	if (!Number.isFinite(now)) {
		throw new TypeError('retry policy requires the observation time in milliseconds');
	}
	const previous = next.retry_telemetry?.[phase];
	const failure = JSON.stringify(result?.error ?? result?.failed_command ?? result);
	const telemetry = {
		started_at: previous?.started_at ?? now,
		elapsed_ms: now - (previous?.started_at ?? now),
		failure,
		same_failure_repeats: previous && previous.failure === failure
			? previous.same_failure_repeats + 1 : 1,
	};
	next.retry_telemetry ??= {};
	next.retry_telemetry[phase] = telemetry;
	if (retryPolicy.stop_on_child_contract_error &&
		(!result || Array.isArray(result) || typeof result.ok !== 'boolean'
			|| result.error?.type === 'child-contract-error')) {
		next.blocker = { type: 'child-contract-error', phase };
	} else if (retryPolicy.retry_count_is_terminal &&
		telemetry.elapsed_ms >= retryPolicy.max_wall_clock_minutes * 60_000) {
		next.blocker = { type: 'retry-time-exhausted', phase };
	} else if (retryPolicy.retry_count_is_terminal &&
		telemetry.same_failure_repeats >= retryPolicy.max_same_failure_repeats) {
		next.blocker = { type: 'attempts-exhausted', phase };
	}
	return next;
};

// Compare durable work inputs, not elapsed time, guide text or grant writes
// caused by the watch itself. A transition wakes the lead; it is not a lease.
function workTarget({ decision, obs }) {
	const remote = decision.pr ? obs?.pr : null;
	return [
		decision.head ?? obs?.headSha, decision.base, decision.reason, decision.stage,
		decision.policy?.sha256 ?? obs?.preflightPolicy?.sha256, decision.dispatch,
		decision.pr, remote?.headSha, remote?.canonicalAttempt,
		obs?.issueSha256, decision.unmet, decision.checkpoint,
	];
}

/**
 * Diff two plan-all snapshots for watch mode. Pure.
 * Returns the per-issue action transitions plus whether the lane has
 * settled (every issue done or blocked). `prev` may be null on the
 * first tick, in which case every decision reports as a transition
 * from null.
 */
export const summarizeTransitions = (prev, next) => {
	if (!Array.isArray(next)) {
		throw new TypeError('next snapshot must be an array.');
	}
	const prevByIssue = new Map(
		(Array.isArray(prev) ? prev : []).map((row) => [row.issue, row]),
	);
	const changes = [];
	for (const row of next) {
		const prior = prevByIssue.get(row.issue);
		const previous = prior?.decision;
		const from = previous?.action ?? null;
		const to = row.decision.action;
		if (from !== to) changes.push({ issue: row.issue, from, to });
		else if ((['wait-generated-integration', 'wait-preflight-overlap'].includes(to) &&
			JSON.stringify(previous.siblings) !== JSON.stringify(row.decision.siblings)) ||
			(to === 'wait-preflight-overlap' &&
				JSON.stringify(previous.files) !== JSON.stringify(row.decision.files)) ||
			JSON.stringify(previous?.overlaps) !== JSON.stringify(row.decision.overlaps)) {
			changes.push({ issue: row.issue, from, to, reason: 'coordination-targets-changed' });
		} else if (!isDeepStrictEqual(workTarget(prior), workTarget(row))) {
			changes.push({ issue: row.issue, from, to, reason: 'work-target-changed' });
		}
	}
	const settled = next.every((row) =>
		['done', 'blocked'].includes(row.decision.action),
	);
	return { changes, settled };
};

// Stall detection for watch. Transitions-only output reads "no change" as
// "no problem", and that assumption broke live: issue 3400 sat in `review`
// for hours after a unanimous triad because the lead never consulted `plan`
// and nothing nudged it. Terminal states never stall, and wait-dependencies
// is exempt because it is derivative waiting — the upstream issue's own stall
// fires instead.
const STALL_EXEMPT = new Set(['done', 'blocked', 'wait-dependencies', 'wait-retry']);

export const trackStalls = (counts, next, threshold, changes = []) => {
	if (!Array.isArray(next)) {
		throw new TypeError('next snapshot must be an array.');
	}
	const nextCounts = {};
	const stalled = [];
	const moved = new Set(changes.map(change => change.issue));
	for (const row of next) {
		const key = String(row.issue);
		const action = row.decision.action;
		const prev = counts?.[key];
		const ticks = prev && prev.action === action && !moved.has(row.issue) ? prev.ticks + 1 : 1;
		nextCounts[key] = { action, ticks };
		const due = threshold > 0 && ticks >= threshold && ticks % threshold === 0;
		if (due && !STALL_EXEMPT.has(action)) {
			stalled.push({ issue: row.issue, action, ticks });
		}
	}
	return { counts: nextCounts, stalled };
};

const hasAcceptedPreflight = (lane, obs) => {
	if (obs.repository !== lane.addition.issue.repository || obs.preflight?.issue !== lane.issue) {
		return false;
	}
	try {
		validatePreflight(obs.preflight);
		return true;
	} catch (error) {
		if (!(error instanceof TypeError)) throw error;
		return false;
	}
};

/**
 * Decide the next action for one issue. Pure function of
 * (lane state, fresh observation). Returns { action, reason?, ... }.
 */
export const decideNext = (lane, obs, { now, includeRetry = true } = {}) => {
	requireRecord(lane, 'lane');
	requireRecord(obs, 'obs');
	const decision = decideWorkflowAction(lane, obs);
	return includeRetry ? withRetryDecision(lane, decision, now) : decision;
};

const decideWorkflowAction = (lane, obs) => {
	if (obs.observationFailures?.length) {
		return { action: 'observation-failed', failures: obs.observationFailures };
	}

	// 1. Standing typed blockers park the issue until a human acts.
	if (lane.blocker !== null && lane.blocker !== undefined) {
		return { action: 'blocked', reason: lane.blocker.type, blocker: lane.blocker };
	}

	// 2. Merged PR: converge to cleanup, then done.
	const isAdded = Object.hasOwn(lane, 'addition');
	const merged = obs.pr?.state === 'MERGED';
	const externallyClosed = obs.issueState === 'CLOSED' && !obs.pr;
	// Historical acceptance is enough only for terminal handling. Live work
	// below must still validate the contract against current issue content.
	const mayFinalize = (merged || externallyClosed) && (!isAdded || hasAcceptedPreflight(lane, obs));
	if (mayFinalize && merged) {
		if (obs.branch || obs.worktree) {
			if (isAdded) {
				const repository = lane.addition.issue.repository;
				const approved = obs.repository === repository
					&& lane.approvals?.cleanup?.repository === repository && lane.approvals.cleanup.pr === obs.pr.number;
				return { action: approved ? 'cleanup' : 'request-cleanup-approval', repository, pr: obs.pr.number };
			}
			return { action: 'cleanup', pr: obs.pr.number };
		}
		return { action: 'done', pr: obs.pr.number };
	}
	if (mayFinalize && externallyClosed) {
		return { action: 'done', reason: 'issue-closed-externally' };
	}

	// 2.5 Cross-issue dependency gate: a dependent issue does nothing until
	//     every depends_on issue is observably terminal (GitHub issue CLOSED).
	//     Observed live, never journaled — release is automatic and ceremony-free.
	if (Array.isArray(obs.unmetDependencies) && obs.unmetDependencies.length > 0) {
		return { action: 'wait-dependencies', unmet: obs.unmetDependencies };
	}

	// The issue/base/contract binding survives implementation head movement.
	// The lead's observed diff may expand the policy, never shrink it.
	const preflight = evaluatePreflight(obs.preflight, { ...obs, issue: lane.issue });
	if (!preflight.valid) {
		return { action: 'preflight', dispatch: dispatchFor('preflight'), reason: preflight.reason, ...(preflight.files ? { files: preflight.files } : {}) };
	}

	// 3. Nothing implemented yet (or implementation retry).
	if (!obs.branch || !obs.worktree || !obs.hasNewCommits) {
		return { action: 'implement', dispatch: dispatchFor('implement') };
	}

	// 4. Release governance: public package changes ship a changeset
	//    before review, so reviewers see the final head.
	if (obs.publicPackagesTouched === true && obs.changesetPresent !== true) {
		return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'changeset-missing', head: obs.headSha };
	}

	// Integration evidence is distinct from full local CI. Upstream movement
	// alone does not request it; the CLI observes incorporated generated inputs.
	if (obs.generatedIntegrationRequired?.length && !obs.generatedIntegration) {
		return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'generated-integration-evidence-missing', head: obs.headSha };
	}

	// 5. Recompute the selective gate from exact-head, exact-policy evidence.
	// Legacy arbitrary verdicts (including 'merge') can never advance.
	let review;
	try {
		review = validateReviewFact(obs.review, obs.headSha, preflight.policy);
	} catch {
		let axes = preflight.policy.active_axes;
		try { axes = retentionFreshAxes(obs.reviewRetention, obs.headSha, preflight.policy); } catch { /* Invalid proof retains the full policy. */ }
		return { action: 'review', dispatch: dispatchFor('review', axes), head: obs.headSha, policy: preflight.policy };
	}
	if (review.verdict === 'block') {
		return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'review-block', head: obs.headSha };
	}
	if (review.verdict === 'needs-human-check') {
		return { action: 'blocked', reason: 'needs-human-check' };
	}

	// 6. Failed applicable local evidence always fixes back, including receipt
	//    revalidation failures. Missing full local CI evidence is not a gate.
	let binding;
	try {
		binding = localCheckBinding(review, obs.reviewAcceptedAt);
	} catch {
		return { action: 'review', dispatch: dispatchFor('review', preflight.policy.active_axes), head: obs.headSha, policy: preflight.policy };
	}
	if (obs.localChecks?.status === 'failed' && isCurrentLocalCheck(obs.localChecks, obs.headSha, binding)) {
		return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'local-checks-failed', head: obs.headSha };
	}
	// Only publication preparation consumes lead-confirmed sibling failures.
	// A byte comparison is not a new PASS and never runs or integrates code.
	if (!obs.pr || obs.pr.headSha !== obs.headSha) {
		const baselines = obs.knownBaselines ?? [];
		const uncertain = baselines.filter(record => record.head !== obs.headSha
			|| !['still-failing', 'fixed'].includes(record.status));
		if (uncertain.length) {
			return { action: 'blocked', reason: 'known-baseline-applicability-unresolved',
				head: obs.headSha, baselines: uncertain };
		}
		const failing = baselines.filter(record => record.status === 'still-failing');
		if (failing.length) {
			return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'known-baseline-still-failing',
				head: obs.headSha, baselines: failing };
		}
		if ((!obs.pr || obs.pr.state === 'OPEN') && obs.ciContractDrift?.head === obs.headSha &&
			/^[a-f0-9]{40}$/u.test(obs.ciContractDrift?.base ?? '')) {
			return { action: 'resolve-conflict', reason: 'ci-contract-drift', head: obs.headSha,
				base: obs.ciContractDrift.base, ...(obs.pr ? { pr: obs.pr.number } : {}) };
		}
	}
	// 7. Remote lifecycle. GitHub state is authoritative.
	if (!obs.pr) {
		return { action: 'create-pr', head: obs.headSha };
	}
	if (obs.pr.state === 'CLOSED') {
		return { action: 'blocked', reason: 'pr-closed-externally', pr: obs.pr.number };
	}
	if (obs.pr.headSha !== obs.headSha) {
		return { action: 'push', pr: obs.pr.number, head: obs.headSha };
	}
	if (obs.pr.mergeable === 'CONFLICTING') {
		return { action: 'resolve-conflict', pr: obs.pr.number };
	}
	if (obs.pr.ciStatus === 'failing') {
		if (obs.pr.mergeable === 'MERGEABLE' && /^[a-f0-9]{40}$/u.test(obs.pr.aggregateBase ?? '')) {
			return { action: 'resolve-conflict', pr: obs.pr.number, head: obs.headSha,
				base: obs.pr.aggregateBase, reason: 'ci-aggregate-base-integration' };
		}
		return { action: 'fix-back', dispatch: dispatchFor('fix-back'), reason: 'ci-failing', pr: obs.pr.number };
	}
	if (obs.pr.ciStatus !== 'passing') {
		return { action: 'wait-ci', pr: obs.pr.number };
	}
	if (obs.pr.mergeable !== 'MERGEABLE') {
		return { action: 'wait-mergeability', pr: obs.pr.number };
	}

	// 8. Merge gate: explicit approval is a hard contract (AGENTS.md).
	if (lane.approvals?.merge !== true) {
		return { action: 'request-merge-approval', pr: obs.pr.number };
	}
	return { action: 'merge', pr: obs.pr.number, head: obs.headSha };
};
