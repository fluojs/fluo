import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyRunnerOutput } from './verification-executions.mjs';
import { observeCommand } from './verification-observer.mjs';

test('Studio: real selection within one spec -> accept both cases and reject a matching partial log and marker', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-selection-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'packages/studio');
  mkdirSync(join(cwd, 'tests'), { recursive: true });
  symlinkSync(fileURLToPath(new URL('../../packages/studio/node_modules', import.meta.url)), join(cwd, 'node_modules'), 'dir');
  writeFileSync(join(cwd, 'playwright.config.ts'), `export default { testDir: './tests', workers: 1 };`);
  writeFileSync(join(cwd, 'tests/installed-viewer.spec.ts'), `
    import { test } from '@playwright/test';
    test('first', () => {});
    test('second', () => {});
  `);
  const command = { executable: 'pnpm', argv: ['--filter', '@fluojs/studio', 'test:browser'] };
  const run = extra => {
    const startedAt = new Date().toISOString();
    const { result, observations } = observeCommand({ root, suites: [{ runner: 'playwright' }],
      binding: { taskId: 'studio', index: 1 } }, command, observer => spawnSync(process.execPath, [
      join(cwd, 'node_modules/@playwright/test/cli.js'), 'test', '-c', 'playwright.config.ts', ...extra,
    ], { cwd, encoding: 'utf8', env: { ...process.env, ...observer, NODE_TEST_CONTEXT: undefined } }));
    const finishedAt = new Date().toISOString();
    assert.equal(result.status, 0, result.stderr);
    const verify = () => verifyRunnerOutput(observations, { argv: command.argv, cwd: root, startedAt, finishedAt }, [result.stderr]);
    return { cases: observations[0].cases.map(item => item.name), verify };
  };

  const all = run([]);
  const partial = run(['--grep', 'second']);

  assert.deepEqual(all.cases, ['first', 'second']);
  assert.deepEqual(partial.cases, ['second']);
  all.verify();
  assert.throws(partial.verify, /Playwright invocation/u);
});
