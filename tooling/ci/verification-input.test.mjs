import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildVerificationPlan, digest } from './local-verification.mjs';

const base = 'a'.repeat(40);
const identity = { baseRef: base, baseSha: base, changedFilesDigest: digest(''), clean: true,
  diffDigest: digest(''), headSha: 'b'.repeat(40), mergeBase: base,
  root: '/fixture', treeSha: 'c'.repeat(40), worktreeStatusDigest: digest('') };
const frozen = { ...buildVerificationPlan({ identity, changedFiles: [] }), attempt: '842:2' };

for (const [label, args, bytes, reason] of [
  ['invalid JSON', ['--host-checks'], '{', /JSON/u],
  ['wrong digest', ['--task', 'static'], JSON.stringify({ ...frozen, semanticDigest: digest('invalid') }), /malformed/u],
  ['stale attempt', ['--task', 'static'], JSON.stringify({ ...frozen, attempt: '842:1' }), /attempt mismatch/u],
  ['unselected ID', ['--task', '../unsafe'], JSON.stringify(frozen), /unknown task/u],
  ['host source', ['--host-checks'], JSON.stringify(frozen), /host checkout/u],
  ['bad options', ['--task', 'static', '--unknown', 'x'], '{}', /invalid runner option/u],
]) {
  test(`runner preparation: ${label} -> exit nonzero and retain current failure without overwriting earlier evidence`, t => {
    const output = mkdtempSync(join(tmpdir(), 'runner-input-'));
    t.after(() => rmSync(output, { recursive: true, force: true }));
    const input = join(output, 'plan');
    writeFileSync(input, bytes);
    writeFileSync(join(output, 'failure.json'), 'earlier');

    const result = spawnSync(process.execPath, ['tooling/ci/verification-runner.mjs', '--plan', input, ...args,
      '--output', output, '--artifacts', join(output, 'artifacts')], { encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '842', GITHUB_RUN_ATTEMPT: '2', GITHUB_WORKSPACE: output } });

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(readFileSync(join(output, 'failure.json'), 'utf8'), 'earlier');
    const failures = readdirSync(output, { recursive: true }).filter(path => path.endsWith('.json') && path !== 'failure.json')
      .map(path => JSON.parse(readFileSync(join(output, path))));
    assert.ok(failures.some(item => item.stage === 'preparation' && item.status === 'failed'
      && item.attempt === '842:2' && item.reason === result.stderr.trim()));
  });
}
