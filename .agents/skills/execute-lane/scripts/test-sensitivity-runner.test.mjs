import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { reporterHash, reportPath } from './fix-back-vitest-reporter.mjs';
import { runSensitivityMatrix } from './test-sensitivity-runner.mjs';

const testFile = 'host.test.ts';
const productFile = 'host.ts';
const failure = { file: testFile, line: 387, test: 'host > closes stale handles' };
const oldTest = Buffer.from('old');
const newTest = Buffer.from('improved');
const product = Buffer.from('healthy');
const cases = ['active', 'bootstrap'].map((name) => ({ name, bytes: Buffer.from(name), message: `${name}:` }));
const timeout = 'Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sensitivity-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(root, testFile), oldTest);
  writeFileSync(join(root, productFile), product);
  writeFileSync(join(root, '.gitignore'), '.omo\n.worktrees/\nnode_modules\ndist\n*.tsbuildinfo\n');
  for (const workspace of ['packages/core', 'examples/app']) {
    mkdirSync(join(root, workspace), { recursive: true });
    writeFileSync(join(root, workspace, 'package.json'), '{}');
  }
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '-qm', 'fixture');
  const previous = git('rev-parse', 'HEAD');
  const checkout = join(root, '.worktrees/sensitivity-probe');
  git('worktree', 'add', '-q', '--detach', checkout, previous);
  const artifactRoot = mkdtempSync(join(root, 'archive-'));
  const output = join(checkout, reportPath);
  const observed = [];
  const input = { root, checkout, previous, artifactRoot, testFile, productFile, oldTest, newTest, product, cases, failure };
  const run = (modify = () => {}) => () => {
    assert.equal(existsSync(output), false);
    const variant = readFileSync(join(checkout, testFile), 'utf8');
    const probe = readFileSync(join(checkout, productFile), 'utf8');
    observed.push([variant, probe]);
    const healthy = probe === 'healthy';
    const body = variant === 'improved';
    const state = healthy ? 'passed' : 'failed';
    const message = body ? `${probe}: expected one call` : timeout;
    const error = {
      name: body ? 'AssertionError' : 'Error', body, code: null, syscall: null, path: null, message,
      stack: body ? `AssertionError: ${message}\n    at host.test.ts:387:32` : 'Error: STACK_TRACE_ERROR\n    at task (runner:1793:27)',
      locations: [{ file: testFile, line: body ? failure.line : 308, column: 3 }],
    };
    const runID = randomBytes(32).toString('hex');
    const suite = { file: testFile, state, errors: [], hooks: {} };
    const selected = { ...suite, test: failure.test, mode: 'run', fails: false, retry: 0, repeat: 0,
      hooks: { beforeEach: 'pass' }, errors: healthy ? [] : [error] };
    const parsed = {
      version: 1, runner: 'vitest', reporter_sha256: reporterHash(), run_id: runID, complete: true, reason: state,
      modules: [suite], suites: [suite], tests: [selected], unhandled: [],
      stats: { passed: Number(healthy), failed: Number(!healthy) },
    };
    const result = { status: healthy ? 0 : 1, signal: null, stdout: Buffer.from([0, 255]), stderr: Buffer.from(probe) };
    modify({ parsed, result, selected, error, probe, variant });
    const report = Buffer.from(JSON.stringify(parsed));
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, report, { flag: 'wx' });
    return { result, runID, duration: 6500, report, completion: Buffer.from(report) };
  };
  return { input, run, observed, output, git: (...args) => git('-C', checkout, ...args) };
}

test('sensitivity: healthy and two paired faults -> independent evidence and restored checkout', (t) => {
  const { input, run, observed, output } = fixture(t);

  const { runs } = runSensitivityMatrix({ ...input, run: run() });

  assert.deepEqual(observed, ['healthy', 'active', 'bootstrap'].flatMap((probe) => [['old', probe], ['improved', probe]]));
  assert.deepEqual(runs.map((row) => row.outcome), ['pass', 'pass', 'timeout', 'assertion', 'timeout', 'assertion']);
  const paths = new Set();
  for (const row of runs) {
    for (const ref of [row.stdout, row.stderr, row.test_results, row.completion]) {
      const bytes = readFileSync(join(input.artifactRoot, ref.path));
      paths.add(ref.path);
      assert.equal(bytes.length, ref.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
    }
    assert.equal(row.test_results.sha256, row.completion.sha256);
    assert.deepEqual(readFileSync(join(input.artifactRoot, row.stdout.path)), Buffer.from([0, 255]));
  }
  assert.equal(paths.size, 24);
  assert.equal(existsSync(output), false);
  assert.deepEqual(readFileSync(join(input.checkout, testFile)), oldTest);
  assert.deepEqual(readFileSync(join(input.checkout, productFile)), product);
});

for (const [reason, variant, change, expected] of [
  ['partial report', 'old', ({ parsed }) => { parsed.complete = false; }, /incomplete/],
  ['retry', 'old', ({ selected }) => { selected.retry = 1; }, /exactly once/],
  ['failed hook', 'old', ({ selected }) => { selected.hooks.afterEach = 'fail'; }, /incomplete/],
  ['fault unexpectedly passes', 'old', ({ result }) => { result.status = 0; }, /process outcome/],
  ['assertion instead of timeout', 'old', ({ error }) => {
    error.name = 'AssertionError';
    error.body = true;
  }, /runner test timeout/],
  ['hook timeout', 'old', ({ error }) => { error.message = 'Hook timed out in 5000ms.'; }, /runner test timeout/],
  ['external timeout', 'old', ({ result }) => { result.signal = 'SIGTERM'; }, /process outcome/],
  ['wrong line', 'improved', ({ error }) => { error.locations[0].line++; }, /test-body assertion/],
  ['non-body failure', 'improved', ({ error }) => { error.body = false; }, /test-body assertion/],
  ['swapped probe', 'improved', ({ error }) => {
    error.message = 'bootstrap: expected one call';
    error.stack = `AssertionError: ${error.message}`;
  }, /wrong probe assertion/],
]) {
  test(`sensitivity: ${reason} -> rejects and restores both inputs`, (t) => {
    const { input, run } = fixture(t);
    const execute = run((row) => {
      if (row.probe === 'active' && row.variant === variant) change(row);
    });

    assert.throws(() => runSensitivityMatrix({ ...input, run: execute }), expected);

    assert.deepEqual(readFileSync(join(input.checkout, testFile)), oldTest);
    assert.deepEqual(readFileSync(join(input.checkout, productFile)), product);
  });
}

test('sensitivity: altered reporter output -> rejects and preserves foreign bytes', (t) => {
  const { input, run, output } = fixture(t);
  const execute = () => {
    const capture = run()();
    writeFileSync(output, 'foreign');
    return capture;
  };

  assert.throws(() => runSensitivityMatrix({ ...input, run: execute }), /mismatched/);

  assert.equal(readFileSync(output, 'utf8'), 'foreign');
});

test('sensitivity: source drift during corrected probe -> restores only owned changes', (t) => {
  const { input, run } = fixture(t);
  const execute = run(({ probe, variant }) => {
    if (probe === 'active' && variant === 'improved') writeFileSync(join(input.checkout, productFile), 'foreign');
  });

  assert.throws(() => runSensitivityMatrix({ ...input, run: execute }), /source drift/);

  assert.equal(readFileSync(join(input.checkout, productFile), 'utf8'), 'foreign');
  assert.deepEqual(readFileSync(join(input.checkout, testFile)), oldTest);
});

test('sensitivity: lead, output symlink or hardlinked source -> never runs or edits aliases', (t) => {
  const { input, run, observed, output } = fixture(t);
  const execute = (checkout) => runSensitivityMatrix({ ...input, checkout, run: run() });

  assert.throws(() => execute(input.root), /unsafe scratch/);
  symlinkSync(input.root, dirname(output));
  assert.throws(() => execute(input.checkout), /unsafe or pre-existing/);
  linkSync(join(input.checkout, productFile), join(input.root, 'alias'));
  assert.throws(() => execute(input.checkout), /unsafe file/);

  assert.deepEqual(observed, []);
  assert.deepEqual(readFileSync(join(input.root, 'alias')), product);
});

for (const phase of ['before', 'during']) {
  for (const flag of ['assume-unchanged', 'skip-worktree', 'fsmonitor']) {
    test(`sensitivity: ${flag} ${phase} execution -> stops at the index boundary`, (t) => {
      const { input, git, run, observed } = fixture(t);
      const hide = () => {
        if (flag === 'fsmonitor') {
          git('config', 'core.fsmonitor', '/never-execute-a-checkout-monitor');
        } else {
          git('update-index', `--${flag}`, 'packages/core/package.json');
        }
        writeFileSync(join(input.checkout, 'packages/core/package.json'), '{"changed":true}');
      };
      if (phase === 'before') hide();

      assert.throws(() => runSensitivityMatrix({ ...input, run: run(hide) }), /hidden index flags/);

      assert.equal(observed.length, phase === 'before' ? 0 : 1);
    });
  }

  for (const file of ['.omo/launches', 'packages/core/src/dist/shadow.ts', 'rogue.tsbuildinfo']) {
    test(`sensitivity: ignored ${file} ${phase} execution -> rejects without removing it`, (t) => {
      const { input, run, observed } = fixture(t);
      const path = join(input.checkout, file);
      const add = () => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, 'foreign');
      };
      if (phase === 'before') add();

      assert.throws(() => runSensitivityMatrix({ ...input, run: run(add) }), /unexpected ignored entry/);

      assert.equal(observed.length, phase === 'before' ? 0 : 1);
      assert.equal(readFileSync(path, 'utf8'), 'foreign');
    });
  }
}

test('sensitivity: installed dependencies and normal command outputs -> accepts without inherited Git overrides', (t) => {
  const { input, run } = fixture(t);
  for (const path of ['node_modules/.vite', 'packages/core/node_modules', 'examples/app/node_modules',
    'packages/core/dist', '.omo/workspace-artifact-locks/key/gate']) {
    mkdirSync(join(input.checkout, path), { recursive: true });
  }
  const built = join(input.checkout, 'packages/core/dist/index.js');
  writeFileSync(built, 'built');
  writeFileSync(join(input.checkout, 'node_modules/index.js'), 'installed');
  const prior = process.env.GIT_INDEX_FILE;
  t.after(() => {
    if (prior === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = prior;
  });
  process.env.GIT_INDEX_FILE = join(input.root, 'foreign-index');

  const { runs, inputs_sha256 } = runSensitivityMatrix({ ...input, run: run(({ probe }) => {
    writeFileSync(built, 'built');
    writeFileSync(join(input.checkout, 'node_modules/.vite/results.json'), probe);
  }) });

  assert.equal(runs.length, 6);
  assert.match(inputs_sha256, /^[a-f0-9]{64}$/u);
  assert.notEqual(inputs_sha256, createHash('sha256').digest('hex'));
  assert.equal(existsSync(process.env.GIT_INDEX_FILE), false);
});

for (const [file, initial] of [
  ['node_modules/tool/index.js', 'old'],
  ['packages/core/node_modules/tool/index.js', 'old'],
  ['examples/app/node_modules/tool/index.js', 'old'],
  ['packages/core/dist/index.js', 'old'],
  ['packages/core/dist/index.js', undefined],
]) {
  test(`sensitivity: ${initial ? 'changed' : 'new'} ${file} -> rejects before the next run`, (t) => {
    const { input, run, observed } = fixture(t);
    const path = join(input.checkout, file);
    if (initial) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, initial);
      utimesSync(path, 1, 1);
    }
    const execute = run(() => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'new');
      utimesSync(path, 1, 1);
    });

    assert.throws(() => runSensitivityMatrix({ ...input, run: execute }), /dependency or dist inputs changed/);

    assert.equal(observed.length, 1);
    assert.equal(readFileSync(path, 'utf8'), 'new');
  });
}

test('sensitivity: retargeted dependency link -> rejects without traversing its target', (t) => {
  const { input, run, observed } = fixture(t);
  const link = join(input.checkout, 'node_modules/tool');
  mkdirSync(dirname(link));
  symlinkSync('.', link);
  const execute = run(({ probe }) => {
    if (probe === 'healthy') return;
    unlinkSync(link);
    symlinkSync('missing-target', link);
  });

  assert.throws(() => runSensitivityMatrix({ ...input, run: execute }), /dependency or dist inputs changed/);

  assert.equal(observed.length, 3);
  assert.deepEqual(readFileSync(join(input.checkout, productFile)), product);
});

for (const path of ['packages/core/dist', 'node_modules/.vite', '.omo/workspace-artifact-locks/key/gate']) {
  test(`sensitivity: redirected ${path} -> blocks before a command can write outside scratch`, (t) => {
    const { input, run, observed } = fixture(t);
    const target = join(input.checkout, path);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(input.root, target);

    assert.throws(() => runSensitivityMatrix({ ...input, run: run() }), /unsafe output|unexpected ignored entry/);

    assert.equal(observed.length, 0);
  });
}
