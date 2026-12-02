import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { issueDigest } from "../../issue-preflight/scripts/contracts.mjs";

export const parseMembershipArgs = (command, args) => {
	const isAddition = command === "add-issue";
	const { values, tokens } = parseArgs({
		args,
		tokens: true,
		options: {
			root: { type: "string" },
			lane: { type: "string" },
			issue: { type: "string" },
			...(isAddition ? { reason: { type: "string" } } : {}),
		},
	});
	const issue = Number(values.issue);
	const reason = values.reason?.trim();
	if (tokens.some(token => token.inlineValue || !token.value?.trim())
		|| new Set(tokens.map(token => token.name)).size !== tokens.length
		|| !values.lane || !/^[1-9][0-9]*$/u.test(values.issue ?? "")
		|| !Number.isSafeInteger(issue) || (isAddition && !reason)) {
		throw new TypeError(`Invalid ${command} arguments: provide --lane, one positive --issue${isAddition ? " and --reason" : ""}`);
	}
	return { issue, reason };
};

const observedJson = (root, command, args) => execFileSync(command, args, {
	cwd: root, encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"],
	env: { ...process.env, GH_PAGER: "cat" },
}).trim();

const githubOrigin = (root) => {
	let origin;
	try {
		origin = observedJson(root, "git", ["remote", "get-url", "origin"]);
	} catch (error) {
		throw new TypeError("Could not observe the root repository's GitHub origin", { cause: error });
	}
	return /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/iu.exec(origin)?.[1];
};

const repositoryPattern = /^[a-z0-9-]+\/[a-z0-9_.-]+$/iu;

export const addedIssueRepository = (entry) => {
	if (!Object.hasOwn(entry, "addition")) return undefined;
	const repository = entry.addition?.issue?.repository;
	if (typeof repository !== "string" || !repositoryPattern.test(repository)) {
		throw new TypeError(`Issue ${entry.issue} has no valid admission repository`);
	}
	return repository;
};

export const matchesRootRepository = (root, repository) => {
	try {
		return githubOrigin(root)?.toLowerCase() === repository.toLowerCase();
	} catch (error) {
		if (!(error instanceof TypeError)) throw error;
		return false;
	}
};

export const observeLaneRepositories = (root, issues) => {
	const admissions = Object.entries(issues).map(([issue, entry]) => [Number(issue), addedIssueRepository(entry)]);
	if (!admissions.some(([, repository]) => repository)) return null;
	const hasOriginal = admissions.some(([, repository]) => !repository);
	let defaultRepository = null;
	if (hasOriginal) {
		let identity;
		try {
			identity = JSON.parse(observedJson(root, "gh", ["repo", "view", "--json", "nameWithOwner,url"]));
		} catch (error) {
			if (!(error instanceof Error)) throw error;
			return { unavailable: true };
		}
		const name = identity?.nameWithOwner;
		const url = typeof identity?.url === "string" ? URL.parse(identity.url) : null;
		if (typeof name !== "string" || !repositoryPattern.test(name) || !url ||
			url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash ||
			url.pathname.toLowerCase() !== `/${name.toLowerCase()}`) {
			return { unavailable: true };
		}
		defaultRepository = `${url.hostname}/${name}`.toLowerCase();
	}
	return { defaultRepository, byIssue: new Map(admissions.map(([issue, repository]) =>
		[issue, repository ? `github.com/${repository.toLowerCase()}` : defaultRepository])) };
};

export const githubObjectUrlMatches = (observed, repository, kind, number, hostname = "github.com") =>
	observed?.number === number && typeof observed.url === "string"
	&& observed.url.toLowerCase() === `https://${hostname}/${repository}/${kind}/${number}`.toLowerCase();

export const nextAdditionSequence = (issues, repository) => {
	const sequences = new Set();
	let latest = 0;
	for (const [key, entry] of Object.entries(issues)) {
		if (!Object.hasOwn(entry, "addition")) continue;
		const receipt = entry.addition;
		const observed = receipt?.issue;
		const prior = observed?.repository;
		const timestamp = typeof receipt?.observed_at === "string" ? Date.parse(receipt.observed_at) : NaN;
		if (typeof prior !== "string" || !repositoryPattern.test(prior)
			|| !Number.isSafeInteger(entry.issue) || entry.issue < 1 || String(entry.issue) !== key
			|| !githubObjectUrlMatches(observed, prior, "issues", entry.issue) || observed.state !== "OPEN"
			|| typeof observed.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(observed.sha256)
			|| typeof receipt.reason !== "string" || !receipt.reason.trim()
			|| !Number.isFinite(timestamp) || receipt.observed_at !== new Date(timestamp).toISOString()) {
			throw new TypeError(`Issue ${key} has an invalid addition receipt`);
		}
		if (prior.toLowerCase() !== repository.toLowerCase()) {
			throw new TypeError(`Lane is bound to GitHub repository ${prior}; cannot add an issue from ${repository}`);
		}
		if (Object.hasOwn(receipt, "sequence")) {
			const { sequence } = receipt;
			if (!Number.isSafeInteger(sequence) || sequence < 1 || sequences.has(sequence)) {
				throw new TypeError(`Issue ${key} has an invalid addition receipt`);
			}
			sequences.add(sequence);
			latest = Math.max(latest, sequence);
		}
	}
	if (!Number.isSafeInteger(latest + 1)) {
		throw new TypeError("Lane addition sequence exhausted");
	}
	return latest + 1;
};

export const githubApiArgs = (repository, flags, path, hostname = "github.com") => [
	"api", ...(repository ? ["--hostname", hostname] : []),
	...flags, `repos/${repository ?? "{owner}/{repo}"}/${path}`,
];

export const observeIssueAddition = (root, { issue, reason }) => {
	const repository = githubOrigin(root);
	if (!repository) {
		throw new TypeError("The root repository must have a github.com origin");
	}
	let observed;
	try {
		observed = JSON.parse(observedJson(root, "gh", [
			"issue", "view", String(issue), "--repo", `github.com/${repository}`,
			"--json", "number,url,state,title,body",
		]));
	} catch (error) {
		throw new TypeError(`Could not verify GitHub issue ${repository}#${issue}`, { cause: error });
	}
	const expectedUrl = `https://github.com/${repository}/issues/${issue}`;
	if (!githubObjectUrlMatches(observed, repository, "issues", issue) || observed.state !== "OPEN"
		|| typeof observed.title !== "string" || typeof observed.body !== "string") {
		throw new TypeError(`Expected an OPEN GitHub issue at ${expectedUrl}`);
	}
	return { reason, observed_at: new Date().toISOString(), issue: {
		repository, number: issue, url: observed.url, state: observed.state, sha256: issueDigest(observed),
	} };
};

export const newLaneIssue = (issue, dependsOn, mergeApproved) => ({
	issue,
	branch: `issue-${issue}`,
	depends_on: dependsOn,
	attempts: {},
	approvals: { merge: mergeApproved },
	blocker: null,
	facts: {},
});
