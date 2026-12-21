import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const git = (cwd, ...args) => execFileSync("git", ["--no-optional-locks", "--no-replace-objects", ...args], {
	cwd, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
});
const text = (cwd, ...args) => git(cwd, ...args).toString().trim();
const common = cwd => realpathSync(resolve(cwd, text(cwd, "rev-parse", "--git-common-dir")));

function snapshot(root, lane, entry) {
	const { issue, branch } = entry;
	const contract = entry.facts?.preflight?.value;
	if (!Number.isSafeInteger(issue) || issue < 1 || !new RegExp(`^issue-${issue}(?:-[a-z0-9]+)*$`, "u").test(branch)
		|| !/^[a-f0-9]{40}$/u.test(contract?.base_sha)) throw new TypeError("checkpoint: invalid identity");
	const cwd = realpathSync(resolve(root, ".worktrees", branch));
	if (relative(root, cwd) !== `.worktrees/${branch}` || common(root) !== common(cwd)
		|| text(cwd, "branch", "--show-current") !== branch) throw new TypeError("checkpoint: wrong checkout");
	const head = text(cwd, "rev-parse", "HEAD");
	const base = text(cwd, "merge-base", contract.base_sha, head);
	const paths = (...args) => git(cwd, ...args, "-z").toString().split("\0").filter(Boolean);
	if (paths("ls-files", "-u").length) throw new TypeError("checkpoint: unresolved index");
	const untracked = paths("ls-files", "--others", "--exclude-standard").map(path => {
		const file = resolve(cwd, path);
		const stat = lstatSync(file);
		if (stat.isSymbolicLink()) return { path, link: readlinkSync(file) };
		if (!stat.isFile() || realpathSync(file) !== file) throw new TypeError("checkpoint: unsupported untracked file");
		return { path, mode: stat.mode & 0o777, bytes: readFileSync(file).toString("base64") };
	});
	const diff = (...args) => git(cwd, "diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", ...args).toString("base64");
	const pending = [...paths("diff", "--cached", "--name-only", "--no-renames"),
		...paths("diff", "--name-only", "--no-renames"), ...untracked.map(item => item.path)];
	const files = [...new Set([...paths("diff", "--name-only", "--no-renames", base, head), ...pending])];
	// Preserve the full historical snapshot and its digest. Pending paths must
	// remain distinguishable even when the same file was integrated upstream.
	const value = { version: 1, lane: lane.lane_id, issue, branch, contract: contract.sha256, head, base, files,
		committed: diff(base, head), staged: diff("--cached"), unstaged: diff(), untracked };
	return { value, pending };
}

function summary(value, id) {
	return { id, head: value.head, contract: value.contract, files: value.files,
		dirty: Boolean(value.staged || value.unstaged || value.untracked.length) };
}

export function scopedCheckpointFiles(files, contract) {
	const matches = (path, scope) => scope.some(item => path === item || (item.endsWith("/") && path.startsWith(item)));
	return files.length > 0 && files.every(path => matches(path, contract.scope) && !matches(path, contract.non_scope));
}

export function matchesCheckpoint(root, lane, entry) {
	const id = entry.checkpoint?.id;
	if (!/^[0-9a-f]{64}$/u.test(id)) return false;
	const file = resolve(root, ".omo/checkpoints", `${id}.json`);
	const { value: current } = snapshot(root, lane, entry);
	return realpathSync(file) === file && lstatSync(file).isFile() && digest(readFileSync(file)) === id
		&& digest(JSON.stringify(current)) === id && isDeepStrictEqual(summary(current, id), entry.checkpoint);
}

// A checkpoint is salvageable input, never a Result or a verification receipt.
export function checkpoint(root, lane, entry) {
	return capture(root, lane, entry).current;
}

function capture(root, lane, entry) {
	root = realpathSync(root);
	const first = snapshot(root, lane, entry);
	const { value, pending } = first;
	const bytes = JSON.stringify(value);
	if (!isDeepStrictEqual(first, snapshot(root, lane, entry))) throw new TypeError("checkpoint: checkout changed during capture");
	const id = digest(bytes);
	const dir = resolve(root, ".omo/checkpoints");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (realpathSync(dir) !== dir) throw new TypeError("checkpoint: redirected directory");
	const path = resolve(dir, `${id}.json`);
	if (!existsSync(path)) {
		const temp = resolve(dir, randomUUID());
		writeFileSync(temp, bytes, { mode: 0o600, flag: "wx", flush: true });
		try { linkSync(temp, path); }
		catch (error) { if (error.code !== "EEXIST") throw error; }
		finally { unlinkSync(temp); }
	}
	if (realpathSync(path) !== path || digest(readFileSync(path)) !== id) throw new TypeError("checkpoint: corrupt snapshot");
	return { current: summary(value, id), pending };
}

export function verifyAdoption(root, input, contract, id) {
	const { current, pending } = capture(root, { lane_id: input.lane_id }, {
		issue: input.issue_number, branch: input.branch, facts: { preflight: { value: contract } },
	});
	if (!current.files.length) throw new TypeError("adoption: empty checkpoint; no changes to adopt");
	const cwd = resolve(root, input.worktree);
	if (!scopedCheckpointFiles(current.files, contract)) {
		// A reviewed fix-back can start after merging an upstream sibling.
		// Only subtract changes proven common with the actual tracking branch.
		if (input.mode !== "fix-back" || current.head !== input.starting_head_sha ||
			!current.dirty || !scopedCheckpointFiles(pending, contract)) {
			throw new TypeError("adoption: out-of-scope checkpoint");
		}
		const ref = `refs/remotes/origin/${input.base_branch}`;
		git(cwd, "check-ref-format", ref);
		const upstream = text(cwd, "rev-parse", "--verify", `${ref}^{commit}`);
		const base = text(cwd, "merge-base", "--all", upstream, current.head);
		if (!/^[a-f0-9]{40}$/u.test(base) || base === current.head) throw new TypeError("adoption: ambiguous or merged fix-back");
		git(cwd, "merge-base", "--is-ancestor", contract.base_sha, base);
		const authored = git(cwd, "diff", "--name-only", "--no-renames", "-z", base, current.head)
			.toString().split("\0").filter(Boolean);
		if (!scopedCheckpointFiles(authored, contract)) throw new TypeError("adoption: out-of-scope checkpoint");
	}
	if (id !== current.id) throw new TypeError("adoption: changed checkpoint");
	git(cwd, "merge-base", "--is-ancestor", contract.base_sha, input.starting_head_sha);
	git(cwd, "merge-base", "--is-ancestor", input.starting_head_sha, current.head);
	return current;
}
