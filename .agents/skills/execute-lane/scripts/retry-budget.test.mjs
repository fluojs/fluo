import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
	beginRetryRecovery,
	classifyRetryFailure,
	clearRetryBudget,
	finishInterruptedRecovery,
	retryFailureFingerprint,
} from './retry-budget.mjs';
import { applyChildResult } from './lane-v4.mjs';

const makeEntry = () => ({ issue: 42, blocker: null, attempts: {}, facts: {} });
const failure = { ok: false, error: { code: 'ETIMEDOUT' } };
const record = (entry, phase, result, now, operationId) =>
	applyChildResult(entry, phase, result, { retryBudget: 1, now, operationId });
const phaseState = (entry, phase) => entry.retry_recovery.pending[phase];

test('classifyRetryFailure: distinct failure classes -> only eligible outcomes can schedule recovery', () => {
	assert.equal(classifyRetryFailure('review', null), 'child-contract-error');
	assert.equal(classifyRetryFailure('implement', { ok: true, error: { type: 'child-contract-error' } }), 'child-contract-error');
	assert.equal(classifyRetryFailure('implement', { ok: false, error: { kind: 'input-preparation' } }), 'input-preparation');
	assert.equal(classifyRetryFailure('push', { ok: false, error: { code: 'EACCES' } }), 'operator-required');
	assert.equal(classifyRetryFailure('push', { ok: false, error: { code: 'ETIMEDOUT', retryable: false } }), 'operator-required');
	assert.equal(classifyRetryFailure('push', failure), 'transient');
	assert.equal(classifyRetryFailure('fix-back', { ok: false, failed_command: 'pnpm test:node' }), 'stage-failure');
	assert.equal(classifyRetryFailure('verify-local', { ok: false }), 'local-remediation');
	assert.equal(classifyRetryFailure('review', { ok: true }), null);
});

test('retryFailureFingerprint: changed head, timestamp, key order and session -> same normalized failure, but changed assertion differs', () => {
	const first = { ok: false, error: { code: 'command-failed', diagnostic: 'expected routes to match',
		head_sha: 'a'.repeat(40), context: { timestamp: '2026-12-12T00:00:00Z', run_id: 'run-1', command: 'pnpm test:node' } } };
	const second = { ok: false, error: { context: { command: 'pnpm test:node', run_id: 'run-2',
		timestamp: '2026-12-12T01:00:00Z' }, diagnostic: 'expected routes to match', code: 'command-failed', head_sha: 'b'.repeat(40) } };

	const fingerprint = retryFailureFingerprint('implement', first);

	assert.equal(fingerprint, retryFailureFingerprint('implement', second));
	assert.notEqual(fingerprint, retryFailureFingerprint('review', second));
	assert.notEqual(fingerprint, retryFailureFingerprint('implement',
		{ ...second, error: { ...second.error, diagnostic: 'expected server to exit' } }));
});

test('retry recovery: two explicitly timed phases -> cumulative active time excludes initial coding, backoff and idle', () => {
	let entry = record(makeEntry(), 'implement', failure, 60 * 60_000);
	let now = phaseState(entry, 'implement').retry_at + 60 * 60_000;
	entry = beginRetryRecovery(entry, 'implement', { now, operationId: 'retry-1' });
	entry = record(entry, 'implement', { ok: true }, now + 11 * 60_000, 'retry-1');
	now += 24 * 60 * 60_000;
	entry = record(entry, 'fix-back', failure, now);
	now = phaseState(entry, 'fix-back').retry_at;
	entry = beginRetryRecovery(entry, 'fix-back', { now, operationId: 'retry-2' });

	const exhausted = record(entry, 'fix-back', failure, now + 9 * 60_000, 'retry-2');

	assert.equal(exhausted.retry_recovery.used_ms, 20 * 60_000);
	assert.equal(exhausted.retry_recovery.active, undefined);
	assert.deepEqual(exhausted.blocker, { type: 'retry-time-exhausted', phase: 'fix-back' });
});

test('retry recovery: interruption of reloaded active operation -> parks and refuses stale or duplicate completion', () => {
	let entry = record(makeEntry(), 'implement', failure, 0);
	const now = phaseState(entry, 'implement').retry_at;
	assert.throws(() => beginRetryRecovery(entry, 'implement', { now: now - 1, operationId: 'retry-1' }), /backoff/);
	assert.throws(() => record(entry, 'implement', failure, now), /begin/);
	entry = JSON.parse(JSON.stringify(beginRetryRecovery(entry, 'implement', { now, operationId: 'retry-1' })));

	assert.throws(() => beginRetryRecovery(entry, 'implement', { now, operationId: 'retry-2' }), /active/);
	assert.throws(() => finishInterruptedRecovery(entry, 'implement', { now, operationId: 'retry-2' }), /matching/);
	const parked = finishInterruptedRecovery(entry, 'implement', { now: now + 1_234, operationId: 'retry-1' });

	assert.deepEqual(parked.blocker, { type: 'retry-interrupted', phase: 'implement' });
	assert.equal(parked.retry_recovery.used_ms, 1_234);
	assert.equal(parked.retry_recovery.active, undefined);
	assert.throws(() => record(parked, 'implement', { ok: true }, now + 1_235, 'retry-1'), /matching/);
});

test('retry recovery: alternating fingerprints -> overall per-phase failure bound', () => {
	let entry = record(makeEntry(), 'implement', failure, 0);
	const backoffs = [5_000, 10_000, 20_000, 40_000];
	let now = 0;
	for (const [index, backoff] of backoffs.entries()) {
		assert.equal(phaseState(entry, 'implement').retry_at - now, backoff);
		now += backoff;
		const operationId = `retry-${index}`;
		entry = beginRetryRecovery(entry, 'implement', { now, operationId });
		entry = record(entry, 'implement', { ok: false, error: { code: 'ETIMEDOUT', signature: `failure-${index}` } },
			now, operationId);
	}

	assert.deepEqual(entry.blocker, { type: 'attempts-exhausted', phase: 'implement' });
	assert.equal(entry.retry_recovery.used_ms, 0);
});

test('retry recovery: malformed return after deadline -> clearing contract error still requires an explicit budget reset', () => {
	const failed = record(makeEntry(), 'implement', failure, 0);
	const now = phaseState(failed, 'implement').retry_at;
	const active = beginRetryRecovery(failed, 'implement', { now, operationId: 'retry-1' });
	const parked = record(active, 'implement', null, now + 20 * 60_000, 'retry-1');

	const cleared = clearRetryBudget({ ...parked, blocker: null }, 'implement', parked.blocker);

	assert.equal(parked.blocker.type, 'child-contract-error');
	assert.equal(cleared.blocker.type, 'retry-time-exhausted');
	assert.equal(cleared.retry_recovery.used_ms, 20 * 60_000);
});
