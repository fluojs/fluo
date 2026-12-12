import { parseArgs } from "node:util";
import { dispatchFor } from "./dispatch-targets.mjs";
import { newLaneIssue, nextAdditionSequence, observeIssueAddition, observeLaneRepositories } from "./lane-membership.mjs";

export const adjustments = ["pause", "resume-lane", "reassess", "insert-prerequisite"];

function closure(issues, issue, seen = new Set(), path = new Set()) {
	if (path.has(issue) || !issues[issue]) throw new TypeError("cyclic or unknown prerequisite");
	if (seen.has(issue)) return seen;
	path.add(issue);
	for (const dep of issues[issue].depends_on) closure(issues, dep, seen, path);
	path.delete(issue);
	return seen.add(issue);
}

export function adjustLane(root, lane, command, args) {
	const target = ["reassess", "insert-prerequisite"].includes(command);
	const insert = command === "insert-prerequisite";
	const names = ["root", "lane", "reason", ...(target ? ["issue"] : []), ...(insert ? ["before", "scope"] : [])];
	const { values, tokens } = parseArgs({ args, tokens: true,
		options: Object.fromEntries(names.map(name => [name, { type: "string" }])) });
	const reason = values.reason?.trim();
	if (!reason || new Set(tokens.map(token => token.name)).size !== tokens.length ||
		tokens.some(token => token.inlineValue || !token.value.trim())) throw new TypeError("expected a single --reason and canonical arguments");
	const issue = Number(values.issue);
	if (target && (!Number.isSafeInteger(issue) || issue < 1 || values.issue !== String(issue))) throw new TypeError("invalid issue");
	const change = { command, reason, at: new Date().toISOString(), ...(target ? { issue } : {}) };
	if (command === "pause") {
		if (lane.pause) throw new TypeError("already paused");
		lane.pause = change;
	} else if (command === "resume-lane") {
		if (!lane.pause) throw new TypeError("not paused");
		delete lane.pause;
	} else if (command === "reassess") {
		const entry = lane.issues[issue];
		const previous = entry?.facts?.preflight?.value;
		if (!previous || entry.reassessment) throw new TypeError("expected an accepted contract without pending reassessment");
		entry.reassessment = { ...change, previous: previous.sha256 };
	} else if (insert) {
		const before = values.before?.split(",").map(Number);
		if (!before?.length || new Set(before).size !== before.length || before.join(",") !== values.before ||
			before.some(n => !Number.isSafeInteger(n) || !lane.issues[n] || n === issue) ||
			!["lane", "dependents"].includes(values.scope)) throw new TypeError("expected --before N[,N] and --scope lane|dependents");
		if (lane.pause?.issue) throw new TypeError("resolve the current priority prerequisite first");
		const addition = observeIssueAddition(root, { issue, reason });
		if (!lane.issues[issue]) {
			const sequence = nextAdditionSequence(lane.issues, addition.issue.repository);
			lane.issues[issue] = { ...newLaneIssue(issue, [], false), addition: { ...addition, sequence } };
		}
		const repos = observeLaneRepositories(root, lane.issues);
		if (repos?.unavailable || repos && [issue, ...before].some(n =>
			repos.byIssue.get(n) !== `github.com/${addition.issue.repository.toLowerCase()}`)) {
			throw new TypeError("prerequisite repository mismatch");
		}
		const required = closure(lane.issues, issue);
		for (const n of before) {
			if (required.has(n)) throw new TypeError("cyclic prerequisite");
			const deps = lane.issues[n].depends_on;
			if (!deps.includes(issue)) deps.push(issue);
		}
		Object.assign(change, { before, scope: values.scope });
		if (values.scope === "lane") lane.pause = change;
	}
	for (const entry of Object.values(lane.issues)) {
		if (entry.reassessment || lane.pause || change.before?.includes(entry.issue)) {
			const readiness = entry.facts?.["review-readiness"]?.value;
			if (readiness) readiness.active = false;
		}
	}
	(lane.adjustments ??= []).push(change);
	return change;
}

export function paused(lane, issue) {
	return lane.pause && (!lane.pause.issue || !closure(lane.issues, lane.pause.issue).has(issue));
}

export function adjustmentDecision(lane, entry, obs) {
	if (obs.observationFailures?.length) return;
	if (paused(lane, entry.issue)) return { action: "blocked", reason: "lane-paused", pause: lane.pause };
	if (entry.reassessment && obs.issueState === "OPEN" && !obs.unmetDependencies.length) {
		return { action: "preflight", dispatch: dispatchFor("preflight"), reason: "scope-reassessment", request: entry.reassessment };
	}
}
