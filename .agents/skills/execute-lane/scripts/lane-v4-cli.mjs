#!/usr/bin/env node
// execute-lane v4 CLI: observation + lane file IO around the pure engine.
//
// Commands:
//   init            --root . --lane-id <id> --issue <n> [--issue <n> ...] [--preflight-overlap]
//   add-issue       --root . --lane <path> --issue <n> --reason <reason>
//   plan            --root . --lane <path> --issue <n>
//   environment     --root . --lane <path> --issue <n> --prepare [--frozen-install <head-sha>]
//   isolate-fix-back --root . --lane <path> --issue <n> --assignment-file <wrapper> --bwrap <path> --isolation-decision <path>
//   plan-all        --root . --lane <path> [--with-retro]
//   dispatch-budget --root . --lane <path> --action status|reserve|cooldown|release [--value <json>]
//   watch           --root . --lane <path> [--interval 60] [--once] [--stall-after 15]
//   record          --root . --lane <path> --issue <n> --phase <p> --result-json <json>
//   record-review-preparation-blocker --root . --lane <path> --issue <n> --value <json>
//   set-fact        --root . --lane <path> --issue <n> --kind local-checks|local-ci-waiver|review --head <sha> --value <json>
//   set-fact        --root . --lane <path> --issue <n> --kind preflight --value <json>
//   approve-merge   --root . --lane <path> --issue <n>
//   approve-cleanup --root . --lane <path> --issue <n>
//   clear-blocker   --root . --lane <path> --issue <n> --phase <p>
//   retro-record    --root . --lane <path> --issue <n> --kind review|implementer|incident|stage-lifecycle --value <json>
//   retro-ci        --root . --lane <path> --issue <n>
//   retro-plan      --root . --lane <path>
//   retro-evidence  --root . --lane <path>
//   retro-report    --root . --lane <path> --value <json>
//
// The lane file stores intent (attempts, approvals, blockers) and
// head-bound review/local-CI facts plus a head-independent preflight contract.
// Everything else is observed live from git and GitHub on every plan call:
// no session identity or event journal. Head movement invalidates reviews and
// local checks, not the issue/base-bound preflight.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
	buildVerificationPlan,
	manifestPath,
	readVerificationManifest,
	receiptMatchesPlan,
	validateReceipt,
	validateReceiptEvidence,
} from "../../../../tooling/ci/local-verification.mjs";
import { loadWorkspaceEnvironmentLock } from "../../../../tooling/ci/verification-environment.mjs";
import { collectIdentity } from "../../../../tooling/ci/verify-local.mjs";
import { productionInputClassifier } from "../../../../tooling/governance/package-production-inputs.mjs";
import { assertContract, assertPredictedConflicts } from "../../../workflow-contracts/contracts.mjs";
import { executionLaneDirectory, legacyExecutionLaneDirectory } from "../../../workflow-contracts/lane-storage.mjs";
import {
	evaluatePreflight,
	isRetentionProsePath,
	issueDigest,
	validatePreflight,
} from "../../issue-preflight/scripts/contracts.mjs";
import {
	readRetroEvents,
	recordCiSnapshot,
	recordRetroEvent,
	recordRetrospective,
	captureInventory,
	retrospectiveEvidence,
	retrospectiveRequest,
} from "../../retrospective-lane/scripts/retro.mjs";
import {
	buildReviewFact,
	retentionFreshAxes,
	validateReviewFact,
} from "../../review-head/scripts/contracts.mjs";
import { coordinateGeneratedIntegration, coordinatePreflightOverlap, externalOverlapObservation, overlapPreflightStatus,
	reviewReadinessState, sameSnapshotRepository, validateGeneratedIntegration, validateStageMeasurements } from "./generated-integration.mjs";
import { observeKnownBaseline, validateKnownBaseline } from "./known-baseline.mjs";
import { assertAgentIdentity, dispatchFor, DispatchPreparationError, readRegisteredAgents, validateDispatchTarget, validateUnavailableTarget } from "./dispatch-targets.mjs";
import { initialLanePath } from "./execution-lane-path.mjs";
import { dispatchBudget } from "./dispatch-budget.mjs";
import { captureFrozenInstall, ensureCheckout, ensureEnvironment, executeWithEnvironment, executionPrefix,
	isRecoveryProbe, requirements, stageGuide, validateEnvironmentCheckout } from "./lane-environment.mjs";
import { checkpoint, matchesCheckpoint, scopedCheckpointFiles } from "./lane-checkpoint.mjs";
import { adjustLane, adjustmentDecision, adjustments, paused } from "./lane-adjustment.mjs";
import { awaitDispatchRegistration, assertRecoveryLead, checkReleaseHosts, checkUnstartedPredecessor, managedStep, observeImplementProcesses, observeInterruptedFixBack, pendingReviewAxes, recoveryLeadSource, recoveryStep, verificationOrder, verifyReviewerDelivery, waitResumeRelease, WorkflowPreparationError } from "./workflow-preparation.mjs";
import { RECOVERY_BUDGET_MS } from "./retry-budget.mjs";
import { discoverVerification } from "./verification-run.mjs";
import { fingerprint, readJson } from "./verification-run-inputs.mjs";
import { isolatedLane, observeIsolationDecision, prepareIsolatedFixBack } from "./isolated-fix-back.mjs";
import { managedMarker, managedRoots, serveManaged } from "./managed-execution.mjs";
import { attemptPreflight, recoveryProducer } from "./workflow-preparation.mjs";
import { cleanupRemote } from "./cleanup-remote.mjs";
import { pullRequestFiles } from "./generated-integration.mjs";
import { assertIssueOwnership } from "./issue-ownership.mjs";
import { beginIndependentAttempt, guardIndependentAttempt, inspectIndependentAttemptSource,
	requireIndependentAdmission, requireIndependentDispatch, requireIndependentPreflight } from "./independent-attempt.mjs";
import { attemptObservation, readLeadInput } from "./attempt-observation.mjs";
import { addedIssueRepository, githubApiArgs, githubObjectUrlMatches, matchesRootRepository,
	newLaneIssue, nextAdditionSequence, observeIssueAddition, observeLaneRepositories, parseMembershipArgs } from "./lane-membership.mjs";
import {
	applyChildResult,
	beginRetryRecovery, clearRetryBudget, finishInterruptedRecovery, RETRY_BUDGET_VERSION,
	validateRetryBudgetMarker, withRetryDecision,
	decideNext,
	isValidLocalCiWaiver,
	localCheckBinding,
	summarizeTransitions,
	trackStalls,
	validateRetryPolicy,
} from "./lane-v4.mjs";

const { DatabaseSync } = await (async () => {
	const emitWarning = process.emitWarning;
	try {
		// Intercept before SQLite schedules its warning, without changing other diagnostics.
		process.emitWarning = function (warning, ...args) {
			const message = warning instanceof Error ? warning.message : warning;
			const type = warning instanceof Error
				? warning.name
				: typeof args[0] === "string" ? args[0] : args[0]?.type;
			if (
				type === "ExperimentalWarning" &&
				message === "SQLite is an experimental feature and might change at any time"
			) return;
			return Reflect.apply(emitWarning, this, [warning, ...args]);
		};
		return await import("node:sqlite");
	} finally {
		process.emitWarning = emitWarning;
	}
})();

const arg = (args, flag, fallback) => {
	const i = args.indexOf(flag);
	if (i === -1 || args[i + 1] === undefined) {
		if (fallback !== undefined) return fallback;
		throw new TypeError(`missing ${flag}`);
	}
	return args[i + 1];
};

const retroInput = (root, args) => {
	const file = args.includes("--value-file");
	if (file === args.includes("--value")) {
		throw new TypeError(
			"Provide exactly one retrospective value or value file",
		);
	}
	return JSON.parse(
		file
			? readFileSync(resolve(root, arg(args, "--value-file")), "utf8")
			: arg(args, "--value"),
	);
};

const nodeGateFailure = "original-node-gate-failed";

const parseReviewPreparationBlocker = (args) => {
	const required = new Set(["--lane", "--issue", "--value"]);
	const remaining = new Set([...required, "--root", "--ownership-file"]);
	for (let i = 0; i < args.length; i += 2) {
		if (!remaining.delete(args[i]) || !args[i + 1] || args[i + 1].startsWith("--")) {
			throw new TypeError("Invalid review-preparation blocker arguments");
		}
		required.delete(args[i]);
	}
	const issue = arg(args, "--issue", "");
	if (required.size || !/^[1-9][0-9]*$/u.test(issue) || !Number.isSafeInteger(Number(issue))) {
		throw new TypeError("Invalid review-preparation blocker arguments");
	}
	const input = JSON.parse(arg(args, "--value"));
	const fields = ["reason", "fix_back_eligible", "head_sha", "policy_sha256", "sequence"];
	const nodeFailure = input?.reason === nodeGateFailure;
	if (nodeFailure) fields.push("run_id", "tree_sha", "contract_sha256");
	if (!input || typeof input !== "object" || Object.keys(input).length !== fields.length ||
		!fields.every(field => Object.hasOwn(input, field)) ||
		(!nodeFailure && (input.reason !== "prior-head-red-unavailable" || args.includes("--ownership-file"))) ||
		(nodeFailure && (typeof input.run_id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(input.run_id) ||
			typeof input.tree_sha !== "string" || !/^[a-f0-9]{40}$/u.test(input.tree_sha) ||
			typeof input.contract_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(input.contract_sha256))) ||
		input.fix_back_eligible !== false ||
		typeof input.head_sha !== "string" || !/^[a-f0-9]{40}$/u.test(input.head_sha) ||
		typeof input.policy_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(input.policy_sha256) ||
		!Number.isSafeInteger(input.sequence) || input.sequence < 1) {
		throw new TypeError("Invalid review-preparation blocker input");
	}
	return { type: "input-preparation", phase: "review", ...input };
};

const originalNodeClose = (obs, status) => {
	const { hasOriginalSuite } = verificationOrder(obs.preflight, obs.changedFiles);
	if (!hasOriginalSuite) {
		throw new TypeError("Review requires a declared original pnpm test:node gate");
	}
	const contract_sha256 = obs.preflight.sha256;
	const head_sha = obs.headSha;
	// Select the latest execution, never a caller-picked failure behind a pending run or PASS.
	const close = discoverVerification({ worktree: obs.worktree, head_sha, contract_sha256 });
	if (close.status !== status || close.observation !== "recorded-command-close") {
		throw new TypeError(`Expected a verified ${status} original Node command close`);
	}
	const { identity } = readJson(resolve(close.run_directory, "request.json"));
	const tree_sha = run(obs.worktree, "git", ["rev-parse", `${head_sha}^{tree}`]);
	if (!tree_sha || fingerprint(identity) !== close.key || identity.tree_sha !== tree_sha) {
		throw new TypeError("Original Node command does not match the current tree");
	}
	return { head_sha, tree_sha, contract_sha256, run_id: close.id, receipt_sha256: close.evidence.receipt.sha256,
		exit_code: close.exit_code, finished_at: close.finished_at };
};

const run = (cwd, cmd, cmdArgs, trim = true) => {
	try {
		const output = execFileSync(cmd, cmdArgs, {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, GH_PAGER: "cat" },
		});
		return trim ? output.trim() : output;
	} catch {
		return null;
	}
};

const registeredDispatch = (root, dispatch) => {
	validateDispatchTarget(dispatch, readRegisteredAgents(root));
};

/** Supplementary incident capture never supplies execution or merge approval. */
export const captureRetroCi = (root, lane, issue, query = run) => {
	const entry = issueEntry(lane, issue);
	const repository = addedIssueRepository(entry);
	const recorded = [];
	const gap = (code) => {
		recorded.push(recordRetroEvent(root, lane.lane_id, issue, "gap", {
			source: "GitHub Actions",
			code,
			branch: entry.branch,
			...(repository ? { repository } : {}),
		}));
	};
	if (repository && !matchesRootRepository(root, repository)) {
		gap("repository-origin-mismatch");
		return recorded;
	}
	const api = (flags, path) => query(root, "gh", githubApiArgs(repository, flags, path));
	const output = api(["--paginate", "--slurp"],
		`actions/runs?branch=${encodeURIComponent(entry.branch)}&event=pull_request&per_page=100`);
	if (output === null) {
		gap("ci-run-history-unavailable");
		return recorded;
	}
	const pages = JSON.parse(output);
	if (
		!Array.isArray(pages) ||
		pages.some((page) => !Array.isArray(page.workflow_runs))
	) {
		throw new TypeError("Invalid GitHub CI history response");
	}
	const known = new Set(
		readRetroEvents(root, lane.lane_id)
			.filter((event) =>
				event.issue === issue && event.kind === "ci" &&
				Object.hasOwn(event.data, "conclusion") && event.data.complete === true &&
				event.data.run.repository === repository
			)
			.map(({ data: { run } }) => `${run.id}:${run.attempt}:${run.head}:${run.workflow}`),
	);
	if (
		pages[0]?.total_count !==
			pages.flatMap((page) => page.workflow_runs).length
	) {
		gap("ci-run-history-incomplete");
	}
	for (const latest of pages.flatMap((page) => page.workflow_runs)) {
		if (
			!Number.isSafeInteger(latest.run_attempt) || latest.run_attempt < 1
		) {
			throw new TypeError("Missing GitHub run attempt");
		}
		for (let attempt = 1; attempt <= latest.run_attempt; attempt++) {
			if (known.has(`${latest.id}:${attempt}:${latest.head_sha}:${latest.path}`)) continue;
			const attemptJson = attempt === latest.run_attempt
				? null
				: api([], `actions/runs/${latest.id}/attempts/${attempt}`);
			if (attempt !== latest.run_attempt && attemptJson === null) {
				gap(`ci-attempt-unavailable:${latest.id}:${attempt}`);
				continue;
			}
			const current = attempt === latest.run_attempt
				? latest
				: JSON.parse(attemptJson);
			if (current?.id !== latest.id || current.run_attempt !== attempt ||
				current.head_sha !== latest.head_sha || current.path !== latest.path) {
				gap(`ci-attempt-identity-mismatch:${latest.id}:${attempt}`);
				continue;
			}
			const jobsJson = api(["--paginate", "--slurp"],
				`actions/runs/${latest.id}/attempts/${attempt}/jobs?per_page=100`);
			if (jobsJson === null) {
				gap(`ci-jobs-unavailable:${latest.id}:${attempt}`);
				continue;
			}
			const jobPages = JSON.parse(jobsJson);
			if (
				!Array.isArray(jobPages) ||
				jobPages.some((page) => !Array.isArray(page.jobs))
			) {
				throw new TypeError("Invalid GitHub CI jobs response");
			}
			const jobs = jobPages.flatMap((page) => page.jobs);
			if (jobPages[0]?.total_count !== jobs.length) {
				gap(`ci-jobs-incomplete:${latest.id}:${attempt}`);
				continue;
			}
			recorded.push(
				...recordCiSnapshot(root, lane.lane_id, issue, current, jobs, repository),
			);
		}
	}
	return recorded;
};

const validateOverlapMarker = (lane) => {
	if (Object.hasOwn(lane, "preflight_overlap") && lane.preflight_overlap !== 1) {
		throw new TypeError("preflight_overlap must equal 1 when present");
	}
	return lane;
};
class ReviewReadinessError extends TypeError {
	constructor(issue, field, reason) {
		super(`Issue ${issue} ${field}: ${reason}`);
		this.name = "ReviewReadinessError";
		this.code = "invalid-review-readiness";
		this.issue = Number(issue);
		this.field = field;
	}
}

const loadLane = (path) => {
	const lane = JSON.parse(readFileSync(path, "utf8"));
	if (lane?.version !== 4) {
		throw new TypeError(`--lane requires v4 execution state: ${path}`);
	}
	validateOverlapMarker(lane);
	validateRetryBudgetMarker(lane.retry_budget);
	if (lane.preflight_overlap !== 1) return lane;
	return validateReadiness(lane);
};
const validateReadiness = (lane) => {
	for (const [issue, entry] of Object.entries(lane.issues)) {
		if (!entry.facts || !Object.hasOwn(entry.facts, "review-readiness")) continue;
		const fact = entry.facts["review-readiness"];
		const prefix = "facts.review-readiness";
		for (const [record, keys, field] of [
			[fact, ["head", "value"], prefix],
			[fact?.value, ["policy_sha256", "sequence", "active"], `${prefix}.value`],
		]) {
			if (record === null || typeof record !== "object" || Array.isArray(record)) {
				throw new ReviewReadinessError(issue, field, "must be an object");
			}
			const unknown = Object.keys(record).find(key => !keys.includes(key));
			if (unknown !== undefined) throw new ReviewReadinessError(issue, `${field}.${unknown}`, "unknown field");
			const missing = keys.find(key => !Object.hasOwn(record, key));
			if (missing !== undefined) throw new ReviewReadinessError(issue, `${field}.${missing}`, "is required");
		}
		if (typeof fact.head !== "string" || !/^[a-f0-9]{40}$/u.test(fact.head)) {
			throw new ReviewReadinessError(issue, `${prefix}.head`, "must be a lowercase Git SHA");
		}
		if (typeof fact.value.policy_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(fact.value.policy_sha256)) {
			throw new ReviewReadinessError(issue, `${prefix}.value.policy_sha256`, "must be a lowercase SHA-256 digest");
		}
		if (!Number.isSafeInteger(fact.value.sequence) || fact.value.sequence < 1) {
			throw new ReviewReadinessError(issue, `${prefix}.value.sequence`, "must be a positive safe integer");
		}
		if (typeof fact.value.active !== "boolean") {
			throw new ReviewReadinessError(issue, `${prefix}.value.active`, "must be a boolean");
		}
	}
	return lane;
};

// This boundary reads other ledgers without entering their observation, lock,
// migration, readiness or save paths. Every failure stays supplementary.
// Only repository identity is process-local; overlap data is never cached.
const externalOverlapCandidates = (root, lanePath, lane, snapshots, { repository, laneRepositories, cache }) => {
	const candidates = { laneMatches: [], prMatches: [], unknowns: [] };
	const unknown = (source, subject, code) => candidates.unknowns.push({ source, subject, code });
	if (repository === null) {
		unknown("repository", "default", "identity-unavailable");
		return candidates;
	}
	const ownRows = snapshots.filter(row => row.obs.effectiveRepository === repository);
	const mismatched = ownRows.flatMap(row => row.obs.observationFailures)
		.find(failure => failure?.source === "repository" && failure.code === "origin-mismatch");
	if (mismatched) {
		unknown(mismatched.source, mismatched.subject, mismatched.code);
		return candidates;
	}
	const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
	const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/u.test(value);
	const external = [];
	const entries = [executionLaneDirectory, legacyExecutionLaneDirectory].flatMap(relativeDirectory => {
		const directory = resolve(root, relativeDirectory);
		try {
			if (realpathSync(directory) !== resolve(realpathSync(root), relativeDirectory)) {
				unknown("lane-directory", directory, "outside-boundary");
				return [];
			}
			return readdirSync(directory).filter(name => name.endsWith(".json")).sort()
				.map(name => ({ name, directory, relativeDirectory }));
		} catch (error) {
			if (error.code !== "ENOENT") unknown("lane-directory", directory, "enumeration-failed");
			return [];
		}
	});
	for (const { name, directory, relativeDirectory } of entries) {
		const path = resolve(directory, name);
		if (path === lanePath) continue;
		let other;
		try {
			const target = realpathSync(path);
			if (!target.startsWith(`${realpathSync(directory)}${sep}`)) {
				unknown("lane", name, "outside-boundary");
				continue;
			}
			other = JSON.parse(readFileSync(target, "utf8"));
			if (relativeDirectory === executionLaneDirectory && other?.version === 2) {
				assertContract("lane-ledger-v2", other);
				continue;
			}
			if (other?.version !== 4) {
				unknown("lane", name, "unsupported-version");
				continue;
			}
			if (other.lane_id === lane.lane_id) continue;
			validateOverlapMarker(other);
			if (!record(other) || typeof other.lane_id !== "string" || !other.lane_id ||
				typeof other.base_branch !== "string" || !other.base_branch ||
				!record(other.issues) || !Object.keys(other.issues).length) {
				unknown("lane", name, "invalid-structure");
				continue;
			}
			validateReadiness(other);
		} catch (error) {
			unknown("lane", name, error instanceof SyntaxError ? "invalid-json"
				: error.code === "invalid-review-readiness" ? error.code
				: error instanceof TypeError ? "invalid-marker-or-structure" : "read-failed");
			continue;
		}
		for (const key of Object.keys(other.issues).sort((a, b) => Number(a) - Number(b))) {
			const entry = other.issues[key];
			if (!/^[1-9]\d*$/u.test(key) || !Number.isSafeInteger(Number(key)) || !record(entry) ||
				entry.issue !== Number(key) || typeof entry.branch !== "string" ||
				!(entry.branch === `issue-${key}` || new RegExp(`^issue-${key}(?:-[a-z0-9]+)+$`, "u").test(entry.branch)) ||
				!Array.isArray(entry.depends_on) || entry.depends_on.some(issue => !Number.isSafeInteger(issue) || issue < 1) ||
				!record(entry.attempts) || !record(entry.approvals) || typeof entry.approvals.merge !== "boolean" ||
				!(entry.blocker === null || record(entry.blocker)) || !record(entry.facts)) {
				unknown("lane", `${other.lane_id}:${key}`, "invalid-issue");
				continue;
			}
			try {
				external.push({ lane: other, entry, repository: addedIssueRepository(entry) });
			} catch (error) {
				if (!(error instanceof TypeError)) throw error;
				unknown("repository", `${other.lane_id}:${key}`, "invalid-admission-repository");
			}
		}
	}
	if (!ownRows.some(row =>
		evaluatePreflight(row.obs.preflight, { ...row.obs, issue: row.issue }).valid)) {
		return candidates;
	}
	const query = (source, subject, args) => {
		let text;
		try {
			text = execFileSync("gh", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
				env: { ...process.env, GH_PAGER: "cat" } });
		} catch (error) {
			unknown(source, subject, "command-failed");
			// gh can exit nonzero with useful partial GraphQL data on stdout.
			text = error.stdout?.toString();
			if (!text) return null;
		}
		try { return JSON.parse(text); }
		catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			unknown(source, subject, "invalid-response");
			return null;
		}
	};
	if (!repository) {
		if (!Object.hasOwn(cache, "defaultRepository")) {
			const name = query("repository", "current", ["repo", "view", "--json", "nameWithOwner"])?.nameWithOwner;
			cache.defaultRepository = typeof name === "string" &&
				/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/u.test(name) ? name : null;
		}
		if (!cache.defaultRepository) unknown("repository", "current", "identity-unavailable");
	}
	const [hostname, ...slug] = repository?.split("/") ?? [];
	const queryRepository = repository ? slug.join("/") : cache.defaultRepository;
	if (!queryRepository) return candidates;
	const queryKey = queryRepository.toLowerCase();
	const [owner, name] = queryRepository.split("/");
	const graphql = (operation, fields) => {
		const response = query("github", operation, ["api", ...(hostname ? ["--hostname", hostname] : []), "graphql", "-f",
			`query=query ${operation} { repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) { ${fields} } }`]);
		if (!record(response)) {
			unknown("github", operation, "invalid-response");
			return null;
		}
		if (Object.hasOwn(response, "errors")) unknown("github", operation, "graphql-errors");
		if (!record(response.data?.repository)) { unknown("github", operation, "invalid-response"); return null; }
		return response.data.repository;
	};
	const connection = (value, source, subject, limit) => {
		if (!record(value) || !Array.isArray(value.nodes)) {
			unknown(source, subject, "invalid-response");
			return [];
		}
		if (!Number.isSafeInteger(value.totalCount) || value.totalCount < 0 ||
			typeof value.pageInfo?.hasNextPage !== "boolean") unknown(source, subject, "invalid-completeness");
		else if (value.totalCount > limit || value.nodes.length > limit) unknown(source, subject, "limit-exceeded");
		else if (value.pageInfo.hasNextPage || value.totalCount !== value.nodes.length) unknown(source, subject, "incomplete");
		return value.nodes.slice(0, limit);
	};
	const prs = graphql("ExternalOverlapPullRequests",
		"pullRequests(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:ASC}) { totalCount pageInfo { hasNextPage } nodes { number headRefName headRefOid files(first:100) { totalCount pageInfo { hasNextPage endCursor } nodes { path } } } }");
	const ownBranches = new Set(ownRows.map(row => issueEntry(lane, row.issue).branch));
	const ownPrs = new Set(ownRows.map(row => row.obs.pr?.number).filter(Boolean));
	if (prs) for (const pr of connection(prs.pullRequests, "pr", "OPEN", 100)) {
		if (!Number.isSafeInteger(pr?.number) || pr.number < 1 || !sha(pr.headRefOid) ||
			typeof pr.headRefName !== "string") { unknown("pr", "OPEN", "invalid-pr"); continue; }
		if (ownBranches.has(pr.headRefName) || ownPrs.has(pr.number)) continue;
		const files = pullRequestFiles(pr, (number, cursor) => graphql("ExternalOverlapFiles",
			`pullRequest(number:${number}) { number state headRefOid files(first:100,after:${JSON.stringify(cursor)}) { totalCount pageInfo { hasNextPage endCursor } nodes { path } } }`)?.pullRequest, unknown);
		candidates.prMatches.push({ pr: pr.number, head: pr.headRefOid, files });
	}
	const applicable = external.filter(candidate => {
		const pinned = candidate.repository?.toLowerCase();
		return laneRepositories
			? (pinned ? `github.com/${pinned}` : laneRepositories.defaultRepository) === repository
			: !pinned || pinned === queryKey;
	});
	for (const { lane: other, entry } of applicable.slice(50)) unknown("issue", `${other.lane_id}:${entry.issue}`, "limit-exceeded");
	const bounded = applicable.slice(0, 50);
	if (!bounded.length) return candidates;
	const fields = bounded.map(({ entry }, index) =>
		`issue${index}:issue(number:${entry.issue}) { state title body } branch${index}:pullRequests(first:1,states:[OPEN,CLOSED,MERGED],headRefName:${JSON.stringify(entry.branch)},orderBy:{field:UPDATED_AT,direction:DESC}) { totalCount pageInfo { hasNextPage } nodes { number state headRefOid } }`).join(" ");
	const issues = graphql("ExternalOverlapIssues", fields);
	if (!issues) return candidates;
	for (const [index, { lane: other, entry }] of bounded.entries()) {
		const subject = `${other.lane_id}:${entry.issue}`;
		const latest = issues[`issue${index}`];
		const start = candidates.unknowns.length;
		const branches = connection(issues[`branch${index}`], "issue-pr", subject, 1);
		const pr = branches[0];
		if (!record(latest) || !["OPEN", "CLOSED"].includes(latest.state) ||
			typeof latest.title !== "string" || typeof latest.body !== "string" ||
			(branches.length && (!Number.isSafeInteger(pr?.number) || pr.number < 1 ||
				!["OPEN", "CLOSED", "MERGED"].includes(pr.state) || !sha(pr.headRefOid)))) {
			unknown("issue", subject, "invalid-response");
			continue;
		}
		if (candidates.unknowns.length !== start) continue;
		const branch = run(root, "git", ["show-ref", "--verify", "--quiet", `refs/heads/${entry.branch}`]) !== null;
		const worktree = existsSync(resolve(root, ".worktrees", entry.branch));
		if (!entry.blocker && ((pr?.state === "MERGED" && !branch && !worktree) ||
			(latest.state === "CLOSED" && !pr))) continue;
		const preflight = entry.facts.preflight?.value;
		try { validatePreflight(preflight); }
		catch (error) {
			if (!(error instanceof TypeError)) throw error;
			unknown("preflight", subject, "invalid-preflight");
			continue;
		}
		const head = branch ? run(root, "git", ["rev-parse", entry.branch]) : null;
		const source = run(root, "git", ["rev-parse", "--verify", `refs/remotes/origin/${other.base_branch}^{commit}`]);
		const anchor = preflight.base_sha;
		const baseSha = source && run(root, "git", ["rev-parse", "--verify", `${anchor}^{commit}`]) === anchor &&
			run(root, "git", ["merge-base", "--is-ancestor", anchor, source]) !== null &&
			(!branch || run(root, "git", ["merge-base", "--is-ancestor", anchor, head]) !== null) ? anchor : null;
		const mergeBase = branch ? run(root, "git", ["merge-base", entry.branch, `origin/${other.base_branch}`]) : null;
		const changed = baseSha && branch && mergeBase
			? run(root, "git", ["diff", "--name-only", "--no-renames", "-z", `${mergeBase}...${head}`], false)
			: baseSha && !branch ? "" : null;
		const status = evaluatePreflight(preflight, { issue: entry.issue, issueSha256: issueDigest(latest), baseSha,
			changedFiles: changed === null ? null : changed.split("\0").filter(Boolean),
			reviewAxisFloor: entry.facts.review?.value?.active_axes ?? [] });
		if (!status.valid) { unknown("preflight", subject, status.reason); continue; }
		candidates.laneMatches.push({ lane_id: other.lane_id, issue: entry.issue, files: preflight.predicted_files });
	}
	return candidates;
};
const saveLane = (path, lane, create = false) => {
	const temporary = `${path}.${randomUUID()}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(lane, null, 2)}\n`, { flag: "wx" });
	try {
		if (create) linkSync(temporary, path);
		else renameSync(temporary, path);
	} finally {
		if (existsSync(temporary)) unlinkSync(temporary);
	}
};

// SQLite supplies an OS-owned cross-process write lock, not a stale-file
// timeout. SIGKILL releases ownership; concurrent waiters serialize without
// unlinking an inode that a live owner or another waiter might still hold.
// The lock file persists, and all lane data stays in the atomic JSON file.
const lockLane = (path, timeout = 60_000) => {
	const database = new DatabaseSync(`${path}.lock`, { timeout });
	try {
		database.exec("BEGIN IMMEDIATE");
	} catch (error) {
		database.close();
		throw error;
	}
	return () => database.close();
};

const issueEntry = (lane, issue) => {
	const entry = lane.issues[String(issue)];
	if (!entry) throw new TypeError(`issue ${issue} is not in this lane`);
	return entry;
};

const branchFor = (entry) => entry.branch;

const factIfCurrent = (entry, kind, headSha) => {
	const fact = entry.facts?.[kind];
	if (!fact || fact.head !== headSha) return null;
	return typeof fact.value === "object" && fact.value !== null
		? { ...fact.value, head: fact.head }
		: fact.value;
};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const nestedPath = (root, candidate) =>
	candidate === root || candidate.startsWith(`${root}${sep}`);

export const validateLocalCheckFact = (
	worktree,
	headSha,
	baseRef,
	value,
	binding,
) => {
	if (
		!value || typeof value !== "object" || value.status !== "passed" ||
		value.valid !== true ||
		typeof value.receiptPath !== "string" ||
		typeof value.receiptSha256 !== "string" ||
		!/^[0-9a-f]{64}$/u.test(value.receiptSha256)
	) {
		throw new TypeError(
			"local-checks requires a passed receipt reference and sha256",
		);
	}
	const root = resolve(worktree);
	const evidenceRoot = resolve(root, ".omo", "verification");
	const receiptPath = resolve(root, value.receiptPath);
	if (!nestedPath(evidenceRoot, receiptPath)) {
		throw new TypeError(
			"local-checks receipt path escapes verification evidence root",
		);
	}
	if (!existsSync(receiptPath)) {
		throw new TypeError("local-checks receipt is missing");
	}
	const bytes = readFileSync(receiptPath);
	if (sha256(bytes) !== value.receiptSha256) {
		throw new TypeError("local-checks receipt digest mismatch");
	}
	let receipt;
	try {
		receipt = JSON.parse(bytes.toString("utf8"));
	} catch {
		throw new TypeError("local-checks receipt is malformed");
	}
	if (
		!validateReceiptEvidence(receipt, {
			receiptPath: value.receiptPath,
			receiptSha256: value.receiptSha256,
			worktree: root,
		}).valid
	) {
		throw new TypeError(
			"local-checks receipt evidence is missing or tampered",
		);
	}
	const identity = collectIdentity(root, baseRef);
	const plan = buildVerificationPlan({
		changedFiles: identity.changedFiles,
		identity,
		root,
		manifest: readVerificationManifest(manifestPath(root)),
		lock: loadWorkspaceEnvironmentLock(root),
		forceFull: receipt.forceFull ?? false,
	});
	// Native v1 evidence is historical; only the exact Linux PR profile can
	// satisfy the lane's post-review local gate.
	if (
		receipt.version !== 2 || receipt.profile !== "pr" ||
		plan.profile !== "pr" ||
		!validateReceipt(receipt).valid ||
		receipt.identity.headSha !== headSha ||
		!receiptMatchesPlan(receipt, identity, plan)
	) {
		throw new TypeError(
			"local-checks receipt is not a valid passed receipt for --head",
		);
	}
	if (
		!binding ||
		!(Date.parse(receipt.startedAt) > Date.parse(binding.reviewAcceptedAt))
	) {
		throw new TypeError(
			"local-checks receipt must start after the current passing review was accepted",
		);
	}
	return {
		...binding,
		head: headSha,
		receiptStartedAt: receipt.startedAt,
		receiptPath: relative(root, receiptPath),
		receiptSha256: value.receiptSha256,
		status: "passed",
		valid: true,
	};
};

// Read declarations and producer evidence from the observed Git objects, not
// the engine checkout. The shared owner contract precedes filename exclusions.
export const isConsumerVisibleFile = (file, {
	root = resolve(fileURLToPath(new URL("../../../../", import.meta.url))),
	head = "HEAD",
	base = head,
} = {}) => productionInputClassifier(root, head, base)(file);

export const isChangesetFile = (file) =>
	/^\.changeset\/.+\.md$/.test(file) && !file.endsWith("README.md");

// `$create-ledger` emits a canonical lane v2 ledger at `.omo/ledgers/<lane-id>.json`.
// v4 consumes issues, dependencies, merge approval, hints and retry policy;
// other v2 execution fields belong to the former runtime. Exported
// so the translation is testable rather than buried in argument parsing.
// Provenance back-reference written into the v4 lane at init time. Two files
// describe "the lane" during a run — the v2 planning ledger (immutable
// evidence) and the v4 runtime state (mutated by every set-fact/record) — and
// without this link the runtime file cannot say which planning bytes it came
// from. Hashing the exact bytes (not the parsed value) makes later ledger
// edits detectable.
export const sourceLedgerRef = (path, contents) => {
	if (typeof path !== "string" || path.length === 0) {
		throw new TypeError("source ledger path must be a non-empty string");
	}
	if (typeof contents !== "string") {
		throw new TypeError("source ledger contents must be a string");
	}
	return {
		path,
		sha256: createHash("sha256").update(contents).digest("hex"),
	};
};

export const laneV2ToInitSpecs = (laneV2) => {
	if (laneV2?.version !== 2) {
		throw new TypeError('lane v2 intake requires "version": 2');
	}
	validateOverlapMarker(laneV2);
	const issues = laneV2.confirmed_issues;
	if (
		!Array.isArray(issues) || issues.length === 0 ||
		issues.some((n) => !Number.isSafeInteger(n) || n < 1)
	) {
		throw new TypeError(
			"lane v2 confirmed_issues must be a non-empty array of positive integers",
		);
	}
	const members = new Set(issues);
	if (Object.hasOwn(laneV2, "retry_policy")) {
		validateRetryPolicy(laneV2.retry_policy);
	}
	assertPredictedConflicts(laneV2.predicted_conflicts, issues);
	const graph = laneV2.dependency_graph ?? {};
	const specs = issues.map((n) => {
		const deps = (graph[String(n)] ?? []).map(Number);
		for (const d of deps) {
			if (!members.has(d)) {
				throw new TypeError(
					`lane v2 dependency ${d} of issue ${n} is not in confirmed_issues`,
				);
			}
		}
		return { n, deps };
	});
	return {
		laneId: laneV2.lane_id,
		baseBranch: laneV2.base_branch ?? "main",
		specs,
		// The maintainer's lane-plan approval already covers merging every
		// issue in this lane; import it so the merge gate does not re-ask.
		mergeApproved: laneV2.authority_scope?.pr_merge === true,
		...(Object.hasOwn(laneV2, "retry_policy") ? { retryPolicy: structuredClone(laneV2.retry_policy) } : {}),
		...(Object.hasOwn(laneV2, "predicted_conflicts") ? { predictedConflicts: laneV2.predicted_conflicts } : {}),
		...(Object.hasOwn(laneV2, "preflight_overlap") ? { preflightOverlap: laneV2.preflight_overlap } : {}),
	};
};

// Returns no exception to exact-head review when any Git observation is uncertain.
// Callers supply canonical stored evidence, never claims from a review submission.
export const observeReviewRetention = (root, { previousReview, previousAcceptedAt, headSha, baseHeadSha, policy, worktree, checkoutHeadSha = headSha }) => {
	try {
		if (!previousReview || !policy || !worktree || previousReview.head === headSha) return undefined;
		const git = (...args) => execFileSync("git", args, {
			cwd: root, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
		});
		const text = (...args) => git(...args).toString().trim();
		const previousHead = previousReview.head;
		if (validateReviewFact(previousReview, previousHead, policy).verdict !== "pass") return undefined;
		if (text("-C", worktree, "rev-parse", "HEAD") !== checkoutHeadSha
			|| text("-C", worktree, "status", "--porcelain=v1") !== ""
			|| realpathSync(text("-C", worktree, "rev-parse", "--show-toplevel")) !== realpathSync(worktree)) return undefined;
		for (const sha of [previousHead, headSha, baseHeadSha]) {
			if (typeof sha !== "string" || !/^[a-f0-9]{40}$/u.test(sha)
				|| text("rev-parse", "--verify", `${sha}^{commit}`) !== sha) return undefined;
		}
		// Conflict integration appends a head; rewritten/unrelated history has no retention proof.
		git("merge-base", "--is-ancestor", previousHead, headSha);
		git("merge-base", "--is-ancestor", headSha, checkoutHeadSha);
		const previousBase = text("merge-base", previousHead, baseHeadSha);
		const newBase = text("merge-base", headSha, baseHeadSha);
		const paths = (from, to) => {
			const bytes = git("diff", "--name-only", "--no-renames", "-z", from, to);
			if (!Buffer.from(bytes.toString()).equals(bytes)) throw new TypeError("Unreadable Git paths");
			const result = bytes.toString().split("\0").filter(Boolean);
			if (result.some((path) => !path || path.includes("\\") || /[\x00-\x1f*?]/u.test(path)
				|| path.split("/").some((part) => !part || part === "." || part === ".."))) {
				throw new TypeError("Ambiguous Git path");
			}
			return result;
		};
		const authored = [...new Set([...paths(previousBase, previousHead), ...paths(newBase, headSha)])].sort();
		const changed = paths(previousHead, headSha).filter((path) => authored.includes(path)).sort();
		if (!changed.length || !changed.every(isRetentionProsePath)) return undefined;
		const entry = (head, path) => {
			const bytes = git("ls-tree", "-z", head, "--", path).toString();
			if (!bytes) return { sha256: null, mode: null };
			const match = /^([0-7]{6}) blob ([a-f0-9]{40})\t([^\0]+)\0$/u.exec(bytes);
			if (!match || match[3] !== path) throw new TypeError("Unreadable Git entry");
			const blob = git("cat-file", "blob", match[2]);
			return { sha256: sha256(blob), mode: match[1], blob };
		};
		const prose = (path) => {
			if (!isRetentionProsePath(path)) return false;
			for (const head of [previousHead, headSha]) {
				const file = entry(head, path);
				if (file.mode === null) continue;
				if (file.mode !== "100644" || !Buffer.from(file.blob.toString()).equals(file.blob)
					|| /(?:^---\s*$|@generated|auto[- ]generated|do not edit|<!--[^>]*(?:sentinel|machine|generated|source|fixture)|sourceFingerprint)/imu.test(file.blob.toString())) return false;
				// Source consumers (including guards and generators) disqualify Markdown.
				// Search both immutable trees, including the former authored paths.
				try {
					git("grep", "-I", "-l", "-F", "-e", path, "-e", path.split("/").at(-1),
						head, "--", ":!*.md", ":!*.mdx", ":!pnpm-lock.yaml");
					return false;
				} catch (error) {
					if (error.status !== 1) throw error;
				}
			}
			return true;
		};
		if (!changed.every(prose)) return undefined;
		const axes = policy.active_axes.filter((axis) => axis !== "contract").sort();
		const compared = authored.filter((path) => !prose(path)).map((path) => {
			const previous = entry(previousHead, path);
			const current = entry(headSha, path);
			return { path, axes, previous_sha256: previous.sha256, new_sha256: current.sha256,
				previous_mode: previous.mode, new_mode: current.mode };
		});
		const retention = { version: 1, previous_head_sha: previousHead, new_head_sha: headSha,
			contract_sha256: policy.contract_sha256, policy_sha256: policy.sha256,
			previous_merge_base_sha: previousBase, new_merge_base_sha: newBase,
			previous_review: previousReview, previous_accepted_at: previousAcceptedAt,
			changed_files: changed, compared_files: compared };
		retentionFreshAxes(retention, headSha, policy);
		// Every nested hop must still match Git, not merely its stored digest syntax.
		if (previousReview.retention && !authenticateReviewRetention(root, previousReview.retention, policy, worktree, baseHeadSha)) return undefined;
		if (text("-C", worktree, "rev-parse", "HEAD") !== checkoutHeadSha
			|| text("-C", worktree, "status", "--porcelain=v1") !== "") return undefined;
		return retention;
	} catch {
		return undefined;
	}
};

export const authenticateReviewRetention = (root, retention, policy, worktree, baseHeadSha) => {
	// Old hops have their own immutable head; the live checkout is checked at
	// the outer boundary, so authenticate each hop in the object database.
	const observed = observeReviewRetention(root, {
		previousReview: retention.previous_review, previousAcceptedAt: retention.previous_accepted_at,
		headSha: retention.new_head_sha, baseHeadSha, policy, worktree,
		checkoutHeadSha: run(worktree, "git", ["rev-parse", "HEAD"]),
	});
	return observed !== undefined && isDeepStrictEqual(observed, retention);
};

// Verify runs the PR's aggregator with the merge workflow's needs. When
// upstream adds a mandatory job, the old exact-key check cannot accept it.
// This selects integration only; never erase the failed CI observation.
function aggregateBase(root, repository, hostname, branch, pr, rollup, latest, upstream, mergeBase, changed) {
	if (pr.mergeable !== "MERGEABLE" ||
		latest.event !== "pull_request" || latest.head_branch !== branch || latest.name !== "CI" ||
		latest.path !== ".github/workflows/ci.yml" || latest.head_sha !== pr.headSha || latest.run_attempt !== 1 ||
		!Number.isSafeInteger(latest.workflow_id) || latest.workflow_id <= 0) return null;
	const origin = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/[1-9]\d*$/u.exec(latest.html_url)?.[1];
	if (!origin || latest.html_url !== `https://github.com/${origin}/actions/runs/${latest.id}` ||
		(repository ? hostname !== "github.com" || repository.toLowerCase() !== origin.toLowerCase()
			: !matchesRootRepository(root, origin))) return null;
	const jobs = new Set();
	for (const check of rollup) {
		const prefix = `${latest.html_url}/job/`;
		if (check.__typename !== "CheckRun" || check.workflowName !== "CI" || check.status !== "COMPLETED" ||
			typeof check.name !== "string" || jobs.has(check.name) ||
			typeof check.detailsUrl !== "string" || !check.detailsUrl.startsWith(prefix) ||
			!/^[1-9]\d*$/u.test(check.detailsUrl.slice(prefix.length)) ||
			check.conclusion !== (check.name === "Verify" ? "FAILURE" : "SUCCESS")) return null;
		jobs.add(check.name);
	}
	if (!jobs.has("Verify") || !jobs.has("Resolve verification plan") ||
		new Set(rollup.map(check => check.detailsUrl)).size !== rollup.length) return null;
	const drift = observeCiContractDrift(root, pr.headSha, upstream, mergeBase, changed);
	return drift && jobs.has(drift.job) ? drift.base : null;
}

function observeCiContractDrift(root, head, upstream, mergeBase, changed) {
	const workflow = ".github/workflows/ci.yml";
	const runner = "tooling/ci/verification-runner.mjs";
	if (!head || !upstream || !mergeBase || mergeBase === upstream || !changed ||
		changed.includes(workflow) || changed.includes(runner)) return null;
	const paths = run(root, "git", ["--no-replace-objects", "diff", "--name-only", "--no-renames",
		mergeBase, upstream, "--", workflow, runner])?.split("\n");
	if (!paths?.includes(workflow) || !paths.includes(runner)) return null;
	const file = (ref, path) => run(root, "git", ["--no-replace-objects", "show", `${ref}:${path}`], false);
	const oldWorkflow = file(head, workflow);
	const newWorkflow = file(upstream, workflow);
	const oldRunner = file(head, runner);
	const verify = newWorkflow?.match(/^  verify:\n(?:    [^\n]*\n?)*/mu)?.[0];
	if (!oldWorkflow || !newWorkflow || !oldRunner ||
		!oldRunner.includes("JSON.stringify(Object.keys(jobResults).sort()) !== JSON.stringify(Object.keys(groups).sort())") ||
		!verify?.includes("ref: ${{ inputs.source-sha || github.event.pull_request.head.sha }}") ||
		!verify.includes("VERIFICATION_RESULTS: ${{ toJSON(needs) }}") ||
		!verify.includes("node tooling/ci/verification-runner.mjs ") || !verify.includes(" --aggregate")) return null;
	const groups = source => /^  verify:\n(?:    [^\n]*\n)*?    needs: \[([\w, -]+)\]$/mu.exec(source)?.[1].split(", ");
	const before = groups(oldWorkflow);
	const after = groups(newWorkflow);
	if (!before || !after || before[0] !== "plan" || after.length !== before.length + 1 ||
		!isDeepStrictEqual(after.filter(key => before.includes(key)), before)) return null;
	const added = after.find(key => !before.includes(key));
	if (!added || !/^[a-z][a-z0-9_]*$/u.test(added)) return null;
	const name = new RegExp(`^  ${added}:\\n    name: ([^\\n]+)$`, "mu").exec(newWorkflow)?.[1];
	if (!name) return null;
	const updated = oldRunner.replace("const groups = {\n      plan: true,", `const groups = {\n      plan: true, ${added}: true,`);
	return updated !== oldRunner && updated === file(upstream, runner) ? { head, base: upstream, job: name } : null;
}

// A label event can cancel an earlier run on the same SHA. The rollup
// keeps its failed jobs. Never discard a failure by name or timestamp alone.
function currentChecks(root, repository, hostname, branch, rollup, runs, latest) {
	if (!rollup.some(c => ["FAILURE", "CANCELLED"].includes(c.conclusion))) return rollup;
	if (typeof latest.html_url !== "string") return rollup;
	const origin = /^https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/actions\/runs\/[1-9]\d*$/iu.exec(latest.html_url)?.[1];
	if (!origin || (repository ? hostname !== "github.com" || repository.toLowerCase() !== origin.toLowerCase()
		: !matchesRootRepository(root, origin))) return rollup;
	const matches = r => r.path === ".github/workflows/ci.yml" && r.status === "completed" &&
		r.event === "pull_request" && r.head_sha === latest.head_sha && r.head_branch === branch &&
		Number.isSafeInteger(r.workflow_id) && r.workflow_id > 0 &&
		typeof r.name === "string" && r.name && r.name === latest.name &&
		r.html_url === `https://github.com/${origin}/actions/runs/${r.id}`;
	if (!matches(latest)) return rollup;
	const predecessors = runs.filter(r => r.id < latest.id && matches(r) && r.conclusion === "cancelled" &&
		r.workflow_id === latest.workflow_id);
	if (!predecessors.length) return rollup;
	const cache = new Map();
	function jobs(r) {
		if (cache.has(r.id)) return cache.get(r.id);
		cache.set(r.id, []);
		const raw = run(root, "gh", githubApiArgs(repository, ["--paginate", "--slurp"],
			`actions/runs/${r.id}/attempts/${r.run_attempt}/jobs?per_page=100`, hostname));
		if (!raw) return [];
		let pages;
		try { pages = JSON.parse(raw); } catch (error) {
			if (error instanceof SyntaxError) return [];
			throw error;
		}
		if (!Array.isArray(pages) || !pages.length || !pages.every(page =>
			Array.isArray(page?.jobs) && page.total_count === pages[0].total_count)) return [];
		const rows = pages.flatMap(page => page.jobs);
		if (rows.length !== pages[0].total_count || !rows.every(j => j && j.run_id === r.id &&
			j.head_sha === r.head_sha && j.run_attempt === r.run_attempt && Number.isSafeInteger(j.id) && j.id > 0) ||
			new Set(rows.map(j => j.id)).size !== rows.length) return [];
		cache.set(r.id, rows);
		return rows;
	}
	function authenticated(r, check) {
		if (check.__typename !== "CheckRun" || check.workflowName !== r.name || check.status !== "COMPLETED" ||
			typeof check.name !== "string" || !check.name || typeof check.detailsUrl !== "string" ||
			!check.detailsUrl.startsWith(`${r.html_url}/job/`) ||
			rollup.filter(row => row.detailsUrl === check.detailsUrl).length !== 1) return false;
		const named = jobs(r).filter(job => job.name === check.name);
		return named.length === 1 && named[0].status === "completed" &&
			named[0].html_url === `${r.html_url}/job/${named[0].id}` && named[0].html_url === check.detailsUrl &&
			named[0].conclusion === check.conclusion.toLowerCase();
	}
	return rollup.filter(check => {
		if (!["FAILURE", "CANCELLED"].includes(check.conclusion) ||
			!predecessors.some(r => authenticated(r, check))) return true;
		const replacements = rollup.filter(next => next.name === check.name && next.conclusion === "SUCCESS" &&
			authenticated(latest, next));
		return replacements.length !== 1;
	});
}

export const observeIssue = (root, lane, issue, {
	candidateBase = null, repositories = observeLaneRepositories(root, lane.issues),
} = {}) => {
	const entry = issueEntry(lane, issue);
	const branch = branchFor(entry);
	const repository = addedIssueRepository(entry);
	const effectiveRepository = repositories ? repositories.byIssue?.get(issue) ?? null : undefined;
	const [hostname, owner, name] = effectiveRepository?.split("/") ?? [];
	const queryRepository = effectiveRepository ? `${owner}/${name}` : undefined;
	const observationFailures = [];
	const originMismatch = repository && !matchesRootRepository(root, repository);
	if (originMismatch) observationFailures.push({ source: "repository", subject: repository, code: "origin-mismatch" });
	if (repositories?.unavailable) {
		observationFailures.push({ source: "repository", subject: "default", code: "identity-unavailable" });
	}
	const github = (source, subject, args, valid) => {
		if (originMismatch || repositories?.unavailable) return null;
		let output;
		try {
			output = execFileSync("gh", effectiveRepository ? [...args, "--repo", effectiveRepository] : args, {
				cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
				env: { ...process.env, GH_PAGER: "cat" },
			});
		} catch (error) {
			// gh pr view has one explicit not-found outcome; auth, network,
			// repository and all other command failures remain failed observations.
			if (source === "pr" && error.status === 1 &&
				String(error.stderr).trim() === `no pull requests found for branch "${subject}"`) return null;
			observationFailures.push({ source, subject, code: "command-failed" });
			return null;
		}
		try {
			const value = JSON.parse(output);
			if (valid(value)) return value;
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
		observationFailures.push({ source, subject, code: "invalid-response" });
		return null;
	};
	const branchExists = run(root, "git", [
		"show-ref",
		"--verify",
		"--quiet",
		`refs/heads/${branch}`,
	]) !== null;
	const worktreePath = resolve(root, ".worktrees", branch);
	const worktreeExists = existsSync(worktreePath);
	const headSha = branchExists
		? run(root, "git", ["rev-parse", branch])
		: null;
	const sourceSha = run(root, "git", [
		"rev-parse",
		"--verify",
		`refs/remotes/origin/${lane.base_branch}^{commit}`,
	]);
	const preflight = entry.facts?.preflight?.value ?? null;
	const anchor = candidateBase ?? preflight?.base_sha ?? sourceSha;
	const baseSha = sourceSha && anchor &&
			run(root, "git", [
					"rev-parse",
					"--verify",
					`${anchor}^{commit}`,
				]) === anchor &&
			run(root, "git", [
					"merge-base",
					"--is-ancestor",
					anchor,
					sourceSha,
				]) !== null &&
			(!branchExists ||
				run(root, "git", [
						"merge-base",
						"--is-ancestor",
						anchor,
						headSha,
					]) !== null)
		? anchor
		: null;
	const mergeBase = branchExists
		? run(root, "git", ["merge-base", branch, `origin/${lane.base_branch}`])
		: null;
	const hasNewCommits = branchExists && headSha !== null &&
		mergeBase !== null && headSha !== mergeBase;

	// NUL separation and --no-renames preserve every path, including rename
	// sources, so a move out of approved scope cannot hide behind rename detection.
	// Scope belongs to the issue diff, not upstream work incorporated by a
	// merge/rebase. Local verification keeps its independent pinned base.
	const changed = baseSha && branchExists && mergeBase
		? run(root, "git", [
			"diff",
			"--name-only",
			"--no-renames",
			"-z",
			`${mergeBase}...${headSha}`,
		], false)
		: baseSha && !branchExists
		? ""
		: null;
	const changedFiles = changed === null
		? null
		: changed.split("\0").filter(Boolean);
	const generatedHints = (lane.predicted_conflicts ?? []).filter((hint) =>
		hint.generated && hint.issues.includes(issue));
	const incorporated = baseSha && mergeBase && baseSha !== mergeBase
		? run(root, "git", ["diff", "--name-only", "--no-renames", "-z", `${baseSha}..${mergeBase}`], false)
		: "";
	const incorporatedFiles = (incorporated ?? "").split("\0").filter(Boolean);
	const generatedIntegrationRequired = generatedHints.filter((hint) =>
		incorporatedFiles.some((file) => file === hint.surface || hint.generated.inputs.some((input) => input.path === file)));
	const generatedIntegration = (() => {
		const fact = entry.facts?.["generated-integration"];
		if (!fact || fact.head !== headSha || !worktreeExists) return null;
		try {
			return validateGeneratedIntegration(worktreePath,
				{ head: headSha, hints: generatedIntegrationRequired, execute: false }, fact.value);
		} catch {
			return null;
		}
	})();
	const consumerInput = productionInputClassifier(root, headSha, baseSha ?? headSha);
	const publicPackagesTouched = (changedFiles ?? []).some(consumerInput);
	const changesetPresent = (changedFiles ?? []).some(isChangesetFile);

	let pr = null;
	const parsed = github("pr", branch, [
		"pr",
		"view",
		branch,
		"--json",
		`number,state,headRefOid,mergeable,statusCheckRollup,mergeCommit,mergedAt${queryRepository ? ",url" : ""}`,
	], (value) => value !== null && Number.isSafeInteger(value.number) && value.number > 0
		&& (!queryRepository || githubObjectUrlMatches(value, queryRepository, "pull", value.number, hostname))
		&& ["OPEN", "CLOSED", "MERGED"].includes(value.state)
		&& typeof value.headRefOid === "string" && /^[a-f0-9]{40}$/u.test(value.headRefOid)
		&& (value.statusCheckRollup === null || (Array.isArray(value.statusCheckRollup)
			&& value.statusCheckRollup.every((check) => check !== null
				&& typeof check === "object" && !Array.isArray(check)))));
	if (parsed !== null) {
		const rollup = parsed.statusCheckRollup ?? [];
		const statusOf = checks => {
			const states = checks.map(c => c.conclusion ?? c.state ?? "PENDING");
			if (!states.length) return null;
			if (states.some(s => ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED"].includes(s))) return "failing";
			return states.every(s => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(s)) ? "passing" : "pending";
		};
		const ciStatus = statusOf(rollup);
		pr = {
			number: parsed.number,
			state: parsed.state,
			headSha: parsed.headRefOid,
			mergeable: parsed.mergeable,
			ciStatus,
			mergeCommit: parsed.mergeCommit?.oid ?? null,
			mergedAt: parsed.mergedAt ?? null,
		};
		const runJson = ["OPEN", "MERGED"].includes(parsed.state) ? run(root, "gh",
			githubApiArgs(queryRepository, ["--paginate", "--slurp"],
				`actions/runs?branch=${encodeURIComponent(branch)}&event=pull_request&per_page=100`, hostname)) : null;
		pr.ciRuns = null;
		if (parsed.state === "OPEN") {
			let pages = null;
			if (runJson !== null) {
				try {
					pages = JSON.parse(runJson);
				} catch (error) {
					if (!(error instanceof SyntaxError)) throw error;
				}
			}
			let canonical = null;
			if (Array.isArray(pages) && pages.length > 0
				&& pages.every((page) => page !== null && typeof page === "object"
					&& Number.isSafeInteger(page.total_count) && page.total_count >= 0
					&& page.total_count === pages[0].total_count && Array.isArray(page.workflow_runs))) {
				const runs = pages.flatMap((page) => page.workflow_runs);
				if (pages[0].total_count === runs.length
					&& runs.every((observed) => observed !== null && typeof observed === "object"
						&& Number.isSafeInteger(observed.id) && observed.id > 0
						&& Number.isSafeInteger(observed.run_attempt) && observed.run_attempt > 0
						&& typeof observed.head_sha === "string" && /^[a-f0-9]{40}$/u.test(observed.head_sha)
						&& typeof observed.path === "string" && observed.path.length > 0
						&& typeof observed.status === "string"
						&& (observed.conclusion === null || typeof observed.conclusion === "string"))
					&& new Set(runs.map((observed) => observed.id)).size === runs.length) {
					for (const observed of runs) {
						if (observed.head_sha === pr.headSha && observed.path === ".github/workflows/ci.yml"
							&& (!canonical || observed.id > canonical.id)) canonical = observed;
					}
				}
			}
			if (canonical) pr.canonicalAttempt = [canonical.id, canonical.run_attempt];
			if (ciStatus === "failing" && canonical?.status === "completed" && canonical.conclusion === "success") {
				pr.ciStatus = statusOf(currentChecks(root, queryRepository, hostname, branch, rollup,
					pages.flatMap(page => page.workflow_runs), canonical));
			} else if (canonical?.status === "completed"
				&& ["failure", "timed_out", "cancelled", "action_required", "stale", "startup_failure"].includes(canonical.conclusion)) {
				pr.ciStatus = "failing";
				if (canonical.conclusion === "failure" && pr.headSha === headSha) {
					const base = aggregateBase(root, queryRepository, hostname, branch, pr, rollup, canonical,
						sourceSha, mergeBase, changedFiles);
					if (base) pr.aggregateBase = base;
				}
			} else if (ciStatus === "passing"
				&& !(canonical?.status === "completed" && canonical.conclusion === "success")) {
				pr.ciStatus = "pending";
			}
		} else if (runJson !== null) {
			const pages = JSON.parse(runJson);
			if (Array.isArray(pages) && pages.every((page) => Array.isArray(page.workflow_runs))
				&& pages[0]?.total_count === pages.flatMap((page) => page.workflow_runs).length) {
				const latest = new Map();
				for (const observed of pages.flatMap((page) => page.workflow_runs)) {
					if (observed.head_sha !== pr.headSha) continue;
					if (!Number.isSafeInteger(observed.id) || !Number.isSafeInteger(observed.run_attempt)
						|| observed.run_attempt < 1 || typeof observed.path !== "string") {
						throw new TypeError("Invalid final GitHub CI run identity");
					}
					const previous = latest.get(observed.path);
					if (!previous || observed.id > previous.id) latest.set(observed.path, {
						id: observed.id, attempt: observed.run_attempt, head: observed.head_sha,
						workflow: observed.path, status: observed.status, conclusion: observed.conclusion,
					});
				}
				pr.ciRuns = [...latest.values()].sort((a, b) => a.workflow.localeCompare(b.workflow));
			}
		}
	}

	const issueData = github("issue", issue, [
		"issue",
		"view",
		String(issue),
		"--json",
		queryRepository ? "number,url,state,title,body" : "state,title,body",
	], (value) => value !== null && ["OPEN", "CLOSED"].includes(value.state)
		&& (!queryRepository || githubObjectUrlMatches(value, queryRepository, "issues", issue, hostname))
		&& typeof value.title === "string" && typeof value.body === "string");
	const issueState = issueData?.state ?? null;
	const issueSha256 = typeof issueData?.title === "string" &&
			typeof issueData?.body === "string"
		? issueDigest(issueData)
		: null;
	const reviewAxisFloor = entry.facts?.review?.value?.active_axes ?? [];
	const preflightStatus = evaluatePreflight(preflight, {
		issue,
		issueSha256,
		baseSha,
		changedFiles,
		reviewAxisFloor,
	});
	let review = headSha ? factIfCurrent(entry, "review", headSha) : null;
	const previous = entry.facts?.review;
	const retentionCheckout = worktreeExists
		&& run(worktreePath, "git", ["branch", "--show-current"]) === branch;
	let reviewRetention = preflightStatus.valid && retentionCheckout ? observeReviewRetention(root, {
		previousReview: previous?.value, previousAcceptedAt: previous?.accepted_at,
		headSha, baseHeadSha: sourceSha, policy: preflightStatus.policy, worktree: worktreeExists ? worktreePath : null,
	}) : undefined;
	if (run(root, "git", ["rev-parse", branch]) !== headSha
		|| run(root, "git", ["rev-parse", `refs/remotes/origin/${lane.base_branch}`]) !== sourceSha) reviewRetention = undefined;
	if (review?.retention && (!preflightStatus.valid || !retentionCheckout
		|| !authenticateReviewRetention(root, review.retention, preflightStatus.policy, worktreePath, sourceSha))) review = null;
	const freshReviewAxes = preflightStatus.valid
		? retentionFreshAxes(reviewRetention, headSha, preflightStatus.policy) : null;
	const reviewAcceptedAt = review
		? entry.facts?.review?.accepted_at ?? null
		: null;
	const binding = (() => {
		if (!headSha || !worktreeExists || !preflightStatus.valid) return null;
		try {
			return localCheckBinding(
				validateReviewFact(review, headSha, preflightStatus.policy),
				reviewAcceptedAt,
			);
		} catch {
			return null;
		}
	})();
	const localChecks = (() => {
		const fact = factIfCurrent(entry, "local-checks", headSha);
		if (!fact || !binding) return null;
		if (
			fact.preflightSha256 !== binding.preflightSha256 ||
			fact.reviewSha256 !== binding.reviewSha256
		) return null;
		if (fact.status === "failed") return fact;
		try {
			return validateLocalCheckFact(
				worktreePath,
				headSha,
				baseSha,
				fact,
				binding,
			);
		} catch {
			return { ...fact, status: "failed", valid: false };
		}
	})();
	const waiver = entry.facts?.["local-ci-waiver"];
	const localCiWaiver = isValidLocalCiWaiver(waiver, {
			headSha,
			laneId: lane.lane_id,
			issue,
			contractSha256: preflight?.sha256,
			binding,
		})
		? waiver
		: null;

	const unmetDependencies = (entry.depends_on ?? []).filter((dep) => {
		if (effectiveRepository && repositories.byIssue.get(dep) !== effectiveRepository) {
			observationFailures.push({ source: "dependency", subject: dep, code: "repository-mismatch" });
			return true;
		}
		const s = github("dependency", dep, [
			"issue",
			"view",
			String(dep),
			"--json",
			queryRepository ? "number,url,state" : "state",
		], (value) => value !== null && ["OPEN", "CLOSED"].includes(value.state)
			&& (!queryRepository || githubObjectUrlMatches(value, queryRepository, "issues", dep, hostname)));
		return s?.state !== "CLOSED";
	});

	const ciContractDrift = binding && !entry.independent_attempts && (!pr || pr.headSha !== headSha)
		? observeCiContractDrift(root, headSha, sourceSha, mergeBase, changedFiles) : null;
	return {
		...(ciContractDrift ? { ciContractDrift } : {}),
		laneId: lane.lane_id,
		observationFailures,
		issue,
		...(repositories ? { effectiveRepository } : {}),
		...(repository ? { repository, issueData } : {}),
		issueState,
		issueSha256,
		changedFiles,
		preflight,
		reviewAxisFloor,
		preflightPolicy: preflightStatus.valid ? preflightStatus.policy : null,
		branch: branchExists ? branch : null,
		worktree: worktreeExists ? worktreePath : null,
		headSha,
		baseSha,
		hasNewCommits,
		localChecks,
		localCiWaiver,
		publicPackagesTouched,
		changesetPresent,
		review,
		reviewAcceptedAt,
		...(reviewRetention ? { reviewRetention, freshReviewAxes } : {}),
		pr,
		unmetDependencies,
		generatedIntegrationRequired,
		generatedIntegration,
		knownBaselines: (entry.facts?.["known-baseline"]?.value ?? []).map((record) =>
			observeKnownBaseline(root, record, {
				issue, head: headSha, members: Object.keys(lane.issues).map(Number),
			})),
	};
};

const main = async () => {
	const [command, ...args] = process.argv.slice(2);
	const frozenFlags = args.filter(value => /^--frozen-install(?:=|$)/u.test(value));
	if (frozenFlags.length && (command !== "environment" || frozenFlags.length !== 1 || frozenFlags[0] !== "--frozen-install")) {
		throw new WorkflowPreparationError("use --frozen-install <head-sha> only with environment --prepare");
	}
	if ((["managed-bind", "managed-run", "managed-serve"].includes(command) && args.some(value =>
		/^--(?:transport|call-id)(?:=|$)/u.test(value))) || (command === "recovery" && arg(args, "--action", null) === "restart-rejected")) {
		throw new WorkflowPreparationError("retired managed transport; use its historical producer to inspect prior records");
	}
	const membership = ["add-issue", "approve-cleanup"].includes(command)
		? parseMembershipArgs(command, args) : null;
	const preparationBlocker = command === "record-review-preparation-blocker"
		? parseReviewPreparationBlocker(args) : null;
	const root = resolve(arg(args, "--root", "."));
	const integrated = args.includes("--dev-env");
	const guided = integrated || args.includes("--guide");
	if (integrated && command === "init") ensureEnvironment(root, ["base"]);
	if (command === "resume-wait") {
		try {
			const result = await waitResumeRelease(root, resolve(root, arg(args, "--lane")),
				Number(arg(args, "--issue")), arg(args, "--marker"));
			process.stdout.write(`${JSON.stringify(result)}\n`);
		} catch (error) {
			process.stderr.write(`${JSON.stringify({ status: "blocked", kind: "input-preparation",
				fix_back_eligible: false, error: error.message })}\n`);
			process.exitCode = 1;
		}
		return;
	}
	const observationProcess = randomUUID();
	const recordObservation = (laneId, row) => recordRetroEvent(root, laneId, row.issue, "observation", {
		observationId: randomUUID(), processId: observationProcess, clock: "monotonic",
		monotonicMs: performance.now(), head: row.obs.headSha, action: row.decision.action,
		siblings: row.decision.siblings ?? [], surfaces: row.decision.surfaces ?? [],
		...(row.obs.externalOverlaps ? { externalOverlaps: row.obs.externalOverlaps } : {}),
	});

	if (command === "init") {
		// Either translate a `$create-ledger` v2 ledger, or take explicit --issue specs.
		const fromLaneV2 = args.includes("--from-lane-v2")
			? arg(args, "--from-lane-v2")
			: null;
		if (fromLaneV2 !== null && args.includes("--preflight-overlap")) {
			throw new TypeError("--preflight-overlap cannot be combined with --from-lane-v2");
		}
		let laneId;
		let baseBranch = "main";
		let specs;
		let ledgerRef = null;
		let mergeApproved = false;
		let predictedConflicts;
		let retryPolicy;
		let preflightOverlap = args.includes("--preflight-overlap") ? 1 : undefined;
		if (fromLaneV2 !== null) {
			const raw = readFileSync(resolve(root, fromLaneV2), "utf8");
			const translated = laneV2ToInitSpecs(JSON.parse(raw));
			laneId = args.includes("--lane-id")
				? arg(args, "--lane-id")
				: translated.laneId;
			baseBranch = translated.baseBranch;
			specs = translated.specs;
			ledgerRef = sourceLedgerRef(fromLaneV2, raw);
			mergeApproved = translated.mergeApproved;
			predictedConflicts = translated.predictedConflicts;
			retryPolicy = translated.retryPolicy;
			preflightOverlap = translated.preflightOverlap;
		} else {
			laneId = arg(args, "--lane-id");
			// --issue accepts `N` or `N:dep1,dep2` (deps must be lane members).
			specs = [];
			for (let i = 0; i < args.length; i += 1) {
				if (args[i] !== "--issue") continue;
				const [numRaw, depsRaw] = String(args[i + 1]).split(":");
				const n = Number(numRaw);
				const deps = depsRaw ? depsRaw.split(",").map(Number) : [];
				specs.push({ n, deps });
			}
		}
		const all = specs.map((s) => s.n);
		if (
			specs.length === 0 ||
			specs.some((s) => !Number.isSafeInteger(s.n) || s.n < 1) ||
			specs.some((s) => s.deps.some((d) => !all.includes(d)))
		) {
			throw new TypeError(
				"init requires positive --issue values; deps must be lane members (N:dep1,dep2)",
			);
		}
		if (typeof laneId !== "string" || !/^(?!.*(?:\.|\.lock)$)[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(laneId)) {
			throw new TypeError("init requires a safe lane ID");
		}
		const path = initialLanePath(root, laneId, fromLaneV2);
		const lane = {
			version: 4,
			...(args.includes("--bounded-recovery") ? { retry_budget: RETRY_BUDGET_VERSION } : {}),
			...(preflightOverlap === undefined ? {} : { preflight_overlap: preflightOverlap }),
			lane_id: laneId,
			base_branch: baseBranch,
			// Present only for --from-lane-v2 inits; a hand-built lane has no
			// planning ledger to point at.
			...(ledgerRef ? { source_ledger: ledgerRef } : {}),
			...(predictedConflicts === undefined ? {} : { predicted_conflicts: predictedConflicts }),
			...(retryPolicy === undefined ? {} : { retry_policy: retryPolicy }),
			issues: Object.fromEntries(
				specs.map(({ n, deps }) => [String(n), newLaneIssue(n, deps, mergeApproved)]),
			),
		};
		const isolated = isolatedLane(root, laneId);
		if (isolated) {
			if (fromLaneV2 || mergeApproved || all.length !== 1 || all[0] !== isolated.issue) {
				throw new WorkflowPreparationError("isolated fix-back: expected one unprivileged issue");
			}
			lane.issues[isolated.issue].branch = isolated.branch;
		}
		saveLane(path, lane, true);
		process.stdout.write(`${path}\n`);
		return;
	}

	const lanePath = realpathSync(resolve(root, arg(args, "--lane")));
	if (command === "dispatch-budget") {
		if (!lanePath.startsWith(`${realpathSync(root)}${sep}.omo${sep}`)) {
			throw new TypeError("Expected a lane under the trusted state root");
		}
		const current = loadLane(lanePath);
		const action = arg(args, "--action");
		const input = JSON.parse(arg(args, "--value", "null"));
		if (action === "reserve" && Array.isArray(input) && input.some(job => paused(current, job.issue))) {
			throw new TypeError("Cannot reserve capacity for a paused issue");
		}
		const result = dispatchBudget(DatabaseSync, root, current, action, input);
		process.stdout.write(`${JSON.stringify(result)}\n`);
		return;
	}
	if (integrated && (["managed-bind", "managed-run", "managed-serve"].includes(command) || command === "recovery" &&
		["open", "restart-unbound", "restart-unstarted", "adopt", "prepare", "failure", "verify"].includes(arg(args, "--action")))) {
		if (realpathSync(process.cwd()) !== realpathSync(root)) throw new WorkflowPreparationError("dev-env: run the producer from the state root");
		const source = loadLane(lanePath);
		const current = issueEntry(source, Number(arg(args, "--issue")));
		const accepted = current.facts?.preflight?.value;
		if (!accepted) throw new WorkflowPreparationError("dev-env: no accepted contract");
		validatePreflight(accepted);
		if (isolatedLane(root, source.lane_id)) throw new WorkflowPreparationError("dev-env: use the sealed isolated execution profile");
		process.exitCode = executeWithEnvironment(root, accepted, fileURLToPath(import.meta.url),
			[command, ...args.filter(arg => arg !== "--dev-env")]);
		return;
	}
	const registration = command === "recovery" && arg(args, "--action") === "bind"
		? await awaitDispatchRegistration(root, arg(args, "--task-id")) : undefined;
	const adjustment = adjustments.includes(command);
	const capture = ["checkpoint", "resume"].includes(command);
	const retryWrite = ["enable-recovery-budget", "begin-retry", "interrupt-retry"].includes(command);
	const attemptWrite = ["independent-attempt", "bind-attempt-preflight", "require-ownership", "cleanup-remote"].includes(command);
	if (membership || adjustment || capture || retryWrite || attemptWrite) {
		const laneRelativePath = relative(realpathSync(root), lanePath);
		if (laneRelativePath === ".." || laneRelativePath.startsWith(`..${sep}`)) {
			throw new TypeError("Membership changes require a lane file inside the root repository");
		}
	}
	let release = (membership || adjustment || capture || retryWrite || attemptWrite || preparationBlocker || ["record", "set-fact", "approve-merge", "clear-blocker", "recovery", "isolate-fix-back"].includes(command))
		? await lockLane(lanePath) : null;
	let releaseVerification;
	try {
	let lane = loadLane(lanePath);
	let privateLane;
	try {
		privateLane = isolatedLane(root, lane.lane_id);
		if (privateLane && (Object.keys(lane.issues).length !== 1 || !lane.issues[privateLane.issue]
			|| lanePath !== resolve(root, executionLaneDirectory, `${lane.lane_id}.json`)
			|| lane.issues[privateLane.issue].branch !== privateLane.branch
			|| ["add-issue", "insert-prerequisite", "isolate-fix-back", "independent-attempt"].includes(command))) {
			throw new TypeError("isolated fix-back: private lane identity changed");
		}
	} catch (error) {
		throw new WorkflowPreparationError(error.message);
	}
	const checkOwner = (current, number) => {
		const policy = current.ownership?.[number];
		if (!policy) return;
		const grants = readLeadInput(root, arg(args, "--ownership-file"));
		const token = grants.tokens?.[number];
		return assertIssueOwnership({ ...policy, hostId: grants.hostId, token, root, lanePath, issue: number });
	};
	const preserve = entry => {
		if (!entry.facts?.preflight || !existsSync(resolve(root, ".worktrees", entry.branch))) return null;
		let saved;
		try {
			saved = checkpoint(root, lane, entry);
			delete entry.checkpoint_error;
		} catch (error) {
			// Preserve the last usable checkpoint and let independent siblings proceed.
			entry.checkpoint_error = { reason: "checkpoint-unavailable", message: error.message };
			return entry.checkpoint_error;
		}
		if (entry.checkpoint?.id !== saved.id) {
			if (entry.checkpoint) (entry.checkpoint_history ??= []).push(entry.checkpoint.id);
			entry.checkpoint = saved;
		}
		return saved;
	};
	if (adjustment) {
		const change = adjustLane(root, lane, command, args);
		for (const entry of Object.values(lane.issues)) {
			if (paused(lane, entry.issue) || change.before?.includes(entry.issue) || entry.reassessment) preserve(entry);
		}
		saveLane(lanePath, lane);
		process.stdout.write(`${JSON.stringify(change)}\n`);
		return;
	}
	const captureStates = () => {
		const entries = args.includes("--issue") ? [issueEntry(lane, Number(arg(args, "--issue")))] : Object.values(lane.issues);
		const states = entries.map(entry => {
			const recovery = entry.facts?.["implementation-recovery"]?.value;
			const saved = preserve(entry);
			return { issue: entry.issue, checkpoint: saved, recovery: recovery?.stage, blocker: entry.blocker,
				reassessment: entry.reassessment, pause: paused(lane, entry.issue) ? lane.pause : undefined };
		});
		saveLane(lanePath, lane);
		release();
		release = null;
		if (command === "checkpoint") {
			process.stdout.write(`${JSON.stringify(states)}\n`);
			return;
		}
		if (integrated) ensureEnvironment(root, ["base"]);
		const rows = snapshotAll().filter(row => entries.some(entry => entry.issue === row.issue));
		process.stdout.write(`${JSON.stringify(states.map(state => ({ ...state,
			...(guided ? { guide: rows.find(row => row.issue === state.issue).guide } : {}),
			decision: rows.find(row => row.issue === state.issue).decision })), null, 2)}\n`);
		return;
	};
	if (command === "add-issue") {
		const { issue } = membership;
		if (Object.hasOwn(lane.issues, issue)) {
			throw new TypeError(`issue ${issue} is already in this lane`);
		}
		const addition = observeIssueAddition(root, membership);
		const sequence = nextAdditionSequence(lane.issues, addition.issue.repository);
		lane.issues[issue] = { ...newLaneIssue(issue, [], false), addition: { ...addition, sequence } };
		saveLane(lanePath, lane);
		process.stdout.write("ok\n");
		return;
	}
	const invalidateReadiness = (number, force = false) => {
		if (lane.preflight_overlap !== 1) return;
		const current = issueEntry(lane, number);
		const fact = current.facts?.["review-readiness"];
		if (fact?.value?.active !== true) return;
		const obs = observeIssue(root, lane, number);
		if (force || !reviewReadinessState({ issue: number,
			obs: { ...obs, facts: current.facts }, decision: decideNext(current, obs, { includeRetry: false }) }).current) {
			fact.value.active = false;
		}
	};

	const observeCoordinated = (fresh, { invalidate = false } = {}) => {
		assertPredictedConflicts(fresh.predicted_conflicts, Object.keys(fresh.issues).map(Number));
		const repositories = observeLaneRepositories(root, fresh.issues);
		const snapshots = Object.keys(fresh.issues).map((key) => {
			const n = Number(key);
			const obs = observeIssue(root, fresh, n, { repositories });
			const recovery = fresh.issues[key].facts?.["implementation-recovery"]?.value;
			const missingAdmission = privateLane && obs.hasNewCommits &&
				(recovery?.stage !== "recorded" || recovery.isolatedHead !== obs.headSha);
			let decision = adjustmentDecision(fresh, fresh.issues[key], obs) ?? (recovery && recovery.stage !== "recorded"
				? { action: "blocked", reason: "implementation-recovery-pending", stage: recovery.stage }
				: missingAdmission ? { action: "blocked", reason: "isolated-head-not-admitted" }
				: decideNext(fresh.issues[key], obs, { includeRetry: false }));
			const current = fresh.issues[key];
			if (current.independent_attempts && !["blocked", "observation-failed", "done", "wait-dependencies", "preflight"].includes(decision.action)) {
				const selected = current.independent_attempts.selected;
				try {
					requireIndependentPreflight(current, obs.preflight, current.facts.preflight?.independent_attempt);
					if (obs.hasNewCommits && (recovery?.stage !== "recorded" || recovery.independentHead !== obs.headSha ||
						!current.facts["independent-admission"])) throw new Error("unadmitted independent head");
					if (["create-pr", "push", "merge"].includes(decision.action)) {
						const approval = readLeadInput(root, arg(args, "--attempt-approval"));
						guardIndependentAttempt(root, fresh, n, { observation: attemptObservation(root), approval, head: obs.headSha,
							publication: obs.pr ? { branch: selected.branch, remote_head: obs.pr.headSha, pr: obs.pr.number } : undefined });
					}
					if (decision.action === "cleanup" && current.approvals.cleanup?.pr !== obs.pr?.number) {
						decision = { action: "request-cleanup-approval", pr: obs.pr.number, repository: selected.repository };
					}
				} catch (error) {
					decision = { action: "blocked", reason: "independent-attempt-guard", error: error.message };
				}
			}
			if (!["blocked", "done", "observation-failed"].includes(decision.action)) {
				try { checkOwner(fresh, n); }
				catch (error) { decision = { action: "blocked", reason: "issue-ownership", error: error.message }; }
			}
			if (!["blocked", "observation-failed", "wait-dependencies", "preflight", "done"].includes(decision.action)) {
				if (current.checkpoint_error) decision = { action: "blocked", ...current.checkpoint_error };
				else if (current.checkpoint?.dirty && obs.worktree &&
					run(obs.worktree, "git", ["--no-optional-locks", "status", "--porcelain=v1"]) !== "") {
					decision = { action: "blocked", reason: "checkpoint-awaiting-adoption", checkpoint: current.checkpoint.id };
				}
			}
			if (privateLane && ["create-pr", "push", "merge"].includes(decision.action)) {
				try {
					assertRecoveryLead(root);
					obs.isolationDecision = observeIsolationDecision(root, privateLane.source, decision.action,
						obs.headSha, arg(args, "--isolation-decision", null),
						obs.pr ? { number: obs.pr.number, branch: obs.branch, headSha: obs.pr.headSha } : null);
				} catch (error) {
					decision = { action: "blocked", reason: "input-preparation", fix_back_eligible: false, error: error.message };
				}
			}
			return {
				issue: n,
				decision,
				obs: {
							...obs,
							attempts: fresh.issues[key].attempts,
							facts: fresh.issues[key].facts,
						},
			};
		});
		// Legacy lanes take the exact old observation path, without ancestry probes.
		if (fresh.preflight_overlap === 1) {
			const accepted = snapshots.filter(row => overlapPreflightStatus(row).valid);
			const merged = accepted.filter(row => row.obs.pr?.state === "MERGED");
			for (const row of accepted.filter(row => row.decision.action === "review")) {
				const related = merged.filter(sibling => sibling.issue !== row.issue &&
					sameSnapshotRepository(row, sibling) &&
					row.obs.preflight.predicted_files.some(file => sibling.obs.preflight.predicted_files.includes(file)));
				if (!related.length) continue;
				const base = run(root, "git", ["rev-parse", "--verify", `refs/remotes/origin/${fresh.base_branch}^{commit}`]);
				const ancestor = (commit, target) => {
					if (!/^[a-f0-9]{40}$/u.test(commit ?? "") || !target ||
						run(root, "git", ["rev-parse", "--verify", `${commit}^{commit}`]) !== commit) return null;
					try {
						execFileSync("git", ["merge-base", "--is-ancestor", commit, target],
							{ cwd: root, stdio: ["ignore", "pipe", "pipe"] });
						return true;
					} catch (error) {
						if (error.status === 1) return false;
						return null;
					}
				};
				row.obs.overlapIntegrations = related.map(sibling => ({
					issue: sibling.issue, commit: sibling.obs.pr.mergeCommit, base,
					...(row.obs.effectiveRepository ? { repository: row.obs.effectiveRepository } : {}),
					inBase: ancestor(sibling.obs.pr.mergeCommit, base),
					inHead: ancestor(sibling.obs.pr.mergeCommit, row.obs.headSha),
				}));
			}
		}
		const legacy = coordinateGeneratedIntegration(fresh, snapshots);
		let changed = false;
		const deactivate = (row) => {
			const fact = fresh.issues[String(row.issue)].facts?.["review-readiness"];
			if (fact?.value?.active === true && !reviewReadinessState(row).current) {
				fact.value.active = false;
				changed = true;
			}
		};
		if (invalidate && fresh.preflight_overlap === 1) legacy.forEach(deactivate);
		const coordinated = coordinatePreflightOverlap(fresh, legacy);
		if (invalidate && fresh.preflight_overlap === 1) coordinated.forEach(deactivate);
		return { coordinated, changed, repositories };
	};

	// Watch runs for a long time: re-load the lane file every tick so
	// facts/approvals recorded by concurrent operator commands are seen.
	let originalLaneDefaultRepository;
	const snapshotAll = (withObservations = false, previous = null) => {
		const unlock = lane.preflight_overlap === 1 ? lockLane(lanePath) : null;
		let fresh;
		let coordinated;
		let laneRepositories;
		try {
		fresh = loadLane(lanePath);
		let changed;
		({ coordinated, changed, repositories: laneRepositories } = observeCoordinated(fresh, { invalidate: true }));
		const now = Date.now();
		for (const row of coordinated) row.decision = withRetryDecision(fresh.issues[row.issue], row.decision, now);
		if (fresh.preflight_overlap === 1) {
			const outputIssue = command === "plan" ? Number(arg(args, "--issue")) : null;
			const watchReviews = command === "watch" ? new Set(summarizeTransitions(previous, coordinated).changes
				.filter(change => change.to === "review").map(change => change.issue)) : null;
			const grants = coordinated.filter(row => reviewReadinessState(row).grantable &&
				(command === "resume" ? !args.includes("--issue") || row.issue === Number(arg(args, "--issue"))
					: command === "plan" ? row.issue === outputIssue : command === "watch"
					? watchReviews.has(row.issue) : command === "plan-all") &&
				!reviewReadinessState(row).current);
			if (grants.length) {
				const sequences = Object.values(fresh.issues).map(entry => entry.facts?.["review-readiness"]?.value?.sequence)
					.filter(value => Number.isSafeInteger(value) && value > 0);
				const sequence = Math.max(0, ...sequences) + 1;
				if (!Number.isSafeInteger(sequence)) throw new TypeError("review-readiness sequence exhausted");
				for (const row of grants) {
					const state = reviewReadinessState(row);
					const entry = fresh.issues[String(row.issue)];
					entry.facts ??= {};
					entry.facts["review-readiness"] = { head: row.obs.headSha,
						value: { policy_sha256: state.policy.sha256, sequence, active: true } };
					row.obs.facts = entry.facts;
				}
				changed = true;
			}
			if (changed) saveLane(lanePath, fresh);
		}
		} finally {
			unlock?.();
		}
		// Supplementary network work cannot affect the committed decisions or
		// readiness grants and must not delay a concurrent record writer.
		if (fresh.preflight_overlap === 1 && ["plan", "plan-all", "watch", "resume"].includes(command)) {
			const candidatesByRepository = new Map();
			const cache = !laneRepositories && originalLaneDefaultRepository
				? { defaultRepository: originalLaneDefaultRepository } : {};
			for (const row of coordinated) {
				const repository = row.obs.effectiveRepository;
				if (!candidatesByRepository.has(repository)) {
					candidatesByRepository.set(repository,
						externalOverlapCandidates(root, lanePath, fresh, coordinated, { repository, laneRepositories, cache }));
				}
				const valid = evaluatePreflight(row.obs.preflight, { ...row.obs, issue: row.issue }).valid;
				row.obs.externalOverlaps = externalOverlapObservation(valid ? row.obs.preflight.predicted_files : null,
					candidatesByRepository.get(repository));
			}
			if (!laneRepositories && cache.defaultRepository) originalLaneDefaultRepository = cache.defaultRepository;
		}
		if ((fresh.preflight_overlap === 1 || fresh.predicted_conflicts?.some((hint) => hint.generated)) &&
			["plan", "plan-all", "watch", "resume"].includes(command)) {
			for (const row of coordinated) recordObservation(fresh.lane_id, row);
		}
		return coordinated.map(({ obs, ...row }) =>
			({ ...row, ...(obs.externalOverlaps ? { externalOverlaps: obs.externalOverlaps } : {}),
				...(guided ? { guide: stageGuide(fresh.issues[row.issue], row.decision) } : {}),
				...(withObservations ? { obs } : {}) }));
	};

	if (capture) return captureStates();
	if (command === "enable-recovery-budget") {
		if (!lane.retry_budget && Object.values(lane.issues).some(e => e.retry_recovery)) throw new TypeError("unexpected retry state");
		lane.retry_budget = RETRY_BUDGET_VERSION;
		saveLane(lanePath, lane);
		process.stdout.write("ok\n");
		return;
	}
	if (command === "retro-inventory") {
		const inventory = captureInventory(root, lane.lane_id, Object.values(lane.issues).map(entry => entry.issue));
		process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
		return;
	}
	if (["retro-plan", "retro-evidence", "retro-report"].includes(command)) {
		const snapshots = snapshotAll(true);
		const request = retrospectiveRequest(root, lane.lane_id, snapshots);
		const result = command === "retro-evidence"
			? retrospectiveEvidence(root, lane.lane_id, snapshots)
			: command === "retro-report" && request.action === "retro"
			? recordRetrospective(root, request, retroInput(root, args))
			: request;
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
		return;
	}

	if (command === "plan-all") {
		const withRetro = args.includes("--with-retro");
		const snapshots = snapshotAll(withRetro);
		const issues = snapshots.map(({ issue, decision, externalOverlaps, guide }) => ({
			issue,
			decision,
			...(guide ? { guide } : {}),
			...(externalOverlaps ? { externalOverlaps } : {}),
		}));
		const retrospective = withRetro
			? retrospectiveRequest(root, lane.lane_id, snapshots)
			: null;
		process.stdout.write(
			`${
				JSON.stringify(
					withRetro
						? {
							issues,
							retrospective,
							settled: issues.every((item) =>
								item.decision.action === "done"
							) && retrospective.action === "done",
						}
						: issues,
					null,
					2,
				)
			}\n`,
		);
		return;
	}
	if (command === "watch") {
		// Auto-tick: re-observe the lane, print ONLY decision transitions,
		// exit 0 when the lane settles (every issue done or blocked). This
		// closes the dependent-release wake gap without any journal: each
		// tick is a fresh GitHub/git observation.
		const intervalSec = Number(arg(args, "--interval", "60"));
		const once = args.includes("--once");
		// A decision that stops moving is owed an operator action; transitions
		// alone hide that (issue 3400 sat in `review` for hours unnoticed).
		// Fires at every threshold multiple; 0 disables.
		const stallAfter = Number(arg(args, "--stall-after", "15"));
		const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
		const loop = async () => {
			let prev = null;
			let stallCounts = null;
			// Observation spans belong to this watcher, never to native task runtime.
			const observedSince = new Map();
			for (;;) {
				const next = snapshotAll(true, prev);
				const observedAt = performance.now();
				const byIssue = new Map(next.map(row => [row.issue, row.decision]));
				const { changes, settled } = summarizeTransitions(prev, next);
				for (const row of next) {
					if (row.obs.externalOverlaps && JSON.stringify(row.obs.externalOverlaps) !==
						JSON.stringify(prev?.find(item => item.issue === row.issue)?.obs.externalOverlaps)) {
						process.stdout.write(`${new Date().toISOString()} OBSERVATION issue ${row.issue}: externalOverlaps=${JSON.stringify(row.obs.externalOverlaps)}\n`);
					}
				}
				for (const c of changes) {
					const decision = byIssue.get(c.issue);
					const start = observedSince.get(c.issue);
					observedSince.set(c.issue, observedAt);
					if (c.to === "fix-back" && decision.reason === "ci-failing") {
						captureRetroCi(root, loadLane(lanePath), c.issue);
					}
					const fields = [`${new Date().toISOString()} issue ${c.issue}: ${c.from ?? "(start)"} -> ${c.to}`];
					if (c.reason) fields.push(`reason=${c.reason}`);
					if (start !== undefined && c.from) fields.push(`previousObservedMs=${Math.floor(observedAt - start)}`);
					if (["wait-preflight-overlap", "wait-generated-integration"].includes(c.to)) {
						fields.push(`siblings=${JSON.stringify(decision.siblings)}`);
					}
					if (decision.overlaps) fields.push(`overlaps=${JSON.stringify(decision.overlaps)}`);
					process.stdout.write(`${fields.join(" ")}\n`);
				}
				const tracked = trackStalls(stallCounts, next, stallAfter, changes);
				stallCounts = tracked.counts;
				for (const s of tracked.stalled) {
					process.stdout.write(
						`${
							new Date().toISOString()
						} STALLED issue ${s.issue}: ${s.action} x ${s.ticks} ticks observedMs=${Math.floor(observedAt - observedSince.get(s.issue))}\n`,
					);
				}
				if (settled) {
					if (next.every((item) => item.decision.action === "done")) {
						const request = retrospectiveRequest(
							root,
							lane.lane_id,
							next,
						);
						if (request.action === "retro") {
							process.stdout.write(
								`RETRO-READY ${JSON.stringify(request)}\n`,
							);
						} else if (request.action === "collect-ci") {
							process.stdout.write(`RETRO-COLLECT ${JSON.stringify(request)}\n`);
						}
					}
					process.stdout.write(
						`LANE-SETTLED ${
							JSON.stringify(
								next.map((r) => ({
									issue: r.issue,
									action: r.decision.action,
								})),
							)
						}\n`,
					);
					return;
				}
				if (once) return;
				prev = next;
				await sleep(intervalSec * 1000);
			}
		};
		await loop();
		return;
	}

	const issue = Number(arg(args, "--issue"));
	let entry = issueEntry(lane, issue);
	const recovery = entry.facts?.["implementation-recovery"]?.value;
	const recoveryPending = recovery && recovery.stage !== "recorded";
	if (command === "cleanup-remote") {
		assertRecoveryLead(realpathSync(root));
		const approval = readLeadInput(root, arg(args, "--cleanup-input"));
		const row = observeCoordinated(lane).coordinated.find(item => item.issue === issue);
		const repository = row.obs.effectiveRepository ?? run(root, "gh", ["repo", "view", "--json", "url", "--jq", ".url"])
			?.replace(/^https:\/\//u, "");
		if (!repository || repository.toLowerCase() !== approval.repository || !repository.startsWith("github.com/") ||
			!matchesRootRepository(root, repository.slice("github.com/".length)) || paused(lane, issue)) {
			throw new TypeError("remote cleanup requires the approved repository and an active issue");
		}
		checkOwner(lane, issue);
		process.stdout.write(`${JSON.stringify(cleanupRemote(root, row, approval))}\n`);
		return;
	}
	if (command === "require-ownership") {
		const authority = arg(args, "--authority");
		const repository = arg(args, "--repository");
		const policy = { authority, repository };
		lane.ownership ??= {};
		if (lane.ownership[issue] && !isDeepStrictEqual(lane.ownership[issue], policy)) throw new TypeError("cannot replace ownership authority");
		if (!authority.trim() || !repository.trim()) throw new TypeError("missing authority or repository");
		lane.ownership[issue] = policy;
		saveLane(lanePath, lane);
		process.stdout.write("ok\n");
		return;
	}
	let owner;
	if (["independent-attempt", "bind-attempt-preflight", "begin-retry", "managed-bind", "managed-run", "managed-serve", "set-fact",
		"approve-merge", "approve-cleanup", "clear-blocker", "isolate-fix-back"].includes(command)
		|| command === "recovery" && arg(args, "--action") !== "return"
		|| command === "record" && JSON.parse(arg(args, "--result-json"))?.ok === true) owner = checkOwner(lane, issue);
	const selected = entry.independent_attempts?.selected;
	if (command === "attempt-source" || command === "independent-attempt") {
		const repository = arg(args, "--repository");
		if (command === "attempt-source") {
			process.stdout.write(`${JSON.stringify(inspectIndependentAttemptSource(root, lane, issue, repository))}\n`);
			return;
		}
		assertRecoveryLead(root);
		if (paused(lane, issue) || entry.reassessment || entry.depends_on.length && observeIssue(root, lane, issue).unmetDependencies.length) {
			throw new WorkflowPreparationError("paused or prerequisites pending");
		}
		const { approval, settlement } = readLeadInput(root, arg(args, "--attempt-input"));
		const next = beginIndependentAttempt(root, lane, issue, { repository, approval, settlement, observation: attemptObservation(root) });
		lane.issues[issue] = next;
		saveLane(lanePath, lane);
		process.stdout.write(`${JSON.stringify(next.independent_attempts.selected)}\n`);
		return;
	}
	if (command === "attempt-preflight" || command === "bind-attempt-preflight") {
		if (!selected || entry.pending_preflight || paused(lane, issue)) throw new WorkflowPreparationError("no eligible preflight");
		const footprint = readLeadInput(root, arg(args, "--footprint-file"));
		const taskId = command === "bind-attempt-preflight" ? arg(args, "--task-id") : undefined;
		const prepared = attemptPreflight(root, selected, footprint, taskId);
		if (taskId) {
			entry.pending_preflight = { ...prepared, footprint };
			saveLane(lanePath, lane);
		}
		process.stdout.write(`${JSON.stringify(prepared)}\n`);
		return;
	}
	if (retryWrite) {
		if (!lane.retry_budget) throw new TypeError("bounded recovery is not enabled");
		const phase = arg(args, "--phase");
		if (command === "begin-retry") {
			const row = observeCoordinated(lane).coordinated.find(row => row.issue === issue);
			const now = Date.now();
			const decision = withRetryDecision(entry, row.decision, now);
			if (!decision.retry || decision.action !== phase) throw new TypeError("no due retry for this phase");
			lane.issues[issue] = beginRetryRecovery(entry, phase, { now, operationId: randomUUID() });
		} else {
			const evidence = arg(args, "--settlement-evidence").trim();
			if (!evidence) throw new TypeError("missing settlement evidence");
			const operationId = arg(args, "--operation-id");
			const stopped = finishInterruptedRecovery(entry, phase, { now: Date.now(), operationId });
			preserve(stopped);
			(stopped.interruptions ??= []).push({ phase, operationId, evidence });
			lane.issues[issue] = stopped;
		}
		saveLane(lanePath, lane);
		process.stdout.write(`${JSON.stringify(lane.issues[issue].retry_recovery)}\n`);
		return;
	}
	const recoveryError = (message) => Object.assign(new TypeError(message),
		{ name: "WorkflowPreparationError", kind: "input-preparation", fix_back_eligible: false });
	if (command === "isolate-fix-back") {
		try {
			const wrapper = JSON.parse(readFileSync(arg(args, "--assignment-file")));
			const input = wrapper.input;
			const repository = /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+)\/issues\/[1-9]\d*$/iu
				.exec(input.issue_url)?.[1];
			const base = run(root, "git", ["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]);
			if (process.platform !== "linux" || !base || !repository || !matchesRootRepository(root, repository)
				|| input.issue_url !== `https://github.com/${repository}/issues/${issue}`
				|| lane.base_branch !== "main" || input.base_branch !== lane.base_branch || input.lane_id !== lane.lane_id
				|| lanePath !== resolve(root, executionLaneDirectory, `${lane.lane_id}.json`)
				|| fileURLToPath(import.meta.url) !== resolve(root, ".agents/skills/execute-lane/scripts/lane-v4-cli.mjs")
				|| run(root, "git", ["branch", "--show-current"]) !== "main"
				|| run(root, "git", ["rev-parse", "HEAD"]) !== base || run(root, "git", ["status", "--porcelain"]) !== ""
				|| entry.addition || entry.depends_on.length || Object.keys(lane.issues).length !== 1) {
				throw recoveryError("requires adopted clean main and a standalone original issue");
			}
			const custody = observeInterruptedFixBack(root, wrapper, entry);
			const obs = observeIssue(root, lane, issue);
			if (obs.observationFailures.length || obs.issueState !== "OPEN" || obs.pr || obs.headSha !== input.starting_head_sha
				|| !obs.preflightPolicy || obs.baseSha !== wrapper.contract.base_sha
				|| decideNext({ ...entry, blocker: null }, obs).reason !== "review-block"
				|| !isDeepStrictEqual(obs.review.blockers, input.blockers)
				|| run(root, "git", ["ls-remote", "--heads", "origin", "refs/heads/main", `refs/heads/${entry.branch}`, `refs/heads/issue-${issue}-isolated`])
					!== `${base}\trefs/heads/main`) {
				throw recoveryError("requires unchanged review blockers, an unpublished branch and an open issue");
			}
			const path = realpathSync(arg(args, "--bwrap"));
			const source = { ...custody, assignment_path: realpathSync(arg(args, "--assignment-file")),
				lane: lanePath, lane_sha256: sha256(readFileSync(lanePath)),
				issue, repository, branch: lane.base_branch, base };
			source.decision = observeIsolationDecision(root, source, command, obs.headSha, arg(args, "--isolation-decision", null));
			const prepared = prepareIsolatedFixBack(root, source, { path, sha256: sha256(readFileSync(path)) });
			process.stdout.write(`${JSON.stringify(prepared)}\n`);
		} catch (error) {
			throw recoveryError(error.message);
		}
		return;
	}
	const managedCommand = ["managed-marker", "managed-bind", "managed-run", "managed-serve", "managed-seal"].includes(command);
	const requestAdoption = command === "recovery" && arg(args, "--action") === "adopt";
	const repairHandoff = requestAdoption && recovery?.stage === "adoption-failed";
	const verificationOnly = args.includes("--verification-only");
	if (verificationOnly && (!requestAdoption || repairHandoff || args.includes("--upstream-repair") || args.includes("--historical-producer"))) {
		throw recoveryError("adoption: verification-only requires a separate candidate handoff");
	}
	const remediation = args.includes("--remediation-file") || args.includes("--approve-remediation");
	if (remediation && (!requestAdoption || verificationOnly || repairHandoff || args.includes("--upstream-repair") ||
		args.includes("--historical-producer") || !args.includes("--remediation-file") || !args.includes("--approve-remediation"))) {
		throw recoveryError("adoption: remediation requires a separate report and explicit approval");
	}
	const replaceWait = args.includes("--replace-wait");
	if (replaceWait && (!requestAdoption || verificationOnly || repairHandoff || remediation ||
		args.includes("--upstream-repair") || args.includes("--historical-producer") ||
		!/^[a-f0-9]{64}$/u.test(arg(args, "--replace-wait")))) {
		throw recoveryError("adoption: wait replacement requires a separate approved session digest");
	}
	const guardedHandoff = verificationOnly || repairHandoff || remediation || replaceWait;
	const retireSource = args.includes("--retire-source");
	if (retireSource && (!(remediation || replaceWait) || !/^[a-f0-9]{64}$/u.test(arg(args, "--retire-source")))) {
		throw recoveryError("adoption: source retirement requires separate approval and a remediation or rejected wait");
	}
	if (command === "recovery" && args.includes("--upstream-repair") && !repairHandoff) {
		throw recoveryError("adoption: upstream repair requires a failed adoption");
	}
	if (guardedHandoff || (recoveryPending && (recovery.baseline || recovery.verificationOnly) && (command === "recovery" || command === "record"))) {
		const budget = entry.retry_recovery;
		checkOwner(lane, issue);
		if (entry.blocker || privateLane || selected || entry.facts.review || entry.facts["local-checks"] ||
			(budget !== undefined && (!Number.isSafeInteger(budget?.used_ms) || budget.used_ms < 0 ||
				budget.used_ms >= RECOVERY_BUDGET_MS || budget.active || Object.keys(budget.pending ?? {}).length))) {
			throw recoveryError("adoption: handoff requires an unblocked first implementation and available budget");
		}
		if ((guardedHandoff || arg(args, "--action", null) === "bind") &&
			(entry.checkpoint_error || entry.checkpoint?.dirty !== false || !matchesCheckpoint(root, lane, entry))) {
			throw recoveryError("adoption: handoff requires a matching clean checkpoint");
		}
	}
	const recoveryObservation = (binding, accepted, captureReturn = false, sourceState = recovery) => {
		if (managedCommand) managedRoots(root, binding);
		else {
			try {
				const producer = sourceState && sourceState.stage !== "recorded" &&
					isDeepStrictEqual(sourceState.binding, binding) && recoveryLeadSource(root, sourceState, captureReturn);
				if (!producer && realpathSync(root) !== realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)))) {
					throw recoveryError("recovery requires the trusted lead checkout");
				}
			} catch (error) {
				throw recoveryError(error.message);
			}
		}
		const obs = observeIssue(root, lane, issue);
		checkRecoveryBinding(binding, accepted, obs);
		return obs;
	};
	const checkRecoveryBinding = (binding, accepted, obs) => {
		const issueUrl = typeof binding.issue_url === "string" ? binding.issue_url : "";
		const repositoryUrl = issueUrl.endsWith(`/issues/${issue}`) ? issueUrl.slice(0, -`/issues/${issue}`.length) : null;
		if (binding.lane_id !== lane.lane_id || binding.issue_number !== issue ||
			binding.base_branch !== lane.base_branch || binding.branch !== obs.branch ||
			resolve(root, binding.worktree) !== obs.worktree ||
			obs.issueState !== "OPEN" || obs.issueSha256 !== accepted.issue_sha256 ||
			obs.baseSha !== accepted.base_sha || obs.observationFailures?.length ||
			(obs.pr?.number ?? null) !== (binding.existing_pr?.number ?? null) ||
			!repositoryUrl || (obs.effectiveRepository && repositoryUrl !== `https://${obs.effectiveRepository}`) ||
			(obs.pr && (obs.pr.state !== "OPEN" ||
				binding.existing_pr.url !== `${repositoryUrl}/pull/${obs.pr.number}`))) {
			throw recoveryError("recovery: live lane/issue/base/branch/worktree/PR binding mismatch");
		}
	};
	if (managedCommand) {
		try {
			if ((selected || privateLane) && !recoveryPending) throw recoveryError("isolated work requires prospective recovery");
			const wrapper = JSON.parse(readFileSync(arg(args, "--assignment-file"), "utf8"));
			const accepted = entry.facts?.preflight?.value;
			if (!accepted || entry.blocker || !isDeepStrictEqual(accepted, wrapper.contract)) {
				throw recoveryError("managed execution requires the accepted lane contract");
			}
			recoveryObservation(wrapper.input, accepted);
			const value = command === "managed-bind" ? arg(args, "--task-id")
				: command === "managed-run" ? arg(args, "--token") : undefined;
			const emit = result => process.stdout.write(`${JSON.stringify(result)}\n`);
			if (command === "managed-serve" || command === "managed-bind" && args.includes("--serve")) {
				if (privateLane || !recoveryPending || !["bound", "followup-bound"].includes(recovery.stage) || args.includes("--token")) {
					throw recoveryError("managed: serve requires a bound, non-isolated auto assignment");
				}
				const task_id = arg(args, "--task-id");
				const execution_id = command === "managed-bind"
					? managedStep(root, "managed-bind-serve", wrapper, task_id, recovery).execution_id
					: arg(args, "--execution-id");
				const receiver = managedStep(root, "managed-serve", wrapper, { task_id, execution_id }, recovery);
				const currentAssignment = () => {
					const fresh = loadLane(lanePath);
					const current = issueEntry(fresh, issue);
					if (fresh.lane_id !== lane.lane_id || fresh.base_branch !== lane.base_branch ||
						current.branch !== entry.branch || current.blocker || current.reassessment || paused(fresh, issue) ||
						!isDeepStrictEqual(current.facts?.preflight?.value, accepted) ||
						!isDeepStrictEqual(current.facts?.["implementation-recovery"]?.value, recovery) ||
						!isDeepStrictEqual(current.independent_attempts?.selected, selected) ||
						!isDeepStrictEqual(fresh.ownership?.[issue], lane.ownership?.[issue]) ||
						!isDeepStrictEqual(JSON.parse(readFileSync(arg(args, "--assignment-file"), "utf8")), wrapper)) {
						throw recoveryError("managed: receiver assignment changed; re-plan");
					}
					checkOwner(fresh, issue);
					return fresh;
				};
				const withClaim = publish => {
					const unlock = lockLane(lanePath);
					try {
						const cwd = resolve(root, wrapper.input.worktree);
						if (realpathSync(cwd) !== cwd ||
							execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim() !== entry.branch) {
							throw recoveryError("managed: receiver checkout changed; re-plan");
						}
						currentAssignment();
						return publish(receiver.observe);
					} finally {
						unlock();
					}
				};
				const run = token => {
					const obs = observeIssue(root, currentAssignment(), issue);
					if (obs.unmetDependencies.length) throw recoveryError("managed: prerequisite pending");
					checkRecoveryBinding(wrapper.input, accepted, obs);
					return managedStep(root, "managed-run", wrapper, token, recovery, withClaim);
				};
				emit(await serveManaged(receiver, run, emit));
				return;
			}
			emit(managedStep(root, command, wrapper, value, recoveryPending ? recovery : null));
		} catch (error) {
			throw recoveryError(error.message);
		}
		return;
	}
	if (command === "recovery") {
		const action = arg(args, "--action");
		const reentry = args.includes("--approve-interrupted-verify");
		if (reentry) {
			const evidence = arg(args, "--settlement-evidence", "").trim();
			const budget = entry.retry_recovery;
			if (action !== "verify" || process.platform !== "darwin" || privateLane || selected ||
				recovery?.stage !== "ordinary-completed" || !recovery.adoption || recovery.adoptionChecks ||
				arg(args, "--approve-interrupted-verify", "") !== recovery.id || !evidence || evidence.startsWith("--") ||
				["--action", "--approve-interrupted-verify", "--settlement-evidence"].some(key => args.indexOf(key) !== args.lastIndexOf(key)) ||
				args.includes("--historical-producer") || entry.facts.review || entry.facts["local-checks"] ||
				(budget !== undefined && (!Number.isSafeInteger(budget?.used_ms) || budget.used_ms < 0 ||
					budget.used_ms >= RECOVERY_BUDGET_MS || budget.active || Object.keys(budget.pending ?? {}).length))) {
				throw recoveryError("recovery: interrupted verification requires approval for this pending macOS adoption and settlement evidence");
			}
			assertRecoveryLead(root);
		}
		const accepted = entry.facts?.preflight?.value;
		const restarting = action === "restart-unbound";
		const adopting = action === "adopt";
		const unstarted = action === "restart-unstarted";
		const reservedOpen = unstarted && recovery?.stage === "open";
		if (["open", "restart-unbound", "restart-unstarted", "adopt", "prepare"].includes(action) &&
			(paused(lane, issue) || entry.reassessment || entry.depends_on.length && observeIssue(root, lane, issue).unmetDependencies.length)) {
			throw recoveryError("recovery: paused, reassessment or prerequisite pending");
		}
		if (adopting) {
			if (recovery?.stage === "failure" && (entry.blocker || entry.checkpoint?.dirty ||
				entry.retry_recovery?.active || entry.retry_recovery?.used_ms >= 1_200_000 ||
				!matchesCheckpoint(root, lane, entry))) {
				throw recoveryError("adoption: failed candidate requires a matching clean checkpoint and available budget");
			}
			if (privateLane || selected || !accepted || entry.checkpoint_error || !entry.checkpoint || entry.checkpoint.id !== arg(args, "--checkpoint")
				|| !arg(args, "--settlement-evidence").trim() || entry.blocker &&
				(!["child-contract-error", "input-preparation"].includes(entry.blocker.type)
					|| !["implement", "fix-back"].includes(entry.blocker.phase))) {
				throw recoveryError("adoption: checkpoint, terminal ownership and eligible assignment required");
			}
		} else if (restarting || reservedOpen) {
			if (!accepted || recovery?.stage !== "open" || entry.blocker?.type !== "child-contract-error"
				|| entry.blocker.phase !== "implement") throw recoveryError("recovery: unbound restart requires an open implementation contract error");
		} else if (!accepted || entry.blocker) throw recoveryError("recovery requires an accepted contract and unblocked lane");
		if (unstarted && (privateLane || selected || entry.checkpoint_error || !entry.checkpoint ||
			entry.checkpoint.id !== arg(args, "--checkpoint") || entry.checkpoint.dirty || entry.checkpoint.files.length ||
			entry.checkpoint.head !== recovery?.binding?.starting_head_sha || !matchesCheckpoint(root, lane, entry) ||
			entry.retry_recovery?.active || entry.retry_recovery?.used_ms >= 1_200_000)) {
			throw recoveryError("recovery: unstarted restart requires an unchanged empty checkpoint and available budget");
		}
		if (!["open", "adopt", "restart-unbound", "restart-unstarted", "bind", "return", "recover-format", "failure", "prepare", "verify", "admit"].includes(action)) {
			throw recoveryError("recovery: unknown action");
		}
		let argument;
		let report;
		try {
			if (remediation) report = JSON.parse(readFileSync(arg(args, "--remediation-file"), "utf8"));
			argument = action === "open" || restarting || adopting || reservedOpen ? JSON.parse(readFileSync(arg(args, "--assignment-file"), "utf8"))
				: action === "bind" ? arg(args, "--task-id")
				: action === "failure" ? arg(args, "--validation") : undefined;
		} catch (error) {
			throw recoveryError(`recovery: unavailable input: ${error.message}`);
		}
		if (action === "open" || adopting || restarting || unstarted || action === "recover-format") assertRecoveryLead(root);
		if (selected && action === "open" && !entry.facts["independent-admission"]) requireIndependentDispatch(entry, argument.input);
		if (action === "verify") {
			if (!recovery || typeof recovery.id !== "string" || !/^[a-f0-9]{32}$/u.test(recovery.id)) {
				throw recoveryError("recovery: no valid prospective run");
			}
			if (paused(lane, issue) || entry.reassessment) throw recoveryError("recovery: paused or reassessment pending");
			// Never queue behind a verifier while holding the lane it needs to publish.
			try {
				releaseVerification = lockLane(`${lanePath}.verify-${issue}`, 0);
			} catch (error) {
				throw recoveryError(`recovery: verification already active or lock unavailable: ${error.message}`);
			}
			release();
			release = null;
		}
		const before = recoveryObservation(action === "open" || restarting || adopting ? argument.input : recovery?.binding ?? {},
			accepted, action === "return", adopting || unstarted ? null : recovery);
		if (adopting && argument.input.mode === "fix-back" && entry.checkpoint.dirty &&
			!scopedCheckpointFiles(entry.checkpoint.files, accepted)) {
			if (before.headSha !== argument.input.starting_head_sha || !before.preflightPolicy || !before.review ||
				validateReviewFact(before.review, before.headSha, before.preflightPolicy).verdict !== "block" ||
				!isDeepStrictEqual(before.review.blockers, argument.input.blockers)) {
				throw recoveryError("adoption: integrated fix-back requires the current review blockers");
			}
		}
		// The current pause disappears on resume, but its append-only history survives.
		const pauseGeneration = (state) => (state.adjustments ?? []).filter(change =>
			change.command === "pause" || change.command === "resume-lane" ||
			(change.command === "insert-prerequisite" && change.scope === "lane")).length;
		const refreshVerification = (obs) => {
			release = lockLane(lanePath);
			const fresh = loadLane(lanePath);
			const current = fresh.issues[issue];
			if (fresh.lane_id !== lane.lane_id || fresh.base_branch !== lane.base_branch ||
				pauseGeneration(fresh) !== pauseGeneration(lane) ||
				!current?.facts || paused(fresh, issue) || current.reassessment || current.blocker || obs.unmetDependencies.length ||
				!isDeepStrictEqual(current.depends_on, entry.depends_on) || current.branch !== entry.branch ||
				!isDeepStrictEqual(current.addition, entry.addition) ||
				!isDeepStrictEqual(current.facts.preflight, entry.facts.preflight) ||
				!isDeepStrictEqual(current.facts["implementation-recovery"], entry.facts["implementation-recovery"]) ||
				!isDeepStrictEqual(current.independent_attempts?.selected, selected) ||
				!isDeepStrictEqual(current.retry_recovery, entry.retry_recovery) ||
				((reentry || recovery.baseline || recovery.verificationOnly) && (current.facts.review || current.facts["local-checks"])) ||
				!isDeepStrictEqual(fresh.ownership?.[issue], lane.ownership?.[issue]) ||
				!isDeepStrictEqual(checkOwner(fresh, issue), owner) ||
				!before.headSha || obs.headSha !== before.headSha ||
				run(obs.worktree, "git", ["branch", "--show-current"]) !== current.branch ||
				run(obs.worktree, "git", ["rev-parse", "HEAD"]) !== before.headSha ||
				run(obs.worktree, "git", ["--no-optional-locks", "status", "--porcelain=v1"]) !== "") {
				throw recoveryError("recovery: verification assignment changed or paused; re-plan");
			}
			lane = fresh;
			entry = current;
		};
		if (action === "verify") {
			refreshVerification(before);
			// A dead CLI drops its SQLite lock, not its child or its exclusive streams.
			// Even one partial stream is prior execution, never permission to retry.
			const dir = resolve(realpathSync(root), ".omo/implementation-recovery", recovery.id);
			try {
				if (realpathSync(dir) !== dir || (!reentry && readdirSync(dir).some(name =>
					name === "interrupted-verify.json" || /^(?:probe-)?(?:adopt|check)-/u.test(name)))) {
					throw new TypeError("prior verification evidence or invalid run; inspect original execution");
				}
				if (reentry) argument = { approval: recovery.id, evidence: arg(args, "--settlement-evidence").trim() };
			} catch (error) {
				throw recoveryError(`recovery: ${error.message}`);
			}
			release();
			release = null;
		}
		if (unstarted) argument = { checkpoint: entry.checkpoint, wrapper: argument };
		if (adopting) {
			if (entry.blocker && entry.blocker.phase !== argument.input.mode) throw recoveryError("adoption: phase mismatch");
			argument = { checkpoint: entry.checkpoint.id, wrapper: argument,
				...(retireSource ? { retirement: { approval: arg(args, "--retire-source"),
					settlement: JSON.parse(arg(args, "--settlement-evidence")) } } : {}),
				...(replaceWait ? { replaceWait: arg(args, "--replace-wait") } : {}),
				...(remediation ? { remediation: report, approval: arg(args, "--approve-remediation") } : {}),
				...(verificationOnly ? { verificationOnly: true } : {}),
				...(repairHandoff ? { upstreamRepair: arg(args, "--upstream-repair") } : {}),
				historical: args.includes("--historical-producer") ||
					(!verificationOnly && process.platform === "linux" && recovery?.stage === "return-pending" && !entry.checkpoint.dirty && !recovery.adoption) };
		}
		const persistRecovery = (state) => {
			entry.facts["implementation-recovery"] = { value: state };
			invalidateReadiness(issue, true);
			saveLane(lanePath, lane);
		};
		const beforeVerification = (index) => {
			refreshVerification(index === 0 ? before : recoveryObservation(recovery.binding, accepted));
			release();
			release = null;
		};
		const outcome = recoveryStep(root, accepted, recovery, action, argument, registration, {
			capture: persistRecovery,
			observe: (binding) => {
				try {
					recoveryObservation(binding, accepted);
				} catch (error) {
					throw new WorkflowPreparationError(error.message);
				}
			},
		}, action === "verify" ? beforeVerification : undefined);
		if (action !== "return") {
			const after = recoveryObservation(outcome.state.binding, accepted, false, adopting || unstarted ? outcome.state : recovery);
			if (action === "verify") refreshVerification(after);
		}
		if (unstarted) {
			checkUnstartedPredecessor(root, outcome.state, null, entry.checkpoint);
			checkOwner(lane, issue);
			if (!matchesCheckpoint(root, lane, entry)) throw recoveryError("recovery: checkpoint changed during restart");
		}
		if (adopting) {
			if (guardedHandoff) {
				checkOwner(lane, issue);
				if (!matchesCheckpoint(root, lane, entry)) throw recoveryError("adoption: checkpoint changed during handoff");
			}
			(entry.handoffs ??= []).push({ checkpoint: entry.checkpoint.id, blocker: entry.blocker,
				evidence: arg(args, "--settlement-evidence"), execution: outcome.state.id });
			entry.blocker = null;
		}
		const retiredBlocker = restarting || reservedOpen ? entry.blocker : null;
		if (reservedOpen) entry.blocker = null;
		if (restarting) {
			entry.blocker = null;
			entry.attempts.implement = 0;
			if (entry.retry_telemetry) delete entry.retry_telemetry.implement;
		}
		persistRecovery(outcome.state);
		if (["incomplete", "blocked"].includes(outcome.output.status) && preserve(entry)) saveLane(lanePath, lane);
		if (restarting || reservedOpen) recordRetroEvent(root, lane.lane_id, issue, "incident", {
			action, phase: "implement", blocker: retiredBlocker,
			recovery_id: recovery.id, next_recovery_id: outcome.state.id,
		});
		if (outcome.output.status === "incomplete") {
			process.stderr.write(`${JSON.stringify(outcome.output)}\n`);
			process.exitCode = 2;
		} else if (outcome.output.status === "blocked") {
			process.stderr.write(`${JSON.stringify(outcome.output)}\n`);
			process.exitCode = 1;
		} else process.stdout.write(`${JSON.stringify(outcome.output)}\n`);
		return;
	}
	if (command === "approve-cleanup") {
		const decision = selected ? observeCoordinated(lane).coordinated.find(row => row.issue === issue).decision
			: decideNext(entry, observeIssue(root, lane, issue));
		if (decision.action !== "request-cleanup-approval") {
			throw new TypeError("approve-cleanup requires an added issue currently awaiting cleanup approval");
		}
		entry.approvals.cleanup = { repository: decision.repository, pr: decision.pr };
		saveLane(lanePath, lane);
		process.stdout.write("ok\n");
		return;
	}
	const reviewParked = entry.blocker?.type === "input-preparation" && entry.blocker.phase === "review" &&
		["prior-head-red-unavailable", nodeGateFailure].includes(entry.blocker.reason);
	const requireReviewCheckout = (obs) => {
		const commonDir = run(root, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
		const checkout = run(obs.worktree, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel", "HEAD"]);
		if (!commonDir || checkout !== `${commonDir}\n${realpathSync(obs.worktree)}\n${obs.headSha}` ||
			run(obs.worktree, "git", ["branch", "--show-current"]) !== obs.branch ||
			run(obs.worktree, "git", ["--no-optional-locks", "status", "--porcelain=v1"]) !== "") {
			throw new TypeError("Issue is not eligible without its current clean implementation checkout");
		}
	};
	const requireNodeGateOwner = () => {
		assertRecoveryLead(realpathSync(root));
		checkOwner(lane, issue);
		if (privateLane || entry.independent_attempts || recoveryPending || entry.pending_preflight ||
			entry.retry_recovery?.active || Object.keys(entry.retry_recovery?.pending ?? {}).length) {
			throw new TypeError("Original Node gate requires uncontested review authority");
		}
		releaseVerification = lockLane(`${lanePath}.verify-${issue}`, 0);
	};
	const observeReviewAdmission = () => {
		if (selected && (!entry.facts["independent-admission"] || recovery?.independentHead !== run(root, "git", ["rev-parse", entry.branch]))) {
			throw recoveryError("independent review requires managed admission at the selected head");
		}
		if (entry.reassessment || paused(lane, issue) || entry.depends_on.length && observeIssue(root, lane, issue).unmetDependencies.length) {
			return { obs: observeIssue(root, lane, issue), admits: false };
		}
		if (recoveryPending) throw recoveryError("recovery: review requires recorded implementation admission");
		if (privateLane && (recovery?.stage !== "recorded" ||
			recovery.isolatedHead !== run(root, "git", ["rev-parse", entry.branch]))) {
			throw recoveryError("isolated fix-back: review requires independent admission");
		}
		const retired = entry.facts?.["retired-review-sequence"];
		if (reviewParked || lane.preflight_overlap !== 1 || (!retired && !args.includes("--review-sequence"))) {
			return { obs: observeIssue(root, lane, issue), admits: !reviewParked };
		}
		// Submissions need the current coordinated decision, but only planning can update grants.
		const { coordinated } = observeCoordinated(lane);
		const row = coordinated.find(row => row.issue === issue);
		const { obs, decision } = row;
		const raw = arg(args, "--review-sequence", "");
		const sequence = Number(raw);
		const readiness = reviewReadinessState(row);
		const admits = decision.action === "review" && obs.issueState === "OPEN" &&
			(!obs.pr || obs.pr.state === "OPEN") && readiness.current && sequence === readiness.sequence &&
			String(sequence) === raw && (!retired || sequence > retired.value);
		return { obs, admits };
	};

	if (preparationBlocker) {
		if (lane.preflight_overlap !== 1) {
			throw new TypeError("Review-preparation blocker requires preflight_overlap: 1");
		}
		const replay = isDeepStrictEqual(entry.blocker, preparationBlocker);
		if (entry.blocker != null && !replay) {
			throw new TypeError("Issue already has a different blocker");
		}
		const grant = entry.facts?.["review-readiness"];
		const { head_sha, policy_sha256, sequence } = preparationBlocker;
		if (grant?.head !== head_sha || grant.value.policy_sha256 !== policy_sha256 ||
			grant.value.sequence !== sequence || grant.value.active !== !replay) {
			throw new TypeError("Review-preparation blocker requires the exact review grant");
		}
		// For a replay, observe past this blocker without giving back its priority.
		const observedLane = replay ? { ...lane, issues: { ...lane.issues, [issue]: { ...entry, blocker: null } } } : lane;
		const { coordinated } = observeCoordinated(observedLane);
		const { obs, decision } = coordinated.find(row => row.issue === issue);
		if (!(decision.action === "review" || (replay && decision.action === "wait-preflight-overlap")) ||
			obs.issueState !== "OPEN" || (obs.pr && (obs.pr.state !== "OPEN" || obs.pr.headSha === head_sha)) ||
			!obs.worktree || obs.headSha !== head_sha || obs.preflightPolicy?.sha256 !== policy_sha256) {
			throw new TypeError("Issue is not eligible for a review-preparation blocker on this grant");
		}
		if (preparationBlocker.reason === nodeGateFailure) {
			requireNodeGateOwner();
			if (replay || sequence <= (entry.facts["retired-review-sequence"]?.value ?? 0)) {
				throw new TypeError("Original Node gate requires an active, unretired grant");
			}
			const failed = originalNodeClose(obs, "failed");
			if (failed.run_id !== preparationBlocker.run_id || failed.tree_sha !== preparationBlocker.tree_sha ||
				failed.contract_sha256 !== preparationBlocker.contract_sha256) {
				throw new TypeError("Original Node failure does not match the requested run");
			}
			Object.assign(preparationBlocker, failed);
		}
		requireReviewCheckout(obs);
		if (!replay) {
			entry.blocker = preparationBlocker;
			grant.value.active = false;
			entry.facts["retired-review-sequence"] = { value: sequence,
				...(preparationBlocker.reason === nodeGateFailure ? { cause: preparationBlocker } : {}) };
			saveLane(lanePath, lane);
		}
		process.stdout.write("ok\n");
		return;
	}

	if (command === "retro-record") {
		const kind = arg(args, "--kind");
		if (!["review", "implementer", "incident", "stage-lifecycle"].includes(kind)) {
			throw new TypeError("Use retro-ci for authoritative CI snapshots");
		}
		const result = recordRetroEvent(
			root,
			lane.lane_id,
			issue,
			kind,
			retroInput(root, args),
		);
		process.stdout.write(`${JSON.stringify(result)}\n`);
		return;
	}
	if (command === "retro-ci") {
		process.stdout.write(
			`${JSON.stringify(captureRetroCi(root, lane, issue))}\n`,
		);
		return;
	}

	if (command === "environment") {
		const { obs, decision } = observeCoordinated(lane).coordinated.find(row => row.issue === issue);
		const projected = withRetryDecision(entry, decision, Date.now());
		const probe = args.includes("--recovery");
		const prepare = args.includes("--prepare");
		const frozenHead = arg(args, "--frozen-install", null);
		if (!obs.preflightPolicy || obs.observationFailures.length || !obs.worktree || !obs.headSha ||
			privateLane || (!probe && !["implement", "fix-back", "review"].includes(projected.action))) {
			throw recoveryError("dev-env: preparation requires a current executable plan and a non-isolated checkout");
		}
		if (probe) {
			if (prepare || selected || entry.blocker || entry.checkpoint_error || obs.unmetDependencies.length ||
				!isRecoveryProbe(projected) || recovery?.stage !== projected.stage ||
				recovery.binding?.preflight_sha256 !== obs.preflight.sha256) {
				throw recoveryError("dev-env: recovery requires a matching pending binding without --prepare");
			}
			try {
				checkOwner(lane, issue);
				checkRecoveryBinding(recovery.binding, obs.preflight, obs);
			} catch (error) {
				throw recoveryError(error.message);
			}
		}
		let frozen_install;
		let environment_stderr;
		const captureStderr = frozenFlags.length ? text => { environment_stderr = (environment_stderr ?? "") + text; } : undefined;
		const validateFrozenPlan = (currentLane, currentObs, currentDecision) => {
			const currentEntry = issueEntry(currentLane, issue);
			if (!prepare || probe || selected || isolatedLane(root, currentLane.lane_id) ||
				currentDecision.action !== "review" || currentObs.observationFailures.length ||
				currentObs.preflightPolicy?.sha256 !== obs.preflightPolicy.sha256 ||
				currentObs.preflight?.sha256 !== obs.preflight.sha256 ||
				currentObs.headSha !== frozenHead || currentObs.worktree !== obs.worktree ||
				!requirements(currentObs.preflight).tasks.includes("build") || !isDeepStrictEqual(entry, currentEntry)) {
				throw recoveryError("dev-env: frozen install requires --prepare and a current exact-head review with declared local build requirements");
			}
			assertRecoveryLead(realpathSync(root));
			checkOwner(currentLane, issue);
			validateEnvironmentCheckout(root, currentEntry, currentObs, true, true);
			if (observeImplementProcesses(currentObs.worktree, root).length) {
				throw recoveryError("dev-env: frozen install requires an idle checkout");
			}
			validateEnvironmentCheckout(root, currentEntry, currentObs, true, true);
		};
		const recheckFrozenPlan = () => {
			const freshLane = loadLane(lanePath);
			const current = issueEntry(freshLane, issue);
			const { obs: freshObs, decision: freshDecision } = observeCoordinated(freshLane).coordinated.find(row => row.issue === issue);
			validateFrozenPlan(freshLane, freshObs, withRetryDecision(current, freshDecision, Date.now()));
		};
		const runFrozenStep = run => {
			try { return run(); }
			finally { recheckFrozenPlan(); }
		};
		try {
			if (frozenFlags.length) {
				validateFrozenPlan(lane, obs, projected);
				runFrozenStep(() => ensureEnvironment(obs.worktree, ["base"], { probe: true, captureStderr }));
				runFrozenStep(() => {
					frozen_install = captureFrozenInstall(obs.worktree, obs.headSha, obs.preflight.sha256);
				});
				if (!frozen_install.complete || frozen_install.exit_code !== 0 || frozen_install.signal !== null) {
					throw recoveryError("dev-env: frozen install did not complete successfully; inspect captured output");
				}
			}
			const ensure = () => {
				const report = ensureCheckout(root, entry, obs, prepare, { probe, captureStderr });
				if (!probe) checkReleaseHosts(root, obs.worktree, obs.preflight);
				return report;
			};
			const report = frozenFlags.length ? runFrozenStep(ensure) : ensure();
			const fresh = issueEntry(loadLane(lanePath), issue);
			if (!isDeepStrictEqual(entry, fresh)) throw recoveryError("dev-env: lane entry changed during preparation; re-plan");
			process.stdout.write(`${JSON.stringify({ issue, head: obs.headSha, contract: obs.preflight.sha256, environment: report,
				...(probe ? { recovery_stage: recovery.stage } : {}), frozen_install, environment_stderr,
				lead_argv: executionPrefix(root, obs.preflight), worker_argv: !probe && process.platform === "darwin"
					? executionPrefix(obs.worktree, obs.preflight) : null })}\n`);
		} catch (error) {
			if (!frozenFlags.length) throw error;
			throw Object.assign(error.name === "WorkflowPreparationError" ? error : recoveryError(error.message),
				{ frozen_install, environment_stderr });
		}
		return;
	}
	if (command === "review-pending" || command === "verification-order") {
		const { obs, decision } = snapshotAll(true).find(row => row.issue === issue);
		if (!obs.preflightPolicy || obs.observationFailures.length || !obs.worktree || !obs.headSha ||
			!["review", "implement", "fix-back", "wait-preflight-overlap"].includes(decision.action)) throw recoveryError("no current executable plan");
		if (command === "review-pending" && decision.action !== "review") throw recoveryError("no current review");
		const result = command === "review-pending"
			? pendingReviewAxes(realpathSync(root), issue, { ...obs, facts: entry.facts }, arg(args, "--review-delivery-authority"))
			: verificationOrder(obs.preflight, obs.hasNewCommits ? obs.changedFiles : obs.preflight.predicted_files, { ...decision, head: obs.headSha });
		process.stdout.write(`${JSON.stringify(result)}\n`);
		return;
	}
	if (command === "plan") {
		const { obs, decision, guide } = snapshotAll(true).find((row) => row.issue === issue);
		process.stdout.write(
			`${JSON.stringify({ issue, decision, obs, ...(guide ? { guide } : {}) }, null, 2)}\n`,
		);
		return;
	}
	if (command === "record") {
		const phase = arg(args, "--phase");
		const result = JSON.parse(arg(args, "--result-json"));
		let recordedRecovery;
		if ((selected || privateLane) && ["implement", "fix-back"].includes(phase) && result?.ok === true && !recoveryPending) {
			throw recoveryError("isolated fix-back: no new recovery admission");
		}
		if (recoveryPending && result?.ok === true && phase !== "preflight") {
			if (phase !== recovery.binding.mode) throw recoveryError("recovery: stage success before implementation admission");
			const accepted = entry.facts.preflight.value;
			recoveryObservation(recovery.binding, accepted);
			recordedRecovery = recoveryStep(root, accepted, recovery, "record", result.implementation_result).state;
			recoveryObservation(recordedRecovery.binding, accepted);
			if (privateLane) recordedRecovery.isolatedHead = result.implementation_result.head_sha;
			if (selected) {
				const producer = recoveryProducer(root, recovery);
				if (!producer) throw recoveryError("independent attempt requires managed execution");
				recordedRecovery.independentHead = result.implementation_result.head_sha;
				if (!entry.facts["independent-admission"]) {
					entry.facts["independent-admission"] = { value: requireIndependentAdmission(entry, producer.input, {
						attempt_id: selected.id, profile: "managed-linux", status: "accepted", task_id: producer.native.id,
						marker: managedMarker(producer.input), head_sha: recordedRecovery.independentHead,
					}) };
				}
			}
		}
		const { obs: observed, admits } = phase === "review"
			? observeReviewAdmission() : { obs: observeIssue(root, lane, issue), admits: true };
		if (observed.effectiveRepository !== undefined && observed.observationFailures?.length && result?.ok === true) {
			throw new TypeError("Stage success requires valid observations from the admitted repository");
		}
		if (!admits) {
			// Retired results are evidence of the old wave, not inputs to the current one.
			recordRetroEvent(root, lane.lane_id, issue, "stage", {
				phase, result, head: observed.headSha, attempts: entry.attempts,
			});
			process.stdout.write(`${JSON.stringify({ issue, attempts: entry.attempts, blocker: entry.blocker, admission: "ignored" }, null, 2)}\n`);
			return;
		}
		invalidateReadiness(issue);
		validateStageMeasurements(result?.measurements, observed.headSha);
		const unavailable = result?.error?.code === "dispatch-target-unavailable";
		const stoppedByContract = (lane.retry_budget || lane.retry_policy?.stop_on_child_contract_error === true)
			&& (typeof result?.ok !== "boolean" || result.error?.type === "child-contract-error");
		if (unavailable) {
			if (!["preflight", "implement", "fix-back", "review"].includes(phase)) {
				throw new TypeError("Unavailable child target requires a child stage");
			}
			if (result.ok !== false) throw new TypeError("Unavailable target cannot be a successful result");
			validateUnavailableTarget(phase, result.error, observed.preflightPolicy?.active_axes);
		} else if (result?.ok === true && !stoppedByContract) {
			if (["preflight", "implement", "fix-back", "review"].includes(phase)
				&& Object.hasOwn(result, "category")) {
				throw new TypeError("Category workers cannot supply registered stage successes");
			}
			const targets = phase === "review"
				? Object.values(dispatchFor(phase, observed.freshReviewAxes ?? observed.preflightPolicy?.active_axes))
				: dispatchFor(phase) ? [dispatchFor(phase)] : [];
			for (const target of targets) {
				registeredDispatch(root, target);
			}
			if (phase === "review") {
				if (["retention", "changed_files", "docs_only", "equivalent"].some((key) => Object.hasOwn(result, key))) {
					throw new TypeError("Review claims cannot supply retention");
				}
				const { head_sha, preflight_sha256, active_axes, reviews } = result;
				// Admit fresh evidence here; stored legacy validation is observation-only.
				buildReviewFact({ head_sha, preflight_sha256, active_axes, reviews }, observed.headSha, observed.preflightPolicy, observed.reviewRetention);
				verifyReviewerDelivery(realpathSync(root), issue, { ...observed, facts: entry.facts }, result, arg(args, "--review-delivery-authority", null));
			} else if (["preflight", "implement", "fix-back"].includes(phase)) {
				assertAgentIdentity(dispatchFor(phase), result.agent);
			}
		}
		const next = unavailable && !lane.retry_budget
			? { ...entry, blocker: { ...result.error, type: "input-preparation", phase } }
			: applyChildResult(entry, phase, result, { retryPolicy: lane.retry_policy ?? undefined,
				retryBudget: lane.retry_budget, now: Date.now(), operationId: args.includes("--operation-id") ? arg(args, "--operation-id") : undefined });
		if (recordedRecovery) next.facts["implementation-recovery"] = { value: recordedRecovery };
		const childContractError = next.blocker?.type === "child-contract-error" && stoppedByContract;
		if (!childContractError && phase === "resolve-conflict" && result?.ok === true) {
			const obs = observeIssue(root, lane, issue);
			if (result.head_sha !== obs.headSha) throw new TypeError("Conflict result requires current head_sha");
			if (obs.generatedIntegrationRequired.length) {
				next.facts ??= {};
				next.facts["generated-integration"] = {
					head: obs.headSha,
					value: validateGeneratedIntegration(obs.worktree,
						{ head: obs.headSha, hints: obs.generatedIntegrationRequired, execute: true }, result.generated_integration),
				};
			}
		}
		if (!childContractError && phase === "verify-local" && result?.ok === false) {
			const obs = observeIssue(root, lane, issue);
			if (
				result.head_sha !== obs.headSha || !obs.preflightPolicy ||
				typeof result.evidence !== "string" || !result.evidence.trim()
			) {
				throw new TypeError(
					"failed local CI requires current head_sha and failure evidence",
				);
			}
			const binding = localCheckBinding(
				validateReviewFact(
					obs.review,
					obs.headSha,
					obs.preflightPolicy,
				),
				obs.reviewAcceptedAt,
			);
			next.facts ??= {};
			next.facts["local-checks"] = {
				head: obs.headSha,
				value: {
					...binding,
					head: obs.headSha,
					status: "failed",
					valid: false,
					evidence: result.evidence,
				},
			};
		}
		if (reviewParked) {
			// A late child result is not an operator release of the parked review.
			if (next.blocker.phase !== "review") {
				next.deferred_stage_blocker = next.blocker;
			}
			next.blocker = entry.blocker;
		}
		lane.issues[String(issue)] = next;
		if (["implement", "fix-back"].includes(phase) && result?.ok !== true) preserve(next);
		invalidateReadiness(issue, ["fix-back", "resolve-conflict"].includes(phase));
		saveLane(lanePath, lane);
		recordRetroEvent(root, lane.lane_id, issue, "stage", {
			phase,
			result,
			head: observed.headSha,
			attempts: next.attempts,
		});
		if (!unavailable && ["merge", "fix-back"].includes(phase)) {
			captureRetroCi(root, lane, issue);
		}
		process.stdout.write(
			`${
				JSON.stringify(
					{ issue, attempts: next.attempts, blocker: next.blocker,
						...(phase === "review" ? { admission: "stage-only" } : {}) },
					null,
					2,
				)
			}\n`,
		);
		return;
	}
	if (command === "set-fact") {
		const kind = arg(args, "--kind");
		if (
			!["preflight", "local-checks", "local-ci-waiver", "review", "known-baseline"]
				.includes(kind)
		) {
			throw new TypeError(
				"kind must be preflight, local-checks, local-ci-waiver, review or known-baseline",
			);
		}
		const value = JSON.parse(arg(args, "--value"));
		if (kind === "review") {
			recordRetroEvent(root, lane.lane_id, issue, "review", value);
		}
		entry.facts ??= {};
		if (kind === "known-baseline") {
			const authenticated = validateKnownBaseline(root, value, Object.keys(lane.issues).map(Number));
			if (!authenticated.issues.includes(issue)) {
				throw new TypeError("known-baseline must include the addressed issue");
			}
			for (const target of authenticated.issues) {
				if (target !== issue) checkOwner(lane, target);
			}
			// Registration is explicitly scoped to the lead-confirmed targets,
			// not every branch and not the current implementation head.
			for (const target of authenticated.issues) {
				const targetEntry = issueEntry(lane, target);
				targetEntry.facts ??= {};
				const previous = targetEntry.facts[kind]?.value ?? [];
				targetEntry.facts[kind] = {
					value: [...previous.filter(record => record.id !== authenticated.id), authenticated],
				};
			}
		} else if (kind === "preflight") {
			validatePreflight(value);
			const repositories = observeLaneRepositories(root, lane.issues);
			const previousObs = observeIssue(root, lane, issue, { repositories });
			const obs = observeIssue(root, lane, issue, { candidateBase: value.base_sha, repositories });
			if (obs.effectiveRepository !== undefined && obs.observationFailures?.length) {
				throw new TypeError("Preflight requires valid observations from the admitted repository");
			}
			const status = evaluatePreflight(value, { ...obs, issue });
			if (!status.valid) {
				throw new TypeError(`preflight rejected: ${status.reason}`);
			}
			const previous = previousObs.preflightPolicy?.active_axes ??
				previousObs.preflight?.active_axes ?? [];
			if (previous.some((axis) => !value.active_axes.includes(axis))) {
				throw new TypeError(
					"preflight cannot shrink previously approved review axes",
				);
			}
			if (
				status.policy.active_axes.some((axis) =>
					!value.active_axes.includes(axis)
				)
			) {
				throw new TypeError(
					"preflight active_axes must include axes required by the actual diff",
				);
			}
			if (entry.facts.preflight?.value?.sha256 !== value.sha256) {
				if (entry.reassessment) {
					(entry.previous_contracts ??= []).push({ request: entry.reassessment, contract: entry.facts.preflight.value });
					delete entry.reassessment;
				}
				let reconciliation;
				if (recoveryPending) {
					const accepted = entry.facts.preflight.value;
					recoveryObservation(recovery.binding, accepted);
					const approvedPaths = arg(args, "--recovery-scope-paths", null);
					if (approvedPaths !== null) assertRecoveryLead(root);
					const outcome = approvedPaths === null
						? recoveryStep(root, accepted, recovery, "correct",
							{ contract: value, reason: arg(args, "--recovery-reason", "") })
						: recoveryStep(root, accepted, recovery, "reconcile-scope", {
							contract: value, approvedPaths: JSON.parse(approvedPaths),
							reason: arg(args, "--recovery-reason", ""),
							accepted_contract_path: resolve(root, arg(args, "--accepted-contract-file")),
						});
					recoveryObservation(outcome.state.binding, approvedPaths === null ? accepted : value,
						false, approvedPaths === null ? recovery : outcome.state);
					entry.facts["implementation-recovery"] = { value: outcome.state };
					if (approvedPaths !== null) reconciliation = outcome.output;
				}
				entry.facts.preflight = { value };
				if (selected) {
					const pending = entry.pending_preflight;
					if (!pending) throw recoveryError("independent preflight is not bound");
					const evidence = attemptPreflight(root, selected, pending.footprint, pending.identity.id, pending.identity, value);
					entry.facts.preflight.independent_attempt = requireIndependentPreflight(entry, value, evidence);
					delete entry.pending_preflight;
				}
				delete entry.facts.review;
				delete entry.facts["local-checks"];
				delete entry.facts["local-ci-waiver"];
				if (reconciliation) {
					invalidateReadiness(issue, true);
					saveLane(lanePath, lane);
					process.stdout.write(`${JSON.stringify(reconciliation)}\n`);
					return;
				}
			}
		} else {
			const head = arg(args, "--head");
			let storedValue;
			const { obs, admits } = kind === "review"
				? observeReviewAdmission() : { obs: observeIssue(root, lane, issue), admits: true };
			if (head !== obs.headSha || !obs.preflightPolicy ||
				(obs.effectiveRepository !== undefined && obs.observationFailures?.length)) {
				throw new TypeError(
					`${kind} requires current head and valid preflight`,
				);
			}
			const acceptedAt = new Date().toISOString();
			if (kind === "local-checks") {
				const binding = localCheckBinding(
					validateReviewFact(obs.review, head, obs.preflightPolicy),
					obs.reviewAcceptedAt,
				);
				storedValue = validateLocalCheckFact(
					resolve(root, ".worktrees", branchFor(entry)),
					head,
					obs.baseSha,
					value,
					binding,
				);
			} else if (kind === "local-ci-waiver") {
				const binding = localCheckBinding(
					validateReviewFact(obs.review, head, obs.preflightPolicy),
					obs.reviewAcceptedAt,
				);
				if (obs.localChecks?.status === "failed") {
					throw new TypeError(
						"local-ci-waiver cannot override failed local checks",
					);
				}
				if (
					!isValidLocalCiWaiver({
						head,
						accepted_at: acceptedAt,
						value,
					}, {
						headSha: obs.headSha,
						laneId: lane.lane_id,
						issue,
						contractSha256: obs.preflight.sha256,
						binding,
					})
				) {
					throw new TypeError(
						"local-ci-waiver requires exact operator evidence and current bindings",
					);
				}
				storedValue = value;
			} else {
				for (const target of Object.values(dispatchFor("review", obs.freshReviewAxes ?? obs.preflightPolicy.active_axes))) {
					registeredDispatch(root, target);
				}
				// Share the record path's evidence requirements, never the legacy reader.
				storedValue = buildReviewFact(value, head, obs.preflightPolicy, obs.reviewRetention);
				if (!admits) {
					// The retrospective event above is not executable review evidence.
					process.stdout.write(JSON.stringify({ issue, head, admission: "ignored" }) + "\n");
					return;
				}
				verifyReviewerDelivery(realpathSync(root), issue, { ...obs, facts: entry.facts }, value, arg(args, "--review-delivery-authority", null));
				delete entry.facts["local-checks"];
				delete entry.facts["local-ci-waiver"];
			}
			entry.facts[kind] = {
				head,
				value: storedValue,
				...(["review", "local-ci-waiver"].includes(kind)
					? { accepted_at: acceptedAt }
					: {}),
			};
		}
		for (const target of kind === "known-baseline" ? value.issues : [issue]) invalidateReadiness(target);
		saveLane(lanePath, lane);
		process.stdout.write(kind === "review" ? JSON.stringify({ issue, admission: "stored",
			head: entry.facts.review.head, accepted_at: entry.facts.review.accepted_at }) + "\n" : "ok\n");
		return;
	}
	if (command === "approve-merge") {
		const repository = addedIssueRepository(entry);
		if (repository && !matchesRootRepository(root, repository)) {
			throw new TypeError("Merge approval requires the admitted repository as the root GitHub origin");
		}
		entry.approvals.merge = true;
		saveLane(lanePath, lane);
		process.stdout.write("ok\n");
		return;
	}
	if (command === "clear-blocker") {
		if (entry.blocker?.phase === "fix-back" && existsSync(resolve(root, ".worktrees", `isolated-fix-back-${issue}`))) {
			throw recoveryError("isolated fix-back: retain original blocker while reserved");
		}
		if (recoveryPending) throw recoveryError("recovery: cannot clear pending implementation evidence");
		const phase = arg(args, "--phase");
		if (!entry.blocker || entry.blocker.phase !== phase) {
			throw new TypeError("clear-blocker requires the current blocker's phase");
		}
		const blocker = entry.blocker;
		let remediation;
		if (reviewParked && blocker.reason === nodeGateFailure) {
			requireNodeGateOwner();
			const grant = entry.facts?.["review-readiness"];
			const unblocked = { ...lane, issues: { ...lane.issues, [issue]: { ...entry, blocker: null } } };
			const { obs, decision } = observeCoordinated(unblocked).coordinated.find(row => row.issue === issue);
			if (lane.preflight_overlap !== 1 || grant?.value.active !== false || grant.head !== blocker.head_sha ||
				grant.value.policy_sha256 !== blocker.policy_sha256 || grant.value.sequence !== blocker.sequence ||
				entry.facts["retired-review-sequence"]?.value !== blocker.sequence ||
				!isDeepStrictEqual(entry.facts["retired-review-sequence"].cause, blocker) ||
				!["review", "wait-preflight-overlap"].includes(decision.action) || obs.issueState !== "OPEN" ||
				(obs.pr && (obs.pr.state !== "OPEN" || obs.pr.headSha === obs.headSha)) ||
				obs.preflight?.sha256 !== blocker.contract_sha256 ||
				run(root, "git", ["merge-base", "--is-ancestor", blocker.head_sha, obs.headSha]) !== "") {
				throw new TypeError("Original Node remediation requires the same issue, contract and implementation lineage");
			}
			remediation = originalNodeClose(obs, "passed");
			if (remediation.run_id === blocker.run_id || !(Date.parse(remediation.finished_at) > Date.parse(blocker.finished_at))) {
				throw new TypeError("Original Node remediation requires a newer passing execution");
			}
			requireReviewCheckout(obs);
		}
		invalidateReadiness(issue, true);
		entry.blocker = reviewParked ? entry.deferred_stage_blocker ?? null : null;
		if (reviewParked) {
			if (lane.preflight_overlap === 1) {
				// A blocker saved by an older CLI did not yet persist the retirement.
				entry.facts ??= {};
				entry.facts["retired-review-sequence"] ??= { value: blocker.sequence };
			}
			delete entry.deferred_stage_blocker;
		}
		entry.attempts[phase] = 0;
		if (entry.retry_telemetry) delete entry.retry_telemetry[phase];
		lane.issues[issue] = clearRetryBudget(entry, phase, blocker);
		saveLane(lanePath, lane);
		recordRetroEvent(root, lane.lane_id, issue, "incident", {
			action: "clear-blocker", phase, blocker, operation_id: randomUUID(),
			...(remediation ? { remediation } : {}),
		});
		process.stdout.write("ok\n");
		return;
	}
	throw new TypeError(`unknown command: ${command}`);
	} finally {
		release?.();
		releaseVerification?.();
	}
};

// Only run the CLI when this file is the process entrypoint, so the pure
// helpers above can be imported by tests without argument parsing exploding.
if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try { await main(); }
	catch (error) {
		if (error instanceof ReviewReadinessError) {
			process.stderr.write(`${JSON.stringify({ status: "blocked", name: error.name, code: error.code,
				issue: error.issue, field: error.field, error: error.message })}\n`);
		} else if (error.name === "WorkflowPreparationError") {
			process.stderr.write(`${JSON.stringify({ status: "blocked", kind: error.kind,
				error: error.message, fix_back_eligible: false,
				frozen_install: error.frozen_install, environment_stderr: error.environment_stderr })}\n`);
		} else {
			if (!(error instanceof DispatchPreparationError)) throw error;
			process.stderr.write(`${JSON.stringify({ status: "blocked", kind: error.kind,
				code: error.code, error: error.message, subagent_type: error.subagent_type, fix_back_eligible: false })}\n`);
		}
		process.exitCode = 1;
	}
}
