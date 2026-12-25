import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { contractDigest, createPreflight, evaluatePreflight } from '../../issue-preflight/scripts/contracts.mjs';
import { buildReviewFact } from '../../review-head/scripts/contracts.mjs';
import { observeReviewRetention } from './lane-v4-cli.mjs';
import { prepareReviewInput, prepareReviewTransfer, readReviewTransfer, reviewTransferLimits,
  prepareSourceFootprint, sourceFootprintCategories } from './workflow-preparation.mjs';
import * as preparation from './workflow-preparation.mjs';
import { checkpoint } from './lane-checkpoint.mjs';
import { parseRegistration, readRegisteredAgents, validateDispatchTarget } from './dispatch-targets.mjs';
import { createCommandRunner } from '../../../../examples/react-vite-ssr/tests/verify-background-starter.mjs';
import { migrationCommands, migrationEnvironmentRecipe, runtimeProbeArgv } from './migration-receipt-capture.mjs';
import { fixtureProcessTable } from './managed-execution.test.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const modulePath = fileURLToPath(new URL('./workflow-preparation.mjs', import.meta.url));

const vitestReporter = fileURLToPath(
	new URL('./fix-back-vitest-reporter.mjs', import.meta.url),
);
const vitestModules = fileURLToPath(
	new URL('../../../../node_modules', import.meta.url),
);

function vitestRedFixture(t, scenario = 'assertion', modulesKind = 'directory-symlink') {
	const value = fixture(t);
	const { input } = value;
	const testFile = 'packages/fixture/regression.test.mjs';
	const baseline = [
		"export default { test: { projects: [{ test: { name: 'packages', include: ['packages/**/*.test.mjs'],",
		`pool: '${scenario === 'threads' ? 'threads' : 'forks'}',`,
		`setupFiles: ${scenario === 'setup' ? "['./setup.mjs']" : '[]'},`,
		`globalSetup: ${
			scenario === 'global-setup' ? "['./setup.mjs']" : '[]'
		} } }] } };`,
	].join('\n');
	writeFileSync(join(value.root, 'vitest.config.mjs'), baseline);
	writeFileSync(
		join(value.root, 'setup.mjs'),
		"throw new Error('setup failure');\n",
	);
	writeFileSync(
		join(value.root, '.gitignore'),
		'.omo/\nnode_modules\nreview/\nreproduction/\nevidence/\n',
	);
	symlinkSync(vitestModules, join(value.root, 'node_modules'), 'dir');
	git(value.root, 'add', 'vitest.config.mjs', 'setup.mjs', '.gitignore');
	git(value.root, 'commit', '-qm', 'Vitest baseline');
	const previous = git(value.root, 'rev-parse', 'HEAD');
	mkdirSync(join(value.root, 'packages/fixture'), { recursive: true });
	const body =
		scenario === 'runtime'
			? "throw new ReferenceError('AssertionError');"
			: scenario === 'helper'
				? 'check(value);'
				: scenario === 'wrong-line'
					? 'expect(value).toBe(3);'
					: "expect(`ReferenceError: ${value}`).toBe('ReferenceError: 3');";
	const testCall =
		scenario === 'green-skip'
			? 'test.skipIf(value === 3)'
			: scenario === 'green-todo'
				? '(value === 3 ? test.todo : test)'
				: `test${scenario === 'skip' ? '.skip' : scenario === 'todo' ? '.todo' : ''}`;
	const source =
		[
			"import { test, expect, describe, beforeEach, afterEach, beforeAll, afterAll, aroundEach, onTestFinished } from 'vitest';",
			"import { value } from '../../source.mjs';",
			...(scenario.startsWith('async-')
				? ["import { readFile } from 'node:fs/promises';"]
				: []),
			...(scenario === 'async-hook'
				? ["beforeEach(async () => { await readFile(import.meta.filename); expect(value).toBe(3); });"]
				: []),
			...(scenario === 'async-fixture'
				? ["const fixtureTest = test.extend({ input: async ({}, use) => { await readFile(import.meta.filename); expect(value).toBe(3); await use(value); } });"]
				: []),
			...(scenario === 'threads'
				? [
						"import { mkdirSync, writeFileSync } from 'node:fs';",
						"mkdirSync('.omo', { recursive: true });",
						"writeFileSync('.omo/worker-ran', 'ran');",
					]
				: []),
			...(scenario === 'module' ? ["import './missing.mjs';"] : []),
			...(scenario === 'file-spoof'
				? ["import { mkdirSync, writeFileSync } from 'node:fs';"]
				: []),
			...(scenario === 'syntax' ? ['const = ;'] : []),
			...(scenario === 'helper'
				? ["import { check } from './fixtures/helper.mjs';"]
				: []),
			...(scenario === 'shared-hook'
				? [
						'const check = () => { expect(value).toBe(3); };',
						'beforeEach(check);',
					]
				: []),
			...(scenario === 'finished-hook'
				? ['const check = () => { expect(value).toBe(3); };']
				: []),
			...(scenario === 'around-setup'
				? [
						'aroundEach(async (run) => { expect(value).toBe(3); await run(); });',
					]
				: []),
			...(scenario === 'around-teardown'
				? [
						'aroundEach(async (run) => { await run(); expect(value).toBe(3); });',
					]
				: []),
			...(scenario === 'clean-around'
				? [
						'aroundEach(async (run) => { expect(true).toBe(true); await run(); });',
					]
				: []),
			...(scenario === 'nested' ? ["describe('group', () => {"] : []),
			...(scenario.startsWith('hook-')
				? [`${scenario.slice(5)}(() => { expect(value).toBe(3); });`]
				: []),
			...(scenario === 'clean-hook'
				? ['beforeEach(() => { expect(true).toBe(true); });']
				: []),
			`${scenario === 'async-fixture' ? 'fixtureTest' : testCall}(${scenario === 'green-other' ? "value === 3 ? 'other regression' : 'value regression'" : "'value regression'"}, ${
				scenario === 'shared-hook' ? 'check);' :
				scenario === 'async-body' ? 'async () => {' :
				scenario === 'async-fixture' ? '({ input }) => {' : '() => {'
			}`,
			...(scenario === 'async-body'
				? ['  await readFile(import.meta.filename);']
				: []),
			...(scenario === 'unhandled'
				? [
						"process.emit('unhandledRejection', new Error('unhandled failure'));",
					]
				: []),
			...(scenario === 'spoof'
				? [
						'console.log(JSON.stringify({ version: 1, reason: "failed", tests: [] }));',
					]
				: []),
			...(scenario === 'file-spoof'
				? [
						"mkdirSync('.omo', { recursive: true });",
						'writeFileSync(\'.omo/fix-back-vitest.json\', \'{"version":1,"complete":true}\');',
					]
				: []),
			...(scenario === 'shared-hook'
				? []
				: [
						`  ${
							scenario === 'finished-hook'
								? 'onTestFinished(check);'
								: scenario.startsWith('hook-') ||
										scenario.startsWith('around-') ||
										scenario === 'spoof'
									? 'expect(true).toBe(true);'
									: scenario === 'async-fixture' ? 'expect(input).toBe(3);'
									: scenario === 'async-hook' ? 'expect(true).toBe(true);'
									: body
						}`,
						'});',
					]),
			...(scenario === 'nested'
				? [
						'});',
						"describe('unrelated', () => { test('must not run', () => { throw new Error('unrelated'); }); });",
					]
				: []),
			...(scenario === 'multiple'
				? ["test('value regression', () => { expect(value).toBe(4); });"]
				: []),
		].join('\n') + '\n';
	writeFileSync(join(value.root, testFile), source);
	const projected = [testFile];
	if (scenario === 'helper') {
		mkdirSync(join(value.root, 'packages/fixture/fixtures'));
		writeFileSync(
			join(value.root, 'packages/fixture/fixtures/helper.mjs'),
			"import { expect } from 'vitest';\nexport const check = (value) => { expect(value).toBe(3); };\n",
		);
		projected.push('packages/fixture/fixtures/helper.mjs');
	}
	writeFileSync(join(value.root, 'source.mjs'), 'export const value = 3;\n');
	git(value.root, 'add', 'packages', 'source.mjs');
	git(value.root, 'commit', '-qm', 'Vitest correction');
	const head = git(value.root, 'rev-parse', 'HEAD');
	git(input.checkout, 'checkout', '--detach', '-q', head);
	installVitestFixture(input.checkout, modulesKind);
	input.head_sha = head;
	input.implementation = {
		mode: 'fix-back',
		previous_head_sha: previous,
		head_sha: head,
		contract_sha256: '',
	};
	const argv = [
		process.execPath,
		'node_modules/vitest/vitest.mjs',
		'run',
		'--project=packages',
		testFile,
		scenario === 'nested'
			? '--testNamePattern=^group value regression$'
			: '--testNamePattern=^value regression$',
		`--reporter=${vitestReporter}`,
		'--outputFile=.omo/fix-back-vitest.json',
		'--maxWorkers=1',
		'--no-file-parallelism',
	];
	const command = ['node', ...argv.slice(1)]
		.map((arg) =>
			/^[\w./=:-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`,
		)
		.join(' ');
	input.contract = createPreflight({
		...input.contract,
		scope: ['source.mjs', ...projected],
		validation: [command],
	});
	input.implementation.contract_sha256 = input.contract.sha256;
	input.changed_paths = git(
		value.root,
		'diff',
		'--name-only',
		value.baseHead,
		head,
	).split('\n');
	input.policy = evaluatePreflight(input.contract, {
		issue: 42,
		issueSha256: input.issue_sha256,
		baseSha: value.base,
		changedFiles: input.changed_paths,
	}).policy;
	input.contract = createPreflight({
		...input.contract,
		scope: input.changed_paths,
	});
	input.implementation.contract_sha256 = input.contract.sha256;
	input.policy = evaluatePreflight(input.contract, {
		issue: 42,
		issueSha256: input.issue_sha256,
		baseSha: value.base,
		changedFiles: input.changed_paths,
	}).policy;
	input.diff = value.store(
		'vitest.diff',
		execFileSync(
			'git',
			[
				'diff',
				'--binary',
				'--full-index',
				'--no-renames',
				value.baseHead,
				head,
			],
			{ cwd: value.root, encoding: 'utf8' },
		),
	);
	input.required_checks = [command];
	writeFileSync(input.accepted_contract_path, JSON.stringify(input.contract));
	input.observation = value.store('vitest-plan.json', {
		issue: 42,
		decision: { action: 'review' },
		obs: {
			preflight: input.contract,
			preflightPolicy: input.policy,
			issueSha256: input.issue_sha256,
			baseSha: value.base,
			headSha: head,
			changedFiles: input.changed_paths,
		},
	});
	const patch = value.store(
		'vitest.patch',
		execFileSync(
			'git',
			[
				'diff',
				'--binary',
				'--full-index',
				'--no-renames',
				previous,
				head,
				'--',
				...projected,
			],
			{ cwd: value.root, encoding: 'utf8' },
		),
	);
	const checkout = join(value.root, 'reproduction');
	git(value.root, 'worktree', 'add', '--quiet', '--detach', checkout, previous);
	installVitestFixture(checkout, modulesKind);
	const capture = {
		version: 1,
		stage: 'fix-back-red',
		root: value.root,
		checkout,
		artifact_root: join(input.artifact_root, 'red'),
		issue: 42,
		contract: input.contract,
		implementation: input.implementation,
		command,
		argv,
		regression_patch: { ...patch, path: `evidence/${patch.path}` },
		failure: {
			file: testFile,
			line: source.split('\n').findIndex((line) => line.startsWith('  ')) + 1,
			test:
				scenario === 'wrong-test'
					? 'unrelated'
					: scenario === 'nested'
						? 'group > value regression'
						: 'value regression',
		},
	};
	if (scenario === 'wrong-line') capture.failure.line += 1;
	if (scenario === 'async-body') capture.failure.line += 1;
	if (scenario === 'async-hook' || scenario === 'async-fixture')
		capture.failure.line =
			source.split('\n').findIndex((line) => line.startsWith(
				scenario === 'async-hook' ? 'beforeEach(' : 'const fixtureTest',
			)) + 1;
	if (scenario === 'shared-hook')
		capture.failure.line =
			source.split('\n').findIndex((line) => line.startsWith('const check')) +
			1;
	if (scenario === 'finished-hook')
		capture.failure.line =
			source.split('\n').findIndex((line) => line.startsWith('const check')) +
			1;
	if (scenario.startsWith('around-'))
		capture.failure.line =
			source.split('\n').findIndex((line) => line.startsWith('aroundEach')) + 1;
	const run = () => cli(value, 'fix-back-red', capture);
	const captureGreen = () => {
		return cli(value, 'fix-back-green', { ...capture, stage: 'fix-back-green',
			checkout: input.checkout, artifact_root: input.artifact_root });
	};
	const green = ({ reportOnly = false } = {}) => {
		if (!reportOnly) {
			const result = captureGreen();
			assert.equal(result.status, 0, result.stderr);
			input.evidence = [{ command, receipt: JSON.parse(result.stdout).receipt }];
			return;
		}
		// An actual legacy-style report without a collector receipt is the
		// preceding-head witness; keep this setup runnable without the new CLI.
		const { NODE_TEST_CONTEXT: _context, ...environment } = process.env;
		const result = spawnSync(argv[0], argv.slice(1), {
			cwd: input.checkout,
			env: environment,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
			timeout: 30_000,
		});
		assert.equal(result.error, undefined);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(
			result.output[3],
			readFileSync(join(input.checkout, '.omo/fix-back-vitest.json'), 'utf8'),
		);
		input.evidence = [
			{
				command,
				receipt: value.store('vitest-green.json', {
					...value.receipt,
					command,
					argv,
					head_sha: head,
					tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'),
					contract_sha256: input.contract.sha256,
					stdout: value.store('vitest-green.stdout', result.stdout),
					stderr: value.store('vitest-green.stderr', result.stderr),
					test_results: value.store('vitest-green.report', result.output[3]),
				}),
			},
		];
	};
	const attach = () => {
		const result = run();
		assert.equal(
			result.status,
			0,
			[
				result.stderr,
				...['stdout', 'stderr', 'vitest.json'].map((name) =>
					existsSync(join(capture.artifact_root, name))
						? readFileSync(join(capture.artifact_root, name), 'utf8')
						: '',
				),
			].join('\n'),
		);
		// Nested references remain relative to the original receipt directory.
		const bytes = readFileSync(join(capture.artifact_root, 'receipt.json'));
		input.fix_back_red = {
			path: 'red/receipt.json',
			sha256: hash(bytes),
			bytes: bytes.length,
		};
	};
	return { ...value, capture, run, attach, green, captureGreen };
}

test('#4232 Vitest capture: non-absolute Node argv[0] -> typed block before projection or capture', (t) => {
	const value = vitestRedFixture(t);
	value.capture.argv[0] = 'node';

	const red = value.run();
	const green = value.captureGreen();

	for (const result of [red, green]) {
		assert.equal(result.status, 1, result.stderr);
		const error = JSON.parse(result.stderr);
		assert.equal(error.kind, 'input-preparation');
		assert.equal(error.fix_back_eligible, false);
		assert.match(error.error, /Node executable must be an absolute path/u);
	}
	assert.equal(git(value.capture.checkout, 'status', '--porcelain=v1'), '');
	assert.equal(existsSync(value.capture.artifact_root), false);
	assert.equal(existsSync(join(value.input.artifact_root, 'vitest-green.json')), false);
	assert.equal(existsSync(join(value.input.checkout, '.omo/fix-back-vitest.json')), false);
});

test('#4232 Vitest body assertion: real RED and GREEN -> common authenticated evidence', (t) => {
	const value = vitestRedFixture(t);
	// The repository root need not install dependencies used by separate worktrees.
	unlinkSync(join(value.root, 'node_modules'));
	value.attach();
	value.green();

	const prepared = prepareReviewInput(value.input);

	assert.equal(prepared.common.fix_back_red.receipt.exit_code, 1);
	assert.equal(
		prepared.common.readable_index.commands[0].test_results.stats.passed,
		1,
	);
	for (const reviewer of prepared.reviewers) {
		assert.deepEqual(reviewer.input.fix_back_red, prepared.common.fix_back_red);
		assert.deepEqual(
			reviewer.input.readable_index,
			prepared.common.readable_index,
		);
	}
});

test('Vitest direct body assertion after awaited file I/O is admissible RED', (t) => {
	const value = vitestRedFixture(t, 'async-body');
	const result = value.run();

	assert.equal(result.status, 0, result.stderr);
	const receipt = JSON.parse(readFileSync(join(value.capture.artifact_root, 'receipt.json'), 'utf8'));
	assert.deepEqual(receipt.failure, value.capture.failure);
});

test('#4232 Vitest review: GREEN without captured completion -> rejected', (t) => {
	const value = vitestRedFixture(t);
	value.attach();
	value.green({ reportOnly: true });

	assert.throws(
		() => prepareReviewInput(value.input),
		(error) => error.kind === 'input-preparation' &&
			error.fix_back_eligible === false && /missing captured completion/u.test(error.message),
	);
});

test('#4232 Vitest RED: threads pool -> rejected before the worker runs', (t) => {
	const value = vitestRedFixture(t, 'threads');
	const result = value.run();

	assert.equal(result.status, 1);
	const block = JSON.parse(result.stderr);
	assert.equal(block.kind, 'input-preparation');
	assert.equal(block.fix_back_eligible, false);
	assert.match(block.error, /missing private reporter completion/u);
	assert.match(readFileSync(join(value.capture.artifact_root, 'stderr'), 'utf8'),
		/requires the isolated packages forks pool/u);
	assert.equal(existsSync(join(value.capture.checkout, '.omo/worker-ran')), false);
	assert.equal(existsSync(join(value.capture.artifact_root, 'receipt.json')), false);
});

for (const scenario of [
	'module',
	'syntax',
	'setup',
	'global-setup',
	'hook-beforeEach',
	'hook-afterEach',
	'hook-beforeAll',
	'hook-afterAll',
	'async-hook',
	'async-fixture',
	'shared-hook',
	'finished-hook',
	'around-setup',
	'around-teardown',
	'unhandled',
	'runtime',
	'helper',
	'wrong-line',
	'wrong-test',
	'multiple',
	'skip',
	'todo',
	'spoof',
	'file-spoof',
]) {
	test(`#4232 Vitest RED: ${scenario} -> fail-closed preparation block`, (t) => {
		const value = vitestRedFixture(t, scenario);

		const result = value.run();

		assert.equal(result.status, 1);
		const block = JSON.parse(result.stderr);
		assert.equal(block.kind, 'input-preparation');
		assert.equal(block.fix_back_eligible, false);
		assert.match(block.error, /Vitest/u);
		if (scenario === 'async-hook' || scenario === 'async-fixture') {
			const report = JSON.parse(readFileSync(join(value.capture.checkout, '.omo/fix-back-vitest.json'), 'utf8'));
			const [error] = report.tests[0].errors;
			assert.equal(error.name, 'AssertionError');
			assert.equal(error.locations[0].file, value.capture.failure.file);
			assert.equal(error.locations[0].line, value.capture.failure.line);
			assert.equal(error.body, false);
		}
		if (scenario === 'file-spoof')
			assert.match(block.error, /missing private reporter completion/u);
		assert.equal(existsSync(join(value.capture.artifact_root, 'stdout')), true);
		assert.equal(existsSync(join(value.capture.artifact_root, 'stderr')), true);
		assert.equal(
			existsSync(join(value.capture.artifact_root, 'receipt.json')),
			false,
		);
	});
}

for (const scenario of ['clean-hook', 'clean-around', 'nested']) {
	test(`#4232 Vitest ${scenario}: selected body assertion -> accepted RED and GREEN`, (t) => {
		const value = vitestRedFixture(t, scenario);
		value.attach();
		value.green();

		assert.equal(prepareReviewInput(value.input).status, 'prepared');
	});
}

for (const scenario of ['green-skip', 'green-todo', 'green-other']) {
	test(`#4232 Vitest GREEN: real ${scenario} -> rejected despite exit zero`, (t) => {
		const value = vitestRedFixture(t, scenario);
		value.attach();
		const result = value.captureGreen();
		assert.equal(result.status, 1);
		const block = JSON.parse(result.stderr);
		assert.equal(block.kind, 'input-preparation');
		assert.equal(block.fix_back_eligible, false);
		assert.match(block.error, /Vitest proof: module, setup or suite hook failure/u);
		assert.equal(existsSync(join(value.input.artifact_root, 'vitest-green.json')), false);
	});
}

test('#4232 Vitest review: two matching channels from a different run -> rejected', (t) => {
	const value = vitestRedFixture(t);
	value.attach();
	value.green();
	const root = value.input.artifact_root;
	const first = JSON.parse(readFileSync(join(root, 'vitest-green.json'), 'utf8'));
	const stale = join(root, 'earlier-run');
	mkdirSync(stale);
	for (const name of ['fix-back-vitest.json', 'fix-back-vitest-green-receipt.json']) {
		renameSync(join(value.input.checkout, '.omo', name), join(stale, name));
	}
	for (const name of ['vitest-green.json', first.stdout.path, first.stderr.path,
		first.test_results.path, first.completion.path]) {
		renameSync(join(root, name), join(stale, name));
	}
	value.green();
	const second = JSON.parse(readFileSync(join(root, 'vitest-green.json'), 'utf8'));
	assert.notEqual(first.run_id, second.run_id);
	assert.equal(prepareReviewInput(value.input).status, 'prepared');
	const prefix = (ref) => ({ ...ref, path: `earlier-run/${ref.path}` });
	value.input.evidence[0].receipt = value.store('stale-green.json', {
		...first, stdout: prefix(first.stdout), stderr: prefix(first.stderr),
		test_results: second.test_results, completion: second.completion,
	});
	assert.throws(
		() => prepareReviewInput(value.input),
		(error) => error.kind === 'input-preparation' && error.fix_back_eligible === false &&
			/belongs to a different run/u.test(error.message),
	);
});

test('#4232 Vitest preparation: authenticated reporter tampering and missing GREEN -> fail closed', (t) => {
	const value = vitestRedFixture(t);
	value.attach();
	value.green();
	const receipt = JSON.parse(
		readFileSync(join(value.input.artifact_root, 'vitest-green.json'), 'utf8'),
	);
	const report = JSON.parse(
		readFileSync(
			join(value.input.artifact_root, 'vitest-green.report'),
			'utf8',
		),
	);

	for (const [name, mutate] of [
		[
			'incomplete',
			(r) => {
				r.complete = false;
			},
		],
		[
			'reporter',
			(r) => {
				r.reporter_sha256 = '0'.repeat(64);
			},
		],
		[
			'test',
			(r) => {
				r.tests[0].test = 'other regression';
			},
		],
		[
			'file',
			(r) => {
				r.tests[0].file = 'packages/other.test.mjs';
			},
		],
		[
			'hook',
			(r) => {
				r.tests[0].hooks.beforeEach = 'run';
			},
		],
		[
			'unhandled',
			(r) => {
				r.unhandled.push({ name: 'Error' });
			},
		],
		[
			'no-tests',
			(r) => {
				r.tests = [];
			},
		],
		['missing', null],
		['malformed', null],
	]) {
		const changed = structuredClone(report);
		mutate?.(changed);
		const next = {
			...receipt,
			test_results: value.store(
				'vitest-mutated.report',
				name === 'malformed' ? '{"complete":' : changed,
			),
		};
		if (name === 'missing') delete next.test_results;
		value.input.evidence[0].receipt = value.store('vitest-mutated.json', next);
		assert.throws(
			() => prepareReviewInput(value.input),
			(error) =>
				error.kind === 'input-preparation' && error.fix_back_eligible === false,
			name,
		);
	}
});

function installVitestFixture(checkout, kind) {
	const modules = join(checkout, 'node_modules');
	if (kind === 'owned-directory') {
		mkdirSync(modules);
		symlinkSync(join(vitestModules, 'vitest'), join(modules, 'vitest'), 'dir');
	} else {
		symlinkSync(vitestModules, modules, 'dir');
	}
}

function replaceVitestFixture(checkout, kind, entrypoint) {
	const modules = join(checkout, 'node_modules');
	const shared = realpathSync(vitestModules);
	const expectedTarget = realpathSync(join(shared, 'vitest', 'vitest.mjs'));
	const sharedSnapshot = () => ({
		entries: readdirSync(shared).sort(),
		entrypoint: readFileSync(expectedTarget),
		resolvedEntrypoint: realpathSync(join(shared, 'vitest', 'vitest.mjs')),
	});
	const before = sharedSnapshot();
	const initial = lstatSync(modules);
	assert.equal(initial.isDirectory(), kind === 'owned-directory');
	assert.equal(initial.isSymbolicLink(), kind === 'directory-symlink');
	assert.equal(realpathSync(join(modules, 'vitest', 'vitest.mjs')), expectedTarget);
	if (initial.isSymbolicLink()) {
		assert.equal(realpathSync(modules), shared);
		unlinkSync(modules);
	} else {
		assert.equal(realpathSync(modules), join(realpathSync(checkout), 'node_modules'));
		rmSync(modules, { recursive: true });
	}
	mkdirSync(join(modules, 'vitest'), { recursive: true });
	writeFileSync(join(modules, 'vitest', 'vitest.mjs'), entrypoint);
	return () => assert.deepEqual(sharedSnapshot(), before);
}

for (const kind of ['owned-directory', 'directory-symlink']) {
test(`#4232 Vitest capture: substituted ${kind} checkout entrypoint -> rejected before spawn`, (t) => {
	const value = vitestRedFixture(t, 'assertion', kind);
	const marker = join(value.capture.checkout, 'node_modules/entrypoint-ran');
	const assertSharedUnchanged = replaceVitestFixture(value.capture.checkout, kind,
		`import { writeFileSync } from 'node:fs';\nwriteFileSync(${
			JSON.stringify(marker)
		}, 'ran');\n`);

	const result = value.run();

	assert.equal(
		existsSync(marker),
		false,
		'unapproved checkout entrypoint must not execute',
	);
	assert.equal(result.status, 1, result.stderr);
	assert.match(
		JSON.parse(result.stderr).error,
		/substituted executable or runner entrypoint/u,
	);
	assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
	assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
	assert.equal(existsSync(value.capture.artifact_root), false);
	assert.equal(
		git(value.capture.checkout, 'diff', '--cached', '--name-only'),
		'',
	);
	assertSharedUnchanged();
});

test(`#4232 Vitest review: substituted corrected ${kind} checkout entrypoint -> typed block`, (t) => {
	const value = vitestRedFixture(t, 'assertion', kind);
	value.attach();
	value.green();
	assert.equal(prepareReviewInput(value.input).status, 'prepared');
	const assertSharedUnchanged = replaceVitestFixture(value.input.checkout, kind, '// inert unapproved entrypoint\n');

	assert.throws(
		() => prepareReviewInput(value.input),
		(error) =>
			error.kind === 'input-preparation' &&
			error.fix_back_eligible === false &&
			/substituted executable or runner entrypoint/u.test(error.message),
	);
	assertSharedUnchanged();
});
}

test('#4232 Vitest argv: runner, reporter and behavior substitution -> no command executed', (t) => {
	const value = vitestRedFixture(t);
	const initial = [...value.capture.argv];
	for (const [name, mutate] of [
		[
			'executable',
			(argv) => {
				argv[0] = '/usr/bin/false';
			},
		],
		[
			'entrypoint',
			(argv) => {
				argv[1] = './node_modules/vitest/vitest.mjs';
			},
		],
		[
			'reporter',
			(argv) => {
				argv[6] = '--reporter=./fake.mjs';
			},
		],
		[
			'project',
			(argv) => {
				argv[3] = '--project=tooling';
			},
		],
		[
			'extra-behavior',
			(argv) => {
				argv.push('--passWithNoTests');
			},
		],
	]) {
		value.capture.argv = [...initial];
		mutate(value.capture.argv);
		const result = value.run();
		assert.equal(result.status, 1, name);
		assert.equal(JSON.parse(result.stderr).fix_back_eligible, false, name);
		assert.equal(existsSync(value.capture.artifact_root), false, name);
	}
});


function firstRedFixture(t, scenario = 'tap', findingAxis = 'code') {
  const value = fixture(t, true);
  const { input, store, baseHead } = value;
  const root = realpathSync(value.root);
  const nested = scenario === 'nested';
  const setup = scenario === 'setup' || nested;
  const isVitest = scenario === 'vitest' || setup;
  const file = isVitest ? 'packages/fixture/regression.test.mjs' : 'regression.test.mjs';
  writeFileSync(join(root, '.gitignore'), '.omo/\nnode_modules\n.worktrees/\nreview/\ndist/\n');
  if (setup) {
    writeFileSync(join(root, 'setup.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';
      export default function setup() {
        if (process.cwd().endsWith('/first-0')) throw new Error('build prerequisite unavailable');
        mkdirSync('packages/fixture/dist', { recursive: true });
        writeFileSync('packages/fixture/dist/index.js', '');
      }`);
    git(root, 'add', 'setup.mjs');
  }
  writeFileSync(join(root, 'vitest.config.mjs'),
    `export default { test: { projects: [{ test: { name: 'packages', pool: 'forks', ${setup ? "globalSetup: './setup.mjs'" : ''} } }] } };\n`);
  git(root, 'add', '.gitignore', 'vitest.config.mjs');
  git(root, 'commit', '-qm', 'reviewed runner');
  const previous = git(root, 'rev-parse', 'HEAD');
  const worktree = join(root, '.worktrees/issue-42');
  git(root, 'switch', '-q', 'main');
  git(root, 'worktree', 'add', '-q', worktree, 'issue-42');
  const detached = (name, at = previous) => {
    const path = join(root, '.worktrees', name);
    git(root, 'worktree', 'add', '-q', '--detach', path, at);
    if (isVitest) symlinkSync(vitestModules, join(path, 'node_modules'), 'dir');
    return path;
  };
  const draft = detached('draft');
  mkdirSync(dirname(join(draft, file)), { recursive: true });
  const names = ['delivery', 'integration'].includes(scenario) ? ['lower'] : ['lower', 'upper'];
  const tests = [isVitest ? "import { test, expect } from 'vitest';" : "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    `import { value } from '${isVitest ? '../../' : './'}source.mjs';`,
    ...names.map((name, i) => `test('${name}', () => ${isVitest ? `expect(value + ${i}).toBe(${3 + i})`
      : `assert.equal(value + ${i}, ${scenario === 'pass' ? 2 : 3 + i})`});`)];
  const helper = `fixtures/${file}`;
  if (nested) {
    tests[0] = "import { describe, it, expect } from 'vitest';";
    tests.splice(3, 2, "describe('range (v1.0)', () => {",
      "  it.each(['lower', 'upper'])('check %s', () => expect(value).toBe(3));", '});');
  }
  const withHelper = scenario === 'helper' || scenario === 'replay-helper';
  if (withHelper) {
    mkdirSync(join(draft, 'fixtures'));
    writeFileSync(join(draft, helper), "import assert from 'node:assert/strict';\n\n\nexport function check(value) { assert.equal(value, 3); }\n");
    git(draft, 'add', helper);
    tests[1] += ` import { check } from './${helper}';`;
    tests[3] = scenario === 'helper' ? "test('lower', () => check(value));"
      : "test('lower', () => process.cwd().endsWith('/red-0') ? check(value) : assert.equal(value, 3));";
  }
  writeFileSync(join(draft, file), `${tests.join('\n')}\n`);
  git(draft, 'add', file);
  const diff = (cwd, ...args) => execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', ...args], { cwd, encoding: 'utf8' });
  const owner = (name, bytes) => ({ ...store(name, bytes), path: `.omo/evidence/${name}` });
  const regression_patch = owner('approved.patch', diff(draft, '--cached'));
  const selections = names.map((signature, index) => {
    const title = nested ? `range (v1.0) check ${signature}` : signature;
    const pattern = nested ? `range \\(v1\\.0\\) check ${signature}` : signature;
    const argv = isVitest ? [process.execPath, 'node_modules/vitest/vitest.mjs', 'run', '--project=packages', file,
      `--testNamePattern=^${pattern}$`, `--reporter=${vitestReporter}`, '--outputFile=.omo/fix-back-vitest.json',
      '--maxWorkers=1', '--no-file-parallelism'] :
      [process.execPath, '--test', '--test-reporter=tap', `--test-name-pattern=^${signature}$`, file];
    const command = ['node', ...argv.slice(1)].map(arg => /^[\w./=:-]+$/u.test(arg) ? arg : `'${arg}'`).join(' ');
    return { signature, checkout: detached(`first-${index}`), command, argv, failure: { test: title, file, line: nested ? 5 : 4 + index } };
  });
  const scope = ['.gitignore', 'vitest.config.mjs', 'source.mjs', file, ...(withHelper ? [helper] : []), ...(setup ? ['setup.mjs'] : [])];
  const contract = createPreflight({ ...input.contract, scope, validation: selections.map(s => s.command) });
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  const obs = { laneId: 'fixture', branch: 'issue-42', worktree, preflight: contract, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: previous, changedFiles: git(root, 'diff', '--name-only', baseHead, previous).split('\n') };
  const policy = evaluatePreflight(contract, { ...obs, issue: 42 }).policy;
  const blockers = names.map(signature => ({ reviewer: findingAxis, signature, evidence: `source.mjs:1 ${signature}`,
    status: 'unresolved', fix_back_eligible: true }));
  const review = buildReviewFact({ head_sha: previous, preflight_sha256: policy.sha256, active_axes: policy.active_axes,
    reviews: policy.active_axes.map(reviewer => ({ reviewer, agent: `fluo-${reviewer}-reviewer`,
      reviewed_head_sha: previous, preflight_sha256: policy.sha256, verdict_signal: reviewer === findingAxis ? 'BLOCK' : 'PASS',
      blockers: reviewer === findingAxis ? blockers : [], observations: [],
      evidence: [{ acceptance: 'value', locations: ['source.mjs:1'] }] })) }, previous, policy);
  const facts = { review: { head: previous, value: review, accepted_at: new Date().toISOString() } };
  const observation = owner('blocked.json', { issue: 42, decision: { action: 'fix-back', reason: 'review-block', head: previous },
    obs: { ...obs, preflightPolicy: policy, review, facts, reviewAcceptedAt: facts.review.accepted_at } });
  const wrapper = { version: 1, stage: 'implement', root, accepted_contract_path: input.accepted_contract_path, contract,
    input: { version: 1, lane_id: 'fixture', issue_number: 42, issue_url: 'https://example.test/42', issue_title: 'value',
      base_branch: 'main', branch: 'issue-42', worktree: '.worktrees/issue-42', starting_head_sha: previous,
      preflight_sha256: contract.sha256, mode: 'fix-back', existing_pr: null, blockers, fix_back_attempt: 1 } };
  const request = { version: 1, stage: 'fix-back-first-red', wrapper, observation, regression_patch, selections };
  const run = (env = { npm_config_user_agent: 'pnpm/10.4.1' }) => cli({ ...value, env }, request.stage, request);
  const correct = (first) => {
    git(worktree, 'apply', '--index', join(root, regression_patch.path));
    writeFileSync(join(worktree, 'source.mjs'), 'export const value = 3;\n');
    git(worktree, 'commit', '-qam', 'fix');
    if (scenario === 'integration') {
      writeFileSync(join(root, 'sibling.test.mjs'), 'export {};\n');
      git(root, 'add', 'sibling.test.mjs');
      git(root, 'commit', '-qm', 'merged sibling');
      input.base_head_sha = git(root, 'rev-parse', 'HEAD');
      git(root, 'update-ref', 'refs/remotes/origin/main', input.base_head_sha);
      git(worktree, 'merge', '--no-ff', '--no-edit', '-q', input.base_head_sha);
    }
    const head = git(worktree, 'rev-parse', 'HEAD');
    const changed_paths = git(root, 'diff', '--name-only', input.base_head_sha, head).split('\n');
    const current = { ...obs, headSha: head, changedFiles: changed_paths, facts };
    const next = evaluatePreflight(contract, { ...current, issue: 42 }).policy;
    Object.assign(input, { root, checkout: detached('review', head), contract, policy: next, changed_paths, head_sha: head,
      diff: store('after.diff', diff(root, input.base_head_sha, head)), implementation: { mode: 'fix-back', previous_head_sha: previous,
        head_sha: head, contract_sha256: contract.sha256 }, fix_back_first_red: first, fix_back_red: [],
      required_checks: selections.map(s => s.command), evidence: [],
      observation: store('after.json', { issue: 42, decision: { action: 'review' }, obs: { ...current, preflightPolicy: next } }) });
    for (const [i, { command, argv, failure }] of request.selections.entries()) {
      const capture = { version: 1, root, contract, issue: 42, implementation: input.implementation,
        command, argv, failure, regression_patch };
      const red = cli(value, 'fix-back-red', { ...capture, stage: 'fix-back-red', checkout: detached(`red-${i}`),
        artifact_root: join(input.artifact_root, `red-${i}`) });
      if (scenario === 'replay-helper') return red;
      assert.equal(red.status, 0, red.stderr);
      input.fix_back_red.push({ ...JSON.parse(red.stdout).receipt, path: `red-${i}/receipt.json` });
      const green = cli(value, 'fix-back-green', { ...capture, stage: 'fix-back-green', checkout: detached(`green-${i}`, head),
        artifact_root: input.artifact_root });
      assert.equal(green.status, 0, green.stderr);
      input.evidence.push({ command, receipt: JSON.parse(green.stdout).receipt });
    }
  };
  return { request, input, worktree, previous, run, correct, store, detached };
}

test('first RED: missing build launcher on inherited PATH -> no observation consumed', t => {
  const { request, run, previous } = firstRedFixture(t, 'setup');
  const { root } = request.wrapper;
  const bin = join(root, '.omo/bin');
  mkdirSync(bin);
  for (const name of ['git', 'node', 'pnpm']) {
    symlinkSync(name === 'git' ? execFileSync('which', ['git'], { encoding: 'utf8' }).trim() : process.execPath, join(bin, name));
  }

  const result = run({ PATH: bin, npm_config_user_agent: '', npm_execpath: '' });

  assert.match(result.stderr, /missing npm/);
  assert.equal(existsSync(join(root, `.omo/fix-back-first-red-42-${previous}`)), false);
});

for (const scenario of ['setup', 'nested']) test(`first RED: completed global ${scenario} failure -> one bound reentry, replay and delivery`, t => {
  const { request, previous, run, correct, input, detached } = firstRedFixture(t, scenario);
  const { root } = request.wrapper;
  const original = join(root, `.omo/fix-back-first-red-42-${previous}`);
  const fingerprint = () => hash(JSON.stringify(['approved.json', ...readdirSync(join(original, '0')).sort().map(p => `0/${p}`)]
    .map(path => [path, hash(readFileSync(join(original, path)))])));
  const failed = run();
  assert.match(failed.stderr, /Vitest proof/);
  assert.throws(() => preparation.prepareImplementDispatch(request.wrapper), /first RED/);
  const sha256 = fingerprint();
  assert.equal(preparation.readFailedSetup(original).sha256, sha256);
  const stderr = join(original, '0/stderr');
  const observation = join(original, '0/observation.json');
  const raw = readFileSync(stderr, 'utf8');
  const stored = readFileSync(observation);
  const colored = raw.replaceAll('❯', '\x1b[2m❯\x1b[22m');
  writeFileSync(stderr, colored);
  assert.throws(() => preparation.readFailedSetup(original), /before collection/);
  writeFileSync(observation, JSON.stringify({ ...JSON.parse(stored),
    stderr: { path: 'stderr', bytes: Buffer.byteLength(colored), sha256: hash(colored) } }));
  assert.notEqual(fingerprint(), sha256);
  assert.equal(preparation.readFailedSetup(original).sha256, fingerprint());
  writeFileSync(stderr, raw);
  writeFileSync(observation, stored);
  request.setup_reentry = { approved_by: 'lead', sha256 };
  assert.notEqual(run().status, 0);
  request.selections = request.selections.map((selection, i) => ({ ...selection, checkout: detached(`fresh-${i}`) }));
  const fd = join(original, '0/vitest.fd3');
  const bytes = readFileSync(fd);
  for (const field of ['modules', 'suites', 'tests', 'unhandled']) {
    const collected = JSON.stringify({ ...JSON.parse(bytes), [field]: [{}] });
    writeFileSync(fd, collected);
    writeFileSync(join(original, '0/vitest.json'), collected);
    assert.throws(() => preparation.readFailedSetup(original), /before collection/);
  }
  writeFileSync(join(original, '0/vitest.json'), bytes);
  writeFileSync(fd, '{}');
  request.setup_reentry.sha256 = fingerprint();
  assert.notEqual(run().status, 0);
  writeFileSync(fd, bytes);
  assert.notEqual(run().status, 0);
  request.setup_reentry.sha256 = sha256;
  request.setup_reentry.approved_by = 'worker';
  assert.notEqual(run().status, 0);
  request.setup_reentry.approved_by = 'lead';
  request.selections[0].failure.line++;
  assert.notEqual(run().status, 0);
  request.selections[0].failure.line--;
  if (scenario === 'nested') {
    const names = request.selections.map(({ signature, failure }) => {
      failure.test = `range (v1.0) > check ${signature}`;
      return { signature, full_name: failure.test };
    });
    assert.notEqual(run().status, 0);
    for (const invalid of [names.slice(1), [names[0], names[0]], [...names].reverse()]) {
      request.setup_reentry.reporter_names = invalid;
      assert.notEqual(run().status, 0);
    }
    request.setup_reentry.reporter_names = names;
    const first = request.selections[0].failure;
    const approved = first.test;
    for (const altered of ['range (v1x0) > check lower', 'range (v1.0) >  check lower', 'range (v1.0) check lower']) {
      first.test = names[0].full_name = altered;
      assert.notEqual(run().status, 0);
    }
    first.test = names[0].full_name = approved;
    assert.equal(existsSync(join(original, 'setup-reentry')), false);
  }

  const captured = run();

  assert.equal(captured.status, 0, captured.stderr);
  assert.equal(fingerprint(), sha256);
  assert.deepEqual(readdirSync(original).sort(), ['0', 'approved.json', 'receipt.json', 'setup-reentry']);
  assert.equal(join(root, JSON.parse(captured.stdout).receipt.path), join(original, 'receipt.json'));
  assert.notEqual(run().status, 0);
  preparation.prepareImplementDispatch(request.wrapper);
  correct(JSON.parse(captured.stdout).receipt);
  const delivery = prepareReviewTransfer(input);
  const prepared = delivery.kind === 'review-transfer' ? readReviewTransfer(input.artifact_root, delivery.transfer) : delivery;
  assert.deepEqual(prepared.common.fix_back_first_red.setup_reentry, request.setup_reentry);
  for (const [i, selection] of request.selections.entries()) {
    assert.deepEqual(prepared.common.fix_back_first_red.findings[i].receipt.failure, selection.failure);
    assert.deepEqual(prepared.common.fix_back_red[i].receipt.failure, selection.failure);
    const green = JSON.parse(readFileSync(join(input.artifact_root, input.evidence[i].receipt.path)));
    const report = JSON.parse(readFileSync(join(input.artifact_root, green.test_results.path)));
    assert.deepEqual(report.tests.filter(row => row.state === 'passed').map(row => row.test), [selection.failure.test]);
  }
  const { obs } = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  const verify = () => preparation.verifyReviewerDelivery(root, 42, obs, {}, null);
  if (delivery.kind === 'review-transfer') {
    const grant = readFileSync(join(root, '.omo/review-delivery/42', `${input.head_sha}-${input.policy.sha256}.json`));
    mkdirSync(join(root, '.omo/review-read-grants'), { recursive: true });
    writeFileSync(join(root, '.omo/review-read-grants', hash(grant)), grant);
    assert.throws(verify, /lead authority unavailable/);
    const { parent, native_root, sessions } = nativeReviewFixture(input, delivery, hash(grant));
    const reviews = obs.facts.review.value.reviews.map(row => ({ ...row, reviewed_head_sha: input.head_sha,
      preflight_sha256: input.policy.sha256, verdict_signal: 'PASS', blockers: [] }));
    const authority = join(root, '.omo/delivery.json');
    writeFileSync(authority, JSON.stringify({ grant: hash(grant), parent_session_id: parent, native_root,
      reviewers: sessions(reviews).map((record, i) => ({ reviewer: reviews[i].reviewer, ...record })) }), { mode: 0o600 });
    preparation.verifyReviewerDelivery(root, 42, obs, { reviews }, authority);
    const last = JSON.parse(readFileSync(join(input.artifact_root, input.evidence.at(-1).receipt.path)));
    writeFileSync(join(input.artifact_root, last.completion.path), '{}');
    assert.throws(() => preparation.verifyReviewerDelivery(root, 42, obs, { reviews }, authority),
      /GREEN Vitest private completion/);
  } else verify();
  writeFileSync(join(original, '0/stderr'), '');
  assert.throws(verify, /first RED: expected authenticated global setup failure/);
});

test('first RED: current BLOCK cannot be hidden by changing mode and previous head', t => {
  const { input, run, correct } = firstRedFixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  correct(JSON.parse(result.stdout).receipt);
  const { fix_back_first_red, fix_back_red, ...omitted } = input;

  for (const mode of ['implement', 'resolve-conflict', 'fix-back']) {
    const review = cli({ input }, 'review', { ...omitted, implementation: {
      ...input.implementation, mode, previous_head_sha: input.contract.base_sha,
    } });

    assert.equal(review.status, 1);
    assert.match(review.stderr, /first RED.*BLOCK/);
  }
});

test('first RED: current BLOCK invalidates previously prepared proof-free delivery', t => {
  const { input, run, correct, store } = firstRedFixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  correct(JSON.parse(result.stdout).receipt);
  const { fix_back_first_red, fix_back_red, ...omitted } = input;
  const plan = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  const { facts, ...prior } = plan.obs;
  prepareReviewTransfer({ ...omitted, observation: store('prior.json', { ...plan, obs: prior }),
    implementation: { ...input.implementation, mode: 'implement', previous_head_sha: input.contract.base_sha } });

  assert.throws(() => preparation.verifyReviewerDelivery(input.root, 42, plan.obs, {}, null), /first RED.*BLOCK/);
});

for (const scenario of ['delivery', 'integration']) test(`first RED: ${scenario} rechecks references and pair contents against the current BLOCK`, t => {
  const { input, run, correct, store, request, worktree } = firstRedFixture(t, scenario);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  correct(JSON.parse(result.stdout).receipt);
  const prepared = prepareReviewInput(input);
  const { obs } = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  const directory = join(input.root, '.omo/review-delivery/42');
  mkdirSync(directory, { recursive: true });
  const verify = common => {
    const envelope = { ...prepared, common, reviewers: prepared.reviewers.map(row => ({ ...row, input: common })) };
    writeFileSync(join(directory, `${input.head_sha}-${input.policy.sha256}.json`), JSON.stringify(envelope));
    preparation.verifyReviewerDelivery(input.root, 42, obs, {}, null);
  };

  verify(prepared.common);
  if (scenario === 'integration') {
    git(input.root, 'update-ref', 'refs/remotes/origin/main', input.contract.base_sha);
    assert.throws(() => verify(prepared.common), /first RED/);
    git(input.root, 'update-ref', 'refs/remotes/origin/main', input.base_head_sha);
    writeFileSync(join(worktree, 'sibling.test.mjs'), 'export const changed = true;\n');
    git(worktree, 'commit', '--amend', '-qam', 'extra change during integration');
    const head_sha = git(worktree, 'rev-parse', 'HEAD');
    const observation = store('altered.json', { issue: 42, decision: { action: 'review' }, obs: { ...obs, headSha: head_sha } });
    assert.throws(() => prepareReviewInput({ ...input, checkout: worktree, observation, head_sha,
      implementation: { ...input.implementation, head_sha } }), /first RED: .*integration/);
  }
  assert.throws(() => verify({ ...prepared.common, evidence: [], required_checks: [] }), /GREEN/);
  const [green] = prepared.common.evidence;
  const changed = JSON.parse(readFileSync(join(input.artifact_root, green.receipt.path)));
  changed.argv = ['node', '--version'];
  assert.throws(() => verify({ ...prepared.common, evidence: [{
    command: green.command, receipt: store('wrong-green.json', changed),
  }] }), /argv differs/);
  const pair = prepared.common.fix_back_red[0];
  const wrong = { ...pair, receipt: { ...pair.receipt, command: 'substitute' } };
  assert.throws(() => verify({ ...prepared.common, fix_back_red: [wrong] }), /first RED/);
  assert.throws(() => verify({ ...prepared.common, fix_back_red: [{ ...pair, reference: {} }] }), /first RED/);
  assert.throws(() => verify({ ...prepared.common, fix_back_first_red: {}, fix_back_red: [] }), /first RED/);

  const first = prepared.common.fix_back_first_red.findings[0].receipt;
  const initialLog = readFileSync(join(input.root, dirname(input.fix_back_first_red.path), '0', first.stdout.path), 'utf8');
  const stdout = { ...store('red-0/copied.stdout', `${initialLog}\n`), path: 'copied.stdout' };
  assert.notEqual(stdout.sha256, first.stdout.sha256);
  const receipt = { ...pair.receipt, capture_checkout: request.selections[0].checkout, stdout };
  const reference = store('red-0/copied.json', receipt);
  assert.throws(() => prepareReviewInput({ ...input, fix_back_red: [reference] }), /independent checkout/);
  assert.throws(() => verify({ ...prepared.common, fix_back_red: [{ reference, receipt }] }), /independent checkout/);
});

for (const scenario of ['helper', 'replay-helper']) test(`first RED: ${scenario} with same file suffix and line -> rejects first frame`, t => {
  const { run, correct } = firstRedFixture(t, scenario);
  const initial = run();
  if (scenario === 'replay-helper') assert.equal(initial.status, 0, initial.stderr);

  const result = scenario === 'helper' ? initial : correct(JSON.parse(initial.stdout).receipt);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /first source frame/);
});

test('first RED: replay log from another checkout -> review rejects rebound frame', t => {
  const { input, run, correct, store } = firstRedFixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  correct(JSON.parse(result.stdout).receipt);
  const receipt = JSON.parse(readFileSync(join(input.artifact_root, input.fix_back_red[0].path)));
  const stdout = readFileSync(join(input.artifact_root, 'red-0', receipt.stdout.path), 'utf8');
  const altered = stdout.replaceAll('/red-0/', '/red-1/');
  assert.notEqual(stdout, altered);
  receipt.stdout = { ...store('red-0/rebound.stdout', altered), path: 'rebound.stdout' };
  input.fix_back_red[0] = store('red-0/rebound.json', receipt);

  assert.throws(() => prepareReviewInput(input), /first source frame/);
});

for (const runner of ['tap', 'vitest']) test(`first RED: two review findings -> independent ${runner} pairs required`, t => {
  const { run, worktree, previous, correct, input, store, request } = firstRedFixture(t, runner);

  const result = run();

  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(worktree, 'rev-parse', 'HEAD'), previous);
  assert.equal(git(worktree, 'status', '--porcelain'), '');
  assert.equal(preparation.prepareImplementDispatch(request.wrapper).dispatch.subagent_type, 'fluo-issue-implementer');
  correct(JSON.parse(result.stdout).receipt);
  assert.notEqual(run().status, 0);
  const prepared = prepareReviewInput(input);
  assert.equal(prepared.common.fix_back_first_red.findings.length, 2);
  for (const reviewer of prepared.reviewers) {
    assert.deepEqual(reviewer.input.fix_back_first_red, prepared.common.fix_back_first_red);
    assert.deepEqual(reviewer.input.fix_back_red, prepared.common.fix_back_red);
  }
  assert.throws(() => prepareReviewInput({ ...input, fix_back_red: [...input.fix_back_red].reverse() }), /selection/);
  assert.throws(() => prepareReviewInput({ ...input, fix_back_red: input.fix_back_red.slice(1) }));
  const { fix_back_first_red, ...omitted } = input;
  assert.throws(() => prepareReviewInput({ ...omitted, fix_back_red: input.fix_back_red[0] }), /first RED/);
  const receipts = [...input.evidence];
  const second = JSON.parse(readFileSync(join(input.artifact_root, receipts[1].receipt.path)));
  receipts[1] = { command: second.command, receipt: store('wrong.json', { ...second, argv: ['node'] }) };
  assert.throws(() => prepareReviewInput({ ...input, evidence: receipts }), /argv/);
  writeFileSync(join(worktree, 'additional.test.mjs'), 'export {};\n');
  git(worktree, 'add', 'additional.test.mjs');
  git(worktree, 'commit', '-qm', 'unapproved test');
  const changed = git(worktree, 'rev-parse', 'HEAD');
  const plan = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  plan.obs.headSha = changed;
  const checkout = join(input.root, '.worktrees/changed-review');
  git(input.root, 'worktree', 'add', '-q', '--detach', checkout, changed);
  assert.throws(() => prepareReviewInput({ ...input, checkout, head_sha: changed,
    implementation: { ...input.implementation, head_sha: changed }, observation: store('changed-plan.json', plan) }),
  /committed test\/fixture delta/);
  writeFileSync(join(input.root, dirname(fix_back_first_red.path), '1/stdout'), 'truncated');
  assert.throws(() => prepareReviewInput(input), /truncated|digest mismatch/);
});

test('first RED: PASS -> retains observation but does not admit dispatch', t => {
  const { request, run } = firstRedFixture(t, 'pass');

  const result = run();

  assert.equal(result.status, 1);
  assert.match(result.stderr, /assertion/);
  assert.throws(() => preparation.prepareImplementDispatch(request.wrapper), /first RED/);
});

test('first RED: contract defect retains its reviewer through replay; verification-only remains separate', t => {
  const { input, run, correct } = firstRedFixture(t, 'delivery', 'contract');
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  correct(JSON.parse(first.stdout).receipt);
  const prepared = prepareReviewInput(input);
  assert.equal(prepared.common.fix_back_red.length, 1);
  const { obs } = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  assert.equal(obs.facts.review.value.blockers[0].reviewer, 'contract');
  const coverage = firstRedFixture(t, 'delivery', 'verification');
  assert.match(coverage.run().stderr, /original unresolved review BLOCK/);
  assert.equal(git(coverage.request.selections[0].checkout, 'status', '--porcelain'), '');
});

test('first RED: dirty assignment, product projection or rebound BLOCK -> no execution', t => {
  const { request, run, worktree, store } = firstRedFixture(t);
  const original = readFileSync(join(worktree, 'source.mjs'));
  writeFileSync(join(worktree, 'source.mjs'), 'export const value = 3;\n');
  const product = execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames'], { cwd: worktree });

  assert.match(run().stderr, /dirty checkout/);
  writeFileSync(join(worktree, 'source.mjs'), original);
  const approved = request.regression_patch;
  const mixed = store('mixed.patch', readFileSync(join(request.wrapper.root, approved.path), 'utf8') + product);
  request.regression_patch = { ...mixed, path: `.omo/evidence/${mixed.path}` };
  assert.match(run().stderr, /only regression tests/);
  request.regression_patch = approved;
  request.wrapper.input.blockers[0].evidence = 'replacement';
  assert.match(run().stderr, /original unresolved/);
  for (const selection of request.selections) assert.equal(git(selection.checkout, 'status', '--porcelain'), '');
});

function redFixture(t, scenario = 'assertion', comparison = null, contractOverrides = {}) {
  const value = fixture(t);
  const { input } = value;
  if (comparison) {
    writeFileSync(join(value.root, 'source.mjs'), `export const value = ${JSON.stringify(comparison.before)};\n`);
    git(value.root, 'add', 'source.mjs');
    git(value.root, 'commit', '-qm', 'assertion data baseline');
  }
  const previous = git(value.root, 'rev-parse', 'HEAD');
  const testFile = 'regression.test.mjs';
  const expected = comparison ? JSON.stringify(comparison.after) : scenario === 'green' ? '2' : '3';
  const source = scenario === 'setup'
    ? "import './missing.mjs';\n"
    : scenario === 'module'
      ? `console.log("code: 'ERR_ASSERTION'");\nawait import('./missing.mjs');\n`
      : scenario === 'syntax'
        ? `import test from 'node:test';\nconst = "code: 'ERR_ASSERTION'";\n`
        : `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from './source.mjs';\ntest('value regression', () => {\n  ${scenario === 'reference' ? `console.log("code: 'ERR_ASSERTION'"); unknownValue;` : `assert.equal(value, ${expected});`}\n});\n`;
  writeFileSync(join(value.root, testFile), source);
  writeFileSync(join(value.root, 'source.mjs'), `export const value = ${comparison ? JSON.stringify(comparison.after) : '3'};\n`);
  git(value.root, 'add', testFile, 'source.mjs');
  git(value.root, 'commit', '-qm', 'fix-back');
  const head = git(value.root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '--detach', '-q', head);
  input.head_sha = head;
  input.implementation = { mode: 'fix-back', previous_head_sha: previous, head_sha: head,
    contract_sha256: '' };
  const argv = [process.execPath, '--test', '--test-reporter=tap', testFile];
  const command = `node --test --test-reporter=tap ${testFile}`;
  input.contract = createPreflight({ ...input.contract, scope: ['source.mjs', testFile], validation: [command],
    ...contractOverrides });
  input.implementation.contract_sha256 = input.contract.sha256;
  input.policy = evaluatePreflight(input.contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: [testFile, 'source.mjs'] }).policy;
  input.changed_paths = [testFile, 'source.mjs'];
  input.diff = value.store('fix.diff', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', value.baseHead, head], { cwd: value.root, encoding: 'utf8' }));
  input.required_checks = [command];
  const { NODE_TEST_CONTEXT: _context, ...environment } = process.env;
  const passing = scenario === 'assertion'
    ? spawnSync(argv[0], argv.slice(1), { cwd: input.checkout, env: environment, encoding: 'utf8' }) : null;
  if (passing) assert.equal(passing.status, 0, passing.stderr);
  input.evidence = [{ command, receipt: value.store('fix-focused.json', { ...value.receipt,
    command, argv, head_sha: head, tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'),
    ...(passing ? { stdout: value.store('fix-green.stdout', passing.stdout),
      stderr: value.store('fix-green.stderr', passing.stderr) } : {}),
    contract_sha256: input.contract.sha256 }) }];
  writeFileSync(input.accepted_contract_path, JSON.stringify(input.contract));
  input.observation = value.store('fix-plan.json', { issue: 42, decision: { action: 'review' }, obs: {
    preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: head, changedFiles: input.changed_paths,
  } });
  const patch = value.store('regression.patch', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', previous, head, '--', testFile], { cwd: value.root, encoding: 'utf8' }));
  const checkout = join(value.root, 'reproduction');
  git(value.root, 'worktree', 'add', '--quiet', '--detach', checkout, previous);
  const capture = { version: 1, stage: 'fix-back-red', root: value.root, checkout,
    artifact_root: join(input.artifact_root, 'red'), issue: 42, contract: input.contract,
    implementation: input.implementation, command, argv,
    regression_patch: { ...patch, path: `evidence/${patch.path}` },
    failure: { file: testFile, line: ['module', 'syntax'].includes(scenario) ? 1 : 5,
      test: ['module', 'syntax'].includes(scenario) ? testFile : 'value regression' } };
  const capturePath = join(input.artifact_root, 'capture.json');
  const run = () => {
    writeFileSync(capturePath, JSON.stringify(capture));
    return spawnSync(process.execPath, [modulePath, 'fix-back-red', capturePath], { encoding: 'utf8' });
  };
  const attach = () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const receipt = readFileSync(join(capture.artifact_root, 'receipt.json'));
    input.fix_back_red = { path: 'red/receipt.json', sha256: hash(receipt), bytes: receipt.length };
    return JSON.parse(receipt);
  };
  return { ...value, head: previous, capture, run, attach };
}

for (const marker of ['ERR_MODULE_NOT_FOUND', 'ERR_TEST_FAILURE', 'SyntaxError:', 'ReferenceError:']) {
  test(`#4128 fix-back diagnostic data: ${marker} in assertion values -> capture and preparation accept RED`, (t) => {
    const value = redFixture(t, 'assertion', { before: marker, after: `normalized ${marker}` });
    const receipt = value.attach();

    const prepared = prepareReviewInput(value.input);

    assert.equal(receipt.exit_code, 1);
    const stdout = readFileSync(join(value.capture.artifact_root, receipt.stdout.path), 'utf8');
    assert.ok(stdout.includes(`actual: '${marker}'`));
    assert.ok(stdout.includes(`expected: 'normalized ${marker}'`));
    assert.deepEqual(prepared.common.fix_back_red.receipt, receipt);
  });
}

for (const [scenario, diagnostic] of [
  ['module', /code: 'ERR_TEST_FAILURE'/u],
  ['syntax', /code: 'ERR_TEST_FAILURE'/u],
  ['reference', /name: 'ReferenceError'/u],
]) {
  test(`#4128 fix-back diagnostic kind: genuine ${scenario} failure -> capture rejects non-assertion RED`, (t) => {
    const value = redFixture(t, scenario);

    const result = value.run();

    assert.equal(result.status, 1);
    const block = JSON.parse(result.stderr);
    assert.equal(block.kind, 'input-preparation');
    assert.match(block.error, /expected one named runner assertion failure/u);
    const stdout = readFileSync(join(value.capture.artifact_root, 'stdout'), 'utf8');
    assert.match(stdout, diagnostic);
    const artifact = path => readFileSync(join(value.capture.artifact_root, path));
    const observation = JSON.parse(artifact('observation.json'));
    const projection = JSON.parse(artifact(observation.projection.path));
    assert.equal(projection.previous_head_sha, value.head);
    assert.deepEqual(projection.argv, value.capture.argv);
    assert.equal(hash(artifact(projection.regression_patch.path)), value.capture.regression_patch.sha256);
    assert.equal(hash(Buffer.from(stdout)), observation.stdout.sha256);
    assert.equal(observation.exit_code, 1);
    assert.throws(() => artifact('receipt.json'), { code: 'ENOENT' });
    assertPreparationBlock(() => prepareReviewInput({ ...value.input, fix_back_red: observation.projection }), /RED/u);
    if (scenario === 'reference') assert.match(stdout, /^# code: 'ERR_ASSERTION'$/mu);
  });
}

test('#4128 fix-back RED: actual previous-head assertion -> authenticated common evidence', (t) => {
  const value = redFixture(t);
  const receipt = value.attach();

  const prepared = prepareReviewInput(value.input);

  assert.equal(receipt.previous_head_sha, value.head);
  assert.notEqual(receipt.previous_head_sha, value.base);
  assert.equal(receipt.exit_code, 1);
  assert.equal(receipt.producer, 'lead');
  assert.equal(prepared.common.fix_back_red.receipt.head_sha, value.input.head_sha);
  for (const reviewer of prepared.reviewers) assert.equal(reviewer.input.fix_back_red, prepared.common.fix_back_red);
});

test('review preparation: approved coverage-only proof is required and authenticated', (t) => {
  const value = redFixture(t, 'assertion', null, {
    acceptance: ['사용자가 명시적으로 승인한 coverage-only guard 증명 경로는 원본 canonical blocker가 이미 정상 동작하는 필수 guard를 보호할 regression의 누락만 지적한 경우로 제한한다. 현재 accepted preflight가 지정한 source/test/선택 및 required guard와 lead 소유의 명시적 결정, 원본 review/blocker provenance를 인증한다. Implementer의 coverage-only 주장, 임의 issue 번호, producer 문자열, 선택적 플래그 또는 proof 미제출만으로 적용되지 않는다.'],
  });
  value.attach();
  assert.throws(() => prepareReviewInput(value.input), (error) =>
    error.kind === 'input-preparation' && error.fix_back_eligible === false
      && /coverage-only proof/u.test(error.message));
});

test('review preparation: persisted identity coverage completes before ordinary later reviews', (t) => {
  const value = fixture(t);
  const { root, input, store } = value;
  const source = '.agents/skills/execute-lane/scripts/workflow-preparation.mjs';
  const file = '.agents/skills/execute-lane/scripts/workflow-preparation.test.mjs';
  const coverage = 'implementation recovery: clean unchanged no-Result assignment can resume';
  const admission = 'review preparation: approved coverage-only proof is required and authenticated';
  const criterion = '사용자가 명시적으로 승인한 coverage-only guard 증명 경로는 원본 canonical blocker가 이미 정상 동작하는 필수 guard를 보호할 regression의 누락만 지적한 경우로 제한한다. 현재 accepted preflight가 지정한 source/test/선택 및 required guard와 lead 소유의 명시적 결정, 원본 review/blocker provenance를 인증한다. Implementer의 coverage-only 주장, 임의 issue 번호, producer 문자열, 선택적 플래그 또는 proof 미제출만으로 적용되지 않는다.';
  const sourceBody = `import { isDeepStrictEqual } from 'node:util';
function requireInput(ok, message) { if (!ok) throw new Error(message); }
function observeRecoveryTask() {}
export function observeResumeRelease(state, identity) {
    const store = { json: x => x };
    requireInput(isDeepStrictEqual(store.json(state.followupDispatch).identity, identity),
      'recovery: persisted binding does not release this worker');
    return true;
}
function recoveryResult() {}
const implementationBinding = null;
export const admission = false;
`;
  const oldTest = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { observeResumeRelease, admission } from './workflow-preparation.mjs';\n`;
  const newTest = oldTest + `test('${coverage}', () => {\n  assert.equal(observeResumeRelease({followupDispatch:{identity:1}}, 1), true);\n  assert.throws(() => observeResumeRelease({followupDispatch:{identity:1}}, 2), /persisted binding/);\n});\ntest('${admission}', () => { assert.equal(admission, true); });\n`;
  mkdirSync(join(root, dirname(source)), { recursive: true });
  writeFileSync(join(root, source), sourceBody);
  writeFileSync(join(root, file), oldTest);
  git(root, 'add', source, file);
  git(root, 'commit', '-qm', 'prior guard');
  const previous = git(root, 'rev-parse', 'HEAD');
  const paths = [source, file, 'source.mjs'].sort();
  const original = createPreflight({ ...input.contract, scope: paths, predicted_files: paths });
  const originalPolicy = evaluatePreflight(original, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: paths }).policy;
  writeFileSync(join(root, source), sourceBody.replace('admission = false', 'admission = true'));
  writeFileSync(join(root, file), newTest);
  git(root, 'add', source, file);
  git(root, 'commit', '-qm', 'coverage and admission');
  const head = git(root, 'rev-parse', 'HEAD');
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  git(input.checkout, 'checkout', '--detach', '-q', head);
  const node = execFileSync('which', ['node'], { encoding: 'utf8' }).trim();
  const argv = (name) => [node, '--test', '--test-reporter=tap', `--test-name-pattern=^${name}$`, file];
  const command = (name) => `node --test --test-reporter=tap '--test-name-pattern=^${name}$' ${file}`;
  const validation = [coverage, admission];
  input.contract = createPreflight({ ...original, acceptance: [criterion], validation,
    validation_requirements: validation.map(name => ({ validation: name, kind: 'local',
      command: command(name), prerequisites: { tools: [], artifacts: [] } })) });
  input.head_sha = head;
  input.implementation = { mode: 'fix-back', previous_head_sha: previous, head_sha: head,
    contract_sha256: input.contract.sha256 };
  input.changed_paths = paths;
  input.policy = evaluatePreflight(input.contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: paths }).policy;
  input.diff = store('coverage-authored.diff', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', value.baseHead, head], { cwd: root, encoding: 'utf8' }));
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  input.required_checks = validation.map(command);
  input.evidence = validation.map((name, index) => {
    const run = spawnSync(argv(name)[0], argv(name).slice(1), { cwd: input.checkout, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return { command: command(name), receipt: store(`coverage-focused-${index}.json`, {
      ...value.receipt, command: command(name), argv: argv(name), head_sha: head, tree_sha: tree,
      contract_sha256: input.contract.sha256, stdout: store(`coverage-green-${index}.stdout`, run.stdout),
      stderr: store(`coverage-green-${index}.stderr`, run.stderr),
    }) };
  });
  writeFileSync(input.accepted_contract_path, JSON.stringify(input.contract));
  input.observation = store('coverage-plan.json', { issue: 42, decision: { action: 'review' }, obs: {
    preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: head, changedFiles: paths,
  } });
  const authorityStore = (name, object) => {
    const path = `.omo/${name}.json`;
    const bytes = Buffer.from(JSON.stringify(object));
    writeFileSync(join(root, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const blocker = { reviewer: 'code',
    signature: `${file}:unprotected-persisted-release-identity-guard:pin-first-observation-stale-release-regression`,
    evidence: 'first observation lacks independent persisted identity coverage', fix_back_eligible: true, status: 'unresolved' };
  const assignment = authorityStore('assignment', { status: 'prepared', kind: 'implement-input',
    dispatch: { subagent_type: 'fluo-issue-implementer' }, contract: input.contract,
    input: { version: 1, lane_id: 'fixture', issue_number: 42, issue_url: 'https://github.com/fluojs/fluo/issues/42',
      issue_title: 'Fixture coverage', base_branch: 'main', branch: 'issue-42', worktree: '.worktrees/issue-42',
      starting_head_sha: previous, preflight_sha256: input.contract.sha256, mode: 'fix-back',
      existing_pr: null, blockers: [blocker], fix_back_attempt: 2 } });
  const original_contract = authorityStore('original-contract', original);
  const review = authorityStore('review', { taskId: 'st_a', raw: `st_a [completed]\n${JSON.stringify({
    reviewer: 'code', agent: 'fluo-code-reviewer', reviewed_head_sha: previous,
    preflight_sha256: originalPolicy.sha256, verdict_signal: 'BLOCK', blockers: [blocker],
  })}` });
  const decision = authorityStore('decision', { source: 'user', selected: '보강용 기준 적용 (Recommended)',
    user_reply: '보강용 기준 적용 (Recommended)',
    scope: 'Only coverage-only #42 blocker; baseline PASS + guard-removal FAIL; original blocker stays unresolved until tests and independent review. No general RED waiver or OMO change.' });
  const lineage = authorityStore('lineage', { original_contract_path: realpathSync(join(root, original_contract.path)),
    original_review_path: realpathSync(join(root, review.path)), user_decision: realpathSync(join(root, decision.path)),
    original_head: previous, original_blocker: blocker, status: 'unresolved', new_contract_sha256: input.contract.sha256 });
  const capture = (stage, request) => {
    const path = join(root, '.omo', `${stage}.json`);
    writeFileSync(path, JSON.stringify({ version: 1, stage, root, issue: 42, contract: input.contract,
      implementation: input.implementation, ...request }));
    return spawnSync(process.execPath, [modulePath, stage, path], { env, encoding: 'utf8' });
  };
  const oldCheckout = join(root, 'old');
  git(root, 'worktree', 'add', '--detach', '-q', oldCheckout, previous);
  const patch = store('coverage-projection.patch', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', previous, head, '--', file], { cwd: root, encoding: 'utf8' }));
  const red = capture('fix-back-red', { checkout: oldCheckout, artifact_root: join(input.artifact_root, 'red'),
    command: command(admission), argv: argv(admission), regression_patch: { ...patch, path: `evidence/${patch.path}` },
    failure: { file, line: 8, test: admission } });
  assert.equal(red.status, 0, red.stderr);
  input.fix_back_red = { ...JSON.parse(red.stdout).receipt, path: 'red/receipt.json' };
  const isolated = join(root, 'mutation');
  git(root, 'worktree', 'add', '--detach', '-q', isolated, head);
  const stage = 'fix-back-persisted-identity-coverage';
  const request = { checkout: realpathSync(isolated), artifact_root: join(input.artifact_root, 'coverage'),
    accepted_contract_path: input.accepted_contract_path, authority: { assignment, lineage, review, decision, original_contract },
    failure: { file, line: 6, test: coverage } };
  const captured = capture(stage, request);
  assert.equal(captured.status, 0, captured.stderr);
  input.fix_back_coverage = { ...JSON.parse(captured.stdout).proof, path: 'coverage/receipt.json' };
  const prepared = prepareReviewInput(input);
  assert.equal(prepared.common.fix_back_coverage.receipt.baseline.exit_code, 0);
  assert.equal(prepared.common.fix_back_coverage.receipt.mutation.exit_code, 1);
  assert.deepEqual(prepared.common.readable_index.coverage_proof, input.fix_back_coverage);
  assert.ok(prepared.reviewers.every(({ input: common }) => common.fix_back_coverage === prepared.common.fix_back_coverage));
  assert.equal(git(isolated, 'status', '--porcelain'), '');
  assert.equal(capture(stage, request).status, 1, 'append-only capture');
  const wrongAssertion = capture(stage, { ...request, artifact_root: join(input.artifact_root, 'wrong-assertion'),
    failure: { ...request.failure, line: 5 } });
  assert.equal(wrongAssertion.status, 1, wrongAssertion.stdout);
  assert.equal(git(isolated, 'status', '--porcelain'), '', 'failed capture also restores source');
  const transferred = preparation.prepareReviewTransfer(input);
  assert.equal(transferred.status, 'prepared');
  if (transferred.kind === 'review-input') {
    assert.deepEqual(transferred.common.fix_back_coverage, prepared.common.fix_back_coverage);
  }
  const ref = input.fix_back_coverage;
  const receipt = prepared.common.fix_back_coverage.receipt;
  for (const [key, replacement] of [['issue', 43], ['contract_sha256', '0'.repeat(64)],
    ['head_sha', previous], ['tree_sha', '0'.repeat(40)], ['complete', false],
    ['baseline', { ...receipt.baseline, exit_code: 1 }], ['mutation', { ...receipt.mutation, exit_code: 0 }],
    ['failure', { ...receipt.failure, test: 'wrong test' }], ['execution', { ...receipt.execution, argv: [process.execPath] }],
    ['restored', null], ['mutation_patch', receipt.delta]]) {
    input.fix_back_coverage = store('coverage/receipt.json', { ...receipt, [key]: replacement });
    assert.throws(() => prepareReviewInput(input), { kind: 'input-preparation', fix_back_eligible: false });
  }
  input.fix_back_coverage = store('coverage/receipt.json', receipt);
  assert.deepEqual(input.fix_back_coverage, ref);
  for (const path of [source, file]) {
    const target = join(isolated, path);
    const originalBytes = readFileSync(target);
    writeFileSync(target, Buffer.concat([originalBytes, Buffer.from('\n// changed\n')]));
    assert.throws(() => prepareReviewInput(input), { kind: 'input-preparation', fix_back_eligible: false });
    writeFileSync(target, originalBytes);
  }
  const raw = join(input.artifact_root, 'coverage', receipt.mutation.stdout.path);
  const rawBytes = readFileSync(raw);
  writeFileSync(raw, 'altered mutation output');
  assert.throws(() => prepareReviewInput(input), { kind: 'input-preparation', fix_back_eligible: false });
  writeFileSync(raw, rawBytes);
  const redRef = input.fix_back_red;
  delete input.fix_back_coverage;
  assert.throws(() => prepareReviewInput(input), /coverage-only proof/u);
  input.fix_back_coverage = ref;
  delete input.fix_back_red;
  assert.throws(() => prepareReviewInput(input), /coverage-only proof/u);
  input.fix_back_red = redRef;
  const decisionBytes = readFileSync(join(root, decision.path));
  writeFileSync(join(root, decision.path), '{}');
  assert.throws(() => prepareReviewInput(input), { kind: 'input-preparation', fix_back_eligible: false });
  writeFileSync(join(root, decision.path), decisionBytes);

  const unresolved = { ...input, implementation: { ...input.implementation, mode: 'resolve-conflict' } };
  delete unresolved.fix_back_red;
  delete unresolved.fix_back_coverage;
  assert.throws(() => prepareReviewInput(unresolved), /coverage-only proof/u);

  const approved = buildReviewFact({
    head_sha: head,
    preflight_sha256: input.policy.sha256,
    active_axes: input.policy.active_axes,
    reviews: input.policy.active_axes.map(reviewer => ({
      reviewer,
      agent: `fluo-${reviewer}-reviewer`,
      reviewed_head_sha: head,
      preflight_sha256: input.policy.sha256,
      verdict_signal: 'PASS',
      blockers: [],
      evidence: [{ acceptance: 'Coverage lifecycle fixture', locations: [`${file}:6`] }],
      observations: [],
    })),
  }, head, input.policy);
  const completion = { head, value: approved, accepted_at: '2026-01-01T00:00:00.000Z' };
  const regression = 'later independent value';
  const laterTest = `${newTest}import { value } from '../../../../source.mjs';\ntest('${regression}', () => { assert.equal(value, 3); });\n`;

  for (const mode of ['resolve-conflict', 'fix-back']) {
    git(root, 'checkout', '--detach', '-q', head);
    writeFileSync(join(root, 'source.mjs'), 'export const value = 3;\n');
    if (mode === 'fix-back') writeFileSync(join(root, file), laterTest);
    git(root, 'add', 'source.mjs', file);
    git(root, 'commit', '-qm', `Later ${mode}`);
    const laterHead = git(root, 'rev-parse', 'HEAD');
    const laterTree = git(root, 'rev-parse', 'HEAD^{tree}');
    git(input.checkout, 'checkout', '--detach', '-q', laterHead);
    const later = {
      ...input,
      head_sha: laterHead,
      implementation: { ...input.implementation, mode, previous_head_sha: head, head_sha: laterHead },
      diff: store(`${mode}-authored.diff`, execFileSync('git',
        ['diff', '--binary', '--full-index', '--no-renames', value.baseHead, laterHead], { cwd: root, encoding: 'utf8' })),
      observation: store(`${mode}-plan.json`, { issue: 42, decision: { action: 'review' }, obs: {
        preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
        baseSha: value.base, headSha: laterHead, changedFiles: paths, facts: { review: completion },
      } }),
      required_checks: validation.map(command),
      evidence: [],
    };
    delete later.fix_back_red;
    delete later.fix_back_coverage;
    if (mode === 'fix-back') {
      const old = join(root, 'later-fix-back-old');
      git(root, 'worktree', 'add', '--detach', '-q', old, head);
      const projection = store('later-projection.patch', execFileSync('git',
        ['diff', '--binary', '--full-index', '--no-renames', head, laterHead, '--', file], { cwd: root, encoding: 'utf8' }));
      const historical = capture('fix-back-red', {
        implementation: later.implementation,
        checkout: old,
        artifact_root: join(input.artifact_root, 'later-red'),
        command: command(regression),
        argv: argv(regression),
        regression_patch: { ...projection, path: `evidence/${projection.path}` },
        failure: { file, line: laterTest.split('\n').findIndex(line => line.includes('assert.equal(value, 3)')) + 1, test: regression },
      });
      assert.equal(historical.status, 0, historical.stderr);
      later.fix_back_red = { ...JSON.parse(historical.stdout).receipt, path: 'later-red/receipt.json' };
      later.required_checks.push(command(regression));
    }
    later.evidence = later.required_checks.map((selected, index) => {
      const name = index < validation.length ? validation[index] : regression;
      const run = spawnSync(process.execPath, argv(name).slice(1), { cwd: input.checkout, env, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      return { command: selected, receipt: store(`${mode}-focused-${index}.json`, {
        ...value.receipt, command: selected, argv: argv(name), head_sha: laterHead, tree_sha: laterTree,
        contract_sha256: input.contract.sha256,
        stdout: store(`${mode}-green-${index}.stdout`, run.stdout),
        stderr: store(`${mode}-green-${index}.stderr`, run.stderr),
      }) };
    });

    assert.doesNotThrow(() => prepareReviewInput(later), `Completed coverage must preserve normal ${mode} review`);
    const observed = JSON.parse(readFileSync(join(input.artifact_root, later.observation.path)));
    for (const [label, invalid] of [
      ['missing', undefined],
      ['prepared-only', { ...completion, value: prepared }],
      ['policy', { ...completion, value: { ...approved, preflight_sha256: '0'.repeat(64) } }],
      ['axis', { ...completion, value: { ...approved, reviews: approved.reviews.slice(1) } }],
      ['verdict', { ...completion, value: { ...approved, verdict: 'block' } }],
      ['future-head', { ...completion, head: laterHead }],
    ]) {
      const rejected = { ...later, observation: store(`${mode}-${label}-plan.json`, {
        ...observed, obs: { ...observed.obs, facts: { review: invalid } },
      }) };
      assert.throws(() => prepareReviewInput(rejected), { kind: 'input-preparation', fix_back_eligible: false });
    }
  }

  const laterBlock = (at, accepted_at) => {
    const reviews = approved.reviews.map(envelope => ({
      ...envelope, reviewed_head_sha: at,
      ...(envelope.reviewer === 'code' ? { verdict_signal: 'BLOCK',
        blockers: [{ ...blocker, signature: 'later-independent-defect' }] } : {}),
    }));
    return { head: at, accepted_at, value: buildReviewFact({
      head_sha: at, preflight_sha256: input.policy.sha256, active_axes: input.policy.active_axes, reviews,
    }, at, input.policy) };
  };
  const plan = (name, at, fact, laneId = 'fixture') => store(`${name}-plan.json`, { issue: 42, decision: { action: 'review' }, obs: {
    laneId, branch: 'issue-42', worktree: root,
    preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: at, changedFiles: paths, facts: { review: fact },
    ...(fact.head === at ? { review: fact.value, reviewAcceptedAt: fact.accepted_at } : {}),
  } });
  git(root, 'checkout', '--detach', '-q', head);
  const extra = 'independent admission correction';
  const body = `${newTest}import * as api from './workflow-preparation.mjs';\ntest('${extra}', () => { assert.equal(api.extra, 3); });\n`;
  writeFileSync(join(root, file), body);
  writeFileSync(join(root, source), `${readFileSync(join(root, source), 'utf8')}export const extra = 3;\n`);
  git(root, 'add', source, file);
  git(root, 'commit', '-qm', 'Repair later executable defect while coverage remains unresolved');
  const corrected = git(root, 'rev-parse', 'HEAD');
  const candidate = (mode, previousHead, fact, names) => {
    const at = git(root, 'rev-parse', 'HEAD');
    const atTree = git(root, 'rev-parse', 'HEAD^{tree}');
    git(input.checkout, 'checkout', '--detach', '-q', at);
    return { ...input, head_sha: at,
      implementation: { ...input.implementation, mode, head_sha: at, previous_head_sha: previousHead },
      diff: store(`${at}.diff`, execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames',
        value.baseHead, at], { cwd: root, encoding: 'utf8' })), observation: plan(at, at, fact), required_checks: names.map(command),
      evidence: names.map((name, i) => {
        const run = spawnSync(process.execPath, argv(name).slice(1), { cwd: input.checkout, env, encoding: 'utf8' });
        assert.equal(run.status, 0, run.stdout + run.stderr);
        return { command: command(name), receipt: store(`${at}-${i}.json`, { ...value.receipt,
          command: command(name), argv: argv(name), head_sha: at, tree_sha: atTree, contract_sha256: input.contract.sha256,
          stdout: store(`${at}-${i}.stdout`, run.stdout), stderr: store(`${at}-${i}.stderr`, run.stderr),
        }) };
      }) };
  };
  const recapture = candidate('fix-back', head, laterBlock(head, completion.accepted_at), [...validation, extra]);
  const independentPatch = store('recapture.diff', execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames',
    head, corrected, '--', file], { cwd: root, encoding: 'utf8' }));
  const historicalCheckout = join(root, 'independent-old');
  git(root, 'worktree', 'add', '--detach', '-q', historicalCheckout, head);
  const independent = capture('fix-back-red', { implementation: recapture.implementation, checkout: historicalCheckout,
    artifact_root: join(input.artifact_root, 'independent'), command: command(extra), argv: argv(extra),
    regression_patch: { ...independentPatch, path: `evidence/${independentPatch.path}` },
    failure: { file, line: body.trimEnd().split('\n').length, test: extra } });
  assert.equal(independent.status, 0, independent.stderr);
  recapture.fix_back_red = { ...JSON.parse(independent.stdout).receipt, path: 'independent/receipt.json' };
  git(isolated, 'checkout', '--detach', '-q', corrected);
  const currentCapture = capture(stage, { ...request, implementation: recapture.implementation,
    artifact_root: join(input.artifact_root, 'recaptured') });
  assert.equal(currentCapture.status, 0, currentCapture.stderr);
  recapture.fix_back_coverage = { ...JSON.parse(currentCapture.stdout).proof, path: 'recaptured/receipt.json' };
  assert.doesNotThrow(() => prepareReviewInput(recapture));

  // A later BLOCK replaces facts.review; the old PASS can close only the
  // bounded obligation, not supply a verdict for this new conflict head.
  writeFileSync(join(root, source), `${readFileSync(join(root, source), 'utf8')}\n`);
  git(root, 'commit', '-qam', 'Resolve subsequent conflict');
  const conflict = candidate('resolve-conflict', corrected, laterBlock(corrected, '2026-01-02T00:00:00Z'), validation);
  delete conflict.fix_back_red;
  delete conflict.fix_back_coverage;
  assert.throws(() => prepareReviewInput(conflict), /coverage-only proof/u);
  conflict.coverage_completion = plan('completed', head, completion);
  assert.doesNotThrow(() => prepareReviewInput(conflict));
  conflict.coverage_completion = plan('mismatched', corrected, completion);
  assert.throws(() => prepareReviewInput(conflict), /coverage-only proof/u);
  conflict.coverage_completion = plan('other-lane', head, completion, 'unrelated');
  assert.throws(() => prepareReviewInput(conflict), /coverage-only proof/u);
});

for (const scenario of ['green', 'setup']) {
  test(`#4128 fix-back RED: ${scenario} subprocess -> no accepted receipt`, (t) => {
    const value = redFixture(t, scenario);

    const result = value.run();

    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
  });
}

for (const defect of ['missing', 'bytes', 'head', 'contract', 'previous', 'partial', 'stdout',
  'patch', 'failure', 'argv', 'producer', 'exit', 'signal', 'duration', 'extra']) {
  test(`#4128 fix-back preparation: ${defect} receipt -> non-fixable preparation block`, (t) => {
    const value = redFixture(t);
    const receipt = value.attach();
    if (defect === 'missing') delete value.input.fix_back_red;
    if (defect === 'bytes') value.input.fix_back_red.bytes += 1;
    if (defect === 'head') receipt.head_sha = value.head;
    if (defect === 'contract') receipt.contract_sha256 = '0'.repeat(64);
    if (defect === 'previous') receipt.previous_head_sha = value.base;
    if (defect === 'partial') receipt.complete = false;
    if (defect === 'stdout') writeFileSync(join(value.capture.artifact_root, receipt.stdout.path), 'tampered');
    if (defect === 'patch') receipt.regression_patch = receipt.stderr;
    if (defect === 'failure') receipt.failure.test = 'other test';
    if (defect === 'argv') receipt.argv = [process.execPath, '--version'];
    if (defect === 'producer') receipt.producer = 'child';
    if (defect === 'exit') receipt.exit_code = 0;
    if (defect === 'signal') receipt.signal = 'SIGTERM';
    if (defect === 'duration') receipt.duration_ms = -1;
    if (defect === 'extra') receipt.extra = true;
    if (!['missing', 'bytes', 'stdout'].includes(defect)) {
      value.input.fix_back_red = value.store('red/receipt.json', receipt);
    }

    assert.throws(() => prepareReviewInput(value.input),
      (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false);
  });
}

for (const defect of ['product-patch', 'wrong-test', 'wrong-head', 'spawn', 'ancestry']) {
  test(`#4128 RED capture: ${defect} -> rejected before reviewer dispatch`, (t) => {
    const value = redFixture(t);
    if (defect === 'product-patch') {
      const patch = value.store('product.patch', execFileSync('git', ['diff', '--binary', '--full-index',
        value.head, value.input.head_sha, '--', 'source.mjs'], { cwd: value.root, encoding: 'utf8' }));
      value.capture.regression_patch = { ...patch, path: `evidence/${patch.path}` };
    }
    if (defect === 'wrong-test') value.capture.failure.test = 'unrelated failure';
    if (defect === 'wrong-head') value.capture.implementation.head_sha = value.base;
    if (defect === 'spawn') value.capture.argv[0] = `/nonexistent/${process.execPath.split('/').at(-1)}`;
    if (defect === 'ancestry') value.capture.implementation.previous_head_sha = '0'.repeat(40);

    const result = value.run();

    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  });
}

test('#4128 review preparation: missing implementation -> rejected; ordinary and conflict modes need no RED', (t) => {
  const value = fixture(t);
  const { implementation, ...missing } = value.input;
  assert.throws(() => prepareReviewInput(missing), (error) => error.kind === 'input-preparation');
  for (const mode of ['implement', 'resolve-conflict']) {
    assert.equal(prepareReviewInput({ ...value.input, implementation: { ...implementation, mode } }).status, 'prepared');
  }
});

function fixture(t, privateArtifacts = false, pinnedRows) {
  const directory = process.env.FLUO_PRODUCT_TEST_EVIDENCE ?? tmpdir();
  mkdirSync(directory, { recursive: true });
  const root = mkdtempSync(join(directory, 'fluo-workflow-preparation-'));
  if (!process.env.FLUO_PRODUCT_TEST_EVIDENCE) t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  mkdirSync(join(root, '.omo'));
  writeFileSync(join(root, '.gitignore'), '.omo/\n');
  writeFileSync(join(root, '.omo/omo.jsonc'),
    readFileSync(new URL('../../../../.omo/omo.jsonc', import.meta.url)));
  git(root, 'config', 'user.name', 'Preparation Test');
  git(root, 'config', 'user.email', 'preparation@example.invalid');
  if (pinnedRows) {
    writeFileSync(join(root, 'profiles:sample.json'), pinnedRows);
    git(root, 'add', 'profiles:sample.json');
  }
  writeFileSync(join(root, 'source.mjs'), 'export const value = 1;\n');
  git(root, 'add', 'source.mjs');
  git(root, 'commit', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  const footprintInput = { version: 1, issue: 42, issue_sha256: 'c'.repeat(64), base_sha: base,
    categories: Object.fromEntries(sourceFootprintCategories.map((name) => [name, {
      affected: name === 'direct_callers', reason: `${name}: fixture source has no other integration`,
      sources: [{ path: 'source.mjs', sha256: hash(readFileSync(join(root, 'source.mjs'))) }],
      searches: [`Inspect source.mjs for ${name}`],
    }])) };
  const footprint = prepareSourceFootprint(root, footprintInput);
  const contract = createPreflight({ issue: 42, issue_sha256: 'c'.repeat(64), base_sha: base,
    scope: ['source.mjs'], non_scope: [], predicted_files: ['source.mjs'],
    acceptance: ['Keep executable value behavior'], validation: ['node focused check'] });
  git(root, 'checkout', '-qb', 'issue-42');
  // An upstream commit incorporated by merge must not enter the authored diff.
  git(root, 'checkout', '-q', 'main');
  writeFileSync(join(root, 'upstream.txt'), 'upstream\n');
  git(root, 'add', 'upstream.txt');
  git(root, 'commit', '-qm', 'upstream');
  const baseHead = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', baseHead);
  git(root, 'checkout', '-q', 'issue-42');
  writeFileSync(join(root, 'source.mjs'), 'export const value = 2;\n');
  git(root, 'add', 'source.mjs');
  git(root, 'commit', '-qm', 'implementation');
  git(root, 'merge', '--no-edit', '-q', 'main');
  const head = git(root, 'rev-parse', 'HEAD');
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  const checkout = join(root, 'review');
  git(root, 'worktree', 'add', '--quiet', '--detach', checkout, head);
  const artifactRoot = privateArtifacts ? join(realpathSync(root), '.omo/evidence') : join(root, 'evidence');
  mkdirSync(artifactRoot);
  const store = (path, value) => {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    writeFileSync(join(artifactRoot, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const diff = store('authored.diff', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', baseHead, head], { cwd: root, encoding: 'utf8' }));
  const stdout = store('focused.stdout', 'actual focused check passed\n');
  const stderr = store('focused.stderr', '');
  const receipt = { version: 1, complete: true, command: 'node focused check',
    head_sha: head, tree_sha: tree, contract_sha256: contract.sha256,
    status: 'passed', exit_code: 0, signal: null, duration_ms: 1, stdout, stderr };
  const policy = evaluatePreflight(contract, {
    issue: 42, issueSha256: contract.issue_sha256, baseSha: base, changedFiles: ['source.mjs'],
  }).policy;
  const acceptedPath = join(artifactRoot, 'accepted.json');
  writeFileSync(acceptedPath, JSON.stringify(contract));
  const observation = store('plan.json', { issue: 42, decision: { action: 'review' }, obs: {
    preflight: contract, preflightPolicy: policy, issueSha256: contract.issue_sha256,
    headSha: head, baseSha: base, changedFiles: ['source.mjs'],
  } });
  const input = { version: 1, stage: 'review', root, checkout, issue: 42,
    issue_sha256: contract.issue_sha256, contract, policy, base_ref: 'origin/main',
    accepted_contract_path: acceptedPath, observation,
    base_head_sha: baseHead, head_sha: head, artifact_root: artifactRoot,
    implementation: { mode: 'implement', previous_head_sha: base, head_sha: head, contract_sha256: contract.sha256 },
    diff, changed_paths: ['source.mjs'], required_checks: ['node focused check'],
    evidence: [{ command: 'node focused check', receipt: store('focused.json', receipt) }], footprint };
  return { root, input, store, receipt, footprintInput, base, baseHead, head, tree };
}

function callerFootprint(value) {
  const symbol = 'value';
  const command = `git grep -n -w -F -e ${symbol} ${value.base} --`;
  return { ...value.footprintInput, caller_searches: [{ symbol, command,
    matches: [{ path: 'source.mjs', line: 1, text: 'export const value = 1;' }] }] };
}

for (const mode of ['process', 'in-process']) test(`independent preflight: ${mode} parent binds the exact footprint and rejects a substituted contract`, t => {
  const value = implementation(t);
  const root = realpathSync(value.root);
  const agent = join(root, 'native');
  const id = 'st_a2';
  const store = join(agent, 'projects', `${root.split('/').at(-1)}-${hash(root).slice(0, 12)}`, 'senpi-task');
  const stamp = '2026-12-13T19:58:53.021Z';
  const session = join(store, 'children', id, 'sessions', id,
    mode === 'process' ? 'child.jsonl' : '2026-12-13T19-58-53-021Z_child.jsonl');
  const lead = join(agent, 'sessions', 'lead.jsonl');
  const file = join(store, 'tasks', `${id}.json`);
  for (const path of [session, lead, file]) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(lead, JSON.stringify({ type: 'session', id: 'lead', cwd: root }));
  for (const [key, data] of Object.entries({ OMO_CODING_AGENT_DIR: agent, PI_SESSION_FILE: lead, PI_SESSION_ID: 'lead' })) {
    const prior = process.env[key];
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
    process.env[key] = data;
  }
  const selected = { issue: 42, base: value.base, id: 'a'.repeat(32) };
  const footprint = prepareSourceFootprint(root, callerFootprint(value));
  const inspect = (...args) => preparation.attemptPreflight(root, selected, footprint, ...args);
  const { marker } = inspect();
  const task = { task_id: id, agent_type: 'fluo-issue-preflight', parent_session_id: 'lead', root_session_id: 'lead',
    child_session_id: 'child', background_mode: 'background', spawn_spec: { prompt: marker, cwd: root },
    execution_mode: mode, ...(mode === 'process' ? { host_session: { session_path: session } } : {}),
    run_start_epoch: 1, notification: { run_epoch: 1 }, status: 'running' };
  const header = { type: 'session', id: 'child', timestamp: stamp, cwd: root,
    spawnedBy: { taskId: id, parentSessionId: 'lead', rootSessionId: 'lead' } };
  writeFileSync(session, JSON.stringify(header));
  writeFileSync(file, JSON.stringify(task));
  const { identity } = inspect(id);
  assert.equal(identity.sessionPath, session);
  if (mode === 'in-process') {
    const other = join(dirname(session), 'other.jsonl');
    writeFileSync(other, JSON.stringify(header));
    assert.throws(() => inspect(id), /native child session unavailable/);
    rmSync(other);
    for (const mismatch of [{ execution_mode: 'process' }, { host_session: {} }]) {
      writeFileSync(file, JSON.stringify({ ...task, ...mismatch }));
      assert.throws(() => inspect(id), /native child session unavailable/);
    }
    writeFileSync(file, JSON.stringify(task));
    for (const mismatch of [{ cwd: agent }, { id: 'another' }, { spawnedBy: { ...header.spawnedBy, rootSessionId: 'other' } }]) {
      writeFileSync(session, JSON.stringify({ ...header, ...mismatch }));
      assert.throws(() => inspect(id), /native child/);
    }
  }
  const { sha256, ...contract_input } = value.wrapper.contract;
  const final_response = JSON.stringify({ contract_input });
  writeFileSync(file, JSON.stringify({ ...task, status: 'completed', terminal_at: new Date().toISOString(), final_response }));
  writeFileSync(session, [header, { message: { role: 'assistant', content: [{ type: 'text', text: final_response }] } }]
    .map(item => JSON.stringify(item)).join('\n'));
  assert.throws(() => inspect(id), /prospectively observed/);
  assert.equal(inspect(id, identity, value.wrapper.contract).contract_sha256, sha256);
  assert.throws(() => inspect(id, identity, { ...value.wrapper.contract, scope: ['other'] }), /contract differs/);
  selected.id = 'b'.repeat(32);
  assert.throws(() => inspect(id, identity, value.wrapper.contract), /dispatch binding mismatch/);
});

const fixtureFrozenArgv = ['pnpm', 'install', '--frozen-lockfile'];
const fixtureFrozenCommand = fixtureFrozenArgv.join(' ');
const fixturePathFrozenCommand = `PATH=/usr/bin:/bin:$PATH ${fixtureFrozenCommand}`;
const rejectedFrozenCommands = {
  'substring-install': `echo ${fixtureFrozenCommand}`,
  'path-extra-arg': `${fixturePathFrozenCommand} --ignore-scripts`,
  'path-shell-suffix': `${fixturePathFrozenCommand} && echo extra`,
  'path-substitution': `PATH=$(printf /usr/bin):$PATH ${fixtureFrozenCommand}`,
  'export-path-install': `export PATH=/usr/bin:/bin:$PATH; ${fixtureFrozenCommand}`,
  'env-path-install': `env ${fixturePathFrozenCommand}`,
};

function sensitivityFixture(t, { mixedDelta = false, wrongBlocker = false, missingCheck = false, additional } = {}) {
  const { input, store, base, baseHead, receipt } = fixture(t, true);
  const root = realpathSync(input.root);
  input.root = root;
  input.checkout = realpathSync(input.checkout);
  const file = 'packages/fixture/src/host.test.ts';
  const product = 'packages/fixture/src/host.ts';
  const selection = 'closes the stale handle (active)';
  const probe = { name: 'active', before: 'close();', after: 'return;', message: 'stale while active:' };
  const source = (corrected) => [
    "import { describe, expect, test } from 'vitest';",
    "import { release } from './host';",
    "describe('host', () => {",
    `  test('${selection}', async () => {`,
    '    let closed = false;',
    '    const done = new Promise<void>(resolve => release(() => { closed = true; resolve(); }));',
    ...(corrected ? [`    expect(closed, '${probe.message}').toBe(true);`] : []),
    '    await done;',
    '  });',
    `  test('${selection} after restart', () => { throw new Error('wrong selection'); });`,
    ...(additional ? [
      "  test.each([false, true])('deadline (failed: %s)', async failed => {",
      '    let closed = false;',
      '    const done = new Promise<void>(resolve => release(() => { closed = true; resolve(); }));',
      ...(corrected ? ["    expect(closed, `deadline ${failed}:`).toBe(true);"] : []),
      '    await done;',
      '  });',
    ] : []),
    '});',
    '',
  ].join('\n');
  mkdirSync(join(root, dirname(file)), { recursive: true });
  writeFileSync(join(root, product), 'export function release(close: () => void) { close(); }\n');
  writeFileSync(join(root, file), source(false));
  writeFileSync(join(root, '.gitignore'), '.omo/\nnode_modules\n.worktrees/\nreview/\n');
  writeFileSync(join(root, 'vitest.config.mjs'), [
    "import { appendFileSync } from 'node:fs';",
    `appendFileSync(${JSON.stringify(join(root, '.omo/launches'))}, 'run\\n');`,
    "export default { test: { projects: [{ test: { name: 'packages', pool: 'forks', include: ['packages/**/*.test.ts'] } }] } };",
  ].join('\n'));
  git(root, 'add', '.gitignore', 'vitest.config.mjs', product, file);
  git(root, 'commit', '-qm', 'Cover handle release by waiting for close');
  const previous = git(root, 'rev-parse', 'HEAD');
  const checkout = join(root, '.worktrees/sensitivity-host');
  git(root, 'worktree', 'add', '-q', '--detach', checkout, previous);
  writeFileSync(join(root, file), source(true));
  if (mixedDelta) {
    writeFileSync(join(root, product), 'export function release(close: () => void) { close(); return; }\n');
  }
  git(root, 'commit', '-qam', 'Diagnose a missing close before waiting');
  const head = git(root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '-q', '--detach', head);
  for (const path of [checkout, input.checkout]) installVitestFixture(path, 'directory-symlink');

  const diff = (from) => execFileSync('git', ['--no-replace-objects', 'diff', '--binary', '--full-index',
    '--no-renames', from, head], { cwd: root });
  const changed = git(root, 'diff', '--name-only', baseHead, head).split('\n');
  const command = 'node --check vitest.config.mjs';
  const checks = missingCheck ? [command, 'node --check source.mjs'] : [command];
  const contract = createPreflight({ ...input.contract, scope: changed, predicted_files: changed,
    validation: checks, validation_requirements: checks.map(check => ({
      validation: check, kind: 'local', command: check, prerequisites: { tools: [], artifacts: [] },
    })) });
  const policy = evaluatePreflight(contract, { issue: input.issue, issueSha256: input.issue_sha256,
    baseSha: base, changedFiles: changed }).policy;
  const signature = `${file}:missing-close-timeout`;
  const blocker = { reviewer: 'code', signature: wrongBlocker ? `${file}:different-finding` : signature,
    evidence: 'Missing close only surfaces as a timeout', fix_back_eligible: true, status: 'unresolved' };
  const review = buildReviewFact({ head_sha: previous, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews: policy.active_axes.map(reviewer => ({
      reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: previous, preflight_sha256: policy.sha256,
      verdict_signal: reviewer === 'code' ? 'BLOCK' : 'PASS', blockers: reviewer === 'code' ? [blocker] : [],
      evidence: [{ acceptance: 'Handle closure', locations: [`${file}:6`] }], observations: [],
    })) }, previous, policy);
  const laneId = 'fixture-host';
  const authority = { version: 1, decision: 'test-timeout-to-assertion', lane_id: laneId, issue: input.issue,
    previous_head_sha: previous, contract_sha256: contract.sha256, policy_sha256: policy.sha256,
    blocker_signature: signature, test_patch_sha256: hash(diff(previous)), product_file: product, checkout,
    failure: { file, line: 7, test: `host > ${selection}` }, selection, probes: [probe] };
  if (additional) {
    authority.version = 2;
    authority.additional = [false, true].map(failed => ({
      selection: `deadline (failed: ${failed})`, test: `host > deadline (failed: ${failed})`,
      line: 14, message: `deadline ${failed}:`,
    }));
    additional(authority);
  }
  const authorityPath = join(root, '.omo/sensitivity.json');
  const bytes = JSON.stringify(authority);
  writeFileSync(authorityPath, bytes, { mode: 0o600 });
  const old = process.env.FLUO_TEST_SENSITIVITY_AUTHORITY;
  t.after(() => {
    if (old === undefined) delete process.env.FLUO_TEST_SENSITIVITY_AUTHORITY;
    else process.env.FLUO_TEST_SENSITIVITY_AUTHORITY = old;
  });
  process.env.FLUO_TEST_SENSITIVITY_AUTHORITY = authorityPath;
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  const argv = [process.execPath, '--check', 'vitest.config.mjs'];
  const check = spawnSync(argv[0], argv.slice(1), { cwd: input.checkout, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  Object.assign(input, { contract, policy, head_sha: head, changed_paths: changed,
    implementation: { mode: 'fix-back', previous_head_sha: previous, head_sha: head, contract_sha256: contract.sha256 },
    observation: store('host-plan.json', { issue: input.issue, decision: { action: 'review' }, obs: {
      laneId, worktree: root, preflight: contract, preflightPolicy: policy, issueSha256: input.issue_sha256,
      baseSha: base, headSha: head, changedFiles: changed, facts: {
        review: { head: previous, value: review, accepted_at: '2026-01-01T00:00:00.000Z' },
      },
    } }),
    diff: store('host.diff', diff(baseHead).toString()), required_checks: [command],
    evidence: [{ command, receipt: store('host.json', { ...receipt, command, argv, head_sha: head,
      tree_sha: git(root, 'rev-parse', 'HEAD^{tree}'), contract_sha256: contract.sha256,
      stdout: store('host.stdout', check.stdout), stderr: store('host.stderr', check.stderr) }) }],
    fix_back_sensitivity: { authority_sha256: hash(bytes) },
  });
  return { input, authorityPath, checkout, launches: join(root, '.omo/launches') };
}

function verificationFixture(t, scenario) {
  const { input, store, receipt, baseHead } = fixture(t, true);
  const root = realpathSync(input.root);
  const file = 'packages/sample/src/value.test.ts';
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, '.gitignore'), '.omo/\nnode_modules\n.worktrees/\nreview/\n');
  writeFileSync(join(root, 'vitest.config.mjs'),
    "export default { test: { projects: [{ test: { name: 'packages', pool: 'forks' } }] } };\n");
  const original = "import { it, test, expect } from 'vitest';\nimport { value } from '../../../source.mjs';\n" +
    "test('original', () => expect(value).toBe(2));\n";
  writeFileSync(join(root, file), original);
  git(root, 'add', '.gitignore', 'vitest.config.mjs', file);
  git(root, 'commit', '-qm', 'reviewed working product');
  const previous = git(root, 'rev-parse', 'HEAD');
  const table = scenario?.startsWith('table');
  const rows = ['lower bound', 'upper bound', 'exact value'];
  const names = table ? rows.map(row => `preserves value when ${row} throws`) : rows;
  const entries = scenario === 'table-mutation' ? "['lower bound', 'upper bound', String('exact value')]" : JSON.stringify(rows);
  const additions = table ? `it.each(${entries} as const)(
    'preserves value when %s throws',
    async (step) => { expect(step).toBeTruthy(); expect(value).toBe(2); },
  );\n` : names.map((name, i) =>
    `test('${name}', () => expect(value + ${i}).toBe(${scenario === 'fails' ? 0 : 2 + i}));\n`).join('');
  writeFileSync(join(root, file), (scenario === 'weaken' ? original.replace('test(', 'test.skip(') : original) + additions);
  if (scenario === 'mixed') writeFileSync(join(root, 'source.mjs'), 'export const value = 3;\n');
  git(root, 'commit', '-qam', 'add regression cases');
  const head = git(root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '-q', '--detach', head);
  const changed = git(root, 'diff', '--name-only', baseHead, head).split('\n');
  const diff = from => execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames', from, head],
    { cwd: root, encoding: 'utf8' });
  const command = 'node --check source.mjs';
  const checks = [command, 'pnpm test:node'];
  const contract = createPreflight({ ...input.contract, scope: changed, predicted_files: changed,
    validation: checks, validation_requirements: checks.map(check => ({
      validation: check, kind: 'local', command: check, prerequisites: { tools: [], artifacts: [] },
    })) });
  const policy = evaluatePreflight(contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: contract.base_sha, changedFiles: changed }).policy;
  const signature = 'source.mjs:missing boundary coverage';
  const review = buildReviewFact({ head_sha: previous, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews: policy.active_axes.map(reviewer => {
      const blocked = reviewer === 'verification' || (scenario === 'code' && reviewer === 'code');
      return { reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: previous, preflight_sha256: policy.sha256,
        verdict_signal: blocked ? 'BLOCK' : 'PASS', blockers: blocked ? [{ reviewer,
          signature: reviewer === 'code' ? 'source.mjs:defect' : signature, evidence: 'Missing boundary checks',
          status: 'unresolved', fix_back_eligible: true }] : [], observations: [],
        evidence: [{ acceptance: 'value', locations: ['source.mjs:1'] }] };
    }) }, previous, policy);
  const facts = { preflight: { value: contract }, review: { head: previous, value: review, accepted_at: new Date().toISOString() } };
  const branch = 'issue-42';
  mkdirSync(join(root, '.omo/lanes'));
  writeFileSync(join(root, '.omo/lanes/sample.json'), JSON.stringify({ version: 4, lane_id: 'sample',
    issues: { 42: { issue: 42, branch, facts } } }));
  if (scenario === 'forged') facts.review.accepted_at = '2025-01-01T00:00:00Z';
  const implementation = { mode: 'fix-back', previous_head_sha: previous, head_sha: head, contract_sha256: contract.sha256 };
  const selections = names.map((test, i) => {
    const checkout = join(root, `.worktrees/case-${i}`);
    git(root, 'worktree', 'add', '-q', '--detach', checkout, head);
    installVitestFixture(checkout, 'directory-symlink');
    return { signature, test, checkout };
  });
  if (scenario === 'old') selections[0].test = 'original';
  if (scenario === 'table-omitted') selections.pop();
  if (scenario === 'table-reordered') selections.reverse();
  if (scenario === 'unrelated') selections[0].signature = 'unrelated';
  const authority = { version: 1, decision: 'working-product-missing-tests', lane_id: 'sample', issue: 42,
    implementation, file, patch_sha256: hash(diff(previous)), review_sha256: contractDigest(facts.review), selections };
  const path = join(root, '.omo/verification.json');
  const bytes = JSON.stringify(authority);
  writeFileSync(path, bytes, { mode: 0o600 });
  const old = process.env.FLUO_VERIFICATION_AUTHORITY;
  t.after(() => {
    if (old === undefined) delete process.env.FLUO_VERIFICATION_AUTHORITY;
    else process.env.FLUO_VERIFICATION_AUTHORITY = old;
  });
  process.env.FLUO_VERIFICATION_AUTHORITY = path;
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  const required_checks = scenario === 'missing' ? [command] : checks;
  Object.assign(input, { root, contract, policy, implementation, head_sha: head, changed_paths: changed,
    observation: store('verification-plan.json', { issue: 42, decision: { action: 'review' }, obs: {
      laneId: 'sample', branch, facts, preflight: contract, preflightPolicy: policy, issueSha256: input.issue_sha256,
      baseSha: contract.base_sha, headSha: head, changedFiles: changed } }),
    diff: store('verification.diff', diff(baseHead)), required_checks,
    evidence: required_checks.map((command, i) => ({ command, receipt: store(`check-${i}.json`,
      { ...receipt, command, head_sha: head, tree_sha: tree, contract_sha256: contract.sha256 }) })),
    fix_back_verification: { authority_sha256: hash(bytes) } });
  return input;
}

test('verification-only review: three added cases -> all axes receive independent Vitest passes without RED', t => {
  const input = verificationFixture(t);

  const { common, reviewers } = prepareReviewInput(input);

  assert.equal(common.fix_back_red, undefined);
  assert.equal(reviewers.length, 3);
  assert.ok(reviewers.every(row => row.input === common));
  const { runs } = common.fix_back_verification;
  assert.equal(new Set(runs.map(run => run.run_id)).size, 3);
  assert.deepEqual(runs.map(run => JSON.parse(readFileSync(join(input.artifact_root, run.test_results.path)))
    .tests.find(row => row.state === 'passed').test), ['lower bound', 'upper bound', 'exact value']);
});

test('verification-only review: literal it.each table -> runs every expanded title once', t => {
  const input = verificationFixture(t, 'table');

  const { common } = prepareReviewInput(input);

  assert.deepEqual(common.fix_back_verification.runs.map(run =>
    JSON.parse(readFileSync(join(input.artifact_root, run.test_results.path))).tests.find(row => row.state === 'passed').test),
  ['preserves value when lower bound throws', 'preserves value when upper bound throws', 'preserves value when exact value throws']);
});

test('verification-only review: omitted proof and rebound mode or head -> stored BLOCK remains binding', t => {
  const input = verificationFixture(t);
  delete input.fix_back_verification;
  input.implementation.previous_head_sha = input.contract.base_sha;

  for (const mode of ['implement', 'resolve-conflict', 'fix-back']) {
    input.implementation.mode = mode;
    assert.throws(() => prepareReviewInput(input), /verification-only.*BLOCK/);
  }
});

test('verification-only review: omitted lane fact and proof -> stops before dispatch', t => {
  const input = verificationFixture(t);
  const path = join(input.artifact_root, input.observation.path);
  const plan = JSON.parse(readFileSync(path));
  const lanes = join(input.root, '.omo/lanes');
  writeFileSync(join(lanes, 'unrelated.json'), '{');
  writeFileSync(join(lanes, 'other.json'), JSON.stringify({ version: 4, lane_id: 'other',
    issues: { 42: { issue: 42, facts: { preflight: plan.obs.facts.preflight } } } }));
  delete plan.obs.facts;
  delete input.fix_back_verification;
  input.implementation.mode = 'implement';

  for (const laneId of ['sample', undefined, 'other']) {
    const bytes = JSON.stringify({ ...plan, obs: { ...plan.obs, laneId } });
    writeFileSync(path, bytes);
    input.observation = { path: input.observation.path, sha256: hash(bytes), bytes: Buffer.byteLength(bytes) };
    assertPreparationBlock(() => prepareReviewTransfer(input), /verification-only.*BLOCK/);
  }
  assert.equal(existsSync(join(input.root, '.omo/review-delivery')), false);
});

test('verification-only review: no matching v4 execution -> ordinary implementation remains available', t => {
  const input = verificationFixture(t);
  const path = join(input.root, '.omo/lanes/sample.json');
  const lane = JSON.parse(readFileSync(path));
  delete input.fix_back_verification;
  input.implementation.mode = 'implement';
  writeFileSync(path, JSON.stringify({ ...lane, version: 2 }));

  assert.equal(prepareReviewInput(input).status, 'prepared');
  unlinkSync(path);
  assert.equal(prepareReviewInput(input).status, 'prepared');
});

test('verification-only delivery: fresh writer -> requires original authority, binding and completion', t => {
  const input = verificationFixture(t);
  const prepared = prepareReviewTransfer(input);
  const restored = readReviewTransfer(input.artifact_root, prepared.transfer);
  const { obs } = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  const binding = join(input.root, '.omo/review-delivery/42', `${input.head_sha}-${input.policy.sha256}.json`);
  const stored = readFileSync(binding);
  const grant = hash(stored);
  mkdirSync(join(input.root, '.omo/review-read-grants'));
  writeFileSync(join(input.root, '.omo/review-read-grants', grant), stored);
  const { parent, native_root, sessions } = nativeReviewFixture(input, prepared, grant);
  const reviews = obs.facts.review.value.reviews.map(row =>
    ({ ...row, reviewed_head_sha: input.head_sha, verdict_signal: 'PASS', blockers: [] }));
  const authority = join(input.root, '.omo/delivery.json');
  writeFileSync(authority, JSON.stringify({ grant, parent_session_id: parent, native_root,
    reviewers: sessions(reviews).map((record, i) => ({ reviewer: reviews[i].reviewer, ...record })) }), { mode: 0o600 });
  const fresh = env => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {verifyReviewerDelivery} from ${JSON.stringify(modulePath)};
     verifyReviewerDelivery(${JSON.stringify(input.root)}, 42, ${JSON.stringify(obs)},
       ${JSON.stringify({ reviews })}, ${JSON.stringify(authority)});`],
  { cwd: input.root, encoding: 'utf8', env });
  const withoutAuthority = { ...process.env };
  delete withoutAuthority.FLUO_VERIFICATION_AUTHORITY;
  const accepted = fresh(process.env);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(fresh(withoutAuthority).stderr, /verification-only.*authority/);
  const stripped = structuredClone(restored);
  delete stripped.common.fix_back_verification;
  for (const substitute of [{ fix_back_red: {} }, { fix_back_unrecognized: true }]) {
    const common = { ...stripped.common, ...substitute };
    const inline = JSON.stringify({ ...stripped, common,
      reviewers: stripped.reviewers.map(row => ({ ...row, input: common })) });
    assert.ok(Buffer.byteLength(inline) < reviewTransferLimits.unit_bytes);
    writeFileSync(binding, inline);
    assertPreparationBlock(() => preparation.verifyReviewerDelivery(input.root, 42, obs, { reviews }, null),
      /verification-only.*BLOCK/);
  }
  stripped.common.implementation.mode = 'implement';
  stripped.common.implementation.previous_head_sha = input.contract.base_sha;
  writeFileSync(binding, JSON.stringify(stripped));
  assert.match(fresh(process.env).stderr, /verification-only.*BLOCK/);
  writeFileSync(binding, stored);
  writeFileSync(join(input.artifact_root, restored.common.fix_back_verification.runs[1].completion.path), '{}');
  assert.match(fresh(process.env).stderr, /verification-only.*artifact/);
});

for (const scenario of ['weaken', 'mixed', 'code', 'forged', 'old', 'missing', 'fails', 'red', 'null', 'stale', 'unrelated',
  'table-omitted', 'table-reordered', 'table-mutation']) {
  test(`verification-only review: ${scenario} -> stops before dispatch`, t => {
    const input = verificationFixture(t, scenario);
    if (scenario === 'red') input.fix_back_red = null;
    if (scenario === 'null') input.fix_back_verification = null;
    if (scenario === 'stale') input.implementation.previous_head_sha = input.contract.base_sha;

    assert.throws(() => prepareReviewInput(input), error =>
      error.kind === 'input-preparation' && error.fix_back_eligible === false && /verification-only/.test(error.message));
  });
}

test('review sensitivity: one fault and three selections -> every selection has its own exact four runs', t => {
  const { input } = sensitivityFixture(t, { additional: () => {} });
  const { common } = prepareReviewInput(input);
  const proof = common.fix_back_sensitivity;
  assert.equal(proof.version, 2);
  assert.equal(proof.runs.length, 12);
  assert.equal(new Set(proof.runs.map(row => row.run_id)).size, 12);
  assert.equal(new Set(proof.runs.map(row => row.test_results.path)).size, 12);
  for (const [i, title] of ['closes the stale handle (active)', 'deadline (failed: false)', 'deadline (failed: true)'].entries()) {
    const rows = proof.runs.filter(row => row.selection_index === i);
    assert.deepEqual(rows.map(r => r.outcome), ['pass', 'pass', 'timeout', 'assertion']);
    const parsed = JSON.parse(readFileSync(join(input.artifact_root, rows[3].test_results.path)));
    const selected = parsed.tests.filter(item => item.state === 'failed');
    assert.equal(selected.length, 1);
    assert.equal(selected[0].test, `host > ${title}`);
    assert.equal(selected[0].errors[0].locations[0].line, i ? 14 : 7);
  }
});

for (const [label, mutate] of [
  ['duplicate title', a => { a.additional[1] = a.additional[0]; }],
  ['wrong test name', a => { a.additional[0].test = 'host > other'; }],
  ['no additional selection', a => { a.additional = []; }],
  ['extra mutation', a => { a.probes.push({ ...a.probes[0], name: 'other' }); }],
  ['extra field', a => { a.additional[0].file = 'other.test.ts'; }],
]) {
  test(`review sensitivity: ${label} in grouped proof -> rejected before execution`, t => {
    const { input, launches } = sensitivityFixture(t, { additional: mutate });
    assert.throws(() => prepareReviewInput(input), /test sensitivity:.*selection/);
    assert.equal(existsSync(launches), false);
  });
}

test('review sensitivity: same missing callback -> healthy passes, original timeout and corrected assertion without RED', (t) => {
  const { input, checkout, launches } = sensitivityFixture(t);

  const delivery = prepareReviewTransfer(input);
  const { common, reviewers } = delivery.kind === 'review-transfer'
    ? readReviewTransfer(input.artifact_root, delivery.transfer) : delivery;

  const proof = common.fix_back_sensitivity;
  assert.match(proof.inputs_sha256, /^[a-f0-9]{64}$/u);
  assert.equal(proof.authority_sha256, input.fix_back_sensitivity.authority_sha256);
  assert.equal(Object.hasOwn(common, 'fix_back_red'), false);
  assert.deepEqual(reviewers.map(row => row.reviewer), ['contract', 'code', 'verification']);
  for (const row of reviewers) assert.deepEqual(row.input.fix_back_sensitivity, proof);
  assert.deepEqual(proof.runs.map(({ variant, probe, outcome, exit_code }) => [variant, probe, outcome, exit_code]), [
    ['previous', 'healthy', 'pass', 0],
    ['corrected', 'healthy', 'pass', 0],
    ['previous', 'active', 'timeout', 1],
    ['corrected', 'active', 'assertion', 1],
  ]);
  assert.equal(readFileSync(launches, 'utf8'), 'run\n'.repeat(4));
  const error = row => JSON.parse(readFileSync(join(input.artifact_root, row.test_results.path))).tests[0].errors[0];
  assert.match(error(proof.runs[2]).message, /^Test timed out in 5000ms\./u);
  const assertion = error(proof.runs[3]);
  assert.equal(assertion.body, true);
  assert.equal(assertion.locations[0].line, 7);
  assert.match(assertion.message, /^stale while active:/u);
  assert.equal(git(checkout, 'status', '--porcelain'), '');
  assert.equal(git(input.checkout, 'status', '--porcelain'), '');
  const { obs } = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  const verify = observation => preparation.verifyReviewerDelivery(input.root, input.issue, observation, {}, null);
  assert.throws(() => verify({ ...obs, laneId: 'other' }), /original lane or review changed/u);
  assert.throws(() => verify({ ...obs, facts: {} }), /original lane or review changed/u);
  const changed = structuredClone(obs);
  changed.facts.review.accepted_at = '2026-01-02T00:00:00.000Z';
  assert.throws(() => verify(changed), /original lane or review changed/u);
  writeFileSync(join(input.artifact_root, proof.runs[2].completion.path), 'altered');
  assert.throws(() => verify(obs), /truncated artifact/u);
});

for (const [scenario, options, expected] of [
  ['mixed product and test delta', { mixedDelta: true }, /only one modified test file/u],
  ['different code blocker', { wrongBlocker: true }, /unrelated or resolved blocker/u],
  ['omitted local requirement', { missingCheck: true }, /missing local checks/u],
]) {
  test(`review sensitivity: ${scenario} -> rejects before Vitest starts`, (t) => {
    const { input, launches } = sensitivityFixture(t, options);

    assert.throws(() => prepareReviewInput(input), { kind: 'input-preparation', fix_back_eligible: false, message: expected });

    assert.equal(existsSync(launches), false);
  });
}

test('review sensitivity: substituted lead bytes -> rejects before Vitest starts', (t) => {
  const { input, authorityPath, launches } = sensitivityFixture(t);
  writeFileSync(authorityPath, `${readFileSync(authorityPath, 'utf8')}\n`);

  assert.throws(() => prepareReviewInput(input), /changed lead authority/u);

  assert.equal(existsSync(launches), false);
});

test('review sensitivity: other proof routes or non-fix-back -> rejects before Vitest starts', (t) => {
  const { input, launches } = sensitivityFixture(t);
  const otherRoutes = ['fix_back_red', 'fix_back_biome', 'fix_back_existing_vitest',
    'fix_back_test_assumption_vitest', 'fix_back_migration_receipt', 'fix_back_coverage', 'coverage_completion'];

  for (const field of otherRoutes) {
    assert.throws(() => prepareReviewInput({ ...input, [field]: {} }), /separate test-only fix-back/u, field);
  }
  assert.throws(() => prepareReviewInput({ ...input, implementation: { ...input.implementation, mode: 'implement' } }),
    /separate test-only fix-back/u);

  assert.equal(existsSync(launches), false);
});

function existingVitestFixture(t, scenario = 'assertion') {
  const value = fixture(t);
  const { root, input, store } = value;
  const file = 'tooling/contract.test.ts';
  const second = 'tooling/other.test.ts';
  const setupFile = 'tooling/vitest/src/symbol-metadata.setup.ts';
  const assumption = scenario.startsWith('test-assumption');
  const assumptionSource = (owners) => [
    "import { expect, it } from 'vitest';",
    "import { readdirSync } from 'node:fs';",
    `it('discovers workspace owners', () => { const names = ${JSON.stringify(owners)}.flatMap((owner) => readdirSync(new URL('../' + owner, import.meta.url))); expect(names).toEqual(['local']); });`,
    "it('keeps independent adjacent checks', () => { expect(readdirSync(new URL('../packages', import.meta.url))).toEqual(['local']); });",
  ].join('\n');
  const testSource = (nested = false) => [
    "import { describe, expect, it } from 'vitest';",
    "import { readFile } from 'node:fs/promises';",
    "const read = () => readFile(new URL('../policy.txt', import.meta.url), 'utf8');",
    nested
      ? "describe('workspace/tooling', () => it('matches the policy (first)', async () => { expect(await read()).toBe('green'); }));"
      : `${scenario === 'skipped' ? 'it.skip' : 'it'}('matches the policy (first)', async () => { expect(await read()).toBe('green'); });`,
    "it('matches the policy [second]', async () => { expect(await read()).toBe('green'); });",
    "it('is not selected', () => { expect(false).toBe(true); });",
  ].join('\n');
  mkdirSync(join(root, 'tooling/vitest/src'), { recursive: true });
  writeFileSync(join(root, file), assumption ? assumptionSource(scenario === 'test-assumption-old-green' ? ['packages'] : ['apps', 'packages']) : testSource());
  writeFileSync(join(root, second), testSource(true));
  writeFileSync(join(root, '.gitignore'), '.omo/\nnode_modules\n');
  writeFileSync(join(root, setupFile), scenario === 'setup-error' || scenario === 'test-assumption-setup-error' ? "throw new Error('setup failed');" : 'export {};');
  writeFileSync(join(root, 'vitest.config.ts'), `export default { test: {
    projects: [{ test: { name: 'tooling', pool: 'forks', setupFiles: ['./${setupFile}'], include: ['tooling/**/*.test.ts'] } }]
  } };`);
  mkdirSync(join(root, 'packages/local'), { recursive: true });
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({
    private: true,
    packageManager: JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')).packageManager,
    dependencies: { '@fixture/local': 'workspace:*' },
  })}\n`);
  writeFileSync(join(root, 'packages/local/package.json'), '{"name":"@fixture/local","version":"1.0.0"}\n');
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  writeFileSync(join(root, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false
importers:
  .:
    dependencies:
      '@fixture/local':
        specifier: workspace:*
        version: link:packages/local
  packages/local: {}
`);
  writeFileSync(join(root, 'policy.txt'), 'red');
  git(root, 'add', '.gitignore', file, second, setupFile, 'vitest.config.ts', 'policy.txt',
    'package.json', 'packages/local/package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml');
  git(root, 'commit', '-qm', 'Add existing tooling assertions');
  const previous = git(root, 'rev-parse', 'HEAD');
  const previousCheckout = join(root, 'previous');
  git(root, 'worktree', 'add', '--quiet', '--detach', previousCheckout, previous);
  if (!assumption || scenario === 'test-assumption-mixed') writeFileSync(join(root, 'policy.txt'), scenario === 'green-red' ? 'still red' : 'green');
  if (assumption) writeFileSync(join(root, file),
    assumptionSource(scenario === 'test-assumption-new-fails' ? ['apps'] : ['packages']) +
    (scenario === 'test-assumption-old-green' ? '\n' : ''));
  if (scenario === 'changed-test') writeFileSync(join(root, file), `${testSource()}\n`);
  if (scenario === 'changed-setup') writeFileSync(join(root, setupFile), 'export { };\n');
  git(root, 'add', 'policy.txt', file, setupFile);
  git(root, 'commit', '-qm', 'Correct policy data only');
  const head = git(root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '--quiet', '--detach', head);
  for (const checkout of [previousCheckout, input.checkout]) {
    symlinkSync(vitestModules, join(checkout, 'node_modules'), 'dir');
  }
  const changed = git(root, 'diff', '--name-only', value.baseHead, head).split('\n');
  const local = (validation, command) => ({ validation, kind: 'local', command, prerequisites: { tools: [], artifacts: [] } });
  const frozenValidation = 'Frozen workspace install';
  const frozenRequirement = scenario === 'ci-only-install'
    ? { validation: frozenValidation, kind: 'ci-only', check: fixtureFrozenCommand, reason: 'CI only' }
    : local(frozenValidation, scenario === 'path-install'
      ? fixturePathFrozenCommand : (rejectedFrozenCommands[scenario] ?? fixtureFrozenCommand));
  const fullFileCommand = `pnpm exec vitest run --project tooling ${file} --maxWorkers=1`;
  const contract = createPreflight({ ...input.contract, scope: changed, predicted_files: changed,
    validation: [...input.contract.validation, frozenValidation, ...(assumption ? [fullFileCommand] : [])],
    validation_requirements: [local(value.receipt.command, value.receipt.command), frozenRequirement,
      ...(assumption ? [local(fullFileCommand, fullFileCommand)] : [])] });
  const policy = evaluatePreflight(contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: changed }).policy;
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  Object.assign(input, {
    contract, policy, head_sha: head, changed_paths: changed,
    implementation: { mode: 'fix-back', previous_head_sha: previous, head_sha: head, contract_sha256: contract.sha256 },
    observation: store('existing-plan.json', { issue: 42, decision: { action: 'review' }, obs: {
      preflight: contract, preflightPolicy: policy, issueSha256: input.issue_sha256,
      baseSha: value.base, headSha: head, changedFiles: changed,
    } }),
    diff: store('existing.diff', execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames',
      value.baseHead, head], { cwd: root, encoding: 'utf8' })),
    evidence: [{ command: value.receipt.command, receipt: store('existing-focused.json', { ...value.receipt,
      head_sha: head, tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'), contract_sha256: contract.sha256 }) }],
  });
  const capture = {
    version: 1, stage: assumption ? 'fix-back-test-assumption-vitest' : 'fix-back-existing-vitest', root, checkout: input.checkout,
    artifact_root: join(input.artifact_root, 'comparison'), previous_checkout: previousCheckout,
    issue: input.issue, contract, accepted_contract_path: input.accepted_contract_path,
    implementation: input.implementation,
    vitest_version: JSON.parse(readFileSync(join(vitestModules, 'vitest/package.json'))).version,
    selections: assumption ? [{ file, line: 3, test: 'discovers workspace owners', missing_directory: 'apps' }] : [
      { file, line: 4, test: 'matches the policy (first)' },
      { file, line: 5, test: 'matches the policy [second]' },
      { file: second, line: 4, test: 'workspace/tooling > matches the policy (first)' },
    ],
  };
  return { ...value, capture, previousCheckout, setupFile, fullFileCommand };
}

function captureExistingVitest({ capture, store }) {
  const request = store('existing-request.json', capture);
  return spawnSync(process.execPath, [modulePath, capture.stage, join(capture.artifact_root, '..', request.path)],
    { encoding: 'utf8' });
}

function captureFixtureFrozenInstall({ input, root, store }, pathPrefixed = false) {
  const cwd = realpathSync(root) + '/frozen-install';
  git(root, 'worktree', 'add', '--quiet', '--detach', cwd, input.head_sha);
  const head_sha = git(cwd, 'rev-parse', 'HEAD');
  const tree_sha = git(cwd, 'rev-parse', 'HEAD^{tree}');
  const started = performance.now();
  const command = pathPrefixed ? fixturePathFrozenCommand : fixtureFrozenCommand;
  const [executable, ...args] = pathPrefixed ? ['/bin/sh', '-c', command] : fixtureFrozenArgv;
  const result = spawnSync(executable, args, {
    cwd, env: { ...process.env, CI: 'true', npm_config_offline: 'true', npm_config_store_dir: join(root, 'pnpm-store') },
    timeout: 30_000,
  });
  const duration_ms = performance.now() - started;
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.signal, null);
  assert.equal(realpathSync(join(cwd, 'node_modules/@fixture/local')), join(cwd, 'packages/local'));
  assert.equal(git(cwd, 'rev-parse', 'HEAD', 'HEAD^{tree}'), `${head_sha}\n${tree_sha}`);
  assert.equal(git(cwd, 'status', '--porcelain'), '');
  const stream = (path, bytes) => {
    writeFileSync(join(input.artifact_root, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const receipt = { version: 1, complete: true, command, argv: fixtureFrozenArgv,
    cwd, head_sha, tree_sha, contract_sha256: input.contract.sha256, status: 'passed',
    exit_code: result.status, signal: result.signal, duration_ms,
    stdout: stream('install.stdout', result.stdout), stderr: stream('install.stderr', result.stderr) };
  const check = { command, receipt: store('install.json', receipt) };
  input.required_checks.push(command);
  input.evidence.push(check);
  return { check, receipt };
}

test('#4348 existing tooling Vitest: three unchanged selections across two files -> exact-head RED/GREEN and admission', (t) => {
  const value = existingVitestFixture(t);
  const { capture, input, store } = value;
  const result = captureExistingVitest(value);
  assert.equal(result.status, 0, result.stderr);
  const { proof } = JSON.parse(result.stdout);
  input.fix_back_existing_vitest = { ...proof, path: `comparison/${proof.path}` };
  assert.throws(() => prepareReviewInput(input), /missing required frozen install focused receipt/u);
  const { check: installCheck, receipt: install } = captureFixtureFrozenInstall(value);
  const originalInstall = installCheck.receipt;
  const linkedInstall = join(realpathSync(value.root), 'shared-install');
  git(value.root, 'worktree', 'add', '--quiet', '--detach', linkedInstall, input.head_sha);
  symlinkSync(vitestModules, join(linkedInstall, 'node_modules'), 'dir');
  for (const [label, overrides, expected] of [
    ['wrong-head', { head_sha: capture.implementation.previous_head_sha }, /stale head\/tree\/contract/u],
    ['extra-argv', { argv: [...fixtureFrozenArgv, '--no-frozen-lockfile'] }, /frozen install receipt argv/u],
    ['shared-checkout', { cwd: capture.checkout }, /frozen install must use a separate clean current-head checkout/u],
    ['shared-modules', { cwd: linkedInstall }, /frozen install must use a separate clean current-head checkout/u],
  ]) {
    installCheck.receipt = store(`${label}-install.json`, { ...install, ...overrides });
    assert.throws(() => prepareReviewInput(input), expected, label);
  }
  const stdoutOutside = join(value.root, 'install.stdout.outside');
  writeFileSync(stdoutOutside, readFileSync(join(input.artifact_root, install.stdout.path)));
  symlinkSync(stdoutOutside, join(input.artifact_root, 'external-install.stdout'));
  installCheck.receipt = store('external-install.json', {
    ...install, stdout: { ...install.stdout, path: 'external-install.stdout' },
  });
  assert.throws(() => prepareReviewInput(input), /artifact escaped root/u);
  installCheck.receipt = originalInstall;

  const prepared = prepareReviewInput(input);
  const evidence = prepared.common.fix_back_existing_vitest;
  assert.deepEqual(evidence.receipt.evidence_scope, {
    dependencies: 'shared-preparer-node-modules',
    proves: 'unchanged-selected-assertions-only',
    certifies_target_installed_dependencies: false,
    compares_target_installed_dependency_graphs: false,
  });
  assert.deepEqual(evidence.replay.receipt.evidence_scope, evidence.receipt.evidence_scope);
  assert.deepEqual(evidence.frozen_install, { command: fixtureFrozenCommand, receipt: originalInstall, cwd: install.cwd });
  assert.equal(evidence.receipt.pairs.length, 3);
  assert.deepEqual(evidence.receipt.pairs.map(({ red, green }) => [red.exit_code, green.exit_code]), [[1, 0], [1, 0], [1, 0]]);
  assert.equal(evidence.receipt.runner.version, capture.vitest_version);
  assert.equal(evidence.receipt.previous_head_sha, capture.implementation.previous_head_sha);
  assert.notEqual(evidence.receipt.pairs[0].red.run_id, evidence.replay.receipt.pairs[0].red.run_id);
  assert.ok(prepared.reviewers.every(({ input: common }) => common.fix_back_existing_vitest === evidence));
  assert.equal(git(capture.previous_checkout, 'status', '--porcelain'), '');
  assert.equal(git(capture.checkout, 'status', '--porcelain'), '');

  const rebound = structuredClone(evidence.receipt);
  rebound.previous_tree_sha = rebound.tree_sha;
  mkdirSync(join(input.artifact_root, 'stale'));
  input.fix_back_existing_vitest = store('stale/receipt.json', rebound);
  assert.throws(() => prepareReviewInput(input), /stale receipt/u);
  input.fix_back_existing_vitest = store('stale/receipt.json', {
    ...evidence.receipt, evidence_scope: { ...evidence.receipt.evidence_scope, certifies_target_installed_dependencies: true },
  });
  assert.throws(() => prepareReviewInput(input), /stale receipt/u);
  input.fix_back_existing_vitest = evidence.reference;
  const stdout = join(capture.artifact_root, evidence.receipt.pairs[0].red.stdout.path);
  chmodSync(stdout, 0o644);
  writeFileSync(stdout, 'altered\n');
  assert.throws(() => prepareReviewInput(input), /truncated artifact|artifact digest mismatch/u);

  const forged = structuredClone(evidence.receipt);
  forged.pairs[0].red.stdout = { path: '0-red.stdout', bytes: 8, sha256: hash('altered\n') };
  const proofPath = join(input.artifact_root, evidence.reference.path);
  const bytes = JSON.stringify(forged);
  chmodSync(proofPath, 0o644);
  writeFileSync(proofPath, bytes);
  input.fix_back_existing_vitest = { path: evidence.reference.path, bytes: Buffer.byteLength(bytes), sha256: hash(bytes) };
  assert.throws(() => prepareReviewInput(input), /stale or altered receipt differs from fresh replay/u);
});

test('#4348 review input: real PATH-prefixed frozen install -> full accepted command is required and retained', (t) => {
  const value = existingVitestFixture(t, 'path-install');
  const { capture, input, store } = value;
  capture.selections.length = 1;
  const result = captureExistingVitest(value);
  assert.equal(result.status, 0, result.stderr);
  const { proof } = JSON.parse(result.stdout);
  input.fix_back_existing_vitest = { ...proof, path: `comparison/${proof.path}` };
  const { check, receipt } = captureFixtureFrozenInstall(value, true);
  const original = check.receipt;
  check.receipt = store('bare-alias.json', { ...receipt, command: fixtureFrozenCommand });
  assert.throws(() => prepareReviewInput(input), /stale head\/tree\/contract or incomplete receipt/u);
  check.receipt = original;
  input.required_checks[1] = fixtureFrozenCommand;
  assert.throws(() => prepareReviewInput(input), /missing required frozen install focused receipt/u);
  input.required_checks[1] = fixturePathFrozenCommand;

  const prepared = prepareReviewInput(input);

  assert.equal(prepared.common.fix_back_existing_vitest.frozen_install.command, fixturePathFrozenCommand);
  assert.equal(prepared.common.readable_index.commands[1].command, fixturePathFrozenCommand);
});

for (const scenario of ['ci-only-install', ...Object.keys(rejectedFrozenCommands)]) {
  test(`#4348 review input: ${scenario} -> real install is not approved local evidence`, (t) => {
    const value = existingVitestFixture(t, scenario);
    captureFixtureFrozenInstall(value);
    value.input.fix_back_existing_vitest = value.input.diff;

    assert.throws(() => prepareReviewInput(value.input), /accepted preflight must declare the canonical local frozen install command/u);
  });
}

for (const [scenario, expected] of [
  ['changed-test', /selected committed test bytes changed/u],
  ['changed-setup', /runner config or setup bytes changed/u],
  ['dirty-setup', /dirty checkout/u],
  ['wrong-head', /wrong head/u],
  ['bad-runner', /same approved installed runner/u],
  ['wrong-runner-version', /requires approved Vitest/u],
  ['undeclared-runner-version', /unsupported explicit Vitest version/u],
  ['bad-selector', /invalid selector/u],
  ['extra-argv', /non-canonical keys/u],
  ['no-test', /unexpected exit|unrelated, multiple or incomplete test results/u],
  ['skipped', /unexpected exit|selected test did not execute exactly once/u],
  ['wrong-line', /expected one test-body assertion at the first source file\/line/u],
  ['green-red', /0-green: unexpected exit=1/u],
  ['setup-error', /missing private reporter completion|incomplete or unsuccessful real Vitest report|module, setup or suite hook failure/u],
]) {
  test(`#4348 existing tooling Vitest: ${scenario} -> no proof`, (t) => {
    const value = existingVitestFixture(t, scenario);
    const { capture, previousCheckout, setupFile } = value;
    capture.selections.length = 1;
    if (scenario === 'dirty-setup') writeFileSync(join(previousCheckout, setupFile), "throw new Error('dirty setup');");
    if (scenario === 'wrong-head') git(previousCheckout, 'checkout', '-q', '--detach', capture.implementation.head_sha);
    if (scenario === 'bad-runner') {
      unlinkSync(join(previousCheckout, 'node_modules'));
      mkdirSync(join(previousCheckout, 'node_modules'));
    }
    if (scenario === 'bad-selector') capture.selections[0].test = 'not\na name';
    if (scenario === 'wrong-runner-version') {
      capture.vitest_version = capture.vitest_version === '4.1.11' ? '4.1.12' : '4.1.11';
    }
    if (scenario === 'undeclared-runner-version') capture.vitest_version = '999.0.0';
    if (scenario === 'extra-argv') capture.argv = ['node', '--import', 'arbitrary.mjs'];
    if (scenario === 'no-test') capture.selections[0].test = 'an absent test';
    if (scenario === 'wrong-line') capture.selections[0].line = 3;

    const result = captureExistingVitest(value);

    assert.equal(result.status, 1, result.stderr);
    const blocked = JSON.parse(result.stderr);
    assert.equal(blocked.kind, 'input-preparation');
    assert.equal(blocked.fix_back_eligible, false);
    assert.match(blocked.error, expected);
    assert.equal(existsSync(join(capture.artifact_root, 'receipt.json')), false);
  });
}

test('#4348 review input: null or mixed existing proof -> never fallback to another proof mode', (t) => {
  const { input } = existingVitestFixture(t);
  input.fix_back_existing_vitest = null;
  assert.throws(() => prepareReviewInput(input), /proof must be non-null/u);
  input.fix_back_red = null;
  assert.throws(() => prepareReviewInput(input), /cannot combine/u);
  delete input.fix_back_red;
  input.fix_back_biome = null;
  assert.throws(() => prepareReviewInput(input), /cannot combine/u);
});

test('migration receipt proof cannot fall back to another proof or select its own authority', (t) => {
  const { input } = existingVitestFixture(t);
  input.fix_back_migration_receipt = null;
  assert.throws(() => prepareReviewInput(input), /migration receipt proof must be non-null/u);
  input.fix_back_migration_receipt = { capture_id: 'a' };
  input.fix_back_existing_vitest = input.diff;
  assert.throws(() => prepareReviewInput(input), /cannot combine/u);
});

function migrationReceiptFixture(t, reversedBlockers = false, privateArtifacts = false) {
  // This fixture manufactures lead-owned artifacts. A developer's umask
  // (e.g. 0002) must not make its supposed trusted evidence group-writable.
  const mask = process.umask(0o077);
  t.after(() => { process.umask(mask); });
  const value = fixture(t, privateArtifacts);
  useFixtureProcessTable(t, value.root);
  const { input, store } = value;
  const root = realpathSync(value.root);
  const pair = ['docs/migration-receipt.md', 'docs/migration-receipt.ko.md'];
  mkdirSync(join(root, 'docs'));
  for (const path of pair) writeFileSync(join(root, path), 'Historical failure preserved; rerun pending.\n');
  git(root, 'add', ...pair);
  git(root, 'commit', '-qm', 'prior receipt');
  const previous = git(root, 'rev-parse', 'HEAD');
  const paths = [...pair, 'source.mjs'].sort();
  const command = 'node focused check';
  const contract = createPreflight({ ...input.contract, scope: paths, predicted_files: paths,
    acceptance: ['Preserve historical records', 'Fixture contract: ' + 'x'.repeat(20_000)] });
  const policy = evaluatePreflight(contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: paths }).policy;
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  Object.assign(input, { contract, policy, changed_paths: paths });
  const update = (head, mode, prefix) => {
    git(input.checkout, 'checkout', '--quiet', '--detach', head);
    Object.assign(input, { head_sha: head, implementation: { mode, previous_head_sha: mode === 'fix-back' ? previous : value.base,
      head_sha: head, contract_sha256: contract.sha256 } });
    input.diff = store(`${prefix}.diff`, execFileSync('git', ['diff', '--binary', '--full-index',
      '--no-renames', value.baseHead, head], { cwd: root, encoding: 'utf8' }));
    input.observation = store(`${prefix}-plan.json`, { issue: 42, decision: { action: 'review' }, obs: {
      preflight: contract, preflightPolicy: policy, issueSha256: input.issue_sha256,
      headSha: head, baseSha: value.base, changedFiles: paths,
    } });
    input.evidence = [{ command, receipt: store(`${prefix}-receipt.json`, {
      ...value.receipt, command, head_sha: head, tree_sha: git(root, 'rev-parse', `${head}^{tree}`),
      contract_sha256: contract.sha256, stdout: store(`${prefix}.stdout`, 'fixture output\n'),
      stderr: store(`${prefix}.stderr`, ''),
    }) }];
  };
  update(previous, 'implement', 'prior');
  const transfer = prepareReviewTransfer(input);
  assert.equal(transfer.kind, 'review-transfer');
  const file = (name, data) => {
    const path = join(realpathSync(input.artifact_root), name);
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
    return path;
  };
  const prepared = file('prior-prepared.json', transfer);
  const grant = hash(readFileSync(prepared));
  const { parent, native_root, native, sessions } = nativeReviewFixture(input, transfer, grant);
  const blocker = { reviewer: 'contract', signature: 'receipt:stale', evidence: 'Historical status stale',
    fix_back_eligible: true, status: 'unresolved' };
  const codeBlocker = { ...blocker, reviewer: 'code', signature: 'receipt:content' };
  const reviews = transfer.reviewers.map(({ reviewer, dispatch }) => ({
    reviewer, agent: dispatch.subagent_type, reviewed_head_sha: previous, preflight_sha256: policy.sha256,
    verdict_signal: reviewer === 'contract' || (reversedBlockers && reviewer === 'code') ? 'BLOCK' : 'PASS',
    blockers: reviewer === 'contract' ? [blocker] : reversedBlockers && reviewer === 'code' ? [codeBlocker] : [],
    evidence: [{ acceptance: 'fixture', locations: [`${pair[0]}:1`] }], observations: [],
  }));
  const reviewers = sessions(reviews);
  const aggregate = file('prior-aggregate.json', { head_sha: previous, preflight_sha256: policy.sha256,
    active_axes: policy.active_axes, reviews: reversedBlockers ? reviews.slice().reverse() : reviews });
  git(root, 'checkout', '-q', 'main');
  const worktree = '.worktrees/issue-42';
  const candidate = join(root, worktree);
  git(root, 'worktree', 'add', '--quiet', candidate, 'issue-42');
  const assignmentInput = { version: 1, lane_id: 'fixture-lane', issue_number: 42,
    issue_url: 'https://example.invalid/issues/42', issue_title: 'Fixture migration',
    base_branch: 'main', branch: 'issue-42', worktree, starting_head_sha: previous,
    preflight_sha256: contract.sha256, mode: 'fix-back', existing_pr: null,
    blockers: reversedBlockers ? [codeBlocker, blocker] : [blocker], fix_back_attempt: 1 };
  const wrapper = { version: 1, stage: 'implement', root, accepted_contract_path: input.accepted_contract_path,
    contract, input: assignmentInput };
  // This fixture reconstructs a historical unregistered migration receipt,
  // not a fresh dispatch. Its original admission is still checked below.
  const preparedAssignment = spawnSync(process.execPath, [modulePath, 'implement-inspect',
    file('assignment-input.json', wrapper)], { encoding: 'utf8' });
  assert.equal(preparedAssignment.status, 0, preparedAssignment.stderr);
  const assignment = file('assignment.json', JSON.parse(preparedAssignment.stdout));
  for (const path of pair) writeFileSync(join(candidate, path),
    `Historical failure preserved; later rerun separate.\nDelivery head: ${previous}\n`);
  git(candidate, 'add', ...pair);
  git(candidate, 'commit', '-qm', 'correct historical receipt');
  const head = git(candidate, 'rev-parse', 'HEAD');
  const result = { version: 1, result: 'completed', mode: 'fix-back', lane_id: assignmentInput.lane_id,
    issue_number: 42, branch: 'issue-42', worktree, pr: null, preflight_sha256: contract.sha256,
    previous_head_sha: previous, head_sha: head, commit_sha: head, changed_files: pair.slice().sort(),
    verification: [{ command, status: 'passed' }], fix_back_result: 'remediated',
    addressed_blockers: assignmentInput.blockers.map((entry) => ({ ...entry, status: 'remediated' })), remaining_blockers: [] };
  const resultWrapper = { ...wrapper, stage: 'implement-result', result };
  const admitted = preparation.prepareImplementResult(resultWrapper);
  assert.equal(admitted.status, 'accepted', JSON.stringify(admitted));
  const fix_back = { assignment, wrapper: file('result.json', resultWrapper), admission: file('admission.json', admitted),
    native: native('st_20', 'fluo-issue-implementer', result, [
      { message: { role: 'assistant', content: [{ type: 'toolCall', id: 'assignment-read', name: 'read',
        arguments: { path: assignment, offset: 1 } }] } },
      { message: { role: 'toolResult', toolCallId: 'assignment-read', isError: false,
        content: [{ type: 'text', text: readFileSync(assignment, 'utf8') }] } },
    ]) };
  update(head, 'fix-back', 'current');

  // Synthetic collector records belong to this isolated test only.
  const capture_id = '11111111-1111-4111-8111-111111111111';
  const evidence_parent = realpathSync(input.artifact_root);
  const captureRoot = join(evidence_parent, capture_id);
  mkdirSync(captureRoot);
  const captureStore = (path, data) => {
    const bytes = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
    writeFileSync(join(captureRoot, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const identity = { repository: realpathSync(join(root, '.git')), checkout: candidate,
    base: value.base, head, tree: git(candidate, 'rev-parse', 'HEAD^{tree}') };
  const image_id = `sha256:${'1'.repeat(64)}`;
  const image_key = migrationEnvironmentRecipe().key;
  const actual = { platform: 'linux', arch: 'arm64', version: 'v24.21.0',
    executable: '/opt/node/24.21.0/bin/node', PATH: '/opt/node/24.21.0/bin:/opt/pnpm/bin:/usr/bin',
    pnpm: '10.4.1', npm: '11.19.0', CI: '1', NODE_OPTIONS: null };
  const producer = { path: '/fixture/trusted-producer', sha256: '3'.repeat(64), head: value.base };
  const binding = { version: 1, capture_id, identity, lane_id: 'fixture-lane', issue: 42,
    contract_sha256: contract.sha256, producer, image_id, image_key, candidate_image_id: image_id };
  let sequence = 0;
  const captured = (argv, stdout) => {
    const id = ++sequence;
    return { argv, cwd: '/workspace/source', exit_code: 0, signal: null, duration_ms: 5,
      container_id: String(id).padStart(64, '0'), image_id, started_at: '2026-01-01T00:00:00Z',
      finished_at: '2026-01-01T00:00:01Z',
      stdout: captureStore(`${id}.stdout`, stdout), stderr: captureStore(`${id}.stderr`, '') };
  };
  const probe = () => captured(['git', 'rev-parse', 'HEAD', 'HEAD^{tree}'], `${head}\n${identity.tree}\n`);
  const status = () => captured(['git', 'status', '--porcelain=v1', '--untracked-files=all'], '');
  const receipt = captureStore('receipt.json', { ...binding, kind: 'migration-receipt-rerun', complete: true,
    fixture: false, candidate_image_id: image_id, actual,
    probes: [probe(), status(), captured(runtimeProbeArgv, JSON.stringify(actual)), probe(), status()],
    commands: migrationCommands(value.base, head).map(({ command, argv }) => ({ command, ...captured(argv, '') })) });
  const observation = captureStore('observation.json', { ...binding, receipt });
  const authority = { lane_id: 'fixture-lane', parent_session_id: parent, native_root, approved_pair: pair,
    approved_delta_sha256: hash(execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames', previous, head], { cwd: root })),
    unavailable: ['Original execution environment unavailable'],
    claims: { preserved: [{ en: 'Historical failure preserved', ko: 'Historical failure preserved' }],
      delivery: { head_sha: previous, en: `Delivery head: ${previous}`, ko: `Delivery head: ${previous}` },
      rerun_scope: { en: 'later rerun separate', ko: 'later rerun separate' } },
    capture: { ...binding, evidence_parent, receipt, observation },
    original: { prepared, aggregate, reviewers }, fix_back,
    current: { artifact_root: input.artifact_root, accepted_contract: realpathSync(input.accepted_contract_path),
      observation: input.observation, evidence: input.evidence } };
  const authorityPath = file('authority.json', authority);
  const old = process.env.FLUO_MIGRATION_RECEIPT_AUTHORITY;
  t.after(() => { if (old === undefined) delete process.env.FLUO_MIGRATION_RECEIPT_AUTHORITY;
    else process.env.FLUO_MIGRATION_RECEIPT_AUTHORITY = old; });
  process.env.FLUO_MIGRATION_RECEIPT_AUTHORITY = authorityPath;
  input.fix_back_migration_receipt = { capture_id };
  return { input, previous, head, identity, pair, captureRoot, captureStore, evidence_parent,
    binding, receipt, observation, aggregate, authority, authorityPath, reviewers };
}

function nativeReviewFixture(input, transfer, grant) {
  const manifest = JSON.parse(readFileSync(join(input.artifact_root, transfer.transfer.manifest.path)));
  const pageRefs = [transfer.transfer.manifest, ...manifest.units.map(({ reference }) => reference)];
  const parent = 'fixture-parent';
  const native_root = join(realpathSync(input.artifact_root), 'native');
  mkdirSync(join(native_root, 'tasks'), { recursive: true });
  const native = (id, agent, result, calls) => {
    const text = JSON.stringify(result);
    const directory = join(native_root, 'children', id, 'sessions', id);
    mkdirSync(directory, { recursive: true });
    const task = join(native_root, 'tasks', `${id}.json`);
    const session = join(directory, `fixture_${id}-session.jsonl`);
    writeFileSync(task, JSON.stringify({ task_id: id, status: 'completed', agent_type: agent,
      parent_session_id: parent, root_session_id: parent, child_session_id: `${id}-session`, final_response: text }));
    writeFileSync(session, [
      { type: 'session', id: `${id}-session`, spawnedBy: { taskId: id, parentSessionId: parent, rootSessionId: parent } },
      ...calls, { message: { role: 'assistant', content: [{ type: 'text', text }] } },
    ].map((entry) => JSON.stringify(entry)).join('\n'));
    return { task, session };
  };
  const sessions = reviews => reviews.map((review, index) => native(`st_1${index}`, review.agent, review,
    pageRefs.flatMap((reference, page) => {
      const id = `page-${page}`;
      return [{ message: { role: 'assistant', content: [{ type: 'toolCall', id,
        name: 'mcp_fluo_review_read_page', arguments: { grant, index: page === 0 ? null : page - 1 } }] } },
      { message: { role: 'toolResult', toolCallId: id, isError: false,
        content: [{ type: 'text', text: readFileSync(join(input.artifact_root, reference.path), 'utf8') }] } }];
    })));
  return { parent, native_root, native, sessions };
}

function deliveryBoundaryFixture(t, privateArtifacts = false) {
  const { input, authority, previous, reviewers, aggregate } = migrationReceiptFixture(t, false, privateArtifacts);
  const root = realpathSync(input.root);
  const fact = JSON.parse(readFileSync(aggregate));
  const bytes = readFileSync(join(root, '.omo/review-delivery/42', `${previous}-${input.policy.sha256}.json`));
  const grant = hash(bytes);
  const oldGrant = hash(readFileSync(authority.original.prepared));
  const directory = join(root, '.omo/review-read-grants');
  mkdirSync(directory);
  writeFileSync(join(directory, grant), bytes);
  const records = reviewers.map((record, index) => {
    writeFileSync(record.session, readFileSync(record.session, 'utf8').replaceAll(oldGrant, grant));
    return { reviewer: fact.reviews[index].reviewer, ...record };
  });
  const observation = { headSha: previous, preflight: input.contract, preflightPolicy: input.policy };
  const path = join(root, '.omo/authority.json');
  const assignments = { grant, parent_session_id: authority.parent_session_id, native_root: authority.native_root,
    reviewers: records };
  const check = () => preparation.verifyReviewerDelivery(root, 42, observation, fact, path);
  writeFileSync(path, JSON.stringify(assignments), { mode: 0o600 });
  return { input, root, fact, grant, directory, records, path, assignments, check, observation };
}

test('review resume: native read replaces one axis alongside retained MCP siblings without bypassing grant checks', t => {
  const { root, grant, records, check, observation, path, directory } = deliveryBoundaryFixture(t, true);
  const reader = join(dirname(modulePath), 'review-read-files.mjs');
  const files = JSON.parse(execFileSync(process.execPath, [reader, grant], { cwd: root }));
  const session = records[1].session;
  const original = readFileSync(session, 'utf8').split('\n');
  const pages = Array.from({ length: files.count }, (_, index) => {
    const path = join(files.directory, `${index}.txt`);
    const id = `file-${index}`;
    return [
      { message: { role: 'assistant', content: [{ type: 'toolCall', id, name: 'read', arguments: { path, offset: 1, limit: 2000 } }] } },
      { message: { role: 'toolResult', toolCallId: id, toolName: 'read', isError: false,
        content: [{ type: 'text', text: readFileSync(path, 'utf8') }] } },
    ].map(row => JSON.stringify(row));
  });
  const deliver = rows => writeFileSync(session, [original[0], ...rows.flat(), original.at(-1)].join('\n'));

  deliver(pages.slice(0, -1));
  assert.deepEqual(preparation.pendingReviewAxes(root, 42, observation, path).pending.map(p => p.reviewer), [records[1].reviewer]);
  assertPreparationBlock(check, /incomplete native review delivery/);
  deliver(pages);
  assert.doesNotThrow(check);
  unlinkSync(join(directory, grant));
  assertPreparationBlock(check, /review delivery/);
});

test('review resume: only incomplete native delivery is selected and no partial verdict is admitted', t => {
  const { root, observation, path, records, check } = deliveryBoundaryFixture(t);
  const inspect = () => preparation.pendingReviewAxes(root, 42, observation, path);
  assert.deepEqual(inspect().pending, []);
  const assembled = inspect().submission;
  assert.deepEqual(assembled.reviews.map(r => r.reviewer), records.map(r => r.reviewer));
  preparation.verifyReviewerDelivery(root, 42, observation, assembled, path);
  assert.equal(preparation.pendingReviewAxes(root, 42, { ...observation, facts: {
    'review-readiness': { head: observation.headSha, value: { active: true, sequence: 42, policy_sha256: observation.preflightPolicy.sha256 } },
  } }, path).submission, null);
  const lines = readFileSync(records[1].session, 'utf8').split('\n');
  writeFileSync(records[1].session, [...lines.slice(0, 5), lines.at(-1)].join('\n'));
  const { retained, pending, submission } = inspect();
  assert.equal(submission, null);
  assert.deepEqual(retained, [records[0].reviewer, records[2].reviewer]);
  assert.deepEqual(pending.map(item => item.reviewer), [records[1].reviewer]);
  assertPreparationBlock(check, /incomplete native review delivery/);
});

test('#4502: partial reviewer delivery cannot stand in for a complete sibling; only that axis needs a fresh return', t => {
  const { records, path, assignments, check, directory, grant } = deliveryBoundaryFixture(t);
  assert.doesNotThrow(check);
  const lines = readFileSync(records[1].session, 'utf8').split('\n');
  writeFileSync(records[1].session, [...lines.slice(0, 5), lines.at(-1)].join('\n'));
  assertPreparationBlock(check, /incomplete native review delivery/);
  writeFileSync(path, JSON.stringify({ ...assignments, reviewers: [records[0], records[0], records[2]] }));
  assertPreparationBlock(check, /duplicate/);
  writeFileSync(path, JSON.stringify(assignments));
  writeFileSync(records[1].session, lines.join('\n'));
  assert.doesNotThrow(check);
  unlinkSync(join(directory, grant));
  assertPreparationBlock(check, /review delivery/);
});

test('review resume: stale or malformed native verdict -> only that axis is pending', t => {
  const { records, fact, root, observation, path } = deliveryBoundaryFixture(t);
  const selected = records[1];
  const task = JSON.parse(readFileSync(selected.task, 'utf8'));
  const events = readFileSync(selected.session, 'utf8').split('\n').map(line => JSON.parse(line));
  const inspect = () => preparation.pendingReviewAxes(root, 42, observation, path);
  assert.deepEqual(inspect().pending, []);
  for (const change of [
    { reviewed_head_sha: '0'.repeat(40) },
    { preflight_sha256: '0'.repeat(64) },
    { verdict_signal: 'BLOCK', blockers: [] },
  ]) {
    const response = JSON.stringify({ ...fact.reviews[1], ...change });
    writeFileSync(selected.task, JSON.stringify({ ...task, final_response: response }));
    events.at(-1).message.content[0].text = response;
    writeFileSync(selected.session, events.map(event => JSON.stringify(event)).join('\n'));
    const result = inspect();
    assert.deepEqual(result.pending.map(axis => axis.reviewer), [selected.reviewer]);
    assert.deepEqual(result.retained, records.filter(record => record !== selected).map(record => record.reviewer));
  }
});

test('4502 native verdict parsing preserves complete responses', t => {
  const { records, fact, check } = deliveryBoundaryFixture(t);
  assert.doesNotThrow(check);
  const selected = records[1];
  const task = JSON.parse(readFileSync(selected.task, 'utf8'));
  const events = readFileSync(selected.session, 'utf8').split('\n').map(line => JSON.parse(line));
  const original = fact.reviews[1];
  const response = text => {
    writeFileSync(selected.task, JSON.stringify({ ...task, final_response: text }));
    events.at(-1).message.content[0].text = text;
    writeFileSync(selected.session, events.map(entry => JSON.stringify(entry)).join('\n'));
  };
  fact.reviews[1] = { ...original, observations: ['Documentation quotes ```json {} ``` without changing this verdict.'] };
  response(JSON.stringify(fact.reviews[1]));
  assert.doesNotThrow(check);
  fact.reviews[1] = original;
  response('```json\n' + JSON.stringify(original) + '\n```');
  assert.doesNotThrow(check);
  for (const text of [
    'Earlier example:\n```json\n' + JSON.stringify(original) + '\n```\nWithdrawn: the final conclusion is BLOCK.',
    '```json\n' + JSON.stringify(original) + '\n```\n```json\n'
      + JSON.stringify({ ...original, verdict_signal: 'BLOCK' }) + '\n```',
  ]) {
    response(text);
    assertPreparationBlock(check, /native|review delivery/);
  }
});

test('4502 native authority preserves completed axes across lead sessions', t => {
  const { records, path, assignments, check } = deliveryBoundaryFixture(t);
  assert.doesNotThrow(check);
  const original = records[1];
  const task = JSON.parse(readFileSync(original.task, 'utf8'));
  const events = readFileSync(original.session, 'utf8').split('\n').map(line => JSON.parse(line));
  const parent = 'replacement-lead-session';
  const id = 'st_30';
  const child = `${id}-session`;
  const directory = join(assignments.native_root, 'children', id, 'sessions', id);
  mkdirSync(directory, { recursive: true });
  const replacement = { reviewer: original.reviewer, parent_session_id: parent,
    task: join(assignments.native_root, 'tasks', `${id}.json`),
    session: join(directory, `fixture_${child}.jsonl`) };
  writeFileSync(replacement.task, JSON.stringify({ ...task, task_id: id, parent_session_id: parent,
    root_session_id: parent, child_session_id: child }));
  events[0] = { ...events[0], id: child,
    spawnedBy: { ...events[0].spawnedBy, taskId: id, parentSessionId: parent, rootSessionId: parent } };
  writeFileSync(replacement.session, events.map(entry => JSON.stringify(entry)).join('\n'));
  const resumed = { ...assignments, reviewers: [records[0], replacement, records[2]] };
  writeFileSync(path, JSON.stringify(resumed));
  assert.doesNotThrow(check);
  writeFileSync(path, JSON.stringify({ ...resumed, reviewers: [records[0],
    { ...replacement, parent_session_id: assignments.parent_session_id }, records[2]] }));
  assertPreparationBlock(check, /native task\/session identity mismatch/);
  writeFileSync(path, JSON.stringify(resumed));
  const partial = [...events.slice(0, 5), events.at(-1)];
  writeFileSync(replacement.session, partial.map(entry => JSON.stringify(entry)).join('\n'));
  assertPreparationBlock(check, /incomplete native review delivery/);
});

test('4502 delivery retention failures are typed and preserve owned files', t => {
  const { input } = migrationReceiptFixture(t);
  const root = realpathSync(input.root);
  assert.doesNotThrow(() => prepareReviewTransfer(input));
  const directory = join(root, '.omo/review-delivery/42');
  const path = join(directory, `${input.head_sha}-${input.policy.sha256}.json`);
  const before = readFileSync(path);
  const neighbor = `${path}.other`;
  writeFileSync(neighbor, 'independent pending binding');
  const names = readdirSync(directory).sort();
  const originalRename = fs.renameSync;
  t.after(() => { fs.renameSync = originalRename; syncBuiltinESMExports(); });
  fs.renameSync = (source, target) => {
    if (target === path) throw Object.assign(new Error('fixture retention rename EACCES'), { code: 'EACCES' });
    return originalRename(source, target);
  };
  syncBuiltinESMExports();
  assertPreparationBlock(() => prepareReviewTransfer(input), /fixture retention rename EACCES/);
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(directory).sort(), names);
  assert.equal(readFileSync(neighbor, 'utf8'), 'independent pending binding');
});

test('migration receipt: ordered native delivery rejects reordered authenticated pages', (t) => {
  const { input, reviewers } = migrationReceiptFixture(t);
  const session = reviewers[0].session;
  const events = readFileSync(session, 'utf8').split('\n');
  const reordered = [...events.slice(0, 3), ...events.slice(5, 7), ...events.slice(3, 5), ...events.slice(7)];
  writeFileSync(session, reordered.join('\n'));
  assert.throws(() => prepareReviewInput(input), /native review page order/u);
});

test('migration receipt: canonical blockers admit harmless reviewer and assignment order', (t) => {
  const { input } = migrationReceiptFixture(t, true);
  assert.doesNotThrow(() => prepareReviewInput(input));
});

test('migration receipt: ordered native delivery rejects duplicate authenticated pages', (t) => {
  const { input, reviewers } = migrationReceiptFixture(t);
  const session = reviewers[0].session;
  const events = readFileSync(session, 'utf8').split('\n');
  writeFileSync(session, [...events.slice(0, 5), ...events.slice(3, 5), ...events.slice(5)].join('\n'));
  assert.throws(() => prepareReviewInput(input), /native review page order/u);
});

test('migration receipt: synthetic authority records exercise exact-head review admission, never runtime approval', (t) => {
  const { input, previous, head, identity, pair, captureRoot, captureStore, evidence_parent,
    binding, receipt, observation, aggregate, authority, authorityPath } = migrationReceiptFixture(t);
  const admittedReview = prepareReviewInput(input);
  assert.ok(admittedReview.reviewers.every(({ input }) => input.fix_back_migration_receipt.kind === 'migration-receipt'));
  assert.equal(admittedReview.common.fix_back_migration_receipt.original_delivery.head_sha, previous);
  const reject = (pattern) => assert.throws(() => prepareReviewInput(input),
    (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false && pattern.test(error.message));
  input.fix_back_migration_receipt.root = evidence_parent;
  reject(/invalid capture request/);
  delete input.fix_back_migration_receipt.root;
  writeFileSync(join(captureRoot, '1.stdout'), 'altered fixture bytes');
  reject(/artifact bytes changed/);
  writeFileSync(join(captureRoot, '1.stdout'), `${head}\n${identity.tree}\n`);
  const originalCapture = readFileSync(join(captureRoot, 'receipt.json'));
  const originalObservation = readFileSync(join(captureRoot, 'observation.json'));
  for (const [change, expected] of [
    [(receipt) => { receipt.complete = false; }, /incomplete, fixture/],
    [(receipt) => { receipt.commands[0].argv = ['git', 'status']; }, /substituted command/],
    [(receipt) => { receipt.commands[1].container_id = receipt.commands[0].container_id; }, /incomplete command/],
    [(receipt) => { receipt.commands[1].stderr = receipt.commands[0].stderr; }, /duplicate raw stream/],
    [(receipt) => { receipt.commands[0].exit_code = 1; }, /incomplete command/],
    [(receipt) => { receipt.fixture = true; }, /fixture/],
  ]) {
    const modified = JSON.parse(originalCapture);
    change(modified);
    authority.capture.receipt = captureStore('receipt.json', modified);
    authority.capture.observation = captureStore('observation.json', { ...binding, receipt: authority.capture.receipt });
    writeFileSync(authorityPath, JSON.stringify(authority));
    reject(expected);
  }
  writeFileSync(join(captureRoot, 'receipt.json'), originalCapture);
  writeFileSync(join(captureRoot, 'observation.json'), originalObservation);
  Object.assign(authority.capture, { receipt, observation });
  writeFileSync(authorityPath, JSON.stringify(authority));
  const originalAggregate = readFileSync(aggregate);
  const alteredAggregate = JSON.parse(originalAggregate);
  alteredAggregate.reviews[0].observations = ['Different fixture return'];
  writeFileSync(aggregate, JSON.stringify(alteredAggregate));
  reject(/review aggregate differs from native return/);
  writeFileSync(aggregate, originalAggregate);
  const originalRequired = input.required_checks;
  const originalEvidence = input.evidence;
  input.required_checks = [];
  input.evidence = [];
  reject(/missing required focused evidence inventory/);
  Object.assign(input, { required_checks: originalRequired, evidence: originalEvidence });
  const originalPair = authority.approved_pair;
  authority.approved_pair = [pair[0]];
  writeFileSync(authorityPath, JSON.stringify(authority));
  reject(/missing approved locale pair/);
  authority.approved_pair = originalPair;
  authority.claims.preserved.push({ en: 'unavailable assertion', ko: 'unavailable assertion' });
  writeFileSync(authorityPath, JSON.stringify(authority));
  reject(/locale historical claims differ/);
  authority.claims.preserved.pop();
  authority.approved_delta_sha256 = '0'.repeat(64);
  writeFileSync(authorityPath, JSON.stringify(authority));
  reject(/unapproved historical correction/);
});

test('test-assumption Vitest: actual missing workspace directory -> changed test proof and review replay', (t) => {
  const value = existingVitestFixture(t, 'test-assumption');
  const { capture, input, store, fullFileCommand } = value;
  const result = captureExistingVitest(value);
  assert.equal(result.status, 0, result.stderr);
  const { proof } = JSON.parse(result.stdout);
  input.fix_back_test_assumption_vitest = { ...proof, path: `comparison/${proof.path}` };
  captureFixtureFrozenInstall(value);
  assert.throws(() => prepareReviewInput(input), /missing approved full-file suite focused receipt/u);
  const argv = fullFileCommand.split(' ');
  const cwd = realpathSync(input.checkout);
  const started = performance.now();
  const suite = spawnSync(argv[0], argv.slice(1), { cwd, timeout: 30_000 });
  assert.ifError(suite.error);
  assert.equal(suite.status, 0, suite.stdout.toString() + suite.stderr.toString());
  const stream = (path, bytes) => {
    writeFileSync(join(input.artifact_root, path), bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const fullCheck = { command: fullFileCommand, receipt: store('full-file-suite.json', {
    ...value.receipt, command: fullFileCommand, argv, cwd,
    head_sha: input.head_sha, tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'),
    contract_sha256: input.contract.sha256, duration_ms: performance.now() - started,
    stdout: stream('full-file.stdout', suite.stdout), stderr: stream('full-file.stderr', suite.stderr),
  }) };
  input.required_checks.push(fullFileCommand);
  input.evidence.push(fullCheck);
  git(cwd, 'update-index', '--assume-unchanged', capture.selections[0].file);
  assert.throws(() => prepareReviewInput(input), /full-file suite requires a clean exact-head checkout/u);
  git(cwd, 'update-index', '--no-assume-unchanged', capture.selections[0].file);
  const prepared = prepareReviewInput(input);
  const evidence = prepared.common.fix_back_test_assumption_vitest;
  assert.equal(evidence.receipt.evidence_scope.proves, 'changed-test-missing-directory-assumption-only');
  assert.notEqual(evidence.receipt.tests[0].blob_sha, evidence.receipt.corrected_tests[0].blob_sha);
  assert.deepEqual(evidence.full_file_suite, fullCheck);
  assert.deepEqual([evidence.receipt.pairs[0].red.exit_code, evidence.receipt.pairs[0].green.exit_code], [1, 0]);
  assert.notEqual(evidence.receipt.pairs[0].red.run_id, evidence.replay.receipt.pairs[0].red.run_id);
  assert.ok(prepared.reviewers.every(({ input: common }) => common.fix_back_test_assumption_vitest === evidence));
  assert.equal(git(capture.previous_checkout, 'status', '--porcelain'), '');
  assert.equal(git(capture.checkout, 'status', '--porcelain'), '');
  const report = JSON.parse(readFileSync(join(capture.artifact_root, evidence.receipt.pairs[0].red.test_results.path)));
  const [error] = report.tests.find((entry) => entry.state === 'failed').errors;
  assert.deepEqual([error.code, error.syscall, error.path, error.body], ['ENOENT', 'scandir', 'apps', true]);
  const correction = join(capture.artifact_root, evidence.receipt.correction.path);
  chmodSync(correction, 0o644);
  writeFileSync(correction, 'not the committed correction');
  assert.throws(() => prepareReviewInput(input), /truncated artifact|artifact digest mismatch/u);
  input.fix_back_existing_vitest = input.fix_back_test_assumption_vitest;
  assert.throws(() => prepareReviewInput(input), /cannot combine/u);
});

for (const [scenario, expected] of [
  ['test-assumption-mixed', /exactly one modified test file/u],
  ['test-assumption-wrong-directory', /test-body missing-directory scandir/u],
  ['test-assumption-existing-directory', /absent committed\/local directory/u],
  ['test-assumption-wrong-line', /test-body missing-directory scandir/u],
  ['test-assumption-old-green', /unexpected exit=0/u],
  ['test-assumption-new-fails', /0-green: unexpected exit=1/u],
  ['test-assumption-setup-error', /missing private reporter completion|incomplete or unsuccessful real Vitest report|module, setup or suite hook failure/u],
  ['test-assumption-no-test', /unexpected exit|unrelated, multiple or incomplete test results/u],
  ['test-assumption-existing-route', /selected committed test bytes changed/u],
]) {
  test(`test-assumption Vitest: ${scenario} -> no proof`, (t) => {
    const value = existingVitestFixture(t, scenario);
    const { capture } = value;
    if (scenario === 'test-assumption-wrong-directory') capture.selections[0].missing_directory = 'other';
    if (scenario === 'test-assumption-existing-directory') capture.selections[0].missing_directory = 'packages';
    if (scenario === 'test-assumption-wrong-line') capture.selections[0].line = 2;
    if (scenario === 'test-assumption-no-test') capture.selections[0].test = 'absent';
    if (scenario === 'test-assumption-existing-route') {
      capture.stage = 'fix-back-existing-vitest';
      delete capture.selections[0].missing_directory;
    }
    const result = captureExistingVitest(value);
    assert.equal(result.status, 1, result.stderr);
    const blocked = JSON.parse(result.stderr);
    assert.equal(blocked.kind, 'input-preparation');
    assert.equal(blocked.fix_back_eligible, false);
    assert.match(blocked.error, expected);
    assert.equal(existsSync(join(capture.artifact_root, 'receipt.json')), false);
  });
}

function biomeFixFixture(t, { previousClean = false, correctedDirty = false, mixedDelta = false } = {}) {
  const value = fixture(t);
  const { root, input, store } = value;
  const file = 'example.test.mjs';
  const red = 'export const check = (values) => values.forEach((value) => String(value));\n';
  const green = 'export const check = (values) => values.forEach((value) => { String(value); });\n';
  writeFileSync(join(root, 'biome.json'), '{"linter":{"enabled":true,"rules":{"recommended":true}}}\n');
  writeFileSync(join(root, file), previousClean ? green : red);
  git(root, 'add', 'biome.json', file);
  git(root, 'commit', '-qm', 'lint baseline');
  const previous = git(root, 'rev-parse', 'HEAD');
  const previousCheckout = join(root, 'previous');
  git(root, 'worktree', 'add', '--quiet', '--detach', previousCheckout, previous);
  writeFileSync(join(root, file), previousClean ? `${green}\n` : correctedDirty ? `${red}\n` : green);
  git(root, 'add', file);
  if (mixedDelta) {
    writeFileSync(join(root, 'source.mjs'), 'export const value = 3;\n');
    git(root, 'add', 'source.mjs');
  }
  git(root, 'commit', '-qm', 'lint correction');
  const head = git(root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '--quiet', '--detach', head);
  const command = 'pnpm lint';
  const changed = ['biome.json', file, 'source.mjs'];
  const contract = createPreflight({ ...input.contract, scope: changed, predicted_files: changed, validation: [command] });
  const policy = evaluatePreflight(contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: changed }).policy;
  writeFileSync(input.accepted_contract_path, JSON.stringify(contract));
  Object.assign(input, {
    contract, policy, head_sha: head, changed_paths: changed, required_checks: [command],
    implementation: { mode: 'fix-back', previous_head_sha: previous, head_sha: head, contract_sha256: contract.sha256 },
    observation: store('lint-plan.json', { issue: 42, decision: { action: 'review' }, obs: {
      preflight: contract, preflightPolicy: policy, issueSha256: input.issue_sha256,
      baseSha: value.base, headSha: head, changedFiles: changed,
    } }),
    diff: store('lint.diff', execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames',
      value.baseHead, head], { cwd: root, encoding: 'utf8' })),
    evidence: [{ command, receipt: store('lint-focused.json', { ...value.receipt, command,
      head_sha: head, tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'), contract_sha256: contract.sha256 }) }],
    fix_back_biome: { previous_checkout: previousCheckout,
      failure: { file, line: 1, rule: 'lint/suspicious/useIterableCallbackReturn' } },
  });
  return { ...value, previous, previousCheckout, head };
}

test('#4345 real Biome: previous rule error and clean corrected file -> shared exact-head proof', (t) => {
  const { input, root, previous, head } = biomeFixFixture(t);
  const prepared = prepareReviewInput(input);
  const proof = prepared.common.fix_back_biome;
  const correction = execFileSync('git', ['diff', '--binary', '--full-index', '--no-renames', previous, head], { cwd: root });

  assert.equal(proof.red.head_sha, previous);
  assert.equal(proof.green.head_sha, head);
  assert.equal(proof.red.config_sha256, proof.green.config_sha256);
  assert.equal(proof.red.exit_code, 1);
  assert.equal(proof.green.exit_code, 0);
  assert.equal(JSON.parse(proof.red.stdout).diagnostics[0].category, input.fix_back_biome.failure.rule);
  assert.deepEqual(JSON.parse(proof.green.stdout).diagnostics, []);
  assert.deepEqual(proof.correction, {
    patch: correction.toString('utf8'), bytes: correction.length, sha256: hash(correction),
  });
  assert.notEqual(proof.correction.sha256, prepared.common.diff.sha256);
  for (const { input: review } of prepared.reviewers) assert.deepEqual(review.fix_back_biome, proof);
});

for (const [label, options, adjust, pattern] of [
  ['unrelated diagnostic', {}, ({ input }) => { input.fix_back_biome.failure.line = 2; }, /reported rule and source location/u],
  ['stale previous checkout', {}, ({ input }) => { input.fix_back_biome.previous_checkout = input.checkout; }, /must be separate/u],
  ['dirty previous checkout', {}, ({ previousCheckout }) => { writeFileSync(join(previousCheckout, 'untracked.txt'), 'dirty'); }, /wrong or dirty checkout/u],
  ['caller-supplied output', {}, ({ input }) => { input.fix_back_biome.report = { diagnostics: [] }; }, /non-canonical keys/u],
  ['mixed assertion route', {}, ({ input }) => { input.fix_back_red = null; }, /cannot combine/u],
  ['passing baseline', { previousClean: true }, () => {}, /RED: unexpected Biome execution result/u],
  ['still-failing correction', { correctedDirty: true }, () => {}, /GREEN: unexpected Biome execution result/u],
  ['mixed committed delta', { mixedDelta: true }, () => {}, /exactly one modified authored test/u],
]) {
  test(`#4345 Biome fix-back: ${label} -> typed preparation block`, (t) => {
    const value = biomeFixFixture(t, options);
    adjust(value);

    assert.throws(() => prepareReviewInput(value.input),
      (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false && pattern.test(error.message));
  });
}

const metadataPath = '.changeset/readme-correction.md';
const metadataOwner = '@fluojs/core';
const patchMetadata = (frontmatter = `"${metadataOwner}": patch`) =>
  `---\n${frontmatter}\n---\n\nCorrect the documented behavior.\n`;
const readmePair = (root) => ({
  [`${root}/README.md`]: '# Corrected behavior\n',
  [`${root}/README.ko.md`]: '# 동작 설명 정정\n',
});
const publicManifest = { name: metadataOwner, publishConfig: { access: 'public' } };

function metadataFixture(t, options = {}) {
  const value = fixture(t);
  const { root, input, store } = value;
  const packageRoot = options.packageRoot ?? 'packages/core';
  const writeFiles = (files) => {
    for (const [path, contents] of Object.entries(files)) {
      if (contents === null) {
        rmSync(join(root, path));
      } else {
        mkdirSync(join(root, path, '..'), { recursive: true });
        if (typeof contents === 'string') writeFileSync(join(root, path), contents);
        else symlinkSync(contents.target, join(root, path));
      }
    }
    git(root, 'add', '-A', '--', ...Object.keys(files));
  };
  if (options.upstream) {
    git(root, 'checkout', '-q', 'main');
    writeFiles(options.upstream);
    git(root, 'commit', '-qm', 'upstream documentation');
    input.base_head_sha = git(root, 'rev-parse', 'HEAD');
    git(root, 'update-ref', 'refs/remotes/origin/main', input.base_head_sha);
    git(root, 'checkout', '-q', 'issue-42');
    git(root, 'merge', '--no-edit', '-q', 'main');
  }
  writeFiles({
    [`${packageRoot}/package.json`]: JSON.stringify(options.manifest ?? publicManifest),
    ...(options.readmes ?? readmePair(packageRoot)),
    ...options.prior,
  });
  git(root, 'commit', '-qm', 'previous implementation');
  const previous = git(root, 'rev-parse', 'HEAD');
  writeFiles(options.delta ?? { [metadataPath]: patchMetadata(options.frontmatter) });
  git(root, 'commit', '--allow-empty', '-qm', 'fix-back');
  const head = git(root, 'rev-parse', 'HEAD');
  git(input.checkout, 'checkout', '--detach', '-q', head);
  const tree = git(root, 'rev-parse', `${head}^{tree}`);
  const mergeBase = git(root, 'merge-base', input.base_head_sha, head);
  input.changed_paths = git(root, 'diff', '--name-only', '--no-renames', '-z', mergeBase, head)
    .split('\0').filter(Boolean);
  input.contract = createPreflight({ ...input.contract, scope: ['source.mjs', 'packages/', '.changeset/'],
    ...(options.outsideScope ? { non_scope: [metadataPath] } : {}),
    ...(options.large ? { acceptance: ['Keep the documented correction. '.repeat(1600)] } : {}) });
  input.policy = evaluatePreflight(input.contract, { issue: input.issue, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: options.outsideScope ? ['source.mjs'] : input.changed_paths }).policy;
  input.head_sha = head;
  input.implementation = { mode: 'fix-back', previous_head_sha: previous, head_sha: head,
    contract_sha256: input.contract.sha256 };
  input.diff = store('metadata.diff', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', mergeBase, head], { cwd: root, encoding: 'utf8' }));
  input.evidence[0].receipt = store('metadata-focused.json', { ...value.receipt,
    head_sha: head, tree_sha: tree, contract_sha256: input.contract.sha256 });
  writeFileSync(input.accepted_contract_path, JSON.stringify(input.contract));
  input.observation = store('metadata-plan.json', { issue: input.issue, decision: { action: 'review' }, obs: {
    preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: head, changedFiles: input.changed_paths,
  } });
  const prepared = { ...value, previous, head, tree, mergeBase, packageRoot };
  if (options.withPack) packFixture(prepared, 'core', ['README.md', 'README.ko.md']);
  return prepared;
}

const assertPreparationBlock = (run, diagnostic) => assert.throws(run,
  (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
    && diagnostic.test(error.message));

function packFixture(value, id, files, override = {}) {
  const { input, store, tree, head } = value;
  const argv = ['npm', 'pack', '--dry-run', '--ignore-scripts', '--json'];
  const command = 'cd packages/' + id + ' && ' + argv.join(' ');
  const inventory = [{ name: '@fluojs/' + id, files: ['package.json', ...files].map(path => ({ path, size: 1 })) }];
  const receipt = { ...value.receipt, command, argv, cwd: realpathSync(join(input.checkout, 'packages', id)),
    head_sha: head, tree_sha: tree, contract_sha256: input.contract.sha256,
    stdout: store(id + '.pack.json', inventory), ...override };
  input.required_checks.push(command);
  input.evidence.push({ command, receipt: store(id + '.pack-receipt.json', receipt) });
  return receipt;
}

test('#4284: public declarations and README changes require each correct package before dispatch', t => {
  const value = metadataFixture(t, { prior: {
    'packages/http/package.json': JSON.stringify({ ...publicManifest, name: '@fluojs/http',
      exports: { '.': { types: './dist/index.d.ts' } } }),
    'packages/http/src/index.ts': 'export type { Request } from "./request.js";',
    'packages/http/src/request.ts': 'export interface Request { url: string }',
    'packages/mock/package.json': JSON.stringify({ ...publicManifest, name: '@fluojs/mock', private: true }),
    'packages/mock/README.md': 'Private fixture',
  } });
  const { input } = value;
  assertPreparationBlock(() => prepareReviewInput(input), /packages\/core.*packages\/http/u);
  packFixture(value, 'core', ['README.md', 'README.ko.md']);
  assertPreparationBlock(() => prepareReviewInput(input), /packages\/http/u);
  packFixture(value, 'http', ['dist/index.d.ts']);
  const review = prepareReviewInput(input);
  for (const axis of review.reviewers) {
    assert.deepEqual(axis.input.readable_index.commands.slice(1).map(check => check.pack.name), ['@fluojs/core', '@fluojs/http']);
  }
});

test('#4284: stale bindings, wrong package cwd, missing files and non-dry-run commands are input blocks', t => {
  const value = metadataFixture(t);
  const { input, store } = value;
  const good = packFixture(value, 'core', ['README.md', 'README.ko.md']);
  for (const override of [{ head_sha: value.previous }, { tree_sha: value.head }, { cwd: input.checkout },
    { argv: ['npm', 'pack'] }, { signal: 'SIGINT' }, { complete: false }, { exit_code: 1 },
    { stdout: store('wrong-package.json', [{ name: '@fluojs/other', files: [] }]) },
    { stdout: store('missing-file.json', [{ name: metadataOwner, files: [{ path: 'package.json', size: 1 }] }]) },
    { stdout: { ...good.stdout, sha256: '0'.repeat(64) } }]) {
    input.evidence[1].receipt = store('bad-pack.json', { ...good, ...override });
    assertPreparationBlock(() => prepareReviewInput(input), /pack|focused/u);
  }
});

test('Changeset fix-back: verification BLOCK on missing release metadata -> Git proof without coverage', t => {
  const { root, input, previous, store } = metadataFixture(t, { withPack: true });
  const { policy, contract } = input;
  const review = buildReviewFact({ head_sha: previous, preflight_sha256: policy.sha256, active_axes: policy.active_axes,
    reviews: policy.active_axes.map(reviewer => ({
      reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: previous, preflight_sha256: policy.sha256,
      verdict_signal: reviewer === 'verification' ? 'BLOCK' : 'PASS',
      blockers: reviewer === 'verification' ? [{ reviewer, signature: 'missing-release-metadata',
        evidence: 'Expected a patch Changeset', status: 'unresolved', fix_back_eligible: true }] : [],
      observations: [], evidence: [{ acceptance: 'release intent', locations: ['packages/core/README.md:1'] }],
    })) }, previous, policy);
  const facts = { preflight: { value: contract }, review: { head: previous, value: review, accepted_at: new Date().toISOString() } };
  const plan = JSON.parse(readFileSync(join(input.artifact_root, input.observation.path)));
  Object.assign(plan.obs, { laneId: 'metadata', branch: 'issue-42', facts });
  input.observation = store('metadata-block.json', plan);
  mkdirSync(join(root, '.omo/lanes'));
  writeFileSync(join(root, '.omo/lanes/metadata.json'), JSON.stringify({ version: 4, lane_id: 'metadata',
    issues: { 42: { issue: 42, branch: 'issue-42', facts } } }));

  const prepared = prepareReviewTransfer(input);

  assert.equal(prepared.common.fix_back_release_metadata.changeset.path, metadataPath);
  assert.equal(prepared.common.fix_back_verification, undefined);
  preparation.verifyReviewerDelivery(realpathSync(root), 42, plan.obs, {}, null);
});

for (const large of [false, true]) {
  test(`#4294 Changeset fix-back: authored bilingual README pair -> identical Git evidence on all axes (${large ? 'transfer' : 'inline'})`, (t) => {
    const { root, input, previous, head, tree, mergeBase, packageRoot } = metadataFixture(t, { large, withPack: true });

    const delivery = prepareReviewTransfer(input);

    assert.equal(delivery.kind, large ? 'review-transfer' : 'review-input');
    const prepared = large ? readReviewTransfer(input.artifact_root, delivery.transfer) : delivery;
    const metadata = {
      version: 1, kind: 'release-metadata', issue: 42, contract_sha256: input.contract.sha256,
      previous_head_sha: previous, previous_tree_sha: git(root, 'rev-parse', `${previous}^{tree}`),
      head_sha: head, tree_sha: tree, previous_authored_merge_base_sha: mergeBase,
      changeset: { path: metadataPath, blob_sha: git(root, 'rev-parse', `${head}:${metadataPath}`),
        sha256: hash(patchMetadata()), bytes: Buffer.byteLength(patchMetadata()) },
      package: { name: metadataOwner, root: packageRoot }, intent: { lane: 'stable', bump: 'patch' },
    };
    assert.deepEqual(prepared.common.fix_back_release_metadata, metadata);
    assert.equal(Object.hasOwn(prepared.common, 'fix_back_red'), false);
    assert.deepEqual(prepared.reviewers.map(({ reviewer }) => reviewer), ['contract', 'code', 'verification']);
    for (const reviewer of prepared.reviewers) assert.deepEqual(reviewer.input.fix_back_release_metadata, metadata);
    assert.equal(prepared.common.readable_index.commands[0].status, 'passed');
    assert.deepEqual(prepared.common.changed_paths, input.changed_paths);
  });
}

for (const [scenario, options, diagnostic] of [
  ['missing Korean README', { readmes: { 'packages/core/README.md': '# English\n' } }, /README pair/u],
  ['nested README pair', { readmes: readmePair('packages/core/docs') }, /README pair/u],
  ['upstream-only README pair', { upstream: readmePair('packages/core'), readmes: {} }, /README pair/u],
  ['ambiguous README owners', { readmes: { ...readmePair('packages/core'), ...readmePair('packages/http') } }, /README pair/u],
  ['private manifest', { manifest: { ...publicManifest, private: true } }, /public package/u],
  ['wrong package', { frontmatter: '"@fluojs/http": patch' }, /patch intent/u],
  ['non-patch intent', { frontmatter: `"${metadataOwner}": minor` }, /patch intent/u],
  ['malformed frontmatter', { frontmatter: `"${metadataOwner}': patch` }, /patch intent/u],
  ['duplicate intent', { frontmatter: `"${metadataOwner}": patch\n"${metadataOwner}": patch` }, /patch intent/u],
  ['multiple intents', { frontmatter: `"${metadataOwner}": patch\n"@fluojs/http": patch` }, /patch intent/u],
  ['CLI feature mislabeled as patch', { packageRoot: 'packages/cli', manifest: { ...publicManifest, name: '@fluojs/cli' },
    readmes: { ...readmePair('packages/cli'), 'packages/cli/README.md': 'Run `fluo inspect`.\n' },
    delta: { [metadataPath]: '---\n"@fluojs/cli": patch\n---\n\nAdds `fluo inspect`.\n' } }, /public CLI feature additions classified as patch/u],
  ['outside approved scope', { outsideScope: true }, /scope-expansion/u],
  ['mixed runtime and metadata', { delta: { [metadataPath]: patchMetadata(), 'source.mjs': 'export const value = 3;\n' } }, /Changeset addition/u],
  ['multiple metadata files', { delta: { [metadataPath]: patchMetadata(), '.changeset/extra.md': patchMetadata() } }, /Changeset addition/u],
  ['existing metadata modified', { prior: { [metadataPath]: patchMetadata() },
    delta: { [metadataPath]: `${patchMetadata()}More detail.\n` } }, /Changeset addition/u],
  ['existing metadata renamed', { prior: { '.changeset/old.md': patchMetadata() },
    delta: { '.changeset/old.md': null, [metadataPath]: patchMetadata() } }, /Changeset addition/u],
  ['existing metadata deleted', { prior: { [metadataPath]: patchMetadata() }, delta: { [metadataPath]: null } }, /Changeset addition/u],
  ['empty delta', { prior: { [metadataPath]: patchMetadata() } }, /Changeset addition/u],
  ['Changesets README', { delta: { '.changeset/README.md': patchMetadata() } }, /Changeset addition/u],
  ['mixed-case Changesets README', { delta: { '.changeset/readME.md': patchMetadata() } }, /Changeset addition/u],
  ['hidden Changeset', { delta: { '.changeset/.readme-correction.md': patchMetadata() } }, /Changeset addition/u],
  ['uppercase Changeset extension', { delta: { '.changeset/readme-correction.MD': patchMetadata() } }, /Changeset addition/u],
  ['nested metadata', { delta: { '.changeset/nested/new.md': patchMetadata() } }, /Changeset addition/u],
  ['symlink metadata', { delta: { [metadataPath]: { target: '../source.mjs' } } }, /Changeset addition/u],
]) {
  test(`#4294 Changeset fix-back: ${scenario} -> non-fixable preparation block`, (t) => {
    const { input } = metadataFixture(t, options);

    assertPreparationBlock(() => prepareReviewInput(input), diagnostic);
  });
}

test('Changeset fix-back rejects an unquoted scoped YAML key', (t) => {
  const { input } = metadataFixture(t, { frontmatter: `${metadataOwner}: patch` });

  assert.throws(() => prepareReviewInput(input),
    (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
      && /invalid YAML in frontmatter/u.test(error.message));
});

for (const [scenario, change, diagnostic] of [
  ['null RED', ({ input }) => { input.fix_back_red = null; }, /fix-back RED/u],
  ['invalid RED receipt', ({ input, store }) => { input.fix_back_red = store('invalid-red.json', {}); }, /RED receipt/u],
  ['caller-supplied metadata', ({ input }) => { input.fix_back_release_metadata = { kind: 'release-metadata' }; }, /non-canonical keys/u],
  ['tampered authored diff', ({ input, store }) => { input.diff = store('tampered.diff', patchMetadata()); }, /complete merge-base-to-head/u],
  ['tampered previous head', ({ input, baseHead }) => { input.implementation.previous_head_sha = baseHead; }, /Changeset addition/u],
  ['tampered readable index', ({ input, store }) => { input.readable_index = store('bad-index.json', {}); }, /readable index/u],
]) {
  test(`#4294 Changeset fix-back: ${scenario} -> no reviewer dispatch`, (t) => {
    const value = metadataFixture(t, { withPack: true });
    change(value);

    assertPreparationBlock(() => prepareReviewInput(value.input), diagnostic);
  });
}

function cli(value, stage, input) {
  const path = join(value.input.artifact_root, `${stage}-input.json`);
  writeFileSync(path, JSON.stringify(input));
  return spawnSync(process.execPath, [modulePath, stage, path], {
    encoding: 'utf8', env: { ...process.env, ...value.env },
  });
}

function finalization(value) {
  const { sha256, ...contract_input } = value.input.contract;
  contract_input.validation_requirements = [{ validation: 'node focused check', kind: 'local',
    command: 'node focused check', prerequisites: { tools: [], artifacts: [] } }];
  return { version: 1, stage: 'finalize-preflight', root: value.root,
    footprint: { ...callerFootprint(value), sha256: '' }, contract_input };
}

test('#4129 preflight CLI: complete repository caller search -> authenticated dispatch and digest', (t) => {
  const value = fixture(t);
  const input = { version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) };

  const result = cli(value, 'preflight', input);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).footprint.caller_searches, input.footprint.caller_searches);
  assert.notEqual(JSON.parse(result.stdout).footprint.sha256, value.input.footprint.sha256);
});

for (const [name, mutate] of [
  ['missing', (f) => { delete f.caller_searches; }],
  ['empty', (f) => { f.caller_searches = []; }],
  ['duplicate', (f) => { f.caller_searches.push(structuredClone(f.caller_searches[0])); }],
  ['omitted-match', (f) => { f.caller_searches[0].matches = []; }],
  ['wrong-line', (f) => { f.caller_searches[0].matches[0].line = 2; }],
  ['wrong-text', (f) => { f.caller_searches[0].matches[0].text = 'other'; }],
  ['restricted-search', (f) => { f.caller_searches[0].command += ' source.mjs'; }],
  ['shell-injection', (f) => { f.caller_searches[0].command += '; touch injected'; }],
]) {
  test(`#4129 preflight CLI: ${name} caller search -> typed block without dispatch`, (t) => {
    const value = fixture(t);
    const footprint = callerFootprint(value);
    mutate(footprint);

    const result = cli(value, 'preflight', { version: 1, stage: 'preflight', root: value.root, footprint });

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
    assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  });
}

test('#4129 caller authentication: tooling callers and exit-one empty results -> complete pinned-base inventory', (t) => {
  const value = fixture(t);
  git(value.root, 'checkout', '-q', 'main');
  for (const path of ['tooling/ci/caller.mjs', 'tooling/governance/fixtures/caller.mjs']) {
    mkdirSync(join(value.root, path, '..'), { recursive: true });
    writeFileSync(join(value.root, path), 'value();\n');
    git(value.root, 'add', path);
  }
  git(value.root, 'commit', '-qm', 'tooling callers');
  const base = git(value.root, 'rev-parse', 'HEAD');
  const footprint = callerFootprint(value);
  footprint.base_sha = base;
  footprint.caller_searches[0].command = `git grep -n -w -F -e value ${base} --`;
  footprint.caller_searches[0].matches.push(
    { path: 'tooling/ci/caller.mjs', line: 1, text: 'value();' },
    { path: 'tooling/governance/fixtures/caller.mjs', line: 1, text: 'value();' });
  footprint.caller_searches.push({ symbol: 'absentSymbol', command: `git grep -n -w -F -e absentSymbol ${base} --`, matches: [] });

  const result = cli(value, 'preflight', { version: 1, stage: 'preflight', root: value.root, footprint });

  assert.equal(result.status, 0, result.stderr);
  footprint.caller_searches[0].matches.pop();
  assert.equal(cli(value, 'preflight', { version: 1, stage: 'preflight', root: value.root, footprint }).status, 1);
});

test('#4129 caller authentication: quoted and colon-bearing paths -> exact repository paths and line text', (t) => {
  const value = fixture(t);
  git(value.root, 'checkout', '-q', 'main');
  const path = 'docs/\uD55C\uAE00:12:guide.md';
  mkdirSync(join(value.root, 'docs'));
  writeFileSync(join(value.root, path), 'value:34:remaining text\n');
  git(value.root, 'add', path);
  git(value.root, 'commit', '-qm', 'caller path');
  const footprint = callerFootprint(value);
  footprint.base_sha = git(value.root, 'rev-parse', 'HEAD');
  footprint.caller_searches[0].command = `git grep -n -w -F -e value ${footprint.base_sha} --`;
  footprint.caller_searches[0].matches.unshift({ path, line: 1, text: 'value:34:remaining text' });

  const result = cli(value, 'preflight', { version: 1, stage: 'preflight', root: value.root, footprint });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).footprint.caller_searches, footprint.caller_searches);
});

test('#4129 finalization CLI: digest-free contract input -> authenticated accepted artifact without writes', (t) => {
  const value = fixture(t);
  const input = finalization(value);
  const prepared = cli(value, 'preflight', { version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) });
  assert.equal(prepared.status, 0, prepared.stderr);
  input.footprint = JSON.parse(prepared.stdout).footprint;
  const before = git(value.root, 'status', '--porcelain=v1');

  const result = cli(value, 'finalize-preflight', input);

  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.kind, 'preflight-contract');
  assert.deepEqual(output.contract, createPreflight(input.contract_input));
  assert.equal(git(value.root, 'status', '--porcelain=v1'), before);
});

for (const [name, mutate] of [
  ['issue', (i) => { i.contract_input.issue += 1; }],
  ['issue-digest', (i) => { i.contract_input.issue_sha256 = '0'.repeat(64); }],
  ['base', (i) => { i.contract_input.base_sha = '0'.repeat(40); }],
  ['digest', (i) => { i.contract_input.sha256 = '0'.repeat(64); }],
  ['dispatch', (i) => { i.contract_input.dispatch = {}; }],
  ['requirements', (i) => { delete i.contract_input.validation_requirements; }],
  ['legacy-footprint', (i) => { delete i.footprint.caller_searches; }],
]) {
  test(`#4129 finalization CLI: ${name} mismatch -> nonzero preparation block`, (t) => {
    const value = fixture(t);
    const input = finalization(value);
    input.footprint = prepareSourceFootprint(value.root, callerFootprint(value));
    mutate(input);

    const result = cli(value, 'finalize-preflight', input);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
  });
}

function implementation(t, legacy = false) {
  const value = fixture(t);
  git(value.root, 'checkout', '-q', 'main');
  const worktree = join(value.root, '.worktrees/issue-42');
  git(value.root, 'worktree', 'add', '--quiet', worktree, 'issue-42');
  writeFileSync(join(worktree, '.gitignore'), 'node_modules\n');
  mkdirSync(join(worktree, 'packages/core/dist'), { recursive: true });
  writeFileSync(join(worktree, 'packages/core/dist/index.js'), 'export {};\n');
  git(worktree, 'add', '.gitignore', 'packages/core/dist/index.js');
  git(worktree, 'commit', '-qm', 'dependency prerequisites');
  mkdirSync(join(worktree, 'node_modules'));
  const toolDir = join(value.input.artifact_root, 'tools');
  mkdirSync(toolDir);
  writeFileSync(join(toolDir, 'fixture-tool'), '#!/bin/sh\nexit 99\n');
  chmodSync(join(toolDir, 'fixture-tool'), 0o755);
  const contract = createPreflight({ ...value.input.contract, ...(legacy ? {} : {
    validation_requirements: [{ validation: 'node focused check', kind: 'local',
      command: 'fixture-tool source.mjs', prerequisites: {
        tools: [{ name: 'fixture-tool', path_dirs: [toolDir] }],
        artifacts: [{ path: 'source.mjs', kind: 'file' }, { path: 'node_modules', kind: 'directory' },
          { path: 'packages/core/dist/index.js', kind: 'file' }] } }],
  }) });
  writeFileSync(value.input.accepted_contract_path, JSON.stringify(contract));
  const input = { version: 1, lane_id: 'fixture', issue_number: 42, issue_url: 'https://example.test/42',
    issue_title: 'Fixture', base_branch: 'main', branch: 'issue-42', worktree: '.worktrees/issue-42',
    starting_head_sha: git(worktree, 'rev-parse', 'HEAD'), preflight_sha256: contract.sha256,
    mode: 'implement', existing_pr: null, blockers: [], fix_back_attempt: null };
  return { ...value, worktree, toolDir, wrapper: { version: 1, stage: 'implement', root: value.root,
    accepted_contract_path: value.input.accepted_contract_path, contract, input } };
}

function useFixtureProcessTable(t, root) {
  if (process.platform !== 'linux') return;
  const table = mkdtempSync(join(root, '.omo/fixture-process-table-'));
  fixtureProcessTable(table);
  const path = process.env.PATH;
  process.env.PATH = `${table}:${path}`;
  t.after(() => { process.env.PATH = path; });
}

function completion(t, mode = 'implement', hostProcesses = false) {
  const value = implementation(t);
  if (!hostProcesses) useFixtureProcessTable(t, value.root);
  const input = value.wrapper.input;
  input.mode = mode;
  if (mode === 'fix-back') {
    input.fix_back_attempt = 1;
    input.blockers = [{ reviewer: 'code', signature: 'fixture', evidence: 'source.mjs:1',
      fix_back_eligible: true, status: 'unresolved' }];
    input.existing_pr = { number: 42, url: 'https://example.test/pr/42', head_branch: input.branch };
  }
  const commitChange = () => {
    writeFileSync(join(value.worktree, 'source.mjs'), 'export const value = 3;\n');
    git(value.worktree, 'add', 'source.mjs');
    git(value.worktree, 'commit', '-qm', 'complete implementation');
    const head = git(value.worktree, 'rev-parse', 'HEAD');
    return { version: 1, result: 'completed', mode, lane_id: input.lane_id, issue_number: input.issue_number,
      branch: input.branch, worktree: input.worktree, pr: input.existing_pr,
      preflight_sha256: input.preflight_sha256, previous_head_sha: input.starting_head_sha,
      head_sha: head, commit_sha: head, changed_files: ['source.mjs'],
      verification: [{ command: 'node focused check', status: 'passed' }],
      fix_back_result: mode === 'implement' ? 'not-applicable' : 'remediated',
      addressed_blockers: input.blockers.map((blocker) => ({ ...blocker, status: 'remediated' })),
      remaining_blockers: [] };
  };
  const wrapper = { ...value.wrapper, stage: 'implement-result', result: null };
  return { ...value, wrapper, commitChange };
}

// IPC readiness and close are the synchronization, never elapsed time.
async function runningCommand(t, cwd) {
  const worker = `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', "process.send('ready'); process.on('message', () => process.disconnect());"],
      { cwd: require('node:os').tmpdir(), stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    child.once('message', () => process.send({ descendant: child.pid }));
    process.once('message', () => {
      child.once('close', () => process.disconnect());
      child.send('stop');
    });
  `;
  const child = spawn(process.execPath, ['-e', worker], { cwd, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const closed = once(child, 'close', { signal: AbortSignal.timeout(15000) });
  const stop = async () => {
    if (child.connected) child.send('stop');
    await closed;
  };
  t.after(stop);
  const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  return { pid: child.pid, descendant: ready.descendant, stop };
}

test('Linux protected cwd: unrelated service does not block but a protected worktree writer does',
  { skip: process.platform !== 'linux' || process.env.FLUO_CWD_CHECK_TEST !== '1' }, async t => {
    const value = completion(t, 'implement', true);
    value.wrapper.result = value.commitChange();
    const worker = spawn('python3', ['-c', `import ctypes, os, sys
assert ctypes.CDLL(None).prctl(4,0,0,0,0)==0
print('ready', flush=True)
if sys.stdin.readline():
    os.chdir(sys.argv[1])
    print('entered', flush=True)
    sys.stdin.readline()`, join(value.worktree, 'packages')], { cwd: value.root, stdio: ['pipe', 'pipe', 'inherit'] });
    const closed = once(worker, 'close');
    t.after(async () => { worker.stdin.end(); await closed; });
    await once(worker.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    assert.throws(() => fs.readlinkSync(`/proc/${worker.pid}/cwd`), { code: 'EACCES' });
    const previous = process.env.FLUO_CWD_CHECK;
    t.after(() => {
      if (previous === undefined) delete process.env.FLUO_CWD_CHECK;
      else process.env.FLUO_CWD_CHECK = previous;
    });
    delete process.env.FLUO_CWD_CHECK;
    assert.throws(() => preparation.prepareImplementResult(value.wrapper), /EACCES/);
    writeFileSync(join(value.root, '.omo/fluo-cwd-check.enabled'), '');
    process.env.FLUO_CWD_CHECK = '0';
    assert.throws(() => preparation.prepareImplementResult(value.wrapper), /EACCES/);
    delete process.env.FLUO_CWD_CHECK;
    assert.equal(preparation.prepareImplementResult(value.wrapper).status, 'accepted');
    const entered = once(worker.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    worker.stdin.write('enter\n');
    await entered;
    const observed = preparation.prepareImplementResult(value.wrapper);
    assert.deepEqual(observed.reasons, ['running-processes']);
    assert.ok(observed.processes.some(row => row.pid === worker.pid));
  });

test('#4139 completion CLI: missing result with running command and staged change -> all incomplete evidence', async (t) => {
  const value = completion(t);
  const command = await runningCommand(t, value.worktree);
  writeFileSync(join(value.worktree, 'source.mjs'), 'staged\n');
  git(value.worktree, 'add', 'source.mjs');

  const result = cli(value, 'implement-result', value.wrapper);

  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, '');
  const output = JSON.parse(result.stderr);
  assert.equal(output.kind, 'incomplete-run');
  assert.deepEqual(output.reasons, ['missing-result', 'running-processes', 'unchanged-head', 'dirty-worktree']);
  assert.equal(output.lane_id, value.wrapper.input.lane_id);
  assert.equal(output.issue_number, 42);
  assert.equal(output.preflight_sha256, value.wrapper.contract.sha256);
  assert.equal(output.starting_head_sha, value.wrapper.input.starting_head_sha);
  assert.equal(output.current_head_sha, output.starting_head_sha);
  assert.equal(output.branch, 'issue-42');
  assert.equal(output.worktree, realpathSync(value.worktree));
  assert.deepEqual(output.changes, { staged: ['source.mjs'], unstaged: [], untracked: [] });
  assert.deepEqual(output.result, { present: false, valid: false, error: null });
  const parent = output.processes.find((entry) => entry.pid === command.pid);
  const descendant = output.processes.find((entry) => entry.pid === command.descendant);
  assert.equal(parent.attribution.kind, 'cwd');
  assert.equal(parent.attribution.path, realpathSync(value.worktree));
  assert.equal(descendant.ppid, command.pid);
  assert.deepEqual(descendant.attribution, { kind: 'descendant', ancestor_pid: command.pid });
  assert.equal(typeof descendant.command, 'string');
});

test('#4139 completion API: clean new commit without result -> incomplete rather than inferred completion', (t) => {
  const value = completion(t);
  const result = value.commitChange();

  const output = preparation.prepareImplementResult(value.wrapper);

  assert.equal(output.kind, 'incomplete-run');
  assert.deepEqual(output.reasons, ['missing-result']);
  assert.equal(output.current_head_sha, result.head_sha);
  assert.deepEqual(output.processes, []);
});

test('#4630 fresh dispatch CLI: Linux requires enrollment before admission; other hosts retain legacy observation', (t) => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };

  const prepared = cli(value, 'implement', assignment);

  assert.equal(prepared.status, 0, prepared.stderr);
  const output = JSON.parse(prepared.stdout);
  assert.deepEqual(output.input, assignment.input);
  assert.equal(output.dispatch.subagent_type, 'fluo-issue-implementer');
  if (process.platform === 'linux') {
    assert.equal(output.execution.profile, 'managed-linux');
    assert.match(output.execution.marker, /^Fluo managed dispatch: [a-f0-9]{64}$/u);
    assert.deepEqual(JSON.parse(cli(value, 'implement', assignment).stdout), output);
    assertPreparationBlock(() => preparation.prepareImplementResult(value.wrapper), /managed enrollment required/u);
    const changed = { ...value.wrapper, input: { ...value.wrapper.input, issue_title: 'Different title' } };
    assertPreparationBlock(() => preparation.prepareImplementResult(changed), /prospective assignment changed/u);
  } else {
    assert.deepEqual(output.execution, { profile: 'legacy' });
    assert.equal(preparation.prepareImplementResult(value.wrapper).kind, 'incomplete-run');
  }
});

for (const mode of ['implement', 'fix-back']) {
  test(`#4630 dispatch API: unbound prospective Linux ${mode} cannot use historical observation`, (t) => {
    const value = completion(t, mode);
    const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    t.after(() => Object.defineProperty(process, 'platform', platform));
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });

    const prepared = preparation.prepareImplementDispatch(assignment);

    assert.equal(prepared.execution.profile, 'managed-linux');
    assert.equal(prepared.input.mode, mode);
    assert.deepEqual(preparation.prepareImplementDispatch(assignment), prepared);
    assertPreparationBlock(() => preparation.prepareImplementResult(value.wrapper), /managed enrollment required/u);
    const changed = { ...value.wrapper, input: { ...value.wrapper.input, issue_title: 'Different title' } };
    assertPreparationBlock(() => preparation.prepareImplementResult(changed), /prospective assignment changed/u);
  });
}

test('#4624 prospective lead producer admits a sealed native command beside an unreadable cwd',
  { skip: process.platform !== 'linux', timeout: 30000 }, async t => {
    const v = completion(t, 'implement', true);
    const { root, worktree } = v;
    const repo = fileURLToPath(new URL('../../../../', import.meta.url));
    cpSync(join(repo, '.agents'), join(root, '.agents'), { recursive: true });
    for (const dir of ['tooling', 'node_modules', 'examples', 'packages']) symlinkSync(join(repo, dir), join(root, dir));
    git(root, 'add', '-f', '.agents', 'tooling', 'node_modules', 'examples', 'packages');
    git(root, 'commit', '-qm', 'fixture producer source');
    const code = join(root, '.omo', "producer's checkout");
    git(root, 'worktree', 'add', '--detach', '-q', code, 'HEAD');
    const scriptDir = join(code, '.agents/skills/execute-lane/scripts');
    const api = await import(join(scriptDir, 'workflow-preparation.mjs'));
    const wrapper = { ...v.wrapper, stage: 'implement' };
    delete wrapper.result;
    const { marker } = api.managedStep(root, 'managed-marker', wrapper);
    const agent = join(root, 'evidence/native'), id = 'st_abcdef', child = 'child', parent = 'lead';
    const store = join(agent, 'projects', `${root.split('/').at(-1)}-${hash(root).slice(0, 12)}`, 'senpi-task');
    const session = join(store, 'children', id, 'sessions', id, 'test_storage-key.jsonl');
    const lead = join(agent, 'sessions', 'lead.jsonl');
    for (const dir of [dirname(session), dirname(lead), join(store, 'tasks')]) mkdirSync(dir, { recursive: true });
    writeFileSync(lead, JSON.stringify({ type: 'session', id: parent, cwd: root }));
    for (const [key, val] of Object.entries({ OMO_CODING_AGENT_DIR: agent, PI_SESSION_FILE: lead, PI_SESSION_ID: parent })) {
      const old = process.env[key];
      t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
      process.env[key] = val;
    }
    const task = { task_id: id, agent_type: 'fluo-issue-implementer', parent_session_id: parent,
      root_session_id: parent, background_mode: 'background', child_session_id: child,
      spawn_spec: { prompt: marker, cwd: root }, host_session: { session_path: session },
      run_start_epoch: 1, notification: { run_epoch: 1 }, status: 'running' };
    const events = [{ type: 'session', id: child, spawnedBy: { taskId: id, parentSessionId: parent, rootSessionId: parent } }];
    const flush = () => {
      writeFileSync(join(store, 'tasks', `${id}.json`), JSON.stringify(task));
      writeFileSync(session, events.map(e => JSON.stringify(e)).join('\n') + '\n');
    };
    flush();
    const protectedProcess = spawn('python3', ['-c', `import ctypes,sys
assert ctypes.CDLL(None).prctl(4,0,0,0,0)==0
print("ready",flush=True)
sys.stdin.read(1)`], { stdio: ['pipe', 'pipe', 'inherit'] });
    const closed = once(protectedProcess, 'close');
    t.after(async () => { protectedProcess.stdin.end(); await closed; });
    await once(protectedProcess.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    assert.throws(() => fs.readlinkSync(`/proc/${protectedProcess.pid}/cwd`), { code: 'EACCES' });
    assert.throws(() => api.prepareImplementResult(v.wrapper), /EACCES/u);
    const prepared = api.prepareImplementDispatch(wrapper);
    assert.deepEqual(prepared.execution, { profile: 'managed-linux', marker });
    assertPreparationBlock(() => api.prepareImplementResult(v.wrapper), /managed enrollment required/u);
    const b = api.managedStep(root, 'managed-bind', wrapper, id);
    assert.throws(() => api.managedStep(root, 'managed-bind', wrapper, id), /EEXIST/u);
    const managed = await import(join(scriptDir, 'managed-execution.mjs'));
    const bound = managed.managedBinding(root, wrapper.input);
    const custody = managed.historicalProducer(root, wrapper.input, bound.native);
    assert.equal(custody.producer.head, bound.producer.head);
    assert.equal(custody.execution, bound.id);
    assert.throws(() => managed.historicalProducer(root, wrapper.input, { ...bound.native, child: 'other' }),
      /unverified historical producer/);
    assert.equal(bound.state_root, root);
    assert.equal(bound.producer.root, code);
    assert.equal(bound.producer.head, git(code, 'rev-parse', 'HEAD'));
    for (const name of ['managed-request.mjs', 'lane-checkpoint.mjs', 'lane-adjustment.mjs']) {
      const source = `.agents/skills/execute-lane/scripts/${name}`;
      assert.deepEqual(bound.producer.files.find(([path]) => path === source),
        [source, hash(readFileSync(join(code, source)))]);
    }
    const followup = name => {
      const identity = { ...bound.native, id: `st_${name}`, child: `fixture-${name}` };
      identity.sessionPath = join(store, 'children', identity.id, 'sessions', identity.id, 'child.jsonl');
      mkdirSync(dirname(identity.sessionPath), { recursive: true });
      writeFileSync(identity.sessionPath, JSON.stringify({ type: 'session', id: identity.child,
        spawnedBy: { taskId: identity.id, parentSessionId: parent, rootSessionId: parent } }) + '\n');
      return identity;
    };
    for (const [id, resume] of [['a', `adoption:${'a'.repeat(64)}`], ['b', `adoption:${'b'.repeat(64)}`],
      ['c', 'c'.repeat(64)]]) {
      const enrolled = managed.bindManaged(root, wrapper.input, followup(id), resume);
      assert.equal(managed.managedBinding(root, wrapper.input, resume).id, enrolled.execution_id);
    }
    assert.throws(() => managed.bindManaged(root, wrapper.input, followup('d'), 'd'.repeat(64)), /EEXIST/u);
    assert.equal(managed.managedBinding(root, wrapper.input, null).id, b.execution_id);
    assert.throws(() => managed.managedRoots(root, { worktree: ".omo/producer's checkout" }), /invalid producer/u);
    assert.throws(() => managed.managedRoots(worktree, { worktree: '.' }), /invalid producer/u);
    const foreign = mkdtempSync(join(root, '.omo/foreign-'));
    git(foreign, 'init', '-q');
    assert.throws(() => managed.managedRoots(root, { worktree: foreign.slice(root.length + 1) }), /invalid producer/u);
    writeFileSync(join(code, 'producer-revision'), 'other revision\n');
    git(code, 'add', 'producer-revision');
    git(code, 'commit', '-qm', 'fixture producer head drift');
    assert.throws(() => managed.historicalProducer(root, wrapper.input, bound.native), /original pinned producer changed/);
    assert.throws(() => managed.managedBinding(root, wrapper.input), /changed producer or assignment/u);
    git(code, 'checkout', '--detach', '-q', bound.producer.head);
    const storedSession = task.host_session.session_path;
    task.host_session.session_path = join(dirname(session), 'another-storage-key.jsonl');
    writeFileSync(task.host_session.session_path, readFileSync(session));
    flush();
    assert.throws(() => api.managedStep(root, 'managed-run', wrapper, '1'.repeat(32)), /changed native dispatch/u);
    task.host_session.session_path = storedSession;
    flush();
    writeFileSync(join(code, 'unexpected'), 'uncommitted producer file');
    assert.throws(() => api.managedStep(root, 'managed-run', wrapper, '1'.repeat(32)), /producer.*clean/u);
    unlinkSync(join(code, 'unexpected'));
    const payload = 'echo updated >source.mjs && git add source.mjs && git commit -qm managed; echo err >&2; exit 7';
    const request = { type: 'toolCall', name: 'bash', id: 'call1',
      arguments: { command: `${b.transport_prefix}auto '${payload}'` } };
    events.push({ message: { role: 'assistant', content: [request] } });
    flush();
    const [{ token }] = managed.managedRequests(bound);
    const receipt = api.managedStep(root, 'managed-run', wrapper, token);
    assert.equal(receipt.exit_code, 7);
    assert.equal(receipt.signal, null);
    assert.equal(receipt.streams[1], hash('err\n'));
    assert.deepEqual(api.managedStep(root, 'managed-run', wrapper, token), receipt);
    const transport = spawnSync('/bin/sh', ['-c', request.arguments.command], { encoding: 'utf8' });
    assert.equal(transport.status, 0, transport.stderr);
    assert.match(transport.stderr, /err\n\nmanaged exit=7 signal=null/u);
    events.push({ message: { role: 'toolResult', toolCallId: 'call1', toolName: 'bash', content: [] } });
    const server = createServer();
    const socket = join(root, 'gate');
    server.listen(socket);
    await once(server, 'listening');
    t.after(() => server.close());
    const connected = once(server, 'connection', { signal: AbortSignal.timeout(15000) });
    const checkCommand = `printf run >>.git-managed-test-log
grep -qx updated source.mjs || exit 1
setsid '${process.execPath}' -e 'process.chdir("/"); const s=require("node:net").connect(process.argv[1]); s.setTimeout(10000,()=>s.destroy()); s.resume()' '${socket}' </dev/null >/dev/null 2>&1 &`;
    const transportCommand = `${b.transport_prefix}auto '${checkCommand.replaceAll("'", "'\\''")}'`;
    events.push({ message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', id: 'call2',
      arguments: { command: transportCommand } }] } });
    flush();
    const [discoveryNode, ...discoveryArgs] = b.requests_argv;
    const [, secondCall] = JSON.parse(execFileSync(discoveryNode, discoveryArgs, { encoding: 'utf8' }));
    const second = secondCall.token;
    assert.match(second, /^[a-f0-9]{32}$/u);
    assert.deepEqual(secondCall.lane_argv, ['managed-run', '--token', second]);
    const producer = spawn(process.execPath, ['--input-type=module', '-e', `
      import { managedStep } from ${JSON.stringify(join(scriptDir, 'workflow-preparation.mjs'))};
      managedStep(process.argv[1], 'managed-run', JSON.parse(process.argv[2]), process.argv[3]);`,
    root, JSON.stringify(wrapper), second], { stdio: ['ignore', 'ignore', 'inherit'] });
    const producerClosed = once(producer, 'close');
    const [gate] = await connected;
    assert.deepEqual(api.managedStep(root, 'managed-run', wrapper, second), {
      status: 'pending', pid: producer.pid, command: checkCommand,
      attribution: { kind: 'registered-command-pending', execution_id: b.execution_id, token: second },
    });
    const runLog = join(worktree, '.git-managed-test-log');
    assert.equal(readFileSync(runLog, 'utf8'), 'run');
    unlinkSync(runLog);
    const head = git(worktree, 'rev-parse', 'HEAD');
    const input = wrapper.input;
    const result = { version: 1, result: 'completed', mode: input.mode, lane_id: input.lane_id,
      issue_number: 42, branch: input.branch, worktree: input.worktree, pr: null,
      preflight_sha256: input.preflight_sha256, previous_head_sha: input.starting_head_sha,
      head_sha: head, commit_sha: head, changed_files: ['source.mjs'], verification: [{ command: 'node focused check', status: 'passed' }],
      fix_back_result: 'not-applicable', addressed_blockers: [], remaining_blockers: [] };
    Object.assign(task, { status: 'completed', terminal_at: new Date().toISOString(), final_response: JSON.stringify(result) });
    events.push({ message: { role: 'assistant', content: [{ type: 'text', text: task.final_response }] } });
    flush();
    assert.throws(() => api.managedStep(root, 'managed-seal', wrapper), /missing native result/u);
    events.splice(-1, 0, { message: { role: 'toolResult', toolCallId: 'call2', toolName: 'bash', content: [] } });
    flush();
    const resultWrapper = { ...v.wrapper, result };
    assert.throws(() => api.prepareImplementResult(resultWrapper), /seal/u);
    const unlaunched = [
      { message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', id: 'call3',
        arguments: { command: `${b.transport_prefix}${'3'.repeat(32)} 'true'`, run_in_background: true } }] } },
      { message: { role: 'toolResult', toolCallId: 'call3', toolName: 'bash',
        content: [{ type: 'text', text: 'Background session started' }] } },
    ];
    events.splice(-1, 0, ...unlaunched);
    flush();
    assertPreparationBlock(() => api.managedStep(root, 'managed-seal', wrapper), /native\/producer coverage mismatch/u);
    assertPreparationBlock(() => api.prepareImplementResult(resultWrapper), /native\/producer coverage mismatch/u);
    events.splice(-3, 2);
    flush();
    assert.equal(api.managedStep(root, 'managed-seal', wrapper).status, 'sealed');
    assert.deepEqual(api.prepareImplementResult(resultWrapper).reasons, ['running-processes']);
    gate.end();
    assert.deepEqual(await producerClosed, [0, null]);
    const commandDir = join(root, '.omo', 'managed-execution', bound.key);
    const donePath = join(commandDir, `${second}.done`);
    const settled = readFileSync(donePath);
    unlinkSync(donePath);
    const eventsPath = join(commandDir, `${second}.events`);
    const eventsBytes = readFileSync(eventsPath);
    unlinkSync(eventsPath);
    assertPreparationBlock(() => api.managedStep(root, 'managed-seal', wrapper), /lost producer before settlement; do not replay/u);
    writeFileSync(eventsPath, eventsBytes, { mode: 0o600 });
    assert.equal(existsSync(runLog), false);
    const outPath = join(commandDir, `${second}.stdout`);
    const outBytes = readFileSync(outPath);
    writeFileSync(outPath, 'substituted after producer exit');
    assertPreparationBlock(() => api.managedStep(root, 'managed-seal', wrapper), /incomplete settlement evidence/u);
    writeFileSync(outPath, outBytes);
    assert.equal(api.managedStep(root, 'managed-seal', wrapper).status, 'sealed');
    assert.deepEqual(JSON.parse(readFileSync(donePath)), JSON.parse(settled));
    assert.equal(existsSync(runLog), false);
    task.run_start_epoch = task.notification.run_epoch = 2;
    flush();
    assertPreparationBlock(() => api.prepareImplementResult(resultWrapper), /changed native dispatch/u);
    task.run_start_epoch = task.notification.run_epoch = 1;
    task.final_response = events.at(-1).message.content[0].text = '';
    for (const status of ['error', 'interrupted', 'cancelled']) {
      task.status = status;
      flush();
      assert.deepEqual(api.prepareImplementResult(v.wrapper).reasons, ['missing-result']);
      task.final_response = events.at(-1).message.content[0].text = JSON.stringify(result);
      flush();
      assert.notEqual(api.prepareImplementResult(resultWrapper).status, 'accepted');
      task.final_response = events.at(-1).message.content[0].text = '';
    }
    task.status = 'completed';
    flush();
    assertPreparationBlock(() => api.prepareImplementResult(resultWrapper), /native Result mismatch/u);
    assert.deepEqual(api.prepareImplementResult(v.wrapper).reasons, ['missing-result']);
    task.final_response = events.at(-1).message.content[0].text = JSON.stringify(result);
    flush();
    assert.equal(api.prepareImplementResult(resultWrapper).status, 'accepted');
    const recoveryDir = mkdtempSync(join(root, '.omo/managed-recovery-check-'));
    const signalled = managed.superviseRecovery(root, managed.managedBinding(root, input), recoveryDir, 'check-0',
      ['/bin/sh', '-c', 'printf interrupted >&2; kill -TERM $$']);
    assert.equal(signalled.exit_code, null);
    assert.equal(signalled.signal, 15);
    assert.equal(readFileSync(join(recoveryDir, 'check-0.stderr'), 'utf8'), 'interrupted');
    assert.equal(api.prepareImplementResult(resultWrapper).status, 'accepted');
    const stream = join(recoveryDir, 'check-0.stdout');
    writeFileSync(stream, 'substitution');
    assert.throws(() => api.prepareImplementResult(resultWrapper), /incomplete registered recovery/u);
    writeFileSync(stream, '');
    assert.throws(() => api.prepareImplementResult({ ...resultWrapper,
      input: { ...input, issue_title: 'substituted' } }), /prospective assignment changed/u);
    const dir = join(root, '.omo/managed-execution', marker.split(' ').at(-1));
    const done = join(dir, `${token}.done`);
    const bytes = readFileSync(done);
    writeFileSync(done, JSON.stringify({ ...receipt, exit_code: 0 }));
    assert.throws(() => api.prepareImplementResult(resultWrapper), /contradictory receipt/u);
    writeFileSync(done, bytes);
    writeFileSync(join(dir, 'extra.done'), bytes);
    assert.throws(() => api.prepareImplementResult(resultWrapper), /unmatched producer evidence/u);
    unlinkSync(join(dir, 'extra.done'));
    request.arguments.command += '; true';
    flush();
    assert.throws(() => api.prepareImplementResult(resultWrapper), /unmatched bash transport/u);
    renameSync(join(dir, 'binding'), join(dir, 'lost-binding'));
    assert.throws(() => api.prepareImplementResult(resultWrapper), /ENOENT.*binding/u);
  });

test('implementation recovery: command correction requires an actual lead-owned failed receipt', (t) => {
  const value = completion(t);
  const original = createPreflight({ ...value.wrapper.contract,
    base_sha: value.wrapper.input.starting_head_sha,
    validation_requirements: [{ validation: 'node focused check', kind: 'local',
      command: 'printf failure >&2; exit 1', prerequisites: { tools: [], artifacts: [] } }] });
  const corrected = createPreflight({ ...original,
    validation_requirements: [{ ...original.validation_requirements[0], command: 'printf success' }] });
  assert.throws(() => preparation.validateRecoveryCorrection(original, corrected, [], 'Correct command'),
    (error) => error.kind === 'input-preparation');
});

test('dispatch preparation: unavailable model prevents assignment before any command runs', t => {
  const { wrapper } = implementation(t);
  const previous = process.env.FLUO_AVAILABLE_MODELS;
  try {
    process.env.FLUO_AVAILABLE_MODELS = '[]';
    assertPreparationBlock(() => preparation.prepareImplementDispatch(wrapper), /no available implementer model/);
  } finally {
    if (previous === undefined) delete process.env.FLUO_AVAILABLE_MODELS;
    else process.env.FLUO_AVAILABLE_MODELS = previous;
  }
});

test('focused-runtime: the worker Node can differ from the planning Node', t => {
  const { wrapper, toolDir } = implementation(t);
  const selected = process.versions.node;
  const planner = selected.startsWith('26.') ? '24.11.0' : '26.10.0';
  symlinkSync(process.execPath, join(toolDir, 'node'));
  writeFileSync(join(toolDir, 'pnpm'), '#!/bin/sh\necho 10.4.2\n', { mode: 0o755 });
  const plan = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { verificationOrder } from './.agents/skills/execute-lane/scripts/workflow-preparation.mjs';
    Object.defineProperty(process.versions, 'node', { value: process.argv[1] });
    process.stdout.write(JSON.stringify(verificationOrder(JSON.parse(process.argv[2]), []).phases[0].argv));
  `, planner, JSON.stringify(wrapper.contract)], { cwd: join(dirname(modulePath), '../../../..'), encoding: 'utf8' });
  const [command, ...args] = JSON.parse(plan);

  const run = spawnSync(command, args, { cwd: join(dirname(modulePath), '../../../..'), encoding: 'utf8',
    env: { ...process.env, PATH: toolDir, npm_config_manage_package_manager_versions: 'false' } });

  assert.equal(run.status, 0, run.stdout + run.stderr);
  const { tools } = JSON.parse(run.stdout);
  assert.equal(tools.node.expected, selected);
  assert.equal(tools.node.observed, `v${selected}`);
  assert.equal(tools.pnpm.observed, '10.4.2');
});

test('verification order: retain the original heavy check and select indirect focused companions', t => {
  const { wrapper } = implementation(t);
  const contract = createPreflight({ ...wrapper.contract, validation: ['node focused check', 'node concurrency'],
    validation_requirements: [...wrapper.contract.validation_requirements,
      { validation: 'node concurrency', kind: 'local', command: 'pnpm test:node', prerequisites: { tools: [], artifacts: [] } }] });
  const result = preparation.verificationOrder(contract, ['pnpm-lock.yaml']);
  assert.deepEqual(result.phases[0].argv, ['node', '.agents/skills/execute-lane/scripts/toolchain-preflight.mjs', '--focused']);
  assert.equal(result.focused[0].command, 'fixture-tool source.mjs');
  assert.equal(result.concurrent[0].command, 'pnpm test:node');
  const pending = preparation.verificationOrder(contract, ['pnpm-lock.yaml'], {
    action: 'wait-preflight-overlap', head: 'a'.repeat(40), files: ['pnpm-lock.yaml'], siblings: [{ issue: 13, head: 'b'.repeat(40) }],
  });
  assert.equal(pending.finalVerification.status, 'defer');
  assert.equal(pending.finalVerification.after[0].issue, 13);
  assert.deepEqual(pending.concurrent, result.concurrent);
  assert.deepEqual(pending.focused, result.focused);
  assert.deepEqual(pending.phases.map(row => row.stage), ['toolchain', 'build', 'verify-inputs']);
  assert.equal(result.finalVerification.status, 'current-head');
  assert.ok(result.companions.some(item => item.file === 'tooling/release/security-dependency-consumers.test.ts'));
});

test('release prerequisites: replacement PATH without npm blocks even when pnpm exists', t => {
  const value = implementation(t);
  const { wrapper, toolDir } = value;
  symlinkSync(process.execPath, join(toolDir, 'pnpm'));
  const command = `PATH="${toolDir}" pnpm verify:release-readiness --skip-build`;
  wrapper.contract = createPreflight({ ...wrapper.contract, validation_requirements: [
    { ...wrapper.contract.validation_requirements[0], command,
      prerequisites: { tools: [{ name: 'pnpm', path_dirs: [] }], artifacts: [] } },
  ] });
  wrapper.input.preflight_sha256 = wrapper.contract.sha256;
  writeFileSync(wrapper.accepted_contract_path, JSON.stringify(wrapper.contract));

  const blocked = cli(value, 'implement-inspect', wrapper);

  assert.equal(blocked.status, 1);
  assert.match(JSON.parse(blocked.stderr).error, /missing prerequisites.*"npm"/u);
  symlinkSync(process.execPath, join(toolDir, 'npm'));
  const ready = cli(value, 'implement-inspect', wrapper);
  assert.equal(ready.status, 0, ready.stderr);
  assert.deepEqual(JSON.parse(ready.stdout).prerequisites.local[0].tools.map(tool => tool.path),
    ['pnpm', 'npm'].map(tool => join(toolDir, tool)));
  assert.equal(preparation.verificationOrder(wrapper.contract, []).phases[0].argv.at(-1), '--release');
});

test('native lead: monitor without session metadata gives actionable diagnostics without fallback', t => {
  for (const name of ['PI_SESSION_FILE', 'PI_SESSION_ID']) {
    const saved = process.env[name];
    delete process.env[name];
    if (saved !== undefined) t.after(() => { process.env[name] = saved; });
  }

  assert.throws(() => preparation.assertRecoveryLead(process.cwd()), error =>
    error.kind === 'input-preparation' && !error.fix_back_eligible &&
    /PI_SESSION_FILE.*PI_SESSION_ID.*native lead.*monitor/u.test(error.message));
});

for (const scenario of ['produce', 'absent', 'escape', 'late-escape', 'wrong-order', 'typegen', 'typegen-producer']) {
  test(`dirty adoption prerequisites: ${scenario} -> require contained generated inputs before consumption`, t => {
    const value = completion(t);
    const { root, worktree, toolDir } = value;
    const { result: unused, ...wrapper } = { ...value.wrapper, stage: 'implement' };
    const dist = 'packages/prisma/dist';
    const path = scenario.startsWith('typegen') ? 'examples/react-vite-ssr/src/generated/react-pages.ts' : `${dist}/index.js`;
    const producer = scenario === 'typegen-producer' ? 'prepare:react-typegen' : 'build';
    const commands = [`PATH="${toolDir}:$PATH" pnpm ${producer}`, `PATH="${toolDir}:$PATH" pnpm vitest run`];
    if (scenario === 'wrong-order') commands.reverse();
    const contract = createPreflight({ ...wrapper.contract, base_sha: wrapper.input.starting_head_sha,
      validation: commands, validation_requirements: commands.map(command => ({
        validation: command, command, kind: 'local', prerequisites: { tools: [],
          artifacts: command.endsWith('run') ? [{ path, kind: 'file' }] : [] },
      })) });
    wrapper.contract = contract;
    wrapper.input.preflight_sha256 = contract.sha256;
    writeFileSync(wrapper.accepted_contract_path, JSON.stringify(contract));
    writeFileSync(join(worktree, 'source.mjs'), 'export const value = 3;\n');
    const exclude = join(root, '.git/info/exclude');
    fs.appendFileSync(exclude, `\n/${dist}\n/${path}\n`);
    if (scenario === 'escape') {
      mkdirSync(join(worktree, 'packages/prisma'), { recursive: true });
      symlinkSync(toolDir, join(worktree, dist));
    }
    const produces = ['produce', 'typegen-producer'].includes(scenario);
    const emit = produces ? `touch ${path}` : scenario === 'late-escape' ? `ln -s "${toolDir}/pnpm" ${path}` : 'exit 0';
    writeFileSync(join(toolDir, 'pnpm'), `#!/bin/sh
if [ "$1" = ${producer} ]; then
  mkdir -p ${dirname(path)} && ${emit}
else
  touch "${toolDir}/consumed"
  rm -f ${path}
fi\n`, { mode: 0o755 });
    const id = checkpoint(root, { lane_id: 'fixture' }, { issue: 42, branch: 'issue-42',
      facts: { preflight: { value: contract } } }).id;
    let state;
    let result;
    const observe = (_root, task, _marker, previous) => ({
      identity: previous ?? { id: task, parent: 'lead', child: 'worker', epoch: 1 },
      task: { status: previous ? 'completed' : 'running', final_response: previous ? JSON.stringify(result) : null },
    });
    const step = (action, arg) => {
      const outcome = preparation.recoveryStep(root, contract, state, action, arg, observe);
      state = outcome.state;
      return outcome.output;
    };
    const adopt = () => step('adopt', { checkpoint: id, wrapper });

    if (!produces && !['absent', 'late-escape'].includes(scenario)) {
      assert.throws(adopt, /missing prerequisites/u);
      return;
    }
    const prepared = adopt();

    assert.equal(prepared.prerequisites.local[1].artifacts[0].available, false);
    assert.equal(prepared.prerequisites.local[1].artifacts[0].deferred, true);
    assert.equal(existsSync(join(worktree, path)), false);
    if (process.platform !== 'darwin') return;
    step('bind', 'st_b');
    result = { ...value.commitChange(), verification: commands.map(command => ({ command, status: 'passed' })) };
    assert.equal(step('return').status, 'accepted');
    if (!produces) {
      assert.throws(() => step('verify'), /unavailable prerequisite.*prisma/u);
      assert.equal(existsSync(join(toolDir, 'consumed')), false);
    } else {
      assert.equal(step('verify').status, 'captured');
      assert.equal(existsSync(join(toolDir, 'consumed')), true);
      assert.equal(existsSync(join(worktree, path)), false);
    }
  });
}

for (const committed of [false, true]) test(`checkpoint adoption: ${committed ? 'committed' : 'dirty'} candidate is input only`, t => {
  const value = completion(t);
  const { result: unused, ...wrapper } = { ...value.wrapper, stage: 'implement' };
  const { root, worktree } = value;
  writeFileSync(join(value.toolDir, 'fixture-tool'), '#!/bin/sh\nexec grep -qx "export const value = 3;" "$1"\n');
  const previousPath = process.env.PATH;
  process.env.PATH = `${value.toolDir}:${previousPath}`;
  t.after(() => { process.env.PATH = previousPath; });
  const contract = createPreflight({ ...wrapper.contract, base_sha: wrapper.input.starting_head_sha });
  wrapper.contract = contract;
  wrapper.input.preflight_sha256 = contract.sha256;
  writeFileSync(wrapper.accepted_contract_path, JSON.stringify(contract));
  const stateEntry = { issue: 42, branch: 'issue-42', facts: { preflight: { value: contract } } };
  const getCheckpoint = () => checkpoint(root, { lane_id: 'fixture' }, stateEntry).id;
  let state;
  let result;
  const observeTask = (_root, id, _marker, previous) => ({
    identity: previous ?? { id, parent: 'new-lead', child: 'new-worker', epoch: 1 },
    task: { status: previous ? 'completed' : 'running', final_response: previous ? JSON.stringify(result) : null },
  });
  const step = (action, arg) => {
    const outcome = preparation.recoveryStep(root, contract, state, action, arg, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  if (committed) result = value.commitChange();
  else writeFileSync(join(worktree, 'source.mjs'), 'export const value = 3;\n');
  const id = getCheckpoint();
  const prepared = step('adopt', { checkpoint: id, wrapper });
  assert.equal(prepared.status, 'prepared');
  assert.equal(state.stage, 'open');
  assert.throws(() => step('adopt', { checkpoint: id, wrapper }), /terminal return/);
  writeFileSync(join(worktree, 'other.txt'), 'foreign edit');
  assert.throws(() => step('bind', 'st_b'), /out-of-scope/);
  unlinkSync(join(worktree, 'other.txt'));
  step('bind', 'st_b');
  if (!committed) result = value.commitChange();
  if (process.platform === 'linux') {
    assert.equal(step('return').status, 'blocked');
    assert.equal(state.stage, 'return-pending');
  } else {
    assert.equal(step('return').status, 'accepted');
    assert.throws(() => step('record', result), /fresh independent verification/);
    assert.equal(step('verify').status, 'captured');
    assert.equal(step('record', result).status, 'accepted');
    assert.equal(state.stage, 'recorded');
  }
});

for (const [altered, timedOut] of [[false, false], [true, false], [false, true]]) test(`checkpoint adoption: settled Node failure -> ${
  altered ? 'reject altered upstream merge' : timedOut ? 'authenticate the timeout and rerun every check' : 'one exact upstream integration and full revalidation'}`,
  { skip: process.platform !== 'darwin' }, async t => {
    const value = completion(t);
    const { worktree, toolDir } = value;
    const root = realpathSync(value.root);
    const { result: unused, ...wrapper } = { ...value.wrapper, stage: 'implement' };
    writeFileSync(join(worktree, 'baseline.test.mjs'), 'throw new Error();\n');
    git(worktree, 'add', 'baseline.test.mjs');
    git(worktree, 'commit', '-qm', 'broken baseline');
    const anchor = git(worktree, 'rev-parse', 'HEAD');
    wrapper.input.starting_head_sha = anchor;
    const requirement = wrapper.contract.validation_requirements[0];
    const contract = createPreflight({ ...wrapper.contract, base_sha: anchor,
      validation: ['node focused check', 'after Node'],
      validation_requirements: [{ ...requirement, command: 'PATH="$PATH:/bin" pnpm test:node' },
        { ...requirement, validation: 'after Node' }] });
    wrapper.contract = contract;
    wrapper.input.preflight_sha256 = contract.sha256;
    writeFileSync(wrapper.accepted_contract_path, JSON.stringify(contract));
    const agent = join(root, 'native');
    const lead = join(agent, 'sessions/lead.jsonl');
    const store = join(agent, 'projects', `${root.split('/').at(-1)}-${hash(root).slice(0, 12)}`, 'senpi-task');
    mkdirSync(dirname(lead), { recursive: true });
    mkdirSync(join(store, 'tasks'), { recursive: true });
    writeFileSync(lead, JSON.stringify({ type: 'session', id: 'lead', cwd: root }));
    for (const [key, data] of Object.entries({ OMO_CODING_AGENT_DIR: agent, PI_SESSION_FILE: lead,
      PI_SESSION_ID: 'lead', PATH: `${toolDir}:${process.env.PATH}` })) {
      const prior = process.env[key];
      t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
      process.env[key] = data;
    }
    const native = (id, marker, result) => {
      const session = join(store, 'children', id, 'sessions', id, 'session.jsonl');
      mkdirSync(dirname(session), { recursive: true });
      const header = { type: 'session', id, spawnedBy: { taskId: id, parentSessionId: 'lead', rootSessionId: 'lead' } };
      const text = JSON.stringify(result);
      writeFileSync(session, [header, ...(result ? [{ message: { role: 'assistant', content: [{ type: 'text', text }] } }] : [])]
        .map(row => JSON.stringify(row)).join('\n'));
      writeFileSync(join(store, 'tasks', `${id}.json`), JSON.stringify({ task_id: id, agent_type: 'fluo-issue-implementer',
        parent_session_id: 'lead', root_session_id: 'lead', child_session_id: id, background_mode: 'background',
        spawn_spec: { prompt: marker, cwd: root }, host_session: { session_path: session }, run_start_epoch: 0,
        notification: { run_epoch: 0 }, ...(result ? { status: 'completed', terminal_at: '2026-12-01T00:00:00.000Z',
          final_response: text } : { status: 'running' }) }));
    };
    writeFileSync(join(toolDir, 'pnpm'), `#!/bin/sh
grep -qx 'export {};' baseline.test.mjs && exit 0
${timedOut ? `echo '✖ worker closes (20.8ms)'
echo 'ℹ tests 1'
echo 'ℹ suites 0'
echo 'ℹ pass 0'
echo 'ℹ fail 0'
echo 'ℹ cancelled 1'
echo 'ℹ skipped 0'
echo 'ℹ todo 0'
echo 'ℹ duration_ms 100.5'` : "echo 'ℹ fail 1'"}
echo '✖ failing tests:'
echo 'test at baseline.test.mjs:1:1'
${timedOut ? `echo '✖ worker closes (20.8ms)'
echo "  'test timed out after 20ms'"` : ''}
exit 1
`, { mode: 0o755 });
    writeFileSync(join(toolDir, 'fixture-tool'), '#!/bin/sh\nexit 0\n');
    const snapshot = () => checkpoint(root, { lane_id: 'fixture' },
      { issue: 42, branch: 'issue-42', facts: { preflight: { value: contract } } }).id;
    let state;
    const step = (action, arg) => {
      const outcome = preparation.recoveryStep(root, contract, state, action, arg);
      state = outcome.state;
      return outcome.output;
    };
    const candidate = value.commitChange();
    candidate.verification.push({ command: 'after Node', status: 'passed' });
    const first = step('adopt', { wrapper, checkpoint: snapshot() });
    native('st_a', first.marker);
    step('bind', 'st_a');
    native('st_a', first.marker, candidate);
    const command = await runningCommand(t, worktree);
    assert.deepEqual(step('return').reasons, ['running-processes']);
    await command.stop();
    assert.equal(step('return').status, 'accepted');
    assert.equal(step('verify').status, 'incomplete');
    const prior = structuredClone(state);
    const dir = join(root, '.omo/implementation-recovery', state.id);
    const upstream = join(root, 'upstream');
    git(root, 'worktree', 'add', '-q', '--detach', upstream, anchor);
    writeFileSync(join(upstream, 'baseline.test.mjs'), 'export {};\n');
    git(upstream, 'add', 'baseline.test.mjs');
    git(upstream, 'commit', '-qm', 'fix baseline');
    const repair = git(upstream, 'rev-parse', 'HEAD');
    const adopt = (upstreamRepair) => step('adopt', { wrapper, checkpoint: snapshot(), upstreamRepair });

    assert.throws(() => adopt(repair), /ancestor|upstream/);
    git(root, 'update-ref', 'refs/remotes/origin/main', repair);
    assert.throws(() => adopt(), /repair/);
    assert.throws(() => adopt(anchor), /repair|upstream/);
    for (const file of ['admission-observation-1.json', 'adopt-0.json', 'adopt-0.stdout', 'adopt-0.stderr']) {
      const path = join(dir, file);
      const bytes = readFileSync(path);
      fs.appendFileSync(path, 'changed');
      assert.throws(() => adopt(repair), /artifact/);
      writeFileSync(path, bytes);
    }
    native('st_a', first.marker, { ...candidate, head_sha: anchor });
    assert.throws(() => adopt(repair), /terminal/);
    native('st_a', first.marker, candidate);
    writeFileSync(join(worktree, 'source.mjs'), 'dirty');
    assert.throws(() => adopt(repair), /clean|dirty/);
    git(worktree, 'restore', 'source.mjs');

    const fresh = adopt(repair);

    assert.deepEqual(state.history, [prior]);
    assert.equal(fresh.upstreamRepair, repair);
    assert.notEqual(first.marker, fresh.marker);
    native('st_b', fresh.marker);
    const beforeBind = state;
    step('bind', 'st_b');
    if (!altered) {
      const dispatch = state.dispatch;
      const path = join(root, '.omo/implementation-recovery', state.id, 'dispatch.json');
      const bytes = readFileSync(path);
      state = beforeBind; // The capture survived, but the lane save did not.
      native('st_c', fresh.marker);
      assert.throws(() => step('bind', 'st_c'), /interrupted binding belongs to a different worker/);
      assert.equal(step('bind', 'st_b').status, 'captured');
      assert.deepEqual(state.dispatch, dispatch);
      assert.deepEqual(readFileSync(path), bytes);
    }
    assert.throws(() => adopt(repair), /already/);
    git(worktree, 'merge', '--no-ff', '--no-edit', '-q', ...(altered ? ['-s', 'ours'] : []), repair);
    const head = git(worktree, 'rev-parse', 'HEAD');
    const result = { ...candidate, head_sha: head, commit_sha: head };
    native('st_b', fresh.marker, result);
    if (altered) {
      const blocked = step('return');
      assert.equal(blocked.status, 'blocked');
      assert.match(blocked.error, /exact upstream repair merge/);
      assert.throws(() => adopt(repair), /already/);
      return;
    }
    assert.equal(step('return').status, 'accepted');
    assert.throws(() => step('record', result), /fresh independent verification/);
    assert.equal(step('verify').checks.length, 2);
    const failed = join(dir, 'adopt-0.stdout');
    const original = readFileSync(failed);
    fs.appendFileSync(failed, 'late change');
    assert.throws(() => step('record', result), /artifact/);
    writeFileSync(failed, original);
    assert.equal(step('record', result).status, 'accepted');
  });

for (const retry of [false, true]) test(`checkpoint adoption: unchanged failed validation -> ${retry ? 'no second handoff' : 'fresh verification'}`, t => {
  const value = completion(t);
  const { root, worktree, toolDir } = value;
  const { result: unused, ...wrapper } = { ...value.wrapper, stage: 'implement' };
  const contract = createPreflight({ ...wrapper.contract, base_sha: wrapper.input.starting_head_sha });
  wrapper.contract = contract;
  wrapper.input.preflight_sha256 = contract.sha256;
  writeFileSync(wrapper.accepted_contract_path, JSON.stringify(contract));
  const oldPath = process.env.PATH;
  process.env.PATH = `${toolDir}:${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });
  const entry = { issue: 42, branch: 'issue-42', facts: { preflight: { value: contract } } };
  const snapshot = () => checkpoint(root, { lane_id: 'fixture' }, entry).id;
  let state;
  let result;
  const observe = (_root, id, _marker, previous) => ({
    identity: previous ?? { id, parent: 'lead', child: `${id}-session`, epoch: 0 },
    task: { status: previous ? 'completed' : 'running', final_response: previous ? JSON.stringify(result) : null },
  });
  const step = (action, arg) => {
    const outcome = preparation.recoveryStep(root, contract, state, action, arg, observe);
    state = outcome.state;
    return outcome.output;
  };
  step('open', wrapper);
  step('bind', 'st_a');
  const candidate = value.commitChange();
  assert.deepEqual(step('return').reasons, ['missing-result']);
  const failure = step('failure', 'node focused check');
  assert.equal(failure.exit_code, 99);
  const prior = structuredClone(state);
  const stream = join(root, '.omo/implementation-recovery', prior.id, failure.stderr.path);
  const original = readFileSync(stream);
  const adopt = () => step('adopt', { wrapper, checkpoint: snapshot() });
  fs.appendFileSync(stream, 'altered');
  assert.throws(adopt, /artifact|evidence/);
  writeFileSync(stream, original);
  writeFileSync(join(worktree, 'source.mjs'), 'changed');
  assert.throws(adopt, /clean|changed|dirty/);
  git(worktree, 'restore', 'source.mjs');
  assert.equal(adopt().status, 'prepared');
  assert.deepEqual(state.history, [prior]);
  assert.deepEqual(readFileSync(stream), original);
  assert.throws(() => step('record', candidate), /recovery|adoption/);
  assert.throws(() => step('bind', 'st_a'), /fresh live worker/);
  fs.appendFileSync(stream, 'late change');
  assert.throws(() => step('bind', 'st_b'), /artifact|evidence/);
  writeFileSync(stream, original);
  step('bind', 'st_b');
  result = candidate;
  writeFileSync(join(worktree, 'source.mjs'), 'export const value = 4;\n');
  git(worktree, 'commit', '-qam', 'different candidate');
  const moved = git(worktree, 'rev-parse', 'HEAD');
  result = { ...candidate, head_sha: moved, commit_sha: moved };
  assert.throws(() => step('return'), /candidate identity changed/);
  git(worktree, 'checkout', '-q', '-B', 'issue-42', candidate.head_sha);
  if (retry) {
    result = undefined;
    assert.ok(['incomplete', 'blocked'].includes(step('return').status));
    assert.throws(adopt, /failed candidate already handed off/);
    assert.deepEqual(readFileSync(stream), original);
    return;
  }
  result = candidate;
  if (process.platform === 'linux') {
    assert.equal(step('return').status, 'blocked');
    assert.equal(state.stage, 'return-pending');
  } else {
    assert.equal(step('return').status, 'accepted');
    assert.throws(() => step('record', candidate), /fresh independent verification/);
    writeFileSync(join(toolDir, 'fixture-tool'), '#!/bin/sh\nexec grep -qx "export const value = 3;" "$1"\n');
    assert.equal(step('verify').status, 'captured');
    fs.appendFileSync(stream, 'after verify');
    assert.throws(() => step('record', candidate), /artifact|evidence/);
    writeFileSync(stream, original);
    assert.equal(step('record', candidate).status, 'accepted');
    assert.equal(state.stage, 'recorded');
  }
});

test('implementation recovery: native return survives unavailable process observation', (t) => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  let state;
  let result;
  const identity = { id: 'st_a', parent: 'fixture-lead', child: 'fixture-child', epoch: 0 };
  const observeTask = (_root, _id, _marker, previous) => ({
    identity, task: { status: previous ? 'completed' : 'running',
      final_response: previous ? JSON.stringify(result) : null },
  });
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, assignment.contract, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  step('open', assignment);
  step('bind', 'st_a');
  result = value.commitChange();
  const dir = join(value.root, '.omo/implementation-recovery', state.id);
  const path = process.env.PATH;
  const observer = join(value.toolDir, 'ps');
  writeFileSync(observer, '#!/bin/sh\nexit 71\n');
  chmodSync(observer, 0o755);
  let blocked;
  try {
    process.env.PATH = `${value.toolDir}:${path}`;
    try { blocked = step('return'); }
    catch (error) { blocked = error; }
  } finally { process.env.PATH = path; }
  assert.equal(blocked.kind, 'input-preparation');
  assert.equal(blocked.fix_back_eligible, false);
  const native = readFileSync(join(dir, 'return.json'));
  const contract = readFileSync(join(dir, 'original-contract.json'));
  let admitted;
  assert.doesNotThrow(() => { admitted = step('return'); });
  assert.deepEqual(admitted.result, result);
  assert.equal(state.stage, 'ordinary-completed');
  assert.deepEqual(readFileSync(join(dir, 'return.json')), native);
  assert.deepEqual(readFileSync(join(dir, 'original-contract.json')), contract);
  assert.equal(state.observationFailures.length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir, state.observationFailures[0].path))).kind, 'input-preparation');
  assert.deepEqual(step('record', result).result, result);
});

test('implementation recovery: clean unchanged no-Result assignment can resume', async (t) => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  const command = `${process.execPath} -e 'require("node:assert/strict").match(require("node:fs").readFileSync("source.mjs","utf8"),/value = 3/)'`;
  assignment.contract = createPreflight({ ...assignment.contract,
    base_sha: assignment.input.starting_head_sha,
    validation: ['source'], validation_requirements: [{ validation: 'source', kind: 'local', command,
      prerequisites: { tools: [], artifacts: [] } }] });
  assignment.input.preflight_sha256 = assignment.contract.sha256;
  writeFileSync(assignment.accepted_contract_path, JSON.stringify(assignment.contract));
  let state;
  let terminal = null;
  const observeTask = (_root, id, _marker, previous) => {
    const identity = { id, parent: 'fixture-lead', child: `${id}-child`, epoch: 0 };
    if (previous) assert.deepEqual(previous, identity);
    return { identity, task: { status: previous ? 'completed' : 'running', final_response: terminal } };
  };
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, assignment.contract, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  const opened = step('open', assignment);
  step('bind', 'st_a');
  const incomplete = step('return');
  assert.deepEqual(incomplete.reasons, ['missing-result', 'unchanged-head']);
  const dir = join(value.root, '.omo/implementation-recovery', state.id);
  const originals = ['original.json', 'dispatch.json', 'return.json', 'incomplete.json']
    .map((path) => [path, readFileSync(join(dir, path))]);
  const reject = (action, argument) => assert.throws(() => step(action, argument),
    (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false);
  for (const [path, bytes] of originals) {
    writeFileSync(join(dir, path), '{}');
    reject('prepare');
    writeFileSync(join(dir, path), bytes);
  }
  writeFileSync(join(value.worktree, 'untracked.txt'), 'untracked');
  reject('prepare');
  rmSync(join(value.worktree, 'untracked.txt'));
  writeFileSync(join(value.worktree, 'source.mjs'), 'dirty');
  reject('prepare');
  git(value.worktree, 'add', 'source.mjs');
  reject('prepare');
  git(value.worktree, 'restore', '--staged', '--worktree', 'source.mjs');
  git(value.worktree, 'checkout', '--detach', '-q');
  reject('prepare');
  git(value.worktree, 'checkout', '-q', assignment.input.branch);
  const running = await runningCommand(t, value.worktree);
  reject('prepare');
  await running.stop();
  const prepared = step('prepare');
  assert.equal(prepared.status, 'prepared');
  assert.deepEqual(prepared.input, assignment.input);
  assert.deepEqual(prepared.contract, assignment.contract);
  assert.notEqual(prepared.marker, opened.marker);
  reject('prepare');
  reject('bind', 'st_a');
  const lane = (saved) => ({ version: 4, lane_id: assignment.input.lane_id, base_branch: assignment.input.base_branch,
    issues: { [assignment.input.issue_number]: { facts: {
      preflight: { value: assignment.contract }, 'implementation-recovery': { value: saved },
    } } } });
  const waitingState = state;
  const worker = observeTask(value.root, 'st_b', prepared.marker, null);
  const release = (saved, observed = worker, marker = prepared.marker) =>
    preparation.observeResumeRelease(value.root, lane(saved), assignment.input.issue_number,
      marker, worker.identity, () => observed);
  assert.equal(release(waitingState).released, false);
  step('bind', 'st_b');
  // The append-only artifact exists, but a reader of the old durable lane
  // state must remain waiting until the lead persists the binding.
  assert.equal(release(waitingState).released, false);
  assert.equal(release(state).released, true);
  const firstRelease = (observed) =>
    preparation.observeResumeRelease(value.root, lane(state), assignment.input.issue_number,
      prepared.marker, undefined, () => observed);
  assert.equal(firstRelease(worker).released, true);
  for (const observed of [
    observeTask(value.root, 'st_c', prepared.marker, null),
    { ...worker, identity: { ...worker.identity, epoch: 1 } },
    { ...worker, identity: { ...worker.identity, child: 'other-child' } },
  ]) assert.throws(() => firstRelease(observed), (error) =>
    error.kind === 'input-preparation' && error.fix_back_eligible === false
      && error.message.includes('persisted binding does not release this worker'));
  for (const observed of [
    observeTask(value.root, 'st_a', opened.marker, null),
    observeTask(value.root, 'st_c', prepared.marker, null),
    { ...worker, identity: { ...worker.identity, epoch: 1 } },
    { ...worker, identity: { ...worker.identity, parent: 'other-lead' } },
    { ...worker, task: { status: 'completed' } },
  ]) assert.throws(() => release(state, observed), { kind: 'input-preparation' });
  assert.throws(() => release(state, worker, opened.marker), { kind: 'input-preparation' });
  reject('bind', 'st_b');
  const result = value.commitChange();
  result.verification = [{ command, status: 'passed' }];
  terminal = JSON.stringify(result);
  const returned = step('return');
  assert.equal(returned.kind, 'recovery-return', returned.error);
  reject('return');
  reject('record', result);
  reject('admit');
  assert.equal(step('verify').receipts[0].status, 'passed');
  reject('verify');
  assert.deepEqual(step('admit').result, result);
  assert.deepEqual(step('record', result).result, result);
  assert.equal(state.stage, 'recorded');
  for (const [path, bytes] of originals) {
    assert.deepEqual(readFileSync(join(dir, path)), bytes);
  }
});

test('implementation recovery: original valid Result can be readmitted after normal process settlement', async (t) => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  const accepted = assignment.contract;
  let state;
  let result;
  let nativeReturns = 0;
  const identity = { id: 'st_a', parent: 'fixture-lead', child: 'fixture-child', epoch: 0 };
  const observeTask = (_root, _id, _marker, previous) => {
    if (previous) nativeReturns += 1;
    return { identity, task: { status: previous ? 'completed' : 'running',
      final_response: previous ? JSON.stringify(result) : null } };
  };
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, accepted, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  step('open', assignment);
  step('bind', 'st_a');
  result = value.commitChange();
  const command = await runningCommand(t, value.worktree);
  let initial;
  assert.doesNotThrow(() => { initial = step('return'); });
  assert.deepEqual(initial.reasons, ['running-processes']);
  assert.equal(initial.result.valid, true);
  const dir = join(value.root, '.omo/implementation-recovery', state.id);
  const originalReturn = readFileSync(join(dir, 'return.json'));
  const originalAdmission = readFileSync(join(dir, 'incomplete.json'));
  // A fresh admission must still authenticate the original raw return and
  // observe the assigned branch, not merely acknowledge process settlement.
  writeFileSync(join(dir, 'return.json'), '{}');
  assert.throws(() => step('return'), (error) => error.kind === 'input-preparation');
  writeFileSync(join(dir, 'return.json'), originalReturn);
  git(value.worktree, 'checkout', '--detach', '-q');
  assert.throws(() => step('return'), (error) => error.kind === 'input-preparation');
  git(value.worktree, 'checkout', '-q', assignment.input.branch);
  let transient;
  assert.doesNotThrow(() => { transient = step('return'); });
  assert.deepEqual(transient.reasons, ['running-processes']);
  assert.equal(state.stage, 'incomplete');
  await command.stop();
  let settled;
  assert.doesNotThrow(() => { settled = step('return'); });
  assert.deepEqual(settled.result, result);
  assert.equal(state.stage, 'ordinary-completed');
  assert.equal(nativeReturns, 1);
  assert.deepEqual(readFileSync(join(dir, 'return.json')), originalReturn);
  assert.deepEqual(readFileSync(join(dir, 'incomplete.json')), originalAdmission);
  assert.equal(state.admissionObservations.length, 2);
  assert.deepEqual(state.admissionObservations.map(({ path }) =>
    JSON.parse(readFileSync(join(dir, path), 'utf8')).status), ['incomplete', 'accepted']);
  assert.deepEqual(step('record', result).result, result);
  assert.equal(state.stage, 'recorded');
});

test('implementation recovery: one narrated terminal Result requires fresh authenticated admission and preserves the failed parse', async (t) => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  const accepted = assignment.contract;
  let state;
  let raw;
  const identity = { id: 'st_a', parent: 'fixture-lead', child: 'fixture-child', epoch: 0 };
  const observeTask = (_root, _id, _marker, previous) => ({
    identity, task: { status: previous ? 'completed' : 'running', final_response: previous ? raw : null },
  });
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, accepted, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  step('open', assignment);
  step('bind', 'st_a');
  const result = value.commitChange();
  const good = `Implementation finished; focused checks retained.\n${JSON.stringify(result, null, 2)}`;
  raw = good;
  const command = await runningCommand(t, value.worktree);
  assert.deepEqual(step('return').reasons, ['missing-result', 'running-processes']);
  const dir = join(value.root, '.omo/implementation-recovery', state.id);
  const originalReturn = readFileSync(join(dir, 'return.json'));
  const originalAdmission = readFileSync(join(dir, 'incomplete.json'));
  assert.throws(() => step('recover-format'), /Result remains incomplete/u);
  await command.stop();
  raw = `${good}\nExtraneous terminal text`;
  assert.throws(() => step('recover-format'), /native terminal return changed/u);
  raw = good;
  assert.deepEqual(step('recover-format').result, result);
  assert.equal(state.stage, 'ordinary-completed');
  assert.deepEqual(readFileSync(join(dir, 'return.json')), originalReturn);
  assert.deepEqual(readFileSync(join(dir, 'incomplete.json')), originalAdmission);
  assert.throws(() => step('record', { ...result, head_sha: assignment.input.starting_head_sha }), /differs from native return/u);
  assert.deepEqual(step('record', result).result, result);
  assert.equal(state.stage, 'recorded');
});

test('implementation recovery: explicit scope reconciliation preserves staged evidence and requires a new bound worker', t => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  const previous = createPreflight({ ...assignment.contract,
    scope: ['source.mjs'], predicted_files: ['source.mjs'], non_scope: ['tooling/'] });
  assignment.contract = previous;
  assignment.input.preflight_sha256 = previous.sha256;
  writeFileSync(assignment.accepted_contract_path, JSON.stringify(previous));
  const added = ['tooling/fixture.txt'];
  const current = createPreflight({ ...previous, scope: [...previous.scope, ...added],
    predicted_files: [...previous.predicted_files, ...added], non_scope: [],
    acceptance: [...previous.acceptance, 'Update only the cited companion fixture.'] });
  const amendmentPath = join(value.root, 'amended-contract.json');
  writeFileSync(amendmentPath, JSON.stringify(current));
  let accepted = previous;
  let state;
  let raw;
  const identity = { id: 'st_a', parent: 'fixture-lead', child: 'fixture-child', epoch: 0 };
  const nextIdentity = { ...identity, id: 'st_b', child: 'fixture-child-b' };
  const observeTask = (_root, id, _marker, bound) => ({
    identity: id === 'st_a' ? identity : nextIdentity,
    task: { status: bound ? 'completed' : 'running', final_response: bound ? raw : null },
  });
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, accepted, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  step('open', assignment);
  step('bind', 'st_a');
  writeFileSync(join(value.worktree, 'source.mjs'), 'export const value = 3;\n');
  git(value.worktree, 'add', 'source.mjs');
  const staged = git(value.worktree, 'write-tree');
  const input = assignment.input;
  raw = JSON.stringify({ status: 'blocked', kind: 'input-preparation', fix_back_eligible: false, result: null,
    issue_number: input.issue_number, lane_id: input.lane_id, branch: input.branch, worktree: input.worktree,
    preflight_sha256: previous.sha256, starting_head_sha: input.starting_head_sha, head_sha: input.starting_head_sha,
    commit_sha: null, blocker: { classification: 'scope-conflict', required_scope_review: added },
    implementation: { staged_tree_sha: staged, staged_files: ['source.mjs'] } });
  assert.deepEqual(step('return').reasons, ['missing-result', 'unchanged-head', 'dirty-worktree']);
  const oldId = state.id;
  const oldDirectory = join(value.root, '.omo/implementation-recovery', oldId);
  const before = readFileSync(join(oldDirectory, 'incomplete.json'));
  const amendment = { contract: current, approvedPaths: added, reason: 'Explicit companion approval',
    accepted_contract_path: amendmentPath };
  assert.throws(() => step('reconcile-scope', { ...amendment, approvedPaths: ['tooling/other.txt'] }), { kind: 'input-preparation' });
  writeFileSync(join(value.worktree, 'source.mjs'), 'unexpected change\n');
  assert.throws(() => step('reconcile-scope', amendment), { kind: 'input-preparation' });
  git(value.worktree, 'checkout', '--', 'source.mjs');
  const prepared = step('reconcile-scope', amendment);
  accepted = current;
  assert.equal(prepared.scope_recovery.staged_tree_sha, staged);
  assert.notEqual(state.id, oldId);
  assert.deepEqual(readFileSync(join(oldDirectory, 'incomplete.json')), before);
  assert.throws(() => step('bind', 'st_a'), { kind: 'input-preparation' });
  step('bind', 'st_b');
  const lane = { version: 4, lane_id: input.lane_id, base_branch: input.base_branch,
    issues: { [input.issue_number]: { facts: { preflight: { value: current },
      'implementation-recovery': { value: state } } } } };
  assert.throws(() => preparation.observeResumeRelease(value.root, lane, input.issue_number, prepared.marker,
    null, () => ({ identity, task: { status: 'running' } })), { kind: 'input-preparation' });
  assert.equal(preparation.observeResumeRelease(value.root, lane, input.issue_number, prepared.marker,
    null, () => ({ identity: nextIdentity, task: { status: 'running' } })).released, true);
  mkdirSync(join(value.worktree, 'tooling'));
  writeFileSync(join(value.worktree, added[0]), 'synchronized fixture\n');
  git(value.worktree, 'add', added[0]);
  const result = value.commitChange();
  result.preflight_sha256 = current.sha256;
  result.changed_files = ['source.mjs', added[0]];
  raw = JSON.stringify(result);
  assert.deepEqual(step('return').result, result);
  assert.deepEqual(step('record', result).result, result);
  assert.equal(state.stage, 'recorded');
});

for (const [name, narrative] of [
  ['multiple objects', result => `First object: {}\n${JSON.stringify(result)}`],
  ['trailing prose', result => `Completed.\n${JSON.stringify(result)}\nNot a final Result.`],
]) test(`implementation recovery: narrated return with ${name} remains blocked`, t => {
  const value = completion(t);
  const { result: _result, ...assignment } = { ...value.wrapper, stage: 'implement' };
  const accepted = assignment.contract;
  let state;
  let raw;
  const identity = { id: 'st_a', parent: 'fixture-lead', child: 'fixture-child', epoch: 0 };
  const observeTask = (_root, _id, _marker, previous) => ({
    identity, task: { status: previous ? 'completed' : 'running', final_response: previous ? raw : null },
  });
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, accepted, state, action, argument, observeTask);
    state = outcome.state;
    return outcome.output;
  };
  step('open', assignment);
  step('bind', 'st_a');
  raw = narrative(value.commitChange());
  assert.deepEqual(step('return').reasons, ['missing-result']);
  assert.throws(() => step('recover-format'), { kind: 'input-preparation' });
  assert.equal(state.stage, 'incomplete');
});

test('implementation recovery: prospective task custody, official correction and independent exact-head execution', async (t) => {
  const value = completion(t);
  const oldCommand = `${process.execPath} -e 'const a=require("node:assert/strict");a.equal("item2".match(/^[a-z]+$/)?.[0],"item2")'`;
  const newCommand = oldCommand.replace('[a-z]', '[a-z0-9]');
  const second = `${process.execPath} -e 'require("node:assert/strict").match(require("node:fs").readFileSync("source.mjs","utf8"),/value = 3/);console.log("verified");console.error("diagnostic")'`;
  const requirement = (validation, command) => ({ validation, command, kind: 'local',
    prerequisites: { tools: [], artifacts: [] } });
  const original = createPreflight({ ...value.wrapper.contract,
    base_sha: value.wrapper.input.starting_head_sha, validation: ['classification', 'source'],
    validation_requirements: [requirement('classification', oldCommand), requirement('source', second)] });
  const current = createPreflight({ ...original,
    validation_requirements: [requirement('classification', newCommand), requirement('source', second)] });
  value.wrapper.input.preflight_sha256 = original.sha256;
  writeFileSync(value.wrapper.accepted_contract_path, JSON.stringify(original));
  const assignment = { ...value.wrapper, stage: 'implement', contract: original };
  delete assignment.result;
  let accepted = original;
  let state;
  let marker;
  let terminal = null;
  let nativeReturns = 0;
  const observeTask = (_root, id, binding, previous) => {
    assert.equal(binding, marker);
    assert.ok(['st_a', 'st_b'].includes(id));
    const identity = { id, parent: 'fixture-lead', child: `${id}-child`, epoch: 0,
      prompt_sha256: 'fixture', sessionPath: 'fixture' };
    if (previous) {
      nativeReturns += 1;
      assert.deepEqual(previous, identity);
    }
    return { identity, task: { status: previous ? 'completed' : 'running',
      final_response: previous ? terminal : null }, header: { id: identity.child } };
  };
  const step = (action, argument) => {
    const outcome = preparation.recoveryStep(value.root, accepted, state, action, argument, observeTask);
    state = outcome.state;
    if (outcome.output.marker) marker = outcome.output.marker;
    return outcome.output;
  };
  const reject = (action, argument, altered = state) => assert.throws(
    () => preparation.recoveryStep(value.root, accepted, altered, action, argument, observeTask),
    (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false);
  const opened = step('open', assignment);
  assert.equal(opened.status, 'prepared');
  const dir = join(value.root, '.omo/implementation-recovery', state.id);
  assert.throws(() => preparation.recoveryStep(value.root, accepted, state, 'bind', 'st_f00'),
    (error) => error.kind === 'input-preparation');
  step('bind', 'st_a');
  const result = value.commitChange();
  terminal = 'The classification command failed; no completed Result.';
  const incomplete = step('return');
  assert.equal(incomplete.kind, 'incomplete-run');
  assert.equal(incomplete.result.present, false);
  reject('return');
  reject('correct', { contract: current, reason: 'Preserve classification coverage' });
  const failed = step('failure', 'classification');
  assert.equal(failed.exit_code, 1);
  assert.match(readFileSync(join(dir, failed.stderr.path), 'utf8'), /AssertionError/u);
  for (const patch of [
    { scope: ['source.mjs', 'outside.mjs'] },
    { non_scope: ['outside.mjs'] }, { predicted_files: [] }, { acceptance: ['new acceptance'] },
    { issue: 43 }, { issue_sha256: 'd'.repeat(64) }, { base_sha: value.base },
    { omitted_axes: { verification: 'omitted' }, active_axes: ['contract', 'code'] },
    { validation_requirements: [requirement('classification', newCommand),
      { validation: 'source', kind: 'ci-only', check: 'Verify', reason: 'moved' }] },
  ]) {
    assert.throws(() => {
      const changed = createPreflight({ ...current, ...patch });
      preparation.recoveryStep(value.root, accepted, state, 'correct', { contract: changed, reason: 'not enough' }, observeTask);
    });
  }
  step('correct', { contract: current, reason: 'Correct the character class while keeping the exact equality assertion' });
  accepted = current;
  const prepared = step('prepare');
  assert.equal(prepared.input.starting_head_sha, original.base_sha);
  assert.equal(prepared.candidate.head_sha, result.head_sha);
  reject('bind', 'st_a');
  step('bind', 'st_b');
  result.preflight_sha256 = current.sha256;
  result.verification = current.validation_requirements.map(({ command }) => ({ command, status: 'passed' }));
  terminal = JSON.stringify(result);
  const observerPath = process.env.PATH;
  writeFileSync(join(value.toolDir, 'ps'), '#!/bin/sh\nexit 71\n');
  chmodSync(join(value.toolDir, 'ps'), 0o755);
  try {
    process.env.PATH = `${value.toolDir}:${observerPath}`;
    const blocked = step('return');
    assert.equal(blocked.kind, 'input-preparation');
    assert.equal(blocked.fix_back_eligible, false);
    assert.equal(state.stage, 'followup-return-pending');
  } finally { process.env.PATH = observerPath; }
  const pendingReturn = readFileSync(join(dir, 'followup-return.json'));
  writeFileSync(join(dir, 'followup-return.json'), '{}');
  reject('return');
  writeFileSync(join(dir, 'followup-return.json'), pendingReturn);
  const pendingCommand = await runningCommand(t, value.worktree);
  let followupIncomplete;
  assert.doesNotThrow(() => { followupIncomplete = step('return'); });
  assert.deepEqual(followupIncomplete.reasons, ['running-processes']);
  assert.equal(followupIncomplete.result.valid, true);
  assert.equal(state.stage, 'followup-incomplete');
  const initialFollowupAdmission = readFileSync(join(dir, 'followup-admission.json'));
  const initialFollowupReturn = readFileSync(join(dir, 'followup-return.json'));
  assert.deepEqual(initialFollowupReturn, pendingReturn);
  reject('verify');
  let transient;
  assert.doesNotThrow(() => { transient = step('return'); });
  assert.deepEqual(transient.reasons, ['running-processes']);
  await pendingCommand.stop();
  let settled;
  assert.doesNotThrow(() => { settled = step('return'); });
  assert.equal(settled.kind, 'recovery-return');
  assert.equal(state.stage, 'returned');
  assert.equal(state.followupAdmissionObservations.length, 2);
  assert.equal(nativeReturns, 2);
  assert.deepEqual(readFileSync(join(dir, 'followup-admission.json')), initialFollowupAdmission);
  assert.deepEqual(readFileSync(join(dir, 'followup-return.json')), initialFollowupReturn);
  reject('admit');
  const verification = step('verify');
  assert.equal(verification.receipts.length, 2);
  assert.ok(verification.receipts.every(({ exit_code, complete }) => exit_code === 0 && complete));
  const last = verification.receipts[1];
  assert.equal(readFileSync(join(dir, last.stdout.path), 'utf8'), 'verified\n');
  assert.equal(readFileSync(join(dir, last.stderr.path), 'utf8'), 'diagnostic\n');
  reject('admit', undefined, { ...state, receipts: state.receipts.slice(0, 1) });
  reject('admit', undefined, { ...state, receipts: [state.receipts[0], state.receipts[0]] });
  reject('admit', undefined, { ...state, receipts: [state.failure, state.receipts[1]] });
  reject('admit', undefined, { ...state, candidate: { ...state.candidate, tree_sha: '0'.repeat(40) } });
  reject('verify'); // The same run cannot overwrite its receipts.
  const contractFile = join(dir, 'current-contract.json');
  const currentBytes = readFileSync(contractFile);
  writeFileSync(contractFile, JSON.stringify(original));
  reject('admit');
  writeFileSync(contractFile, currentBytes);
  const returnFile = join(dir, state.followupReturn.path);
  const returnBytes = readFileSync(returnFile);
  const forged = JSON.parse(returnBytes);
  forged.result.changed_files = ['invented.mjs'];
  const forgedBytes = Buffer.from(JSON.stringify(forged));
  writeFileSync(returnFile, forgedBytes);
  reject('admit', undefined, { ...state, followupReturn: { ...state.followupReturn,
    bytes: forgedBytes.length, sha256: hash(forgedBytes) } });
  writeFileSync(returnFile, returnBytes);
  writeFileSync(join(dir, last.stderr.path), 'truncated');
  reject('admit');
  writeFileSync(join(dir, last.stderr.path), 'diagnostic\n');
  writeFileSync(join(value.worktree, 'source.mjs'), 'dirty');
  reject('admit');
  git(value.worktree, 'checkout', '--', 'source.mjs');
  const running = await runningCommand(t, value.worktree);
  reject('admit');
  await running.stop();
  const moved = `${dir}-moved`;
  renameSync(dir, moved);
  symlinkSync(moved, dir);
  reject('admit');
  unlinkSync(dir);
  renameSync(moved, dir);
  assert.deepEqual(step('admit').result, result);
  reject('record', { ...result, changed_files: ['invented.mjs'] });
  assert.deepEqual(step('record', result).result, result);
  assert.equal(state.stage, 'recorded');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'incomplete.json'), 'utf8')), incomplete);
});

for (const mode of ['implement', 'fix-back']) {
  test(`#4139 completion API/CLI: ${mode} result with live command -> accepts same assignment only after close`, async (t) => {
    const value = completion(t, mode);
    value.wrapper.result = value.commitChange();
    const sibling = `${value.worktree}-sibling`;
    git(value.root, 'worktree', 'add', '--quiet', '--detach', sibling, value.wrapper.result.head_sha);
    await runningCommand(t, sibling);
    const command = await runningCommand(t, value.worktree);
    const before = git(value.worktree, 'rev-parse', 'HEAD');

    const blocked = preparation.prepareImplementResult(value.wrapper);
    assert.equal(blocked.kind, 'incomplete-run');
    assert.deepEqual(blocked.reasons, ['running-processes']);
    assert.deepEqual(blocked.processes.map((entry) => entry.pid).sort((a, b) => a - b),
      [command.pid, command.descendant].sort((a, b) => a - b));
    await command.stop();
    const accepted = preparation.prepareImplementResult(value.wrapper);
    const result = cli(value, 'implement-result', value.wrapper);

    assert.equal(accepted.status, 'accepted');
    assert.equal(accepted.kind, 'implement-result');
    assert.strictEqual(accepted.result, value.wrapper.result);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).result, value.wrapper.result);
    assert.equal(git(value.worktree, 'rev-parse', 'HEAD'), before);
    assert.equal(git(value.worktree, 'status', '--porcelain=v1'), '');
  });
}

test('#4139 completion API: valid result with staged unstaged and untracked paths -> preserves all dirty evidence', (t) => {
  const value = completion(t);
  value.wrapper.result = value.commitChange();
  writeFileSync(join(value.worktree, 'source.mjs'), 'staged\n');
  git(value.worktree, 'add', 'source.mjs');
  writeFileSync(join(value.worktree, 'source.mjs'), 'unstaged\n');
  writeFileSync(join(value.worktree, 'untracked file.txt'), 'untracked\n');

  const output = preparation.prepareImplementResult(value.wrapper);

  assert.equal(output.kind, 'incomplete-run');
  assert.deepEqual(output.reasons, ['dirty-worktree']);
  assert.deepEqual(output.changes, { staged: ['source.mjs'], unstaged: ['source.mjs'], untracked: ['untracked file.txt'] });
  assert.deepEqual(output.result, { present: true, valid: true, error: null });
});

test('#4139 completion API/CLI: malformed result -> incomplete retains validator diagnostic', (t) => {
  const value = completion(t);
  value.wrapper.result = { ...value.commitChange(), extra: true };

  const output = preparation.prepareImplementResult(value.wrapper);
  const result = cli(value, 'implement-result', value.wrapper);

  assert.equal(output.kind, 'incomplete-run');
  assert.deepEqual(output.reasons, ['invalid-result']);
  assert.equal(output.result.present, true);
  assert.equal(output.result.valid, false);
  assert.match(output.result.error, /unknown key extra/u);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stderr).kind, 'incomplete-run');
});

for (const [name, mutate] of [
  ['head', (v) => { v.wrapper.result.head_sha = v.base; v.wrapper.result.commit_sha = v.base; }],
  ['changed-files', (v) => { v.wrapper.result.changed_files = ['fabricated.mjs']; }],
  ['duplicate-files', (v) => { v.wrapper.result.changed_files.push('source.mjs'); }],
  ['branch', (v) => git(v.worktree, 'checkout', '--detach', '-q')],
  ['accepted-contract', (v) => writeFileSync(v.wrapper.accepted_contract_path, '{}')],
  ['binding', (v) => { v.wrapper.input.preflight_sha256 = '0'.repeat(64); }],
  ['result-binding', (v) => { v.wrapper.result.lane_id = 'another-lane'; }],
  ['wrong-repository', (v) => {
    git(v.root, 'worktree', 'remove', '--force', v.worktree);
    mkdirSync(v.worktree);
    git(v.worktree, 'init', '-q', '-b', 'issue-42');
  }],
  ['worktree-symlink', (v) => {
    const moved = `${v.worktree}-moved`;
    git(v.root, 'worktree', 'move', v.worktree, moved);
    symlinkSync(moved, v.worktree);
  }],
  ['scope', (v) => {
    writeFileSync(join(v.worktree, 'outside.mjs'), 'outside\n');
    git(v.worktree, 'add', 'outside.mjs');
    git(v.worktree, 'commit', '-qm', 'outside scope');
    v.wrapper.result.head_sha = git(v.worktree, 'rev-parse', 'HEAD');
    v.wrapper.result.commit_sha = v.wrapper.result.head_sha;
    v.wrapper.result.changed_files = ['outside.mjs', 'source.mjs'];
  }],
  ['history', (v) => {
    git(v.worktree, 'checkout', '--orphan', 'unrelated', '-q');
    git(v.worktree, 'commit', '-qam', 'rewritten root');
    git(v.worktree, 'branch', '-f', 'issue-42');
    git(v.worktree, 'checkout', 'issue-42', '-q');
    v.wrapper.result.head_sha = git(v.worktree, 'rev-parse', 'HEAD');
    v.wrapper.result.commit_sha = v.wrapper.result.head_sha;
  }],
  ['wrapper', (v) => { v.wrapper.extra = true; }],
]) {
  test(`#4139 completion API/CLI: ${name} drift -> non-fixable input-preparation block`, (t) => {
    const value = completion(t);
    value.wrapper.result = value.commitChange();
    mutate(value);

    assert.throws(() => preparation.prepareImplementResult(value.wrapper),
      (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false);
    const result = cli(value, 'implement-result', value.wrapper);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
    assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  });
}

for (const [code, second, expected] of [
  ['ESRCH', 'gone', 'accepted'], ['ESRCH', 'live', /cwd unavailable for live pids/u],
  ['ESRCH', 'failed', /ps failed/u], ['ESRCH', 'malformed', /malformed ps output/u],
  ['ESRCH', 'other workers', 'incomplete-run'],
  ['ENOENT', 'gone', 'accepted'], ['ENOENT', 'live', /cwd unavailable for live pids/u],
  ...['EACCES', 'EPERM', 'EIO'].map((code) => [code, 'gone', new RegExp(`cwd 9000001: ${code}`, 'u')]),
]) {
  test(`#4512 completion API: Linux cwd ${code}, second table ${second}`, (t) => {
    const value = completion(t);
    value.wrapper.result = value.commitChange();
    const uid = process.geteuid();
    const cwd = realpathSync(value.worktree);
    const worker = `9000001 1 ${uid} S disappearing`;
    const survivor = `9000002 1 ${uid} S survivor`;
    const rows = second === 'other workers'
      ? `${survivor}\n9000003 9000002 ${uid} S child` : survivor;
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    const spawnCommand = childProcess.spawnSync;
    let observations = 0;
    try {
      Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
      t.mock.method(childProcess, 'spawnSync', (command, ...args) => {
        if (command !== 'ps') return spawnCommand(command, ...args);
        observations++;
        const stdout = observations === 1 || second === 'live' ? `${worker}\n${rows}`
          : second === 'malformed' ? 'invalid row' : rows;
        return { status: observations === 2 && second === 'failed' ? 71 : 0, signal: null, stdout, stderr: '' };
      });
      t.mock.method(fs, 'readlinkSync', (path) => {
        if (path === '/proc/9000001/cwd') throw Object.assign(new Error(code), { code });
        if (second === 'other workers' && path === '/proc/9000002/cwd') return cwd;
        return `${cwd}-sibling`;
      });
      syncBuiltinESMExports();
      const admit = () => preparation.prepareImplementResult(value.wrapper);
      if (expected instanceof RegExp) {
        assert.throws(admit, (error) => error.kind === 'input-preparation'
          && error.fix_back_eligible === false && expected.test(error.message));
      } else {
        let output;
        assert.doesNotThrow(() => { output = admit(); });
        if (expected === 'accepted') assert.equal(output.status, 'accepted');
        else {
          assert.equal(output.kind, 'incomplete-run');
          assert.deepEqual(output.reasons, ['running-processes']);
          assert.deepEqual(output.processes.map(({ pid, attribution }) => [pid, attribution]), [
            [9000002, { kind: 'cwd', path: cwd }],
            [9000003, { kind: 'descendant', ancestor_pid: 9000002 }],
          ]);
        }
      }
      assert.equal(observations, ['ESRCH', 'ENOENT'].includes(code) ? 2 : 1);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

for (const observer of ['ps', ...(process.platform === 'darwin' ? ['lsof'] : [])]) {
  test(`#4139 completion CLI: ${observer} observer fails -> input block never empty process success`, (t) => {
    const value = completion(t);
    value.wrapper.result = value.commitChange();
    writeFileSync(join(value.toolDir, observer), '#!/bin/sh\nexit 71\n');
    chmodSync(join(value.toolDir, observer), 0o755);
    value.env = { PATH: `${value.toolDir}:${process.env.PATH}` };

    const result = cli(value, 'implement-result', value.wrapper);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    const output = JSON.parse(result.stderr);
    assert.equal(output.kind, 'input-preparation');
    assert.equal(output.fix_back_eligible, false);
    assert.match(output.error, /process observation/u);
  });
}

test('#4139 completion CLI: empty observer output -> unavailable observation cannot prove completion', (t) => {
  const value = completion(t);
  value.wrapper.result = value.commitChange();
  const observer = process.platform === 'darwin' ? 'lsof' : 'ps';
  writeFileSync(join(value.toolDir, observer), '#!/bin/sh\nexit 0\n');
  chmodSync(join(value.toolDir, observer), 0o755);
  value.env = { PATH: `${value.toolDir}:${process.env.PATH}` };

  const result = cli(value, 'implement-result', value.wrapper);

  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stderr).error, /process observation/u);
});

test('#4139 completion API: new commit with identical tree -> incomplete empty diff', (t) => {
  const value = completion(t);
  git(value.worktree, 'commit', '--allow-empty', '-qm', 'no implementation');

  const output = preparation.prepareImplementResult(value.wrapper);

  assert.equal(output.kind, 'incomplete-run');
  assert.deepEqual(output.reasons, ['missing-result', 'empty-diff']);
});

test('#4129 implement CLI: clean assigned worktree and executable prerequisites -> registered dispatch without execution', (t) => {
  const value = implementation(t);
  const before = git(value.worktree, 'rev-parse', 'HEAD');

  const result = cli(value, 'implement', value.wrapper);

  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.dispatch.subagent_type, 'fluo-issue-implementer');
  assert.deepEqual(output.input, value.wrapper.input);
  assert.deepEqual(output.contract, value.wrapper.contract);
  assert.equal(output.prerequisites.status, 'checked');
  assert.equal(output.prerequisites.local[0].tools[0].path, join(value.toolDir, 'fixture-tool'));
  assert.equal(git(value.worktree, 'rev-parse', 'HEAD'), before);
  assert.equal(git(value.worktree, 'status', '--porcelain=v1'), '');
});

test('#4129 implement CLI: legacy prerequisites and fix-back -> explicit undeclared state with same dispatch', (t) => {
  const value = implementation(t, true);
  value.wrapper.input.mode = 'fix-back';
  value.wrapper.input.fix_back_attempt = 1;
  value.wrapper.input.blockers = [{ reviewer: 'code', signature: 'fixture', evidence: 'source.mjs:1',
    fix_back_eligible: true, status: 'unresolved' }];

  const result = cli(value, 'implement', value.wrapper);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).prerequisites.status, 'undeclared');
  assert.equal(JSON.parse(result.stdout).dispatch.subagent_type, 'fluo-issue-implementer');
});

test('#4129 implement prerequisites: inherited PATH and CI-only requirement -> checked local files and separate remote check', (t) => {
  const value = implementation(t);
  const requirements = structuredClone(value.wrapper.contract.validation_requirements);
  requirements[0].prerequisites.tools[0].path_dirs = [];
  requirements.push({ validation: 'GitHub Verify', kind: 'ci-only', check: 'Verify', reason: 'Remote artifact transport' });
  value.wrapper.contract = createPreflight({ ...value.wrapper.contract,
    validation: ['node focused check', 'GitHub Verify'], validation_requirements: requirements });
  value.wrapper.input.preflight_sha256 = value.wrapper.contract.sha256;
  writeFileSync(value.wrapper.accepted_contract_path, JSON.stringify(value.wrapper.contract));
  value.env = { PATH: `${value.toolDir}:${process.env.PATH}` };

  const result = cli(value, 'implement', value.wrapper);

  assert.equal(result.status, 0, result.stderr);
  const prerequisites = JSON.parse(result.stdout).prerequisites;
  assert.equal(prerequisites.local.length, 1);
  assert.deepEqual(prerequisites.local[0].artifacts.map((a) => a.available), [true, true, true]);
  assert.deepEqual(prerequisites.ci_only, [requirements[1]]);
});

for (const scenario of [
  { name: 'single-quoted PATH argument without assignment', path: () => '', argument: "'PATH='", found: 'declared' },
  { name: 'double-quoted PATH argument without assignment', path: () => '', argument: '"PATH="', found: 'declared' },
  { name: 'quoted PATH argument preserves inherited lookup', path: () => '', argument: "'PATH='", declared: false, found: 'inherited' },
  { name: 'single-quoted PATH argument after leading assignment', path: (d) => `PATH=${d.command}`, argument: "'PATH='", found: 'command' },
  { name: 'double-quoted PATH argument after leading assignment', path: (d) => `PATH=${d.command}`, argument: '"PATH="', found: 'command' },
  { name: 'single-quoted PATH argument after export assignment', path: (d) => `export PATH=${d.command};`, argument: "'PATH='", found: 'command' },
  { name: 'double-quoted PATH argument after export assignment', path: (d) => `export PATH=${d.command};`, argument: '"PATH="', found: 'command' },
  { name: 'literal replacement ignores inherited-only pnpm', path: (d) => `PATH=${d.empty}`, declared: false, found: null },
  { name: 'export replacement ignores inherited and declared directories', path: (d) => `export PATH=${d.empty};`, found: null },
  { name: 'single-quoted replacement ignores inherited and declared directories', path: (d) => `PATH='${d.empty}'`, found: null },
  { name: 'literal command PATH wins over declared directories', path: (d) => `PATH=${d.command}`, found: 'command' },
  { name: 'export command PATH wins over declared directories', path: (d) => `export PATH=${d.command};`, found: 'command' },
  { name: 'single-quoted literal PATH', path: (d) => `PATH='${d.command}'`, found: 'command' },
  { name: 'double-quoted literal PATH with spaces', path: (d) => `PATH="${d.spaces}"`, found: 'spaces' },
  { name: 'appended inherited PATH preserves command directory priority', path: (d) => `PATH=${d.command}:$PATH`, found: 'command' },
  { name: 'prepended inherited PATH preserves inherited directory priority', path: (d) => `PATH=$PATH:${d.command}`, found: 'inherited' },
  { name: 'middle inherited PATH expands at its position', path: (d) => `PATH=${d.empty}:$PATH:${d.command}`, found: 'inherited' },
  { name: 'double-quoted inherited PATH expands', path: (d) => `PATH="${d.empty}:$PATH"`, found: 'inherited' },
  { name: 'export double-quoted inherited PATH expands', path: (d) => `export PATH="${d.empty}:$PATH";`, found: 'inherited' },
  { name: 'single-quoted PATH variable stays literal', path: (d) => `PATH='${d.empty}:$PATH'`, found: null },
  { name: 'empty replacement does not restore inherited PATH', path: () => 'PATH=""', found: null },
  { name: 'relative PATH resolves from assigned worktree', path: () => 'PATH=node_modules/path-tools', found: 'relative' },
  { name: 'non-executable candidate is excluded', path: (d) => `PATH=${d.nonExecutable}`, found: null },
  { name: 'directory candidate is excluded', path: (d) => `PATH=${d.directory}`, found: null },
  { name: 'command substitution is blocked without execution', path: (d) => `PATH=$(/bin/sh -c 'printf ran > "${d.marker}"')`, blocked: true },
  { name: 'backtick substitution is blocked without execution', path: (d) => `PATH=\`printf ran > "${d.marker}"\``, blocked: true },
  { name: 'unsupported variable is blocked', path: () => 'PATH=$HOME/bin:$PATH', blocked: true },
  { name: 'parameter operation is blocked', path: () => 'PATH=${PATH:-/bin}', blocked: true },
  { name: 'tilde expansion is blocked', path: () => 'PATH=~/bin', blocked: true },
  { name: 'glob expansion is blocked', path: (d) => `PATH=${d.empty}/*`, blocked: true },
  { name: 'unterminated quoting is blocked', path: (d) => `PATH="${d.command}`, blocked: true },
  { name: 'wrapped assignment is blocked', path: (d) => `env PATH=${d.command}`, blocked: true },
  { name: 'later assignment is blocked', path: (d) => `printf ready; PATH=${d.command}`, blocked: true },
  { name: 'multiple PATH assignments are blocked', path: (d) => `PATH=${d.command} PATH=${d.empty}`, blocked: true },
  { name: 'quoted argument does not hide later assignment', path: (d) => `printf 'PATH='; PATH=${d.command}`, blocked: true },
  { name: 'quoted argument does not hide wrapped assignment', path: (d) => `env PATH=${d.command}`, argument: "'PATH='", blocked: true },
  { name: 'quoted argument does not hide second assignment', path: (d) => `PATH=${d.command} PATH=${d.empty}`, argument: '"PATH="', blocked: true },
  { name: 'quoted argument does not hide unset PATH', path: (d) => `PATH=${d.command}`, argument: "'PATH='; unset PATH", blocked: true },
  { name: 'single-quoted env assignment is blocked', path: (d) => `/usr/bin/env 'PATH=${d.empty}'`, blocked: true },
  { name: 'double-quoted env assignment is blocked', path: (d) => `/usr/bin/env "PATH=${d.empty}"`, blocked: true },
  { name: 'single-quoted export assignment is blocked', path: (d) => `export 'PATH=${d.empty}';`, blocked: true },
  { name: 'double-quoted export assignment is blocked', path: (d) => `export "PATH=${d.empty}";`, blocked: true },
  { name: 'env split-quoted assignment name is blocked', path: (d) => `env PA'TH'=${d.empty}`, blocked: true },
  { name: 'export split-quoted assignment name is blocked', path: (d) => `export "PA"TH=${d.empty};`, blocked: true },
  { name: 'env quoted assignment equals is blocked', path: (d) => `env PATH"=${d.empty}"`, blocked: true },
  { name: 'export quoted assignment equals is blocked', path: (d) => `export PATH'=${d.empty}';`, blocked: true },
  { name: 'later quoted env assignment is blocked', path: (d) => `printf ready && env 'PATH=${d.empty}'`, blocked: true },
  { name: 'later quoted export assignment is blocked', path: (d) => `printf ready; export "PATH=${d.empty}";`, blocked: true },
  { name: 'piped quoted env assignment is blocked', path: (d) => `printf ready | env 'PATH=${d.empty}'`, blocked: true },
  { name: 'command wrapper retains quoted env assignment', path: (d) => `command /usr/bin/env 'PATH=${d.empty}'`, blocked: true },
  { name: 'exec wrapper retains quoted env assignment', path: (d) => `exec env "PATH=${d.empty}"`, blocked: true },
  { name: 'env wrapper retains quoted export assignment', path: (d) => `env OTHER=value sh -c 'export "PATH=${d.empty}"; pnpm test' --`, blocked: true },
  { name: 'leading PATH does not hide quoted env assignment', path: (d) => `PATH=${d.command} env 'PATH=${d.empty}'`, blocked: true },
  { name: 'leading PATH does not hide quoted export assignment', path: (d) => `PATH=${d.command} command export "PATH=${d.empty}";`, blocked: true },
  { name: 'env command keeps ordinary quoted argument', path: () => 'env', argument: "'PATH='", found: 'declared' },
  { name: 'command wrapper keeps ordinary quoted argument', path: () => 'command', argument: '"PATH="', found: 'declared' },
  { name: 'later command keeps ordinary quoted argument', path: () => 'printf ready &&', argument: "'PATH='", found: 'declared' },
  { name: 'ordinary export text is not a command', path: () => 'printf export', argument: "'PATH='", found: 'declared' },
  { name: 'ordinary env text is not a command', path: () => 'printf env', argument: '"PATH="', found: 'declared' },
  { name: 'grouped quoted export assignment is blocked', path: (d) => `{ export 'PATH=${d.empty}';`, argument: 'test; }', blocked: true },
  { name: 'subshell quoted env assignment is blocked', path: (d) => `( env "PATH=${d.empty}"`, argument: 'test )', blocked: true },
  { name: 'newline quoted export assignment is blocked', path: (d) => `printf ready\nexport 'PATH=${d.empty}';`, blocked: true },
  { name: 'split-quoted env command retains assignment operands', path: (d) => `/usr/bin/e'n'v 'PATH=${d.empty}'`, blocked: true },
]) {
  test(`#4150 implement command PATH: ${scenario.name} -> ${scenario.blocked ? 'typed block' : scenario.found ? 'resolved executable' : 'missing pnpm'}`, (t) => {
    const value = implementation(t);
    const directories = Object.fromEntries(['empty', 'command', 'inherited', 'spaces', 'nonExecutable', 'directory']
      .map((name) => [name, join(value.input.artifact_root, name === 'spaces' ? 'command tools' : name)]));
    directories.relative = join(realpathSync(value.worktree), 'node_modules/path-tools');
    directories.marker = join(value.input.artifact_root, 'executed');
    for (const [name, directory] of Object.entries(directories)) {
      if (name === 'marker') continue;
      mkdirSync(directory, { recursive: true });
      if (name === 'empty') continue;
      if (name === 'directory') {
        mkdirSync(join(directory, 'pnpm'));
        continue;
      }
      writeFileSync(join(directory, 'pnpm'), `#!/bin/sh\nprintf ran > "${directories.marker}"\nexit 99\n`);
      chmodSync(join(directory, 'pnpm'), name === 'nonExecutable' ? 0o644 : 0o755);
    }
    writeFileSync(join(value.toolDir, 'pnpm'), `#!/bin/sh\nprintf ran > "${directories.marker}"\nexit 99\n`);
    chmodSync(join(value.toolDir, 'pnpm'), 0o755);
    directories.declared = value.toolDir;
    const prefix = scenario.path(directories);
    const command = `${prefix} pnpm ${scenario.argument ?? 'test'}`
      + (prefix.startsWith('PATH=') ? '' : `; /bin/sh -c 'printf ran > "${directories.marker}"'`);
    const requirements = structuredClone(value.wrapper.contract.validation_requirements);
    requirements[0].command = command;
    requirements[0].prerequisites.tools = [{ name: 'pnpm', path_dirs: scenario.declared === false ? [] : [value.toolDir] }];
    value.wrapper.contract = createPreflight({ ...value.wrapper.contract, validation_requirements: requirements });
    value.wrapper.input.preflight_sha256 = value.wrapper.contract.sha256;
    writeFileSync(value.wrapper.accepted_contract_path, JSON.stringify(value.wrapper.contract));
    value.env = { PATH: `${directories.inherited}:${process.env.PATH}` };

    const result = cli(value, 'implement', value.wrapper);

    assert.equal(existsSync(directories.marker), false, 'preparation must execute neither command nor tool');
    assert.equal(result.status, scenario.found ? 0 : 1, result.stderr || result.stdout);
    if (scenario.found) {
      assert.equal(JSON.parse(result.stdout).prerequisites.local[0].tools[0].path,
        join(directories[scenario.found], 'pnpm'));
    } else {
      assert.equal(result.stdout, '');
      const output = JSON.parse(result.stderr);
      assert.equal(output.kind, 'input-preparation');
      assert.equal(output.fix_back_eligible, false);
      if (scenario.blocked) {
        assert.match(output.error, /unsupported command PATH/u);
        assert.ok(output.error.includes(command));
      } else {
        const missing = JSON.parse(output.error.slice(output.error.indexOf('[{')));
        assert.deepEqual(missing, [{ command, tool: 'pnpm' }]);
      }
    }
  });
}

function commandPathFixture(t, buildCommand) {
  const value = implementation(t);
  const marker = join(value.input.artifact_root, 'executed');
  for (const name of ['pnpm', 'node']) {
    writeFileSync(join(value.toolDir, name), `#!/bin/sh\nprintf ran > "${marker}"\nexit 99\n`);
    chmodSync(join(value.toolDir, name), 0o755);
  }
  const command = buildCommand(value.toolDir, marker);
  const requirements = structuredClone(value.wrapper.contract.validation_requirements);
  requirements[0].command = command;
  requirements[0].prerequisites.tools = ['pnpm', 'node'].map((name) => ({ name, path_dirs: [value.toolDir] }));
  value.wrapper.contract = createPreflight({ ...value.wrapper.contract, validation_requirements: requirements });
  value.wrapper.input.preflight_sha256 = value.wrapper.contract.sha256;
  writeFileSync(value.wrapper.accepted_contract_path, JSON.stringify(value.wrapper.contract));
  return { ...value, command, marker };
}

function assertUnsupportedCommandPath(value) {
  const result = cli(value, 'implement', value.wrapper);

  assert.equal(existsSync(value.marker), false, 'preparation must execute neither command nor tool');
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.stdout, '');
  const output = JSON.parse(result.stderr);
  assert.equal(output.kind, 'input-preparation');
  assert.equal(output.fix_back_eligible, false);
  assert.match(output.error, /unsupported command PATH/u);
  assert.ok(output.error.includes(value.command));
}

test('#4150 PATH lifetime: non-export compound commands -> typed nonexecuting block', (t) => {
  for (const operator of ['&&', '||', ';', '|', '&', '\n']) {
    const value = commandPathFixture(t, (directory, marker) =>
      `PATH=${directory} pnpm --version ${operator} node check.mjs; /bin/sh -c 'printf ran > "${marker}"'`);

    assertUnsupportedCommandPath(value);
  }
});

test('#4150 env resets: wrapped PATH removal -> typed nonexecuting block', (t) => {
  for (const options of ['-u PATH', '--unset=PATH', '-i', '--unset PATH', '-uPATH', '--ignore-environment', '-']) {
    const value = commandPathFixture(t, (_directory, marker) =>
      `/usr/bin/env ${options} pnpm test; /bin/sh -c 'printf ran > "${marker}"'`);

    assertUnsupportedCommandPath(value);
  }
});

test('#4150 PATH lifetime: export compound and quoted operators -> resolved nonexecuting controls', (t) => {
  for (const buildCommand of [
    (directory, marker) => `export PATH=${directory}; pnpm --version && node check.mjs; /bin/sh -c 'printf ran > "${marker}"'`,
    (directory) => `PATH=${directory} pnpm '&&' "||" ';' '|' '&' '(' ')' '{' '}'`,
    () => `env -u OTHER pnpm 'PATH=' '--unset=PATH' '-i'`,
    () => `pnpm 'env -u PATH' '--unset=PATH' '-i'`,
    () => `env -vuindirect pnpm '-vi' 'PATH='`,
    () => `env -vui pnpm '-i'`,
    () => `env --unset=OTHER pnpm '--chdir' '/tmp' '-i'`,
    () => `env --unset OTHER pnpm '--split-string' '-vi'`,
  ]) {
    const value = commandPathFixture(t, buildCommand);

    const result = cli(value, 'implement', value.wrapper);

    assert.equal(existsSync(value.marker), false, 'preparation must execute neither command nor tool');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).prerequisites.local[0].tools.map((tool) => tool.path),
      ['pnpm', 'node'].map((name) => join(value.toolDir, name)));
  }
});

test('#4150 env option clusters: ignore-environment flags -> typed nonexecuting block', (t) => {
  for (const options of ['-vi', '-iv', '-vvvi', '-v0i', '-viu OTHER', '-vu PATH']) {
    const value = commandPathFixture(t, (_directory, marker) =>
      `/usr/bin/env ${options} pnpm test; /bin/sh -c 'printf ran > "${marker}"'`);

    assertUnsupportedCommandPath(value);
  }
});

test('#4150 env unknown options: operand cannot hide reset -> typed nonexecuting block', (t) => {
  for (const options of ['--chdir /tmp -i', '--chdir=/tmp -i', "--split-string 'OTHER=1' -i", '--chdir /tmp']) {
    const value = commandPathFixture(t, (_directory, marker) =>
      `/usr/bin/env ${options} pnpm test; /bin/sh -c 'printf ran > "${marker}"'`);

    assertUnsupportedCommandPath(value);
  }
});

test('#4129 implement prerequisites: missing tools and build artifacts -> every missing item names its command', (t) => {
  const value = implementation(t);
  rmSync(join(value.toolDir, 'fixture-tool'));
  rmSync(join(value.worktree, 'node_modules'), { recursive: true });
  const requirements = structuredClone(value.wrapper.contract.validation_requirements);
  requirements[0].prerequisites.artifacts[2].path = 'packages/core/dist/missing.js';
  value.wrapper.contract = createPreflight({ ...value.wrapper.contract, validation_requirements: requirements });
  value.wrapper.input.preflight_sha256 = value.wrapper.contract.sha256;
  writeFileSync(value.wrapper.accepted_contract_path, JSON.stringify(value.wrapper.contract));

  const result = cli(value, 'implement', value.wrapper);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  const error = JSON.parse(result.stderr).error;
  const missing = JSON.parse(error.slice(error.indexOf('[{')));
  assert.deepEqual(missing, [
    { command: 'fixture-tool source.mjs', tool: 'fixture-tool' },
    { command: 'fixture-tool source.mjs', artifact: { path: 'node_modules', kind: 'directory' } },
    { command: 'fixture-tool source.mjs', artifact: { path: 'packages/core/dist/missing.js', kind: 'file' } },
  ]);
});

for (const defect of ['wrong-kind', 'escaped-artifact', 'wrong-repository']) {
  test(`#4129 implement identity/prerequisites: ${defect} -> typed input block`, (t) => {
    const value = implementation(t);
    if (defect === 'wrong-kind') {
      rmSync(join(value.worktree, 'node_modules'), { recursive: true });
      writeFileSync(join(value.worktree, 'node_modules'), 'not a directory');
    }
    if (defect === 'escaped-artifact') {
      rmSync(join(value.worktree, 'node_modules'), { recursive: true });
      symlinkSync(value.toolDir, join(value.worktree, 'node_modules'));
    }
    if (defect === 'wrong-repository') {
      git(value.root, 'worktree', 'remove', '--force', value.worktree);
      mkdirSync(value.worktree);
      git(value.worktree, 'init', '-q', '-b', 'issue-42');
    }

    const result = cli(value, 'implement', value.wrapper);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(JSON.parse(result.stderr).error,
      defect === 'wrong-repository' ? /wrong repository checkout/u : /missing prerequisites/u);
  });
}

for (const [name, mutate] of [
  ['missing-tool', (v) => rmSync(join(v.toolDir, 'fixture-tool'))],
  ['non-executable-tool', (v) => chmodSync(join(v.toolDir, 'fixture-tool'), 0o644)],
  ['missing-artifact', (v) => rmSync(join(v.worktree, 'source.mjs'))],
  ['wrong-head', (v) => { v.wrapper.input.starting_head_sha = v.base; }],
  ['wrong-branch', (v) => git(v.worktree, 'checkout', '--detach', '-q')],
  ['dirty', (v) => writeFileSync(join(v.worktree, 'extra.txt'), 'dirty')],
  ['wrong-digest', (v) => { v.wrapper.input.preflight_sha256 = '0'.repeat(64); }],
  ['wrong-accepted', (v) => writeFileSync(v.wrapper.accepted_contract_path, '{}')],
  ['wrong-root', (v) => { v.wrapper.root = v.worktree; }],
]) {
  test(`#4129 implement CLI: ${name} -> no successful dispatch`, (t) => {
    const value = implementation(t);
    mutate(value);

    const result = cli(value, 'implement', value.wrapper);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
    assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  });
}

for (const footprint of [null, [], 'footprint', {}, { version: 1 },
  { status: 'prepared', kind: 'preflight-input', dispatch: {}, footprint: {} }]) {
  test(`#4129 review footprint: ${JSON.stringify(footprint)} -> named shape error and CLI recovery`, (t) => {
    const value = fixture(t);
    value.input.footprint = footprint;

    assert.throws(() => prepareReviewInput(value.input), (error) =>
      error.name === 'WorkflowPreparationError' && error.code === 'invalid-source-footprint');
    const result = cli(value, 'review', value.input);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).code, 'invalid-source-footprint');
    assert.match(JSON.parse(result.stderr).error, /raw footprint/u);
  });
}

function retainedPreparation(t) {
  const value = fixture(t);
  const { input } = value;
  input.contract = createPreflight({ ...input.contract, scope: ['source.mjs', 'docs/'] });
  input.policy = evaluatePreflight(input.contract, { issue: 42, issueSha256: input.issue_sha256,
    baseSha: value.base, changedFiles: ['source.mjs'] }).policy;
  const previous = buildReviewFact({ head_sha: value.head, preflight_sha256: input.policy.sha256,
    active_axes: input.policy.active_axes, reviews: input.policy.active_axes.map((reviewer) => ({
      reviewer, agent: `fluo-${reviewer}-reviewer`, reviewed_head_sha: value.head,
      preflight_sha256: input.policy.sha256, verdict_signal: 'PASS', blockers: [],
      evidence: [{ acceptance: 'Keep executable value behavior', locations: ['source.mjs:1'] }], observations: [],
    })) }, value.head, input.policy);
  mkdirSync(join(value.root, 'docs/guides'), { recursive: true });
  writeFileSync(join(value.root, 'docs/guides/routing.md'), '# Routing\n');
  git(value.root, 'add', 'docs/guides/routing.md');
  git(value.root, 'commit', '-qm', 'explanation');
  input.head_sha = git(value.root, 'rev-parse', 'HEAD');
  input.implementation = { mode: 'resolve-conflict', previous_head_sha: value.head,
    head_sha: input.head_sha, contract_sha256: input.contract.sha256 };
  git(input.checkout, 'checkout', '--detach', '-q', input.head_sha);
  input.changed_paths = ['docs/guides/routing.md', 'source.mjs'];
  input.diff = value.store('retained.diff', execFileSync('git',
    ['diff', '--binary', '--full-index', '--no-renames', value.baseHead, input.head_sha], { cwd: value.root, encoding: 'utf8' }));
  writeFileSync(input.accepted_contract_path, JSON.stringify(input.contract));
  input.evidence[0].receipt = value.store('retained-receipt.json', { ...value.receipt,
    head_sha: input.head_sha, tree_sha: git(input.checkout, 'rev-parse', 'HEAD^{tree}'),
    contract_sha256: input.contract.sha256 });
  const proof = observeReviewRetention(value.root, { previousReview: previous,
    previousAcceptedAt: '2026-01-01T00:00:00.000Z', headSha: input.head_sha,
    baseHeadSha: value.baseHead, policy: input.policy, worktree: input.checkout });
  assert.ok(proof);
  const observation = { issue: 42, decision: { action: 'review',
    dispatch: { contract: { subagent_type: 'fluo-contract-reviewer' } } }, obs: {
    preflight: input.contract, preflightPolicy: input.policy, issueSha256: input.issue_sha256,
    baseSha: value.base, headSha: input.head_sha, changedFiles: input.changed_paths, reviewRetention: proof,
  } };
  input.observation = value.store('retained-plan.json', observation);
  return { ...value, observation };
}

test('#4099 preparation: independently authenticated retention -> only fresh reviewers with complete common evidence', (t) => {
  const value = retainedPreparation(t);

  const result = prepareReviewInput(value.input);

  assert.deepEqual(result.reviewers.map((reviewer) => reviewer.reviewer), ['contract']);
  assert.equal(result.reviewers[0].input, result.common);
  assert.deepEqual(result.common.policy.active_axes, ['contract', 'code', 'verification']);
  assert.deepEqual(result.common.retention, value.observation.obs.reviewRetention);
  assert.deepEqual(result.common.changed_paths, ['docs/guides/routing.md', 'source.mjs']);
  assert.deepEqual(result.common.required_checks, ['node focused check']);
});

for (const mutation of ['narrowed-without-proof', 'manifest-omission', 'digest-tampering', 'missing-receipt']) {
  test(`#4099 preparation: ${mutation} -> input-preparation`, (t) => {
    const value = retainedPreparation(t);
    if (mutation === 'narrowed-without-proof') delete value.observation.obs.reviewRetention;
    if (mutation === 'manifest-omission') value.observation.obs.reviewRetention.compared_files = [];
    if (mutation === 'digest-tampering') value.observation.obs.reviewRetention.compared_files[0].new_sha256 = '0'.repeat(64);
    if (mutation === 'missing-receipt') value.input.evidence = [];
    value.input.observation = value.store('altered-plan.json', value.observation);

    assert.throws(() => prepareReviewInput(value.input), (error) => error.kind === 'input-preparation');
  });
}

test('review preparation: real merged graph -> one identical authenticated input for every axis', (t) => {
  const value = fixture(t);

  const result = prepareReviewInput(value.input);

  assert.equal(result.status, 'prepared');
  assert.equal(result.common.verification_base_sha, value.base);
  assert.equal(result.common.authored_merge_base_sha, value.baseHead);
  assert.notEqual(value.base, value.baseHead);
  assert.deepEqual(result.common.changed_paths, ['source.mjs']);
  assert.equal(result.common.footprint.categories.reflective_integration.affected, false);
  assert.deepEqual(result.reviewers.map((entry) => entry.reviewer), ['contract', 'code', 'verification']);
  assert.deepEqual(result.reviewers.map((entry) => entry.dispatch), [
    { subagent_type: 'fluo-contract-reviewer' },
    { subagent_type: 'fluo-code-reviewer' },
    { subagent_type: 'fluo-verification-reviewer' },
  ]);
  for (const reviewer of result.reviewers) assert.equal(reviewer.input, result.common);
});

test('#4091 preflight preparation: authenticated footprint -> registered preflight dispatch', (t) => {
  const value = fixture(t);
  const path = join(value.input.artifact_root, 'preflight-input.json');
  writeFileSync(path, JSON.stringify({ version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) }));

  const output = JSON.parse(execFileSync(process.execPath, [modulePath, 'preflight', path], { encoding: 'utf8' }));

  assert.deepEqual(output.dispatch, { subagent_type: 'fluo-issue-preflight' });
  assert.deepEqual(output.footprint, prepareSourceFootprint(value.root, callerFootprint(value)));
});

test('#4091 preparation: absent registration -> typed non-fixable input block', (t) => {
  const value = fixture(t);
  const config = parseRegistration(readFileSync(join(value.root, '.omo/omo.jsonc'), 'utf8'));
  delete config.agents['fluo-code-reviewer'];
  writeFileSync(join(value.root, '.omo/omo.jsonc'), JSON.stringify(config));

  assert.throws(() => prepareReviewInput(value.input),
    (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
      && error.code === 'dispatch-target-unavailable' && error.subagent_type === 'fluo-code-reviewer');
});

test('#4091 registration JSONC: comments and trailing commas -> both preparation dispatch payloads', (t) => {
  const value = fixture(t);
  const path = join(value.root, '.omo/omo.jsonc');
  const { agents } = parseRegistration(readFileSync(path, 'utf8'));
  writeFileSync(path, `// registered stage agents
{ /* operator note */
  "routes": ["https://example.test//model/*prompt*/",],
  "agents": ${JSON.stringify(agents)},
}`);
  const inputPath = join(value.input.artifact_root, 'preflight-input.json');
  writeFileSync(inputPath, JSON.stringify({ version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) }));

  const preflight = JSON.parse(execFileSync(process.execPath, [modulePath, 'preflight', inputPath], { encoding: 'utf8' }));
  const review = prepareReviewInput(value.input);

  assert.equal(preflight.dispatch.subagent_type, 'fluo-issue-preflight');
  assert.deepEqual(review.reviewers.map((entry) => entry.dispatch.subagent_type),
    ['fluo-contract-reviewer', 'fluo-code-reviewer', 'fluo-verification-reviewer']);
});

test('#4091 registration JSONC: escaped strings and comment markers -> unchanged agent values', (t) => {
  const value = fixture(t);
  const prompt = 'A "quoted" \\path // literal /*comment*/ ,} ,]';
  const model = 'https://example.test//provider/*model*/';
  const agents = { 'fluo-issue-preflight': { prompt, models: [model] } };
  writeFileSync(join(value.root, '.omo/omo.jsonc'), `// registration
{ "agents": {
    "fluo-issue-preflight": {
      "prompt": ${JSON.stringify(prompt)},
      "models": [${JSON.stringify(model)}, /* array trailing comma */],
    },
  }, // object trailing comma
}`);

  const registered = readRegisteredAgents(value.root);

  assert.deepEqual(registered, agents);
});

test('#4091 registration entries: own plain objects -> registered; invalid values and inherited names -> unavailable', () => {
  const dispatch = { subagent_type: 'fluo-issue-preflight' };
  const nullPrototype = Object.create(null);
  nullPrototype[dispatch.subagent_type] = {};

  assert.doesNotThrow(() => validateDispatchTarget(dispatch, { [dispatch.subagent_type]: {} }));
  assert.doesNotThrow(() => validateDispatchTarget(dispatch, nullPrototype));
  for (const entry of [null, [], true, 1, 'agent', () => {}, new Date(0), Object.create({ inherited: true })]) {
    assert.throws(() => validateDispatchTarget(dispatch, { [dispatch.subagent_type]: entry }),
      (error) => error.code === 'dispatch-target-unavailable' && error.subagent_type === dispatch.subagent_type);
  }
  for (const subagent_type of ['constructor', '__proto__', 'toString']) {
    assert.throws(() => validateDispatchTarget({ subagent_type }, {}),
      (error) => error.code === 'dispatch-target-unavailable' && error.subagent_type === subagent_type);
  }
  assert.throws(() => validateDispatchTarget(dispatch, Object.create({ [dispatch.subagent_type]: {} })),
    (error) => error.code === 'dispatch-target-unavailable');
});

for (const [defect, content] of [
  ['missing', null], ['truncated', '{"agents":'], ['unterminated-comment', '{"agents":{}} /*'],
  ['leading-comma', '{,}'], ['missing-value', '{"agents":,}'],
  ['split-token', '{"agents": 1/* comment */2}'], ['double-comma', '{"agents":{},,}'],
  ['root-null', 'null'], ['root-array', '[]'], ['root-number', '1'], ['root-string', '"registration"'],
  ['agents-missing', '{}'], ['agents-array', '{"agents":[]}'], ['agents-null', '{"agents":null}'],
  ['agents-number', '{"agents":1}'], ['agents-string', '{"agents":"registration"}'],
]) {
  test(`#4091 registration unreadable: ${defect} -> typed preparation block`, (t) => {
    const value = fixture(t);
    const path = join(value.root, '.omo/omo.jsonc');
    if (content === null) rmSync(path);
    else writeFileSync(path, content);
    const inputPath = join(value.input.artifact_root, 'preflight-input.json');
    writeFileSync(inputPath, JSON.stringify({ version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) }));

    const result = spawnSync(process.execPath, [modulePath, 'preflight', inputPath], { encoding: 'utf8' });

    assert.equal(result.status, 1);
    const block = JSON.parse(result.stderr);
    assert.equal(block.kind, 'input-preparation');
    assert.equal(block.code, 'dispatch-registration-unreadable');
    assert.equal(block.fix_back_eligible, false);
    assert.throws(() => readRegisteredAgents(value.root),
      (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
        && error.code === 'dispatch-registration-unreadable');
    assert.throws(() => prepareReviewInput(value.input),
      (error) => error.kind === 'input-preparation' && error.fix_back_eligible === false
        && error.code === 'dispatch-registration-unreadable');
  });
}

test('review readable index: retained focused receipts -> authenticated decoder free exact results and unknown counts', (t) => {
  const value = fixture(t);

  const result = prepareReviewInput(value.input);

  assert.ok(result.common.readable_index, 'reviewers need a readable authenticated index');
  const index = result.common.readable_index;
  assert.equal(index.head_sha, value.head);
  assert.equal(index.tree_sha, value.tree);
  assert.equal(index.contract_sha256, value.input.contract.sha256);
  assert.equal(index.policy_sha256, value.input.policy.sha256);
  assert.equal(index.commands[0].command, 'node focused check');
  assert.equal(index.commands[0].test_results, null);
  assert.deepEqual(index.commands[0].packed_commands, []);
  assert.equal(index.commands[0].receipt.sha256, value.input.evidence[0].receipt.sha256);
  assert.equal(index.commands[0].stdout.sha256, value.receipt.stdout.sha256);
  assert.ok(index.sha256);
  for (const reviewer of result.reviewers) assert.equal(reviewer.input.readable_index, index);
});

async function packedIndexFixture(t) {
  const value = fixture(t);
  const root = join(value.input.artifact_root, 'packed');
  const commands = [];
  const runner = createCommandRunner(root, commands, 'actual-1');
  t.after(() => runner.dispose());
  const testPath = join(value.input.artifact_root, 'actual.test.mjs');
  writeFileSync(testPath, `import test from 'node:test'; import assert from 'node:assert/strict';
test('actual check', () => assert.equal(1 + 1, 2));\n`);
  await runner.run('actual-tests', ['--test', '--test-reporter=tap', testPath], value.input.artifact_root,
    { NODE_TEST_CONTEXT: undefined }, process.execPath);
  value.receipt.stdout = value.store('focused.stdout', readFileSync(commands[0].evidence.stdout.path, 'utf8'));
  value.receipt.packed_receipt = value.store('packed/pack-release.json', { head: value.head,
    source: { head: value.head, tree: value.tree }, status: 'passed', commands });
  value.input.evidence[0].receipt = value.store('focused.json', value.receipt);
  return value;
}

test('review readable index: real packed command and Node results -> exposes actual inventory without decoder', async (t) => {
  const value = await packedIndexFixture(t);

  const { common } = prepareReviewInput(value.input);

  assert.ok(common.readable_index.commands[0].test_results, 'actual Node subprocess must report its executed tests');
  assert.equal(common.readable_index.commands[0].test_results.summary.tests, 1);
  assert.equal(common.readable_index.commands[0].test_results.summary.pass, 1);
  const packed = common.readable_index.commands[0].packed_commands;
  assert.equal(packed.length, 1);
  assert.equal(packed[0].label, 'actual-tests');
  assert.equal(packed[0].command[0], process.execPath);
  assert.equal(packed[0].exit_code, 0);
  assert.equal(packed[0].signal, null);
  assert.equal(packed[0].test_results.summary.tests, 1);
  assert.ok(packed[0].duration_ms >= 0);
  const supplied = value.store('readable-index.json', common.readable_index);
  assert.deepEqual(prepareReviewInput({ ...value.input, readable_index: supplied }).common.readable_index, common.readable_index);
});

for (const defect of ['missing', 'truncated', 'altered', 'rebound-count', 'stale-head', 'rebound-policy', 'rebound-contract']) {
  test(`review readable index: ${defect} retained index -> input preparation rejection`, (t) => {
    const value = fixture(t);
    const index = prepareReviewInput(value.input).common.readable_index;
    value.input.readable_index = value.store('readable-index.json', index);
    if (defect === 'missing') rmSync(join(value.input.artifact_root, 'readable-index.json'));
    if (defect === 'truncated') writeFileSync(join(value.input.artifact_root, 'readable-index.json'), '{}');
    if (defect === 'altered') {
      const bytes = readFileSync(join(value.input.artifact_root, 'readable-index.json'));
      bytes[bytes.length - 3] ^= 1;
      writeFileSync(join(value.input.artifact_root, 'readable-index.json'), bytes);
    }
    if (defect.startsWith('rebound') || defect === 'stale-head') {
      if (defect === 'rebound-count') index.commands[0].test_results = { summary: { tests: 99 } };
      else index[defect === 'stale-head' ? 'head_sha' : defect === 'rebound-policy' ? 'policy_sha256' : 'contract_sha256'] = 'd'.repeat(defect === 'stale-head' ? 40 : 64);
      value.input.readable_index = value.store('readable-index.json', index);
    }

    assert.throws(() => prepareReviewInput(value.input), (error) => {
      assert.equal(error.kind, 'input-preparation');
      assert.equal(error.fix_back_eligible, false);
      assert.match(error.message, /readable index/u);
      return true;
    });
  });
}

for (const defect of ['missing-packed', 'truncated-packed', 'rebound-command', 'stale-packed-head', 'altered-raw']) {
  test(`review readable index: ${defect} packed source -> authenticated source rejection`, async (t) => {
    const value = await packedIndexFixture(t);
    const path = join(value.input.artifact_root, 'packed/pack-release.json');
    const packed = JSON.parse(readFileSync(path));
    if (defect === 'missing-packed') rmSync(path);
    if (defect === 'truncated-packed') writeFileSync(path, '{}');
    if (defect === 'rebound-command' || defect === 'stale-packed-head') {
      if (defect === 'rebound-command') packed.commands[0].command = ['pnpm', 'fiction'];
      else packed.head = 'd'.repeat(40);
      value.receipt.packed_receipt = value.store('packed/pack-release.json', packed);
      value.input.evidence[0].receipt = value.store('focused.json', value.receipt);
    }
    if (defect === 'altered-raw') writeFileSync(packed.commands[0].evidence.stdout.path, 'changed raw bytes');

    assert.throws(() => prepareReviewInput(value.input), (error) => {
      assert.equal(error.kind, 'input-preparation');
      assert.equal(error.fix_back_eligible, false);
      assert.match(error.message, /packed/u);
      return true;
    });
  });
}

const defects = [
  ['wrong-checkout', (v) => { v.input.checkout = v.root; git(v.root, 'checkout', '-q', 'main'); }, /wrong checkout\/head/u],
  ['wrong-head', (v) => { v.input.head_sha = v.base; }, /wrong checkout\/head/u],
  ['wrong-base', (v) => { v.input.base_head_sha = v.base; }, /stale origin\/base/u],
  ['wrong-issue', (v) => { v.input.issue_sha256 = 'd'.repeat(64); }, /stale canonical plan observation/u],
  ['wrong-contract', (v) => { v.input.contract.acceptance.push('unaccepted'); }, /contract digest mismatch/u],
  ['wrong-policy', (v) => { v.input.policy.sha256 = 'd'.repeat(64); }, /stale canonical plan observation/u],
  ['missing-path', (v) => { v.input.changed_paths = []; }, /stale canonical plan observation/u],
  ['old-accepted-contract', (v) => {
    v.input.contract = createPreflight({ ...v.input.contract, acceptance: ['Older approved acceptance'] });
  }, /stale accepted contract/u],
  ['missing-observation', (v) => { rmSync(join(v.input.artifact_root, 'plan.json')); }, /canonical plan observation: artifact unavailable/u],
  ['missing-diff', (v) => { rmSync(join(v.input.artifact_root, v.input.diff.path)); }, /review diff: artifact unavailable/u],
  ['truncated-diff', (v) => { writeFileSync(join(v.input.artifact_root, v.input.diff.path), 'diff'); }, /review diff: truncated artifact/u],
  ['tampered-diff', (v) => {
    const bytes = readFileSync(join(v.input.artifact_root, v.input.diff.path)); bytes[bytes.length - 2] ^= 1;
    writeFileSync(join(v.input.artifact_root, v.input.diff.path), bytes);
  }, /review diff: artifact digest mismatch/u],
  ['authenticated-wrong-diff', (v) => { v.input.diff = v.store('other.diff', 'diff --git a/other b/other\n'); }, /does not match complete/u],
  ['missing-evidence', (v) => { v.input.evidence = []; }, /missing required focused evidence/u],
  ['missing-receipt', (v) => { rmSync(join(v.input.artifact_root, 'focused.json')); }, /focused receipt: artifact unavailable/u],
  ['truncated-receipt', (v) => { writeFileSync(join(v.input.artifact_root, 'focused.json'), '{}'); }, /focused receipt: truncated artifact/u],
  ['stale-evidence', (v) => {
    v.receipt.head_sha = v.base; v.input.evidence[0].receipt = v.store('focused.json', v.receipt);
  }, /stale head\/tree\/contract/u],
  ['wrong-tree-evidence', (v) => {
    v.receipt.tree_sha = 'd'.repeat(40); v.input.evidence[0].receipt = v.store('focused.json', v.receipt);
  }, /stale head\/tree\/contract/u],
  ['wrong-contract-evidence', (v) => {
    v.receipt.contract_sha256 = 'd'.repeat(64); v.input.evidence[0].receipt = v.store('focused.json', v.receipt);
  }, /stale head\/tree\/contract/u],
  ['incomplete-evidence', (v) => {
    v.receipt.complete = false; v.input.evidence[0].receipt = v.store('focused.json', v.receipt);
  }, /incomplete receipt/u],
  ['failed-evidence', (v) => {
    v.receipt.exit_code = 1; v.input.evidence[0].receipt = v.store('focused.json', v.receipt);
  }, /no completed passing command/u],
  ['tampered-stdout', (v) => {
    const bytes = readFileSync(join(v.input.artifact_root, 'focused.stdout')); bytes[0] ^= 1;
    writeFileSync(join(v.input.artifact_root, 'focused.stdout'), bytes);
  }, /focused stdout: artifact digest mismatch/u],
  ['missing-footprint-category', (v) => { delete v.input.footprint.categories.governance; }, /categories: non-canonical keys/u],
  ['wrong-footprint-source', (v) => {
    v.input.footprint.categories.governance.sources[0].sha256 = 'd'.repeat(64);
  }, /source digest mismatch/u],
  ['unexplained-unaffected-footprint', (v) => {
    v.input.footprint.categories.generated_consumers.reason = '';
  }, /missing impact, selection rationale/u],
  ['stale-footprint', (v) => { v.input.footprint.sha256 = 'd'.repeat(64); }, /stale source footprint binding/u],
  ['scope-expansion', (v) => {
    const contract = createPreflight({ ...v.input.contract, scope: ['other/'], predicted_files: ['other/source.mjs'] });
    v.input.contract = contract;
    v.input.implementation.contract_sha256 = contract.sha256;
    writeFileSync(v.input.accepted_contract_path, JSON.stringify(contract));
    const observation = JSON.parse(readFileSync(join(v.input.artifact_root, 'plan.json'), 'utf8'));
    observation.obs.preflight = contract;
    v.input.observation = v.store('plan.json', observation);
  }, /scope-expansion: source.mjs/u],
];
for (const [name, mutate, expected] of defects) {
  test(`review preparation: ${name} -> input block before any reviewer dispatch`, (t) => {
    const value = fixture(t);
    mutate(value);

    assert.throws(() => prepareReviewInput(value.input), (error) => {
      assert.equal(error.kind, 'input-preparation');
      assert.equal(error.fix_back_eligible, false);
      assert.match(error.message, expected);
      return true;
    });
  });
}

test('workflow preparation CLI: preflight sidecar -> runnable stage input consumed by review', (t) => {
  const value = fixture(t);
  const inputPath = join(value.root, 'preflight-input.json');
  writeFileSync(inputPath, JSON.stringify({ version: 1, stage: 'preflight', root: value.root, footprint: callerFootprint(value) }));

  const output = execFileSync(process.execPath, [modulePath, 'preflight', inputPath], { encoding: 'utf8' });

  value.input.footprint = JSON.parse(output).footprint;
  assert.equal(prepareReviewInput(value.input).common.footprint.sha256, value.input.footprint.sha256);
});

test('workflow preparation CLI: authenticated real inputs -> executable review dispatch payload', (t) => {
  const value = fixture(t);
  const path = join(value.root, 'review-input.json');
  writeFileSync(path, JSON.stringify(value.input));

  const output = execFileSync(process.execPath, [modulePath, 'review', path], { encoding: 'utf8' });

  assert.equal(JSON.parse(output).common.head_sha, value.head);
});

test('artifact guard mutation: removing digest comparison -> tampered artifact regression fails', (t) => {
  const value = fixture(t);
  const source = readFileSync(modulePath, 'utf8');
  const needle = 'requireInput(sha256(bytes) === reference.sha256,';
  assert.equal(source.split(needle).length, 2);
  const mutated = source.replace(needle, 'requireInput(true,');
  const path = join(value.root, 'mutation-input.json');
  const bytes = readFileSync(join(value.input.artifact_root, 'focused.stdout')); bytes[0] ^= 1;
  writeFileSync(join(value.input.artifact_root, 'focused.stdout'), bytes);
  writeFileSync(path, JSON.stringify(value.input));
  const driver = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    const target = pathToFileURL(${JSON.stringify(modulePath)}).href;
    registerHooks({ load(url, context, next) {
      if (url === target) return { format: 'module', source: ${JSON.stringify(mutated)}, shortCircuit: true };
      return next(url, context);
    } });
    const { prepareReviewInput } = await import(target);
    assert.throws(() => prepareReviewInput(JSON.parse(fs.readFileSync(${JSON.stringify(path)}, 'utf8'))),
      /focused stdout: artifact digest mismatch/);
  `;

  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-'],
    { encoding: 'utf8', input: driver }), (error) => {
    assert.equal(error.status, 1);
    assert.match(error.stderr, /Missing expected exception/u);
    process.stdout.write(`${JSON.stringify({ kind: 'mutation-evidence',
      guard: 'artifact-sha256', command: [process.execPath, '--input-type=module', '-'], stdin_sha256: hash(driver),
      exit_code: error.status, stdout: error.stdout, stderr: error.stderr })}\n`);
    return true;
  });
});

test('authored diff guard mutation: removing byte comparison -> authenticated wrong diff regression fails', (t) => {
  const value = fixture(t);
  const source = readFileSync(modulePath, 'utf8');
  const needle = 'requireInput(actualDiff.equals(capturedDiff),';
  assert.equal(source.split(needle).length, 2);
  const mutated = source.replace(needle, 'requireInput(true,');
  value.input.diff = value.store('authored.diff', 'diff --git a/wrong b/wrong\n');
  const path = join(value.root, 'mutation-input.json');
  writeFileSync(path, JSON.stringify(value.input));
  const driver = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    const target = pathToFileURL(${JSON.stringify(modulePath)}).href;
    registerHooks({ load(url, context, next) {
      if (url === target) return { format: 'module', source: ${JSON.stringify(mutated)}, shortCircuit: true };
      return next(url, context);
    } });
    const { prepareReviewInput } = await import(target);
    assert.throws(() => prepareReviewInput(JSON.parse(fs.readFileSync(${JSON.stringify(path)}, 'utf8'))),
      /does not match complete merge-base-to-head authored diff/);
  `;

  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-'],
    { encoding: 'utf8', input: driver }), (error) => {
    assert.equal(error.status, 1);
    assert.match(error.stderr, /Missing expected exception/u);
    process.stdout.write(`${JSON.stringify({ kind: 'mutation-evidence',
      guard: 'authored-diff-bytes', command: [process.execPath, '--input-type=module', '-'], stdin_sha256: hash(driver),
      exit_code: error.status, stdout: error.stdout, stderr: error.stderr })}\n`);
    return true;
  });
});

function largeReviewFixture(t, reason = '한글🙂"\\\n'.repeat(3500)) {
  const value = fixture(t);
  value.footprintInput.categories.direct_callers.reason = reason;
  value.input.footprint = prepareSourceFootprint(value.root, value.footprintInput);
  return value;
}

test('#4231 transfer CLI: 179.4 KB single-line dispatch -> bounded complete delivery', (t) => {
  const value = largeReviewFixture(t, 'x'.repeat(46000));
  const original = prepareReviewInput(value.input);
  assert.ok(Buffer.byteLength(JSON.stringify(original)) > 179400);

  const result = cli(value, 'review', value.input);

  assert.equal(result.status, 0, result.stderr);
  assert.ok(Buffer.byteLength(result.stdout) < 50000,
    'every CLI dispatch must fit a single bounded tool read');
  assert.equal(JSON.parse(result.stdout).kind, 'review-transfer');
});

function transferFixture(t, reason) {
  const value = largeReviewFixture(t, reason);
  const result = cli(value, 'review', value.input);
  assert.equal(result.status, 0, result.stderr);
  const envelope = JSON.parse(result.stdout);
  assert.equal(envelope.kind, 'review-transfer');
  const transfer = envelope.transfer;
  const manifest = JSON.parse(readFileSync(join(value.input.artifact_root, transfer.manifest.path)));
  return { ...value, envelope, transfer, manifest };
}

function retainTransferManifest(value) {
  const unitBytes = value.manifest.units.reduce((sum, { reference }) => sum + reference.bytes, 0);
  let bytes = Buffer.from(JSON.stringify(value.manifest));
  while (value.manifest.total_bytes !== unitBytes + bytes.length) {
    value.manifest.total_bytes = unitBytes + bytes.length;
    bytes = Buffer.from(JSON.stringify(value.manifest));
  }
  writeFileSync(join(value.input.artifact_root, value.transfer.manifest.path), bytes);
  value.transfer.manifest.bytes = bytes.length;
  value.transfer.manifest.sha256 = hash(bytes);
}

function readerInput(value, index = null) {
  return { version: 1, stage: 'review-read', artifact_root: value.input.artifact_root,
    transfer: value.transfer, index };
}

test('review transfer: dense caller hits within the original limit -> unchanged wire bytes and inputs', t => {
  const row = 'alpha '.repeat(11000);
  const { root, input, footprintInput, base } = fixture(t, true, `${row}\n`);
  input.footprint = prepareSourceFootprint(root, { ...footprintInput, caller_searches: [{
    symbol: 'alpha', command: `git grep -n -w -F -e alpha ${base} --`,
    matches: [{ path: 'profiles:sample.json', line: 1, text: row }],
  }] });
  const expected = prepareReviewInput(input);
  const original = Buffer.from(JSON.stringify(expected));
  assert.ok(original.length <= reviewTransferLimits.prepared_bytes);

  const result = cli({ input }, 'review', input);

  assert.equal(result.status, 0, result.stderr);
  const { artifact_root, transfer } = JSON.parse(result.stdout);
  assert.deepEqual(transfer.prepared, { bytes: original.length, sha256: hash(original) });
  assert.deepEqual(readReviewTransfer(artifact_root, transfer), expected);
  t.diagnostic(`original=${original.length} wire=${transfer.prepared.bytes}`);
});

test('review transfer: repeated huge pinned matches -> bounded native pages and exact original inputs', t => {
  const row = `한🙂 alpha ${'x'.repeat(1900000)} beta "alpha" $(false)\r`;
  const file = `alpha beta\n${row}\n`;
  const { root, input, footprintInput, base } = fixture(t, true, file);
  const matches = ['alpha beta', row].map((text, index) => ({ path: 'profiles:sample.json', line: index + 1, text }));
  const caller_searches = ['alpha', 'absentSymbol', 'beta'].map(symbol => ({
    symbol, command: `git grep -n -w -F -e ${symbol} ${base} --`, matches: symbol === 'absentSymbol' ? [] : matches,
  }));
  input.footprint = prepareSourceFootprint(root, { ...footprintInput, caller_searches });
  const expected = prepareReviewInput(input);
  assert.ok(Buffer.byteLength(JSON.stringify(expected)) > 15000000);

  const result = cli({ input }, 'review', input);

  assert.equal(result.status, 0, result.stderr);
  const envelope = JSON.parse(result.stdout);
  assert.deepEqual(prepareReviewTransfer(input), envelope);
  const { transfer, artifact_root } = envelope;
  const manifest = JSON.parse(preparation.readReviewPage(artifact_root, transfer, null));
  assert.ok(manifest.total_bytes <= reviewTransferLimits.prepared_bytes);
  const wire = JSON.parse(manifest.units.map(({ index }) =>
    JSON.parse(preparation.readReviewPage(artifact_root, transfer, index)).text).join(''));
  assert.equal(wire.lines.length, 1);
  assert.equal(wire.lines[0].blob_sha256, hash(file));
  assert.equal(wire.lines[0].sha256, hash(row));
  const searches = wire.common.footprint.caller_searches;
  assert.deepEqual(searches.map(search => search.matches[1]?.text.occurrences.length), [2, undefined, 1]);
  assert.equal(searches[0].matches[1].text.occurrences[0].byte, Buffer.byteLength('한🙂 '));
  assert.match(searches[0].matches[1].text.occurrences[1].context, /beta "alpha"/u);
  assert.deepEqual(readReviewTransfer(artifact_root, transfer), expected);
  const grant = hash(result.stdout);
  mkdirSync(join(root, '.omo/review-read-grants'));
  writeFileSync(join(root, '.omo/review-read-grants', grant), result.stdout);
  const pages = JSON.parse(execFileSync(process.execPath,
    [join(dirname(modulePath), 'review-read-files.mjs'), grant, '--short-paths'], { cwd: root }));
  assert.ok(pages.count < 20);
  t.diagnostic(`original=${Buffer.byteLength(JSON.stringify(expected))} transfer=${manifest.total_bytes} pages=${pages.count}`);
  // Even rebinding all transport hashes must not authenticate misleading reviewer context.
  const altered = structuredClone({ manifest, transfer });
  const [entry] = altered.manifest.units;
  const unit = JSON.parse(preparation.readReviewPage(artifact_root, transfer, 0));
  unit.text = unit.text.replace('한🙂 alpha', '한🙂 gamma');
  const changed = JSON.stringify(unit);
  entry.reference = { path: 'altered-unit.json', bytes: Buffer.byteLength(changed), sha256: hash(changed) };
  writeFileSync(join(artifact_root, entry.reference.path), changed);
  altered.transfer.prepared.sha256 = altered.manifest.prepared.sha256 = hash(unit.text);
  altered.transfer.manifest.path = 'altered-manifest.json';
  retainTransferManifest({ ...altered, input });
  assert.throws(() => preparation.readReviewPage(artifact_root, altered.transfer, null),
    /pinned caller match mismatch/u);
  const blob = git(root, 'rev-parse', `${base}:profiles:sample.json`);
  renameSync(join(root, '.git/objects', blob.slice(0, 2), blob.slice(2)), join(root, 'withheld-blob'));
  assert.throws(() => preparation.readReviewPage(artifact_root, transfer, null),
    error => error.kind === 'input-preparation' && error.fix_back_eligible === false);
});

test('#4231 transfer reader: UTF-8 escaped long value -> identical complete input on all axes', (t) => {
  const value = transferFixture(t);
  const expected = prepareReviewInput(value.input);
  assert.deepEqual(value.envelope.reviewers.map(({ reviewer }) => reviewer),
    ['contract', 'code', 'verification']);

  for (const reviewer of value.envelope.reviewers) {
    const restored = readReviewTransfer(value.input.artifact_root, reviewer.transfer);
    assert.deepEqual(restored, expected);
    assert.deepEqual(restored.reviewers.find(({ reviewer: axis }) => axis === reviewer.reviewer).input,
      expected.common);
  }
  const manifestResult = cli(value, 'review-read', readerInput(value));
  assert.equal(manifestResult.status, 0, manifestResult.stderr);
  assert.deepEqual(JSON.parse(manifestResult.stdout), value.manifest);
  const fragments = value.manifest.units.map(({ index, reference, lines }) => {
    const result = cli(value, 'review-read', readerInput(value, index));
    assert.equal(result.status, 0, result.stderr);
    const actual = readFileSync(join(value.input.artifact_root, reference.path));
    assert.equal(reference.bytes, actual.length);
    assert.equal(reference.sha256, hash(actual));
    assert.equal(lines, actual.toString().split('\n').length);
    assert.ok(actual.length < 50000 && actual.toString().split('\n').length <= 1500);
    assert.ok(Buffer.byteLength(result.stdout) < 50000 && result.stdout.split('\n').length <= 1500);
    return JSON.parse(result.stdout).text;
  });
  const complete = Buffer.from(fragments.join(''));
  assert.equal(complete.length, value.transfer.prepared.bytes);
  assert.equal(hash(complete), value.transfer.prepared.sha256);
  assert.deepEqual(JSON.parse(complete), expected);
  const manifestBytes = readFileSync(join(value.input.artifact_root, value.transfer.manifest.path));
  assert.ok(manifestBytes.length < 50000 && manifestBytes.toString().split('\n').length <= 1500);
  assert.equal(value.manifest.total_bytes,
    manifestBytes.length + value.manifest.units.reduce((sum, { reference }) => sum + reference.bytes, 0));
});

test('#4231 transfer CLI: small input -> original success JSON without decoder or new arguments', (t) => {
  const value = fixture(t);
  const expected = prepareReviewInput(value.input);

  const result = cli(value, 'review', value.input);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), expected);
  assert.deepEqual(prepareReviewTransfer(value.input), expected);
});

test('#4231 transfer CLI: one MB serialized dispatch -> supported complete delivery', (t) => {
  const value = transferFixture(t, 'q'.repeat(280000));

  const restored = readReviewTransfer(value.input.artifact_root, value.transfer);

  assert.ok(value.transfer.prepared.bytes > 1024 * 1024);
  assert.deepEqual(restored, prepareReviewInput(value.input));
});

test('#4231 transfer CLI: near total allowance -> bounded manifest and complete repeated delivery', (t) => {
  const value = transferFixture(t, 's'.repeat(500000));

  const repeated = cli(value, 'review', value.input);

  assert.equal(repeated.status, 0, repeated.stderr);
  assert.deepEqual(JSON.parse(repeated.stdout), value.envelope);
  assert.deepEqual(readReviewTransfer(value.input.artifact_root, value.transfer), prepareReviewInput(value.input));
  assert.ok(value.transfer.prepared.bytes <= reviewTransferLimits.prepared_bytes);
  assert.ok(value.transfer.prepared.bytes > 2000000);
  assert.ok(value.transfer.manifest.bytes < 50000);
});

test('#4231 transfer CLI: retained unit escaped via symlink -> reject without overwriting external bytes', (t) => {
  const value = transferFixture(t, 'z'.repeat(46000));
  const entry = value.manifest.units[0];
  const path = join(value.input.artifact_root, entry.reference.path);
  const bytes = readFileSync(path);
  const external = join(value.root, 'external-unit.json');
  writeFileSync(external, bytes);
  rmSync(path);
  symlinkSync(external, path);

  const result = cli(value, 'review', value.input);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
  assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  assert.match(JSON.parse(result.stderr).error, /escaped root/u);
  assert.deepEqual(readFileSync(external), bytes);
});

test('#4231 transfer CLI: total allowance exceeded -> structured non-fixable rejection', (t) => {
  const value = largeReviewFixture(t, 'q'.repeat(600000));

  const result = cli(value, 'review', value.input);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(JSON.parse(result.stderr).kind, 'input-preparation');
  assert.equal(JSON.parse(result.stderr).fix_back_eligible, false);
  assert.match(JSON.parse(result.stderr).error, /prepared size exceeds total allowance/u);
});

for (const defect of ['manifest-missing', 'manifest-truncated', 'manifest-altered', 'manifest-json', 'manifest-lines',
  'unit-missing', 'unit-truncated', 'unit-altered', 'unit-json', 'duplicate', 'omitted', 'reordered', 'offset',
  'unit-length', 'unit-bytes', 'unit-lines', 'unit-overflow', 'manifest-overflow', 'total',
  'prepared-length', 'prepared-digest', 'binding', 'limits', 'escaped-reference']) {
  test(`#4231 transfer reader: ${defect} -> input-preparation without partial output`, (t) => {
    const value = transferFixture(t, 'r'.repeat(46000));
    const entry = value.manifest.units[0];
    const manifestPath = join(value.input.artifact_root, value.transfer.manifest.path);
    const unitPath = join(value.input.artifact_root, entry.reference.path);
    let retain = false;
    if (defect === 'manifest-missing') rmSync(manifestPath);
    if (defect === 'manifest-truncated') writeFileSync(manifestPath, '{}');
    if (defect === 'manifest-altered') {
      const bytes = readFileSync(manifestPath); bytes[10] ^= 1; writeFileSync(manifestPath, bytes);
    }
    if (defect === 'manifest-json') value.transfer.manifest = value.store('bad-manifest.json', '{');
    if (defect === 'manifest-lines') {
      const bytes = Buffer.from('\n'.repeat(1500) + JSON.stringify(value.manifest));
      writeFileSync(manifestPath, bytes);
      value.transfer.manifest.bytes = bytes.length; value.transfer.manifest.sha256 = hash(bytes);
    }
    if (defect === 'unit-missing') rmSync(unitPath);
    if (defect === 'unit-truncated') writeFileSync(unitPath, '{}');
    if (defect === 'unit-altered') {
      const bytes = readFileSync(unitPath); bytes[10] ^= 1; writeFileSync(unitPath, bytes);
    }
    if (defect === 'unit-json') { entry.reference = value.store('bad-unit.json', '{'); retain = true; }
    if (defect === 'duplicate') { value.manifest.units[1] = entry; retain = true; }
    if (defect === 'omitted') { value.manifest.units.pop(); retain = true; }
    if (defect === 'reordered') { value.manifest.units.reverse(); retain = true; }
    if (defect === 'offset') { entry.offset += 1; retain = true; }
    if (defect === 'unit-length') { entry.content_bytes -= 1; retain = true; }
    if (defect === 'unit-bytes') { entry.reference.bytes -= 1; retain = true; }
    if (defect === 'unit-lines') { entry.lines = 1501; retain = true; }
    if (defect === 'unit-overflow') { entry.reference.bytes = 50000; retain = true; }
    if (defect === 'manifest-overflow') value.transfer.manifest.bytes = 50000;
    if (defect === 'total') { value.manifest.total_bytes = reviewTransferLimits.total_bytes + 1; }
    if (defect === 'prepared-length') value.transfer.prepared.bytes -= 1;
    if (defect === 'prepared-digest') value.transfer.prepared.sha256 = 'a'.repeat(64);
    if (defect === 'binding') value.transfer.binding.policy_sha256 = value.transfer.binding.contract_sha256;
    if (defect === 'limits') { value.manifest.limits.chunk_bytes += 1; retain = true; }
    if (defect === 'escaped-reference') { entry.reference.path = '../outside.json'; retain = true; }
    if (retain) retainTransferManifest(value);
    else if (defect === 'total') {
      const bytes = Buffer.from(JSON.stringify(value.manifest));
      writeFileSync(manifestPath, bytes);
      value.transfer.manifest.bytes = bytes.length; value.transfer.manifest.sha256 = hash(bytes);
    }

    assert.throws(() => readReviewTransfer(value.input.artifact_root, value.transfer), (error) =>
      error.kind === 'input-preparation' && error.fix_back_eligible === false);
    const result = cli(value, 'review-read', readerInput(value));
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    const block = JSON.parse(result.stderr);
    assert.equal(block.kind, 'input-preparation');
    assert.equal(block.fix_back_eligible, false);
  });
}

test('#4231 transfer digest mutation: authenticated altered content -> regression detects removed comparison', (t) => {
  const value = transferFixture(t, 'Ж'.repeat(23000));
  for (const entry of value.manifest.units) {
    const path = join(value.input.artifact_root, entry.reference.path);
    const unit = JSON.parse(readFileSync(path));
    unit.text = unit.text.replaceAll('Ж', 'Ф');
    const bytes = Buffer.from(JSON.stringify(unit));
    writeFileSync(path, bytes);
    entry.reference.bytes = bytes.length; entry.reference.sha256 = hash(bytes);
  }
  retainTransferManifest(value);
  assert.throws(() => readReviewTransfer(value.input.artifact_root, value.transfer),
    /review transfer: prepared digest mismatch/u);
  const source = readFileSync(modulePath, 'utf8');
  const needle = "requireInput(sha256(bytes) === transfer.prepared.sha256,";
  assert.equal(source.split(needle).length, 2);
  const mutated = source.replace(needle, 'requireInput(true,');
  const path = join(value.input.artifact_root, 'transfer-mutation.json');
  writeFileSync(path, JSON.stringify(value.transfer));
  const driver = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    import fs from 'node:fs';
    import assert from 'node:assert/strict';
    const target = pathToFileURL(${JSON.stringify(modulePath)}).href;
    registerHooks({ load(url, context, next) {
      if (url === target) return { format: 'module', source: ${JSON.stringify(mutated)}, shortCircuit: true };
      return next(url, context);
    } });
    const { readReviewTransfer } = await import(target);
    assert.throws(() => readReviewTransfer(${JSON.stringify(value.input.artifact_root)},
      JSON.parse(fs.readFileSync(${JSON.stringify(path)}))), /review transfer: prepared digest mismatch/);
  `;

  const result = spawnSync(process.execPath, ['--input-type=module', '-'], { encoding: 'utf8', input: driver });

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Missing expected exception/u);
  process.stdout.write(`${JSON.stringify({ kind: 'mutation-evidence', guard: 'review-transfer-prepared-sha256',
    exit_code: result.status, stdout: result.stdout, stderr: result.stderr })}\n`);
});
