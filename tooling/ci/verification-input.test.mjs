import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildVerificationPlan, digest, receiptMatchesPlan, validateReceiptEvidence } from './local-verification.mjs';
import { materializeReceipt, verificationInputs } from './fixtures/receipt.mjs';
import { observeCommand } from './verification-observer.mjs';
import { aggregateResults } from './verification-runner.mjs';
import { produceWorkflowResult } from './verification-workflow.mjs';

const base = 'a'.repeat(40);
const identity = {
  baseRef: base,
  baseSha: base,
  changedFilesDigest: digest(''),
  clean: true,
  diffDigest: digest(''),
  headSha: 'b'.repeat(40),
  mergeBase: base,
  root: '/fixture',
  treeSha: 'c'.repeat(40),
  worktreeStatusDigest: digest(''),
};
const frozen = { ...buildVerificationPlan({ identity, changedFiles: [] }), attempt: '842:2' };

test('runner CLI: retain the first failure, release staging independently and seal only a clean success', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'runner-cause-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'tooling/ci'), { recursive: true });
  for (const file of ['local-verification-manifest.json', 'environment.lock.json', 'Dockerfile']) {
    copyFileSync(join(import.meta.dirname, file), join(root, 'tooling/ci', file));
  }
  verificationInputs(root);
  const { packageManager } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, packageManager }));
  const plan = {
    ...buildVerificationPlan({ root, identity: { ...identity, root }, changedFiles: [] }),
    attempt: frozen.attempt,
  };
  const receipt = materializeReceipt(plan);
  plan.launchDigest = digest(readFileSync(join(root, '.omo/verification/ci-parity/runner/results/host-launch.json')));
  writeFileSync(join(root, 'plan.json'), JSON.stringify(plan));
  let cleanupFile;
  for (const [mode, expected] of [
    ['create', /no space left/u],
    ['create-cleanup', /no space left.*daemon unavailable/su],
    ['launch-cleanup', /worker exited.*daemon unavailable.*ENOENT/su],
    ['launch-signal-broken-partial-cleanup', /SIGTERM.*daemon unavailable.*JSON/su],
    ['launch-stale-partial', /worker exited.*stale task progress: attempt/su],
    ['launch-broken', /worker exited.*JSON/su],
    ['cleanup', /daemon unavailable/u],
    ['restored', null],
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        new URL('./fixtures/runner-commands.mjs', import.meta.url).href,
        join(import.meta.dirname, 'verification-runner.mjs'),
        '--task',
        'build',
        '--plan',
        'plan.json',
        '--output',
        `${mode}/results`,
        '--artifacts',
        `${mode}/artifacts`,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...process.env,
          NODE_OPTIONS: undefined,
          NODE_TEST_CONTEXT: undefined,
          FAULT: mode,
          GITHUB_ACTIONS: 'true',
          GITHUB_RUN_ID: '842',
          GITHUB_RUN_ATTEMPT: '2',
          FLUO_CI_ATTEMPT: '842:2',
        },
      },
    );

    assert.equal(result.status, expected ? 1 : 0, result.stderr);
    const files = readdirSync(join(root, mode), { recursive: true });
    assert.equal(
      files.some((name) => name.startsWith('fluo-verification-source-')),
      false,
      mode,
    );
    assert.equal(
      files.some((name) => name.endsWith('/producer.json')),
      !expected,
      mode,
    );
    if (!expected) continue;
    assert.match(result.stderr, expected);
    const evidence = files.filter(
      (name) =>
        name.startsWith('results/') &&
        (mode === 'launch-broken' ? name.includes('/failure-') : name.endsWith('/build.json')),
    );
    assert.equal(evidence.length, 1);
    const failure = JSON.parse(readFileSync(join(root, mode, evidence[0])));
    assert.equal(failure.stage, mode.startsWith('create') ? 'preparation' : 'execution');
    assert.equal(failure.status, 'failed');
    assert.equal(failure.reason, result.stderr.trim());
    if (mode.includes('broken')) assert.match(failure.unreadableProgress, /JSON/u);
    if (mode.includes('stale')) assert.doesNotMatch(failure.reason, /earlier/u);
    if (mode === 'cleanup') cleanupFile = join(root, mode, evidence[0]);
  }

  // The fixture models successful build commands followed by a real runner cleanup error.
  const claimed = { ...JSON.parse(readFileSync(cleanupFile)), status: 'passed' };
  const binding = { task: 'build', attempt: plan.attempt, planDigest: plan.semanticDigest };
  const publish = () =>
    produceWorkflowResult(join(root, 'resealed'), binding, (directory) => {
      cpSync(dirname(cleanupFile), directory, { recursive: true });
      writeFileSync(join(directory, 'build.json'), JSON.stringify(claimed));
    });
  const runner = join(root, '.omo/verification/ci-parity/runner');
  const output = join(runner, 'results');
  writeFileSync(join(output, 'build.json'), JSON.stringify(claimed));
  receipt.taskResults[receipt.taskResults.findIndex((item) => item.taskId === 'build')] = claimed;
  receipt.logs.find((item) => item.path.endsWith('/results/build.json')).digest = digest(JSON.stringify(claimed));
  const receiptPath = '.omo/verification/claimed.json';
  const bytes = JSON.stringify(receipt);
  writeFileSync(join(root, receiptPath), bytes);

  const local = validateReceiptEvidence(receipt, { worktree: root, receiptPath, receiptSha256: digest(bytes) });

  assert.equal(local.valid, false);
  assert.match(local.reason, /task is failed/u);
  assert.equal(receiptMatchesPlan(receipt, plan.identity, plan), false);
  assert.throws(
    () => aggregateResults(plan, output, join(runner, 'artifacts'), null, root),
    /invalid task result build/u,
  );
  assert.throws(publish, /workflow task ownership/u);
});

test('observer: a malformed optional report does not replace child termination', () => {
  const command = { executable: 'node', argv: ['--test'] };
  const context = { root: process.cwd(), binding: { index: 2 }, suites: [{ runner: 'node', scope: 'host' }] };
  assert.throws(
    () =>
      observeCommand(context, command, (env) => {
        const { directory } = JSON.parse(env.FLUO_TEST_OBSERVER);
        writeFileSync(join(directory, 'partial.json'), '{');
        return spawnSync(process.execPath, ['-e', 'console.error("worker stopped");process.exitCode=7'], {
          encoding: 'utf8',
        });
      }),
    /exit 7.*worker stopped.*JSON/su,
  );
});

for (const [label, args, bytes, reason] of [
  ['invalid JSON', ['--host-checks'], '{', /JSON/u],
  [
    'wrong digest',
    ['--task', 'static'],
    JSON.stringify({ ...frozen, semanticDigest: digest('invalid') }),
    /malformed/u,
  ],
  ['stale attempt', ['--task', 'static'], JSON.stringify({ ...frozen, attempt: '842:1' }), /attempt mismatch/u],
  ['unselected ID', ['--task', '../unsafe'], JSON.stringify(frozen), /unknown task/u],
  ['host source', ['--host-checks'], JSON.stringify(frozen), /host checkout/u],
  ['bad options', ['--task', 'static', '--unknown', 'x'], '{}', /invalid runner option/u],
]) {
  test(`runner preparation: ${label} -> exit nonzero and retain current failure without overwriting earlier evidence`, (t) => {
    const output = mkdtempSync(join(tmpdir(), 'runner-input-'));
    t.after(() => rmSync(output, { recursive: true, force: true }));
    const input = join(output, 'plan');
    writeFileSync(input, bytes);
    writeFileSync(join(output, 'failure.json'), 'earlier');

    const result = spawnSync(
      process.execPath,
      [
        'tooling/ci/verification-runner.mjs',
        '--plan',
        input,
        ...args,
        '--output',
        output,
        '--artifacts',
        join(output, 'artifacts'),
      ],
      {
        encoding: 'utf8',
        timeout: 30_000,
        env: {
          ...process.env,
          GITHUB_ACTIONS: 'true',
          GITHUB_RUN_ID: '842',
          GITHUB_RUN_ATTEMPT: '2',
          GITHUB_WORKSPACE: output,
        },
      },
    );

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(readFileSync(join(output, 'failure.json'), 'utf8'), 'earlier');
    const failures = readdirSync(output, { recursive: true })
      .filter((path) => path.endsWith('.json') && path !== 'failure.json')
      .map((path) => JSON.parse(readFileSync(join(output, path))));
    assert.ok(
      failures.some(
        (item) =>
          item.stage === 'preparation' &&
          item.status === 'failed' &&
          item.attempt === '842:2' &&
          item.reason === result.stderr.trim(),
      ),
    );
  });
}
