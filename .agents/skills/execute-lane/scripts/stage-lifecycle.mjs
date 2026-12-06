import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

const stageAgents = new Map([
	["preflight", "fluo-issue-preflight"],
	["implement", "fluo-issue-implementer"],
	["fix-back", "fluo-issue-implementer"],
	["review:contract", "fluo-contract-reviewer"],
	["review:code", "fluo-code-reviewer"],
	["review:verification", "fluo-verification-reviewer"],
]);
const text = (value) => typeof value === "string" && value.trim().length > 0;
const index = (value) => Number.isSafeInteger(value) && value >= 0;
const iso = (value) => typeof value === "string" &&
	/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) && Number.isFinite(Date.parse(value)) &&
	new Date(value).toISOString() === value;
const terminalStatuses = ["completed", "error", "interrupted", "cancelled"];
const endReasons = ["clean", "provider-error", "policy-rejection", "user-abort",
	"system-abort", "provider-abort", "unknown-abort"];
const finite = (value) => Number.isFinite(value) ? value : null;
const boolean = (value) => typeof value === "boolean" ? value : null;
const parseRecord = (bytes) => {
	const value = JSON.parse(bytes);
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new SyntaxError("Expected native record");
	}
	return value;
};

const readSource = (path, parse, unknowns) => {
	if (!text(path) || !isAbsolute(path)) {
		unknowns.push({ code: "source-unavailable", path: null });
		return null;
	}
	try {
		return parse(readFileSync(path, "utf8"));
	} catch (error) {
		if (!(error instanceof Error)) throw error;
		unknowns.push({ code: error instanceof SyntaxError ? "source-invalid" : "source-unreadable", path });
		return null;
	}
};

const outcomeFor = (record) => {
	if (record.lastTurnEnd?.deadlineStop === true) return "interrupted";
	switch (record.lastTurnEnd?.endedBy) {
		case "clean": return "completed";
		case "provider-error":
		case "policy-rejection": return "failed";
		case "user-abort":
		case "system-abort":
		case "provider-abort":
		case "unknown-abort": return "interrupted";
		default: return null;
	}
};

const attemptEpochGap = (task) => {
	if (task === null) return null;
	const { path, run_start_epoch: epoch, notification: { run_epoch: notificationEpoch } } = task;
	if (epoch === null) return { code: "attempt-epoch-missing", path };
	if (epoch === notificationEpoch) return null;
	return { code: notificationEpoch === null ? "attempt-notification-epoch-missing" : "attempt-notification-epoch-mismatch",
		epoch, notificationEpoch, path };
};

/** Parse native task custody and durable child lifecycle without copying conversation content. */
export const collectStageLifecycle = (input) => {
	const { stage, taskId, parentSessionId, taskFile, sessionFile } = input ?? {};
	if (
		!stageAgents.has(stage) || typeof taskId !== "string" ||
		!/^st_[a-f0-9]+$/u.test(taskId) || !text(parentSessionId)
	) {
		throw new TypeError("Stage lifecycle requires the lead's stage, native task ID and parent session ID");
	}
	const unknowns = [];
	const task = readSource(taskFile, parseRecord, unknowns);
	const taskMatches = task?.task_id === taskId && task.parent_session_id === parentSessionId &&
		task.agent_type === stageAgents.get(stage) && task.background_mode === "background";
	if (task !== null && !taskMatches) unknowns.push({ code: "task-identity-mismatch", path: taskFile });
	const nativeTask = taskMatches ? {
		path: taskFile, task_id: task.task_id, parent_session_id: task.parent_session_id,
		child_session_id: text(task.child_session_id) ? task.child_session_id : null,
		agent_type: task.agent_type, background_mode: task.background_mode,
		run_start_epoch: index(task.run_start_epoch) ? task.run_start_epoch : null,
		notification: { run_epoch: index(task.notification?.run_epoch) ? task.notification.run_epoch : null },
		status: terminalStatuses.includes(task.status) ? task.status : null,
		terminal_at: iso(task.terminal_at) ? task.terminal_at : null,
		run_stats: {
			duration_status: ["monotonic", "unavailable", "non-monotonic"].includes(task.run_stats?.duration_status)
				? task.run_stats.duration_status : null,
			runtime_ms: finite(task.run_stats?.runtime_ms),
		},
	} : null;

	const lines = readSource(sessionFile, (bytes) => bytes.trimEnd().split("\n"), unknowns);
	const checkpoints = [];
	let nativeSession = null;
	let childSessionId = taskMatches && text(task.child_session_id) ? task.child_session_id : null;
	if (lines !== null) {
		const parseLine = (line, offset) => {
			try {
				return parseRecord(line);
			} catch (error) {
				if (!(error instanceof SyntaxError)) throw error;
				unknowns.push({ code: "source-invalid", path: sessionFile, line: offset + 1 });
				return null;
			}
		};
		const header = parseLine(lines[0], 0);
		const linked = header?.type === "session" && text(header.id) &&
			header.spawnedBy?.taskId === taskId && header.spawnedBy.parentSessionId === parentSessionId &&
			(childSessionId === null || childSessionId === header.id) && (task === null || taskMatches);
		if (linked) {
			childSessionId = header.id;
			nativeSession = { path: sessionFile, type: header.type, id: header.id,
				spawnedBy: { taskId: header.spawnedBy.taskId, parentSessionId: header.spawnedBy.parentSessionId } };
			for (const [offset, line] of lines.entries()) {
				if (offset === 0) continue;
				const entry = parseLine(line, offset);
				if (entry?.type !== "custom" || entry.customType !== "session-lifecycle") continue;
				const record = entry.data;
				if (record?.taskId !== taskId || record.parentSessionId !== parentSessionId ||
					record.sessionId !== childSessionId || record.role !== "child" || !text(entry.id)) {
					unknowns.push({ code: "checkpoint-identity-mismatch", path: sessionFile, line: offset + 1 });
					continue;
				}
				if (!text(record.runId)) continue; // The host also checkpoints input admission before any run.
				if (!index(record.epoch) || !index(record.seq) || typeof record.runActive !== "boolean" ||
					record.persisted !== true || record.restoring !== false) {
					unknowns.push({ code: "checkpoint-incomplete", path: sessionFile, entryId: entry.id });
					continue;
				}
				checkpoints.push({
					runId: record.runId, epoch: record.epoch, seq: record.seq, active: record.runActive,
					outcome: record.runActive ? null : outcomeFor(record),
					entryId: entry.id, path: sessionFile, recordedAt: iso(entry.timestamp) ? entry.timestamp : null,
					taskId: record.taskId, parentSessionId: record.parentSessionId,
					sessionId: record.sessionId, role: record.role,
					persisted: record.persisted, restoring: record.restoring,
					lastTurnEnd: record.runActive || !record.lastTurnEnd ? null : {
						endedBy: endReasons.includes(record.lastTurnEnd.endedBy) ? record.lastTurnEnd.endedBy : null,
						deadlineStop: boolean(record.lastTurnEnd.deadlineStop),
					},
				});
			}
		} else {
			unknowns.push({ code: "session-identity-mismatch", path: sessionFile });
		}
	}

	// This clock belongs to the task runner, not to any one engine run in its session.
	let attempt = null;
	const epochGap = attemptEpochGap(nativeTask);
	if (epochGap !== null) {
		unknowns.push(epochGap);
	} else if (nativeTask !== null && childSessionId !== null) {
		const terminal = terminalStatuses.includes(task.status) &&
			iso(task.terminal_at) ? { status: task.status, terminalAt: task.terminal_at } : null;
		attempt = {
			epoch: nativeTask.run_start_epoch,
			path: taskFile,
			elapsedMs: terminal && task.run_stats?.duration_status === "monotonic" &&
				Number.isFinite(task.run_stats.runtime_ms) && task.run_stats.runtime_ms >= 0
				? task.run_stats.runtime_ms : null,
			...(terminal ? { terminal } : {}),
		};
	}
	return { stage, taskId, parentSessionId, childSessionId, checkpoints, attempt, unknowns, nativeTask, nativeSession };
};

// Validate stored lineage and boundary projections without reopening native sources.
// Legacy captures lack native fields and are only structurally verifiable.
const exactFields = (value, required, optional = []) =>
	value !== null && typeof value === "object" && !Array.isArray(value) &&
	required.every((key) => Object.hasOwn(value, key)) &&
	Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
const sourcePath = (value) => text(value) && isAbsolute(value);
const validGap = (gap) => {
	if (!gap || !text(gap.code)) return false;
	switch (gap.code) {
		case "source-unavailable":
			return exactFields(gap, ["code", "path"]) && gap.path === null;
		case "source-invalid":
			return exactFields(gap, ["code", "path"], ["line"]) && sourcePath(gap.path) &&
				(!Object.hasOwn(gap, "line") || (index(gap.line) && gap.line > 0));
		case "checkpoint-identity-mismatch":
			return exactFields(gap, ["code", "path", "line"]) && sourcePath(gap.path) &&
				index(gap.line) && gap.line > 0;
		case "source-unreadable":
		case "task-identity-mismatch":
		case "session-identity-mismatch":
		case "attempt-epoch-missing":
			return exactFields(gap, ["code", "path"]) && sourcePath(gap.path);
		case "checkpoint-incomplete":
			return exactFields(gap, ["code", "path", "entryId"]) && sourcePath(gap.path) && text(gap.entryId);
		case "attempt-notification-epoch-missing":
		case "attempt-notification-epoch-mismatch":
			return exactFields(gap, ["code", "path", "epoch", "notificationEpoch"]) &&
				sourcePath(gap.path) && index(gap.epoch) &&
				(gap.code === "attempt-notification-epoch-missing" ? gap.notificationEpoch === null
					: index(gap.notificationEpoch) && gap.notificationEpoch !== gap.epoch);
		default: return false;
	}
};

// The two reads are independent, even when their paths alias. An unlabelled
// read failure accounts for one missing source, not every read of that path.
const consistentSourceGaps = ({ nativeTask, nativeSession, unknowns }) => {
	let taskAccounted = nativeTask !== null;
	let sessionAccounted = nativeSession !== null;
	let rejectedSessionPath = null;
	let invalidHeaderPath = null;
	let readFailures = 0;
	const invalidLines = new Set();
	for (const { code, path, line } of unknowns) {
		if (code === "source-unavailable" || code === "source-unreadable") {
			readFailures++;
		} else if (code === "task-identity-mismatch" || (code === "source-invalid" && line === undefined)) {
			if (taskAccounted || (code === "task-identity-mismatch" && nativeSession !== null)) return false;
			taskAccounted = true;
		} else if (code === "session-identity-mismatch") {
			if (sessionAccounted) return false;
			sessionAccounted = true;
			rejectedSessionPath = path;
		} else if (code === "source-invalid" || code === "checkpoint-identity-mismatch" || code === "checkpoint-incomplete") {
			if (line !== undefined) {
				if (invalidLines.has(line)) return false;
				invalidLines.add(line);
			}
			if (line === 1 && code === "source-invalid") invalidHeaderPath = path;
			else if (line === 1 || nativeSession?.path !== path) return false;
		}
	}
	return (invalidHeaderPath === null || invalidHeaderPath === rejectedSessionPath) &&
		readFailures === Number(!taskAccounted) + Number(!sessionAccounted);
};

export const validStageLifecycleCapture = (data) => {
	const fields = ["stage", "taskId", "parentSessionId", "childSessionId", "checkpoints", "attempt", "unknowns"];
	const legacy = data && !Object.hasOwn(data, "nativeTask") && !Object.hasOwn(data, "nativeSession");
	if (!exactFields(data, legacy ? fields : [...fields, "nativeTask", "nativeSession"]) ||
		!stageAgents.has(data.stage) || typeof data.taskId !== "string" ||
		!/^st_[a-f0-9]+$/u.test(data.taskId) || !text(data.parentSessionId) ||
		(data.childSessionId !== null && !text(data.childSessionId)) ||
		!Array.isArray(data.checkpoints) || !Array.isArray(data.unknowns) ||
		!data.unknowns.every(validGap)) return false;
	const { taskId, parentSessionId, childSessionId, checkpoints, attempt, nativeTask, nativeSession } = data;
	const boundaryFields = ["runId", "epoch", "seq", "active", "outcome", "entryId", "path", "recordedAt"];
	if (!checkpoints.every((row) => exactFields(row, legacy ? boundaryFields :
		[...boundaryFields, "taskId", "parentSessionId", "sessionId", "role", "persisted", "restoring", "lastTurnEnd"]) &&
		text(row.runId) && index(row.epoch) && index(row.seq) &&
		typeof row.active === "boolean" && [null, "completed", "failed", "interrupted"].includes(row.outcome) &&
		text(row.entryId) && text(row.path) && isAbsolute(row.path) &&
		(row.recordedAt === null || (legacy ? text(row.recordedAt) : iso(row.recordedAt))))) return false;
	if (attempt !== null && (!exactFields(attempt, ["epoch", "path", "elapsedMs"], ["terminal"]) ||
		!index(attempt.epoch) || !text(attempt.path) ||
		!isAbsolute(attempt.path) || (attempt.elapsedMs !== null &&
			(!Number.isFinite(attempt.elapsedMs) || attempt.elapsedMs < 0)) ||
		(Object.hasOwn(attempt, "terminal") && (!exactFields(attempt.terminal, ["status", "terminalAt"]) ||
			!terminalStatuses.includes(attempt.terminal.status) || !text(attempt.terminal.terminalAt))))) return false;
	if (legacy) return true;
	if (!consistentSourceGaps(data)) return false;
	if (childSessionId !== null && nativeSession === null && nativeTask?.child_session_id !== childSessionId) return false;
	if (nativeSession !== null && (!exactFields(nativeSession, ["path", "type", "id", "spawnedBy"]) ||
		!sourcePath(nativeSession.path) || !text(nativeSession.id) ||
		!exactFields(nativeSession.spawnedBy, ["taskId", "parentSessionId"]) ||
		nativeSession.type !== "session" ||
		nativeSession.id !== childSessionId || nativeSession.spawnedBy?.taskId !== taskId ||
		nativeSession.spawnedBy?.parentSessionId !== parentSessionId)) return false;
	if (!checkpoints.every((row) => nativeSession && row.path === nativeSession.path &&
		row.taskId === taskId && row.parentSessionId === parentSessionId && row.sessionId === childSessionId &&
		row.role === "child" && row.persisted === true && row.restoring === false &&
		(row.lastTurnEnd === null || (!row.active && exactFields(row.lastTurnEnd, ["endedBy", "deadlineStop"]) &&
			[null, ...endReasons].includes(row.lastTurnEnd.endedBy) &&
			[null, true, false].includes(row.lastTurnEnd.deadlineStop))) &&
		row.outcome === (row.active ? null : outcomeFor(row)))) return false;
	const storedEpochGaps = data.unknowns.filter(({ code }) => code.startsWith("attempt-"));
	if (nativeTask === null) return attempt === null && storedEpochGaps.length === 0;
	if (!exactFields(nativeTask, ["path", "task_id", "parent_session_id", "child_session_id", "agent_type",
		"background_mode", "run_start_epoch", "notification", "status", "terminal_at", "run_stats"]) ||
		!sourcePath(nativeTask.path) ||
		nativeTask.task_id !== taskId || nativeTask.parent_session_id !== parentSessionId ||
		nativeTask.agent_type !== stageAgents.get(data.stage) || nativeTask.background_mode !== "background" ||
		(nativeTask.run_start_epoch !== null && !index(nativeTask.run_start_epoch)) ||
		!exactFields(nativeTask.notification, ["run_epoch"]) ||
		(nativeTask.notification.run_epoch !== null && !index(nativeTask.notification.run_epoch)) ||
		![null, ...terminalStatuses].includes(nativeTask.status) ||
		(nativeTask.terminal_at !== null && !iso(nativeTask.terminal_at)) ||
		!exactFields(nativeTask.run_stats, ["duration_status", "runtime_ms"]) ||
		![null, "monotonic", "unavailable", "non-monotonic"].includes(nativeTask.run_stats.duration_status) ||
		(nativeTask.run_stats.runtime_ms !== null && !Number.isFinite(nativeTask.run_stats.runtime_ms)) ||
		(nativeTask.child_session_id !== null && nativeTask.child_session_id !== childSessionId)) return false;
	const epoch = nativeTask.run_start_epoch;
	const epochGap = attemptEpochGap(nativeTask);
	if (!isDeepStrictEqual(storedEpochGaps, epochGap === null ? [] : [epochGap])) return false;
	if (childSessionId === null || epochGap !== null) return attempt === null;
	const terminal = terminalStatuses.includes(nativeTask.status) && iso(nativeTask.terminal_at);
	const elapsedMs = terminal && nativeTask.run_stats?.duration_status === "monotonic" &&
		Number.isFinite(nativeTask.run_stats.runtime_ms) && nativeTask.run_stats.runtime_ms >= 0
		? nativeTask.run_stats.runtime_ms : null;
	return attempt !== null && attempt.epoch === epoch && attempt.path === nativeTask.path &&
		attempt.elapsedMs === elapsedMs && (terminal
			? attempt.terminal?.status === nativeTask.status && attempt.terminal?.terminalAt === nativeTask.terminal_at
			: attempt.terminal === undefined);
};

const sameBoundary = (a, b) => a.active === b.active && a.outcome === b.outcome &&
	a.epoch === b.epoch && a.entryId === b.entryId && a.recordedAt === b.recordedAt &&
	(!Object.hasOwn(a, "lastTurnEnd") || !Object.hasOwn(b, "lastTurnEnd") ||
		(a.lastTurnEnd?.endedBy === b.lastTurnEnd?.endedBy && a.lastTurnEnd?.deadlineStop === b.lastTurnEnd?.deadlineStop));
const sortedIds = (ids) => [...new Set(ids)].sort();

const summarizeRun = (checkpoints) => {
	const ordered = [...checkpoints].sort((a, b) => a.seq - b.seq || a.eventId.localeCompare(b.eventId));
	const eventIds = sortedIds(ordered.map(({ eventId }) => eventId));
	const conflict = ordered.some((checkpoint) => checkpoint.epoch !== ordered[0].epoch) ||
		[...Map.groupBy(ordered, ({ seq }) => seq).values()].some((group) => {
			// Compare all native reasons against a native representative, even
			// when legacy projections sort between them.
			const native = group.find((row) => Object.hasOwn(row, "lastTurnEnd"));
			return group.some((row) => !sameBoundary(row, native ?? group[0]));
		});
	const first = ordered.find(({ active }) => active);
	const last = ordered.find(({ outcome }) => outcome !== null);
	const inconsistent = conflict || (last !== undefined && ordered.some(({ seq, active, outcome }) =>
		(active && seq >= last.seq) || (outcome !== null && outcome !== last.outcome)));
	const ref = ({ path, entryId, recordedAt, eventId }) => ({ path, entryId, recordedAt, eventId });
	return {
		runId: ordered[0].runId, childSessionId: ordered[0].childSessionId,
		epoch: inconsistent ? null : ordered[0].epoch,
		head: null, clock: null, elapsedMs: null, eventIds,
		start: !inconsistent && first ? ref(first) : null,
		end: !inconsistent && last ? ref(last) : null,
		outcome: !inconsistent && first && last ? last.outcome : null,
		unknowns: inconsistent ? ["conflicting-checkpoints"] : [
			...(first ? [] : ["start-unobserved"]), ...(last ? [] : ["end-unobserved"]),
			"execution-head-unobserved", "run-clock-unavailable",
		],
	};
};

const summarizeAttempts = (observations) => {
	const attempts = Map.groupBy(observations.filter(({ data }) => data.attempt !== null), ({ data }) => data.attempt.epoch);
	return [...attempts].sort(([a], [b]) => a - b).map(([epoch, events]) => {
		const measured = events.filter(({ data }) => data.attempt.elapsedMs !== null);
		const values = new Set(measured.map(({ data }) => data.attempt.elapsedMs));
		const conflicting = values.size > 1 || (values.size === 1 && events.some(({ data }) =>
			data.attempt.terminal && data.attempt.elapsedMs === null));
		const terminalObservations = events.flatMap(({ eventId, data: { attempt } }) =>
			attempt.terminal ? [{ ...attempt.terminal, path: attempt.path, eventId }] : [])
			.sort((a, b) => a.eventId.localeCompare(b.eventId));
		return {
			epoch, childSessionId: events[0].data.childSessionId,
			elapsedMs: !conflicting && values.size === 1 ? [...values][0] : null,
			clock: !conflicting && values.size === 1 ? "native-task-monotonic" : null,
			eventIds: sortedIds(events.map(({ eventId }) => eventId)),
			sources: sortedIds(events.map(({ data }) => data.attempt.path)),
			unknown: conflicting ? "conflicting-attempt-clock" : values.size === 1 ? null : "attempt-clock-unavailable",
			...(terminalObservations.length ? { terminalObservations } : {}),
		};
	});
};

export const summarizeStageLifecycle = (events) => {
	const nativeEvents = events.filter(({ kind }) => kind === "stage-lifecycle");
	const tasks = Map.groupBy(nativeEvents, ({ data }) => data.taskId);
	const dispatches = [...tasks].sort(([a], [b]) => a.localeCompare(b)).map(([taskId, observations]) => {
		const bindings = new Set(observations.map(({ issue, data }) => JSON.stringify([issue, data.stage, data.parentSessionId])));
		const children = Map.groupBy(observations.filter(({ data }) => data.childSessionId !== null),
			({ data }) => data.childSessionId);
		const consistent = bindings.size === 1;
		const { issue, data } = observations[0];
		const runs = [];
		const attempts = [];
		if (consistent) {
			for (const [childSessionId, captures] of [...children].sort(([a], [b]) => a.localeCompare(b))) {
				const checkpoints = captures.flatMap(({ eventId, data }) =>
					data.checkpoints.map((checkpoint) => ({ ...checkpoint, eventId, childSessionId })));
				const byRun = Map.groupBy(checkpoints, ({ runId }) => runId);
				const childRuns = [...byRun].sort(([a], [b]) => a.localeCompare(b)).map(([, records]) => summarizeRun(records));
				runs.push(...childRuns);
				attempts.push(...summarizeAttempts(captures));
			}
		}
		return {
			taskId, issue: consistent ? issue : null, stage: consistent ? data.stage : null,
			parentSessionId: consistent ? data.parentSessionId : null,
			childSessionIds: consistent ? [...children.keys()].sort() : [],
			eventIds: sortedIds(observations.map(({ eventId }) => eventId)),
			runs, attempts,
			unknowns: consistent ? [
				...observations.flatMap(({ eventId, data }) => data.unknowns.map((gap) => ({ ...gap, eventId }))),
				...observations.filter(({ data }) => !Object.hasOwn(data, "nativeTask"))
					.map(({ eventId }) => ({ code: "legacy-native-fields-unrecorded", eventId })),
				...(runs.some(({ start }) => start !== null) ? [] : [{ code: "start-unobserved" }]),
			] : [{ code: "conflicting-dispatch-binding" }],
		};
	});
	const observedStarts = dispatches.reduce((count, { runs }) => count + runs.filter(({ start }) => start !== null).length, 0);
	return {
		coverage: "partial", observedStarts: observedStarts || null, dispatches,
		unknowns: [nativeEvents.length ? "lifecycle-history-incomplete" : "native-lifecycle-uncollected"],
	};
};
