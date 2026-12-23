import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseRegistration } from "./dispatch-targets.mjs";
import { captureRetroCi } from "./lane-v4-cli.mjs";
import { decideNext } from "./lane-v4.mjs";
import { summarizeStageLifecycle, validStageLifecycleCapture } from "./stage-lifecycle.mjs";
import {
	captureInventory,
	readRetroEvents,
	recordCiSnapshot,
	recordRetroEvent,
	recordRetrospective,
	retrospectiveEvidence,
	retrospectiveRequest,
} from "../../retrospective-lane/scripts/retro.mjs";

const head = "a".repeat(40);

test('external overlap evidence: polling and repeated conflict heads -> event counts and observed successes stay distinct', (t) => {
	const root = fixture(t);
	const overlaps = { version: 1, status: "complete", laneMatches: [{ lane_id: "other", issue: 99, files: ["src/a.ts"] }],
		prMatches: [], unknowns: [] };
	const first = recordRetroEvent(root, laneId, 1, "observation", { observationId: "first", externalOverlaps: overlaps });
	const second = recordRetroEvent(root, laneId, 1, "observation", { observationId: "second",
		externalOverlaps: { ...overlaps, status: "unobservable", unknowns: [{ source: "pr", subject: "OPEN", code: "command-failed" }] } });
	const old = recordRetroEvent(root, laneId, 1, "observation", { action: "resolve-conflict" });
	const successful = recordRetroEvent(root, laneId, 1, "stage", {
		phase: "resolve-conflict", head: head, result: { ok: true, head_sha: "c".repeat(40) } });
	const repeated = recordRetroEvent(root, laneId, 1, "stage", {
		phase: "resolve-conflict", head: "d".repeat(40), result: { ok: true, head_sha: "c".repeat(40) } });
	recordRetroEvent(root, laneId, 1, "stage", {
		phase: "resolve-conflict", head, result: { ok: false, head_sha: "e".repeat(40) } });

	const evidence = retrospectiveEvidence(root, laneId, snapshots);

	assert.deepEqual(evidence.externalOverlapObservations.map(item => item.eventId).sort(), [first.eventId, second.eventId].sort());
	assert.ok(evidence.externalOverlapObservations.every(item => item.issue === 1 && item.laneMatches === 1 && item.prMatches === 0));
	assert.equal(evidence.externalOverlapObservations.find(item => item.eventId === second.eventId).status, "unobservable");
	assert.deepEqual(evidence.conflictResolutions, [{ issue: 1, observedConflictResolutions: 1,
		heads: [{ head: "c".repeat(40), eventIds: [successful.eventId, repeated.eventId].sort() }],
		eventIds: [successful.eventId, repeated.eventId].sort(), history: "unknown" }]);
	assert.ok(evidence.externalOverlapUnknowns.some(item => item.eventId === old.eventId));
	assert.equal(evidence.totalElapsedMs, null);
});
const mergeCommit = "b".repeat(40);
const laneId = "retro-test";
const fixture = (t, completeCi = false) => {
	const directory = process.env.FLUO_PRODUCT_TEST_EVIDENCE ?? tmpdir();
	mkdirSync(directory, { recursive: true });
	const root = mkdtempSync(resolve(directory, "retrospective-lane-"));
	if (!process.env.FLUO_PRODUCT_TEST_EVIDENCE) t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(resolve(root, ".omo"));
	writeFileSync(resolve(root, ".omo/omo.jsonc"),
		readFileSync(new URL("../../../../.omo/omo.jsonc", import.meta.url)));
	if (completeCi) recordCiSnapshot(root, laneId, 1, ciRun(), [ciJob()]);
	return root;
};
const snapshots = [{
	issue: 1,
	decision: { action: "done" },
	obs: {
		pr: { number: 10, headSha: head, mergeCommit, ciRuns: [{
			id: 20, attempt: 1, head, workflow: ".github/workflows/ci.yml",
			status: "completed", conclusion: "failure",
		}] },
		facts: {},
		attempts: {},
	},
}];

test('#4130 fix-back retrospective: engine-rejected conflict outcomes -> only genuine success contributes its head', (t) => {
	const root = fixture(t);
	const rejected = [
		{ result: { ok: true, head_sha: head, error: { type: "child-contract-error" } } },
		{ result: { ok: true, head_sha: "d".repeat(40) }, attempts: { "resolve-conflict": 1 } },
		{ result: { ok: false, head_sha: "e".repeat(40) } },
		{ result: { ok: "true", head_sha: "f".repeat(40) } },
		{ result: null },
	];
	for (const outcome of rejected) {
		recordRetroEvent(root, laneId, 1, "stage", { phase: "resolve-conflict", head, ...outcome });
	}
	const success = recordRetroEvent(root, laneId, 1, "stage", {
		phase: "resolve-conflict", head, attempts: { "resolve-conflict": 0 },
		result: { ok: true, head_sha: "c".repeat(40) },
	});

	const evidence = retrospectiveEvidence(root, laneId, snapshots);

	assert.deepEqual(evidence.conflictResolutions, [{ issue: 1, observedConflictResolutions: 1,
		heads: [{ head: "c".repeat(40), eventIds: [success.eventId] }],
		eventIds: [success.eventId], history: "unknown" }]);
});

const report = (request, eventId) => ({
	version: 1,
	scope: "lane",
	laneId,
	subjectKey: request.subjectKey,
	coverage: "complete",
	totalElapsedMs: null,
	summary: "Measured observations",
	bottlenecks: [{
		finding: "Recorded blocker",
		confidence: "confirmed",
		eventIds: [eventId],
	}],
	startEarlier: [],
	improvements: [],
	unknowns: [],
});
const ciRun = (attempt = 1) => ({
	id: 20,
	run_attempt: attempt,
	head_sha: head,
	path: ".github/workflows/ci.yml",
	html_url: "https://github.com/fluojs/fluo/actions/runs/20",
	status: "completed",
	conclusion: "failure",
	created_at: "2026-10-08T01:00:00Z",
});
const ciJob = (attempt = 1, conclusion = "failure") => ({
	id: 30 + attempt,
	run_id: 20,
	run_attempt: attempt,
	name: "tooling-1",
	status: "completed",
	conclusion,
	started_at: "2026-10-08T01:01:00Z",
	completed_at: "2026-10-08T01:03:00Z",
	html_url: "https://github.com/fluojs/fluo/actions/runs/20/job/31",
	steps: [{ number: 1, name: "Execute task", conclusion }],
});

test("final CI preparation: missing final run collection -> no retrospective dispatch", (t) => {
	const root = fixture(t);

	const request = retrospectiveRequest(root, laneId, snapshots);

	assert.equal(request.action, "collect-ci");
	assert.deepEqual(request.issues, [1]);
});

test('#4091 retrospective: complete CI -> analyst dispatch; unfinished lane -> no dispatch', (t) => {
	const root = fixture(t, true);

	const request = retrospectiveRequest(root, laneId, snapshots);

	assert.equal(request.action, 'retro');
	assert.deepEqual(request.dispatch, { subagent_type: 'fluo-retrospective' });
	const waiting = retrospectiveRequest(root, laneId, [{ issue: 1, decision: { action: 'review' } }]);
	assert.deepEqual(waiting, { action: 'wait-lane', remaining: [1] });
});

test('#4091 retrospective: missing analyst registration -> typed input preparation', (t) => {
	const root = fixture(t, true);
	writeFileSync(resolve(root, '.omo/omo.jsonc'), '{"agents":{}}');

	assert.throws(() => retrospectiveRequest(root, laneId, snapshots),
		(error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
			&& error.code === 'dispatch-target-unavailable' && error.subagent_type === 'fluo-retrospective');
});

test('#4091 registration JSONC: comments and trailing commas -> retrospective analyst dispatch', (t) => {
	const root = fixture(t, true);
	const path = resolve(root, '.omo/omo.jsonc');
	const { agents } = parseRegistration(readFileSync(path, 'utf8'));
	writeFileSync(path, `// registered stage agents
{ /* operator note */
  "routes": ["https://example.test//model/*prompt*/",],
  "agents": ${JSON.stringify(agents)},
}`);

	const request = retrospectiveRequest(root, laneId, snapshots);

	assert.equal(request.action, 'retro');
	assert.equal(request.dispatch.subagent_type, 'fluo-retrospective');
});

for (const defect of ['missing', 'broken']) {
	test(`#4091 registration unreadable: ${defect} config -> typed retrospective block`, (t) => {
		const root = fixture(t, true);
		const path = resolve(root, '.omo/omo.jsonc');
		if (defect === 'missing') rmSync(path);
		else writeFileSync(path, '{"agents":');

		assert.throws(() => retrospectiveRequest(root, laneId, snapshots),
			(error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
				&& error.code === 'dispatch-registration-unreadable');
	});
}

for (const defect of ["missing-observation", "old-head", "old-attempt", "incomplete-jobs", "tampered-event"]) {
	test(`final CI preparation: ${defect} -> collection required or integrity rejection`, (t) => {
		const root = fixture(t);
		const observed = structuredClone(snapshots);
		let run = ciRun();
		let job = ciJob();
		if (defect === "missing-observation") delete observed[0].obs.pr.ciRuns;
		if (defect === "old-head") run = { ...run, head_sha: "c".repeat(40) };
		if (defect === "old-attempt") observed[0].obs.pr.ciRuns[0].attempt = 2;
		if (defect === "incomplete-jobs") job = { ...job, status: "in_progress", conclusion: null };
		const stored = recordCiSnapshot(root, laneId, 1, run, [job]);
		if (defect === "tampered-event") {
			const path = stored.at(-1).path;
			const event = JSON.parse(readFileSync(path));
			event.data.complete = true;
			event.data.run.attempt = 2;
			writeFileSync(path, JSON.stringify(event));
		}

		if (defect === "tampered-event") assert.throws(() => retrospectiveRequest(root, laneId, observed), /Invalid retrospective/u);
		else assert.equal(retrospectiveRequest(root, laneId, observed).action, "collect-ci");
	});
}

test("final CI preparation: recollected final attempt -> unblocks without losing failures or inventing duration", (t) => {
	const root = fixture(t, true);
	const observed = structuredClone(snapshots);
	observed[0].obs.pr.ciRuns[0] = { ...observed[0].obs.pr.ciRuns[0], attempt: 2, conclusion: "success" };
	assert.equal(retrospectiveRequest(root, laneId, observed).action, "collect-ci");
	const run = { ...ciRun(2), conclusion: "success", run_started_at: "2026-10-08T01:01:00Z" };
	const stored = recordCiSnapshot(root, laneId, 1, run, [ciJob(2, "success")]);
	const bytes = readFileSync(stored.at(-1).path);

	const request = retrospectiveRequest(root, laneId, observed);

	assert.equal(request.action, "retro");
	recordCiSnapshot(root, laneId, 1, run, [ciJob(2, "success")]);
	assert.deepEqual(readFileSync(stored.at(-1).path), bytes);
	const events = readRetroEvents(root, laneId);
	assert.equal(events.filter((event) => event.data.conclusion === "success").length, 1);
	assert.equal(events.find((event) => event.data.conclusion === "success").data.elapsedMs, 120000);
	assert.ok(events.some((event) => event.data.job?.conclusion === "failure"));
	assert.equal(retrospectiveEvidence(root, laneId, observed).ciFailurePatterns[0].failures, 1);
});

test("raw reviewer blockers remain immutable after PASS and deduplicate replayed input", (t) => {
	const root = fixture(t);
	const blocked = {
		reviewer: "code",
		reviewed_head_sha: head,
		verdict_signal: "BLOCK",
		blockers: [{ signature: "runtime:ownership", fix_back_eligible: true }],
	};
	const first = recordRetroEvent(root, laneId, 1, "review", blocked);
	const bytes = readFileSync(first.path);
	const replay = recordRetroEvent(root, laneId, 1, "review", {
		blockers: blocked.blockers,
		verdict_signal: "BLOCK",
		reviewed_head_sha: head,
		reviewer: "code",
	});
	assert.equal(replay.eventId, first.eventId);
	assert.deepEqual(readFileSync(first.path), bytes);
	recordRetroEvent(root, laneId, 1, "review", {
		...blocked,
		verdict_signal: "PASS",
		blockers: [],
	});
	assert.equal(readRetroEvents(root, laneId).length, 2);
	assert.deepEqual(
		readRetroEvents(root, laneId).find((event) =>
			event.eventId === first.eventId
		).data,
		blocked,
	);
	recordRetroEvent(root, laneId, 1, "review", { reviews: [blocked] });
	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	assert.equal(evidence.reviewBlockers.length, 1);
	assert.equal(evidence.reviewBlockers[0].disposition, "reported-claim");
	assert.equal(evidence.reviewBlockers[0].eventIds.length, 2);
});

const historicalReview = {
	reviewer: "code",
	reviewed_head_sha: head,
	preflight_sha256: "c".repeat(64),
	verdict_signal: "BLOCK",
	blockers: [{
		reviewer: "code",
		signature: "runtime:ownership",
		evidence: "src/runtime.ts:1",
		fix_back_eligible: true,
		status: "unresolved",
	}],
};

test("#4233 retrospectiveEvidence: six historical wrapper PASS events -> structured reviews and immutable evidence", (t) => {
	const root = fixture(t);
	const observed = structuredClone(snapshots);
	const before = structuredClone(observed);
	const ledger = resolve(root, ".omo/lanes-v4/lane.json");
	mkdirSync(resolve(root, ".omo/lanes-v4"), { recursive: true });
	const ledgerBytes = JSON.stringify({
		version: 4,
		lane_id: laneId,
		issues: {
			1: {
				facts: { review: { verdict: "pass" } },
				approvals: { merge: false },
				attempts: { implement: 2 },
			},
		},
	});
	writeFileSync(ledger, ledgerBytes);
	const recorded = ["contract", "code", "verification"].flatMap((reviewer) =>
		[head, "d".repeat(40)].map((reviewed_head_sha) =>
			recordRetroEvent(root, laneId, 1, "review", {
				source: "reviewer-task",
				envelope: {
					...historicalReview,
					reviewer,
					reviewed_head_sha,
					verdict_signal: "PASS",
					blockers: [],
				},
			})
		)
	);
	const bytes = recorded.map(({ path }) => readFileSync(path));

	const evidence = retrospectiveEvidence(root, laneId, observed);

	assert.deepEqual(evidence.unstructuredReviewEventIds, []);
	assert.deepEqual(evidence.reviewBlockers, []);
	assert.deepEqual(
		evidence.events.map(({ eventId }) => eventId).sort(),
		recorded.map(({ eventId }) => eventId).sort(),
	);
	assert.deepEqual(
		evidence.events.map(({ data }) => data).sort((a, b) =>
			JSON.stringify(a).localeCompare(JSON.stringify(b))
		),
		recorded.map(({ path }) => JSON.parse(readFileSync(path)).data).sort((
			a,
			b,
		) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
	);
	assert.deepEqual(recorded.map(({ path }) => readFileSync(path)), bytes);
	assert.equal(readFileSync(ledger, "utf8"), ledgerBytes);
	assert.deepEqual(observed, before);
});

test("#4233 retrospectiveEvidence: direct batch and wrapper BLOCK -> deduplicated claims retain distinct identities and event IDs after PASS", (t) => {
	const root = fixture(t);
	const variants = [
		historicalReview,
		{
			...historicalReview,
			reviewer: "contract",
			blockers: [{
				...historicalReview.blockers[0],
				reviewer: "contract",
			}],
		},
		{ ...historicalReview, reviewed_head_sha: "d".repeat(40) },
		{ ...historicalReview, preflight_sha256: "e".repeat(64) },
		{
			...historicalReview,
			blockers: [{
				...historicalReview.blockers[0],
				signature: "runtime:shutdown",
			}],
		},
	];
	const records = variants.map((envelope) => [
		recordRetroEvent(root, laneId, 1, "review", envelope),
		recordRetroEvent(root, laneId, 1, "review", {
			reviews: [envelope, envelope],
		}),
		recordRetroEvent(root, laneId, 1, "review", { envelope }),
	]);
	recordRetroEvent(root, laneId, 1, "review", {
		envelope: { ...historicalReview, verdict_signal: "PASS", blockers: [] },
	});

	const evidence = retrospectiveEvidence(root, laneId, snapshots);

	assert.deepEqual(evidence.unstructuredReviewEventIds, []);
	assert.deepEqual(
		evidence.reviewBlockers.map((claim) => ({
			...claim,
			eventIds: [...claim.eventIds].sort(),
		})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
		variants.map((envelope, index) => ({
			reviewer: envelope.reviewer,
			head: envelope.reviewed_head_sha,
			policy: envelope.preflight_sha256,
			signature: envelope.blockers[0].signature,
			disposition: "reported-claim",
			blocker: envelope.blockers[0],
			eventIds: records[index].map(({ eventId }) => eventId).sort(),
		})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
	);
});

test("#4233 retrospectiveEvidence: malformed wrappers and batches -> raw events and valid sibling blockers survive", (t) => {
	const root = fixture(t);
	const malformed = [
		{ envelope: null },
		{ envelope: "unparsed review" },
		{ envelope: { ...historicalReview, blockers: null } },
		{
			envelope: {
				...historicalReview,
				blockers: [
					null,
					{ signature: " " },
					...historicalReview.blockers,
				],
			},
		},
		{ reviews: null },
		{ reviews: [null, { blockers: "invalid" }, historicalReview] },
	];
	const records = malformed.map((data) =>
		recordRetroEvent(root, laneId, 1, "review", data)
	);
	const bytes = records.map(({ path }) => readFileSync(path));

	const evidence = retrospectiveEvidence(root, laneId, snapshots);

	assert.deepEqual(
		[...evidence.unstructuredReviewEventIds].sort(),
		records.map(({ eventId }) => eventId).sort(),
	);
	assert.deepEqual(evidence.reviewBlockers, [{
		reviewer: historicalReview.reviewer,
		head,
		policy: historicalReview.preflight_sha256,
		signature: historicalReview.blockers[0].signature,
		disposition: "reported-claim",
		blocker: historicalReview.blockers[0],
		eventIds: evidence.events.filter(({ eventId }) =>
			[records[3].eventId, records[5].eventId].includes(eventId)
		).map(({ eventId }) => eventId),
	}]);
	assert.deepEqual(
		evidence.events.map(({ eventId }) => eventId).sort(),
		records.map(({ eventId }) => eventId).sort(),
	);
	assert.deepEqual(records.map(({ path }) => readFileSync(path)), bytes);
});

test("malformed and failed implementer outcomes preserve their original shape", (t) => {
	const root = fixture(t);
	recordRetroEvent(root, laneId, 1, "implementer", null);
	recordRetroEvent(root, laneId, 1, "implementer", {
		ok: false,
		head_sha: head,
		errors: ["TS2304"],
	});
	const events = readRetroEvents(root, laneId);
	assert.equal(events.length, 2);
	assert.ok(events.some((event) => event.data === null));
	assert.ok(events.some((event) => event.data?.errors?.[0] === "TS2304"));
});

test("malformed raw reviewer returns remain visible without breaking aggregate evidence", (t) => {
	const root = fixture(t);
	const event = recordRetroEvent(root, laneId, 1, "review", {
		reviews: [{
			reviewer: "code",
			blockers: [null, { evidence: "missing identity" }],
		}, null],
	});
	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(evidence.unstructuredReviewEventIds, [event.eventId]);
	assert.equal(evidence.reviewBlockers.length, 0);
	assert.equal(evidence.events.length, 1);
});

test("CI failure patterns distinguish attempts, replay, cancellation and measured run duration", (t) => {
	const root = fixture(t);
	recordCiSnapshot(root, laneId, 1, ciRun(), [ciJob()]);
	recordCiSnapshot(root, laneId, 1, ciRun(), [ciJob()]);
	recordCiSnapshot(root, laneId, 1, ciRun(2), [ciJob(2)]);
	recordCiSnapshot(
		root,
		laneId,
		1,
		{ ...ciRun(3), conclusion: "cancelled" },
		[ciJob(3, "cancelled")],
	);
	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	assert.equal(evidence.ciFailurePatterns[0].failures, 2);
	assert.equal(evidence.ciFailurePatterns[0].cancellations, 1);
	assert.equal(evidence.totalElapsedMs, null);
	assert.equal(
		evidence.events.filter((event) =>
			Object.hasOwn(event.data, "elapsedMs")
		).length,
		3,
	);
	assert.equal(
		evidence.events.find((event) =>
			event.data.run.attempt === 1 &&
			Object.hasOwn(event.data, "elapsedMs")
		).data.elapsedMs,
		180000,
	);
	assert.equal(
		evidence.events.find((event) =>
			event.data.run.attempt === 2 &&
			Object.hasOwn(event.data, "elapsedMs")
		).data.elapsedMs,
		null,
	);
});

test("CI failures can be retained before the whole run settles without fabricating a run duration", (t) => {
	const root = fixture(t);
	const knownStep = {
		number: 1, name: "Restore verification image", conclusion: "success", status: "completed",
		started_at: "2026-10-08T01:01:10Z", completed_at: "2026-10-08T01:01:20Z",
	};
	recordCiSnapshot(root, laneId, 1, {
		...ciRun(),
		status: "in_progress",
		conclusion: null,
	}, [ciJob(), { ...ciJob(1, "success"), id: 32, name: "Verify task (tooling-1) / tooling-1", steps: [knownStep] }]);
	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(evidence.events.filter(({ data }) => data.job).map(({ data }) => data.job.id), [31]);
	assert.equal(evidence.events.some(({ data }) => Object.hasOwn(data, "elapsedMs")), false);
	assert.equal(evidence.request.action, "collect-ci");
	assert.equal(evidence.ciTimings[0].elapsedMs, null);
	assert.equal(evidence.ciTimings[0].jobs.find(({ id }) => id === 32).steps[0].timing.elapsedMs, 10000);
	assert.throws(
		() =>
			recordCiSnapshot(root, laneId, 1, ciRun(), [{
				...ciJob(),
				run_id: 21,
			}]),
		TypeError,
	);
	assert.throws(
		() => recordCiSnapshot(root, laneId, 1, ciRun(2), [ciJob()]),
		TypeError,
	);
});

test("lane retrospective waits for all original execution decisions and deduplicates a completed merge set", (t) => {
	const root = fixture(t, true);
	const pendingObs = { pr: { state: "MERGED", number: 11 }, branch: "issue-2", worktree: ".worktrees/issue-2" };
	const pending = [...snapshots, {
		issue: 2,
		decision: decideNext({ blocker: null }, pendingObs),
		obs: pendingObs,
	}];
	const pendingEvidence = retrospectiveEvidence(root, laneId, pending);
	assert.equal(pendingEvidence.workUnits[1].remoteMerged, true);
	assert.equal(pendingEvidence.workUnits[1].engineDone, false);
	assert.equal(pendingEvidence.workUnits[1].engineDecision, "cleanup");
	assert.equal(
		retrospectiveRequest(root, laneId, pending).action,
		"wait-lane",
	);
	assert.equal(
		decideNext({ blocker: null }, {
			pr: { state: "MERGED", number: 10 },
			branch: null,
			worktree: null,
		}).action,
		"done",
	);
	const event = recordRetroEvent(root, laneId, 1, "incident", {
		confirmed: true,
		head,
	});
	const request = retrospectiveRequest(root, laneId, snapshots);
	const saved = recordRetrospective(
		root,
		request,
		report(request, event.eventId),
	);
	assert.ok(existsSync(saved.report));
	assert.ok(existsSync(saved.markdown));
	assert.equal(retrospectiveRequest(root, laneId, snapshots).action, "done");
	assert.equal(
		retrospectiveRequest(root, laneId, [{
			...snapshots[0],
			obs: {
				pr: { ...snapshots[0].obs.pr, mergeCommit: "c".repeat(40) },
			},
		}]).action,
		"retro",
	);
});

test("reports reject stale subjects, invented references and invented total elapsed time", (t) => {
	const root = fixture(t, true);
	const event = recordRetroEvent(root, laneId, 1, "incident", {
		command: "node --test",
		exitCode: 1,
	});
	const request = retrospectiveRequest(root, laneId, snapshots);
	assert.throws(
		() =>
			recordRetrospective(root, request, {
				...report(request, event.eventId),
				subjectKey: "d".repeat(64),
			}),
		TypeError,
	);
	assert.throws(
		() =>
			recordRetrospective(root, request, report(request, "e".repeat(64))),
		TypeError,
	);
	assert.throws(
		() =>
			recordRetrospective(root, request, {
				...report(request, event.eventId),
				totalElapsedMs: 10,
			}),
		TypeError,
	);
	assert.equal(existsSync(request.report), false);
});

test("a Markdown write failure does not publish a completed report marker", (t) => {
	const root = fixture(t, true);
	const event = recordRetroEvent(root, laneId, 1, "incident", {
		exitCode: 1,
	});
	const request = retrospectiveRequest(root, laneId, snapshots);
	const markdown = request.report.replace(/\.json$/u, ".md");
	mkdirSync(markdown, { recursive: true });
	assert.throws(() =>
		recordRetrospective(root, request, report(request, event.eventId))
	);
	assert.equal(existsSync(request.report), false);
	assert.equal(retrospectiveRequest(root, laneId, snapshots).action, "retro");
	rmSync(markdown, { recursive: true });
	recordRetrospective(root, request, report(request, event.eventId));
	assert.equal(retrospectiveRequest(root, laneId, snapshots).action, "done");
});

test("improvement recommendations are retained without editing the target workflow", (t) => {
	const root = fixture(t, true);
	const target = resolve(root, "workflow.json");
	writeFileSync(target, JSON.stringify({ enabled: true }));
	const before = readFileSync(target);
	const event = recordRetroEvent(root, laneId, 1, "incident", {
		source: target,
		exitCode: 1,
	});
	const request = retrospectiveRequest(root, laneId, snapshots);
	recordRetrospective(root, request, {
		...report(request, event.eventId),
		improvements: [{
			finding: "Change the recorded workflow boundary",
			confidence: "hypothesis",
			eventIds: [event.eventId],
			target,
			existingProtection: "Existing check",
			verification: "Scoped regression",
			expectedCost: "Unmeasured",
		}],
	});
	assert.deepEqual(readFileSync(target), before);
	assert.equal(
		JSON.parse(readFileSync(request.report)).improvements.length,
		1,
	);
});

test("missing history and API collection gaps require explicitly partial analysis", (t) => {
	const root = fixture(t);
	let request = retrospectiveRequest(root, laneId, snapshots);
	assert.equal(request.action, "collect-ci");
	assert.throws(
		() =>
			recordRetrospective(root, request, {
				...report(request, "f".repeat(64)),
				bottlenecks: [],
			}),
		TypeError,
	);
	recordCiSnapshot(root, laneId, 1, ciRun(), [ciJob()]);
	request = retrospectiveRequest(root, laneId, snapshots);
	const gap = recordRetroEvent(root, laneId, 1, "gap", {
		code: "ci-unavailable",
	});
	assert.throws(
		() => recordRetrospective(root, request, report(request, gap.eventId)),
		TypeError,
	);
	recordRetrospective(root, request, {
		...report(request, gap.eventId),
		coverage: "partial",
		bottlenecks: [],
		unknowns: ["CI access unavailable"],
	});
	assert.equal(retrospectiveRequest(root, laneId, snapshots).action, "done");
});

test("tampered observations fail validation instead of becoming retrospective evidence", (t) => {
	const root = fixture(t);
	const event = recordRetroEvent(root, laneId, 1, "review", {
		verdict_signal: "BLOCK",
	});
	const stored = JSON.parse(readFileSync(event.path));
	writeFileSync(
		event.path,
		JSON.stringify({ ...stored, data: { verdict_signal: "PASS" } }),
	);
	assert.throws(() => readRetroEvents(root, laneId), TypeError);
	assert.throws(
		() =>
			recordRetroEvent(root, laneId, 1, "review", {
				verdict_signal: "BLOCK",
			}),
		TypeError,
	);
});

test("recording and report analysis leave the execution ledger unchanged", (t) => {
	const root = fixture(t, true);
	const directory = resolve(root, ".omo/lanes-v4");
	mkdirSync(directory, { recursive: true });
	const lane = {
		version: 4,
		lane_id: laneId,
		base_branch: "main",
		issues: {
			1: {
				issue: 1,
				branch: "issue-1",
				facts: {},
				attempts: {},
				blocker: null,
			},
		},
	};
	const path = resolve(directory, "lane.json");
	writeFileSync(path, JSON.stringify(lane));
	const before = readFileSync(path);
	const cli = fileURLToPath(new URL("./lane-v4-cli.mjs", import.meta.url));
	execFileSync(process.execPath, [
		cli,
		"retro-record",
		"--root",
		root,
		"--lane",
		path,
		"--issue",
		"1",
		"--kind",
		"review",
		"--value",
		JSON.stringify({ verdict_signal: "BLOCK" }),
	]);
	assert.deepEqual(readFileSync(path), before);
	const event = readRetroEvents(root, laneId).find((entry) => entry.kind === "review");
	const request = retrospectiveRequest(root, laneId, snapshots);
	recordRetrospective(root, request, report(request, event.eventId));
	assert.deepEqual(readFileSync(path), before);
});

test("actual lane-end CLI generates one report and preserves the execution file", (t) => {
	const root = fixture(t);
	const at = (time) => `2026-10-08T01:${time}Z`;
	const step = (number, name, start, end, conclusion = "success") => ({
		number, name, status: "completed", conclusion, started_at: start, completed_at: end,
	});
	const run = { ...ciRun(), run_started_at: at("00:20") };
	const retry = { ...ciRun(2), run_started_at: at("04:00"), conclusion: "success" };
	const jobs = [
		{ ...ciJob(), id: 41, name: "Verify task (tooling-1) / tooling-1", conclusion: "success",
			head_sha: head, queued_at: at("00:50"), steps: [
				step(1, "Restore verification image", at("01:02"), at("01:12")),
				step(2, "Execute the shared Linux task", at("01:12"), at("02:35")),
				step(3, "Load verification image", null, null, "skipped"),
			] },
		{ ...ciJob(), id: 42, name: "Verify", conclusion: "success", completed_at: at("02:50"),
			created_at: at("00:30"),
			steps: [step(1, "Require every planned capability and job result", at("02:30"), at("02:45"))] },
		{ ...ciJob(), name: "Resolve verification plan", conclusion: "cancelled", steps: [
			step(1, "Restore immutable verification image", at("01:01"), at("01:05")),
			step(2, "Load cached image", at("02:00"), at("02:30"), "cancelled"),
			step(3, "Verify the host runner against real Docker fixtures", at("02:20"), at("02:10")),
			step(4, "Prepare and archive verified image", at("01:08"), "not-a-timestamp"),
		] },
		{ ...ciJob(), id: 43, name: "Verify", conclusion: "success", head_sha: "c".repeat(40),
			steps: [step(1, "Require every planned capability and job result", at("01:30"), at("01:45"))] },
	];
	const retryJob = { ...ciJob(2, "success"), started_at: at("04:05"), completed_at: at("04:30"), steps: [] };
	const path = resolve(root, "lane.json");
	writeFileSync(
		path,
		JSON.stringify({
			version: 4,
			lane_id: laneId,
			base_branch: "main",
			issues: {
				1: {
					issue: 1,
					branch: "issue-1",
					depends_on: [],
					attempts: {},
					facts: {},
					blocker: null,
				},
			},
		}),
	);
	const original = readFileSync(path);
	const bin = resolve(root, "bin");
	mkdirSync(bin);
	const gh = resolve(bin, "gh");
	writeFileSync(
		gh,
		`#!${process.execPath}
const args=process.argv.slice(2);
const pr={number:10,state:'MERGED',headRefOid:'${head}',mergeCommit:{oid:'${mergeCommit}'},mergedAt:'2026-10-08T02:00:00Z',mergeable:'MERGEABLE',statusCheckRollup:[]};
const path=args.at(-1);
const jobs = path.includes('/attempts/1/jobs') ? ${JSON.stringify(jobs)} : [${JSON.stringify(retryJob)}];
const api = path.includes('/jobs?') ? [{total_count:jobs.length,jobs}]
  : path.endsWith('/attempts/1') ? ${JSON.stringify(run)}
  : [{total_count:1,workflow_runs:[${JSON.stringify(retry)}]}];
console.log(JSON.stringify(args[0]==='api'?api:args[0]==='pr'?pr:{state:'CLOSED',title:'fixture',body:''}));
`,
		{ mode: 0o755 },
	);
	const cli = fileURLToPath(new URL("./lane-v4-cli.mjs", import.meta.url));
	const execute = (command, extra = []) =>
		execFileSync(process.execPath, [
			cli,
			command,
			"--root",
			root,
			"--lane",
			path,
			...extra,
		], {
			encoding: "utf8",
			env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
		});
	const invoke = (command, extra = []) => JSON.parse(execute(command, extra));
	const envelope = resolve(root, "review.json");
	writeFileSync(
		envelope,
		JSON.stringify({
			verdict_signal: "BLOCK",
			reviewer: "code",
			detail: "couldn't read dependency",
		}),
	);
	const event = invoke("retro-record", [
		"--issue",
		"1",
		"--kind",
		"review",
		"--value-file",
		envelope,
	]);
	invoke("retro-ci", ["--issue", "1"]);
	const request = invoke("retro-plan");
	assert.equal(request.action, "retro");
	assert.ok(Array.isArray(invoke("plan-all")));
	const pendingHandoff = invoke("plan-all", ["--with-retro"]);
	assert.equal(pendingHandoff.issues[0].decision.action, "done");
	assert.equal(pendingHandoff.retrospective.action, "retro");
	assert.equal(pendingHandoff.settled, false);
	const watchLines = execute("watch", ["--once"]).split("\n");
	assert.ok(watchLines.some((line) => line.startsWith("RETRO-READY ")));
	assert.deepEqual(JSON.parse(watchLines.find((line) => line.startsWith("RETRO-READY ")).slice("RETRO-READY ".length)), request);
	assert.deepEqual(JSON.parse(watchLines.find((line) => line.startsWith("LANE-SETTLED ")).slice("LANE-SETTLED ".length)),
		[{ issue: 1, action: "done" }]);
	const legacy = invoke("retro-evidence");
	assert.equal(legacy.events.length, 4);
	assert.ok(legacy.events.every(({ kind }) => kind !== "stage-lifecycle"));
	assert.equal(legacy.stageLifecycle?.coverage, "partial");
	assert.equal(legacy.stageLifecycle.observedStarts, null);
	const native = (suffix, stage, checkpoints, { task = {}, reverse = false } = {}) => {
		const taskId = `st_${suffix}`;
		const parentSessionId = "lead-session";
		const childSessionId = `child-${suffix}`;
		const taskFile = resolve(root, `${suffix}.json`);
		const sessionFile = resolve(root, `${suffix}.jsonl`);
		const agentType = {
			"review:code": "fluo-code-reviewer", "review:contract": "fluo-contract-reviewer",
			"fix-back": "fluo-issue-implementer", implement: "fluo-issue-implementer", preflight: "fluo-issue-preflight",
		}[stage];
		writeFileSync(taskFile, JSON.stringify({
			task_id: taskId, child_session_id: childSessionId, parent_session_id: parentSessionId,
			agent_type: agentType, background_mode: "background", prompt: "secret-task-prompt", ...task,
		}));
		const entries = checkpoints.map(([seq, runId, runActive, endedBy, epoch = 1, deadlineStop = false]) => ({
			type: "custom", customType: "session-lifecycle", id: `${runId}-${seq}`,
			timestamp: `2026-10-08T01:00:0${seq}.000Z`,
			data: { taskId, parentSessionId, sessionId: childSessionId, role: "child",
				epoch, seq, runId, runActive, persisted: true, restoring: false,
				...(endedBy ? { lastTurnEnd: { endedBy, deadlineStop, message: "secret-child-output" } } : {}) },
		}));
		if (checkpoints.length > 0) writeFileSync(sessionFile, [
			{ type: "session", id: childSessionId, spawnedBy: { taskId, parentSessionId } },
			...(reverse ? entries.reverse() : entries),
		].map((entry) => JSON.stringify(entry)).join("\n"));
		return invoke("retro-record", ["--issue", "1", "--kind", "stage-lifecycle", "--value", JSON.stringify({
			stage, taskId, parentSessionId, taskFile, sessionFile,
		})]);
	};
	const endOnly = native("a", "review:code", [[2, "first", false, "provider-error"]]);
	const code = native("a", "review:code", [
		[1, "first", true], [2, "first", false, "provider-error"],
		[3, "retry", true], [4, "retry", false, "system-abort"],
		[5, "resumed", true], [6, "resumed", false, "clean"],
	], { reverse: true });
	assert.equal(native("a", "review:code", [
		[1, "first", true], [2, "first", false, "provider-error"],
		[3, "retry", true], [4, "retry", false, "system-abort"],
		[5, "resumed", true], [6, "resumed", false, "clean"],
	], { reverse: true }).eventId, code.eventId);
	const contract = native("b", "review:contract", [[1, "parallel", true], [2, "parallel", false, "clean"]], {
		task: { run_start_epoch: 0, notification: { run_epoch: 0 }, status: "completed",
			terminal_at: "2026-10-08T01:00:05.000Z", run_stats: { duration_status: "monotonic", runtime_ms: 137 } },
	});
	const missing = native("c", "preflight", [], { task: { status: "completed" } });
	native("d", "implement", [[1, "active", true]]);
	native("e", "fix-back", [[1, "end-only", false, "provider-error"]]);
	native("f", "fix-back", [[1, "conflict", true], [2, "conflict", false, "clean", 2]]);
	const cancelledCapture = native("ab", "implement", [[1, "deadline", true], [2, "deadline", false, "clean", 1, true]], {
		task: { run_start_epoch: 1, notification: { run_epoch: 1, message: "secret-notification" },
			status: "cancelled", terminal_at: "2026-10-08T01:00:05.000Z",
			run_stats: { duration_status: "monotonic", runtime_ms: 42 } },
	});
	const damagedId = "0".repeat(64);
	const damaged = resolve(root, ".omo", "retros", laneId, "issue-1", "events", `lifecycle-${damagedId}.json`);
	writeFileSync(damaged, "{");

	const observed = invoke("retro-evidence");
	assert.doesNotMatch(JSON.stringify(observed), /secret-task-prompt|secret-child-output|secret-notification/u);
	assert.equal(observed.workUnits[0].remoteMerged, true);
	assert.equal(observed.workUnits[0].engineDone, true);
	const savedCode = observed.events.find(({ eventId }) => eventId === code.eventId);
	assert.equal(savedCode.data.checkpoints.find(({ entryId }) => entryId === "first-2").lastTurnEnd.endedBy, "provider-error");
	const savedContract = observed.events.find(({ eventId }) => eventId === contract.eventId);
	assert.equal(savedContract.data.nativeTask.notification.run_epoch, 0);
	assert.equal(savedContract.data.nativeTask.run_stats.duration_status, "monotonic");
	const savedCancelled = observed.events.find(({ eventId }) => eventId === cancelledCapture.eventId);
	assert.equal(savedCancelled.data.checkpoints[1].lastTurnEnd.deadlineStop, true);
	assert.equal(savedCancelled.data.nativeTask.status, "cancelled");
	for (const suffix of ["a", "ab", "b", "c", "d", "e", "f"]) {
		rmSync(resolve(root, `${suffix}.json`), { force: true });
		rmSync(resolve(root, `${suffix}.jsonl`), { force: true });
	}
	assert.deepEqual(invoke("retro-evidence").stageLifecycle, observed.stageLifecycle);
	invoke("retro-record", ["--issue", "1", "--kind", "stage-lifecycle", "--value", JSON.stringify({
		stage: "review:code", taskId: "st_a", parentSessionId: "lead-session",
		taskFile: resolve(root, "a.json"), sessionFile: resolve(root, "a.jsonl"),
	})]);
	const afterCleanup = invoke("retro-evidence");
	assert.equal(afterCleanup.stageLifecycle.observedStarts, observed.stageLifecycle.observedStarts);
	assert.deepEqual(afterCleanup.stageLifecycle.dispatches[0].runs, observed.stageLifecycle.dispatches[0].runs);
	assert.deepEqual(afterCleanup.events.find(({ eventId }) => eventId === code.eventId), savedCode);
	const [reviewCode, deadline, reviewContract, preflight, implement, fixBack, conflict] = observed.stageLifecycle.dispatches;
	assert.equal(deadline.runs[0].outcome, "interrupted");
	assert.equal(deadline.attempts[0].terminalObservations[0].status, "cancelled");
	assert.equal(observed.stageLifecycle.observedStarts, 6);
	assert.equal(observed.stageLifecycle.coverage, "partial");
	assert.equal(observed.totalElapsedMs, null);
	assert.deepEqual(reviewCode.runs.map(({ runId, outcome, elapsedMs, head }) =>
		[runId, outcome, elapsedMs, head]), [
		["first", "failed", null, null], ["resumed", "completed", null, null],
		["retry", "interrupted", null, null],
	]);
	assert.deepEqual(reviewCode.runs[0].eventIds, [code.eventId, endOnly.eventId].sort());
	assert.equal(reviewCode.runs[0].start.entryId, "first-1");
	assert.equal(reviewCode.runs[0].end.entryId, "first-2");
	assert.equal(reviewContract.stage, "review:contract");
	assert.deepEqual(reviewContract.attempts.map(({ elapsedMs, clock, eventIds }) =>
		[elapsedMs, clock, eventIds]), [[137, "native-task-monotonic", [contract.eventId]]]);
	assert.deepEqual(preflight.runs, []);
	assert.equal(preflight.unknowns.find(({ code }) => code === "source-unreadable").eventId, missing.eventId);
	assert.equal(implement.runs[0].end, null);
	assert.equal(implement.runs[0].outcome, null);
	assert.equal(fixBack.runs[0].start, null);
	assert.equal(fixBack.runs[0].outcome, null);
	assert.deepEqual(conflict.runs[0].unknowns, ["conflicting-checkpoints"]);
	assert.deepEqual(observed.stageLifecycle.storageGaps.map(({ code, eventId }) =>
		[code, eventId]), [["capture-unreadable", damagedId]]);
	assert.deepEqual(readFileSync(path), original);
	invoke("retro-ci", ["--issue", "1"]);
	const evidence = invoke("retro-evidence");
	assert.deepEqual(evidence.events.filter(({ kind }) => kind !== "stage-lifecycle"), legacy.events);
	assert.equal(evidence.totalElapsedMs, null);
	assert.deepEqual(evidence.ciFailurePatterns.map(({ failures, cancellations }) => [failures, cancellations]), [[0, 1]]);
	const timing = evidence.ciTimings ?? [];
	assert.deepEqual(timing.map(({ run, elapsedMs, elapsedScope }) =>
		[run.id, run.attempt, run.head, run.workflow, elapsedMs, elapsedScope]), [
		[20, 1, head, ".github/workflows/ci.yml", 180000, "initial-run-including-queue"],
		[20, 2, head, ".github/workflows/ci.yml", 30000, "retry-attempt-excluding-queue"],
	]);
	const [first, second] = timing;
	assert.deepEqual(timing.map(({ elapsedStartedAt, elapsedCompletedAt }) => [elapsedStartedAt, elapsedCompletedAt]),
		[[at("00:00"), "2026-10-08T01:03:00.000Z"], [at("04:00"), "2026-10-08T01:04:30.000Z"]]);
	assert.deepEqual(first.runQueue, {
		scope: "run-queue", source: "github-run.created_at/run_started_at",
		startedAt: at("00:00"), completedAt: at("00:20"), elapsedMs: 20000, reason: null,
	});
	assert.equal(second.runQueue.elapsedMs, null);
	assert.equal(second.runQueue.startedAt, null);
	assert.equal(second.runQueue.reason, "retry-queue-unobserved");
	const jobById = new Map(first.jobs.map((job) => [job.id, job]));
	const task = jobById.get(41);
	const aggregate = jobById.get(42);
	const cancelled = jobById.get(31);
	const wrongHead = jobById.get(43);
	assert.deepEqual(first.jobs.map(({ id, status, conclusion }) => [id, status, conclusion]), [
		[31, "completed", "cancelled"], [41, "completed", "success"],
		[42, "completed", "success"], [43, "completed", "success"],
	]);
	assert.equal(task.execution.elapsedMs, 120000);
	assert.equal(aggregate.execution.elapsedMs, 110000);
	assert.equal(task.queue.elapsedMs, 10000);
	assert.equal(aggregate.queue.reason, "missing-boundary");
	assert.equal(task.runnerSetup.reason, "runner-setup-unobserved");
	const intervals = (job) => job.steps.map(({ timing: interval }) =>
		[interval.scope, interval.elapsedMs, interval.reason]);
	assert.deepEqual(intervals(task), [
		["environment-preparation-step", 10000, null],
		["verification-execution-step", null, "mixed-task-scope"],
		["environment-preparation-step", null, "step-skipped"],
	]);
	assert.deepEqual(intervals(aggregate), [["verification-aggregate-step", 15000, null]]);
	assert.equal(cancelled.execution.reason, "job-cancelled");
	assert.deepEqual(intervals(cancelled), [
		["environment-preparation-step", 4000, null],
		["environment-preparation-step", null, "step-cancelled"],
		["verification-host-checks-step", null, "reversed-boundaries"],
		["environment-preparation-step", null, "invalid-timestamp"],
	]);
	assert.deepEqual(intervals(wrongHead), [["verification-aggregate-step", null, "job-identity-mismatch"]]);
	const analysis = resolve(root, "analysis.json");
	writeFileSync(analysis, JSON.stringify(report(request, event.eventId)));
	const saved = invoke("retro-report", ["--value-file", analysis]);
	const markdown = readFileSync(saved.markdown, "utf8");
	const reportBytes = readFileSync(saved.report);
	assert.deepEqual(JSON.parse(reportBytes).ciTimings, timing);
	assert.match(markdown, /verification-aggregate-step: 15000 ms .*2026-10-08T01:02:30Z.*2026-10-08T01:02:45Z/u);
	assert.match(markdown, /verification-execution-step: unknown \(mixed-task-scope\)/u);
	assert.equal(invoke("retro-plan").action, "done");
	assert.equal(invoke("plan-all", ["--with-retro"]).settled, true);
	assert.equal(
		invoke("retro-report", ["--value-file", analysis]).action,
		"done",
	);
	assert.equal(
		execute("watch", ["--once"]).split("\n").some((line) =>
			line.startsWith("RETRO-READY ")
		),
		false,
	);
	assert.deepEqual(readFileSync(saved.report), reportBytes);
	assert.equal(readFileSync(saved.markdown, "utf8"), markdown);
	assert.deepEqual(readFileSync(path), original);
});

const captureTaskAttempt = (root, sessionFile, runtimeMs, task = {}) => {
	const taskId = "st_a";
	const parentSessionId = "lead-session";
	const taskFile = resolve(root, "task.json");
	writeFileSync(taskFile, JSON.stringify({
		task_id: taskId, parent_session_id: parentSessionId, child_session_id: "child-attempt",
		agent_type: "fluo-code-reviewer", background_mode: "background",
		run_start_epoch: 1, notification: { run_epoch: 1 }, status: "completed",
		terminal_at: "2026-10-08T01:00:05.000Z",
		run_stats: { duration_status: "monotonic", runtime_ms: runtimeMs },
		...task,
	}));
	return recordRetroEvent(root, laneId, 1, "stage-lifecycle", {
		stage: "review:code", taskId, parentSessionId, taskFile, sessionFile,
	});
};

const writeAttemptStart = (root, timestamp) => {
	const sessionFile = resolve(root, "child.jsonl");
	writeFileSync(sessionFile, [
		{ type: "session", id: "child-attempt", spawnedBy: { taskId: "st_a", parentSessionId: "lead-session" } },
		{ type: "custom", customType: "session-lifecycle", id: "engine-start", timestamp,
			data: { taskId: "st_a", parentSessionId: "lead-session", sessionId: "child-attempt", role: "child",
				runId: "engine-run", epoch: 1, seq: 1, runActive: true, persisted: true, restoring: false } },
	].map((entry) => JSON.stringify(entry)).join("\n"));
	return sessionFile;
};

test("retro-evidence: missing and mismatched notification epochs retain unmeasured attempt gaps", (t) => {
	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const taskFile = resolve(root, "task.json");
	const missing = captureTaskAttempt(root, sessionFile, 137, { notification: undefined });
	const stale = captureTaskAttempt(root, sessionFile, 137, { notification: { run_epoch: 0 } });

	const { observedStarts, dispatches: [dispatch] } = retrospectiveEvidence(root, laneId, snapshots).stageLifecycle;
	assert.equal(observedStarts, 1);
	assert.deepEqual(dispatch.attempts, []);
	assert.deepEqual([...dispatch.unknowns].sort((a, b) => a.code.localeCompare(b.code)), [
		{ code: "attempt-notification-epoch-mismatch", epoch: 1, notificationEpoch: 0, path: taskFile, eventId: stale.eventId },
		{ code: "attempt-notification-epoch-missing", epoch: 1, notificationEpoch: null, path: taskFile, eventId: missing.eventId },
	]);
	const { events } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events.find(({ eventId }) => eventId === stale.eventId).data.nativeTask.notification, { run_epoch: 0 });
	assert.deepEqual(events.find(({ eventId }) => eventId === missing.eventId).data.nativeTask.notification, { run_epoch: null });
});

const writeLifecycleFixture = (root, data) => {
	const identity = { version: 1, laneId, issue: 1, kind: "stage-lifecycle", data };
	const eventId = createHash("sha256").update(JSON.stringify(identity, (_key, value) =>
		value && typeof value === "object" && !Array.isArray(value)
			? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value)).digest("hex");
	const directory = resolve(root, ".omo/retros", laneId, "issue-1", "events");
	mkdirSync(directory, { recursive: true });
	writeFileSync(resolve(directory, `lifecycle-${eventId}.json`), JSON.stringify({
		...identity, eventId, recordedAt: "2026-10-08T01:00:05.000Z",
	}));
	return eventId;
};

test("retro-evidence: legacy lifecycle observations remain readable without invented provenance", (t) => {
	const root = fixture(t);
	const data = { stage: "review:code", taskId: "st_a", parentSessionId: "lead-session", childSessionId: "child-attempt",
		checkpoints: [{ runId: "legacy-run", epoch: 1, seq: 1, active: true, outcome: null,
			entryId: "legacy-start", path: resolve(root, "removed.jsonl"), recordedAt: null }],
		attempt: null, unknowns: [] };
	const eventId = writeLifecycleFixture(root, data);
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events[0].data, data);
	assert.equal(stageLifecycle.observedStarts, 1);
	assert.equal(stageLifecycle.dispatches[0].runs[0].outcome, null);
	assert.deepEqual(stageLifecycle.dispatches[0].unknowns, [{ code: "legacy-native-fields-unrecorded", eventId }]);

	const legacyRoot = fixture(t);
	const recordedAt = "2026-10-08T01:00:00+00:00";
	const legacyId = writeLifecycleFixture(legacyRoot, { ...data, checkpoints: [{ ...data.checkpoints[0], recordedAt }] });
	const legacy = retrospectiveEvidence(legacyRoot, laneId, snapshots);
	assert.deepEqual(legacy.events.map(({ eventId }) => eventId), [legacyId]);
	const [run] = legacy.stageLifecycle.dispatches[0].runs;
	assert.equal(run.start.recordedAt, recordedAt);
	assert.equal(run.clock, null);
});

test("retro-evidence: inconsistent stored derivation cannot supply a clock after source cleanup", (t) => {
	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const capture = captureTaskAttempt(root, sessionFile, 137);
	const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
	const damagedId = writeLifecycleFixture(root, { ...data, attempt: { ...data.attempt, elapsedMs: 151 } });
	rmSync(capture.path);
	rmSync(sessionFile);
	rmSync(resolve(root, "task.json"));
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events, []);
	assert.equal(stageLifecycle.observedStarts, null);
	assert.deepEqual(stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
		[["capture-unreadable", damagedId]]);
});

test("#4508 stored lifecycle requires independent native child identity", (t) => {
	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const capture = captureTaskAttempt(root, sessionFile, 137);
	const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
	assert.equal(validStageLifecycleCapture(data), true);
	assert.equal(data.attempt.elapsedMs, 137);
	const damaged = {
		...data,
		nativeTask: { ...data.nativeTask, child_session_id: null },
		nativeSession: null,
		checkpoints: [],
	};
	const damagedId = writeLifecycleFixture(root, damaged);
	rmSync(capture.path);
	rmSync(sessionFile);
	rmSync(resolve(root, "task.json"));
	assert.equal(validStageLifecycleCapture(damaged), false);
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events, []);
	assert.equal(stageLifecycle.observedStarts, null);
	assert.deepEqual(stageLifecycle.dispatches, []);
	assert.deepEqual(stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
		[["capture-unreadable", damagedId]]);
});

test("4508 stored checkpoint timestamps retain valid boundaries after cleanup", (t) => {
	const timestamp = "2026-10-08T01:00:00.000Z";
	for (const recordedAt of ["not-a-timestamp", "2026-10-08T01:00:00+00:00", "2026-02-30T01:00:00.000Z"]) {
		const root = fixture(t);
		const sessionFile = writeAttemptStart(root, timestamp);
		const capture = captureTaskAttempt(root, sessionFile, 137);
		const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
		data.checkpoints[0].recordedAt = recordedAt;
		const damagedId = writeLifecycleFixture(root, data);
		rmSync(sessionFile);
		rmSync(resolve(root, "task.json"));

		const together = retrospectiveEvidence(root, laneId, snapshots);
		assert.deepEqual(together.events.map(({ eventId }) => eventId), [capture.eventId]);
		assert.deepEqual(together.stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
			[["capture-unreadable", damagedId]]);
		const [dispatch] = together.stageLifecycle.dispatches;
		assert.equal(dispatch.runs[0].start.recordedAt, timestamp);
		assert.equal(dispatch.runs[0].clock, null);
		assert.equal(dispatch.attempts[0].elapsedMs, 137);

		rmSync(capture.path);
		const alone = retrospectiveEvidence(root, laneId, snapshots);
		assert.deepEqual(alone.events, []);
		assert.equal(alone.stageLifecycle.observedStarts, null);
		assert.deepEqual(alone.stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
			[["capture-unreadable", damagedId]]);
	}

	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const capture = captureTaskAttempt(root, sessionFile, 137);
	rmSync(sessionFile);
	rmSync(resolve(root, "task.json"));
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events.map(({ eventId }) => eventId), [capture.eventId]);
	assert.equal(stageLifecycle.dispatches[0].runs[0].start.recordedAt, null);
	assert.equal(stageLifecycle.dispatches[0].runs[0].clock, null);
});

test("4508 independent child proof survives accounted partial sources", (t) => {
	const root = fixture(t);
	const capture = captureTaskAttempt(root, null, 137);
	rmSync(resolve(root, "task.json"));
	const healthy = retrospectiveEvidence(root, laneId, snapshots);
	const [{ data }] = healthy.events;
	assert.equal(data.nativeSession, null);
	assert.deepEqual(data.unknowns, [{ code: "source-unavailable", path: null }]);
	assert.equal(data.childSessionId, "child-attempt");
	assert.equal(data.nativeTask.child_session_id, data.childSessionId);
	assert.equal(healthy.stageLifecycle.dispatches[0].attempts[0].elapsedMs, 137);

	data.nativeTask.child_session_id = null;
	const damagedId = writeLifecycleFixture(root, data);
	rmSync(capture.path);
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events, []);
	assert.deepEqual(stageLifecycle.dispatches, []);
	assert.deepEqual(stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
		[["capture-unreadable", damagedId]]);
});

test("4508 stored task epoch gaps agree with retained native epochs", (t) => {
	for (const scenario of ["spurious", "missing", "path", "epoch", "notification", "code", "start-epoch"]) {
		const root = fixture(t);
		const sessionFile = writeAttemptStart(root);
		const overrides = scenario === "spurious" ? {}
			: scenario === "start-epoch" ? { run_start_epoch: undefined }
			: { notification: { run_epoch: 0 } };
		const capture = captureTaskAttempt(root, sessionFile, 137, overrides);
		const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
		assert.equal(validStageLifecycleCapture(data), true, scenario);
		const damaged = structuredClone(data);
		if (scenario === "spurious") {
			assert.equal(data.attempt.elapsedMs, 137);
			damaged.unknowns.push({ code: "attempt-notification-epoch-mismatch",
				epoch: 1, notificationEpoch: 0, path: resolve(root, "task.json") });
		} else {
			assert.equal(data.attempt, null);
			if (scenario === "missing" || scenario === "start-epoch") damaged.unknowns = [];
			if (scenario === "path") damaged.unknowns[0].path = resolve(root, "other-task.json");
			if (scenario === "epoch") damaged.unknowns[0].epoch = 2;
			if (scenario === "notification") damaged.unknowns[0].notificationEpoch = 2;
			if (scenario === "code") Object.assign(damaged.unknowns[0],
				{ code: "attempt-notification-epoch-missing", notificationEpoch: null });
		}
		const damagedId = writeLifecycleFixture(root, damaged);
		rmSync(capture.path);
		rmSync(sessionFile);
		rmSync(resolve(root, "task.json"));
		assert.equal(validStageLifecycleCapture(damaged), false, scenario);
		const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
		assert.deepEqual(events, [], scenario);
		assert.deepEqual(stageLifecycle.dispatches, [], scenario);
		assert.deepEqual(stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
			[["capture-unreadable", damagedId]], scenario);
	}
});

test("4508 partial task facts and stored source gaps remain coherent", (t) => {
	for (const notification of [{ run_epoch: 0 }, undefined]) {
		const root = fixture(t);
		const taskFile = resolve(root, "task.json");
		const capture = captureTaskAttempt(root, null, 137, { child_session_id: null, notification });
		const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
		assert.equal(validStageLifecycleCapture(data), true);
		assert.equal(data.nativeTask.run_start_epoch, 1);
		assert.equal(data.nativeTask.notification.run_epoch, notification?.run_epoch ?? null);
		assert.equal(data.childSessionId, null);
		assert.equal(data.attempt, null);
		const expected = { code: notification ? "attempt-notification-epoch-mismatch"
			: "attempt-notification-epoch-missing", epoch: 1,
			notificationEpoch: notification?.run_epoch ?? null, path: taskFile };
		assert.deepEqual(data.unknowns.filter(({ code }) => code.startsWith("attempt-")), [expected]);
		rmSync(taskFile);
		const [dispatch] = retrospectiveEvidence(root, laneId, snapshots).stageLifecycle.dispatches;
		assert.deepEqual(dispatch.runs, []);
		assert.deepEqual(dispatch.attempts, []);
		assert.deepEqual(dispatch.unknowns.find(({ code }) => code === expected.code),
			{ ...expected, eventId: capture.eventId });
		const damaged = { ...data, unknowns: data.unknowns.filter(({ code }) => !code.startsWith("attempt-")) };
		const damagedId = writeLifecycleFixture(root, damaged);
		rmSync(capture.path);
		assert.equal(validStageLifecycleCapture(damaged), false);
		const result = retrospectiveEvidence(root, laneId, snapshots);
		assert.deepEqual(result.events, []);
		assert.deepEqual(result.stageLifecycle.dispatches, []);
		assert.deepEqual(result.stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
			[["capture-unreadable", damagedId]]);
	}
	for (const kind of ["task-identity", "session-identity", "unavailable", "unreadable-task",
		"unreadable-session", "invalid-task", "invalid-header", "foreign-checkpoint", "foreign-incomplete"]) {
		const root = fixture(t);
		const sessionFile = writeAttemptStart(root);
		const capture = captureTaskAttempt(root, sessionFile, 137);
		const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
		assert.equal(validStageLifecycleCapture(data), true, kind);
		assert.equal(data.attempt.elapsedMs, 137, kind);
		const gap = {
			"task-identity": { code: "task-identity-mismatch", path: data.nativeTask.path },
			"session-identity": { code: "session-identity-mismatch", path: data.nativeSession.path },
			unavailable: { code: "source-unavailable", path: null },
			"unreadable-task": { code: "source-unreadable", path: data.nativeTask.path },
			"unreadable-session": { code: "source-unreadable", path: data.nativeSession.path },
			"invalid-task": { code: "source-invalid", path: data.nativeTask.path },
			"invalid-header": { code: "source-invalid", path: data.nativeSession.path, line: 1 },
			"foreign-checkpoint": { code: "checkpoint-identity-mismatch",
				path: resolve(root, "other-session.jsonl"), line: 2 },
			"foreign-incomplete": { code: "checkpoint-incomplete",
				path: resolve(root, "other-session.jsonl"), entryId: "missing" },
		}[kind];
		const damaged = { ...data, unknowns: [...data.unknowns, gap] };
		const damagedId = writeLifecycleFixture(root, damaged);
		rmSync(capture.path);
		rmSync(sessionFile);
		rmSync(resolve(root, "task.json"));
		assert.equal(validStageLifecycleCapture(damaged), false, kind);
		const result = retrospectiveEvidence(root, laneId, snapshots);
		assert.deepEqual(result.events, [], kind);
		assert.deepEqual(result.stageLifecycle.dispatches, [], kind);
		assert.deepEqual(result.stageLifecycle.storageGaps.map(({ code, eventId }) => [code, eventId]),
			[["capture-unreadable", damagedId]], kind);
	}
	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const taskFile = resolve(root, "task.json");
	const rejectedTask = captureTaskAttempt(root, sessionFile, 137, { parent_session_id: "other-lead" });
	writeFileSync(sessionFile, "{", { flag: "w" });
	const rejectedHeader = captureTaskAttempt(root, sessionFile, 137);
	writeAttemptStart(root);
	writeFileSync(sessionFile, "\n{", { flag: "a" });
	const badLine = captureTaskAttempt(root, sessionFile, 137);
	const sessionOnly = recordRetroEvent(root, laneId, 1, "stage-lifecycle", {
		stage: "review:code", taskId: "st_a", parentSessionId: "lead-session", taskFile: sessionFile, sessionFile,
	});
	rmSync(taskFile);
	rmSync(sessionFile);
	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(stageLifecycle.storageGaps, []);
	const observed = (capture) => {
		const { data } = events.find(({ eventId }) => eventId === capture.eventId);
		return [data.nativeTask?.path ?? null, data.nativeSession?.path ?? null, data.unknowns];
	};
	assert.deepEqual(observed(rejectedTask), [null, null, [
		{ code: "task-identity-mismatch", path: taskFile }, { code: "session-identity-mismatch", path: sessionFile },
	]]);
	assert.deepEqual(observed(rejectedHeader), [taskFile, null, [
		{ code: "source-invalid", path: sessionFile, line: 1 }, { code: "session-identity-mismatch", path: sessionFile },
	]]);
	const invalidLine = { code: "source-invalid", path: sessionFile, line: 3 };
	assert.deepEqual(observed(badLine), [taskFile, sessionFile, [invalidLine]]);
	assert.deepEqual(observed(sessionOnly), [null, sessionFile, [{ code: "source-invalid", path: sessionFile }, invalidLine]]);
});

test("#4508 stored lifecycle schema rejects unrelated fields", (t) => {
	const root = fixture(t);
	const capture = captureTaskAttempt(root, writeAttemptStart(root), 137);
	const { data } = JSON.parse(readFileSync(capture.path, "utf8"));
	assert.equal(validStageLifecycleCapture(data), true);
	const terminal = { ...data.checkpoints[0], seq: 2, entryId: "engine-end", active: false,
		outcome: "failed", lastTurnEnd: { endedBy: "provider-error", deadlineStop: false } };
	data.checkpoints.push(terminal);
	assert.equal(validStageLifecycleCapture(data), true);
	for (const [label, select] of [
		["capture", (row) => row],
		["task", (row) => row.nativeTask],
		["notification", (row) => row.nativeTask.notification],
		["clock", (row) => row.nativeTask.run_stats],
		["session", (row) => row.nativeSession],
		["lineage", (row) => row.nativeSession.spawnedBy],
		["checkpoint", (row) => row.checkpoints[0]],
		["terminal checkpoint", (row) => row.checkpoints[1].lastTurnEnd],
		["attempt", (row) => row.attempt],
		["terminal attempt", (row) => row.attempt.terminal],
	]) {
		const sample = structuredClone(data);
		select(sample).extra = true;
		assert.equal(validStageLifecycleCapture(sample), false, label);
	}
});

test("#4508 legacy ordering cannot mask native checkpoint conflict", () => {
	const binding = { stage: "review:code", taskId: "st_a", parentSessionId: "lead",
		childSessionId: "child", attempt: null, unknowns: [] };
	const end = { runId: "run", epoch: 1, seq: 2, active: false, outcome: "failed",
		entryId: "end", path: "/fixture/session.jsonl", recordedAt: null };
	const start = { ...end, seq: 1, entryId: "start", active: true, outcome: null };
	const boundary = (endedBy) => ({ ...end, lastTurnEnd: { endedBy, deadlineStop: false } });
	const event = (eventId, checkpoints) => ({ eventId, kind: "stage-lifecycle", issue: 1,
		data: { ...binding, checkpoints } });
	for (const ids of [["a", "b", "c"], ["b", "a", "c"], ["a", "c", "b"]]) {
		const evidence = summarizeStageLifecycle([
			event(ids[0], [start, boundary("provider-error")]),
			event(ids[1], [end]),
			event(ids[2], [boundary("policy-rejection")]),
		]);
		const [run] = evidence.dispatches[0].runs;
		assert.deepEqual(run.unknowns, ["conflicting-checkpoints"]);
		assert.equal(run.outcome, null);
		assert.equal(run.start, null);
		assert.equal(run.end, null);
	}
});

test("retro-evidence: completed and error task observations with equal duration remain distinct", (t) => {
	const root = fixture(t);
	const sessionFile = writeAttemptStart(root);
	const completed = captureTaskAttempt(root, sessionFile, 137);
	const error = captureTaskAttempt(root, sessionFile, 137, { status: "error" });
	assert.notEqual(completed.eventId, error.eventId);
	assert.equal(captureTaskAttempt(root, sessionFile, 137, {
		status: "error", notification: { run_epoch: 1, message: "private child output" },
	}).eventId, error.eventId);

	const { dispatches: [dispatch] } = retrospectiveEvidence(root, laneId, snapshots).stageLifecycle;
	assert.equal(dispatch.runs[0].outcome, null);
	assert.equal(dispatch.attempts.length, 1);
	assert.equal(dispatch.attempts[0].elapsedMs, 137);
	assert.deepEqual([...dispatch.attempts[0].terminalObservations].sort((a, b) => a.status.localeCompare(b.status)), [
		{ status: "completed", terminalAt: "2026-10-08T01:00:05.000Z", path: resolve(root, "task.json"), eventId: completed.eventId },
		{ status: "error", terminalAt: "2026-10-08T01:00:05.000Z", path: resolve(root, "task.json"), eventId: error.eventId },
	]);
});

test("retro-record: non-string task ID is rejected and valid lifecycle evidence stays readable", (t) => {
	const root = fixture(t);
	const valid = captureTaskAttempt(root, null, 137);
	const invalid = { stage: "review:code", taskId: ["st_b"], parentSessionId: "lead-session" };

	assert.throws(() => recordRetroEvent(root, laneId, 1, "stage-lifecycle", invalid), {
		name: "TypeError",
		message: /native task ID/u,
	});

	const { events, stageLifecycle } = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(events.map(({ eventId }) => eventId), [valid.eventId]);
	assert.deepEqual(stageLifecycle.dispatches.map(({ taskId, attempts }) =>
		[taskId, attempts.map(({ elapsedMs }) => elapsedMs)]), [["st_a", [137]]]);
});

test("retro-evidence: verified task attempt without an engine start retains duration and source", (t) => {
	const root = fixture(t);
	const capture = captureTaskAttempt(root, null, 137);

	const { observedStarts, dispatches: [dispatch] } = retrospectiveEvidence(root, laneId, snapshots).stageLifecycle;

	assert.equal(observedStarts, null);
	assert.deepEqual(dispatch.runs, []);
	assert.deepEqual(dispatch.attempts, [{
		epoch: 1, childSessionId: "child-attempt", elapsedMs: 137, clock: "native-task-monotonic",
		eventIds: [capture.eventId], sources: [resolve(root, "task.json")], unknown: null,
		terminalObservations: [{
			status: "completed", terminalAt: "2026-10-08T01:00:05.000Z",
			path: resolve(root, "task.json"), eventId: capture.eventId,
		}],
	}]);
});

for (const { name, captures, unknown } of [
	{
		name: "conflicting same-epoch task durations",
		captures: [[137, "monotonic"], [151, "monotonic"]],
		unknown: "conflicting-attempt-clock",
	},
	{
		name: "non-monotonic task duration",
		captures: [[137, "unavailable"]],
		unknown: "attempt-clock-unavailable",
	},
	{
		name: "conflicting monotonic and non-monotonic terminal observations",
		captures: [[137, "monotonic"], [137, "non-monotonic"]],
		unknown: "conflicting-attempt-clock",
	},
]) {
	test(`retro-evidence: ${name} do not supply elapsed time (${unknown})`, (t) => {
		const root = fixture(t);
		const sessionFile = writeAttemptStart(root);
		const eventIds = captures.map(([ms, status]) => captureTaskAttempt(root, sessionFile, ms, {
			run_stats: { duration_status: status, runtime_ms: ms },
		}).eventId).sort();

		const { observedStarts, dispatches: [dispatch] } = retrospectiveEvidence(root, laneId, snapshots).stageLifecycle;

		assert.equal(observedStarts, 1);
		assert.deepEqual(dispatch.attempts, [{
			epoch: 1, childSessionId: "child-attempt", elapsedMs: null, clock: null,
			eventIds, sources: [resolve(root, "task.json")], unknown,
			terminalObservations: eventIds.map((eventId) => ({
				status: "completed", terminalAt: "2026-10-08T01:00:05.000Z",
				path: resolve(root, "task.json"), eventId,
			})),
		}]);
	});
}

test("#4286 retrospective evidence uses attempt bounds and attributable completion suppliers", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), run_started_at: "2026-10-08T01:01:15Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify task (tooling-1) / tooling-1",
		completed_at: "2026-10-08T01:02:30Z", steps: [{
			number: 1, name: "Restore verification image", status: "completed", conclusion: "success",
			started_at: "2026-10-08T01:01:02Z", completed_at: "2026-10-08T01:01:12Z",
		}, {
			number: 2, name: "Load verification image", status: "completed", conclusion: "success",
			started_at: "2026-10-08T01:01:20Z", completed_at: "2026-10-08T01:01:30Z",
		}] };
	const supplier = { ...ciJob(1, "success"), id: 42, head_sha: head,
		started_at: "2026-10-08T01:01:40Z" };
	const foreign = { ...supplier, id: 43, head_sha: "c".repeat(40), completed_at: "2026-10-08T01:04:00Z" };
	const [initial] = recordCiSnapshot(root, laneId, 1, run, [job, supplier, foreign]);
	const [retry] = recordCiSnapshot(root, laneId, 1, { ...run, run_attempt: 2 }, [
		{ ...foreign, run_attempt: 2 },
	]);

	const { ciTimings, events } = retrospectiveEvidence(root, laneId, snapshots);
	const legacy = [initial, retry].map(({ eventId }) => events.find((event) => event.eventId === eventId).data);
	const [first, second] = ciTimings;

	assert.deepEqual({
		stepTimings: first.jobs.find(({ id }) => id === 31).steps.map(({ timing }) => [timing.elapsedMs, timing.reason]),
		foreignReason: first.jobs.find(({ id }) => id === 43).execution.reason,
		projected: [first, second].map((timing) => [
			timing.elapsedMs, timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason, timing.elapsedEventId,
		]),
		legacy: legacy.map(({ elapsedMs, elapsedScope, completedAt }) => [elapsedMs, elapsedScope, completedAt]),
	}, {
		stepTimings: [[null, "contradictory-boundaries"], [10000, null]],
		foreignReason: "job-identity-mismatch",
		projected: [
			[180000, "2026-10-08T01:03:00.000Z", [42], null, initial.eventId],
			[null, null, [], "job-completion-unobserved", retry.eventId],
		],
		legacy: [
			[240000, "initial-run-including-queue", "2026-10-08T01:04:00.000Z"],
			[165000, "retry-attempt-excluding-queue", "2026-10-08T01:04:00.000Z"],
		],
	});
});

test("#4286 fix-back: complete CI timing recovers from partial observations and preserves conflicts", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [{
		number: 1, name: "Require every planned capability and job result",
		status: "completed", conclusion: "success",
		started_at: "2026-10-08T01:02:30Z", completed_at: "2026-10-08T01:02:45Z",
	}] };
	const [empty] = recordCiSnapshot(root, laneId, 1, run, []);
	const [unfinished] = recordCiSnapshot(root, laneId, 1, run, [
		job, { ...job, id: 32, status: "in_progress", conclusion: null, completed_at: null },
	]);
	const [complete] = recordCiSnapshot(root, laneId, 1, run, [job]);
	const [replay] = recordCiSnapshot(root, laneId, 1, run, [job]);
	const originalEvents = readRetroEvents(root, laneId);

	const [recovered] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;
	assert.equal(recovered.reason, null);
	assert.equal(recovered.elapsedMs, 180000);
	assert.equal(recovered.elapsedEventId, complete.eventId);
	assert.deepEqual(recovered.jobs.map(({ id, steps }) => [id, steps[0].timing.elapsedMs]), [[31, 15000]]);
	assert.deepEqual(new Set(recovered.eventIds), new Set([empty.eventId, unfinished.eventId, complete.eventId]));
	assert.equal(recovered.eventIds.length, 3);
	assert.equal(replay.eventId, complete.eventId);

	const [conflict] = recordCiSnapshot(root, laneId, 1, run, [{ ...job, completed_at: "2026-10-08T01:04:00Z" }]);
	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	const [conflicting] = evidence.ciTimings;
	assert.equal(conflicting.reason, "conflicting-attempt-timing");
	assert.equal(conflicting.elapsedReason, "conflicting-attempt-timing");
	assert.equal(conflicting.elapsedMs, null);
	assert.deepEqual(conflicting.jobs.map(({ id, execution, steps }) =>
		[id, execution.elapsedMs, execution.reason, steps[0].timing.elapsedMs]),
		[[31, null, "conflicting-attempt-timing", 15000]]);
	assert.deepEqual(new Set(conflicting.eventIds), new Set([...recovered.eventIds, conflict.eventId]));
	assert.deepEqual(readRetroEvents(root, laneId).filter(({ eventId }) => eventId !== conflict.eventId), originalEvents);
});

test("#4286 fix-back: cancelled job completion bounds attempt elapsed independently of job execution", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "cancelled", run_started_at: "2026-10-08T01:00:20Z" };
	const success = { ...ciJob(1, "success"), head_sha: head };
	const end = "2026-10-08T01:08:00Z";
	const cancelled = { ...success, id: 32, conclusion: "cancelled", completed_at: end };
	const cases = [
		{ job: cancelled, legacy: 480000, elapsed: 480000 },
		{ job: { ...cancelled, started_at: null }, legacy: 480000, elapsed: 480000 },
		{ job: { ...cancelled, completed_at: null }, legacy: 180000, elapsed: null },
		{ job: { ...cancelled, completed_at: "not-a-timestamp" }, legacy: 180000, elapsed: null },
		{ job: { ...cancelled, started_at: "2026-10-08T01:09:00Z" }, legacy: 480000, elapsed: null },
		{ job: { ...cancelled, started_at: "2026-10-08T01:09:00Z", completed_at: "2026-10-08T01:02:00Z" }, legacy: 180000, elapsed: null },
		{ job: { ...cancelled, started_at: "2026-10-08T01:00:10Z" }, legacy: 480000, elapsed: null },
	];
	for (const [index, { job, legacy }] of cases.entries()) {
		const id = run.id + index;
		const stored = recordCiSnapshot(root, laneId, 1, { ...run, id }, [
			{ ...success, run_id: id }, { ...job, run_id: id },
		]).at(-1);
		const original = JSON.parse(readFileSync(stored.path, "utf8")).data;
		assert.equal(original.elapsedMs, legacy);
		assert.equal(original.elapsedScope, "initial-run-including-queue");
	}

	assert.deepEqual(retrospectiveEvidence(root, laneId, snapshots).ciTimings.map((timing) => {
		const job = timing.jobs.find(({ id }) => id === cancelled.id);
		return [timing.elapsedMs, timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason,
			job.conclusion, job.execution.elapsedMs, job.execution.reason];
	}), cases.map(({ elapsed }) => [
		elapsed, elapsed === null ? null : "2026-10-08T01:08:00.000Z",
		elapsed === null ? [] : [cancelled.id], elapsed === null ? "job-completion-unobserved" : null,
		"cancelled", null, "job-cancelled",
	]));
});

test("#4286 retry elapsed is unknown when an attributable job ends before the attempt", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(2), conclusion: "cancelled", run_started_at: "2026-10-08T01:00:20Z" };
	const success = { ...ciJob(2, "success"), head_sha: head, name: "Verify", steps: [] };
	const cancelled = { ...success, id: 42, conclusion: "cancelled",
		started_at: null, completed_at: "2026-10-08T01:00:10Z" };
	const snapshot = recordCiSnapshot(root, laneId, 1, run, [success, cancelled]).at(-1);

	const { ciTimings: [timing], events } = retrospectiveEvidence(root, laneId, snapshots);

	assert.equal(timing.elapsedMs, null);
	assert.deepEqual([timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason],
		[null, [], "job-completion-unobserved"]);
	assert.equal(timing.conclusion, "cancelled");
	assert.equal(timing.runQueue.reason, "retry-queue-unobserved");
	assert.equal(events.find(({ eventId }) => eventId === snapshot.eventId).data.elapsedMs, 160000);
});

test("#4286 retry elapsed is unknown when the attempt starts before the original run was created", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(2), conclusion: "success" };
	const job = { ...ciJob(2, "success"), head_sha: head, name: "Verify", steps: [] };
	const cases = [
		{ start: "2026-10-08T00:59:00Z", legacy: 240000, elapsed: null, reason: "contradictory-boundaries" },
		{ start: "2026-10-08T01:00:00Z", legacy: 180000, elapsed: 180000, reason: null },
		{ start: "2026-10-08T01:00:20Z", legacy: 160000, elapsed: 160000, reason: null },
	];
	const recorded = cases.map(({ start }, index) => {
		const id = run.id + index;
		return recordCiSnapshot(root, laneId, 1, { ...run, id, run_started_at: start }, [{ ...job, run_id: id }])[0];
	});

	const { ciTimings, events } = retrospectiveEvidence(root, laneId, snapshots);

	assert.equal(ciTimings[0].elapsedMs, null);
	for (const [index, { start, legacy, elapsed, reason }] of cases.entries()) {
		const timing = ciTimings[index];
		const original = events.find(({ eventId }) => eventId === recorded[index].eventId).data;
		assert.deepEqual([timing.elapsedMs, timing.elapsedReason, timing.elapsedStartedAt, timing.elapsedScope],
			[elapsed, reason, start, "retry-attempt-excluding-queue"]);
		assert.deepEqual([timing.runQueue.elapsedMs, timing.runQueue.reason, timing.runQueue.startedAt],
			[null, "retry-queue-unobserved", null]);
		assert.equal(timing.jobs[0].execution.elapsedMs, 120000);
		assert.deepEqual([original.elapsedMs, original.elapsedScope], [legacy, "retry-attempt-excluding-queue"]);
	}
});

test("#4286 known run creation bounds captured and projected job execution, queue, and steps", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(2), id: 56, conclusion: "success", run_started_at: "2026-10-08T00:59:00Z" };
	const step = {
		number: 1, name: "Require every planned capability and job result",
		status: "completed", conclusion: "success",
		started_at: "2026-10-08T00:59:20Z", completed_at: "2026-10-08T00:59:30Z",
	};
	const early = {
		...ciJob(2, "success"), id: 31, head_sha: head, name: "Verify",
		queued_at: "2026-10-08T00:59:05Z", started_at: "2026-10-08T00:59:10Z",
		completed_at: "2026-10-08T00:59:50Z", steps: [step],
	};
	const throughCreation = { ...early, id: 32, completed_at: "2026-10-08T01:00:20Z",
		steps: [{ ...step, started_at: run.created_at, completed_at: "2026-10-08T01:00:10Z" }] };
	const validExecution = { ...throughCreation, id: 33, started_at: run.created_at };
	const validQueue = { ...validExecution, id: 34, queued_at: run.created_at, started_at: "2026-10-08T01:00:02Z" };
	const [recorded] = recordCiSnapshot(root, laneId, 1, run, [early, throughCreation, validExecution, validQueue]
		.map((job) => ({ ...job, run_id: run.id })));
	// A prior poll can supply creation, but neither the job nor the attempt start can substitute for it.
	recordCiSnapshot(root, laneId, 1, { ...run, id: 57, status: "in_progress" }, [{ ...early, run_id: 57 }]);
	recordCiSnapshot(root, laneId, 1, { ...run, id: 57, created_at: null }, [{ ...early, run_id: 57 }]);
	const [withoutCreation] = recordCiSnapshot(root, laneId, 1, { ...run, id: 58, created_at: null }, [{ ...early, run_id: 58 }]);

	const { ciTimings: [single, reconciled, missingCreation], events } = retrospectiveEvidence(root, laneId, snapshots);

	assert.equal(single.jobs[0].execution.elapsedMs, null);
	const measurement = ({ elapsedMs, reason }) => [elapsedMs, reason];
	const intervals = ({ execution, queue, steps }) => [execution, queue, steps[0].timing].map(measurement);
	const unknown = [null, "contradictory-boundaries"];
	assert.deepEqual(single.jobs.map(intervals), [
		[unknown, unknown, unknown],
		[unknown, unknown, [10000, null]],
		[[20000, null], unknown, [10000, null]],
		[[18000, null], [2000, null], [null, "contradictory-boundaries"]],
	]);
	assert.deepEqual(intervals(reconciled.jobs[0]), [unknown, unknown, unknown]);
	assert.deepEqual(intervals(missingCreation.jobs[0]), [[40000, null], [5000, null], [10000, null]]);
	const captured = events.find(({ eventId }) => eventId === recorded.eventId).data;
	assert.deepEqual(intervals(captured.timing.jobs[0]), [unknown, unknown, unknown]);
	assert.deepEqual([captured.elapsedMs, captured.elapsedScope], [80000, "retry-attempt-excluding-queue"]);
	assert.deepEqual(captured.timing.jobs.map(intervals), single.jobs.map(intervals));
	const { execution, queue, steps } = captured.timing.jobs[0];
	assert.deepEqual([execution, queue, steps[0].timing].map(({ startedAt, completedAt }) => [startedAt, completedAt]), [
		[early.started_at, early.completed_at], [early.queued_at, early.started_at], [step.started_at, step.completed_at],
	]);
	const unbounded = events.find(({ eventId }) => eventId === withoutCreation.eventId).data;
	assert.deepEqual(intervals(unbounded.timing.jobs[0]), [[40000, null], [5000, null], [10000, null]]);
});

test("#4286 projected completion rejects suppliers outside trusted run boundaries", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), id: 57, conclusion: "success", run_started_at: null };
	const valid = { ...ciJob(1, "success"), run_id: run.id, head_sha: head, name: "Verify", steps: [] };
	const latest = { ...valid, id: 32, started_at: "2026-10-08T00:59:00Z", completed_at: "2026-10-08T01:04:00Z" };
	const [recorded] = recordCiSnapshot(root, laneId, 1, run, [valid, latest]);
	const cases = [
		{ job: { completed_at: "2026-10-08T01:02:00Z" }, expected: [180000, [31]] },
		{ job: { conclusion: "cancelled", started_at: null, completed_at: "2026-10-08T00:59:59Z" }, expected: [null, []] },
		{ job: { conclusion: "timed_out", started_at: null }, expected: [240000, [32]] },
		{ job: {}, priorCreation: true, expected: [null, []] },
	];
	for (const [index, { job, priorCreation }] of cases.entries()) {
		const id = run.id + index + 1;
		if (priorCreation) {
			recordCiSnapshot(root, laneId, 1, { ...run, id, status: "in_progress" }, [{ ...valid, run_id: id }]);
		}
		recordCiSnapshot(root, laneId, 1, { ...run, id, created_at: priorCreation ? null : run.created_at },
			[{ ...valid, run_id: id }, { ...latest, ...job, run_id: id }]);
	}

	const { ciTimings: [timing, ...variants], events } = retrospectiveEvidence(root, laneId, snapshots);

	assert.equal(timing.elapsedMs, null);
	assert.deepEqual([timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason],
		[null, [], "job-completion-unobserved"]);
	assert.deepEqual(timing.jobs.map(({ execution }) => [execution.elapsedMs, execution.reason]),
		[[120000, null], [null, "contradictory-boundaries"]]);
	assert.deepEqual(variants.map(({ elapsedMs, elapsedCompletedJobIds }) => [elapsedMs, elapsedCompletedJobIds]),
		cases.map(({ expected }) => expected));
	const { data } = events.find(({ eventId }) => eventId === recorded.eventId);
	assert.deepEqual([data.elapsedMs, data.elapsedScope, data.completedAt],
		[240000, "initial-run-including-queue", "2026-10-08T01:04:00.000Z"]);
});

test("#4286 initial run queue survives cancellation only with a proven start", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "cancelled", run_started_at: "2026-10-08T01:00:20Z" };
	const success = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [] };
	const cases = [
		{ run, job: success, reason: null },
		{ run, job: { ...success, conclusion: "cancelled" }, reason: "run-cancelled" },
		{ run, job: { ...success, conclusion: "skipped" }, reason: "run-cancelled" },
		{ run, job: { ...success, head_sha: "c".repeat(40) }, reason: "run-cancelled" },
		{ run, job: { ...success, started_at: "2026-10-08T01:00:10Z" }, reason: "run-cancelled" },
		{ run: { ...run, conclusion: "skipped" }, job: success, reason: "run-skipped" },
		{ run: { ...run, run_started_at: null }, job: success, reason: "missing-boundary" },
		{ run: { ...run, run_started_at: "not-a-timestamp" }, job: success, reason: "invalid-timestamp" },
		{ run: { ...run, run_started_at: "2026-10-08T00:59:00Z" }, job: success, reason: "reversed-boundaries" },
	];
	const observed = cases.map(({ run, job }, index) => {
		const id = run.id + index;
		return recordCiSnapshot(root, laneId, 1, { ...run, id }, [{ ...job, run_id: id }]).at(-1);
	});
	const scope = [{ ...snapshots[0], obs: { ...snapshots[0].obs,
		pr: { ...snapshots[0].obs.pr, ciRuns: [{ ...snapshots[0].obs.pr.ciRuns[0], conclusion: "cancelled" }] } } }];

	const { ciTimings } = retrospectiveEvidence(root, laneId, scope);
	const [started, cancelledJob] = ciTimings;

	assert.equal(started.runQueue.elapsedMs, 20000);
	assert.deepEqual([started.conclusion, started.elapsedMs, started.runQueue.startedAt, started.runQueue.completedAt],
		["cancelled", 180000, run.created_at, run.run_started_at]);
	assert.deepEqual(ciTimings.map(({ runQueue }) => [runQueue.elapsedMs, runQueue.reason]),
		cases.map(({ reason }) => [reason === null ? 20000 : null, reason]));
	assert.deepEqual([cancelledJob.jobs[0].execution.elapsedMs, cancelledJob.jobs[0].execution.reason],
		[null, "job-cancelled"]);
	const request = retrospectiveRequest(root, laneId, scope);
	const saved = recordRetrospective(root, request, report(request, observed[0].eventId));
	assert.deepEqual(JSON.parse(readFileSync(saved.report, "utf8")).ciTimings, ciTimings);
	assert.match(readFileSync(saved.markdown, "utf8"), /run-queue: 20000 ms .*2026-10-08T01:00:00Z.*2026-10-08T01:00:20Z/u);
});

test("#4286 cancelled initial queue retains a corroborated in-progress start", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "cancelled", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "cancelled"), head_sha: head, name: "Verify", steps: [] };
	const progressing = { ...job, status: "in_progress", conclusion: null, completed_at: null };
	const observed = { ...run, status: "in_progress", conclusion: null };
	recordCiSnapshot(root, laneId, 1, observed, [progressing]);
	const final = recordCiSnapshot(root, laneId, 1, run, [job]).at(-1);
	for (const [offset, priorJob] of [
		[1, null],
		[2, { ...progressing, head_sha: "c".repeat(40) }],
		[3, { ...progressing, started_at: "2026-10-08T01:00:10Z" }],
		[4, { ...progressing, status: "queued" }],
	]) {
		const id = run.id + offset;
		if (priorJob) {
			recordCiSnapshot(root, laneId, 1, { ...observed, id }, [{ ...priorJob, run_id: id }]);
		}
		recordCiSnapshot(root, laneId, 1, { ...run, id }, [{ ...job, run_id: id }]);
	}
	const scope = structuredClone(snapshots);
	scope[0].obs.pr.ciRuns[0].conclusion = "cancelled";

	const { ciTimings } = retrospectiveEvidence(root, laneId, scope);
	const [corroborated, ...unproven] = ciTimings;

	assert.equal(corroborated.runQueue.elapsedMs, 20000);
	assert.deepEqual([corroborated.conclusion, corroborated.runQueue.reason, corroborated.jobs[0].execution.reason],
		["cancelled", null, "job-cancelled"]);
	assert.deepEqual(unproven.map(({ runQueue }) => [runQueue.elapsedMs, runQueue.reason]),
		Array.from({ length: 4 }, () => [null, "run-cancelled"]));
	const request = retrospectiveRequest(root, laneId, scope);
	const saved = recordRetrospective(root, request, report(request, final.eventId));
	assert.deepEqual(JSON.parse(readFileSync(saved.report, "utf8")).ciTimings, ciTimings);
	assert.match(readFileSync(saved.markdown, "utf8"),
		/run-queue: 20000 ms .*2026-10-08T01:00:00Z.*2026-10-08T01:00:20Z/u);
});

test("#4286 conflicting queue starts preserve creation-to-completion elapsed", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:25Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [] };
	const earlier = { ...run, status: "in_progress", conclusion: null, run_started_at: "2026-10-08T01:00:20Z" };
	recordCiSnapshot(root, laneId, 1, earlier, [job]);
	const [final] = recordCiSnapshot(root, laneId, 1, run, [job]);
	for (const [offset, attempt, changes] of [
		[1, 1, { created_at: "2026-10-08T01:00:01Z", run_started_at: run.run_started_at }],
		[2, 2, {}],
		[3, 1, { run_started_at: "2026-10-08T01:04:00Z" }],
	]) {
		const id = run.id + offset;
		const attributed = { ...job, run_id: id, run_attempt: attempt };
		recordCiSnapshot(root, laneId, 1, { ...earlier, id, run_attempt: attempt, ...changes }, [attributed]);
		recordCiSnapshot(root, laneId, 1, { ...run, id, run_attempt: attempt }, [attributed]);
	}
	const scope = structuredClone(snapshots);
	scope[0].obs.pr.ciRuns[0].conclusion = "success";

	const { ciTimings } = retrospectiveEvidence(root, laneId, scope);
	const [initial, creationConflict, retryStartConflict, invalidCompletion] = ciTimings;

	assert.equal(initial.elapsedMs, 180000);
	assert.deepEqual([initial.elapsedScope, initial.elapsedStartedAt, initial.elapsedCompletedAt, initial.elapsedCompletedJobIds, initial.elapsedReason],
		["initial-run-including-queue", run.created_at, "2026-10-08T01:03:00.000Z", [31], null]);
	assert.deepEqual([initial.runQueue.elapsedMs, initial.runQueue.reason], [null, "conflicting-attempt-timing"]);
	assert.deepEqual([creationConflict, retryStartConflict, invalidCompletion].map(({ elapsedMs, elapsedReason }) =>
		[elapsedMs, elapsedReason]), [[null, "conflicting-attempt-timing"], [null, "conflicting-attempt-timing"], [null, "job-completion-unobserved"]]);
	const request = retrospectiveRequest(root, laneId, scope);
	const saved = recordRetrospective(root, request, report(request, final.eventId));
	assert.deepEqual(JSON.parse(readFileSync(saved.report, "utf8")).ciTimings, ciTimings);
	assert.match(readFileSync(saved.markdown, "utf8"),
		/initial-run-including-queue: 180000 ms .*github-job\.completed_at: 31[^\n]*\n  - run-queue: unknown \(conflicting-attempt-timing\)/u);
});

test("#4286 fifth fix-back retains preceding boundary conflicts through final snapshots", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const step = { number: 1, name: "Require every planned capability and job result",
		status: "completed", conclusion: "success",
		started_at: "2026-10-08T01:02:30Z", completed_at: "2026-10-08T01:02:45Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify",
		queued_at: "2026-10-08T01:00:50Z", steps: [step] };
	const progressing = { ...job, id: 32, status: "in_progress", conclusion: null,
		completed_at: null, steps: [] };
	recordCiSnapshot(root, laneId, 1, { ...run, status: "in_progress", conclusion: null }, [job, progressing]);
	const final = { ...job, completed_at: "2026-10-08T01:04:00Z", queued_at: null, steps: [] };
	const finished = { ...progressing, status: "completed", conclusion: "success",
		completed_at: "2026-10-08T01:05:00Z" };
	recordCiSnapshot(root, laneId, 1, run, [final, finished]);
	const additiveRun = { ...run, id: run.id + 1 };
	recordCiSnapshot(root, laneId, 1, additiveRun, [{ ...job, run_id: additiveRun.id }]);
	recordCiSnapshot(root, laneId, 1, additiveRun, [{ ...job, run_id: additiveRun.id, queued_at: null,
		started_at: "2026-10-08T01:01:00.000Z", steps: [{ ...step, completed_at: "2026-10-08T01:02:50Z" }] }]);

	const [timing, additive] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;
	const [conflicted, progressed] = timing.jobs;

	assert.deepEqual([conflicted.execution.elapsedMs, conflicted.execution.reason], [null, "conflicting-attempt-timing"]);
	assert.equal(timing.elapsedMs, null);
	assert.equal(timing.runQueue.elapsedMs, 20000);
	assert.equal(conflicted.queue.elapsedMs, 10000);
	assert.equal(conflicted.steps[0].timing.elapsedMs, 15000);
	assert.equal(progressed.execution.elapsedMs, 240000);
	const [additiveJob] = additive.jobs;
	assert.deepEqual([additive.elapsedMs, additiveJob.execution.elapsedMs, additiveJob.queue.elapsedMs],
		[180000, 120000, 10000]);
	assert.deepEqual([additiveJob.steps[0].timing.elapsedMs, additiveJob.steps[0].timing.reason],
		[null, "conflicting-attempt-timing"]);
});

test("#4286 start-only job conflict preserves independent sibling completion", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify 31", steps: [] };
	const changedStart = { ...job, started_at: "2026-10-08T01:01:10Z" };
	const sibling = { ...job, id: 32, name: "Verify 32", started_at: "2026-10-08T01:02:00Z",
		completed_at: "2026-10-08T01:04:00Z" };
	const scope = [{ ...snapshots[0], obs: { ...snapshots[0].obs, pr: { ...snapshots[0].obs.pr,
		ciRuns: [{ ...snapshots[0].obs.pr.ciRuns[0], conclusion: "success" }] } } }];
	recordCiSnapshot(root, laneId, 1, { ...run, status: "in_progress", conclusion: null }, [job]);
	const [final] = recordCiSnapshot(root, laneId, 1, run, [changedStart, sibling]);

	const { ciTimings: [timing] } = retrospectiveEvidence(root, laneId, scope);

	assert.equal(timing.elapsedMs, 240000);
	assert.deepEqual([timing.elapsedScope, timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason],
		["initial-run-including-queue", "2026-10-08T01:04:00.000Z", [32], null]);
	assert.deepEqual(timing.jobs.map(({ execution }) => [execution.elapsedMs, execution.reason]),
		[[null, "conflicting-attempt-timing"], [120000, null]]);
	const request = retrospectiveRequest(root, laneId, scope);
	const saved = recordRetrospective(root, request, report(request, final.eventId));
	assert.deepEqual(JSON.parse(readFileSync(saved.report, "utf8")).ciTimings, [timing]);
	assert.match(readFileSync(saved.markdown, "utf8"), /initial-run-including-queue: 240000 ms .*github-job\.completed_at: 32/u);
});

test("#4286 untrusted job end tied with valid completion preserves elapsed", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), id: 62, conclusion: "success", run_started_at: null };
	const valid = { ...ciJob(1, "success"), run_id: run.id, head_sha: head, name: "Verify 31", steps: [] };
	const tied = { ...valid, id: 32, name: "Verify 32", started_at: "2026-10-08T00:59:00Z" };
	recordCiSnapshot(root, laneId, 1, run, [valid, tied]);

	const [timing] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;

	assert.equal(timing.elapsedMs, 180000);
	assert.deepEqual([timing.elapsedCompletedAt, timing.elapsedCompletedJobIds, timing.elapsedReason],
		["2026-10-08T01:03:00.000Z", [31], null]);
	assert.deepEqual(timing.jobs.map(({ execution }) => [execution.elapsedMs, execution.reason]),
		[[120000, null], [null, "contradictory-boundaries"]]);
});

test("CI timings: split host and plan -> retain lookup, image preparation and Docker integration intervals", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success" };
	const step = (number, name) => ({ number, name, status: "completed", conclusion: "success",
		started_at: `2026-10-08T01:01:${number}0Z`, completed_at: `2026-10-08T01:01:${number}4Z` });
	const job = { ...ciJob(1, "success"), head_sha: head };
	recordCiSnapshot(root, laneId, 1, run, [
		{ ...job, name: "Resolve verification plan", steps: [step(1, "Look up immutable verification image")] },
		{ ...job, id: 32, name: "Host integration", steps: [
			step(1, "Restore verification image"), step(2, "Load cached image"),
			step(3, "Verify the host runner against real Docker fixtures"),
		] },
	]);

	const [timing] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;

	assert.deepEqual(timing.jobs.flatMap(({ steps }) => steps.map(({ timing }) => [timing.scope, timing.elapsedMs])), [
		["environment-preparation-step", 4000],
		["environment-preparation-step", 4000],
		["environment-preparation-step", 4000],
		["verification-host-checks-step", 4000],
	]);
});

test("#4286 fifth fix-back uses an attributable completed step to corroborate cancelled run start", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "cancelled", run_started_at: "2026-10-08T01:00:20Z" };
	const step = { number: 1, name: "Restore immutable verification image",
		status: "completed", conclusion: "success",
		started_at: "2026-10-08T01:01:01Z", completed_at: "2026-10-08T01:01:05Z" };
	const job = { ...ciJob(1, "cancelled"), head_sha: head, name: "Resolve verification plan", steps: [step] };
	const variants = [job, { ...job, steps: [step, step] },
		{ ...job, head_sha: "c".repeat(40) },
		{ ...job, steps: [{ ...step, completed_at: "2026-10-08T01:01:00Z" }] }];
	for (const [index, variant] of variants.entries()) {
		const id = run.id + index;
		recordCiSnapshot(root, laneId, 1, { ...run, id }, [{ ...variant, run_id: id }]);
	}

	const [proven, ...unproven] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;
	const [cancelled] = proven.jobs;

	assert.deepEqual([proven.runQueue.elapsedMs, proven.runQueue.reason], [20000, null]);
	assert.deepEqual([proven.runQueue.startedAt, proven.runQueue.completedAt], [run.created_at, run.run_started_at]);
	assert.deepEqual([cancelled.conclusion, cancelled.execution.elapsedMs, cancelled.execution.reason],
		["cancelled", null, "job-cancelled"]);
	assert.equal(cancelled.steps[0].timing.elapsedMs, 4000);
	assert.deepEqual(unproven.map(({ runQueue }) => runQueue.reason), Array(3).fill("run-cancelled"));
});

test("#4286 fifth fix-back checks the job queue end rather than its beginning against attempt start", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:01:15Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [],
		queued_at: "2026-10-08T01:00:50Z" };
	recordCiSnapshot(root, laneId, 1, run, [job, { ...job, id: 32, started_at: "2026-10-08T01:01:20Z" }]);

	const [{ jobs: [contradictory, valid] }] = retrospectiveEvidence(root, laneId, snapshots).ciTimings;

	assert.deepEqual([contradictory.queue.elapsedMs, contradictory.queue.reason], [null, "contradictory-boundaries"]);
	assert.deepEqual([valid.queue.elapsedMs, valid.queue.reason], [30000, null]);
});

test("#4286 job queue stays unknown when its own completion precedes its start", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [],
		queued_at: "2026-10-08T01:00:50Z", started_at: "2026-10-08T01:01:20Z" };
	const sibling = { ...job, id: 32 };
	const [earlier] = recordCiSnapshot(root, laneId, 1, { ...run, status: "in_progress", conclusion: null }, [
		{ ...job, completed_at: "2026-10-08T01:01:10Z" }, sibling,
	]);
	recordCiSnapshot(root, laneId, 1, run, [{ ...job, completed_at: null }, sibling]);

	const { ciTimings: [attempt], events } = retrospectiveEvidence(root, laneId, snapshots);
	const direct = events.find(({ eventId }) => eventId === earlier.eventId).data.timing.jobs;
	const queueResult = ({ queue }) => [queue.elapsedMs, queue.reason];

	assert.deepEqual([direct, attempt.jobs].map((jobs) => jobs.map(queueResult)), [
		[[null, "contradictory-boundaries"], [30000, null]],
		[[null, "contradictory-boundaries"], [30000, null]],
	]);
});

test("#4286 reconciled elapsed cites supplying events separately from final status", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [] };
	const finalSnapshots = structuredClone(snapshots);
	finalSnapshots[0].obs.pr.ciRuns[0].conclusion = "success";
	const [earlier] = recordCiSnapshot(root, laneId, 1, {
		...run, status: "in_progress", conclusion: null, created_at: null,
	}, [job]);
	const [final] = recordCiSnapshot(root, laneId, 1, run, [{ ...job, completed_at: null }]);

	const evidence = retrospectiveEvidence(root, laneId, finalSnapshots);
	const request = retrospectiveRequest(root, laneId, finalSnapshots);
	const saved = recordRetrospective(root, request, report(request, final.eventId));
	const stored = JSON.parse(readFileSync(saved.report, "utf8"));
	const markdown = readFileSync(saved.markdown, "utf8");

	const provenance = ({ elapsedMs, elapsedEventId, finalStatusEventId, elapsedStartedEventIds, elapsedCompletedEventIds }) =>
		[elapsedMs, elapsedEventId, finalStatusEventId, elapsedStartedEventIds, elapsedCompletedEventIds];
	const expected = [180000, final.eventId, final.eventId, [final.eventId], [earlier.eventId]];
	assert.deepEqual(evidence.ciTimings.map(provenance), [expected]);
	assert.deepEqual(stored.ciTimings.map(provenance), [expected]);
	assert.ok(markdown.split("\n").some((line) => line.includes("initial-run-including-queue: 180000 ms") &&
		line.includes(`start evidence: ${final.eventId}`) && line.includes(`completion evidence: ${earlier.eventId}`)));
	assert.ok(markdown.includes(`Final status evidence: ${final.eventId}`));
});

test("#4286 a skipped poll cannot supply completion for a later successful job", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify", steps: [] };
	const poll = { ...run, status: "in_progress", conclusion: null, created_at: null };
	const skipped = { ...job, conclusion: "skipped", started_at: null };
	const controlRun = { ...run, id: run.id + 1 };
	const controlJob = { ...job, run_id: controlRun.id };
	recordCiSnapshot(root, laneId, 1, poll, [skipped]);
	const [final] = recordCiSnapshot(root, laneId, 1, run, [{ ...job, completed_at: null }]);
	recordCiSnapshot(root, laneId, 1, { ...poll, id: controlRun.id }, [{ ...skipped, run_id: controlRun.id }]);
	const [eligible] = recordCiSnapshot(root, laneId, 1, { ...poll, id: controlRun.id }, [controlJob]);
	const [controlFinal] = recordCiSnapshot(root, laneId, 1, controlRun, [{ ...controlJob, completed_at: null }]);

	const { ciTimings: [missing, observed] } = retrospectiveEvidence(root, laneId, snapshots);

	assert.equal(missing.elapsedMs, null);
	assert.deepEqual([missing.elapsedReason, missing.elapsedCompletedAt, missing.elapsedCompletedJobIds,
		missing.elapsedCompletedEventIds, missing.elapsedEventId, missing.finalStatusEventId],
		["job-completion-unobserved", null, [], [], final.eventId, final.eventId]);
	assert.deepEqual([missing.jobs[0].completedAt, missing.jobs[0].execution.reason], [null, "missing-boundary"]);
	assert.deepEqual([observed.elapsedMs, observed.elapsedCompletedJobIds, observed.elapsedCompletedEventIds,
		observed.elapsedStartedEventIds], [180000, [job.id], [eligible.eventId], [controlFinal.eventId]]);
});

test("#4286 retrospectiveEvidence: skipped step poll stays visible without supplying later step timing", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), conclusion: "success", run_started_at: "2026-10-08T01:00:20Z" };
	const step = { number: 2, name: "Load verification image", status: "completed" };
	const startedAt = "2026-10-08T01:01:20Z";
	const skippedCompletion = "2026-10-08T01:01:30Z";
	const job = { ...ciJob(1, "success"), head_sha: head, name: "Verify task (tooling-1) / tooling-1" };
	const [skipped] = recordCiSnapshot(root, laneId, 1, { ...run, status: "in_progress", conclusion: null }, [
		{ ...job, steps: [{ ...step, conclusion: "skipped", started_at: null, completed_at: skippedCompletion }] },
	]);
	recordCiSnapshot(root, laneId, 1, run, [
		{ ...job, steps: [{ ...step, conclusion: "success", started_at: startedAt, completed_at: null }] },
	]);

	const { ciTimings: [attempt], events } = retrospectiveEvidence(root, laneId, snapshots);

	const [raw] = events.find(({ eventId }) => eventId === skipped.eventId).data.timing.jobs[0].steps;
	assert.deepEqual([raw.conclusion, raw.timing.completedAt], ["skipped", skippedCompletion]);
	const [projected] = attempt.jobs[0].steps;
	assert.equal(projected.timing.elapsedMs, null);
	assert.deepEqual([projected.conclusion, projected.timing.startedAt, projected.timing.completedAt, projected.timing.reason],
		["success", startedAt, null, "missing-boundary"]);
});

test("#4286 fifth fix-back counts a timed-out job completion without measuring its execution", (t) => {
	const root = fixture(t);
	const run = { ...ciRun(), run_started_at: "2026-10-08T01:00:20Z" };
	const success = { ...ciJob(1, "success"), head_sha: head, steps: [] };
	const timedOut = { ...success, id: 32, conclusion: "timed_out", completed_at: "2026-10-08T01:05:00Z" };
	const snapshot = recordCiSnapshot(root, laneId, 1, run, [success, timedOut]).at(-1);

	const { ciTimings: [timing], events } = retrospectiveEvidence(root, laneId, snapshots);
	const [, job] = timing.jobs;

	assert.deepEqual([timing.elapsedMs, timing.elapsedReason, timing.elapsedCompletedAt, timing.elapsedCompletedJobIds],
		[300000, null, "2026-10-08T01:05:00.000Z", [32]]);
	assert.equal(events.find(({ eventId }) => eventId === snapshot.eventId).data.elapsedMs, 300000);
	assert.deepEqual([job.conclusion, job.execution.elapsedMs, job.execution.reason], ["timed_out", null, "job-timed_out"]);
});

test("#4286 retrospective evidence: legacy elapsed observations do not fabricate a timing breakdown", (t) => {
	const root = fixture(t);
	const legacy = recordRetroEvent(root, laneId, 1, "ci", {
		run: { id: 20, attempt: 1, head, workflow: ".github/workflows/ci.yml" },
		status: "completed", conclusion: "failure", complete: true,
		elapsedMs: 180000, elapsedScope: "initial-run-including-queue",
	});

	const evidence = retrospectiveEvidence(root, laneId, snapshots);

	assert.deepEqual(evidence.ciTimings?.map(({ eventIds, elapsedMs, reason }) =>
		[eventIds, elapsedMs, reason]), [[[legacy.eventId], 180000, "legacy-timing-unrecorded"]]);
});

test("normal record automatically retains unsuccessful implementation stage evidence", (t) => {
	const root = fixture(t);
	const path = resolve(root, "lane.json");
	writeFileSync(
		path,
		JSON.stringify({
			version: 4,
			lane_id: laneId,
			base_branch: "main",
			issues: {
				1: {
					issue: 1,
					branch: "issue-1",
					facts: {},
					attempts: {},
					blocker: null,
				},
			},
		}),
	);
	const cli = fileURLToPath(new URL("./lane-v4-cli.mjs", import.meta.url));
	const result = {
		ok: false,
		head_sha: head,
		failed_command: "node --test",
		errors: ["assertion"],
	};
	execFileSync(process.execPath, [
		cli,
		"record",
		"--root",
		root,
		"--lane",
		path,
		"--issue",
		"1",
		"--phase",
		"implement",
		"--result-json",
		JSON.stringify(result),
	]);
	const events = readRetroEvents(root, laneId);
	assert.equal(events.length, 1);
	assert.equal(events[0].kind, "stage");
	assert.deepEqual(events[0].data.result, result);
	assert.equal(
		JSON.parse(readFileSync(path)).issues[1].attempts.implement,
		1,
	);
	assert.equal(
		Object.hasOwn(JSON.parse(readFileSync(path)), "retrospective"),
		false,
	);
	const stageBytes = readFileSync(resolve(root, events[0].path));
	const lane = JSON.parse(readFileSync(path));
	lane.issues[1].blocker = { type: "attempts-exhausted", phase: "implement" };
	writeFileSync(path, JSON.stringify(lane));

	execFileSync(process.execPath, [
		cli, "clear-blocker", "--root", root, "--lane", path,
		"--issue", "1", "--phase", "implement",
	]);

	assert.deepEqual(readFileSync(resolve(root, events[0].path)), stageBytes);
	const retained = readRetroEvents(root, laneId);
	assert.equal(retained.length, 2);
	const { operation_id, ...cleared } = retained.find((event) => event.kind === "incident").data;
	assert.match(operation_id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
	assert.deepEqual(cleared, {
		action: "clear-blocker", phase: "implement",
		blocker: { type: "attempts-exhausted", phase: "implement" },
	});
});

test("CI collector queries each run attempt separately and reuses completed observations", (t) => {
	const root = fixture(t);
	const lane = { lane_id: laneId, issues: { 1: { branch: "issue-1" } } };
	const queried = [];
	const query = (_root, _command, args) => {
		const path = args.at(-1);
		queried.push(path);
		if (path.includes("/actions/runs?")) {
			return JSON.stringify([{
				total_count: 1,
				workflow_runs: [ciRun(2)],
			}]);
		}
		if (path.endsWith("/attempts/1")) return JSON.stringify(ciRun());
		const attempt = path.includes("/attempts/1/jobs") ? 1 : 2;
		return JSON.stringify([{ total_count: 1, jobs: [ciJob(attempt)] }]);
	};
	captureRetroCi(root, lane, 1, query);
	assert.ok(queried.some((path) => path.includes("/attempts/1/jobs")));
	assert.ok(queried.some((path) => path.includes("/attempts/2/jobs")));
	assert.equal(
		retrospectiveEvidence(root, laneId, snapshots).ciFailurePatterns[0]
			.failures,
		2,
	);
	queried.length = 0;
	captureRetroCi(root, lane, 1, query);
	assert.equal(queried.length, 1);
});

test("#4286 CI collector: foreign historical attempt -> evidence gap instead of attribution", (t) => {
	const root = fixture(t);
	const lane = { lane_id: laneId, issues: { 1: { branch: "issue-1" } } };
	captureRetroCi(root, lane, 1, (_root, _cmd, args) => {
		const path = args.at(-1);
		if (path.includes("/runs?")) return JSON.stringify([{ total_count: 1, workflow_runs: [ciRun(2)] }]);
		if (path.endsWith("/attempts/1")) return JSON.stringify({ ...ciRun(), head_sha: "c".repeat(40) });
		const job = path.includes("/attempts/1/jobs") ? ciJob() : ciJob(2);
		return JSON.stringify([{ total_count: 1, jobs: [job] }]);
	});

	const evidence = retrospectiveEvidence(root, laneId, snapshots);
	assert.deepEqual(evidence.ciTimings.map(({ run }) => [run.attempt, run.head]), [[2, head]]);
	assert.deepEqual(evidence.events.filter(({ kind }) => kind === "gap").map(({ data }) => data.code),
		["ci-attempt-identity-mismatch:20:1"]);
});

test("unavailable or incomplete CI evidence is retained as a gap without altering lane authority", (t) => {
	const root = fixture(t);
	const lane = {
		lane_id: laneId,
		issues: { 1: { branch: "issue-1", approvals: { merge: false } } },
	};
	const before = structuredClone(lane);
	captureRetroCi(root, lane, 1, () => null);
	assert.deepEqual(lane, before);
	assert.equal(readRetroEvents(root, laneId)[0].kind, "gap");
	const report = retrospectiveEvidence(root, laneId, snapshots);
	assert.equal(report.ciObservationGaps[0].data.code, 'ci-run-history-unavailable');
	assert.equal(report.ciIncidents.length, 0);
	captureRetroCi(root, lane, 1, (_root, _command, args) =>
		JSON.stringify([
			args.at(-1).includes("/actions/runs?")
				? { total_count: 1, workflow_runs: [ciRun()] }
				: { total_count: 2, jobs: [ciJob()] },
		]));
	assert.equal(
		readRetroEvents(root, laneId).filter((event) => event.kind === "gap")
			.length,
		2,
	);
	assert.equal(
		retrospectiveEvidence(root, laneId, snapshots).ciFailurePatterns.length,
		0,
	);
});

test('CI triage: pair retries only within the same SHA and keep aggregate evidence without a second failure', t => {
	const root = fixture(t);
	const jobs = [ciJob(), { ...ciJob(), id: 44, name: 'Verify' }, { ...ciJob(1, 'cancelled'), id: 45, name: 'sibling' }];
	recordCiSnapshot(root, laneId, 1, ciRun(), jobs);
	recordCiSnapshot(root, laneId, 1, ciRun(), jobs);
	recordCiSnapshot(root, laneId, 1, { ...ciRun(2), head_sha: 'd'.repeat(40), conclusion: 'success' }, [ciJob(2, 'success')]);
	const evidence = () => retrospectiveEvidence(root, laneId, snapshots);
	const first = evidence().ciIncidents[0];
	assert.equal(first.laterSuccess, null);
	assert.deepEqual(first.jobs.map(job => [job.id, job.kind]), [[31, 'needs-log-review']]);
	assert.equal(first.aggregateEventIds.length, 1);
	assert.equal(first.cancelledEventIds.length, 1);
	assert.deepEqual(evidence().ciFailurePatterns.map(row => [row.job, row.failures]), [['tooling-1', 1], ['sibling', 0]]);
	recordCiSnapshot(root, laneId, 1, { ...ciRun(3), conclusion: 'success' }, [ciJob(3, 'success')]);
	assert.equal(evidence().ciIncidents[0].laterSuccess.attempt, 3);
});

test('CI triage: a standalone Verify failure is not hidden, and cancellation is not a root cause', t => {
	const root = fixture(t);
	recordCiSnapshot(root, laneId, 1, ciRun(), [{ ...ciJob(1, 'timed_out'), name: 'Verify' }]);
	const report = retrospectiveEvidence(root, laneId, snapshots);
	assert.equal(report.ciIncidents[0].jobs[0].kind, 'timeout');
	assert.equal(report.ciFailurePatterns[0].failures, 1);
});

test('pre-cleanup inventory retains terminal proof after source removal and never estimates missing durations', t => {
	const root = fixture(t);
	const file = writeAttemptStart(root);
	captureTaskAttempt(root, file, 137);
	captureTaskAttempt(root, file, 137);
	captureTaskAttempt(root, file, undefined, { run_start_epoch: 2, notification: { run_epoch: 2 }, status: 'running', terminal_at: null });
	rmSync(file);
	rmSync(resolve(root, 'task.json'));
	const [one, two] = captureInventory(root, laneId, [1, 2]).issues;
	assert.equal(one.attempts.length, 2);
	assert.equal(one.attempts[0].elapsedMs, 137);
	assert.equal(one.attempts[0].terminalObservations[0].status, 'completed');
	assert.equal(one.attempts[1].elapsedMs, null);
	assert.ok(one.missing.some(item => item.code === 'terminal-unobserved' && item.epoch === 2));
	assert.deepEqual(two.missing, [{ code: 'dispatch-unobserved' }]);
});
