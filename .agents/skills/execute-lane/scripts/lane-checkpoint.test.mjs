import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkpoint, verifyAdoption } from "./lane-checkpoint.mjs";

function integratedCheckout(t) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "fluo-checkpoint-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	git(root, "init", "-q", "-b", "main");
	git(root, "config", "user.name", "Fixture");
	git(root, "config", "user.email", "fixture@example.invalid");
	writeFileSync(join(root, "source"), "base\n");
	writeFileSync(join(root, "removed"), "obsolete\n");
	git(root, "add", "source", "removed");
	git(root, "commit", "-qm", "pinned base");
	const contract = { base_sha: git(root, "rev-parse", "HEAD"), sha256: "c".repeat(64), scope: ["source"], non_scope: [] };
	const branch = "issue-42";
	const worktree = `.worktrees/${branch}`;
	const cwd = join(root, worktree);
	git(root, "worktree", "add", "-q", "-b", branch, cwd);
	const issueGit = (...args) => git(cwd, ...args);
	const write = (file, content) => writeFileSync(join(cwd, file), `${content}\n`);
	write("source", "review candidate");
	issueGit("commit", "-qam", "authored change");
	git(root, "rm", "-q", "removed");
	writeFileSync(join(root, "upstream"), "upstream only\n");
	git(root, "add", "upstream");
	git(root, "commit", "-qm", "unrelated upstream changes");
	issueGit("merge", "-q", "--no-edit", "main");
	writeFileSync(join(root, "upstream"), "later main\n");
	git(root, "commit", "-qam", "later main");
	git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
	const input = { mode: "fix-back", lane_id: "fixture", issue_number: 42, branch, worktree,
		base_branch: "main", starting_head_sha: issueGit("rev-parse", "HEAD") };
	write("source", "dirty fix-back");
	const capture = () => checkpoint(root, input, { issue: 42, branch, facts: { preflight: { value: contract } } });
	const adopt = id => verifyAdoption(root, input, contract, id);
	return { root, input, contract, capture, adopt, write, issueGit };
}

test("verifyAdoption: integrated upstream is excluded from fix-back scope but retained in the full checkpoint", t => {
	const f = integratedCheckout(t);
	const saved = f.capture();
	const path = join(f.root, ".omo/checkpoints", `${saved.id}.json`);
	const bytes = readFileSync(path);

	const adopted = f.adopt(saved.id);

	assert.deepEqual(adopted, saved);
	assert.equal(saved.dirty, true);
	assert.deepEqual(saved.files, ["removed", "source", "upstream"]);
	assert.equal(createHash("sha256").update(bytes).digest("hex"), saved.id);
	const raw = JSON.parse(bytes);
	assert.deepEqual(Object.keys(raw), ["version", "lane", "issue", "branch", "contract", "head", "base", "files",
		"committed", "staged", "unstaged", "untracked"]);
	assert.equal(raw.base, f.contract.base_sha);
	assert.match(Buffer.from(raw.committed, "base64").toString(), /upstream only/);
	assert.match(Buffer.from(raw.unstaged, "base64").toString(), /dirty fix-back/);
	assert.deepEqual(readFileSync(path), bytes);
	f.write("source", "different dirty fix-back");
	assert.throws(() => f.adopt(saved.id), /changed checkpoint/);
});

for (const change of ["staged", "unstaged", "untracked"]) {
	test(`verifyAdoption: ${change} fix-back change on an integrated upstream path is rejected`, t => {
		const f = integratedCheckout(t);
		f.write(change === "untracked" ? "removed" : "upstream", "outside scope");
		if (change === "staged") {
			f.issueGit("add", "upstream");
		}
		const saved = f.capture();

		assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
	});
}

test("verifyAdoption: an authored edit to an upstream file is not exempt at the starting head", t => {
	const f = integratedCheckout(t);
	f.write("upstream", "authored edit");
	f.issueGit("commit", "-qm", "outside scope", "--", "upstream");
	f.input.starting_head_sha = f.issueGit("rev-parse", "HEAD");
	const saved = f.capture();

	assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
});

test("verifyAdoption: a fresh dirty checkpoint after HEAD advances cannot use the fix-back exception", t => {
	const f = integratedCheckout(t);
	f.issueGit("commit", "-qam", "advance within scope");
	f.write("source", "more pending work");
	const saved = f.capture();

	assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
});

test("verifyAdoption: implement retains full pinned-base scope even at an integrated starting head", t => {
	const f = integratedCheckout(t);
	f.input.mode = "implement";
	const saved = f.capture();

	assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
});

test("verifyAdoption: an integrated fix-back without pending work is not eligible", t => {
	const f = integratedCheckout(t);
	f.write("source", "review candidate");
	const saved = f.capture();

	assert.equal(saved.dirty, false);
	assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
});

test("verifyAdoption: pending work alone cannot replace an empty authored diff", t => {
	const f = integratedCheckout(t);
	f.write("source", "base");
	f.issueGit("commit", "-qam", "undo authored change");
	f.input.starting_head_sha = f.issueGit("rev-parse", "HEAD");
	f.write("source", "pending work");
	const saved = f.capture();

	assert.throws(() => f.adopt(saved.id), /out-of-scope checkpoint/);
});

for (const scenario of ["already merged", "multiple merge bases"]) {
	test(`verifyAdoption: ${scenario} cannot establish a distinct common upstream base`, t => {
		const f = integratedCheckout(t);
		const upstream = scenario === "already merged" ? "HEAD" :
			f.issueGit("commit-tree", "HEAD^{tree}", "-p", "HEAD^2", "-p", "HEAD^1", "-m", "parallel merge");
		f.issueGit("update-ref", "refs/remotes/origin/main", upstream);
		const saved = f.capture();

		assert.throws(() => f.adopt(saved.id), /ambiguous or merged fix-back/);
	});
}

test("verifyAdoption: a pinned base on the issue side cannot justify subtracting upstream changes", t => {
	const f = integratedCheckout(t);
	f.contract.base_sha = f.issueGit("rev-parse", "HEAD^1");
	const saved = f.capture();

	assert.throws(() => f.adopt(saved.id), /merge-base --is-ancestor/);
});

test("verifyAdoption: a fully scoped implement checkpoint needs no tracking branch", t => {
	const f = integratedCheckout(t);
	f.input.mode = "implement";
	f.input.starting_head_sha = f.contract.base_sha;
	f.contract.scope.push("removed", "upstream");
	f.input.base_branch = "untracked-base";
	const saved = f.capture();

	assert.deepEqual(f.adopt(saved.id), saved);
});
