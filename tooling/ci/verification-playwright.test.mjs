import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyRunnerOutput } from './verification-executions.mjs';
import { observeCommand } from './verification-observer.mjs';

test('Studio: real selection within one spec -> accept both cases and reject a matching partial log and marker', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-selection-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'packages/studio');
  mkdirSync(join(cwd, 'tests'), { recursive: true });
  symlinkSync(
    fileURLToPath(new URL('../../packages/studio/node_modules', import.meta.url)),
    join(cwd, 'node_modules'),
    'dir',
  );
  writeFileSync(join(cwd, 'tests/other.test.ts'), `throw new Error('not a Playwright owner');`);
  writeFileSync(
    join(cwd, 'tests/installed-viewer.spec.ts'),
    `
    import { test } from '@playwright/test';
    (process.env.FOCUS ? test.only : test)('first', () => {});
    if (process.env.SELECT_SMOKE !== '1') test('second', () => {});
  `,
  );
  const command = { executable: 'pnpm', argv: ['--filter', '@fluojs/studio', 'test:browser'] };
  const run = (extra, config = '', focus = undefined) => {
    writeFileSync(
      join(cwd, 'playwright.config.ts'),
      `
      if (process.env.CONFIG_SMOKE) process.env.SELECT_SMOKE = '1';
      export default { testDir: './tests', testMatch: '*.spec.ts', workers: 1, ${config} };`,
    );
    const startedAt = new Date().toISOString();
    const { result, observations } = observeCommand(
      {
        root,
        suites: [{ runner: 'playwright', scope: 'studio', files: ['packages/studio/tests/installed-viewer.spec.ts'] }],
        binding: { taskId: 'studio', index: 1 },
      },
      command,
      (observer) =>
        spawnSync(
          process.execPath,
          [join(cwd, 'node_modules/@playwright/test/cli.js'), 'test', '-c', 'playwright.config.ts', ...extra],
          {
            cwd,
            encoding: 'utf8',
            timeout: 30_000,
            env: {
              ...process.env,
              ...observer,
              FOCUS: focus === 'yes' ? '1' : undefined,
              SELECT_SMOKE: undefined,
              CONFIG_SMOKE: focus === 'environment' ? '1' : undefined,
              NODE_TEST_CONTEXT: undefined,
            },
          },
        ),
    );
    const finishedAt = new Date().toISOString();
    assert.equal(result.status, 0, result.stderr);
    const verify = () =>
      verifyRunnerOutput(observations, { argv: command.argv, cwd: root, startedAt, finishedAt }, [result.stderr]);
    return { cases: observations[0].cases.map((item) => item.name), verify };
  };

  const all = run([]);
  const partial = run(['--grep', 'second']);

  assert.deepEqual(all.cases, ['first', 'second']);
  assert.deepEqual(partial.cases, ['second']);
  all.verify();
  assert.throws(partial.verify, /Playwright invocation/u);
  for (const [config, focus, selected] of [
    ['', 'yes', 'first'],
    ['', 'environment', 'first'],
    ['grep: /second/', undefined, 'second'],
    ['projects: [{ grepInvert: /second/ }]', undefined, 'first'],
  ]) {
    const hidden = run([], config, focus);

    assert.deepEqual(hidden.cases, [selected]);
    assert.throws(hidden.verify, /Playwright selection/u);
  }
});

test('benchmark: one project silently filters a case -> reject despite retaining every file and project', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'benchmark-selection-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'tooling/benchmarks/react-app-comparison');
  mkdirSync(join(cwd, 'tests'), { recursive: true });
  mkdirSync(join(cwd, 'fixture'));
  symlinkSync(
    fileURLToPath(new URL('../../packages/studio/node_modules', import.meta.url)),
    join(cwd, 'node_modules'),
    'dir',
  );
  writeFileSync(join(cwd, 'tests/sibling.test.mjs'), `throw new Error('Node-only sibling');`);
  const source = `
    import {test} from '@playwright/test';
    test('first', () => {});
    test('the missing-product response displays an error in the production browser', ({}, info) => {
      if (process.env.UNPLANNED && info.project.name === 'next') test.skip();
    });
  `;
  writeFileSync(
    join(cwd, 'fixture/playwright.config.mjs'),
    `export default {
    testDir: '../tests', testMatch: 'apps-browser.spec.mjs', workers: 1,
    projects: ['fluo','next','react-router','tanstack-start'].map(name =>
      name === 'next' && process.env.NARROW ? {name, grep:/first/} : {name})
  };`,
  );
  const suites = [
    {
      runner: 'playwright',
      scope: 'benchmark',
      files: ['tooling/benchmarks/react-app-comparison/tests/apps-browser.spec.mjs'],
    },
  ];
  const command = { executable: 'pnpm', argv: ['test:smoke'] };
  for (const mode of ['complete', 'narrow', 'exclusion', 'skip']) {
    writeFileSync(
      join(cwd, 'tests/apps-browser.spec.mjs'),
      source +
        (mode === 'exclusion'
          ? `
      test('Next products expose client hydration before development edits', ({}, info) => {
        test.skip(info.project.name !== 'next');
      });
    `
          : ''),
    );
    const startedAt = new Date().toISOString();
    const { result, observations } = observeCommand(
      { root, suites, binding: { taskId: 'static', index: 0 } },
      command,
      (observer) =>
        spawnSync(
          process.execPath,
          [join(cwd, 'node_modules/@playwright/test/cli.js'), 'test', '--config', 'fixture/playwright.config.mjs'],
          {
            cwd,
            encoding: 'utf8',
            timeout: 30_000,
            env: {
              ...process.env,
              ...observer,
              NARROW: mode === 'narrow' ? '1' : undefined,
              UNPLANNED: mode === 'skip' ? '1' : undefined,
              NODE_TEST_CONTEXT: undefined,
            },
          },
        ),
    );
    assert.equal(result.status, 0, result.stderr);
    const finishedAt = new Date().toISOString();

    const verify = () =>
      verifyRunnerOutput(observations, { argv: command.argv, cwd: root, startedAt, finishedAt }, [result.stderr]);

    assert.equal(observations[0].count, mode === 'narrow' ? 7 : mode === 'exclusion' ? 12 : 8);
    switch (mode) {
      case 'narrow':
        assert.throws(verify, /Playwright selection/u);
        break;
      case 'skip':
        assert.throws(verify, /Playwright skip/u);
        break;
      case 'complete':
        assert.doesNotThrow(verify);
        break;
      case 'exclusion':
        assert.deepEqual(
          observations[0].cases
            .filter((item) => item.status === 'skipped')
            .map((item) => item.project)
            .sort(),
          ['fluo', 'react-router', 'tanstack-start'],
        );
        assert.doesNotThrow(verify);
        break;
    }
  }
});
