import { createHash } from 'node:crypto';

export const RETRY_BUDGET_VERSION = 1;
export const RECOVERY_BUDGET_MS = 20 * 60_000;
const MAX_SAME_FAILURES = 3;
const MAX_PHASE_FAILURES = 5;
const BACKOFF_MS = {
	transient: [5_000, 10_000, 20_000, 40_000],
	'stage-failure': [15_000, 30_000, 60_000, 120_000],
};
const TRANSIENT_CODES = new Set([
	'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT',
	'http-429', 'http-502', 'http-503', 'http-504', 'rate-limited', 'temporary-unavailable',
]);
const OPERATOR_CODES = new Set([
	'EACCES', 'EPERM', 'authentication-required', 'authorization-required', 'http-401', 'http-403',
	'incomplete-run', 'needs-human-check', 'operator-required', 'permission-denied',
]);
const VOLATILE_KEYS = new Set([
	'accepted_at', 'at', 'base_sha', 'duration_ms', 'elapsed_ms', 'finished_at', 'head', 'head_sha',
	'measurements', 'observed_at', 'operation_id', 'pid', 'run_id', 'sequence', 'session', 'session_id',
	'stack', 'started_at', 'task_id', 'timestamp', 'worktree',
]);

export const validateRetryBudgetMarker = (marker) => {
	if (marker !== undefined && marker !== RETRY_BUDGET_VERSION) {
		throw new TypeError('retry_budget must be 1 or absent');
	}
};

export const classifyRetryFailure = (phase, result) => {
	const { error } = result ?? {};
	if (Array.isArray(result) || typeof result?.ok !== 'boolean' || error?.type === 'child-contract-error') {
		return 'child-contract-error';
	}
	if (result.ok === true) return null;
	const tags = [error?.kind, error?.type, error?.code, result.kind, result.code];
	if (tags.some((tag) => tag === 'input-preparation' || tag === 'dispatch-target-unavailable')) {
		return 'input-preparation';
	}
	if (error?.retryable === false || tags.some((tag) => OPERATOR_CODES.has(tag))) return 'operator-required';
	// Applicable local verification failures feed the existing fix-back gate.
	if (phase === 'verify-local') return 'local-remediation';
	if (tags.some((tag) => TRANSIENT_CODES.has(tag))) return 'transient';
	return 'stage-failure';
};

const normalizeFailure = (value) => {
	if (typeof value === 'string') {
		return value
			.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/gu, '<time>')
			.replace(/\b(?:[a-f0-9]{40}|[a-f0-9]{64})\b/giu, '<digest>')
			.replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/giu, '<id>')
			.replace(/\s+/gu, ' ').trim();
	}
	if (Array.isArray(value)) return value.map(normalizeFailure);
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.keys(value).sort().filter(key => !VOLATILE_KEYS.has(key))
			.map(key => [key, normalizeFailure(value[key])]));
	}
	return value;
};

export const retryFailureFingerprint = (phase, result) => {
	const { error, failed_command, kind, code, reason, signature } = result ?? {};
	return createHash('sha256').update(JSON.stringify(normalizeFailure({
		phase, error, failed_command, kind, code, reason, signature,
	}))).digest('hex');
};

const requireTime = (now) => {
	if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - RECOVERY_BUDGET_MS) {
		throw new TypeError('retry budget requires a nonnegative observation timestamp in milliseconds');
	}
};

const phaseRecovery = (state, phase) =>
	state?.pending && Object.hasOwn(state.pending, phase) ? state.pending[phase] : undefined;

export const beginRetryRecovery = (entry, phase, { now, operationId } = {}) => {
	requireTime(now);
	if (typeof operationId !== 'string' || !operationId.trim()) {
		throw new TypeError('retry recovery requires an operation ID');
	}
	const state = entry.retry_recovery;
	if (state?.active) throw new TypeError('retry recovery already active');
	if (entry.blocker) throw new TypeError('retry recovery cannot begin while the issue is blocked');
	const pending = phaseRecovery(state, phase);
	if (!pending) throw new TypeError('retry recovery requires a scheduled phase');
	if (now < pending.retry_at) throw new TypeError('retry recovery is still in backoff');
	const remaining = RECOVERY_BUDGET_MS - state.used_ms;
	if (remaining <= 0) throw new TypeError('retry recovery budget is exhausted');

	return {
		...entry,
		retry_recovery: {
			...state,
			active: { phase, operation_id: operationId, started_at: now, deadline_at: now + remaining },
		},
	};
};

const closeRecovery = (state, phase, now, operationId) => {
	const { active, ...closed } = state ?? {};
	if (!active && operationId === undefined) return state;
	if (!active || active.phase !== phase || active.operation_id !== operationId) {
		throw new TypeError('retry recovery requires the matching active phase and operation ID');
	}
	if (now < active.started_at) throw new TypeError('retry recovery cannot finish before it began');
	return { ...closed, used_ms: closed.used_ms + (now - active.started_at) };
};

export const finishInterruptedRecovery = (entry, phase, { now, operationId } = {}) => {
	requireTime(now);
	if (operationId === undefined) throw new TypeError('retry recovery requires the matching active operation ID');
	const state = closeRecovery(entry.retry_recovery, phase, now, operationId);
	return {
		...entry,
		retry_recovery: state,
		blocker: entry.blocker ?? {
			type: state.used_ms >= RECOVERY_BUDGET_MS ? 'retry-time-exhausted' : 'retry-interrupted', phase,
		},
	};
};

// The caller owns the cloned issue entry; normal phase result admission remains
// outside this reducer. Starting and observing a retry grant no workflow authority.
export const recordRetryOutcome = (next, phase, result, { now, operationId }) => {
	requireTime(now);
	const previous = next.retry_recovery;
	const pending = phaseRecovery(previous, phase);
	if (!previous?.active && pending && !next.blocker && operationId === undefined) {
		throw new TypeError('begin the scheduled retry before recording its outcome');
	}
	let state = closeRecovery(previous, phase, now, operationId);
	const failureClass = classifyRetryFailure(phase, result);
	if (failureClass === null) {
		next.attempts[phase] = 0;
		if (state) delete state.pending[phase];
	} else {
		next.attempts[phase] = (next.attempts[phase] ?? 0) + 1;
	}
	if (state) next.retry_recovery = state;
	if (next.blocker) return next;

	if (['child-contract-error', 'input-preparation', 'operator-required'].includes(failureClass)) {
		next.blocker = failureClass === 'input-preparation'
			? { ...result.error, type: failureClass, phase, fix_back_eligible: false }
			: { type: failureClass, phase };
		return next;
	}
	if (state?.used_ms >= RECOVERY_BUDGET_MS) {
		next.blocker = { type: 'retry-time-exhausted', phase };
		return next;
	}
	if (!Object.hasOwn(BACKOFF_MS, failureClass)) return next;

	const fingerprint = retryFailureFingerprint(phase, result);
	const same = pending?.fingerprint === fingerprint ? pending.same_failure_repeats + 1 : 1;
	const failures = (pending?.failures ?? 0) + 1;
	if (same >= MAX_SAME_FAILURES || failures >= MAX_PHASE_FAILURES) {
		next.blocker = { type: 'attempts-exhausted', phase };
	}
	state ??= { used_ms: 0, pending: {} };
	state.pending[phase] = {
		failure_class: failureClass, fingerprint, failures, same_failure_repeats: same,
		retry_at: next.blocker ? null : now + BACKOFF_MS[failureClass][failures - 1],
	};
	next.retry_recovery = state;
	return next;
};

export const clearRetryBudget = (entry, phase, blocker) => {
	const state = entry.retry_recovery;
	if (!state || blocker?.phase !== phase
		|| !['attempts-exhausted', 'retry-time-exhausted', 'retry-interrupted', 'child-contract-error',
			'input-preparation', 'operator-required'].includes(blocker.type)) return entry;
	if (state.active) throw new TypeError('settle active retry recovery before clearing its blocker');
	const pending = { ...state.pending };
	delete pending[phase];
	const exhausted = state.used_ms >= RECOVERY_BUDGET_MS;
	const reset = blocker.type === 'retry-time-exhausted';
	return {
		...entry,
		// Contract/input errors take priority at admission, but clearing them
		// must not leave an exhausted budget with no resumable blocker.
		blocker: entry.blocker ?? (exhausted && !reset ? { type: 'retry-time-exhausted', phase } : null),
		retry_recovery: { ...state, pending, used_ms: reset ? 0 : state.used_ms },
	};
};

export const withRetryDecision = (entry, decision, now) => {
	if (['blocked', 'observation-failed'].includes(decision.action)) return decision;
	const active = entry.retry_recovery?.active;
	if (active) {
		return { action: 'wait-recovery', phase: active.phase, operation_id: active.operation_id, deadline_at: active.deadline_at };
	}
	const pending = phaseRecovery(entry.retry_recovery, decision.action);
	if (!pending) return decision;
	requireTime(now);
	if (pending.retry_at === null) throw new TypeError('exhausted retry phase requires a blocker');
	const details = { phase: decision.action, failure_class: pending.failure_class, retry_at: pending.retry_at };
	return now < pending.retry_at
		? { action: 'wait-retry', ...details }
		: { ...decision, retry: details };
};
